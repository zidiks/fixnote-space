//! Floating always-on-top call recording pill shown when Fixnote is minimized or hidden to the
//! tray during an active meeting recording. Users can drag it, open Fixnote, stop recording, or
//! dismiss the pill for the rest of the current call while recording continues.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "call-pill";
// Includes generous transparent shadow padding (24px horizontal, 16px top, 36px bottom)
// around the 296x44 pill so the CSS drop shadow fades out completely without clipping.
const WIDTH: f64 = 344.0;
const HEIGHT: f64 = 96.0;
const MARGIN: f64 = 16.0;
const PAD_RIGHT: f64 = 24.0;
const PAD_TOP: f64 = 16.0;

#[derive(Default)]
pub struct CallPillState(Mutex<Inner>);

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PillSnapshot {
    pub active: bool,
    pub started_at: u64,
    pub status: String,
    pub theme: String,
}

#[derive(Default)]
struct Inner {
    active: bool,
    dismissed: bool,
    started_at: u64,
    status: String,
    theme: String,
}

impl Inner {
    fn snapshot(&self) -> PillSnapshot {
        PillSnapshot {
            active: self.active,
            started_at: self.started_at,
            status: self.status.clone(),
            theme: self.theme.clone(),
        }
    }
}

fn main_is_hidden(app: &AppHandle) -> bool {
    let Some(main) = app.get_webview_window("main") else {
        return false;
    };
    let visible = main.is_visible().unwrap_or(true);
    let minimized = main.is_minimized().unwrap_or(false);
    !visible || minimized
}

fn ensure_window(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    if let Some(win) = app.get_webview_window(LABEL) {
        return Ok(win);
    }
    let mut builder =
        WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html?call-pill=1".into()))
            .title("Fixnote Call")
            .inner_size(WIDTH, HEIGHT)
            .resizable(false)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .visible(false);

    #[cfg(not(target_os = "linux"))]
    {
        builder = builder.transparent(true).shadow(false);
    }

    #[cfg(target_os = "windows")]
    {
        builder = builder.additional_browser_args(crate::webview::BROWSER_ARGS);
    }

    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor();
        let pos = monitor.position();
        let size = monitor.size();
        let x = (pos.x as f64 / scale) + (size.width as f64 / scale) - WIDTH - MARGIN + PAD_RIGHT;
        let y = (pos.y as f64 / scale) + MARGIN + 24.0 - PAD_TOP;
        builder = builder.position(x.max(0.0), y.max(0.0));
    }

    builder.build()
}

/// Shows or hides the floating call pill based on recording state, dismissal, and main window state.
pub fn sync_visibility(app: &AppHandle) {
    let Some(state) = app.try_state::<CallPillState>() else {
        return;
    };
    let (should_show, snap) = {
        let guard = match state.0.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        (
            guard.active && !guard.dismissed && main_is_hidden(app),
            guard.snapshot(),
        )
    };

    if should_show {
        if let Some(win) = app.get_webview_window(LABEL) {
            let _ = win.emit("call-pill-state", &snap);
            if !win.is_visible().unwrap_or(false) {
                let _ = win.show();
            }
        } else {
            let app_handle = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(win) = ensure_window(&app_handle) {
                    let latest = app_handle.try_state::<CallPillState>().and_then(|s| {
                        s.0.lock()
                            .ok()
                            .map(|g| (g.active && !g.dismissed, g.snapshot()))
                    });
                    if let Some((still_active, latest_snap)) = latest {
                        if still_active && main_is_hidden(&app_handle) {
                            let _ = win.emit("call-pill-state", &latest_snap);
                            if !win.is_visible().unwrap_or(false) {
                                let _ = win.show();
                            }
                        }
                    }
                }
            });
        }
    } else if let Some(win) = app.get_webview_window(LABEL) {
        if win.is_visible().unwrap_or(false) {
            let _ = win.hide();
        }
    }
}

/// Updates the active call state from the main webview (`CallBar`).
#[tauri::command]
pub async fn call_pill_update(
    app: AppHandle,
    active: bool,
    started_at: u64,
    status: String,
    theme: String,
) {
    let Some(state) = app.try_state::<CallPillState>() else {
        return;
    };
    let snap = {
        let mut guard = match state.0.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let was_active = guard.active;
        guard.active = active;
        guard.started_at = started_at;
        guard.status = status;
        guard.theme = theme;
        if !active || !was_active {
            guard.dismissed = false;
        }
        guard.snapshot()
    };

    if !active {
        if let Some(win) = app.get_webview_window(LABEL) {
            let _ = win.hide();
        }
        return;
    }

    if let Some(win) = app.get_webview_window(LABEL) {
        let _ = win.emit("call-pill-state", &snap);
    }
    sync_visibility(&app);
}

#[tauri::command]
pub fn call_pill_state(app: AppHandle) -> PillSnapshot {
    app.try_state::<CallPillState>()
        .and_then(|s| s.0.lock().ok().map(|g| g.snapshot()))
        .unwrap_or_default()
}

/// Hides the pill for the rest of the current call without stopping the recording.
#[tauri::command]
pub fn call_pill_dismiss(app: AppHandle) {
    if let Some(state) = app.try_state::<CallPillState>() {
        if let Ok(mut guard) = state.0.lock() {
            guard.dismissed = true;
        }
    }
    if let Some(win) = app.get_webview_window(LABEL) {
        let _ = win.hide();
    }
}

/// Brings the main Fixnote window to the front and hides the floating pill.
#[tauri::command]
pub fn call_pill_open(app: AppHandle) {
    crate::tray::show(&app);
    sync_visibility(&app);
}

/// Tells the main webview to stop the active recording and brings Fixnote to the front.
#[tauri::command]
pub fn call_pill_stop(app: AppHandle) {
    crate::tray::show(&app);
    let _ = app.emit("call-pill-stop", ());
    sync_visibility(&app);
}
