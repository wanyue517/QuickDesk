mod clipboard;
mod db;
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
fn db_load_blob(state: State<DbState>, key: String) -> Result<Option<String>, String> {
    state.load_blob(&key)
}

#[tauri::command]
fn db_save_blob(state: State<DbState>, key: String, value: String) -> Result<(), String> {
    state.save_blob(&key, &value)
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
) -> Result<AiHttpResponse, String> {
    let key = match override_api_key.filter(|k| !k.trim().is_empty()) {
        Some(k) => k.trim().to_string(),
        None => secrets::get_ai_api_key(&state)?
            .ok_or_else(|| "尚未配置 API Key".to_string())?,
    };

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(timeout_ms.clamp(3000, 120000)))
        .build()
        .map_err(|e| format!("网络客户端初始化失败: {e}"))?;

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

    let res = client
        .post(&endpoint)
        .header("Content-Type", "application/json")
        .header("Authorization", format!("Bearer {key}"))
        .json(&payload)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "请求超时，请检查网络或代理设置".to_string()
            } else {
                format!("网络连接失败: {e}")
            }
        })?;

    let status = res.status().as_u16();
    let body = res.text().await.unwrap_or_default();
    Ok(AiHttpResponse { status, body })
}

// Translation traffic follows the OS/environment proxy by default. A user
// supplied proxy applies only to translation, not the configured AI endpoint.
fn translation_client(proxy: Option<&str>) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(6))
        .timeout(std::time::Duration::from_secs(12))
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
async fn http_get_proxy(url: String, proxy_url: Option<String>) -> Result<String, String> {
    let client = translation_client(proxy_url.as_deref())?;
    translation_response(client.get(&url)).await?.text().await.map_err(translation_network_error)
}

fn parse_mymemory(json: &serde_json::Value) -> Result<String, String> {
    let status = json.get("responseStatus").and_then(|value| {
        value.as_u64().or_else(|| value.as_str().and_then(|s| s.parse().ok()))
    });
    if status != Some(200) {
        return Err(match status {
            Some(429) => "MyMemory 免费额度或频率限制".into(),
            Some(code) => format!("MyMemory 服务错误码 {code}"),
            None => "MyMemory 响应缺少状态码".into(),
        });
    }
    nonempty(json.pointer("/responseData/translatedText").and_then(|v| v.as_str()))
}

fn nonempty(value: Option<&str>) -> Result<String, String> {
    value.map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned)
        .ok_or_else(|| "接口未返回有效译文".into())
}

async fn translate_with_provider(client: &reqwest::Client, provider: &str, text: &str, target: &str) -> Result<String, String> {
    let zh = target == "zh";
    match provider {
        "mymemory" => {
            let pair = if zh { "en|zh-CN" } else { "zh-CN|en" };
            let json = translation_json(client.get("https://api.mymemory.translated.net/get")
                .query(&[("q", text), ("langpair", pair)])).await?;
            parse_mymemory(&json)
        }
        "google" => {
            let json = translation_json(client.get("https://translate.googleapis.com/translate_a/single")
                .query(&[("client", "gtx"), ("sl", "auto"), ("tl", if zh { "zh-CN" } else { "en" }), ("dt", "t"), ("q", text)])).await?;
            let translated = json.get(0).and_then(|v| v.as_array())
                .map(|parts| parts.iter().filter_map(|p| p.get(0).and_then(|v| v.as_str())).collect::<Vec<_>>().join(""));
            nonempty(translated.as_deref())
        }
        "edge" => {
            let token = translation_response(client.get("https://edge.microsoft.com/translate/auth")).await
                .map_err(|err| format!("获取 Edge 翻译令牌失败: {err}"))?
                .text().await.map_err(translation_network_error)?;
            if token.trim().split('.').count() != 3 {
                return Err("Edge 翻译令牌无效，网页接口可能已变更".into());
            }
            let lang = if zh { "zh-Hans" } else { "en" };
            let json = translation_json(client.post("https://api-edge.cognitive.microsofttranslator.com/translate")
                .query(&[("api-version", "3.0"), ("to", lang)])
                .bearer_auth(token.trim())
                .json(&serde_json::json!([{ "Text": text }]))).await?;
            nonempty(json.pointer("/0/translations/0/text").and_then(|v| v.as_str()))
        }
        "youdao" => {
            let json = translation_json(client.get("https://fanyi.youdao.com/translate")
                .query(&[("doctype", "json"), ("type", if zh { "EN2ZH_CN" } else { "ZH_CN2EN" }), ("i", text)])).await?;
            if let Some(code) = json.get("errorCode") {
                if code.as_i64() != Some(0) && code.as_str() != Some("0") {
                    return Err("有道网页接口拒绝请求或已变更".into());
                }
            }
            let output = json.get("translateResult").and_then(|v| v.as_array())
                .map(|paras| paras.iter().filter_map(|p| p.as_array())
                    .map(|segs| segs.iter().filter_map(|s| s.get("tgt").and_then(|v| v.as_str())).collect::<Vec<_>>().join(""))
                    .collect::<Vec<_>>().join("\n"));
            nonempty(output.as_deref())
        }
        _ => Err("不支持的翻译源".into()),
    }
}

