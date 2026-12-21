//! The recovery secret lives in the OS credential store, never in files or the webview.
//! Values cross IPC as base64 text; the UI owns the format.

const SERVICE: &str = "space.fixnote.app";
const ACCOUNT: &str = "recovery-secret";

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| e.to_string())
}

/// Other secrets (an LLM API key) under "secret:<name>"; names are short slugs.
fn named(name: &str) -> Result<keyring::Entry, String> {
    let ok = !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    if !ok {
        return Err("bad secret name".into());
    }
    keyring::Entry::new(SERVICE, &format!("secret:{name}")).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn secret_load(name: String) -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(move || match named(&name)?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn secret_save(name: String, value: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        named(&name)?
            .set_password(&value)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn secret_clear(name: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || match named(&name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn key_load() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(move || match entry()?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn key_save(value: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || entry()?.set_password(&value).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn key_clear() -> Result<(), String> {
    tokio::task::spawn_blocking(move || match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    })
    .await
    .map_err(|e| e.to_string())?
}
