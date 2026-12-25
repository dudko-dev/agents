//! What the three providers share: a JSON POST with the retry rule, and the SSE reader.

use crate::error::{Error, Result};
use serde_json::Value;
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// A request is sent at most `1 + DEFAULT_MAX_RETRIES` times.
pub const DEFAULT_MAX_RETRIES: u32 = 2;

/// How long to wait before attempt `attempt + 1`: the server's `retry-after-ms` (under a
/// minute) or `retry-after` (seconds, under a minute), else 2 s doubled per attempt.
pub fn retry_delay(
    headers: Option<&reqwest::header::HeaderMap>,
    attempt: u32,
    base_ms: u64,
) -> Duration {
    let header = |name: &str| {
        headers
            .and_then(|h| h.get(name))
            .and_then(|v| v.to_str().ok())
    };
    if let Some(ms) = header("retry-after-ms").and_then(|v| v.trim().parse::<u64>().ok())
        && ms < 60_000
    {
        return Duration::from_millis(ms);
    }
    if let Some(s) = header("retry-after").and_then(|v| v.trim().parse::<f64>().ok())
        && (0.0..60.0).contains(&s)
    {
        return Duration::from_millis((s * 1000.0).round() as u64);
    }
    Duration::from_millis(base_ms * (1 << attempt))
}

/// The message of an error body: `error.message`, `error` as a string, `message`, else the body.
pub fn error_message_of(body: &str, status: u16) -> String {
    let j: Option<Value> = serde_json::from_str(body).ok();
    let e = j.as_ref().and_then(|j| j.get("error"));
    if let Some(m) = e.and_then(|e| e.get("message")).and_then(Value::as_str) {
        return m.to_string();
    }
    if let Some(m) = e.and_then(Value::as_str) {
        return m.to_string();
    }
    if let Some(m) = j
        .as_ref()
        .and_then(|j| j.get("message"))
        .and_then(Value::as_str)
    {
        return m.to_string();
    }
    if body.is_empty() {
        format!("HTTP {status}")
    } else {
        body.to_string()
    }
}

/// How a provider sends its requests. The default client follows no redirect: a request carries
/// the API key, which stays with the address it was configured for.
#[derive(Clone)]
pub struct HttpSettings {
    pub client: reqwest::Client,
    pub max_retries: u32,
    /// The first retry's wait when the server names none, in ms (doubled per attempt).
    pub retry_base_ms: u64,
}

impl Default for HttpSettings {
    fn default() -> Self {
        HttpSettings {
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .expect("an HTTP client that follows no redirect"),
            max_retries: DEFAULT_MAX_RETRIES,
            retry_base_ms: 2000,
        }
    }
}

thread_local! {
    /// On a subagent's worker thread: the host's runtime, where its requests are sent.
    static SEND_ON: std::cell::RefCell<Option<tokio::runtime::Handle>> =
        const { std::cell::RefCell::new(None) };
}

/// The runtime this thread's requests are sent on: the one [`send_on`] named, else the current.
pub(crate) fn sending_runtime() -> tokio::runtime::Handle {
    SEND_ON
        .with_borrow(Clone::clone)
        .unwrap_or_else(tokio::runtime::Handle::current)
}

/// Send this thread's requests on `runtime`. A pooled connection belongs to the runtime that
/// opened it, and a worker's runtime ends with its run while the host's client lives on.
pub(crate) fn send_on(runtime: tokio::runtime::Handle) {
    SEND_ON.set(Some(runtime));
}

/// Send `req` (see [`send_on`]). Dropping the future drops the request either way.
async fn send(req: reqwest::RequestBuilder) -> std::result::Result<reqwest::Response, String> {
    let failed = |e: reqwest::Error| e.without_url().to_string();
    let Some(runtime) = SEND_ON.with_borrow(Clone::clone) else {
        return req.send().await.map_err(failed);
    };
    let mut task = tokio::task::JoinSet::new();
    task.spawn_on(req.send(), &runtime);
    match task.join_next().await {
        Some(Ok(sent)) => sent.map_err(failed),
        _ => Err("the calling runtime stopped".to_string()),
    }
}

