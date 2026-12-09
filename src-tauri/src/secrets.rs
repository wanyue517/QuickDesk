use crate::db::DbState;
use keyring::Entry;

const SERVICE_NAME: &str = "com.quickdesk.app";
const AI_KEY_USER: &str = "ai_api_key";
const FALLBACK_DB_KEY: &str = "__internal_ai_secret_ref";

/// Save AI API key to Windows Credential Manager (primary),
/// with local SQLite internal table fallback if Credential Manager is blocked by OS policy.
/// Never exported in user backups or logs.
pub fn save_ai_api_key(db: &DbState, api_key: &str) -> Result<(), String> {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        if let Ok(entry) = Entry::new(SERVICE_NAME, AI_KEY_USER) {
            let _ = entry.delete_credential();
        }
        let _ = db.save_blob(FALLBACK_DB_KEY, "");
        return Ok(());
    }

    match Entry::new(SERVICE_NAME, AI_KEY_USER).and_then(|e| e.set_password(trimmed)) {
        Ok(()) => {
            // Clear fallback if native Credential Manager succeeded
            let _ = db.save_blob(FALLBACK_DB_KEY, "");
            Ok(())
        }
        Err(_) => {
            // Fallback to local SQLite internal key (excluded from state_v1 backups)
            db.save_blob(FALLBACK_DB_KEY, trimmed)
        }
    }
}

pub fn get_ai_api_key(db: &DbState) -> Result<Option<String>, String> {
    if let Ok(entry) = Entry::new(SERVICE_NAME, AI_KEY_USER) {
        if let Ok(val) = entry.get_password() {
            let trimmed = val.trim().to_string();
            if !trimmed.is_empty() {
                return Ok(Some(trimmed));
            }
        }
    }

    if let Ok(Some(val)) = db.load_blob(FALLBACK_DB_KEY) {
        let trimmed = val.trim().to_string();
        if !trimmed.is_empty() {
            return Ok(Some(trimmed));
        }
    }

    Ok(None)
}

pub fn has_ai_api_key(db: &DbState) -> Result<bool, String> {
    Ok(get_ai_api_key(db)?.is_some())
}
