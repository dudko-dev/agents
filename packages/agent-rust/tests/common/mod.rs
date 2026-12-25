//! A scripted HTTP server on loopback for the tests: it answers the requests it gets with the
//! replies it was given, in order, and keeps what was asked. No network, no keys.
#![allow(dead_code)]

use serde_json::Value;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[derive(Clone, Debug)]
pub struct Reply {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub content_type: String,
    pub body: String,
    /// Never answer: hold the connection open.
    pub hang: bool,
}

impl Reply {
    pub fn json(status: u16, body: Value) -> Self {
        Reply {
            status,
            headers: vec![],
            content_type: "application/json".into(),
            body: body.to_string(),
            hang: false,
        }
    }

    /// A server-sent-events stream of `data:` lines, one per value.
    pub fn sse(events: &[Value]) -> Self {
        let mut body = String::new();
        for e in events {
            body.push_str(&format!("data: {e}\n\n"));
        }
        Reply {
            status: 200,
            headers: vec![],
            content_type: "text/event-stream".into(),
            body,
            hang: false,
        }
    }

    /// The same stream with `[DONE]` at the end, as OpenAI sends it.
    pub fn openai_sse(events: &[Value]) -> Self {
        let mut r = Self::sse(events);
        r.body.push_str("data: [DONE]\n\n");
        r
    }

    pub fn hang() -> Self {
        Reply {
            hang: true,
            ..Self::json(200, Value::Null)
        }
    }

    /// The reply comes `ms` later.
    pub fn late(self, ms: u64) -> Self {
        self.header(LATE, &ms.to_string())
    }

    pub fn header(mut self, name: &str, value: &str) -> Self {
        self.headers.push((name.into(), value.into()));
        self
    }

    /// The reply breaks off: more is declared than is sent before the connection closes.
    pub fn cut(self) -> Self {
        self.header(CUT, "1")
    }
}

const CUT: &str = "x-test-cut";
const LATE: &str = "x-test-late-ms";

#[derive(Clone, Debug)]
pub struct Seen {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
    pub body: Value,
    /// The body as it came (a multipart form is no JSON).
    pub raw: Vec<u8>,
}

impl Seen {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}

pub struct Server {
    pub url: String,
    pub seen: Arc<Mutex<Vec<Seen>>>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Server {
    pub fn requests(&self) -> Vec<Seen> {
        self.seen.lock().unwrap().clone()
    }
}

/// Start a server that answers with `replies` in order; past the end it repeats the last one.
pub async fn serve(replies: Vec<Reply>) -> Server {
    serve_with(move |index, _| replies[index.min(replies.len() - 1)].clone()).await
}

/// Start a server whose reply is chosen by `pick(index, request)`.
pub async fn serve_with(pick: impl Fn(usize, &Seen) -> Reply + Send + Sync + 'static) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let seen: Arc<Mutex<Vec<Seen>>> = Arc::default();
    let (pick, log) = (Arc::new(pick), seen.clone());
    let task = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let (pick, log) = (pick.clone(), log.clone());
            tokio::spawn(async move {
                let mut buf = vec![];
                let mut chunk = [0u8; 8192];
                let (head_end, length) = loop {
                    let Ok(n) = socket.read(&mut chunk).await else {
                        return;
                    };
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    if let Some(at) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&buf[..at]).to_string();
                        let length = head
                            .lines()
                            .filter_map(|l| l.split_once(':'))
                            .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
                            .and_then(|(_, v)| v.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        break (at + 4, length);
                    }
                };
                while buf.len() < head_end + length {
                    let Ok(n) = socket.read(&mut chunk).await else {
                        return;
                    };
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                }
                let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
                let mut lines = head.lines();
                let first = lines.next().unwrap_or("");
                let method = first.split(' ').next().unwrap_or("").to_string();
                let path = first.split(' ').nth(1).unwrap_or("").to_string();
                let headers = lines
                    .filter_map(|l| l.split_once(':'))
                    .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
                    .collect();
                let body = serde_json::from_slice(&buf[head_end..head_end + length])
                    .unwrap_or(Value::Null);
                let request = Seen {
                    method,
                    path,
                    headers,
                    body,
                    raw: buf[head_end..head_end + length].to_vec(),
                };
                let (index, reply) = {
                    let mut log = log.lock().unwrap();
                    log.push(request.clone());
                    let index = log.len() - 1;
                    (index, pick(index, &request))
                };
                let _ = index;
                if reply.hang {
                    futures::future::pending::<()>().await;
                }
                if let Some(ms) = reply.headers.iter().find(|(k, _)| k == LATE) {
                    let ms = ms.1.parse().unwrap_or(0);
                    tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
                }
                let mut out = format!(
                    "HTTP/1.1 {} X\r\ncontent-type: {}\r\ncontent-length: {}\r\nconnection: close\r\n",
                    reply.status,
                    reply.content_type,
                    reply.body.len()
                        + if reply.headers.iter().any(|(k, _)| k == CUT) {
                            64
                        } else {
                            0
                        }
                );
                for (k, v) in &reply.headers {
                    out.push_str(&format!("{k}: {v}\r\n"));
                }
                out.push_str("\r\n");
                out.push_str(&reply.body);
                let _ = socket.write_all(out.as_bytes()).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    Server { url, seen, task }
}

/// A Chat Completions stream that says `text` and stops.
pub fn openai_text(text: &str) -> Reply {
    use serde_json::json;
    Reply::openai_sse(&[
        json!({"choices": [{"index": 0, "delta": {"role": "assistant", "content": text}}]}),
        json!({"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}}),
    ])
}

/// A Chat Completions stream that calls one tool.
pub fn openai_tool_call(name: &str, args: Value) -> Reply {
    use serde_json::json;
    Reply::openai_sse(&[
        json!({"choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [
            {"index": 0, "id": "call_1", "type": "function", "function": {"name": name, "arguments": args.to_string()}}
        ]}}]}),
        json!({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}}),
    ])
}

/// A non-streamed Chat Completions reply with `content`.
pub fn openai_json(content: &str) -> Reply {
    use serde_json::json;
    Reply::json(
        200,
        json!({
            "choices": [{"index": 0, "message": {"role": "assistant", "content": content}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
        }),
    )
}

/// The first system message of a Chat Completions request.
pub fn system_of(seen: &Seen) -> String {
    seen.body["messages"][0]["content"]
        .as_str()
        .unwrap_or("")
        .to_string()
}
