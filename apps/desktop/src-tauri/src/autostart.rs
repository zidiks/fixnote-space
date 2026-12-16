//! Launch Fixnote automatically at OS login so local MCP, global shortcuts and sync are always
//! ready without opening the app manually.
//!
//! - Windows: `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` value `"Fixnote"` pointing at
//!   the current executable with `--autostart` (so Fixnote starts quietly in the tray).
//! - macOS: LaunchAgent plist at `~/Library/LaunchAgents/space.fixnote.app.plist` with `--autostart`.
//! - Linux: XDG autostart desktop entry at `~/.config/autostart/fixnote.desktop`.

use std::sync::atomic::{AtomicBool, Ordering};

/// Command-line flag passed by the OS login entry so the main window stays hidden in the tray.
pub const AUTOSTART_ARG: &str = "--autostart";

static STARTED_HIDDEN: AtomicBool = AtomicBool::new(false);

/// Detects whether this process was started with `--autostart` and records it once at boot.
pub fn init_from_args() -> bool {
    let hidden = std::env::args().any(|a| a == AUTOSTART_ARG);
    STARTED_HIDDEN.store(hidden, Ordering::Relaxed);
    hidden
}

/// True when the app was launched via OS autostart and should remain in the tray until opened.
pub fn started_hidden() -> bool {
    STARTED_HIDDEN.load(Ordering::Relaxed)
}

/// Clears the autostart-hidden state once the user explicitly opens the app (tray, Dock, second
/// instance, shortcut).
pub fn mark_opened() {
    STARTED_HIDDEN.store(false, Ordering::Relaxed);
}

#[tauri::command]
pub fn autostart_get() -> Result<bool, String> {
    is_enabled()
}

#[tauri::command]
pub fn autostart_set(enabled: bool) -> Result<(), String> {
    set_enabled(enabled)
}

// ── Windows ─────────────────────────────────────────────────────────────────

#[cfg(windows)]
mod imp {
    use super::AUTOSTART_ARG;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::ERROR_FILE_NOT_FOUND;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
        HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SZ,
    };

    const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const VALUE_NAME: &str = "Fixnote";

    fn wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    pub fn is_enabled() -> Result<bool, String> {
        let subkey = wide(RUN_KEY);
        let name = wide(VALUE_NAME);
        let mut hkey = HKEY::default();
        // SAFETY: standard Win32 registry open on HKCU\...\Run with read-only access.
        let status = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                Some(0),
                KEY_QUERY_VALUE,
                &mut hkey,
            )
        };
        if status.is_err() {
            return Ok(false);
        }
        let mut size = 0u32;
        // SAFETY: querying value existence only (null buffer).
        let q = unsafe {
            RegQueryValueExW(
                hkey,
                PCWSTR(name.as_ptr()),
                None,
                None,
                None,
                Some(&mut size),
            )
        };
        // SAFETY: closing handle obtained from RegOpenKeyExW.
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        Ok(q.is_ok() && size > 0)
    }

    pub fn set_enabled(enabled: bool) -> Result<(), String> {
        let subkey = wide(RUN_KEY);
        let name = wide(VALUE_NAME);
        let mut hkey = HKEY::default();
        // SAFETY: standard Win32 registry open on HKCU\...\Run for writing.
        let status = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                Some(0),
                KEY_SET_VALUE,
                &mut hkey,
            )
        };
        if let Err(err) = status.ok() {
            return Err(format!(
                "Could not open Windows startup registry key: {err}"
            ));
        }
        let result = if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let cmd = format!("\"{}\" {}", exe.to_string_lossy(), AUTOSTART_ARG);
            let data = wide(&cmd);
            let bytes =
                // SAFETY: UTF-16 slice converted to raw bytes of exact length `data.len() * 2`.
                unsafe { std::slice::from_raw_parts(data.as_ptr().cast::<u8>(), data.len() * 2) };
            // SAFETY: writing REG_SZ value to open HKCU Run key.
            unsafe { RegSetValueExW(hkey, PCWSTR(name.as_ptr()), Some(0), REG_SZ, Some(bytes)) }
                .ok()
                .map_err(|e| format!("Could not enable Windows autostart: {e}"))
        } else {
            // SAFETY: deleting named value from open HKCU Run key.
            let del = unsafe { RegDeleteValueW(hkey, PCWSTR(name.as_ptr())) };
            if del == ERROR_FILE_NOT_FOUND {
                Ok(())
            } else {
                del.ok()
                    .map_err(|e| format!("Could not disable Windows autostart: {e}"))
            }
        };
        // SAFETY: closing handle obtained from RegOpenKeyExW.
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        result
    }
}

// ── macOS ───────────────────────────────────────────────────────────────────

#[cfg(target_os = "macos")]
mod imp {
    use super::AUTOSTART_ARG;
    use std::path::PathBuf;

    const LABEL: &str = "space.fixnote.app";

    fn plist_path() -> Result<PathBuf, String> {
        let home = std::env::var_os("HOME").ok_or("no HOME directory")?;
        Ok(PathBuf::from(home)
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{LABEL}.plist")))
    }

    fn xml_escape(s: &str) -> String {
        s.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
    }

    pub fn is_enabled() -> Result<bool, String> {
        Ok(plist_path()?.exists())
    }

    pub fn set_enabled(enabled: bool) -> Result<(), String> {
        let path = plist_path()?;
        if !enabled {
            if path.exists() {
                std::fs::remove_file(&path).map_err(|e| e.to_string())?;
            }
            return Ok(());
        }
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe_str = exe.to_string_lossy();
        if exe_str.starts_with("/Volumes/") || exe_str.contains("/AppTranslocation/") {
            return Err("not-installed".into());
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>{exe}</string>
    <string>{arg}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
</dict>
</plist>
"#,
            label = LABEL,
            exe = xml_escape(&exe_str),
            arg = AUTOSTART_ARG,
        );
        std::fs::write(&path, plist).map_err(|e| e.to_string())
    }
}

// ── Linux / fallback ────────────────────────────────────────────────────────

#[cfg(all(not(windows), not(target_os = "macos")))]
mod imp {
    use super::AUTOSTART_ARG;
    use std::path::PathBuf;

    fn desktop_path() -> Result<PathBuf, String> {
        let base = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
            .ok_or("no config directory")?;
        Ok(base.join("autostart").join("fixnote.desktop"))
    }

    pub fn is_enabled() -> Result<bool, String> {
        Ok(desktop_path()?.exists())
    }

    pub fn set_enabled(enabled: bool) -> Result<(), String> {
        let path = desktop_path()?;
        if !enabled {
            if path.exists() {
                std::fs::remove_file(&path).map_err(|e| e.to_string())?;
            }
            return Ok(());
        }
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let content = format!(
            "[Desktop Entry]\nType=Application\nName=Fixnote\nExec=\"{}\" {}\nX-GNOME-Autostart-enabled=true\n",
            exe.to_string_lossy(),
            AUTOSTART_ARG
        );
        std::fs::write(&path, content).map_err(|e| e.to_string())
    }
}

use imp::{is_enabled, set_enabled};
