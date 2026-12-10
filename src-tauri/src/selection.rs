use crate::clipboard::ClipboardGuard;
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::AppHandle;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalSelectionPayload {
    pub text: String,
    pub x: i32,
    pub y: i32,
}

pub struct SelectionWatcherState {
    pub enabled: Arc<AtomicBool>,
}

impl SelectionWatcherState {
    pub fn new(initial_enabled: bool) -> Self {
        #[cfg(windows)]
        win_impl::set_enabled(initial_enabled);
        Self {
            enabled: Arc::new(AtomicBool::new(initial_enabled)),
        }
    }

    pub fn set_enabled(&self, val: bool) {
        self.enabled.store(val, Ordering::SeqCst);
        #[cfg(windows)]
        win_impl::set_enabled(val);
    }
}

pub fn spawn_global_selection_watcher(app: AppHandle, cb_guard: ClipboardGuard) {
    #[cfg(windows)]
    win_impl::spawn(app, cb_guard);
    #[cfg(not(windows))]
    {
        let _ = (app, cb_guard);
    }
}

/// Resize the selection toolbar and re-clamp its position to stay completely inside the active monitor's work area.
pub fn resize_and_reposition_toolbar(app: &AppHandle, logical_w: f64, logical_h: f64) -> Result<(), String> {
    #[cfg(windows)]
    {
        win_impl::resize_and_reposition(app, logical_w, logical_h)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, logical_w, logical_h);
        Ok(())
    }
}