/// POST `body` as JSON. 408, 409, 429, 5xx and network failures are sent again (up to
/// `max_retries` times); anything else, and the last failure, is an [`Error::Api`]. A stop ends
/// the request and the waits.
pub async fn post_json(
    http: &HttpSettings,
    url: &str,
    headers: &[(String, String)],
    body: &Value,
    cancel: &CancellationToken,
) -> Result<reqwest::Response> {
    let encoded = serde_json::to_vec(body).map_err(|e| Error::msg(e.to_string()))?;
    let mut attempt = 0;
    loop {
        if cancel.is_cancelled() {
            return Err(Error::aborted());
        }
        let mut req = http
            .client
            .post(url)
            .header("content-type", "application/json");
        for (k, v) in headers {
            req = req.header(k, v);
        }
        let sent = tokio::select! {
            _ = cancel.cancelled() => return Err(Error::aborted()),
            r = send(req.body(encoded.clone())) => r,
        };
        let (err, wait) = match sent {
            Ok(res) if res.status().is_success() => return Ok(res),
            Ok(res) if res.status().is_redirection() => return Err(redirected(url, &res)),
            Ok(res) => {
                let status = res.status().as_u16();
                let wait = retry_delay(Some(res.headers()), attempt, http.retry_base_ms);
                let text = res.text().await.unwrap_or_default();
                let err = Error::Api {
                    message: error_message_of(&text, status),
                    status: Some(status),
                    body: Some(text),
                    url: url.to_string(),
                };
                (err, wait)
            }
            Err(e) => (
                Error::Api {
                    message: format!("Cannot connect to API: {e}"),
                    status: None,
                    body: None,
                    url: url.to_string(),
                },
                retry_delay(None, attempt, http.retry_base_ms),
            ),
        };
        if !err.is_retryable() || attempt >= http.max_retries {
            return Err(err);
        }
        tokio::select! {
            _ = cancel.cancelled() => return Err(Error::aborted()),
            _ = tokio::time::sleep(wait) => {}
        }
        attempt += 1;
    }
}

/// The error of a redirect: where it points, without a query or a user in it.
fn redirected(url: &str, res: &reqwest::Response) -> Error {
    let status = res.status().as_u16();
    let to = res
        .headers()
        .get(reqwest::header::LOCATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|location| res.url().join(location).ok())
        .map(|mut to| {
            to.set_query(None);
            to.set_fragment(None);
            let _ = to.set_username("");
            let _ = to.set_password(None);
            format!(" to {to}")
        })
        .unwrap_or_default();
    Error::Api {
        message: format!(
            "The API answered with a redirect (HTTP {status}){to}, which is not followed: the request carries the API key. Set the base URL to the address the API answers at."
        ),
        status: Some(status),
        body: None,
        url: url.to_string(),
    }
}

