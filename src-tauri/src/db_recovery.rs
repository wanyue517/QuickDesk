use rusqlite::{Connection, OptionalExtension};
use serde_json::Value;
use std::{fs, io::Write, path::{Path, PathBuf}, time::{SystemTime, UNIX_EPOCH}};

pub const COLLECTIONS: [&str; 10] = [
    "notes", "tasks", "taskGroups", "reminders", "calendarEntries",
    "calendarBatches", "calendarJournals", "aiSessions", "clipboardItems", "drafts",
];

pub fn validate_state(raw: &str) -> Result<Value, String> {
    let value: Value = serde_json::from_str(raw).map_err(|_| "业务数据 JSON 无效".to_string())?;
    let obj = value.as_object().ok_or("业务数据结构无效")?;
    if !obj.get("notes").is_some_and(Value::is_array) {
        return Err("业务数据缺少笔记集合，拒绝覆盖".into());
    }
    for key in COLLECTIONS {
        if let Some(items) = obj.get(key) {
            let arr = items.as_array().ok_or_else(|| format!("业务数据集合 {key} 无效"))?;
            if arr.iter().any(|item| !item.get("id").is_some_and(|id| id.as_str().is_some_and(|s| !s.is_empty()))) {
                return Err(format!("业务数据集合 {key} 包含无效记录"));
            }
        }
    }
    if obj.get("settings").is_some_and(|v| !v.is_object()) {
        return Err("业务设置结构无效".into());
    }
    Ok(value)
}

fn stamp() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos()
}

// Preserve original SQLite evidence before opening it (opening may checkpoint WAL).
// Keep one immutable startup copy per app version; no automatic removal of recovery evidence.
pub fn snapshot_files(dir: &Path, name: &str) -> Result<(), String> {
    if !dir.join("quickdesk.db").exists() { return Ok(()); }
    let root = dir.join("recovery");
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let dest = root.join(name);
    if dest.exists() { return Ok(()); }
    let staging = root.join(format!(".staging-{}", stamp()));
    fs::create_dir(&staging).map_err(|e| e.to_string())?;
    for file in ["quickdesk.db", "quickdesk.db-wal", "quickdesk.db-shm"] {
        let src = dir.join(file);
        if src.exists() {
            fs::copy(src, staging.join(file)).map_err(|e| format!("保护数据库副本失败: {e}"))?;
        }
    }
    fs::rename(staging, dest).map_err(|e| format!("保存数据库副本失败: {e}"))?;
    Ok(())
}