#[tauri::command]
fn save_translation_api_key(provider: String, api_key: String) -> Result<(), String> {
    secrets::save_translation_key(&provider, &api_key)
}

#[tauri::command]
fn has_translation_api_key(provider: String) -> Result<bool, String> {
    Ok(secrets::get_translation_key(&provider)?.is_some())
}

#[tauri::command]
async fn official_translate(text: String, target: String, provider: String, proxy_url: Option<String>, azure_region: Option<String>) -> Result<String, String> {
    let key = secrets::get_translation_key(&provider)?.ok_or_else(|| "请先在设置中保存此翻译服务的 API Key".to_string())?;
    if text.trim().is_empty() { return Err("没有可翻译的内容".into()); }
    if !matches!(target.as_str(), "zh" | "en") { return Err("不支持的目标语言".into()); }
    let client = translation_client(proxy_url.as_deref())?;
    let zh = target == "zh";
    match provider.as_str() {
        "azure" => {
            let mut request = client.post("https://api.cognitive.microsofttranslator.com/translate")
                .query(&[("api-version", "3.0"), ("to", if zh { "zh-Hans" } else { "en" })])
                .header("Ocp-Apim-Subscription-Key", key)
                .json(&serde_json::json!([{ "Text": text }]));
            if let Some(region) = azure_region.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                request = request.header("Ocp-Apim-Subscription-Region", region);
            }
            let json = translation_json(request).await?;
            nonempty(json.pointer("/0/translations/0/text").and_then(|v| v.as_str()))
        }
        "deepl" => {
            let endpoint = if key.ends_with(":fx") { "https://api-free.deepl.com/v2/translate" } else { "https://api.deepl.com/v2/translate" };
            let json = translation_json(client.post(endpoint)
                .header("Authorization", format!("DeepL-Auth-Key {key}"))
                .json(&serde_json::json!({"text":[text],"target_lang":if zh {"ZH-HANS"} else {"EN-US"}}))).await?;
            nonempty(json.pointer("/translations/0/text").and_then(|v| v.as_str()))
        }
        _ => Err("不支持的翻译服务".into()),
    }
}

#[tauri::command]
async fn builtin_translate(text: String, target: String, provider: Option<String>, proxy_url: Option<String>) -> Result<String, String> {
    let text = text.trim();
    if text.is_empty() { return Err("没有可翻译的内容".into()); }
    if !matches!(target.as_str(), "zh" | "en") { return Err("不支持的目标语言".into()); }
    let provider = provider.as_deref().unwrap_or("builtin");
    let client = translation_client(proxy_url.as_deref())?;
    let sources: &[&str] = if provider == "builtin" {
        &["mymemory", "google"]
    } else {
        std::slice::from_ref(&provider)
    };
    let mut failures = Vec::new();
    for &source in sources {
        match translate_with_provider(&client, source, text, &target).await {
            Ok(output) => return Ok(output),
            Err(error) => failures.push(format!("{source}: {error}")),
        }
    }
    Err(failures.join("\n"))
}

#[cfg(test)]
mod translation_tests {
    use super::*;
    #[test]
    fn parses_mymemory_status_and_rejects_quota_errors() {
        for status in [serde_json::json!(200), serde_json::json!("200")] {
            let json = serde_json::json!({"responseStatus":status,"responseData":{"translatedText":"早上好"}});
            assert_eq!(parse_mymemory(&json).unwrap(), "早上好");
        }
        let error = serde_json::json!({"responseStatus":429,"responseData":{"translatedText":"quota exceeded"}});
        assert!(parse_mymemory(&error).is_err());
    }
    #[test]
    fn rejects_proxy_credentials_and_invalid_schemes() {
        assert!(translation_client(Some("http://user:pass@localhost:7897")).is_err());
        assert!(translation_client(Some("ftp://localhost:7897")).is_err());
        assert!(translation_client(Some("direct")).is_ok());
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
            set_window_size_mode,
            write_clipboard_text,
            read_clipboard_text,
            save_ai_api_key,
            has_ai_api_key,
            get_ai_api_key_internal,
            ai_chat_proxy,
            http_get_proxy,
            builtin_translate,
            save_translation_api_key,
            has_translation_api_key,
            official_translate,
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
