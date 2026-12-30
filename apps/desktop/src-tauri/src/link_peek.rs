//! Native live web-page preview (`link-peek`) with hover preloading, live scrolling during
//! long-press, and automatic memory cleanup.
//!
//! Architecture:
//! - Uses at most ONE parented (`owner` on Windows, child window on macOS, transient on Linux)
//!   `WebviewWindow` so the preview stays bound to Fixnote and never floats over other apps.
//! - Hovering a link calls `link_peek_preload`, warming the single hidden, muted webview in the
//!   background so long-pressing opens the rendered page instantaneously without cold WebView2 /
//!   WKWebView startup latency.
//! - While holding LMB, wheel/trackpad events on the main window forward through `link_peek_scroll`
//!   into the live peek webview (supporting both root document scroll and SPA inner scroll views).
//! - Releasing LMB immediately hides & mutes the preview (`link_peek_hide`). Once hover ends (or
//!   when the main window blurs/resizes/moves/closes, or after a 15 s idle watchdog),
//!   `link_peek_dispose` destroys the webview completely so no memory or phantom window lingers.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::webview::PageLoadEvent;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Position, Size, Url, Webview,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

const LABEL_PREFIX: &str = "link-peek";
const IDLE_DISPOSE: Duration = Duration::from_secs(15);

/// Monotonic label sequence for newly created peek windows.
static WINDOW_SEQ: AtomicU64 = AtomicU64::new(0);
/// Incremented on every `hide` / `dispose` to cancel any in-flight `show`.
static SHOW_EPOCH: AtomicU64 = AtomicU64::new(0);
/// Incremented on every `dispose` to cancel any in-flight `preload`.
static DISPOSE_EPOCH: AtomicU64 = AtomicU64::new(0);
static WATCHDOG_TOKEN: AtomicU64 = AtomicU64::new(0);
/// Lock-free gate so `WindowEvent::Resized` / `Moved` / `Focused` skip mutex locks and
/// `webview_windows()` scans when no link preview is active or preloading.
static HAS_PEEK: AtomicBool = AtomicBool::new(false);

#[derive(Default)]
struct PeekState {
    label: Option<String>,
    url: Option<String>,
    visible: bool,
    loaded: bool,
    last_activity: Option<Instant>,
}

fn state() -> &'static Mutex<PeekState> {
    static STATE: OnceLock<Mutex<PeekState>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(PeekState::default()))
}

