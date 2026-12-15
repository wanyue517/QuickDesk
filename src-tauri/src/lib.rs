mod clipboard;
mod db;
mod db_recovery;
mod secrets;
mod selection;

use clipboard::ClipboardGuard;
use db::DbState;
use selection::SelectionWatcherState;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalSize, Manager, State, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use std::sync::{Mutex, atomic::{AtomicBool, Ordering}};
use std::collections::HashMap;

static AUTO_HIDE: AtomicBool = AtomicBool::new(false);
static CENTER_ON_SHOW: AtomicBool = AtomicBool::new(true);
#[derive(Default)]
struct RegisteredShortcuts(Mutex<HashMap<String, String>>);

#[tauri::command]
fn apply_live_window_settings(app: AppHandle, state: State<SelectionWatcherState>, auto_hide: bool, center_on_show: bool, selection_enabled: bool) {
    AUTO_HIDE.store(auto_hide, Ordering::Relaxed);
    CENTER_ON_SHOW.store(center_on_show, Ordering::Relaxed);
    state.set_enabled(selection_enabled);
    if !selection_enabled { selection::hide_toolbar(&app); }
}

#[tauri::command]
fn db_load_blob(window: tauri::WebviewWindow, state: State<DbState>, key: String) -> Result<Option<String>, String> {
    let raw = state.load_blob(&key)?;
    if key == "state_v1" && window.label() == "main" {
        if let Some(ref value) = raw { db_recovery::validate_state(value)?; }
        state.mark_main_loaded();
    }
    Ok(raw)
}

#[tauri::command]
fn db_save_blob(window: tauri::WebviewWindow, state: State<DbState>, key: String, value: String) -> Result<(), String> {
    if window.label() != "main" || !state.main_loaded() {
        return Err("历史数据尚未成功读取或当前窗口无写入权限".into());
    }
    if key != "state_v1" && key != "settings_v1" {
        return Err("不允许通过前端直接写入此数据键".into());
    }
    state.save_blob(&key, &value)
}

#[tauri::command]
fn backup_before_update(window: tauri::WebviewWindow, state: State<DbState>) -> Result<(), String> {
    if window.label() != "main" || !state.main_loaded() { return Err("数据尚未加载，禁止更新".into()); }
    state.backup_before_update()
}

#[tauri::command]
async fn scan_local_recovery(window: tauri::WebviewWindow, state: State<'_, DbState>) -> Result<Option<db_recovery::RecoveryCandidate>, String> {
    if window.label() != "main" { return Err("仅主窗口可恢复数据".into()); }
    let current = state.load_blob("state_v1")?.and_then(|s| db_recovery::validate_state(&s).ok()).unwrap_or_else(|| serde_json::json!({"notes":[]}));
    let history = state.history()?;
    let dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || db_recovery::scan_recovery(dir, current, history))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn set_window_size_mode(app: AppHandle, _mode: String, width: f64, height: f64) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window
            .set_size(LogicalSize::new(width, height))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn write_clipboard_text(cb: State<ClipboardGuard>, text: String) -> Result<(), String> {
    cb.write_text(&text)
}

#[tauri::command]
fn read_clipboard_text(cb: State<ClipboardGuard>) -> Result<Option<String>, String> {
    cb.read_text()
}

#[tauri::command]
fn save_ai_api_key(state: State<DbState>, api_key: String) -> Result<(), String> {
    secrets::save_ai_api_key(&state, &api_key)
}

#[tauri::command]
fn has_ai_api_key(state: State<DbState>) -> Result<bool, String> {
    secrets::has_ai_api_key(&state)
}