/// The JSON object of a response.
pub async fn read_json(res: reqwest::Response) -> Result<Value> {
    let url = res.url().to_string();
    let text = res.text().await.map_err(|e| Error::Api {
        message: format!("Cannot read the response: {}", e.without_url()),
        status: None,
        body: None,
        url: url.clone(),
    })?;
    match serde_json::from_str::<Value>(&text) {
        Ok(v @ Value::Object(_)) => Ok(v),
        _ => Err(Error::Api {
            message: "Invalid JSON response".into(),
            status: None,
            body: Some(text),
            url,
        }),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SseEvent {
    pub event: Option<String>,
    pub data: String,
}

/// The most one line of a provider's stream, or one event's data, may take. Generous: one event
/// can carry a whole base64 picture.
pub const MAX_SSE_EVENT_BYTES: usize = 64 * 1024 * 1024;

/// An incremental parser of a `text/event-stream` body: feed it bytes as they arrive. A line or
/// an event past [`MAX_SSE_EVENT_BYTES`] is refused ([`SseParser::refused`]).
#[derive(Debug, Default)]
pub struct SseParser {
    buffer: Vec<u8>,
    event: Option<String>,
    /// The `data` lines of the event so far, joined.
    data: Option<String>,
    refused: bool,
}

impl SseParser {
    pub fn new() -> Self {
        Self::default()
    }

    fn line(&mut self, line: &str, out: &mut Vec<SseEvent>) {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.is_empty() {
            if let Some(data) = self.data.take() {
                out.push(SseEvent {
                    event: self.event.take(),
                    data,
                });
            }
            self.event = None;
            return;
        }
        if line.starts_with(':') {
            return;
        }
        let (field, value) = line.split_once(':').unwrap_or((line, ""));
        let value = value.strip_prefix(' ').unwrap_or(value);
        match field {
            "event" => self.event = Some(value.to_string()),
            "data" => {
                let held = self.data.as_ref().map_or(0, |d| d.len() + 1);
                if held + value.len() > MAX_SSE_EVENT_BYTES {
                    return self.refuse();
                }
                match &mut self.data {
                    Some(data) => {
                        data.push('\n');
                        data.push_str(value);
                    }
                    None => self.data = Some(value.to_string()),
                }
            }
            _ => {}
        }
    }

    /// Whether a line or an event passed [`MAX_SSE_EVENT_BYTES`]: nothing more is read.
    pub fn refused(&self) -> bool {
        self.refused
    }

    fn refuse(&mut self) {
        *self = SseParser {
            refused: true,
            ..Default::default()
        };
    }

    /// The events completed by `chunk`.
    pub fn push(&mut self, chunk: &[u8]) -> Vec<SseEvent> {
        let mut out = vec![];
        let mut rest = chunk;
        // Only the new bytes are searched, so a long line costs what it is long.
        while !self.refused {
            let end = rest.iter().position(|b| *b == b'\n');
            let more = &rest[..end.unwrap_or(rest.len())];
            // Counted before it is kept (a line is its data and the field's name): one that
            // never ends is refused, not buffered.
            if self.buffer.len() + more.len() > MAX_SSE_EVENT_BYTES + 16 {
                self.refuse();
                break;
            }
            self.buffer.extend_from_slice(more);
            let Some(end) = end else { break };
            rest = &rest[end + 1..];
            let line = std::mem::take(&mut self.buffer);
            self.line(&String::from_utf8_lossy(&line), &mut out);
        }
        out
    }

    /// The event left when the stream ends without a blank line.
    pub fn finish(&mut self) -> Vec<SseEvent> {
        let mut out = vec![];
        if !self.buffer.is_empty() {
            let line = String::from_utf8_lossy(&std::mem::take(&mut self.buffer)).into_owned();
            self.line(&line, &mut out);
        }
        if let Some(data) = self.data.take() {
            out.push(SseEvent {
                event: self.event.take(),
                data,
            });
        }
        out
    }
}

/// The events of a streaming response, as a stream.
pub fn sse_events(res: reqwest::Response) -> impl futures::Stream<Item = Result<SseEvent>> + Send {
    use futures::StreamExt;
    let url = res.url().to_string();
    let status = res.status().as_u16();
    async_stream::try_stream! {
        let mut parser = SseParser::new();
        let mut bytes = res.bytes_stream();
        while let Some(chunk) = bytes.next().await {
            let chunk = chunk.map_err(|e| Error::Api {
                message: format!("The response stream failed: {}", e.without_url()),
                status: None,
                body: None,
                url: url.clone(),
            })?;
            for ev in parser.push(&chunk) {
                yield ev;
            }
            within_bounds(&parser, status, &url)?;
        }
        for ev in parser.finish() {
            yield ev;
        }
        within_bounds(&parser, status, &url)?;
    }
}

// The status is the reply's own, a 2xx: not a failure that is asked again.
fn within_bounds(parser: &SseParser, status: u16, url: &str) -> Result<()> {
    if !parser.refused() {
        return Ok(());
    }
    Err(Error::Api {
        message: format!(
            "The provider sent a Server-Sent Event larger than {MAX_SSE_EVENT_BYTES} bytes; refused"
        ),
        status: Some(status),
        body: None,
        url: url.to_string(),
    })
}

/// `{k: v}` without the null values.
pub fn compact(v: Value) -> Value {
    match v {
        Value::Object(m) => Value::Object(m.into_iter().filter(|(_, v)| !v.is_null()).collect()),
        other => other,
    }
}

pub(crate) fn u64_of(v: Option<&Value>) -> u64 {
    v.and_then(Value::as_f64)
        .map(|f| f.max(0.0) as u64)
        .unwrap_or(0)
}
