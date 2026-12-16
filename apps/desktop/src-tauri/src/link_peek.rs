//! Native live web-page preview window (`link-peek`) shown while holding down on a saved link.
//!
//! Unlike an `<iframe>`, a top-level Tauri `WebviewWindow` renders any site — including `x.com`,
//! `github.com`, `notion.so`, `dribbble.com` — without hitting `X-Frame-Options` or
//! `frame-ancestors` restrictions. Cursor events are ignored (`set_ignore_cursor_events(true)`)
//! so releasing the mouse button always delivers `pointerup` cleanly to the main window.

use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, Position, Size, Url, WebviewUrl,
    WebviewWindowBuilder,
};

const LABEL: &str = "link-peek";

/// Shows (creating or reusing) the native live-page preview aligned to the viewport rect inside
/// the main window (`x`, `y`, `width`, `height` in CSS / logical pixels relative to main webview).
#[tauri::command]
pub fn link_peek_show(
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

    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let scale = main.scale_factor().unwrap_or(1.0);
    let inner = main.inner_position().map_err(|e| e.to_string())?;
    let screen_x = (inner.x as f64 / scale) + x;
    let screen_y = (inner.y as f64 / scale) + y;
    let w = width.max(240.0);
    let h = height.max(180.0);

    if let Some(win) = app.get_webview_window(LABEL) {
        let _ = win.set_position(Position::Logical(LogicalPosition::new(screen_x, screen_y)));
        let _ = win.set_size(Size::Logical(LogicalSize::new(w, h)));
        let _ = win.set_ignore_cursor_events(true);
        let _ = win.navigate(parsed);
        let _ = win.show();
        return Ok(());
    }

    let mut builder = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(parsed))
        .title("Link Preview")
        .position(screen_x, screen_y)
        .inner_size(w, h)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(true);

    #[cfg(not(target_os = "linux"))]
    {
        builder = builder.shadow(false);
    }

    let win = builder.build().map_err(|e| e.to_string())?;
    let _ = win.set_ignore_cursor_events(true);
    Ok(())
}

/// Hides the live-page preview and navigates it to `about:blank` so media stops immediately.
pub fn hide(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(LABEL) {
        let _ = win.hide();
        if let Ok(blank) = Url::parse("about:blank") {
            let _ = win.navigate(blank);
        }
    }
}

#[tauri::command]
pub fn link_peek_hide(app: AppHandle) {
    hide(&app);
}