#[tauri::command]
fn get_ai_api_key_internal(state: State<DbState>) -> Result<Option<String>, String> {
    secrets::get_ai_api_key(&state)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AiHttpResponse {
    status: u16,
    body: String,
}

#[derive(serde::Deserialize)]
struct AiChatHistoryItem {
    role: String,
    content: String,
}

#[tauri::command]
async fn ai_chat_proxy(
    state: State<'_, DbState>,
    endpoint: String,
    model: String,
    system_prompt: String,
    user_prompt: String,
    timeout_ms: u64,
    max_tokens: Option<u32>,
    override_api_key: Option<String>,
    history: Option<Vec<AiChatHistoryItem>>,
    profile_id: Option<String>,
    proxy_url: Option<String>,
) -> Result<AiHttpResponse, String> {
    let key = match override_api_key.filter(|k| !k.trim().is_empty()) {
        Some(k) => Some(k.trim().to_string()),
        None => match profile_id.as_deref() {
            Some(id) => secrets::get_service_key(&state, id)?,
            None => secrets::get_ai_api_key(&state)?,
        },
    };
    let url = reqwest::Url::parse(&endpoint).map_err(|_| "AI 接口地址无效".to_string())?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if key.is_none() && !local { return Err("尚未配置当前服务的 API Key".into()); }
    let client = service_client(proxy_url.as_deref(), timeout_ms)?;

    let mut messages = vec![serde_json::json!({ "role": "system", "content": system_prompt })];
    if let Some(items) = history {
        for h in items {
            messages.push(serde_json::json!({ "role": h.role, "content": h.content }));
        }
    }
    messages.push(serde_json::json!({ "role": "user", "content": user_prompt }));

    let mut payload = serde_json::json!({
        "model": model,
        "messages": messages
    });

    if let Some(mt) = max_tokens {
        payload["max_tokens"] = serde_json::json!(mt);
    }

    let mut request = client.post(url).json(&payload);
    if let Some(key) = key { request = request.bearer_auth(key); }
    let res = request
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "请求超时，请检查网络或代理设置".to_string()
            } else {
                format!("网络连接失败: {}", e.without_url())
            }
        })?;

    let status = res.status().as_u16();
    let body = res.text().await.unwrap_or_default();
    Ok(AiHttpResponse { status, body })
}

// Translation traffic follows the OS/environment proxy by default. A user
// supplied proxy applies only to translation, not the configured AI endpoint.
fn service_client(proxy: Option<&str>, timeout_ms: u64) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(6))
        .timeout(std::time::Duration::from_millis(timeout_ms.clamp(3000, 120000)))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36");
    if let Some(value) = proxy.map(str::trim).filter(|s| !s.is_empty()) {
        if value == "direct" {
            builder = builder.no_proxy();
        } else {
            let url = reqwest::Url::parse(value).map_err(|_| "代理地址格式错误".to_string())?;
            if !matches!(url.scheme(), "http" | "https" | "socks5" | "socks5h")
                || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some()
            {
                return Err("请输入无账号密码的 HTTP 或 SOCKS5 代理地址".into());
            }
            builder = builder.proxy(reqwest::Proxy::all(value).map_err(|_| "代理地址无效".to_string())?);
        }
    }
    builder.build().map_err(|_| "翻译网络客户端初始化失败".to_string())
}

fn translation_network_error(error: reqwest::Error) -> String {
    // Do not echo request URLs, selected text, or credentials into diagnostics.
    if error.is_timeout() {
        "请求超时".into()
    } else if error.is_connect() {
        "连接失败（DNS、TLS、代理或网络不可达）".into()
    } else if error.is_decode() {
        "响应格式错误".into()
    } else {
        format!("网络请求失败: {}", error.without_url())
    }
}

async fn translation_response(request: reqwest::RequestBuilder) -> Result<reqwest::Response, String> {
    let response = request.send().await.map_err(translation_network_error)?;
    let status = response.status();
    if !status.is_success() {
        return Err(match status.as_u16() {
            401 | 403 => format!("HTTP {}（接口拒绝或鉴权失效）", status.as_u16()),
            429 => "HTTP 429（请求频率或额度限制）".into(),
            456 => "HTTP 456（翻译额度已耗尽）".into(),
            _ => format!("HTTP {}", status.as_u16()),
        });
    }
    Ok(response)
}

