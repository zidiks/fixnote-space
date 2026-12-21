//! Streaming HTTP for the webview: LLM providers the user configured (their own API key, Ollama on
//! localhost) answer with server-sent events, and browsers would block most of them (CORS, a
//! plain-http localhost from the app origin). The UI wraps this into a fetch-like Response.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv6Addr};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tokio::sync::Notify;

#[derive(Deserialize)]
pub struct HttpRequest {
    url: String,
    method: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum HttpEvent {
    Head {
        status: u16,
        headers: Vec<(String, String)>,
    },
    /// Base64 bytes, exactly as received.
    Chunk {
        data: String,
    },
    End,
    Error {
        message: String,
    },
}

fn cancels() -> &'static Mutex<HashMap<u32, Arc<Notify>>> {
    static MAP: OnceLock<Mutex<HashMap<u32, Arc<Notify>>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

static NEXT: AtomicU32 = AtomicU32::new(1);

fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c);
    }
    let c = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(120))
        // Do not follow cross-host redirects automatically: prevents leaking API keys.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    Ok(CLIENT.get_or_init(|| c))
}

fn parse_method(method: &str) -> Result<reqwest::Method, String> {
    if method.eq_ignore_ascii_case("GET") {
        Ok(reqwest::Method::GET)
    } else if method.eq_ignore_ascii_case("POST") {
        Ok(reqwest::Method::POST)
    } else {
        Err("only GET and POST are allowed".into())
    }
}

fn is_blocked_metadata_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_link_local(),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return v4.is_link_local();
            }
            let seg = v6.segments();
            // Link-local fe80::/10 or AWS EC2 IMDSv2 IPv6 endpoint fd00:ec2::254.
            (seg[0] & 0xffc0) == 0xfe80
                || v6 == Ipv6Addr::new(0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x0254)
        }
    }
}

fn validate_request_url(url: &reqwest::Url) -> Result<(), String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err("only http and https".into());
    }
    let host = url.host_str().ok_or_else(|| "missing host".to_string())?;
    let unbracketed = host
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(host);
    if let Ok(ip) = unbracketed.parse::<IpAddr>() {
        if is_blocked_metadata_ip(ip) {
            return Err("link-local or metadata address is not allowed".into());
        }
        return Ok(());
    }
    let normalized = host.trim_end_matches('.').to_ascii_lowercase();
    if normalized == "metadata.google.internal" || normalized == "metadata.goog" {
        return Err("metadata host is not allowed".into());
    }
    Ok(())
}

fn validate_header_name(name: &str) -> Result<(), String> {
    if name.eq_ignore_ascii_case("host") || name.eq_ignore_ascii_case("cookie") {
        return Err(format!("header {name} is not allowed"));
    }
    Ok(())
}

/// Starts a request and returns its id at once; events follow on `events`.
#[tauri::command]
pub fn http_stream(
    window: tauri::WebviewWindow,
    request: HttpRequest,
    events: Channel<HttpEvent>,
) -> Result<u32, String> {
    if window.label() != "main" {
        return Err("unauthorized window".into());
    }
    let url = reqwest::Url::parse(&request.url).map_err(|e| e.to_string())?;
    validate_request_url(&url)?;
    let method = parse_method(&request.method)?;
    let mut builder = client()?.request(method, url.clone());
    for (name, value) in &request.headers {
        validate_header_name(name)?;
        builder = builder.header(name, value);
    }
    if let Some(body) = request.body {
        builder = builder.body(body);
    }
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let stop = Arc::new(Notify::new());
    cancels()
        .lock()
        .map_err(|_| "lock")?
        .insert(id, stop.clone());

    tauri::async_runtime::spawn(async move {
        let outcome = tokio::select! {
            r = async {
                if let (Some(host), Some(port)) = (url.host_str(), url.port_or_known_default()) {
                    let unbracketed = host
                        .strip_prefix('[')
                        .and_then(|h| h.strip_suffix(']'))
                        .unwrap_or(host);
                    if unbracketed.parse::<IpAddr>().is_err() {
                        if let Ok(addrs) = tokio::net::lookup_host((host, port)).await {
                            for addr in addrs {
                                if is_blocked_metadata_ip(addr.ip()) {
                                    return Err("link-local or metadata address is not allowed".into());
                                }
                            }
                        }
                    }
                }
                pump(builder, |e| events.send(e).is_ok()).await
            } => r,
            () = stop.notified() => Err("aborted".into()),
        };
        let _ = events.send(match outcome {
            Ok(()) => HttpEvent::End,
            Err(message) => HttpEvent::Error { message },
        });
        if let Ok(mut map) = cancels().lock() {
            map.remove(&id);
        }
    });
    Ok(id)
}

