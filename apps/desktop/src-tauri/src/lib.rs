//! Desktop shell for Fixnote.
//!
//! The UI and all domain logic live in apps/web and packages/core. Rust hosts only what the browser
//! cannot do well: the local SQLite database, the OS keychain, native file dialogs, fetching
//! pages for link cards (no CORS) and fixnote:// links. Embeddings and speech run in the webview
//! (transformers.js).

mod app_icon;
mod apple_notes;
mod autostart;
mod blobs;
mod call_pill;
mod db;
mod deep_link;
mod embed_bridge;
mod files;
mod http;
mod icon_refresh;
mod keys;
mod link_peek;
mod links;
mod mcp;
mod shortcuts;
mod store;
mod system_audio;
mod theme;
mod tray;
mod webview;

use std::sync::Mutex;

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::Manager;

/// Read AppKit's final geometry in logical points. The overlay never repositions native
/// controls itself. A synchronous Tauri command runs on the main thread.
#[cfg(target_os = "macos")]
#[tauri::command]
fn traffic_light_bounds(window: tauri::WebviewWindow) -> Option<(f64, f64)> {
    use objc2::{msg_send, runtime::AnyObject, MainThreadMarker};
    use objc2_foundation::NSRect;

    let _main = MainThreadMarker::new()?;
    let native = window.ns_window().ok()?.cast::<AnyObject>();
    // SAFETY: the WebviewWindow owns this NSWindow for this synchronous main-thread
    // call. NSWindowZoomButton (2) is the rightmost standard button in the overlay.
    unsafe {
        let button: *mut AnyObject = msg_send![native, standardWindowButton: 2usize];
        if button.is_null() {
            return None;
        }
        let bounds: NSRect = msg_send![button, bounds];
        let nil = std::ptr::null_mut::<AnyObject>();
        let rect: NSRect = msg_send![button, convertRect: bounds, toView: nil];
        let frame: NSRect = msg_send![native, frame];
        let right = rect.origin.x + rect.size.width;
        let center = frame.size.height - rect.origin.y - rect.size.height / 2.0;
        // Discard transient frames during Space changes.
        ((48.0..=120.0).contains(&right) && (16.0..=32.0).contains(&center))
            .then_some((right, center))
    }
}

#[derive(Serialize)]
struct AppInfo {
    version: String,
    os: &'static str,
    arch: &'static str,
    /// Built with an update key (release builds from CI), so it can install signed updates.
    updates: bool,
    /// Installed from the Microsoft Store, which installs updates itself.
    store: bool,
}

/// Round-trip used by the UI to confirm the Rust bridge works.
#[tauri::command]
fn app_info(app: tauri::AppHandle) -> AppInfo {
    let from_store = store::packaged();
    let has_key = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(Value::as_str)
        .is_some_and(|key| !key.is_empty());
    AppInfo {
        version: app.package_info().version.to_string(),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        updates: has_key && !from_store,
        store: from_store,
    }
}