#[cfg(windows)]
mod win_impl {
    use super::GlobalSelectionPayload;
    use crate::clipboard::ClipboardGuard;
    use arboard::Clipboard;
    use std::sync::{
        atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering},
        mpsc, Mutex, OnceLock,
    };
    use std::thread;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};
    use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition};
    use windows_sys::Win32::Foundation::{LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_CONTROL,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetMessageW, SetWindowsHookExW, MSG, MSLLHOOKSTRUCT, WH_MOUSE_LL,
        WM_LBUTTONDOWN, WM_LBUTTONUP,
    };

    #[derive(Clone, Copy)]
    struct SelectionAnchor {
        center_x: i32,
        top_y: i32,
        bottom_y: i32,
    }

    enum HookSignal {
        Capture(SelectionAnchor, i32, i32),
        Hide(i32, i32),
    }

    static HOOK_TX: OnceLock<mpsc::Sender<HookSignal>> = OnceLock::new();
    static LAST_ANCHOR: OnceLock<Mutex<Option<SelectionAnchor>>> = OnceLock::new();
    static HOOK_ENABLED: AtomicBool = AtomicBool::new(true);
    static DOWN_POS: AtomicI64 = AtomicI64::new(0);
    static LAST_UP_MS: AtomicU64 = AtomicU64::new(0);
    static LAST_UP_POS: AtomicI64 = AtomicI64::new(0);

    pub fn set_enabled(val: bool) {
        HOOK_ENABLED.store(val, Ordering::SeqCst);
    }

    fn anchor_store() -> &'static Mutex<Option<SelectionAnchor>> {
        LAST_ANCHOR.get_or_init(|| Mutex::new(None))
    }

    fn pack_point(x: i32, y: i32) -> i64 {
        ((x as i64) << 32) | ((y as u32) as i64)
    }

    fn unpack_point(packed: i64) -> (i32, i32) {
        ((packed >> 32) as i32, (packed & 0xFFFF_FFFF) as i32)
    }

    fn now_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    fn is_point_in_toolbar(app: &AppHandle, x: i32, y: i32) -> bool {
        let Some(win) = app.get_webview_window("selection-toolbar") else {
            return false;
        };
        if !win.is_visible().unwrap_or(false) {
            return false;
        }
        let Ok(pos) = win.outer_position() else {
            return false;
        };
        let Ok(size) = win.outer_size() else {
            return false;
        };
        x >= pos.x
            && x <= pos.x + size.width as i32
            && y >= pos.y
            && y <= pos.y + size.height as i32
    }

    /// Query the exact physical work area (excluding taskbar) of the monitor containing `(x, y)`.
    fn get_monitor_work_area(x: i32, y: i32) -> RECT {
        unsafe {
            let pt = POINT { x, y };
            let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
            let mut info: MONITORINFO = std::mem::zeroed();
            info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            if !hmon.is_null() && GetMonitorInfoW(hmon, &mut info) != 0 {
                return info.rcWork;
            }
        }
        RECT {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        }
    }

    /// Find scale factor for the monitor containing `(x, y)` (falls back to window's scale_factor).
    fn get_scale_factor_at(app: &AppHandle, x: i32, y: i32, fallback: f64) -> f64 {
        if let Ok(monitors) = app.available_monitors() {
            for m in monitors {
                let pos = m.position();
                let size = m.size();
                if x >= pos.x
                    && x < pos.x + size.width as i32
                    && y >= pos.y
                    && y < pos.y + size.height as i32
                {
                    return m.scale_factor();
                }
            }
        }
        fallback
    }

    /// Compute clamped physical `(pos_x, pos_y)` right above the selected text,
    /// flipping below if near the top edge and clamping horizontally/vertically to monitor work area.
    fn compute_clamped_position(
        app: &AppHandle,
        anchor: SelectionAnchor,
        logical_w: f64,
        logical_h: f64,
        fallback_scale: f64,
    ) -> (i32, i32) {
        let work = get_monitor_work_area(anchor.center_x, anchor.top_y);
        let scale = get_scale_factor_at(app, anchor.center_x, anchor.top_y, fallback_scale);

        let tb_w = (logical_w * scale).round() as i32;
        let tb_h = (logical_h * scale).round() as i32;
        let margin = (8.0 * scale).round() as i32;
        let gap_above = (14.0 * scale).round() as i32;
        let gap_below = (22.0 * scale).round() as i32;

        // Center horizontally over the selection, clamped within monitor left/right edges
        let min_x = work.left + margin;
        let max_x = (work.right - tb_w - margin).max(min_x);
        let pos_x = (anchor.center_x - tb_w / 2).clamp(min_x, max_x);

        // Prefer placing directly above the top of the selection; flip below if top edge is too close
        let above_y = anchor.top_y - tb_h - gap_above;
        let min_y = work.top + margin;
        let max_y = (work.bottom - tb_h - margin).max(min_y);

        let pos_y = if above_y >= min_y {
            above_y.clamp(min_y, max_y)
        } else {
            let below_y = anchor.bottom_y + gap_below;
            below_y.clamp(min_y, max_y)
        };

        (pos_x, pos_y)
    }

    /// Resize the toolbar while keeping its top-left pill bar anchored in place
    /// (expands downward cleanly; only shifts up/left if it would overflow monitor work area).
    pub fn resize_and_reposition(app: &AppHandle, logical_w: f64, logical_h: f64) -> Result<(), String> {
        let Some(win) = app.get_webview_window("selection-toolbar") else {
            return Ok(());
        };
        let scale = win.scale_factor().unwrap_or(1.0);
        let current_pos = win.outer_position().ok();

        win.set_size(LogicalSize::new(logical_w, logical_h))
            .map_err(|e| e.to_string())?;

        if let Some(pos) = current_pos {
            let work = get_monitor_work_area(pos.x, pos.y);
            let tb_w = (logical_w * scale).round() as i32;
            let tb_h = (logical_h * scale).round() as i32;
            let margin = (8.0 * scale).round() as i32;

            let min_x = work.left + margin;
            let max_x = (work.right - tb_w - margin).max(min_x);
            let min_y = work.top + margin;
            let max_y = (work.bottom - tb_h - margin).max(min_y);

            let clamped_x = pos.x.clamp(min_x, max_x);
            let clamped_y = pos.y.clamp(min_y, max_y);

            if clamped_x != pos.x || clamped_y != pos.y {
                let _ = win.set_position(PhysicalPosition::new(clamped_x, clamped_y));
            }
        }
        Ok(())
    }

    unsafe extern "system" fn mouse_hook_proc(
        n_code: i32,
        w_param: WPARAM,
        l_param: LPARAM,
    ) -> LRESULT {
        if n_code >= 0 && HOOK_ENABLED.load(Ordering::Relaxed) {
            let info = &*(l_param as *const MSLLHOOKSTRUCT);
            let x = info.pt.x;
            let y = info.pt.y;

            if w_param == WM_LBUTTONDOWN as WPARAM {
                DOWN_POS.store(pack_point(x, y), Ordering::Relaxed);
            } else if w_param == WM_LBUTTONUP as WPARAM {
                let (dx0, dy0) = unpack_point(DOWN_POS.load(Ordering::Relaxed));
                let drag_dist = (x - dx0).abs().max((y - dy0).abs());

                let now = now_ms();
                let prev_ms = LAST_UP_MS.swap(now, Ordering::Relaxed);
                let (lx, ly) = unpack_point(LAST_UP_POS.swap(pack_point(x, y), Ordering::Relaxed));
                let is_dbl_click =
                    now.saturating_sub(prev_ms) <= 420 && (x - lx).abs() <= 6 && (y - ly).abs() <= 6;

                if let Some(tx) = HOOK_TX.get() {
                    if drag_dist >= 10 {
                        let anchor = SelectionAnchor {
                            center_x: (dx0 + x) / 2,
                            top_y: dy0.min(y),
                            bottom_y: dy0.max(y),
                        };
                        let _ = tx.send(HookSignal::Capture(anchor, x, y));
                    } else if is_dbl_click {
                        let anchor = SelectionAnchor {
                            center_x: x,
                            top_y: y,
                            bottom_y: y,
                        };
                        let _ = tx.send(HookSignal::Capture(anchor, x, y));
                    } else {
                        let _ = tx.send(HookSignal::Hide(x, y));
                    }
                }
            }
        }
        CallNextHookEx(std::ptr::null_mut(), n_code, w_param, l_param)
    }

    fn send_ctrl_c() {
        let make_key = |vk: u16, up: bool| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if up { KEYEVENTF_KEYUP } else { 0 },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let inputs = [
            make_key(VK_CONTROL, false),
            make_key(0x43, false),
            make_key(0x43, true),
            make_key(VK_CONTROL, true),
        ];
        unsafe {
            SendInput(
                inputs.len() as u32,
                inputs.as_ptr(),
                std::mem::size_of::<INPUT>() as i32,
            );
        }
    }

    pub fn spawn(app: AppHandle, cb_guard: ClipboardGuard) {
        let (tx, rx) = mpsc::channel::<HookSignal>();
        let _ = HOOK_TX.set(tx);

        thread::spawn(move || unsafe {
            let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook_proc), std::ptr::null_mut(), 0);
            if hook.is_null() {
                return;
            }
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {}
        });

        thread::spawn(move || {
            const PROBE: &str = "__QD_SEL_PROBE__";

            while let Ok(sig) = rx.recv() {
                match sig {
                    HookSignal::Hide(x, y) => {
                        if is_point_in_toolbar(&app, x, y) {
                            continue;
                        }
                        if let Some(win) = app.get_webview_window("selection-toolbar") {
                            if win.is_visible().unwrap_or(false) {
                                let _ = win.hide();
                            }
                        }
                    }
                    HookSignal::Capture(anchor, x, y) => {
                        if !HOOK_ENABLED.load(Ordering::SeqCst) || is_point_in_toolbar(&app, x, y) {
                            continue;
                        }
                        thread::sleep(Duration::from_millis(55));

                        cb_guard.set_suppress(true);
                        let old_clip = Clipboard::new().ok().and_then(|mut c| c.get_text().ok());
                        if let Ok(mut c) = Clipboard::new() {
                            let _ = c.set_text(PROBE.to_string());
                        }

                        send_ctrl_c();
                        thread::sleep(Duration::from_millis(85));

                        let captured = Clipboard::new().ok().and_then(|mut c| c.get_text().ok());

                        if let Some(old) = old_clip {
                            if let Ok(mut c) = Clipboard::new() {
                                let _ = c.set_text(old);
                            }
                        }
                        thread::sleep(Duration::from_millis(40));
                        cb_guard.set_suppress(false);

                        if let Some(text) = captured {
                            let trimmed = text.trim();
                            if !trimmed.is_empty() && trimmed != PROBE && trimmed.len() <= 8000 {
                                if let Ok(mut guard) = anchor_store().lock() {
                                    *guard = Some(anchor);
                                }
                                if let Some(win) = app.get_webview_window("selection-toolbar") {
                                    let logical_w = 348.0;
                                    let logical_h = 54.0;
                                    let fallback_scale = win.scale_factor().unwrap_or(1.0);
                                    let (pos_x, pos_y) = compute_clamped_position(
                                        &app,
                                        anchor,
                                        logical_w,
                                        logical_h,
                                        fallback_scale,
                                    );
                                    let _ = win.set_size(LogicalSize::new(logical_w, logical_h));
                                    let _ = win.set_position(PhysicalPosition::new(pos_x, pos_y));
                                    let _ = win.emit(
                                        "quickdesk://selection-captured",
                                        GlobalSelectionPayload {
                                            text: trimmed.to_string(),
                                            x: anchor.center_x,
                                            y: anchor.top_y,
                                        },
                                    );
                                    let _ = win.show();
                                    // Re-apply position after show to guarantee accuracy on mixed-DPI displays
                                    let _ = win.set_position(PhysicalPosition::new(pos_x, pos_y));
                                }
                            }
                        }
                    }
                }
            }
        });
    }
}