/// Sends the request and forwards the head and body chunks; `send` returns false once the UI is
/// gone, which ends the stream.
async fn pump(
    builder: reqwest::RequestBuilder,
    send: impl Fn(HttpEvent) -> bool,
) -> Result<(), String> {
    let mut res = builder.send().await.map_err(|e| e.to_string())?;
    let headers = res
        .headers()
        .iter()
        .filter_map(|(k, v)| Some((k.to_string(), v.to_str().ok()?.to_string())))
        .collect();
    if !send(HttpEvent::Head {
        status: res.status().as_u16(),
        headers,
    }) {
        return Ok(());
    }
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        let data = base64::engine::general_purpose::STANDARD.encode(&chunk);
        if !send(HttpEvent::Chunk { data }) {
            break;
        }
    }
    Ok(())
}

/// Stops a running request (the Stop button); dropping the response closes the connection.
#[tauri::command]
pub fn http_cancel(window: tauri::WebviewWindow, id: u32) {
    if window.label() != "main" {
        return;
    }
    if let Some(stop) = cancels().lock().ok().and_then(|mut m| m.remove(&id)) {
        stop.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::sync::Mutex as StdMutex;

    #[test]
    fn streams_head_and_chunks_from_a_local_server() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let n = sock.read(&mut buf).unwrap();
            assert!(String::from_utf8_lossy(&buf[..n]).contains("authorization: Bearer k"));
            sock.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n").unwrap();
            for part in ["data: {\"a\":1}\n\n", "data: [DONE]\n\n"] {
                write!(sock, "{:x}\r\n{part}\r\n", part.len()).unwrap();
                sock.flush().unwrap();
            }
            sock.write_all(b"0\r\n\r\n").unwrap();
        });
        let events = StdMutex::new(Vec::new());
        let builder = reqwest::Client::new()
            .post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
            .header("Authorization", "Bearer k")
            .body("{}");
        tauri::async_runtime::block_on(pump(builder, |e| {
            events.lock().unwrap().push(e);
            true
        }))
        .unwrap();
        let events = events.into_inner().unwrap();
        let HttpEvent::Head { status, headers } = &events[0] else {
            panic!("no head")
        };
        assert_eq!(*status, 200);
        assert!(headers
            .iter()
            .any(|(k, v)| k == "content-type" && v == "text/event-stream"));
        let body: Vec<u8> = events[1..]
            .iter()
            .filter_map(|e| match e {
                HttpEvent::Chunk { data } => Some(
                    base64::engine::general_purpose::STANDARD
                        .decode(data)
                        .unwrap(),
                ),
                _ => None,
            })
            .flatten()
            .collect();
        assert_eq!(
            String::from_utf8(body).unwrap(),
            "data: {\"a\":1}\n\ndata: [DONE]\n\n"
        );
    }

    #[test]
    fn restricts_methods_to_get_and_post() {
        assert_eq!(parse_method("GET").unwrap(), reqwest::Method::GET);
        assert_eq!(parse_method("post").unwrap(), reqwest::Method::POST);
        assert!(parse_method("PUT").is_err());
        assert!(parse_method("DELETE").is_err());
        assert!(parse_method("PATCH").is_err());
    }

    #[test]
    fn does_not_follow_redirects() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = [0u8; 1024];
            let _ = sock.read(&mut buf);
            sock.write_all(
                b"HTTP/1.1 302 Found\r\nlocation: http://127.0.0.1:1/leak\r\ncontent-length: 0\r\n\r\n",
            )
            .unwrap();
        });
        let events = StdMutex::new(Vec::new());
        let builder = client()
            .unwrap()
            .post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
            .header("x-api-key", "secret");
        tauri::async_runtime::block_on(pump(builder, |e| {
            events.lock().unwrap().push(e);
            true
        }))
        .unwrap();
        let events = events.into_inner().unwrap();
        let HttpEvent::Head { status, .. } = &events[0] else {
            panic!("expected head")
        };
        assert_eq!(*status, 302);
    }
}