/// Serializes async `preload` and `show` operations so a long-press arriving while hover preload
/// is mid-construction reuses that window instead of destroying and rebuilding a second WebView2.
fn op_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// Injected into every peek webview:
/// 1. Keeps media silent/paused while hidden during hover preload and on hide.
/// 2. Provides smooth wheel + instant trackpad scrolling (`window.__fnPeekScroll`) that also finds
///    scrollable inner containers in SPAs where `document.scrollingElement` doesn't scroll.
const INIT_SCRIPT: &str = r#"
(function () {
  if (window.__fnPeekInit) return;
  window.__fnPeekInit = true;
  window.__fnPeekHidden = true;

  function silenceMedia() {
    try {
      var list = document.querySelectorAll('video, audio');
      for (var i = 0; i < list.length; i++) {
        list[i].muted = true;
        if (!list[i].paused) list[i].pause();
      }
    } catch (_) {}
  }

  document.addEventListener('play', function (e) {
    if (!window.__fnPeekHidden) return;
    var el = e.target;
    if (el && (el.tagName === 'VIDEO' || el.tagName === 'AUDIO')) {
      try { el.muted = true; el.pause(); } catch (_) {}
    }
  }, true);

  window.__fnPeekSetHidden = function (hidden) {
    window.__fnPeekHidden = !!hidden;
    if (hidden) silenceMedia();
  };

  var animId = 0;
  var pendingX = 0;
  var pendingY = 0;
  var activeTarget = null;

  function canScroll(el, dx, dy) {
    if (!el) return false;
    var st = getComputedStyle(el);
    if (dy !== 0 && el.scrollHeight > el.clientHeight + 2) {
      if (st.overflowY === 'auto' || st.overflowY === 'scroll' || st.overflowY === 'overlay') {
        return true;
      }
    }
    if (dx !== 0 && el.scrollWidth > el.clientWidth + 2) {
      if (st.overflowX === 'auto' || st.overflowX === 'scroll' || st.overflowX === 'overlay') {
        return true;
      }
    }
    return false;
  }

  function resolveScrollTarget(dx, dy) {
    var root = document.scrollingElement || document.documentElement || document.body;
    if (root) {
      var rootCanY = dy !== 0 && root.scrollHeight > root.clientHeight + 2;
      var rootCanX = dx !== 0 && root.scrollWidth > root.clientWidth + 2;
      if (rootCanY || rootCanX) return null;
    }
    var cx = Math.floor(window.innerWidth / 2);
    var cy = Math.floor(window.innerHeight / 2);
    var node = document.elementFromPoint(cx, cy);
    while (node && node !== document.body && node !== document.documentElement) {
      if (canScroll(node, dx, dy)) return node;
      node = node.parentElement;
    }
    return null;
  }

  function applyScroll(target, dx, dy) {
    if (target) target.scrollBy(dx, dy);
    else window.scrollBy(dx, dy);
  }

  function stepSmooth() {
    animId = 0;
    if (Math.abs(pendingX) < 0.5 && Math.abs(pendingY) < 0.5) {
      if (pendingX !== 0 || pendingY !== 0) {
        applyScroll(activeTarget, pendingX, pendingY);
      }
      pendingX = 0;
      pendingY = 0;
      return;
    }
    var sx = pendingX * 0.34;
    var sy = pendingY * 0.34;
    pendingX -= sx;
    pendingY -= sy;
    applyScroll(activeTarget, sx, sy);
    animId = requestAnimationFrame(stepSmooth);
  }

  window.__fnPeekScroll = function (dx, dy, smooth) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    var target = resolveScrollTarget(dx, dy);
    if (!smooth) {
      if (animId) { cancelAnimationFrame(animId); animId = 0; }
      pendingX = 0;
      pendingY = 0;
      applyScroll(target, dx, dy);
      return;
    }
    activeTarget = target;
    pendingX += dx;
    pendingY += dy;
    if (!animId) animId = requestAnimationFrame(stepSmooth);
  };
})();
"#;

fn parse_http_url(url: &str) -> Result<Url, String> {
    crate::links::validate_url_str(url)?;
    Url::parse(url).map_err(|e| format!("invalid url: {e}"))
}

fn destroy_all_windows(app: &AppHandle) {
    for (label, win) in app.webview_windows() {
        if label.starts_with(LABEL_PREFIX) {
            if let Ok(blank) = Url::parse("about:blank") {
                let _ = win.navigate(blank);
            }
            let _ = win.destroy();
        }
    }
}

#[derive(Copy, Clone)]
struct PeekRect {
    screen_x: f64,
    screen_y: f64,
    w: f64,
    h: f64,
    phys_x: i32,
    phys_y: i32,
    phys_w: u32,
    phys_h: u32,
}

