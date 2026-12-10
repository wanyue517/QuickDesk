use arboard::Clipboard;
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardChangedPayload {
    pub text: String,
    pub source_hint: Option<String>,
}

#[derive(Clone)]
pub struct ClipboardGuard {
    pub last_self_written: Arc<Mutex<Option<String>>>,
    pub suppress_watcher: Arc<AtomicBool>,
}

impl ClipboardGuard {
    pub fn new() -> Self {
        Self {
            last_self_written: Arc::new(Mutex::new(None)),
            suppress_watcher: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn set_suppress(&self, suppress: bool) {
        self.suppress_watcher.store(suppress, Ordering::SeqCst);
    }

    pub fn write_text(&self, text: &str) -> Result<(), String> {
        if let Ok(mut guard) = self.last_self_written.lock() {
            *guard = Some(text.to_string());
        }
        let mut cb = Clipboard::new().map_err(|e| format!("Clipboard unavailable: {e}"))?;
        cb.set_text(text.to_string())
            .map_err(|e| format!("Clipboard write failed: {e}"))
    }

    pub fn read_text(&self) -> Result<Option<String>, String> {
        let mut cb = Clipboard::new().map_err(|e| format!("Clipboard unavailable: {e}"))?;
        match cb.get_text() {
            Ok(t) if !t.is_empty() => Ok(Some(t)),
            _ => Ok(None),
        }
    }

    /// Background clipboard content-change watcher.
    /// Suppresses self-written echoes and transient global-selection probes.
    pub fn spawn_watcher(&self, app: AppHandle) {
        let last_self = Arc::clone(&self.last_self_written);
        let suppress = Arc::clone(&self.suppress_watcher);
        thread::spawn(move || {
            let mut prev_text = String::new();
            loop {
                thread::sleep(Duration::from_millis(800));
                if suppress.load(Ordering::SeqCst) {
                    continue;
                }
                let Ok(mut cb) = Clipboard::new() else {
                    continue;
                };
                let Ok(current) = cb.get_text() else {
                    continue;
                };
                if current.is_empty() || current == prev_text || current == "__QD_SEL_PROBE__" {
                    continue;
                }
                prev_text = current.clone();

                if let Ok(mut self_guard) = last_self.lock() {
                    if self_guard.as_deref() == Some(current.as_str()) {
                        *self_guard = None;
                        continue;
                    }
                }

                let _ = app.emit(
                    "quickdesk://clipboard-changed",
                    ClipboardChangedPayload {
                        text: current,
                        source_hint: None,
                    },
                );
            }
        });
    }
}