#[tauri::command]
async fn db_execute(app: tauri::AppHandle, sql: String, params: Vec<Value>) -> Result<u64, String> {
    tokio::task::spawn_blocking(move || {
        let state = app.state::<db::Db>();
        let conn = state.0.lock().map_err(|_| "database lock poisoned")?;
        db::execute(&conn, &sql, &params)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn db_query(
    app: tauri::AppHandle,
    sql: String,
    params: Vec<Value>,
) -> Result<Vec<Map<String, Value>>, String> {
    tokio::task::spawn_blocking(move || {
        let state = app.state::<db::Db>();
        let conn = state.0.lock().map_err(|_| "database lock poisoned")?;
        db::query(&conn, &sql, &params)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The window starts hidden (tauri.conf.json) and shows once the webview drew its first frame, in
/// the person's theme: no blank or wrongly lit window while the app starts. When launched via OS
/// autostart (`--autostart`), the window stays quietly in the tray until opened.
#[tauri::command]
fn window_ready(window: tauri::WebviewWindow) {
    if autostart::started_hidden() {
        webview::set_low_memory(&window, true);
        return;
    }
    if !window.is_visible().unwrap_or(true) {
        webview::set_low_memory(&window, false);
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// If the page never says it is ready (a script error), the window shows anyway.
const SHOW_ANYWAY: std::time::Duration = std::time::Duration::from_secs(3);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    autostart::init_from_args();
    tauri::Builder::default()
        // First, so a second launch (the shortcut clicked while the app sits in the tray, or a
        // fixnote:// link) only brings this window back; its link goes to the deep-link plugin.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show(app)
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(shortcuts::plugin())
        .manage(shortcuts::Bound::default())
        .manage(call_pill::CallPillState::default())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let conn = db::open(&dir.join("fixnote.db"))?;
            app.manage(db::Db(Mutex::new(conn)));
            if let Ok(bridge) = embed_bridge::start(app.handle().clone(), &dir) {
                app.manage(bridge);
            }
            icon_refresh::after_update(&dir, &app.package_info().version.to_string());
            if let Some(window) = app.get_webview_window("main") {
                theme::apply_saved(&dir, &window);
                webview::disable_browser_shortcuts(&window);
                webview::grant_permissions(&window);
                std::thread::spawn(move || {
                    std::thread::sleep(SHOW_ANYWAY);
                    window_ready(window);
                });
            }
            tray::create(app.handle())?;
            deep_link::setup(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                // Closing hides the window to the tray: a call being recorded goes on. Quit is in
                // the tray menu.
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    link_peek::dispose(window.app_handle());
                    tray::hide(window.app_handle());
                }
                tauri::WindowEvent::Resized(_) => {
                    link_peek::dispose(window.app_handle());
                    call_pill::sync_visibility(window.app_handle());
                }
                tauri::WindowEvent::Moved(_) => {
                    link_peek::dispose(window.app_handle());
                }
                tauri::WindowEvent::Focused(focused) => {
                    if !focused {
                        link_peek::dispose(window.app_handle());
                    }
                    call_pill::sync_visibility(window.app_handle());
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            #[cfg(target_os = "macos")]
            traffic_light_bounds,
            app_icon::set_app_icon,
            autostart::autostart_get,
            autostart::autostart_set,
            call_pill::call_pill_update,
            call_pill::call_pill_state,
            call_pill::call_pill_dismiss,
            call_pill::call_pill_open,
            call_pill::call_pill_stop,
            theme::set_window_theme,
            window_ready,
            apple_notes::apple_notes_folders,
            apple_notes::apple_notes_read,
            db_execute,
            db_query,
            deep_link::deep_links_take,
            embed_bridge::embed_bridge_reply,
            keys::key_load,
            keys::key_save,
            keys::key_clear,
            files::save_file,
            files::check_project_link,
            files::link_project_folder,
            files::sync_project_skills,
            link_peek::link_peek_preload,
            link_peek::link_peek_show,
            link_peek::link_peek_scroll,
            link_peek::link_peek_hide,
            link_peek::link_peek_dispose,
            links::fetch_page,
            blobs::blob_put,
            blobs::blob_get,
            blobs::blob_delete,
            mcp::mcp_info,
            mcp::mcp_connect,
            http::http_stream,
            http::http_cancel,
            keys::secret_load,
            keys::secret_save,
            keys::secret_clear,
            system_audio::system_audio_supported,
            system_audio::system_audio_start,
            system_audio::system_audio_stop,
            shortcuts::global_shortcuts,
            tray::tray_menu,
            tray::app_quit
        ])
        .build(tauri::generate_context!())
        .expect("error while running Fixnote")
        .run(|app, event| match event {
            // Quitting from the OS (⌘Q) while a call is active: ask first.
            tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } if system_audio::recording() || call_pill::is_active(app) => {
                api.prevent_exit();
                tray::ask_to_quit(app);
            }
            // The Dock icon was clicked while the window was hidden.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => tray::show(app),
            tauri::RunEvent::Exit => {
                link_peek::dispose(app);
                if let Some(bridge) = app.try_state::<embed_bridge::EmbedBridgeState>() {
                    bridge.cleanup();
                }
            }
            _ => {}
        });
}
