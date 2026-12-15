use rusqlite::{params, Connection, OptionalExtension};
use std::path::PathBuf;
use std::sync::{Mutex, atomic::{AtomicBool, Ordering}};
use crate::db_recovery;

pub struct DbState {
    pub conn: Mutex<Connection>,
    pub data_dir: PathBuf,
    main_loaded: AtomicBool,
}

impl DbState {
    pub fn init(app_data_dir: PathBuf) -> Result<Self, String> {
        std::fs::create_dir_all(&app_data_dir).map_err(|e| e.to_string())?;
        db_recovery::snapshot_files(&app_data_dir, &format!("startup-{}", env!("CARGO_PKG_VERSION")))?;
        let db_path = app_data_dir.join("quickdesk.db");
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        conn.busy_timeout(std::time::Duration::from_secs(5)).map_err(|e| e.to_string())?;
        conn.execute_batch("
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;
            CREATE TABLE IF NOT EXISTS kv_store (
                key TEXT PRIMARY KEY NOT NULL,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS state_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
        ").map_err(|e| e.to_string())?;
        Ok(Self { conn: Mutex::new(conn), data_dir: app_data_dir, main_loaded: AtomicBool::new(false) })
    }

    pub fn load_blob(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        conn.query_row("SELECT value FROM kv_store WHERE key=?1", params![key], |r| r.get(0))
            .optional().map_err(|e| e.to_string())
    }

    pub fn mark_main_loaded(&self) { self.main_loaded.store(true, Ordering::Release); }
    pub fn main_loaded(&self) -> bool { self.main_loaded.load(Ordering::Acquire) }

    pub fn save_blob(&self, key: &str, value: &str) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        if key == "state_v1" {
            db_recovery::validate_state(value)?;
            // Snapshot the exact previous state in the same transaction as the write.
            tx.execute("INSERT INTO state_history(value, updated_at)
                SELECT value, updated_at FROM kv_store WHERE key=?1 AND value<>?2", params![key,value])
                .map_err(|e| e.to_string())?;
        }
        tx.execute("INSERT INTO kv_store (key, value, updated_at)
            VALUES (?1, ?2, datetime('now'))
            ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
            WHERE kv_store.value<>excluded.value", params![key,value]).map_err(|e| e.to_string())?;
        if key == "state_v1" {
            tx.execute("DELETE FROM state_history WHERE id NOT IN
                (SELECT id FROM state_history ORDER BY id DESC LIMIT 30)", []).map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn history(&self) -> Result<Vec<(String, String)>, String> {
        let conn = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let mut stmt = conn.prepare("SELECT value, updated_at FROM state_history ORDER BY id DESC").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn backup_before_update(&self) -> Result<(), String> {
        let _lock = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        db_recovery::snapshot_before_update(&self.data_dir)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn saves_previous_state_and_rejects_invalid_replacement() {
        let path = std::env::temp_dir().join(format!("quickdesk-db-test-{}", uuid::Uuid::new_v4()));
        {
            let db = DbState::init(path.clone()).unwrap();
            let old = r#"{"notes":[{"id":"old"}]}"#;
            db.save_blob("state_v1", old).unwrap();
            assert!(db.save_blob("state_v1", "{}").is_err());
            assert_eq!(db.load_blob("state_v1").unwrap().as_deref(), Some(old));
            db.save_blob("state_v1", r#"{"notes":[]}"#).unwrap();
            assert_eq!(db.history().unwrap()[0].0, old);
        }
        std::fs::remove_dir_all(path).unwrap();
    }
}
