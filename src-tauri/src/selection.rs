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

#[cfg(windows)]
mod win_impl {
    use super::GlobalSelectionPayload;
    use crate::clipboard::ClipboardGuard;
    use arboard::Clipboard;
    use std::sync::{
        atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering},
        mpsc, OnceLock,
    };
    use std::thread;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};
    use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition};
    use windows_sys::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_CONTROL,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetForegroundWindow, GetMessageW, GetWindowThreadProcessId,
        SetWindowsHookExW, MSG, MSLLHOOKSTRUCT, WH_MOUSE_LL, WM_LBUTTONDOWN, WM_LBUTTONUP,
    };

    enum HookSignal {
        Capture(i32, i32),
        Hide,
    }

    static HOOK_TX: OnceLock<mpsc::Sender<HookSignal>> = OnceLock::new();
    static HOOK_ENABLED: AtomicBool = AtomicBool::new(true);
    static DOWN_POS: AtomicI64 = AtomicI64::new(0);
    static LAST_UP_MS: AtomicU64 = AtomicU64::new(0);
    static LAST_UP_POS: AtomicI64 = AtomicI64::new(0);

    pub fn set_enabled(val: bool) {
        HOOK_ENABLED.store(val, Ordering::SeqCst);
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

    unsafe fn is_own_window_foreground() -> bool {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return false;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        pid == GetCurrentProcessId()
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
                if !is_own_window_foreground() {
                    let (dx0, dy0) = unpack_point(DOWN_POS.load(Ordering::Relaxed));
                    let drag_dist = (x - dx0).abs().max((y - dy0).abs());

                    let now = now_ms();
                    let prev_ms = LAST_UP_MS.swap(now, Ordering::Relaxed);
                    let (lx, ly) = unpack_point(LAST_UP_POS.swap(pack_point(x, y), Ordering::Relaxed));
                    let is_dbl_click =
                        now.saturating_sub(prev_ms) <= 420 && (x - lx).abs() <= 6 && (y - ly).abs() <= 6;

                    if let Some(tx) = HOOK_TX.get() {
                        if drag_dist >= 10 || is_dbl_click {
                            let _ = tx.send(HookSignal::Capture(x, y));
                        } else {
                            let _ = tx.send(HookSignal::Hide);
                        }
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
            make_key(0x43, false), // 'C'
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

        // Thread 1: Win32 Low-Level Mouse Hook message loop
        thread::spawn(move || unsafe {
            let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook_proc), std::ptr::null_mut(), 0);
            if hook.is_null() {
                return;
            }
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {}
        });

        // Thread 2: Selection capture & floating toolbar positioning worker
        thread::spawn(move || {
            const PROBE: &str = "__QD_SEL_PROBE__";

            while let Ok(sig) = rx.recv() {
                match sig {
                    HookSignal::Hide => {
                        if let Some(win) = app.get_webview_window("selection-toolbar") {
                            if win.is_visible().unwrap_or(false) {
                                let _ = win.hide();
                            }
                        }
                    }
                    HookSignal::Capture(x, y) => {
                        if !HOOK_ENABLED.load(Ordering::SeqCst) {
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

                        // Restore previous clipboard content immediately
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
                                if let Some(win) = app.get_webview_window("selection-toolbar") {
                                    let _ = win.set_size(LogicalSize::new(392.0, 56.0));
                                    let pos_x = (x - 180).max(16);
                                    let pos_y = (y - 68).max(16);
                                    let _ = win.set_position(PhysicalPosition::new(pos_x, pos_y));
                                    let _ = win.emit(
                                        "quickdesk://selection-captured",
                                        GlobalSelectionPayload {
                                            text: trimmed.to_string(),
                                            x,
                                            y,
                                        },
                                    );
                                    let _ = win.show();
                                }
                            }
                        }
                    }
                }
            }
        });
    }
}
