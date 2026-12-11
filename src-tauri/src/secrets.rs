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

fn translation_entry(provider: &str) -> Result<Entry, String> {
    let user = match provider {
        "azure" => "translation_azure_api_key",
        "deepl" => "translation_deepl_api_key",
        _ => return Err("不支持的翻译服务".into()),
    };
    Entry::new(SERVICE_NAME, user).map_err(|_| "无法打开系统凭据管理器".into())
}

pub fn save_translation_key(provider: &str, api_key: &str) -> Result<(), String> {
    let entry = translation_entry(provider)?;
    if api_key.trim().is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("无法清除翻译密钥".into()),
        }
    } else {
        entry.set_password(api_key.trim()).map_err(|_| "无法保存翻译密钥到系统凭据管理器".into())
    }
}

pub fn get_translation_key(provider: &str) -> Result<Option<String>, String> {
    match translation_entry(provider)?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("无法读取系统凭据管理器中的翻译密钥".into()),
    }
}

fn profile_entry(id: &str) -> Result<Entry, String> {
    if id.is_empty() || id.len() > 80 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err("配置 ID 无效".into());
    }
    Entry::new(SERVICE_NAME, &format!("service_{id}")).map_err(|_| "无法打开系统凭据管理器".into())
}
pub fn save_service_key(db: &DbState, id: &str, key: &str) -> Result<(), String> {
    match id {
        "legacy-ai" => return save_ai_api_key(db, key),
        "legacy-azure" => return save_translation_key("azure", key),
        "legacy-deepl" => return save_translation_key("deepl", key),
        _ => {}
    }
    let entry = profile_entry(id)?;
    if key.trim().is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("无法删除服务密钥".into()),
        }
    } else {
        entry.set_password(key.trim()).map_err(|_| "无法保存服务密钥".into())
    }
}
pub fn get_service_key(db: &DbState, id: &str) -> Result<Option<String>, String> {
    match id {
        "legacy-ai" => return get_ai_api_key(db),
        "legacy-azure" => return get_translation_key("azure"),
        "legacy-deepl" => return get_translation_key("deepl"),
        _ => {}
    }
    match profile_entry(id)?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("无法读取服务密钥".into()),
    }
}
