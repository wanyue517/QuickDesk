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

#[tauri::command]
async fn http_get_proxy(url: String) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .get(&url)
        .header("User-Agent", "QuickDesk/0.1")
        .send()
        .await
        .map_err(|e| format!("网络请求失败: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status().as_u16()));
    }
    res.text().await.map_err(|e| e.to_string())
}

/// Built-in multi-source China-accessible translator (Bing/Edge -> Youdao -> MyMemory).
#[tauri::command]
async fn builtin_translate(text: String, target: String, provider: Option<String>) -> Result<String, String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err("没有可翻译的内容".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(4))
        .build()
        .map_err(|e| e.to_string())?;

    let is_zh = target == "zh";
    let provider = provider.as_deref().unwrap_or("builtin");
    if !matches!(provider, "builtin" | "edge" | "youdao" | "mymemory" | "google") {
        return Err("不支持的翻译源".into());
    }

    // Edge web endpoint (best effort, not an official supported API).
    if matches!(provider, "builtin" | "edge") {
    if let Ok(auth_res) = client
        .get("https://edge.microsoft.com/translate/auth")
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
        .send()
        .await
    {
        if auth_res.status().is_success() {
            if let Ok(token) = auth_res.text().await {
                let to_lang = if is_zh { "zh-Hans" } else { "en" };
                let url = format!(
                    "https://api-edge.cognitive.microsofttranslator.com/translate?from=&to={to_lang}&api-version=3.0"
                );
                if let Ok(tr_res) = client
                    .post(&url)
                    .header("Authorization", format!("Bearer {}", token.trim()))
                    .header("Content-Type", "application/json")
                    .json(&serde_json::json!([{ "Text": trimmed }]))
                    .send()
                    .await
                {
                    if tr_res.status().is_success() {
                        if let Ok(json) = tr_res.json::<serde_json::Value>().await {
                            if let Some(out) = json
                                .get(0)
                                .and_then(|v| v.get("translations"))
                                .and_then(|v| v.get(0))
                                .and_then(|v| v.get("text"))
                                .and_then(|v| v.as_str())
                            {
                                let cleaned = out.trim();
                                if !cleaned.is_empty() {
                                    return Ok(cleaned.to_string());
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    }
    // Youdao web endpoint.
    if matches!(provider, "builtin" | "youdao") {
    if let Ok(yd_res) = client
        .get("https://fanyi.youdao.com/translate")
        .query(&[("doctype", "json"), ("type", if is_zh { "EN2ZH_CN" } else { "ZH_CN2EN" }), ("i", trimmed)])
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
        .send()
        .await
    {
        if yd_res.status().is_success() {
            if let Ok(json) = yd_res.json::<serde_json::Value>().await {
                if let Some(paras) = json.get("translateResult").and_then(|v| v.as_array()) {
                    let mut lines = Vec::new();
                    for p in paras {
                        if let Some(segs) = p.as_array() {
                            let line: String = segs
                                .iter()
                                .filter_map(|s| s.get("tgt").and_then(|t| t.as_str()))
                                .collect();
                            if !line.trim().is_empty() {
                                lines.push(line);
                            }
                        }
                    }
                    let joined = lines.join("\n").trim().to_string();
                    if !joined.is_empty() {
                        return Ok(joined);
                    }
                }
            }
        }
    }

    }
    // MyMemory public API.
    if matches!(provider, "builtin" | "mymemory") {
    let langpair = if is_zh { "en|zh-CN" } else { "zh-CN|en" };
    if let Ok(mm_res) = client
        .get("https://api.mymemory.translated.net/get")
        .query(&[("q", trimmed), ("langpair", langpair)])
        .send()
        .await
    {
        if mm_res.status().is_success() {
            if let Ok(json) = mm_res.json::<serde_json::Value>().await {
                if json.get("responseStatus").and_then(|v| v.as_i64()) == Some(200) {
                if let Some(out) = json
                    .get("responseData")
                    .and_then(|v| v.get("translatedText"))
                    .and_then(|v| v.as_str())
                {
                    let cleaned = out.trim();
                    if !cleaned.is_empty() {
                        return Ok(cleaned.to_string());
                    }
                }
            }
        }
    }

    }
    }
    // Google web endpoint (best effort; availability depends on network and provider).
    if matches!(provider, "builtin" | "google") {
        if let Ok(response) = client.get("https://translate.googleapis.com/translate_a/single")
            .query(&[("client", "gtx"), ("sl", "auto"), ("tl", if is_zh { "zh-CN" } else { "en" }), ("dt", "t"), ("q", trimmed)])
            .send().await {
            if response.status().is_success() {
                if let Ok(json) = response.json::<serde_json::Value>().await {
                    if let Some(parts) = json.get(0).and_then(|v| v.as_array()) {
                        let output = parts.iter().filter_map(|v| v.get(0).and_then(|v| v.as_str())).collect::<Vec<_>>().join("");
                        if !output.trim().is_empty() { return Ok(output); }
                    }
                }
            }
        }
    }
    Err("所选翻译服务暂不可用，请检查网络、额度或切换翻译源".to_string())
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
    if let Some(old) = bindings.insert(id, accelerator.clone()) {
        if let Err(err) = app.global_shortcut().unregister(old.as_str()) {
            let _ = app.global_shortcut().unregister(accelerator.as_str());
            if let Some((_, value)) = bindings.iter_mut().find(|(_, value)| **value == accelerator) { *value = old; }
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