fn calc_rect(
    main: &WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<PeekRect, String> {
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
    Ok(PeekRect {
        screen_x,
        screen_y,
        w,
        h,
        phys_x,
        phys_y,
        phys_w,
        phys_h,
    })
}

#[cfg(target_os = "windows")]
fn configure_input_passthrough(win: &WebviewWindow) {
    // On Windows, `set_ignore_cursor_events(true)` sets WS_EX_LAYERED without
    // SetLayeredWindowAttributes, which blanks WebView2 rendering. Disabling the HWND on Tao's
    // UI thread (`set_enabled(false)` -> `EnableWindow(hwnd, false)`) keeps WebView2 painting
    // normally while preventing focus theft and mouse capture so `pointerup` and `wheel` always
    // reach the main window.
    let _ = win.set_enabled(false);
}

#[cfg(not(target_os = "windows"))]
fn configure_input_passthrough(win: &WebviewWindow) {
    let _ = win.set_ignore_cursor_events(true);
}

#[cfg(target_os = "windows")]
fn set_webview_muted(win: &WebviewWindow, muted: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_8;
    use windows_core::Interface;

    let _ = win.with_webview(move |webview| unsafe {
        if let Ok(core) = webview.controller().CoreWebView2() {
            if let Ok(core8) = core.cast::<ICoreWebView2_8>() {
                let _ = core8.SetIsMuted(muted);
            }
        }
    });
}

#[cfg(not(target_os = "windows"))]
fn set_webview_muted(_win: &WebviewWindow, _muted: bool) {}

fn set_media_hidden(win: &WebviewWindow, hidden: bool) {
    set_webview_muted(win, hidden);
    let flag = if hidden { "true" } else { "false" };
    let _ = win.eval(format!(
        "window.__fnPeekSetHidden && window.__fnPeekSetHidden({flag});"
    ));
}

/// Reveals the peek window without stealing focus from `main`.
///
/// On macOS, `tao`'s `win.show()` calls `makeKeyAndOrderFront:`, which steals key focus from
/// `main`, triggering `WindowEvent::Focused(false)` -> `link_peek::dispose()`. Using AppKit
/// `addChildWindow:ordered:NSWindowAbove` + `orderFront:nil` keeps `main` as the key window.
#[cfg(target_os = "macos")]
fn reveal_peek_window(app: &AppHandle, win: &WebviewWindow) {
    use objc2::{msg_send, runtime::AnyObject};

    set_media_hidden(win, false);
    let webview: &Webview = win.as_ref();
    let _ = webview.show();
    let app_handle = app.clone();
    let peek = win.clone();
    let _ = app.run_on_main_thread(move || {
        let Ok(peek_ptr) = peek.ns_window() else {
            return;
        };
        let peek_ns = peek_ptr.cast::<AnyObject>();
        // SAFETY: runs on the AppKit main thread while `peek` and `main` own their NSWindows.
        unsafe {
            let _: () = msg_send![peek_ns, setIgnoresMouseEvents: true];
            // NSWindowCollectionBehaviorFullScreenAuxiliary (1 << 8) allows the peek child window
            // to appear above `main` even when Fixnote is in a macOS Fullscreen Space.
            let behavior: usize = msg_send![peek_ns, collectionBehavior];
            let _: () = msg_send![peek_ns, setCollectionBehavior: behavior | (1usize << 8)];
            if let Some(main) = app_handle.get_webview_window("main") {
                if let Ok(main_ptr) = main.ns_window() {
                    let main_ns = main_ptr.cast::<AnyObject>();
                    let _: () = msg_send![main_ns, addChildWindow: peek_ns, ordered: 1isize];
                }
            }
            let nil = std::ptr::null_mut::<AnyObject>();
            let _: () = msg_send![peek_ns, orderFront: nil];
        }
    });
}

/// Reveals both the inner `wry` webview (required on Windows when created with `.visible(false)`,
/// because `wry` creates its WebView2 child HWND hidden and with `SetIsVisible(false)`) and the
/// outer `tao` window in strict UI-thread FIFO order without stealing focus.
#[cfg(not(target_os = "macos"))]
fn reveal_peek_window(_app: &AppHandle, win: &WebviewWindow) {
    configure_input_passthrough(win);
    set_media_hidden(win, false);
    let webview: &Webview = win.as_ref();
    let _ = webview.show();
    let _ = win.show();
    #[cfg(not(target_os = "windows"))]
    configure_input_passthrough(win);
}

/// Detaches and orders out the peek window on macOS while keeping its `WKWebView` warm until
/// `dispose()`.
#[cfg(target_os = "macos")]
fn hide_peek_window(app: &AppHandle, win: &WebviewWindow) {
    use objc2::{msg_send, runtime::AnyObject};

    set_media_hidden(win, true);
    let app_handle = app.clone();
    let peek = win.clone();
    let _ = app.run_on_main_thread(move || {
        let Ok(peek_ptr) = peek.ns_window() else {
            return;
        };
        let peek_ns = peek_ptr.cast::<AnyObject>();
        // SAFETY: runs on the AppKit main thread while `peek` and `main` own their NSWindows.
        unsafe {
            if let Some(main) = app_handle.get_webview_window("main") {
                if let Ok(main_ptr) = main.ns_window() {
                    let main_ns = main_ptr.cast::<AnyObject>();
                    let _: () = msg_send![main_ns, removeChildWindow: peek_ns];
                }
            }
            let nil = std::ptr::null_mut::<AnyObject>();
            let _: () = msg_send![peek_ns, orderOut: nil];
        }
    });
}

/// Hides and mutes the peek window on Tao's UI thread in strict FIFO order.
#[cfg(not(target_os = "macos"))]
fn hide_peek_window(_app: &AppHandle, win: &WebviewWindow) {
    set_media_hidden(win, true);
    let _ = win.hide();
}

/// Schedules a safety watchdog so a hidden preloaded webview never sits in memory indefinitely
/// if the frontend did not explicitly call `link_peek_dispose`.
fn arm_idle_watchdog(app: AppHandle) {
    let token = WATCHDOG_TOKEN.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(IDLE_DISPOSE).await;
        if WATCHDOG_TOKEN.load(Ordering::SeqCst) != token {
            return;
        }
        let should_dispose = state()
            .lock()
            .map(|s| {
                s.label.is_some()
                    && !s.visible
                    && s.last_activity
                        .is_some_and(|t| t.elapsed() >= IDLE_DISPOSE - Duration::from_millis(200))
            })
            .unwrap_or(false);
        if should_dispose {
            dispose(&app);
        }
    });
}

