//! Native live web-page preview (`link-peek`) shown while holding down on a saved link.
//!
//! Uses a parented (`owner` on Windows, child window on macOS, transient on Linux) `WebviewWindow`
//! instead of `always_on_top`, so the preview stays bound to the Fixnote window and can never float
//! over other apps. Each open gets a unique label and monotonic generation counter; closing
//! destroys the window outright (`destroy()`) rather than hiding an `about:blank` shell, so neither
//! a white rectangle nor a click-blocking phantom can survive.

use std::sync::atomic::{AtomicU64, Ordering};

use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Position, Size, Url, WebviewUrl,
    WebviewWindowBuilder,
};

const LABEL_PREFIX: &str = "link-peek";
static GENERATION: AtomicU64 = AtomicU64::new(0);

fn destroy_all(app: &AppHandle) {
    for (label, win) in app.webview_windows() {
        if label.starts_with(LABEL_PREFIX) {
            let _ = win.destroy();
        }
    }
}

/// Shows a fresh native live-page preview aligned to the viewport rect inside the main window
/// (`x`, `y`, `width`, `height` in CSS / logical pixels relative to the main webview).
///
/// Must be `async` so WebView2 creation on Windows runs off the command dispatcher thread
/// (synchronous creation deadlocks WebView2).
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

    let my_gen = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    destroy_all(&app);

    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let scale = main.scale_factor().unwrap_or(1.0);
    let inner = main.inner_position().map_err(|e| e.to_string())?;
    let w = width.max(240.0);
    let h = height.max(180.0);
    let screen_x = (inner.x as f64 / scale) + x;
    let screen_y = (inner.y as f64 / scale) + y;
    let phys_x = inner.x + (x * scale).round() as i32;
    let phys_y = inner.y + (y * scale).round() as i32;
    let phys_w = (w * scale).round().max(240.0) as u32;
    let phys_h = (h * scale).round().max(180.0) as u32;

    if GENERATION.load(Ordering::SeqCst) != my_gen {
        return Ok(());
    }

    let label = format!("{LABEL_PREFIX}-{my_gen}");
    let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed))
        .title("Link Preview")
        .parent(&main)
        .map_err(|e| e.to_string())?
        .position(screen_x, screen_y)
        .inner_size(w, h)
        .resizable(false)
        .decorations(false)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(true);

    #[cfg(not(target_os = "linux"))]
    let builder = builder.shadow(false);

    let win = builder.build().map_err(|e| e.to_string())?;

    // If the user released the mouse while WebView2 was still initializing, destroy immediately.
    if GENERATION.load(Ordering::SeqCst) != my_gen {
        let _ = win.destroy();
        return Ok(());
    }

    // Align in exact physical pixels so multi-monitor mixed-DPI setups match the overlay frame.
    let _ = win.set_position(Position::Physical(PhysicalPosition::new(phys_x, phys_y)));
    let _ = win.set_size(Size::Physical(PhysicalSize::new(phys_w, phys_h)));

    // On Windows, `set_ignore_cursor_events(true)` sets WS_EX_LAYERED without
    // SetLayeredWindowAttributes, which blanks WebView2 rendering. Disabling the HWND instead
    // keeps WebView2 painting normally while preventing focus theft and mouse capture so
    // `pointerup` always reaches the main window.
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = win.hwnd() {
        use windows::Win32::UI::Input::KeyboardAndMouse::EnableWindow;
        unsafe {
            let _ = EnableWindow(hwnd, false);
        }
    }

    #[cfg(not(target_os = "windows"))]
    let _ = win.set_ignore_cursor_events(true);

    Ok(())
}

/// Immediately cancels any in-flight preview and destroys any live preview window.
pub fn hide(app: &AppHandle) {
    GENERATION.fetch_add(1, Ordering::SeqCst);
    destroy_all(app);
}

#[tauri::command]
pub fn link_peek_hide(app: AppHandle) {
    hide(&app);
}
