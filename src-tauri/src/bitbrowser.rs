//! 比特浏览器（BitBrowser）local API integration.
//!
//! The only thing this module does is talk to the BitBrowser app's own
//! loopback API (default `127.0.0.1:54345`) to list its windows and to ask one
//! window to open a tab at an already-validated creator URL. It never reads
//! page content, cookies, tokens, or storage, and the debug endpoint it uses
//! must be loopback-only, mirroring `publish_bridge.rs` discipline.

use std::future::Future;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

const API_HOST: &str = "127.0.0.1";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_PAGE_SIZE: u32 = 200;

#[derive(Debug, Serialize)]
pub struct BitBrowserWindow {
    pub id: String,
    pub seq: i64,
    pub name: String,
}

#[derive(Debug, Serialize)]
pub struct BitBrowserOpenResult {
    pub opened: bool,
    pub endpoint: String,
}

#[derive(Deserialize)]
struct BitBrowserEnvelope {
    success: Option<bool>,
    #[serde(default)]
    msg: Option<Value>,
    data: Option<Value>,
}

#[derive(Deserialize)]
struct BitBrowserWindowRaw {
    id: String,
    #[serde(default)]
    seq: i64,
    #[serde(default)]
    name: String,
}

#[derive(Deserialize)]
struct BitBrowserOpenData {
    #[serde(default)]
    http: String,
    #[serde(default)]
    ws: String,
}

fn build_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|err| format!("Failed to build HTTP client: {err}"))
}

/// One POST against the BitBrowser loopback API, returning its JSON payload.
fn post_bitbrowser_json<'a>(
    client: &'a reqwest::Client,
    port: u16,
    api_key: Option<&'a str>,
    path: &'a str,
    body: &'a Value,
) -> impl Future<Output = Result<Value, String>> + use<'a> {
    let url = format!("http://{API_HOST}:{port}{path}");
    let mut request = client
        .post(&url)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body.to_string());
    if let Some(key) = api_key.map(str::trim).filter(|key| !key.is_empty()) {
        request = request.header("x-api-key", key);
    }
    async move {
        let response = request
            .send()
            .await
            .map_err(|err| format!("BitBrowser API unreachable at {url}: {err}"))?;
        let status = response.status();
        let text = response
            .text()
            .await
            .map_err(|err| format!("BitBrowser API response unreadable: {err}"))?;
        if !status.is_success() {
            return Err(format!("BitBrowser API returned HTTP {status}: {text}"));
        }
        serde_json::from_str::<Value>(&text)
            .map_err(|err| format!("BitBrowser API returned invalid JSON: {err}"))
    }
}

fn parse_envelope(value: Value, action: &str) -> Result<Value, String> {
    let envelope: BitBrowserEnvelope =
        serde_json::from_value(value).map_err(|err| format!("BitBrowser {action} response invalid: {err}"))?;
    if envelope.success == Some(false) {
        let message = envelope
            .msg
            .map(|msg| match msg {
                Value::String(text) => text,
                other => other.to_string(),
            })
            .unwrap_or_else(|| "unknown error".to_string());
        return Err(format!("BitBrowser {action} failed: {message}"));
    }
    envelope
        .data
        .ok_or_else(|| format!("BitBrowser {action} response has no data"))
}

/// Lists the BitBrowser windows so the publish dialog can offer a picker.
#[tauri::command]
pub async fn bitbrowser_list_windows(
    port: u16,
    api_key: Option<String>,
) -> Result<Vec<BitBrowserWindow>, String> {
    let client = build_client()?;
    let body = serde_json::json!({ "page": 0, "pageSize": MAX_PAGE_SIZE });
    let value = post_bitbrowser_json(&client, port, api_key.as_deref(), "/browser/list", &body).await?;
    let data = parse_envelope(value, "window list")?;
    let list = data
        .get("list")
        .cloned()
        .unwrap_or_else(|| data.clone());
    let windows: Vec<BitBrowserWindowRaw> = serde_json::from_value(list)
        .map_err(|err| format!("BitBrowser window list invalid: {err}"))?;
    Ok(windows
        .into_iter()
        .map(|window| {
            let fallback_name = window.id.clone();
            BitBrowserWindow {
                id: window.id,
                seq: window.seq,
                name: if window.name.trim().is_empty() {
                    fallback_name
                } else {
                    window.name
                },
            }
        })
        .collect())
}

