//! Loopback-only HTTP bridge (`127.0.0.1:0`) letting the local MCP binary (`fixnote-mcp`) borrow
//! the running Desktop app's already-loaded semantic embedder (`Xenova/multilingual-e5-small@q8`)
//! without bundling ONNX or multiplying ~250 MB RAM across every open IDE client.
//!
//! Security model:
//! - Binds strictly to `127.0.0.1` on an ephemeral OS-assigned port.
//! - Generates a per-launch random 256-bit hex token saved to `<app_data_dir>/embed-bridge.json`
//!   (owner-only `0600` on Unix, removed on clean exit).
//! - Rejects any request without a matching `X-Fixnote-Token` header or exceeding 4 KB.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

const MAX_REQUEST_BYTES: usize = 8 * 1024;
const MAX_CONCURRENT_CONNECTIONS: usize = 8;
const REPLY_TIMEOUT: Duration = Duration::from_millis(6000);

static TMP_SEQ: AtomicU64 = AtomicU64::new(1);

struct ConnGuard(Arc<AtomicUsize>);

impl Drop for ConnGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

#[derive(Clone, Serialize)]
struct BridgeRequestEvent {
    id: String,
    query: String,
}

#[derive(Deserialize)]
struct EmbedHttpRequest {
    query: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedHttpResponse {
    model_id: String,
    vector: Vec<f32>,
}

struct EmbedReply {
    model_id: Option<String>,
    vector: Option<Vec<f32>>,
    error: Option<String>,
}

pub struct EmbedBridgeState {
    pending: Arc<Mutex<HashMap<String, mpsc::SyncSender<EmbedReply>>>>,
    info_path: PathBuf,
}

impl EmbedBridgeState {
    pub fn cleanup(&self) {
        let _ = std::fs::remove_file(&self.info_path);
    }
}

fn generate_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| format!("csprng failed: {e}"))?;
    let mut out = String::with_capacity(64);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    Ok(out)
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn write_info_file(path: &Path, port: u16, token: &str) -> Result<(), String> {
    if std::fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
    {
        return Err("refusing to write embed-bridge info to symlink".into());
    }
    let dir = path.parent().ok_or("embed-bridge path has no parent")?;
    let json = serde_json::json!({
        "port": port,
        "token": token,
        "pid": std::process::id(),
    })
    .to_string();
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = dir.join(format!(".embed-bridge.{}.{seq}.tmp", std::process::id()));
    let write_res = (|| -> std::io::Result<()> {
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp)?;
        f.write_all(json.as_bytes())?;
        f.sync_all()
    })();
    if let Err(e) = write_res {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    if let Err(err) = std::fs::rename(&tmp, path) {
        #[cfg(windows)]
        if err.kind() == std::io::ErrorKind::AlreadyExists {
            let _ = std::fs::remove_file(path);
            if std::fs::rename(&tmp, path).is_ok() {
                return Ok(());
            }
        }
        let _ = std::fs::remove_file(&tmp);
        return Err(err.to_string());
    }
    Ok(())
}