async fn translation_json(request: reqwest::RequestBuilder) -> Result<serde_json::Value, String> {
    translation_response(request).await?.json().await.map_err(translation_network_error)
}

#[tauri::command]
fn save_service_key(state: State<DbState>, profile_id: String, api_key: String) -> Result<(), String> {
    secrets::save_service_key(&state, &profile_id, &api_key)
}
#[tauri::command]
fn has_service_key(state: State<DbState>, profile_id: String) -> Result<bool, String> {
    Ok(secrets::get_service_key(&state, &profile_id)?.is_some())
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TranslationProfile {
    id: String,
    provider: String,
    base_url: String,
    model: String,
    timeout_ms: u64,
    proxy_url: String,
    region: String,
    access_id: String,
}

fn nonempty(value: Option<&str>) -> Result<String, String> {
    value.map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned)
        .ok_or_else(|| "接口未返回有效译文".into())
}

fn rpc_encode(s: &str) -> String {
    percent_encoding::utf8_percent_encode(s, &percent_encoding::NON_ALPHANUMERIC)
        .to_string().replace("%2D", "-").replace("%5F", "_").replace("%2E", ".").replace("%7E", "~")
}

fn aliyun_signed_form(text: &str, target: &str, access_id: &str, key: &str, timestamp: &str, nonce: &str) -> Result<Vec<(String, String)>, String> {
    use base64::Engine;
    use hmac::{Hmac, Mac};
    let mut fields = std::collections::BTreeMap::from([
        ("AccessKeyId", access_id), ("Action", "TranslateGeneral"), ("Format", "JSON"),
        ("FormatType", "text"), ("Scene", "general"), ("SignatureMethod", "HMAC-SHA1"),
        ("SignatureNonce", nonce), ("SignatureVersion", "1.0"), ("SourceLanguage", "auto"),
        ("SourceText", text), ("TargetLanguage", target), ("Timestamp", timestamp), ("Version", "2018-10-12"),
    ]);
    let canonical = fields.iter().map(|(k,v)| format!("{}={}", rpc_encode(k), rpc_encode(v))).collect::<Vec<_>>().join("&");
    let string_to_sign = format!("POST&%2F&{}", rpc_encode(&canonical));
    let secret = format!("{key}&");
    let mut mac = Hmac::<sha1::Sha1>::new_from_slice(secret.as_bytes()).map_err(|_| "签名密钥无效".to_string())?;
    mac.update(string_to_sign.as_bytes());
    let signature = base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes());
    fields.insert("Signature", &signature);
    Ok(fields.into_iter().map(|(k,v)| (k.to_owned(),v.to_owned())).collect())
}

