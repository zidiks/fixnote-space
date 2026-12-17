//! Native live web-page preview window (`link-peek`) shown while holding down on a saved link.
//!
//! Unlike an `<iframe>`, a top-level Tauri `WebviewWindow` renders any site — including `x.com`,
//! `github.com`, `notion.so`, `dribbble.com` — without hitting `X-Frame-Options` or
//! `frame-ancestors` restrictions.
//!
//! Important platform details:
//! - Building a `WebviewWindow` on Windows must run in an `async` command (never on the Win32 UI
//!   thread) to avoid deadlocking WebView2 initialization.
//! - On Windows, `set_ignore_cursor_events(true)` adds `WS_EX_LAYERED` without
//!   `SetLayeredWindowAttributes`, which makes a non-transparent WebView2 window invisible while
//!   its child HWND still intercepts clicks. Instead we apply `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`
//!   and show with `SW_SHOWNOACTIVATE` so `main` keeps focus and pointer capture cleanly.
//! - Every `show`/`hide` bumps an atomic sequence number so a late-finishing `show` can never
//!   re-open the window after `hide` has already been requested.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Position, Size, Url, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};

const LABEL: &str = "link-peek";

#[derive(Default)]
pub struct LinkPeekState {
    seq: AtomicU64,
    active: AtomicBool,
}

impl LinkPeekState {
    fn begin_show(&self) -> u64 {
        self.active.store(true, Ordering::SeqCst);
        self.seq.fetch_add(1, Ordering::SeqCst) + 1
    }

    fn cancel(&self) {
        self.active.store(false, Ordering::SeqCst);
        self.seq.fetch_add(1, Ordering::SeqCst);
    }

    fn is_current(&self, token: u64) -> bool {
        self.active.load(Ordering::SeqCst) && self.seq.load(Ordering::SeqCst) == token
    }
}

#[cfg(windows)]
fn prepare_windows_peek(win: &WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    if let Ok(hwnd) = win.hwnd() {
        let hwnd = HWND(hwnd.0);
        // SAFETY: valid top-level HWND owned by this Tauri WebviewWindow.
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let next = ex | (WS_EX_NOACTIVATE.0 as isize) | (WS_EX_TOOLWINDOW.0 as isize);
            if next != ex {
                let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
            }
        }
    }
}

#[cfg(windows)]
fn show_peek_window(win: &WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SWP_SHOWWINDOW, SW_SHOWNOACTIVATE,
    };

    prepare_windows_peek(win);
    if let Ok(hwnd) = win.hwnd() {
        let hwnd = HWND(hwnd.0);
        // SAFETY: valid top-level HWND owned by this Tauri WebviewWindow.
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
        }
    } else {
        let _ = win.show();
    }
}

#[cfg(not(windows))]
fn show_peek_window(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    let _ = win.set_ignore_cursor_events(true);
    let _ = win.show();
}

fn hide_window(win: &WebviewWindow) {
    let _ = win.hide();
    if let Ok(blank) = Url::parse("about:blank") {
        let _ = win.navigate(blank);
    }
}

/// Shows (creating or reusing) the native live-page preview aligned to the viewport rect inside
/// the main window (`x`, `y`, `width`, `height` in CSS / logical pixels relative to main webview).
#[tauri::command]
pub async fn link_peek_show(
    app: AppHandle,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|e| format!("invalid url: {e}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("only http/https URLs can be previewed".into());
    }

    let token = app
        .try_state::<LinkPeekState>()
        .map(|s| s.begin_show())
        .unwrap_or(0);

    let still_wanted = || {
        app.try_state::<LinkPeekState>()
            .map(|s| s.is_current(token))
            .unwrap_or(true)
    };

    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let scale = main.scale_factor().unwrap_or(1.0);
    let inner = main.inner_position().map_err(|e| e.to_string())?;
    let phys_x = inner.x + (x * scale).round() as i32;
    let phys_y = inner.y + (y * scale).round() as i32;
    let logical_w = width.max(240.0);
    let logical_h = height.max(180.0);
    let phys_w = (logical_w * scale).round().max(240.0) as u32;
    let phys_h = (logical_h * scale).round().max(180.0) as u32;

    if !still_wanted() {
        return Ok(());
    }

    if let Some(win) = app.get_webview_window(LABEL) {
        let _ = win.set_position(Position::Physical(PhysicalPosition::new(phys_x, phys_y)));
        let _ = win.set_size(Size::Physical(PhysicalSize::new(phys_w, phys_h)));
        let _ = win.navigate(parsed);
        if !still_wanted() {
            hide_window(&win);
            return Ok(());
        }
        show_peek_window(&win);
        return Ok(());
    }

    let screen_x = (inner.x as f64 / scale) + x;
    let screen_y = (inner.y as f64 / scale) + y;

    let builder = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(parsed))
        .title("Link Preview")
        .position(screen_x, screen_y)
        .inner_size(logical_w, logical_h)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false);

    #[cfg(not(target_os = "linux"))]
    let builder = builder.shadow(false);

    let win = builder.build().map_err(|e| e.to_string())?;
    let _ = win.set_position(Position::Physical(PhysicalPosition::new(phys_x, phys_y)));
    let _ = win.set_size(Size::Physical(PhysicalSize::new(phys_w, phys_h)));

    if !still_wanted() {
        hide_window(&win);
        return Ok(());
    }

    show_peek_window(&win);
    Ok(())
}

/// Hides the live-page preview and navigates it to `about:blank` so media stops immediately.
pub fn hide(app: &AppHandle) {
    if let Some(state) = app.try_state::<LinkPeekState>() {
        state.cancel();
    }
    if let Some(win) = app.get_webview_window(LABEL) {
        hide_window(&win);
    }
}

#[tauri::command]
pub fn link_peek_hide(app: AppHandle) {
    hide(&app);
}
