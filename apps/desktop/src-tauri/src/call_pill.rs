//! Floating always-on-top call recording pill shown when Fixnote is minimized or hidden to the
//! tray during an active meeting recording. Users can drag it, open Fixnote, stop recording, or
//! dismiss the pill for the rest of the current call while recording continues.

use std::sync::atomic::{AtomicBool, Ordering};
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

/// Lock-free flag mirrored from `Inner::active` so `WindowEvent::Resized` / `Focused` avoid
/// mutex locking and Win32/AppKit visibility queries when no call is running.
static CALL_ACTIVE: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "macos")]
mod app_nap {
    use objc2::msg_send;
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_foundation::NSString;

    /// `NSActivityUserInitiated`: disables macOS App Nap and idle system sleep while a call runs.
    const ACTIVITY_USER_INITIATED: u64 = 0x00FF_FFFF;

    pub struct Guard(*mut AnyObject);

    // SAFETY: Apple documents `NSProcessInfo` activity tokens as thread-safe; the retained token
    // is created once and only handed back to `endActivity:` on drop.
    unsafe impl Send for Guard {}

    impl Guard {
        pub fn begin(reason: &str) -> Option<Self> {
            autoreleasepool(|_| unsafe {
                let cls = AnyClass::get(c"NSProcessInfo")?;
                let info: Option<Retained<AnyObject>> = msg_send![cls, processInfo];
                let info = info?;
                let reason = NSString::from_str(reason);
                let token: Option<Retained<AnyObject>> = msg_send![
                    &*info,
                    beginActivityWithOptions: ACTIVITY_USER_INITIATED,
                    reason: &*reason
                ];
                token.map(|t| Self(Retained::into_raw(t)))
            })
        }
    }

    impl Drop for Guard {
        fn drop(&mut self) {
            autoreleasepool(|_| unsafe {
                let token = Retained::from_raw(self.0);
                if let Some(cls) = AnyClass::get(c"NSProcessInfo") {
                    let info: Option<Retained<AnyObject>> = msg_send![cls, processInfo];
                    if let (Some(info), Some(t)) = (info, token.as_ref()) {
                        let _: () = msg_send![&*info, endActivity: &**t];
                    }
                }
                drop(token);
            });
        }
    }
}

#[derive(Default)]
pub struct CallPillState(Mutex<Inner>);

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PillSnapshot {
    pub active: bool,
    pub started_at: u64,
    pub status: String,
    pub left: u32,
    pub theme: String,
}

#[derive(Default)]
struct Inner {
    active: bool,
    dismissed: bool,
    started_at: u64,
    status: String,
    left: u32,
    theme: String,
    #[cfg(target_os = "macos")]
    activity: Option<app_nap::Guard>,
}

impl Inner {
    fn snapshot(&self) -> PillSnapshot {
        PillSnapshot {
            active: self.active,
            started_at: self.started_at,
            status: self.status.clone(),
            left: self.left,
            theme: self.theme.clone(),
        }
    }
}

/// True while a call is recording, transcribing, or summarizing (even after system audio stops).
pub fn is_active(app: &AppHandle) -> bool {
    app.try_state::<CallPillState>()
        .and_then(|s| s.0.lock().ok().map(|g| g.active))
        .unwrap_or(false)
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
    if !CALL_ACTIVE.load(Ordering::Acquire) {
        return;
    }
    let Some(state) = app.try_state::<CallPillState>() else {
        return;
    };
    let (active_and_not_dismissed, snap) = {
        let guard = match state.0.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        (guard.active && !guard.dismissed, guard.snapshot())
    };
    let should_show = active_and_not_dismissed && main_is_hidden(app);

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
    left: Option<u32>,
    theme: String,
) {
    let Some(state) = app.try_state::<CallPillState>() else {
        return;
    };
    let (was_active, snap) = {
        let mut guard = match state.0.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let was_active = guard.active;
        guard.active = active;
        CALL_ACTIVE.store(active, Ordering::Release);
        guard.started_at = started_at;
        guard.status = status;
        guard.left = left.unwrap_or(0);
        guard.theme = theme;
        if !active || !was_active {
            guard.dismissed = false;
        }
        #[cfg(target_os = "macos")]
        {
            if active && guard.activity.is_none() {
                guard.activity = app_nap::Guard::begin("Recording and transcribing call");
            } else if !active {
                guard.activity = None;
            }
        }
        (was_active, guard.snapshot())
    };

    // Never keep WebView2 in low-memory mode while a call is running (even if started from tray).
    if active && !was_active {
        if let Some(main) = app.get_webview_window("main") {
            crate::webview::set_low_memory(&main, false);
        }
    } else if !active && was_active && main_is_hidden(&app) {
        if let Some(main) = app.get_webview_window("main") {
            crate::webview::set_low_memory(&main, true);
        }
    }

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