/// Opens one tab at `url` inside the given BitBrowser window.
///
/// The URL is validated with the same rules as `open_external_url`, so the
/// bridge fragment travels in the URL and the extension picks it up. The
/// window id comes from the user's own picker, never from the page.
#[tauri::command]
pub async fn bitbrowser_open_creator_page(
    port: u16,
    api_key: Option<String>,
    window_id: String,
    url: String,
) -> Result<BitBrowserOpenResult, String> {
    let url = crate::files::validate_external_url(&url)?;
    let window_id = window_id.trim().to_string();
    if window_id.is_empty() {
        return Err("BitBrowser window id is empty".to_string());
    }

    let client = build_client()?;
    // Newer BitBrowser builds take `id`; older ones took `browserId`. Sending
    // both keeps either generation working; unknown fields are ignored.
    let body = serde_json::json!({ "id": window_id, "browserId": window_id });
    let value = post_bitbrowser_json(&client, port, api_key.as_deref(), "/browser/open", &body).await?;
    let data = parse_envelope(value, "window open")?;
    let open: BitBrowserOpenData =
        serde_json::from_value(data).map_err(|err| format!("BitBrowser window open response invalid: {err}"))?;
    let endpoint = extract_debug_endpoint(&open.http, &open.ws)?;
    let ws_url = match resolve_browser_ws_url(&client, &endpoint, &open.ws).await {
        Ok(ws_url) => ws_url,
        Err(error) => return Err(error),
    };
    let opened = open_creator_tab_via_cdp(&ws_url, &url).await?;
    Ok(BitBrowserOpenResult { opened, endpoint })
}

/// Pulls `127.0.0.1:<port>` out of the open response and refuses anything that
/// is not loopback, so the debug protocol is never contacted off-machine.
fn extract_debug_endpoint(http: &str, ws: &str) -> Result<String, String> {
    let candidate = if !http.trim().is_empty() {
        http.trim()
    } else {
        ws.trim()
    };
    if candidate.is_empty() {
        return Err("BitBrowser window open response has no debug endpoint".to_string());
    }
    let authority = candidate
        .strip_prefix("ws://")
        .or_else(|| candidate.strip_prefix("wss://"))
        .or_else(|| candidate.strip_prefix("http://"))
        .or_else(|| candidate.strip_prefix("https://"))
        .unwrap_or(candidate);
    let authority = authority.split(['/', '?']).next().unwrap_or("");
    let authority = authority.rsplit('@').next().unwrap_or(authority);
    let (host, port_text) = authority
        .rsplit_once(':')
        .ok_or_else(|| format!("BitBrowser debug endpoint has no port: {authority}"))?;
    if host != "127.0.0.1" && host != "localhost" && host != "[::1]" {
        return Err(format!(
            "BitBrowser debug endpoint is not loopback-only: {host}"
        ));
    }
    let port: u16 = port_text
        .parse()
        .map_err(|_| format!("BitBrowser debug endpoint port invalid: {port_text}"))?;
    Ok(format!("{host}:{port}"))
}

/// Resolves the browser-level CDP WebSocket URL, preferring the `ws` field of
/// the open response and falling back to `/json/version`. Every candidate must
/// be a loopback ws:// URL, or the whole flow is refused.
async fn resolve_browser_ws_url(client: &reqwest::Client, endpoint: &str, ws: &str) -> Result<String, String> {
    if !ws.trim().is_empty() {
        return loopback_ws_url(ws);
    }
    let version_url = format!("http://{endpoint}/json/version");
    let response = client
        .get(&version_url)
        .send()
        .await
        .map_err(|err| format!("BitBrowser debug endpoint unreachable at {endpoint}: {err}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "BitBrowser debug endpoint rejected the version probe (HTTP {})",
            response.status()
        ));
    }
    let version: Value = response
        .json()
        .await
        .map_err(|err| format!("BitBrowser version response invalid: {err}"))?;
    let ws_url = version
        .get("webSocketDebuggerUrl")
        .and_then(Value::as_str)
        .ok_or_else(|| "BitBrowser version response has no webSocketDebuggerUrl".to_string())?;
    loopback_ws_url(ws_url)
}