fn create_peek_window(
    app: &AppHandle,
    main: &WebviewWindow,
    label: &str,
    parsed: Url,
    rect: PeekRect,
    visible: bool,
) -> Result<WebviewWindow, String> {
    let app_for_load = app.clone();
    let label_for_load = label.to_string();
    let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(parsed))
        .title("Link Preview")
        .position(rect.screen_x, rect.screen_y)
        .inner_size(rect.w, rect.h)
        .resizable(false)
        .decorations(false)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(visible)
        .incognito(true)
        .on_navigation(|url| {
            url.as_str() == "about:blank" || crate::links::validate_url_str(url.as_str()).is_ok()
        })
        .on_new_window(|_url, _features| tauri::webview::NewWindowResponse::Deny)
        .on_download(|_webview, _event| false)
        .initialization_script(INIT_SCRIPT)
        .on_page_load(move |_win, payload| {
            if matches!(payload.event(), PageLoadEvent::Finished) {
                let loaded_url = {
                    let Ok(mut st) = state().lock() else {
                        return;
                    };
                    if st.label.as_deref() != Some(label_for_load.as_str()) {
                        return;
                    }
                    st.loaded = true;
                    st.url.clone()
                };
                if let Some(u) = loaded_url {
                    let _ = app_for_load.emit("link-peek-ready", u);
                }
            }
        });

    // On macOS, `tao`'s `.parent(main)` calls `[main addChildWindow:win ordered:Above]` even when
    // `.visible(false)`, which forces a hidden preloaded window onto screen immediately. Attach to
    // `main` only when visible (or on reveal via `reveal_peek_window`).
    #[cfg(target_os = "macos")]
    if visible {
        builder = builder.parent(main).map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder.parent(main).map_err(|e| e.to_string())?;
    }

    #[cfg(not(target_os = "linux"))]
    {
        builder = builder.shadow(false);
    }

    // Must match `main`'s WebView2 environment options byte-for-byte on Windows, otherwise
    // `CreateCoreWebView2EnvironmentWithOptions` fails with `0x8007139F (ERROR_INVALID_STATE)`.
    #[cfg(target_os = "windows")]
    {
        builder = builder.additional_browser_args(crate::webview::BROWSER_ARGS);
    }

    let win = builder.build().map_err(|e| e.to_string())?;
    let _ = win.set_position(Position::Physical(PhysicalPosition::new(
        rect.phys_x,
        rect.phys_y,
    )));
    let _ = win.set_size(Size::Physical(PhysicalSize::new(rect.phys_w, rect.phys_h)));
    configure_input_passthrough(&win);
    set_media_hidden(&win, !visible);
    Ok(win)
}