#[tauri::command]
async fn profile_translate(state: State<'_, DbState>, profile: TranslationProfile, text: String, target: String) -> Result<String, String> {
    if text.trim().is_empty() { return Err("没有可翻译的内容".into()); }
    if !matches!(target.as_str(), "zh" | "en") { return Err("不支持的目标语言".into()); }
    let provider = profile.provider.as_str();
    let key = secrets::get_service_key(&state, &profile.id)?.unwrap_or_default();
    if key.is_empty() && !matches!(provider, "libretranslate" | "custom") { return Err("请先保存该服务的密钥".into()); }
    let client = service_client(Some(&profile.proxy_url), profile.timeout_ms)?;
    let zh = target == "zh";
    match provider {
        "azure" => {
            let mut request = client.post("https://api.cognitive.microsofttranslator.com/translate")
                .query(&[("api-version", "3.0"), ("to", if zh { "zh-Hans" } else { "en" })])
                .header("Ocp-Apim-Subscription-Key", key)
                .json(&serde_json::json!([{ "Text": text }]));
            if !profile.region.trim().is_empty() { request = request.header("Ocp-Apim-Subscription-Region", profile.region.trim()); }
            let json = translation_json(request).await?;
            nonempty(json.pointer("/0/translations/0/text").and_then(|v| v.as_str()))
        }
        "deepl" => {
            let endpoint = if key.ends_with(":fx") { "https://api-free.deepl.com/v2/translate" } else { "https://api.deepl.com/v2/translate" };
            let json = translation_json(client.post(endpoint).header("Authorization", format!("DeepL-Auth-Key {key}"))
                .json(&serde_json::json!({"text":[text],"target_lang":if zh {"ZH-HANS"} else {"EN-US"}}))).await?;
            nonempty(json.pointer("/translations/0/text").and_then(|v| v.as_str()))
        }
        "google_cloud" => {
            let json = translation_json(client.post("https://translation.googleapis.com/language/translate/v2")
                .header("x-goog-api-key", key).json(&serde_json::json!({"q":text,"target":if zh {"zh-CN"} else {"en"},"format":"text"}))).await?;
            nonempty(json.pointer("/data/translations/0/translatedText").and_then(|v| v.as_str()))
        }
        "qwen_mt" => {
            if profile.model.trim().is_empty() || profile.base_url.trim().is_empty() { return Err("请配置接口地址与翻译模型".into()); }
            let base = profile.base_url.trim().trim_end_matches('/');
            let endpoint = if base.ends_with("/chat/completions") { base.to_owned() } else { format!("{base}/chat/completions") };
            let json = translation_json(client.post(endpoint).bearer_auth(key)
                .json(&serde_json::json!({"model":profile.model,"messages":[{"role":"user","content":text}],"translation_options":{"source_lang":"auto","target_lang":if zh {"Chinese"} else {"English"}}}))).await?;
            nonempty(json.pointer("/choices/0/message/content").and_then(|v| v.as_str()))
        }
        "aliyun" => {
            if profile.access_id.trim().is_empty() { return Err("请填写 AccessKey ID".into()); }
            let timestamp = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string();
            let nonce = uuid::Uuid::new_v4().to_string();
            let fields = aliyun_signed_form(&text, &target, profile.access_id.trim(), &key, &timestamp, &nonce)?;
            let json = translation_json(client.post("https://mt.aliyuncs.com/").form(&fields)).await?;
            nonempty(json.pointer("/Data/Translated").and_then(|v| v.as_str()))
        }
        "baidu" => {
            if profile.access_id.trim().is_empty() { return Err("请填写 APP ID".into()); }
            let salt = uuid::Uuid::new_v4().simple().to_string();
            let sign = format!("{:x}", md5::compute(format!("{}{}{}{}", profile.access_id.trim(), text, salt, key)));
            let json = translation_json(client.post("https://fanyi-api.baidu.com/api/trans/vip/translate").form(&[
                ("q",text.as_str()),("from","auto"),("to",target.as_str()),("appid",profile.access_id.trim()),("salt",&salt),("sign",&sign)
            ])).await?;
            let output = json.get("trans_result").and_then(|v| v.as_array()).map(|items| items.iter().filter_map(|v|v.get("dst").and_then(|v|v.as_str())).collect::<Vec<_>>().join("\n"));
            if let Some(code) = json.get("error_code").and_then(|v|v.as_str()) { return Err(format!("百度翻译错误码 {code}")); }
            nonempty(output.as_deref())
        }
        "libretranslate" => {
            let url = reqwest::Url::parse(profile.base_url.trim()).map_err(|_| "请填写 LibreTranslate /translate 地址".to_string())?;
            let mut body = serde_json::json!({"q":text,"source":"auto","target":target,"format":"text"});
            if !key.is_empty() { body["api_key"] = serde_json::json!(key); }
            let json = translation_json(client.post(url).json(&body)).await?;
            nonempty(json.get("translatedText").and_then(|v|v.as_str()))
        }
        "custom" => {
            let base = profile.base_url.trim();
            let mut url = if base.contains("{text}") { reqwest::Url::parse(&base.replace("{text}", &rpc_encode(&text)).replace("{to}", &target)) }
                else { reqwest::Url::parse(base) }.map_err(|_| "自定义接口地址无效".to_string())?;
            if !base.contains("{text}") { url.query_pairs_mut().append_pair("text", &text).append_pair("to", &target); }
            let mut request = client.get(url);
            if !key.is_empty() { request = request.bearer_auth(key); }
            let raw = translation_response(request).await?.text().await.map_err(translation_network_error)?;
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
                if json.get("error").is_some() || json.get("success").and_then(|v|v.as_bool()) == Some(false) { return Err("自定义接口返回错误".into()); }
                return nonempty(json.get("translatedText").or_else(||json.get("result")).and_then(|v|v.as_str()).or_else(||json.pointer("/data/translatedText").and_then(|v|v.as_str())).or_else(||json.get("data").and_then(|v|v.as_str())));
            }
            if raw.trim_start().starts_with(['<','{','[']) { return Err("自定义接口响应格式错误".into()); }
            nonempty(Some(&raw))
        }
        _ => Err("不支持的翻译服务".into()),
    }
}