fn send_http(stream: &mut TcpStream, status: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn handle_client(
    mut stream: TcpStream,
    token: &str,
    app: &AppHandle,
    pending: &Arc<Mutex<HashMap<String, mpsc::SyncSender<EmbedReply>>>>,
    seq: &AtomicU64,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(7)));

    let mut buf = vec![0u8; MAX_REQUEST_BYTES];
    let mut filled = 0usize;
    let mut header_end: Option<usize> = None;
    let mut content_len = 0usize;

    while filled < MAX_REQUEST_BYTES {
        match stream.read(&mut buf[filled..]) {
            Ok(0) => break,
            Ok(n) => {
                filled += n;
                if header_end.is_none() {
                    if let Some(pos) = buf[..filled].windows(4).position(|w| w == b"\r\n\r\n") {
                        let end = pos + 4;
                        header_end = Some(end);
                        let headers_str = String::from_utf8_lossy(&buf[..pos]);
                        let mut cl_seen = false;
                        for line in headers_str.lines().skip(1) {
                            if let Some((k, v)) = line.split_once(':') {
                                if k.trim().eq_ignore_ascii_case("content-length") {
                                    if cl_seen {
                                        send_http(
                                            &mut stream,
                                            "400 Bad Request",
                                            r#"{"error":"duplicate_content_length"}"#,
                                        );
                                        return;
                                    }
                                    cl_seen = true;
                                    match v.trim().parse::<usize>() {
                                        Ok(parsed) => content_len = parsed,
                                        Err(_) => {
                                            send_http(
                                                &mut stream,
                                                "400 Bad Request",
                                                r#"{"error":"invalid_content_length"}"#,
                                            );
                                            return;
                                        }
                                    }
                                }
                            }
                        }
                        if content_len > MAX_REQUEST_BYTES.saturating_sub(end)
                            || end.checked_add(content_len).is_none()
                        {
                            send_http(
                                &mut stream,
                                "413 Payload Too Large",
                                r#"{"error":"payload_too_large"}"#,
                            );
                            return;
                        }
                    }
                }
                if let Some(end) = header_end {
                    if let Some(total) = end.checked_add(content_len) {
                        if filled >= total {
                            break;
                        }
                    }
                }
            }
            Err(_) => break,
        }
    }

    let Some(end) = header_end else {
        send_http(&mut stream, "400 Bad Request", r#"{"error":"malformed"}"#);
        return;
    };
    let Some(total) = end.checked_add(content_len) else {
        send_http(
            &mut stream,
            "413 Payload Too Large",
            r#"{"error":"payload_too_large"}"#,
        );
        return;
    };
    if total > MAX_REQUEST_BYTES {
        send_http(
            &mut stream,
            "413 Payload Too Large",
            r#"{"error":"payload_too_large"}"#,
        );
        return;
    }
    if filled < total {
        send_http(
            &mut stream,
            "400 Bad Request",
            r#"{"error":"incomplete_body"}"#,
        );
        return;
    }

    let head = String::from_utf8_lossy(&buf[..end - 4]);
    let mut lines = head.lines();
    let req_line = lines.next().unwrap_or("");
    if !req_line.starts_with("POST /embed ") {
        send_http(&mut stream, "404 Not Found", r#"{"error":"not_found"}"#);
        return;
    }

    let mut token_count = 0usize;
    let mut auth_ok = false;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("x-fixnote-token") {
                token_count += 1;
                if token_count > 1 {
                    send_http(
                        &mut stream,
                        "400 Bad Request",
                        r#"{"error":"duplicate_token"}"#,
                    );
                    return;
                }
                auth_ok = constant_time_eq(v.trim().as_bytes(), token.as_bytes());
            }
        }
    }
    if !auth_ok {
        send_http(
            &mut stream,
            "401 Unauthorized",
            r#"{"error":"unauthorized"}"#,
        );
        return;
    }

    let body_slice = &buf[end..total];
    let req: EmbedHttpRequest = match serde_json::from_slice::<EmbedHttpRequest>(body_slice) {
        Ok(r) if !r.query.trim().is_empty() && r.query.len() <= 2000 => r,
        _ => {
            send_http(
                &mut stream,
                "400 Bad Request",
                r#"{"error":"invalid_query"}"#,
            );
            return;
        }
    };

    let req_id = format!("eb-{}", seq.fetch_add(1, Ordering::Relaxed));
    let (tx, rx) = mpsc::sync_channel::<EmbedReply>(1);
    {
        let Ok(mut map) = pending.lock() else {
            send_http(
                &mut stream,
                "500 Internal Server Error",
                r#"{"error":"lock"}"#,
            );
            return;
        };
        map.insert(req_id.clone(), tx);
    }

    if app
        .emit(
            "embed-bridge-request",
            BridgeRequestEvent {
                id: req_id.clone(),
                query: req.query,
            },
        )
        .is_err()
    {
        if let Ok(mut map) = pending.lock() {
            map.remove(&req_id);
        }
        send_http(
            &mut stream,
            "503 Service Unavailable",
            r#"{"error":"emit_failed"}"#,
        );
        return;
    }

    match rx.recv_timeout(REPLY_TIMEOUT) {
        Ok(reply) => {
            if let (Some(model_id), Some(vector)) = (reply.model_id, reply.vector) {
                let body = serde_json::to_string(&EmbedHttpResponse { model_id, vector })
                    .unwrap_or_else(|_| "{}".into());
                send_http(&mut stream, "200 OK", &body);
            } else {
                let msg = reply.error.unwrap_or_else(|| "unavailable".into());
                let body = serde_json::json!({ "error": msg }).to_string();
                send_http(&mut stream, "503 Service Unavailable", &body);
            }
        }
        Err(_) => {
            if let Ok(mut map) = pending.lock() {
                map.remove(&req_id);
            }
            send_http(&mut stream, "504 Gateway Timeout", r#"{"error":"timeout"}"#);
        }
    }
}

/// Starts the loopback embed bridge on `127.0.0.1:0` and returns state managed by Tauri.
pub fn start(app: AppHandle, app_data_dir: &Path) -> Result<EmbedBridgeState, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = generate_token()?;
    let info_path = app_data_dir.join("embed-bridge.json");
    write_info_file(&info_path, port, &token)?;

    let pending: Arc<Mutex<HashMap<String, mpsc::SyncSender<EmbedReply>>>> =
        Arc::new(Mutex::new(HashMap::new()));
    let pending_bg = Arc::clone(&pending);
    let seq = Arc::new(AtomicU64::new(1));
    let active = Arc::new(AtomicUsize::new(0));

    std::thread::Builder::new()
        .name("fixnote-embed-bridge".into())
        .spawn(move || {
            for mut incoming in listener.incoming().flatten() {
                let acquired = loop {
                    let cur = active.load(Ordering::Acquire);
                    if cur >= MAX_CONCURRENT_CONNECTIONS {
                        break false;
                    }
                    if active
                        .compare_exchange_weak(cur, cur + 1, Ordering::AcqRel, Ordering::Acquire)
                        .is_ok()
                    {
                        break true;
                    }
                };
                if !acquired {
                    send_http(
                        &mut incoming,
                        "503 Service Unavailable",
                        r#"{"error":"busy"}"#,
                    );
                    continue;
                }
                let guard = ConnGuard(Arc::clone(&active));
                let tok = token.clone();
                let app_h = app.clone();
                let pend = Arc::clone(&pending_bg);
                let sq = Arc::clone(&seq);
                if std::thread::Builder::new()
                    .name("embed-client".into())
                    .spawn(move || {
                        let _guard = guard;
                        handle_client(incoming, &tok, &app_h, &pend, &sq);
                    })
                    .is_err()
                {
                    // Guard is dropped if spawn fails, releasing the slot.
                }
            }
        })
        .map_err(|e| e.to_string())?;

    Ok(EmbedBridgeState { pending, info_path })
}

#[tauri::command]
pub fn embed_bridge_reply(
    state: State<'_, EmbedBridgeState>,
    id: String,
    model_id: Option<String>,
    vector: Option<Vec<f32>>,
    error: Option<String>,
) {
    if let Ok(mut map) = state.pending.lock() {
        if let Some(tx) = map.remove(&id) {
            let _ = tx.try_send(EmbedReply {
                model_id,
                vector,
                error,
            });
        }
    }
}