/// Preloads a URL into the single hidden, muted parented peek webview on link hover.
/// Returns `true` if the URL was already loaded and ready to reveal instantaneously.
#[tauri::command]
pub async fn link_peek_preload(
    app: AppHandle,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<bool, String> {
    let parsed = parse_http_url(&url)?;
    HAS_PEEK.store(true, Ordering::Release);
    let dispose_epoch = DISPOSE_EPOCH.load(Ordering::SeqCst);
    let _guard = op_lock().lock().await;
    if DISPOSE_EPOCH.load(Ordering::SeqCst) != dispose_epoch {
        return Ok(false);
    }

    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let rect = calc_rect(&main, x, y, width, height)?;

    // Check whether a warm peek window already exists.
    let existing = {
        let Ok(mut st) = state().lock() else {
            return Ok(false);
        };
        if st.visible {
            return Ok(st.loaded && st.url.as_deref() == Some(url.as_str()));
        }
        st.last_activity = Some(Instant::now());
        if st.url.as_deref() == Some(url.as_str()) {
            if let Some(label) = st.label.as_deref() {
                if app.get_webview_window(label).is_some() {
                    let loaded = st.loaded;
                    drop(st);
                    arm_idle_watchdog(app.clone());
                    return Ok(loaded);
                }
            }
        }
        st.label.clone()
    };

    if let Some(label) = existing {
        if let Some(win) = app.get_webview_window(&label) {
            {
                let Ok(mut st) = state().lock() else {
                    return Ok(false);
                };
                if st.visible {
                    return Ok(st.loaded);
                }
                st.url = Some(url);
                st.loaded = false;
                st.last_activity = Some(Instant::now());
            }
            let _ = win.set_position(Position::Physical(PhysicalPosition::new(
                rect.phys_x,
                rect.phys_y,
            )));
            let _ = win.set_size(Size::Physical(PhysicalSize::new(rect.phys_w, rect.phys_h)));
            set_media_hidden(&win, true);
            let _ = win.navigate(parsed);
            arm_idle_watchdog(app);
            return Ok(false);
        }
    }

    destroy_all_windows(&app);
    let seq = WINDOW_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let label = format!("{LABEL_PREFIX}-{seq}");

    {
        let Ok(mut st) = state().lock() else {
            return Ok(false);
        };
        st.label = Some(label.clone());
        st.url = Some(url);
        st.visible = false;
        st.loaded = false;
        st.last_activity = Some(Instant::now());
    }

    let win = create_peek_window(&app, &main, &label, parsed, rect, false)?;

    if DISPOSE_EPOCH.load(Ordering::SeqCst) != dispose_epoch {
        let _ = win.destroy();
        return Ok(false);
    }

    arm_idle_watchdog(app);
    Ok(false)
}

/// Reveals the live-page preview aligned to the viewport rect inside the main window
/// (`x`, `y`, `width`, `height` in CSS / logical pixels relative to the main webview).
/// Reuses the hover-preloaded webview instantaneously when available. Returns `true` if already
/// loaded.
#[tauri::command]
pub async fn link_peek_show(
    app: AppHandle,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<bool, String> {
    let parsed = parse_http_url(&url)?;
    HAS_PEEK.store(true, Ordering::Release);
    let show_epoch = SHOW_EPOCH.load(Ordering::SeqCst);
    let _guard = op_lock().lock().await;
    if SHOW_EPOCH.load(Ordering::SeqCst) != show_epoch {
        return Ok(false);
    }

    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let rect = calc_rect(&main, x, y, width, height)?;

    // Fast path: reuse existing warm peek window (already preloaded on hover or from previous peek).
    let reuse = {
        let Ok(st) = state().lock() else {
            return Ok(false);
        };
        st.label
            .clone()
            .map(|label| (label, st.url.as_deref() == Some(url.as_str()), st.loaded))
    };

    if let Some((label, same_url, was_loaded)) = reuse {
        if let Some(win) = app.get_webview_window(&label) {
            {
                let Ok(mut st) = state().lock() else {
                    return Ok(false);
                };
                st.url = Some(url);
                st.visible = true;
                st.loaded = same_url && was_loaded;
                st.last_activity = Some(Instant::now());
            }
            let _ = win.set_position(Position::Physical(PhysicalPosition::new(
                rect.phys_x,
                rect.phys_y,
            )));
            let _ = win.set_size(Size::Physical(PhysicalSize::new(rect.phys_w, rect.phys_h)));
            if !same_url {
                let _ = win.navigate(parsed);
            }
            if SHOW_EPOCH.load(Ordering::SeqCst) != show_epoch {
                hide_peek_window(&app, &win);
                return Ok(false);
            }
            reveal_peek_window(&app, &win);
            return Ok(same_url && was_loaded);
        }
    }

    // Cold path: create a fresh visible parented webview and align it in exact physical pixels.
    destroy_all_windows(&app);
    let seq = WINDOW_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let label = format!("{LABEL_PREFIX}-{seq}");

    if SHOW_EPOCH.load(Ordering::SeqCst) != show_epoch {
        return Ok(false);
    }

    {
        let Ok(mut st) = state().lock() else {
            return Ok(false);
        };
        st.label = Some(label.clone());
        st.url = Some(url);
        st.visible = true;
        st.loaded = false;
        st.last_activity = Some(Instant::now());
    }

    let win = create_peek_window(&app, &main, &label, parsed, rect, true)?;

    // If the user released the mouse while WebView2 was still initializing, hide immediately.
    if SHOW_EPOCH.load(Ordering::SeqCst) != show_epoch {
        hide_peek_window(&app, &win);
        if let Ok(mut st) = state().lock() {
            st.visible = false;
        }
        arm_idle_watchdog(app);
        return Ok(false);
    }

    Ok(false)
}

/// Forwards mouse wheel / trackpad scrolling into the visible peek webview while holding LMB.
#[tauri::command]
pub fn link_peek_scroll(app: AppHandle, dx: f64, dy: f64, smooth: bool) {
    if !dx.is_finite() || !dy.is_finite() {
        return;
    }
    let label = state()
        .lock()
        .ok()
        .and_then(|s| if s.visible { s.label.clone() } else { None });
    let Some(label) = label else {
        return;
    };
    let Some(win) = app.get_webview_window(&label) else {
        return;
    };
    let dx = dx.clamp(-2400.0, 2400.0);
    let dy = dy.clamp(-2400.0, 2400.0);
    let smooth_js = if smooth { "true" } else { "false" };
    let _ = win.eval(format!(
        "window.__fnPeekScroll && window.__fnPeekScroll({dx:.2}, {dy:.2}, {smooth_js});"
    ));
}

/// Hides & mutes the preview immediately on pointer release, keeping the warm webview briefly
/// for re-peek while hovering; the frontend (on hover leave) or the 15 s watchdog disposes it.
#[tauri::command]
pub fn link_peek_hide(app: AppHandle) {
    SHOW_EPOCH.fetch_add(1, Ordering::SeqCst);
    let label = {
        let Ok(mut st) = state().lock() else {
            return;
        };
        st.visible = false;
        st.last_activity = Some(Instant::now());
        st.label.clone()
    };
    if let Some(label) = label {
        if let Some(win) = app.get_webview_window(&label) {
            hide_peek_window(&app, &win);
            arm_idle_watchdog(app);
            return;
        }
    }
    dispose(&app);
}

/// Cancels any in-flight preview and destroys all peek webviews outright, reclaiming all RAM.
pub fn dispose(app: &AppHandle) {
    if !HAS_PEEK.swap(false, Ordering::AcqRel) {
        return;
    }
    SHOW_EPOCH.fetch_add(1, Ordering::SeqCst);
    DISPOSE_EPOCH.fetch_add(1, Ordering::SeqCst);
    WATCHDOG_TOKEN.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut st) = state().lock() {
        st.label = None;
        st.url = None;
        st.visible = false;
        st.loaded = false;
        st.last_activity = None;
    }
    destroy_all_windows(app);
}

#[tauri::command]
pub fn link_peek_dispose(app: AppHandle) {
    dispose(&app);
}
