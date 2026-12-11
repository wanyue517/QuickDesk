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
    pub above: bool,
    pub capture_id: u64,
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

pub fn spawn_global_selection_watcher(app: AppHandle) {
    #[cfg(windows)]
    win_impl::spawn(app);
    #[cfg(not(windows))]
    let _ = app;
}

pub fn hide_toolbar(app: &AppHandle) {
    #[cfg(windows)]
    win_impl::hide_toolbar(app);
    #[cfg(not(windows))]
    let _ = app;
}

pub fn resize_and_reposition_toolbar(app: &AppHandle, logical_w: f64, logical_h: f64, capture_id: u64) -> Result<(), String> {
    #[cfg(windows)]
    return win_impl::resize_and_reposition(app, logical_w, logical_h, capture_id);
    #[cfg(not(windows))]
    {
        let _ = (app, logical_w, logical_h, capture_id);
        Ok(())
    }
}

#[cfg(windows)]
mod win_impl {
    use super::GlobalSelectionPayload;
    use std::sync::{
        atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering},
        mpsc, Mutex, OnceLock,
    };
    use std::thread;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};
    use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
    use windows::Win32::Foundation::POINT as AutomationPoint;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
        SAFEARRAY,
    };
    use windows::Win32::System::Ole::{
        SafeArrayAccessData, SafeArrayDestroy, SafeArrayGetDim, SafeArrayGetLBound,
        SafeArrayGetUBound, SafeArrayGetVartype, SafeArrayUnaccessData,
    };
    use windows::Win32::System::Variant::VT_R8;
    use windows::Win32::UI::Accessibility::{
        CUIAutomation8, IUIAutomation2, IUIAutomationElement, IUIAutomationTextPattern, IUIAutomationTextRange,
        UIA_TextPatternId,
    };
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED};
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetForegroundWindow, GetMessageW, GetWindowRect, GetWindowThreadProcessId, IsWindowVisible,
        SetWindowPos, SetWindowsHookExW, HWND_TOPMOST, MA_NOACTIVATE, MSG, MSLLHOOKSTRUCT,
        SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW,
        WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEWHEEL,
        WM_MOUSEACTIVATE, WM_MOUSEHWHEEL, WM_RBUTTONDOWN, WM_SYSKEYDOWN,
    };

    const BAR_WIDTH: f64 = 392.0;
    const BAR_HEIGHT: f64 = 46.0;
    // Reserve the same maximum expansion geometry for every capture so that
    // opening/closing a panel can never shift the primary row on screen.
    const MAX_PANEL_HEIGHT: f64 = 236.0;
    const MAX_TEXT_BYTES: usize = 8000;

    #[derive(Clone, Copy)]
    struct SelectionAnchor {
        center_x: i32,
        top_y: i32,
        bottom_y: i32,
    }

    #[derive(Clone, Copy)]
    struct Placement {
        anchor: SelectionAnchor,
        above: bool,
        work: RECT,
        scale: f64,
    }

    #[derive(Clone, Copy)]
    struct ToolbarCapture {
        placement: Placement,
        id: u64,
    }

    enum HookSignal {
        Capture { start: (i32, i32), end: (i32, i32), foreground: isize, generation: u64 },
        Dismiss { point: Option<(i32, i32)>, generation: u64 },
    }

    static HOOK_TX: OnceLock<mpsc::Sender<HookSignal>> = OnceLock::new();
    static CAPTURE: Mutex<Option<ToolbarCapture>> = Mutex::new(None);
    static HOOK_ENABLED: AtomicBool = AtomicBool::new(true);
    static ACTIVE: AtomicBool = AtomicBool::new(false);
    static INPUT_GENERATION: AtomicU64 = AtomicU64::new(0);
    static DOWN_POS: AtomicI64 = AtomicI64::new(0);
    static TOOLBAR_HWND: AtomicI64 = AtomicI64::new(0);
    static LEFT_DOWN: AtomicBool = AtomicBool::new(false);
    static LAST_UP_MS: AtomicU64 = AtomicU64::new(0);
    static LAST_UP_POS: AtomicI64 = AtomicI64::new(0);

    pub fn set_enabled(val: bool) {
        let previous = HOOK_ENABLED.swap(val, Ordering::SeqCst);
        if previous && !val {
            LEFT_DOWN.store(false, Ordering::Relaxed);
            dismiss(None);
        }
    }

    fn pack_point(x: i32, y: i32) -> i64 {
        ((x as i64) << 32) | ((y as u32) as i64)
    }

    fn unpack_point(packed: i64) -> (i32, i32) {
        ((packed >> 32) as i32, packed as i32)
    }

    fn distance(a: (i32, i32), b: (i32, i32)) -> i32 {
        (a.0 - b.0).abs().max((a.1 - b.1).abs())
    }

    fn dismiss(point: Option<(i32, i32)>) {
        let generation = INPUT_GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
        if ACTIVE.load(Ordering::Relaxed) {
            if let Some(tx) = HOOK_TX.get() {
                let _ = tx.send(HookSignal::Dismiss { point, generation });
            }
        }
    }

    fn inside_visible_toolbar(point: (i32, i32)) -> bool {
        let hwnd = TOOLBAR_HWND.load(Ordering::Relaxed) as isize as HWND;
        if hwnd.is_null() { return false; }
        let mut rect: RECT = unsafe { std::mem::zeroed() };
        (unsafe { IsWindowVisible(hwnd) != 0 && GetWindowRect(hwnd, &mut rect) != 0 })
            && point.0 >= rect.left && point.0 < rect.right && point.1 >= rect.top && point.1 < rect.bottom
    }

    unsafe extern "system" fn mouse_hook_proc(n_code: i32, w_param: WPARAM, l_param: LPARAM) -> LRESULT {
        if n_code >= 0 && HOOK_ENABLED.load(Ordering::Relaxed) {
            let info = &*(l_param as *const MSLLHOOKSTRUCT);
            let point = (info.pt.x, info.pt.y);
            match w_param as u32 {
                WM_LBUTTONDOWN => {
                    if inside_visible_toolbar(point) {
                        LEFT_DOWN.store(false, Ordering::Relaxed);
                        return CallNextHookEx(std::ptr::null_mut(), n_code, w_param, l_param);
                    }
                    dismiss(Some(point));
                    DOWN_POS.store(pack_point(point.0, point.1), Ordering::Relaxed);
                    LEFT_DOWN.store(true, Ordering::Relaxed);
                }
                WM_LBUTTONUP if LEFT_DOWN.swap(false, Ordering::Relaxed) => {
                    let start = unpack_point(DOWN_POS.load(Ordering::Relaxed));
                    let now = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map_or(0, |d| d.as_millis() as u64);
                    let previous = LAST_UP_MS.swap(now, Ordering::Relaxed);
                    let last_point = unpack_point(LAST_UP_POS.swap(
                        pack_point(point.0, point.1), Ordering::Relaxed,
                    ));
                    let double_click = now.saturating_sub(previous) <= 420
                        && distance(point, last_point) <= 6;
                    if distance(start, point) >= 4 || double_click {
                        if let Some(tx) = HOOK_TX.get() {
                            ACTIVE.store(true, Ordering::Relaxed);
                            let generation = INPUT_GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
                            let _ = tx.send(HookSignal::Capture {
                                start,
                                end: point,
                                foreground: GetForegroundWindow() as isize,
                                generation,
                            });
                        }
                    }
                }
                WM_RBUTTONDOWN | WM_MOUSEWHEEL | WM_MOUSEHWHEEL => {
                    if !inside_visible_toolbar(point) { dismiss(Some(point)); }
                },
                _ => {}
            }
        }
        CallNextHookEx(std::ptr::null_mut(), n_code, w_param, l_param)
    }

    unsafe extern "system" fn keyboard_hook_proc(n_code: i32, w_param: WPARAM, l_param: LPARAM) -> LRESULT {
        if n_code >= 0 && HOOK_ENABLED.load(Ordering::Relaxed) && matches!(w_param as u32, WM_KEYDOWN | WM_SYSKEYDOWN) {
            dismiss(None);
        }
        CallNextHookEx(std::ptr::null_mut(), n_code, w_param, l_param)
    }

    fn point_in_toolbar(win: &WebviewWindow, point: (i32, i32)) -> bool {
        let Ok(hwnd) = win.hwnd() else { return false };
        let mut rect = unsafe { std::mem::zeroed() };
        unsafe {
            IsWindowVisible(hwnd.0) != 0 && GetWindowRect(hwnd.0, &mut rect) != 0
                && point.0 >= rect.left && point.0 < rect.right
                && point.1 >= rect.top && point.1 < rect.bottom
        }
    }

    unsafe extern "system" fn toolbar_subclass(
        hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM, _: usize, _: usize,
    ) -> LRESULT {
        if message == WM_MOUSEACTIVATE {
            // Keep the click for the WebView without activating its top-level window.
            return MA_NOACTIVATE as LRESULT;
        }
        DefSubclassProc(hwnd, message, wparam, lparam)
    }

    struct BoundingRectangles(*mut SAFEARRAY);

    impl Drop for BoundingRectangles {
        fn drop(&mut self) {
            unsafe { let _ = SafeArrayDestroy(self.0); }
        }
    }

    unsafe fn text_anchor(range: &IUIAutomationTextRange, end: (i32, i32)) -> Option<SelectionAnchor> {
        let array = range.GetBoundingRectangles().ok()?;
        if array.is_null() {
            return None;
        }
        let array = BoundingRectangles(array);
        if SafeArrayGetDim(array.0) != 1 || SafeArrayGetVartype(array.0).ok()? != VT_R8 {
            return None;
        }
        let count = SafeArrayGetUBound(array.0, 1).ok()? - SafeArrayGetLBound(array.0, 1).ok()? + 1;
        if count <= 0 || count % 4 != 0 {
            return None;
        }
        let mut data = std::ptr::null_mut();
        SafeArrayAccessData(array.0, &mut data).ok()?;
        let mut nearest = None;
        let mut nearest_distance = i32::MAX;
        let mut top_y = i32::MAX;
        let mut bottom_y = i32::MIN;
        for rect in std::slice::from_raw_parts(data.cast::<f64>(), count as usize).chunks_exact(4) {
            if !rect.iter().all(|value| value.is_finite()) || rect[2] <= 0.0 || rect[3] <= 0.0 {
                continue;
            }
            let left = rect[0].floor() as i32;
            let right = (rect[0] + rect[2]).ceil() as i32;
            let top = rect[1].floor() as i32;
            let bottom = (rect[1] + rect[3]).ceil() as i32;
            top_y = top_y.min(top);
            bottom_y = bottom_y.max(bottom);
            let delta = distance(end, (end.0.clamp(left, right), end.1.clamp(top, bottom)));
            if delta < nearest_distance {
                nearest_distance = delta;
                nearest = Some((rect[0] + rect[2] / 2.0).round() as i32);
            }
        }
        let _ = SafeArrayUnaccessData(array.0);
        Some(SelectionAnchor { center_x: nearest?, top_y, bottom_y })
    }

    fn process_id(hwnd: isize) -> u32 {
        if hwnd == 0 { return 0; }
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd as HWND, &mut pid); }
        pid
    }

    unsafe fn selection_from_element(
        automation: &IUIAutomation2,
        mut element: IUIAutomationElement,
        start: (i32, i32),
        end: (i32, i32),
    ) -> Option<(String, SelectionAnchor)> {
        let walker = automation.RawViewWalker().ok()?;
        for _ in 0..12 {
            // Never inspect a password control or its parent for selected text.
            match element.CurrentIsPassword() {
                Ok(password) if !password.as_bool() => {}
                _ => return None,
            }
            if let Ok(pattern) = element.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId) {
                if let Ok(ranges) = pattern.GetSelection() {
                    let mut parts = Vec::new();
                    let mut bytes = 0;
                    let mut anchor: Option<SelectionAnchor> = None;
                    if let Ok(count) = ranges.Length() {
                        for i in 0..count {
                            let Ok(range) = ranges.GetElement(i) else { continue };
                            let Ok(value) = range.GetText((MAX_TEXT_BYTES + 1) as i32) else { continue };
                            let text = value.to_string();
                            if text.trim().is_empty() { continue; }
                            bytes += text.len() + usize::from(!parts.is_empty());
                            if bytes > MAX_TEXT_BYTES { return None; }
                            if let Some(bounds) = text_anchor(&range, end) {
                                anchor = Some(match anchor {
                                    Some(old) => SelectionAnchor {
                                        center_x: old.center_x,
                                        top_y: old.top_y.min(bounds.top_y),
                                        bottom_y: old.bottom_y.max(bounds.bottom_y),
                                    },
                                    None => bounds,
                                });
                            }
                            parts.push(text);
                        }
                    }
                    if !parts.is_empty() {
                        return Some((parts.join("\n").trim().to_string(), anchor.unwrap_or(SelectionAnchor {
                            center_x: end.0,
                            top_y: start.1.min(end.1) - 10,
                            bottom_y: start.1.max(end.1) + 10,
                        })));
                    }
                }
            }
            element = walker.GetParentElement(&element).ok()?;
        }
        None
    }

    unsafe fn read_selection(
        automation: &IUIAutomation2,
        start: (i32, i32),
        end: (i32, i32),
        foreground: isize,
    ) -> Option<(String, SelectionAnchor)> {
        let source_pid = process_id(foreground);
        // Check the endpoint first, then the origin. Some providers only expose
        // a document text pattern on the control under the mouse-up point.
        let mut candidates = Vec::new();
        for point in [end, start] {
            if let Ok(element) = automation.ElementFromPoint(AutomationPoint { x: point.0, y: point.1 }) {
                if element.CurrentIsPassword().map_or(true, |value| value.as_bool()) {
                    return None;
                }
                candidates.push(element);
            }
            if start == end { break; }
        }
        // Editors and browsers often expose TextPattern on the focused document,
        // rather than the child returned by ElementFromPoint.
        let focused = automation.GetFocusedElement().ok().filter(|element| {
            source_pid != 0 && element.CurrentProcessId().ok().map(|pid| pid as u32) == Some(source_pid)
        });
        if let Some(element) = focused.as_ref() {
            if element.CurrentIsPassword().map_or(true, |value| value.as_bool()) { return None; }
        }
        // Try hit-tested elements before focused fallback, so unrelated retained
        // selections in another control are not preferred.
        for element in candidates.into_iter().chain(focused) {
            if let Some(selection) = selection_from_element(automation, element, start, end) {
                return Some(selection);
            }
        }
        None
    }

    fn placement_at(win: &WebviewWindow, anchor: SelectionAnchor) -> Option<Placement> {
        let point = POINT { x: anchor.center_x, y: anchor.top_y };
        let work = unsafe {
            let monitor = MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST);
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..std::mem::zeroed()
            };
            if GetMonitorInfoW(monitor, &mut info) == 0 {
                return None;
            }
            info.rcWork
        };
        let scale = win.monitor_from_point(point.x as f64, point.y as f64)
            .ok().flatten().map_or(1.0, |monitor| monitor.scale_factor());
        let mut placement = Placement { anchor, work, scale, above: true };
        let above_space = available_height(placement);
        placement.above = false;
        let below_space = available_height(placement);
        // Prefer the roomier side, especially for the expandable panels.
        placement.above = above_space >= below_space;
        Some(placement)
    }

    fn available_height(placement: Placement) -> i32 {
        let gap = (2.0 * placement.scale).round() as i32;
        if placement.above {
            placement.anchor.top_y.min(placement.work.bottom) - gap - placement.work.top
        } else {
            placement.work.bottom - placement.anchor.bottom_y.max(placement.work.top) - gap
        }
    }

    fn toolbar_rect(placement: Placement, _logical_w: f64, logical_h: f64) -> (i32, i32, i32, i32) {
        let Placement { anchor, above, work, scale } = placement;
        let gap = (2.0 * scale).round() as i32;
        let screen_h = (work.bottom - work.top).max(1);
        let w = ((BAR_WIDTH * scale).round() as i32).clamp(1, (work.right - work.left).max(1));
        let reserve = ((MAX_PANEL_HEIGHT * scale).round() as i32).clamp(1, screen_h);
        let h = ((logical_h * scale).round() as i32).clamp(1, reserve);
        let x = (anchor.center_x - w / 2).clamp(work.left, work.right - w);
        // Compute the anchor edge using the largest panel, even for the initial
        // 46px bar. This avoids a jump when the panel later reaches a screen edge.
        let y = if above {
            let bottom = (anchor.top_y - gap).clamp(work.top + reserve, work.bottom);
            bottom - h
        } else {
            (anchor.bottom_y + gap).clamp(work.top, work.bottom - reserve)
        };
        (x, y, w, h)
    }

    fn position_toolbar(
        win: &WebviewWindow, placement: Placement, logical_w: f64, logical_h: f64, show: bool,
    ) -> Result<(), String> {
        let (x, y, w, h) = toolbar_rect(placement, logical_w, logical_h);
        let hwnd = win.hwnd().map_err(|err| err.to_string())?;
        let flags = SWP_NOACTIVATE | if show { SWP_SHOWWINDOW } else { SWP_NOZORDER };
        // Repeated requests for an identical visible rectangle should not
        // trigger another native resize or WebView repaint.
        if !show {
            let mut rect: RECT = unsafe { std::mem::zeroed() };
            if unsafe { GetWindowRect(hwnd.0, &mut rect) != 0 }
                && rect.left == x && rect.top == y && rect.right == x + w && rect.bottom == y + h {
                return Ok(());
            }
        }
        if unsafe { SetWindowPos(hwnd.0, HWND_TOPMOST, x, y, w, h, flags) } == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(())
    }

    pub fn resize_and_reposition(app: &AppHandle, logical_w: f64, logical_h: f64, capture_id: u64) -> Result<(), String> {
        let capture = *CAPTURE.lock().unwrap();
        if let (Some(capture), Some(win)) = (capture, app.get_webview_window("selection-toolbar")) {
            if capture.id != capture_id {
                return Ok(());
            }
            let hwnd = win.hwnd().map_err(|err| err.to_string())?;
            let show = unsafe { IsWindowVisible(hwnd.0) == 0 };
            // Once selection has been captured, source focus is no longer a
            // layout condition. Only a newer input/dismiss may invalidate it.
            if is_generation_current(capture.id) {
                position_toolbar(&win, capture.placement, logical_w, logical_h, show)?;
            }
        }
        Ok(())
    }

    fn hide_window(win: &WebviewWindow) {
        *CAPTURE.lock().unwrap() = None;
        if let Ok(hwnd) = win.hwnd() {
            unsafe {
                SetWindowPos(
                    hwnd.0, std::ptr::null_mut(), 0, 0, 0, 0,
                    SWP_HIDEWINDOW | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER,
                );
            }
        }
    }

    pub fn hide_toolbar(app: &AppHandle) {
        INPUT_GENERATION.fetch_add(1, Ordering::Relaxed);
        ACTIVE.store(false, Ordering::Relaxed);
        if let Some(win) = app.get_webview_window("selection-toolbar") {
            hide_window(&win);
        }
    }

    fn is_generation_current(generation: u64) -> bool {
        HOOK_ENABLED.load(Ordering::Relaxed)
            && INPUT_GENERATION.load(Ordering::Relaxed) == generation
    }

    fn is_current(generation: u64, foreground: isize) -> bool {
        if !is_generation_current(generation) || foreground == 0 { return false; }
        let current = unsafe { GetForegroundWindow() as isize };
        let source_pid = process_id(foreground);
        current == foreground || (source_pid != 0 && process_id(current) == source_pid)
    }

    fn listen(app: AppHandle, rx: mpsc::Receiver<HookSignal>, automation: &IUIAutomation2) {
        let Some(win) = app.get_webview_window("selection-toolbar") else { return };
        while let Ok(signal) = rx.recv() {
            match signal {
                HookSignal::Dismiss { point, generation } => {
                    if point.is_some_and(|point| point_in_toolbar(&win, point)) {
                        continue;
                    }
                    let win = win.clone();
                    let _ = app.run_on_main_thread(move || {
                        let older_capture = CAPTURE.lock().unwrap().as_ref().is_some_and(|capture| capture.id < generation);
                        if INPUT_GENERATION.load(Ordering::Relaxed) == generation {
                            ACTIVE.store(false, Ordering::Relaxed);
                            hide_window(&win);
                        } else if older_capture {
                            hide_window(&win);
                        }
                    });
                }
                HookSignal::Capture { start, end, foreground, generation } => {
                    // The hook already excludes clicks inside the visible toolbar.
                    // Do not hit-test again after it may have moved or been hidden.
                    // The low-level hook runs before the source receives mouse-up.
                    let mut selection = None;
                    for delay in [15, 30, 55, 90] {
                        thread::sleep(Duration::from_millis(delay));
                        if !is_current(generation, foreground) { break; }
                        selection = unsafe { read_selection(automation, start, end, foreground) };
                        if selection.is_some() { break; }
                    }
                    if !is_generation_current(generation) { continue; }
                    let win = win.clone();
                    let _ = app.run_on_main_thread(move || {
                        if !is_generation_current(generation) {
                            return;
                        }
                        let Some((text, placement)) = selection.and_then(|(text, anchor)| {
                            placement_at(&win, anchor).map(|placement| (text, placement))
                        }) else {
                            ACTIVE.store(false, Ordering::Relaxed);
                            hide_window(&win);
                            return;
                        };
                        // Position the hidden window first. The webview shows it when
                        // the new toolbar has rendered and its size is known.
                        hide_window(&win);
                        if position_toolbar(&win, placement, BAR_WIDTH, BAR_HEIGHT, false).is_ok() {
                            *CAPTURE.lock().unwrap() = Some(ToolbarCapture { placement, id: generation });
                            let _ = win.emit("quickdesk://selection-captured", GlobalSelectionPayload {
                                text,
                                above: placement.above,
                                capture_id: generation,
                            });
                        }
                    });
                }
            }
        }
    }

    pub fn spawn(app: AppHandle) {
        let Some(win) = app.get_webview_window("selection-toolbar") else { return };
        let Ok(hwnd) = win.hwnd() else { return };
        TOOLBAR_HWND.store(hwnd.0 as isize as i64, Ordering::Relaxed);
        // This runs on the window thread during Tauri setup.
        if unsafe { SetWindowSubclass(hwnd.0, Some(toolbar_subclass), 1, 0) } == 0 {
            eprintln!("QuickDesk: toolbar subclass unavailable");
        }
        let disable_transitions = 1i32;
        unsafe {
            DwmSetWindowAttribute(
                hwnd.0,
                DWMWA_TRANSITIONS_FORCEDISABLED as u32,
                (&disable_transitions as *const i32).cast(),
                std::mem::size_of_val(&disable_transitions) as u32,
            );
        }

        let (tx, rx) = mpsc::channel();
        let _ = HOOK_TX.set(tx);

        thread::spawn(move || unsafe {
            if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() {
                return;
            }
            if let Ok(automation) = CoCreateInstance::<_, IUIAutomation2>(
                &CUIAutomation8, None, CLSCTX_INPROC_SERVER,
            ) {
                // Cross-process accessibility providers can be slower than the WebView.
                let _ = automation.SetConnectionTimeout(500);
                let _ = automation.SetTransactionTimeout(500);
                let _ = automation.SetAutoSetFocus(false);
                listen(app, rx, &automation);
            }
            CoUninitialize();
        });

        thread::spawn(move || unsafe {
            let mouse_hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook_proc), std::ptr::null_mut(), 0);
            if mouse_hook.is_null() {
                return;
            }
            SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_hook_proc), std::ptr::null_mut(), 0);
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {}
        });
    }
    #[cfg(test)]
    mod tests {
        use super::*;
        fn placement(above: bool, top: i32, bottom: i32, scale: f64) -> Placement {
            Placement {
                anchor: SelectionAnchor { center_x: 100, top_y: top, bottom_y: bottom },
                above,
                work: RECT { left: 0, top: 0, right: 1920, bottom: 1040 },
                scale,
            }
        }
        #[test]
        fn expanded_panel_is_not_clipped_by_selection_gap() {
            for p in [placement(true, 48, 1020, 1.0), placement(false, 20, 1010, 1.0), placement(true, 50, 1000, 1.5)] {
                let (x, y, w, h) = toolbar_rect(p, BAR_WIDTH, MAX_PANEL_HEIGHT);
                assert_eq!(h, (MAX_PANEL_HEIGHT * p.scale).round() as i32);
                assert!(x >= 0 && y >= 0 && x + w <= 1920 && y + h <= 1040);
                let (bar_x, bar_y, bar_w, bar_h) = toolbar_rect(p, BAR_WIDTH, BAR_HEIGHT);
                assert_eq!((x, w), (bar_x, bar_w));
                if p.above { assert_eq!(y + h, bar_y + bar_h); }
                else { assert_eq!(y, bar_y); }
            }
        }
        #[test]
        fn reminder_translation_and_collapse_keep_same_anchor() {
            for scale in [1.0, 1.25, 1.5, 2.0] {
                for above in [true, false] {
                    for (top, bottom) in [(10, 40), (510, 550), (980, 1030), (0, 1040)] {
                        let p = placement(above, top, bottom, scale);
                        let (bx, by, bw, bh) = toolbar_rect(p, BAR_WIDTH, BAR_HEIGHT);
                        for height in [96.0, MAX_PANEL_HEIGHT, BAR_HEIGHT] {
                            let (x, y, w, h) = toolbar_rect(p, BAR_WIDTH, height);
                            assert_eq!((x, w), (bx, bw));
                            if above { assert_eq!(y + h, by + bh); }
                            else { assert_eq!(y, by); }
                            assert!(x >= 0 && y >= 0 && x + w <= 1920 && y + h <= 1040);
                        }
                    }
                }
            }
        }
    }

}
