//! Persists the user's chosen theme (`system` | `light` | `dark`) on disk and applies it to the
//! native desktop window during startup before the webview renders, preventing a blank white flash
//! in dark mode (and vice versa).

use std::path::Path;

use tauri::{AppHandle, Manager, Theme, WebviewWindow};

const FILE_NAME: &str = "window-theme";

// Exact matches for `--background` in packages/ui/src/styles.css.
#[cfg(not(target_os = "macos"))]
const LIGHT_BG: tauri::window::Color = tauri::window::Color(0xfd, 0xfc, 0xfb, 0xff);
#[cfg(not(target_os = "macos"))]
const DARK_BG: tauri::window::Color = tauri::window::Color(0x15, 0x13, 0x12, 0xff);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SavedTheme {
    System,
    Light,
    Dark,
}

impl SavedTheme {
    fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "system" => Some(Self::System),
            "light" => Some(Self::Light),
            "dark" => Some(Self::Dark),
            _ => None,
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }
}

fn read(dir: &Path) -> SavedTheme {
    std::fs::read_to_string(dir.join(FILE_NAME))
        .ok()
        .and_then(|raw| SavedTheme::parse(&raw))
        .unwrap_or(SavedTheme::System)
}

fn write(dir: &Path, theme: SavedTheme) {
    let _ = std::fs::create_dir_all(dir);
    let _ = std::fs::write(dir.join(FILE_NAME), theme.as_str());
}

fn apply(window: &WebviewWindow, theme: SavedTheme) {
    let native = match theme {
        SavedTheme::System => None,
        SavedTheme::Light => Some(Theme::Light),
        SavedTheme::Dark => Some(Theme::Dark),
    };
    let _ = window.set_theme(native);

    // On Windows/Linux the main window is opaque, so tint both the native window surface and
    // WebView2's default background color to match `--background` before first paint. On macOS the
    // window is `transparent: true` for native NSVisualEffectView sidebar vibrancy; `set_theme`
    // alone switches NSWindow's Aqua / DarkAqua appearance without breaking translucency.
    #[cfg(not(target_os = "macos"))]
    {
        let dark = match theme {
            SavedTheme::Dark => true,
            SavedTheme::Light => false,
            SavedTheme::System => matches!(window.theme(), Ok(Theme::Dark)),
        };
        let _ = window.set_background_color(Some(if dark { DARK_BG } else { LIGHT_BG }));
    }
}

/// Applies the last saved window theme during app setup before the main window is revealed.
pub fn apply_saved(dir: &Path, window: &WebviewWindow) {
    apply(window, read(dir));
}

#[tauri::command]
pub fn set_window_theme(app: AppHandle, window: WebviewWindow, theme: String) {
    let Some(parsed) = SavedTheme::parse(&theme) else {
        return;
    };
    if let Ok(dir) = app.path().app_data_dir() {
        write(&dir, parsed);
    }
    apply(&window, parsed);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_saved_theme() {
        let dir = std::env::temp_dir().join(format!(
            "fixnote-theme-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        assert_eq!(read(&dir), SavedTheme::System);

        write(&dir, SavedTheme::Dark);
        assert_eq!(read(&dir), SavedTheme::Dark);

        write(&dir, SavedTheme::Light);
        assert_eq!(read(&dir), SavedTheme::Light);

        write(&dir, SavedTheme::System);
        assert_eq!(read(&dir), SavedTheme::System);

        let _ = std::fs::write(dir.join(FILE_NAME), "bogus");
        assert_eq!(read(&dir), SavedTheme::System);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn desktop_window_configs_start_hidden() {
        // Tauri merges platform configs via JSON Merge Patch (RFC 7396), which replaces the entire
        // `app.windows` array wholesale. Every platform override defining `app.windows` must keep
        // `"visible": false` so the window never flashes before the themed webview paints.
        let configs = [
            ("tauri.conf.json", include_str!("../tauri.conf.json")),
            (
                "tauri.macos.conf.json",
                include_str!("../tauri.macos.conf.json"),
            ),
            (
                "tauri.windows.conf.json",
                include_str!("../tauri.windows.conf.json"),
            ),
        ];
        for (name, raw) in configs {
            let parsed: serde_json::Value =
                serde_json::from_str(raw).unwrap_or_else(|e| panic!("invalid {name}: {e}"));
            let visible = parsed["app"]["windows"][0]["visible"].as_bool();
            assert_eq!(
                visible,
                Some(false),
                "{name} must keep app.windows[0].visible = false"
            );
        }
    }
}