/// Accepts only `ws://<loopback>/...` URLs, so the debug protocol is never
/// contacted off-machine.
fn loopback_ws_url(candidate: &str) -> Result<String, String> {
    let rest = candidate
        .trim()
        .strip_prefix("ws://")
        .ok_or_else(|| format!("BitBrowser debug socket is not a ws:// URL: {candidate}"))?;
    let (authority, path) = rest
        .split_once('/')
        .ok_or_else(|| format!("BitBrowser debug socket URL has no path: {candidate}"))?;
    let authority = authority.rsplit('@').next().unwrap_or(authority);
    let (host, port_text) = authority
        .rsplit_once(':')
        .ok_or_else(|| format!("BitBrowser debug socket URL has no port: {authority}"))?;
    if host != "127.0.0.1" && host != "localhost" && host != "[::1]" {
        return Err(format!("BitBrowser debug socket is not loopback-only: {host}"));
    }
    let port: u16 = port_text
        .parse()
        .map_err(|_| format!("BitBrowser debug socket port invalid: {port_text}"))?;
    Ok(format!("ws://{host}:{port}/{path}"))
}

/// Opens the tab over the CDP WebSocket with `Target.createTarget`.
///
/// The URL travels as a structured JSON parameter, so nothing depends on how
/// a Chromium build parses an HTTP query string — that ambiguity used to open
/// a blank tab and left the bridge fragment behind. The fragment reaches the
/// page intact, which is what the extension reads.
async fn open_creator_tab_via_cdp(ws_url: &str, url: &str) -> Result<bool, String> {
    use futures_util::{SinkExt, StreamExt};
    use tokio_tungstenite::tungstenite::Message;

    let (socket, _) = tokio_tungstenite::connect_async(ws_url)
        .await
        .map_err(|err| format!("BitBrowser debug socket unreachable: {err}"))?;
    let (mut sink, mut stream) = socket.split();
    let request = serde_json::json!({
        "id": 1,
        "method": "Target.createTarget",
        "params": { "url": url, "background": false },
    });
    sink.send(Message::Text(request.to_string().into()))
        .await
        .map_err(|err| format!("BitBrowser debug socket write failed: {err}"))?;

    while let Some(message) = stream.next().await {
        let message = message.map_err(|err| format!("BitBrowser debug socket read failed: {err}"))?;
        match message {
            Message::Text(text) => {
                let value: Value = serde_json::from_str(text.as_str())
                    .map_err(|err| format!("BitBrowser debug socket reply invalid: {err}"))?;
                if value.get("id").and_then(Value::as_i64) != Some(1) {
                    continue;
                }
                if let Some(error) = value.get("error") {
                    return Err(format!("BitBrowser refused to open the tab: {error}"));
                }
                return Ok(true);
            }
            Message::Close(_) => {
                return Err("BitBrowser debug socket closed before the tab reply".to_string());
            }
            _ => {}
        }
    }
    Err("BitBrowser debug socket ended before the tab reply".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_endpoint_prefers_http_field() {
        let endpoint =
            extract_debug_endpoint("127.0.0.1:9222", "ws://127.0.0.1:9222/devtools/browser/abc").unwrap();
        assert_eq!(endpoint, "127.0.0.1:9222");
    }

    #[test]
    fn debug_endpoint_falls_back_to_ws_field() {
        let endpoint = extract_debug_endpoint("", "ws://127.0.0.1:9333/devtools/browser/abc").unwrap();
        assert_eq!(endpoint, "127.0.0.1:9333");
    }

    #[test]
    fn debug_endpoint_rejects_remote_host() {
        let error = extract_debug_endpoint("10.0.0.8:9222", "").unwrap_err();
        assert!(error.contains("not loopback-only"), "{error}");
    }

    #[test]
    fn debug_endpoint_rejects_missing_port() {
        assert!(extract_debug_endpoint("127.0.0.1", "").is_err());
    }

    #[test]
    fn ws_url_keeps_browser_path_and_validates_loopback() {
        let ws_url = loopback_ws_url("ws://127.0.0.1:9222/devtools/browser/abc123").unwrap();
        assert_eq!(ws_url, "ws://127.0.0.1:9222/devtools/browser/abc123");
        assert!(loopback_ws_url("ws://10.0.0.8:9222/devtools/browser/abc").is_err());
        assert!(loopback_ws_url("http://127.0.0.1:9222/devtools/browser/abc").is_err());
        assert!(loopback_ws_url("ws://127.0.0.1/devtools/browser/abc").is_err());
    }
}