#[cfg(test)]
mod translation_tests {
    use super::*;
    #[test]
    fn rpc_encoding_keeps_unreserved_characters() {
        assert_eq!(rpc_encode("a b+中~-_."), "a%20b%2B%E4%B8%AD~-_.");
    }
    #[test]
    fn signed_rpc_has_required_parameters() {
        let fields = aliyun_signed_form("hello", "zh", "test", "secret", "2026-12-11T00:00:00Z", "nonce").unwrap();
        assert!(fields.iter().any(|(k,v)| k == "Signature" && !v.is_empty()));
        assert!(fields.iter().any(|(k,v)| k == "Action" && v == "TranslateGeneral"));
    }
}

#[tauri::command]
fn set_global_selection_enabled(
    state: State<SelectionWatcherState>,
    enabled: bool,
) -> Result<(), String> {
    state.set_enabled(enabled);
    Ok(())
}

#[tauri::command]
fn resize_selection_toolbar(app: AppHandle, width: f64, height: f64, capture_id: u64) -> Result<(), String> {
    selection::resize_and_reposition_toolbar(&app, width, height, capture_id)
}

#[tauri::command]
fn hide_selection_toolbar(app: AppHandle) -> Result<(), String> {
    selection::hide_toolbar(&app);
    Ok(())
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SelectionActionPayload {
    action: String,
    text: String,
    fire_at_utc: Option<String>,
}

#[tauri::command]
fn dispatch_selection_action(
    app: AppHandle,
    action: String,
    text: String,
    fire_at_utc: Option<String>,
    show_main: bool,
) -> Result<(), String> {
    selection::hide_toolbar(&app);
    if show_main {
        if let Some(main_win) = app.get_webview_window("main") {
            let _ = main_win.show();
            let _ = main_win.set_focus();
        }
    }
    let _ = app.emit(
        "quickdesk://selection-action",
        SelectionActionPayload {
            action,
            text,
            fire_at_utc,
        },
    );
    Ok(())
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    let manager = app.autolaunch();
    if enabled {
        manager.enable().map_err(|e| e.to_string())
    } else {
        manager.disable().map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn send_reminder_notification(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(&title)
        .body(&body)
        .show()
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn register_global_shortcut(app: AppHandle, registered: State<RegisteredShortcuts>, id: String, accelerator: String) -> Result<(), String> {
    if !matches!(id.as_str(), "toggle_window" | "open_clipboard" | "open_ai") { return Err("未知快捷键".into()); }
    let mut bindings = registered.0.lock().map_err(|_| "快捷键状态不可用".to_string())?;
    if bindings.get(&id) == Some(&accelerator) { return Ok(()); }
    let app_clone = app.clone();
    let action_id = id.clone();
    app.global_shortcut()
        .on_shortcut(accelerator.as_str(), move |_app, _shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            if action_id == "toggle_window" {
                toggle_main_window(&app_clone);
            } else if action_id == "open_clipboard" {
                show_and_navigate(&app_clone, "clipboard");
            } else if action_id == "open_ai" {
                show_and_navigate(&app_clone, "ai");
            }
        })
        .map_err(|e| format!("快捷键 {accelerator} 注册失败（可能已被占用）：{e}"))?;
    if let Some(old) = bindings.insert(id.clone(), accelerator.clone()) {
        if let Err(err) = app.global_shortcut().unregister(old.as_str()) {
            let _ = app.global_shortcut().unregister(accelerator.as_str());
            bindings.insert(id, old);
            return Err(err.to_string());
        }
    }
    Ok(())
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        if win.is_visible().unwrap_or(false) {
            let _ = win.hide();
        } else {
            if CENTER_ON_SHOW.load(Ordering::Relaxed) { let _ = win.center(); }
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
}

fn show_and_navigate(app: &AppHandle, target: &str) {
    if let Some(win) = app.get_webview_window("main") {
        if !win.is_visible().unwrap_or(false) && CENTER_ON_SHOW.load(Ordering::Relaxed) { let _ = win.center(); }
        let _ = win.show();
        let _ = win.set_focus();
        let _ = app.emit("quickdesk://navigate", target);
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open_item = MenuItem::with_id(app, "open", "打开 QuickDesk", true, None::<&str>)?;
    let new_note = MenuItem::with_id(app, "new_note", "新建笔记", true, None::<&str>)?;
    let new_todo = MenuItem::with_id(app, "new_todo", "新建待办", true, None::<&str>)?;
    let new_reminder = MenuItem::with_id(app, "new_reminder", "新建提醒", true, None::<&str>)?;
    let clipboard_item = MenuItem::with_id(app, "clipboard", "剪贴板历史", true, None::<&str>)?;
    let toggle_cb = MenuItem::with_id(app, "toggle_clipboard", "暂停/恢复剪贴板监听", true, None::<&str>)?;
    let settings_item = MenuItem::with_id(app, "settings", "设置", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出 QuickDesk", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &open_item,
            &PredefinedMenuItem::separator(app)?,
            &new_note,
            &new_todo,
            &new_reminder,
            &clipboard_item,
            &toggle_cb,
            &PredefinedMenuItem::separator(app)?,
            &settings_item,
            &quit_item,
        ],
    )?;

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("QuickDesk · 随手记")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_and_navigate(app, "home"),
            "new_note" => show_and_navigate(app, "new_note"),
            "new_todo" => show_and_navigate(app, "todos"),
            "new_reminder" => show_and_navigate(app, "new_reminder"),
            "clipboard" => show_and_navigate(app, "clipboard"),
            "toggle_clipboard" => {
                let _ = app.emit("quickdesk://toggle-clipboard", true);
            }
            "settings" => show_and_navigate(app, "settings"),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_and_navigate(app, "home");
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;
            let db_state = DbState::init(app_data_dir).map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
            app.manage(db_state);

            let cb_guard = ClipboardGuard::new();
            cb_guard.spawn_watcher(app.handle().clone());
            selection::spawn_global_selection_watcher(app.handle().clone());
            app.manage(cb_guard);
            app.manage(SelectionWatcherState::new(true));

            let _ = build_tray(app.handle());

            app.manage(RegisteredShortcuts::default());

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, WindowEvent::Focused(false)) && AUTO_HIDE.load(Ordering::Relaxed) {
                let _ = window.hide();
            }
            // PRD F01: Closing window hides to tray instead of exiting process
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            db_load_blob,
            db_save_blob,
            backup_before_update,
            scan_local_recovery,
            set_window_size_mode,
            write_clipboard_text,
            read_clipboard_text,
            save_ai_api_key,
            has_ai_api_key,
            get_ai_api_key_internal,
            ai_chat_proxy,
            save_service_key,
            has_service_key,
            profile_translate,
            set_global_selection_enabled,
            apply_live_window_settings,
            resize_selection_toolbar,
            hide_selection_toolbar,
            dispatch_selection_action,
            set_autostart,
            send_reminder_notification,
            register_global_shortcut,
        ])
        .run(tauri::generate_context!())
        .expect("error while running QuickDesk");
}