pub fn snapshot_before_update(dir: &Path) -> Result<(), String> {
    snapshot_files(dir, &format!("before-update-{}-{}", env!("CARGO_PKG_VERSION"), stamp()))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryCandidate {
    pub state: Value,
    pub source: String,
    pub updated_at: String,
    pub missing_count: usize,
}

fn missing_count(value: &Value, current: &Value) -> usize {
    COLLECTIONS.iter().map(|key| {
        let existing: std::collections::HashSet<&str> = current.get(*key)
            .and_then(Value::as_array).into_iter().flatten()
            .filter_map(|v| v.get("id").and_then(Value::as_str)).collect();
        value.get(*key).and_then(Value::as_array).into_iter().flatten()
            .filter_map(|v| v.get("id").and_then(Value::as_str))
            .filter(|id| !existing.contains(id)).collect::<std::collections::HashSet<_>>().len()
    }).sum()
}

fn consider(best: &mut Option<RecoveryCandidate>, raw: &str, updated_at: String, source: String, current: &Value) {
    let Ok(value) = validate_state(raw) else { return };
    let count = missing_count(&value, current);
    if count == 0 { return; }
    if best.as_ref().is_none_or(|b| count > b.missing_count || (count == b.missing_count && updated_at > b.updated_at)) {
        *best = Some(RecoveryCandidate { state: value, source, updated_at, missing_count: count });
    }
}

fn read_candidate(db: &Path) -> Option<(String, String)> {
    // This database is an isolated scratch copy, never the live DB or evidence copy.
    let conn = Connection::open(db).ok()?;
    let check: String = conn.query_row("PRAGMA quick_check(1)", [], |r| r.get(0)).ok()?;
    if check != "ok" { return None; }
    conn.query_row("SELECT value, updated_at FROM kv_store WHERE key='state_v1'", [], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten()
}

fn be32(data: &[u8]) -> u32 { u32::from_be_bytes([data[0], data[1], data[2], data[3]]) }

// Only transaction commit boundaries from the current WAL generation are candidates.
// SQLite itself verifies the WAL checksums when opening the scratch database.
fn wal_prefixes(wal: &[u8]) -> Vec<usize> {
    if wal.len() < 32 || !matches!(be32(&wal[0..4]), 0x377f0682 | 0x377f0683) { return vec![]; }
    let page_size = be32(&wal[8..12]) as usize;
    if !(512..=65536).contains(&page_size) || !page_size.is_power_of_two() { return vec![]; }
    let frame = page_size + 24;
    let mut commits = Vec::new();
    let mut pos = 32;
    while pos + frame <= wal.len() {
        if wal[pos+8..pos+16] != wal[16..24] || be32(&wal[pos..pos+4]) == 0 { break; }
        if be32(&wal[pos+4..pos+8]) > 0 { commits.push(pos + frame); }
        pos += frame;
    }
    // Bound on-demand recovery I/O. Sample older commits and keep the most recent 32.
    if commits.len() > 48 {
        let older = commits.len() - 32;
        let mut sampled: Vec<usize> = (0..16).map(|i| commits[i * older / 16]).collect();
        sampled.extend_from_slice(&commits[older..]);
        sampled
    } else { commits }
}

fn scan_copy(dir: &Path, scratch: &Path, current: &Value, best: &mut Option<RecoveryCandidate>) -> Result<(), String> {
    let original = dir.join("quickdesk.db");
    if !original.is_file() { return Ok(()); }
    let label = dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let wal_path = dir.join("quickdesk.db-wal");
    let wal = if wal_path.is_file() && fs::metadata(&wal_path).map_err(|e| e.to_string())?.len() <= 128 * 1024 * 1024 {
        fs::read(&wal_path).map_err(|e| e.to_string())?
    } else { Vec::new() };
    let mut prefixes = vec![0];
    prefixes.extend(wal_prefixes(&wal));
    for end in prefixes {
        let work = scratch.join(format!("frame-{end}"));
        fs::create_dir(&work).map_err(|e| e.to_string())?;
        let db = work.join("quickdesk.db");
        fs::copy(&original, &db).map_err(|e| e.to_string())?;
        if end != 0 {
            let mut f = fs::File::create(work.join("quickdesk.db-wal")).map_err(|e| e.to_string())?;
            f.write_all(&wal[..end]).map_err(|e| e.to_string())?;
        }
        if let Some((raw, time)) = read_candidate(&db) {
            consider(best, &raw, time, format!("{label} / {}", if end == 0 { "数据库主文件" } else { "WAL 历史候选" }), current);
        }
        fs::remove_dir_all(&work).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn scan_recovery(dir: PathBuf, current: Value, history: Vec<(String, String)>) -> Result<Option<RecoveryCandidate>, String> {
    let mut best = None;
    for (raw, time) in history {
        consider(&mut best, &raw, time, "自动历史快照".into(), &current);
    }
    let root = dir.join("recovery");
    if !root.exists() { return Ok(best); }
    let scratch = root.join(format!(".scan-{}", stamp()));
    fs::create_dir(&scratch).map_err(|e| e.to_string())?;
    let result = (|| -> Result<(), String> {
        let mut dirs: Vec<PathBuf> = fs::read_dir(&root).map_err(|e| e.to_string())?
            .filter_map(Result::ok).map(|e| e.path())
            .filter(|p| p.is_dir() && p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("startup-") || n.starts_with("before-update-")))
            .collect();
        dirs.sort();
        // Preserve all evidence, scan at most 8 copies per request, including the oldest.
        if dirs.len() > 8 {
            let first = dirs[0].clone();
            dirs = dirs.split_off(dirs.len()-7);
            dirs.insert(0, first);
        }
        for path in dirs { scan_copy(&path, &scratch, &current, &mut best)?; }
        Ok(())
    })();
    let _ = fs::remove_dir_all(&scratch);
    result?;
    Ok(best)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_state_and_counts_missing_ids() {
        assert!(validate_state("{}").is_err());
        assert!(validate_state(r#"{"notes":[{}]}"#).is_err());
        let old = validate_state(r#"{"notes":[{"id":"old"},{"id":"keep"}]}"#).unwrap();
        let current = validate_state(r#"{"notes":[{"id":"keep"}]}"#).unwrap();
        assert_eq!(missing_count(&old, &current), 1);
    }

    #[test]
    fn recovers_prior_committed_wal_state_without_changing_live_database() {
        let dir = std::env::temp_dir().join(format!("quickdesk-recovery-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        {
            let conn = Connection::open(dir.join("quickdesk.db")).unwrap();
            conn.execute_batch("PRAGMA journal_mode=WAL;
                PRAGMA wal_autocheckpoint=0;
                CREATE TABLE kv_store (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT);
                PRAGMA wal_checkpoint(TRUNCATE);").unwrap();
            let old = r#"{"notes":[{"id":"old","title":"saved note"}]}"#;
            let empty = r#"{"notes":[]}"#;
            conn.execute("INSERT INTO kv_store VALUES('state_v1',?1,'2026-12-10 08:00:00')", [old]).unwrap();
            conn.execute("UPDATE kv_store SET value=?1, updated_at='2026-12-15 08:00:00' WHERE key='state_v1'", [empty]).unwrap();
            snapshot_files(&dir, "startup-test").unwrap();
            let candidate = scan_recovery(dir.clone(), validate_state(empty).unwrap(), vec![]).unwrap().unwrap();
            assert_eq!(candidate.state["notes"][0]["id"], "old");
            assert_eq!(candidate.missing_count, 1);
            let live: String = conn.query_row("SELECT value FROM kv_store WHERE key='state_v1'", [], |r| r.get(0)).unwrap();
            assert_eq!(live, empty);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn wal_prefix_only_uses_commit_and_matching_salt() {
        let mut wal = vec![0u8; 32 + 3 * 536];
        wal[0..4].copy_from_slice(&0x377f0682u32.to_be_bytes());
        wal[8..12].copy_from_slice(&512u32.to_be_bytes());
        wal[16..24].copy_from_slice(&[1;8]);
        for i in 0..3 {
            let p = 32 + i * 536;
            wal[p..p+4].copy_from_slice(&1u32.to_be_bytes());
            wal[p+8..p+16].copy_from_slice(&[1;8]);
        }
        let p = 32 + 536;
        wal[p+4..p+8].copy_from_slice(&1u32.to_be_bytes());
        assert_eq!(wal_prefixes(&wal), vec![32+2*536]);
    }
}
