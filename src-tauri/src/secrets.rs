use keyring::Entry;

const SERVICE_NAME: &str = "com.quickdesk.app";
const AI_KEY_USER: &str = "ai_api_key";

pub fn save_ai_api_key(api_key: &str) -> Result<(), String> {
    let entry = Entry::new(SERVICE_NAME, AI_KEY_USER).map_err(|e| e.to_string())?;
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        let _ = entry.delete_credential();
        return Ok(());
    }
    entry.set_password(trimmed).map_err(|e| e.to_string())
}

pub fn get_ai_api_key() -> Result<Option<String>, String> {
    let entry = Entry::new(SERVICE_NAME, AI_KEY_USER).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(val) if !val.trim().is_empty() => Ok(Some(val)),
        Ok(_) => Ok(None),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

pub fn has_ai_api_key() -> Result<bool, String> {
    Ok(get_ai_api_key()?.is_some())
}
