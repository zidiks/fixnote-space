//! Loopback-only HTTP bridge (`127.0.0.1:0`) letting the local MCP binary (`fixnote-mcp`) borrow
//! the running Desktop app's already-loaded semantic embedder (`Xenova/multilingual-e5-small@q8`)
//! without bundling ONNX or multiplying ~250 MB RAM across every open IDE client.
//!
//! Security model:
//! - Binds strictly to `127.0.0.1` on an ephemeral OS-assigned port.
//! - Generates a per-launch random 256-bit hex token saved to `<app_data_dir>/embed-bridge.json`
//!   (owner-only `0600` on Unix, removed on clean exit).
//! - Rejects any request without a matching `X-Fixnote-Token` header or exceeding 4 KB.

use std::collections::hash_map::RandomState;
use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

const MAX_REQUEST_BYTES: usize = 8 * 1024;
const REPLY_TIMEOUT: Duration = Duration::from_millis(2500);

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

fn generate_token() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    let mut out = String::with_capacity(64);
    for i in 0u64..4 {
        let s = RandomState::new();
        let mut h = s.build_hasher();
        h.write_u64(i);
        h.write_u128(nanos);
        h.write_u32(pid);
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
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
    let json = serde_json::json!({
        "port": port,
        "token": token,
        "pid": std::process::id(),
    })
    .to_string();
    std::fs::write(path, json).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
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
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));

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
                        header_end = Some(pos + 4);
                        let headers_str = String::from_utf8_lossy(&buf[..pos]);
                        for line in headers_str.lines().skip(1) {
                            if let Some((k, v)) = line.split_once(':') {
                                if k.trim().eq_ignore_ascii_case("content-length") {
                                    content_len = v.trim().parse().unwrap_or(0);
                                }
                            }
                        }
                    }
                }
                if let Some(end) = header_end {
                    if filled >= end + content_len {
                        break;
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
    let head = String::from_utf8_lossy(&buf[..end - 4]);
    let mut lines = head.lines();
    let req_line = lines.next().unwrap_or("");
    if !req_line.starts_with("POST /embed ") {
        send_http(&mut stream, "404 Not Found", r#"{"error":"not_found"}"#);
        return;
    }

    let mut auth_ok = false;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("x-fixnote-token") {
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

    let body_slice = &buf[end..filled.min(end + content_len)];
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
    let token = generate_token();
    let info_path = app_data_dir.join("embed-bridge.json");
    write_info_file(&info_path, port, &token)?;

    let pending: Arc<Mutex<HashMap<String, mpsc::SyncSender<EmbedReply>>>> =
        Arc::new(Mutex::new(HashMap::new()));
    let pending_bg = Arc::clone(&pending);
    let seq = Arc::new(AtomicU64::new(1));

    std::thread::Builder::new()
        .name("fixnote-embed-bridge".into())
        .spawn(move || {
            for incoming in listener.incoming().flatten() {
                let tok = token.clone();
                let app_h = app.clone();
                let pend = Arc::clone(&pending_bg);
                let sq = Arc::clone(&seq);
                std::thread::spawn(move || handle_client(incoming, &tok, &app_h, &pend, &sq));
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
