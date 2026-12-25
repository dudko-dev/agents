//! What the MCP tests share: the REAL test servers of `packages/test-servers` (the TypeScript
//! cores' own), started through `tests/helpers/*.ts` with Node, and a hand-made HTTP server on
//! loopback for the bounds and the guards. Needs Node 22.6+ on PATH and the workspace's
//! `pnpm install`. No network beyond loopback, no keys.
#![allow(dead_code)]

use dudko_agent::mcp::ConnectedMcp;
use dudko_agent::{Error, ToolCallContext};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// The test MCP server and authorization server (or, with `enterprise_servers.ts`, the IdP, the
/// authorization server and the MCP server), on loopback, for one test.
pub struct LocalMcp {
    child: Mutex<Child>,
    io: Mutex<(ChildStdin, BufReader<ChildStdout>)>,
    pub info: Value,
}

impl LocalMcp {
    /// Start `mcp_servers.ts` with the `startLocalMcp` options.
    pub fn start(options: Value) -> Self {
        Self::start_script(options, "mcp_servers.ts")
    }

    pub fn enterprise(options: Value) -> Self {
        Self::start_script(options, "enterprise_servers.ts")
    }

    fn start_script(options: Value, script: &str) -> Self {
        let path = format!("{}/tests/helpers/{script}", env!("CARGO_MANIFEST_DIR"));
        let mut child = Command::new("node")
            .args([
                "--experimental-strip-types",
                "--disable-warning=ExperimentalWarning",
                &path,
                &options.to_string(),
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("node starts the MCP test servers");
        let stdin = child.stdin.take().unwrap();
        let mut out = BufReader::new(child.stdout.take().unwrap());
        let mut first = String::new();
        out.read_line(&mut first).unwrap();
        let info = serde_json::from_str(&first).expect("the MCP test servers did not start");
        LocalMcp {
            child: Mutex::new(child),
            io: Mutex::new((stdin, out)),
            info,
        }
    }

    pub fn send(&self, command: Value) -> Value {
        let mut io = self.io.lock().unwrap();
        writeln!(io.0, "{command}").unwrap();
        io.0.flush().unwrap();
        let mut line = String::new();
        io.1.read_line(&mut line).unwrap();
        serde_json::from_str(&line).expect("the MCP test servers stopped")
    }

    pub fn state(&self) -> Value {
        self.send(json!({"cmd": "state"}))
    }

    pub fn set(&self, key: &str, value: Value) {
        self.send(json!({"cmd": "set", "key": key, "value": value}));
    }

    pub fn text(&self, key: &str) -> String {
        self.info[key].as_str().unwrap_or_default().to_string()
    }

    pub fn url(&self) -> String {
        self.text("url")
    }
}

impl Drop for LocalMcp {
    fn drop(&mut self) {
        if let Ok(mut io) = self.io.lock() {
            let _ = writeln!(io.0, "{}", json!({"cmd": "close"}));
            let _ = io.0.flush();
        }
        if let Ok(mut child) = self.child.lock() {
            // Only the process this test started, by its handle.
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// Call a mounted tool outside a run.
pub async fn call_tool(c: &ConnectedMcp, key: &str, args: Value) -> Result<Value, Error> {
    let tool = c.tools().get(key).cloned().expect("the tool is mounted");
    (tool.execute)(args, ToolCallContext::outside_run()).await
}

#[derive(Clone, Debug)]
pub struct Req {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl Req {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    pub fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap_or(Value::Null)
    }
}

pub enum Resp {
    Json(u16, Value),
    /// A status with headers and no body.
    Status(u16, Vec<(String, String)>),
    /// A JSON answer sent after this many milliseconds.
    Later(u64, u16, Value),
    /// An event stream: these bytes, then the connection stays open.
    Stream(String),
    /// An event stream in two parts: the first bytes, then - once the `Notify` is told - the
    /// rest; the connection stays open.
    StreamWhen(String, Arc<tokio::sync::Notify>, String),
    /// Never answered.
    Hold,
}

pub struct Fake {
    pub url: String,
    pub seen: Arc<Mutex<Vec<Req>>>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Fake {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Fake {
    pub fn requests(&self) -> Vec<Req> {
        self.seen.lock().unwrap().clone()
    }
}

fn json_answer(status: u16, body: &Value) -> String {
    let body = body.to_string();
    format!(
        "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
        body.len()
    )
}

/// A hand-made HTTP server on loopback: `handler` answers each request.
pub async fn fake(handler: impl Fn(&Req) -> Resp + Send + Sync + 'static) -> Fake {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let seen: Arc<Mutex<Vec<Req>>> = Arc::default();
    let (handler, log) = (Arc::new(handler), seen.clone());
    let task = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let (handler, log) = (handler.clone(), log.clone());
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
                let mut first = lines.next().unwrap_or("").split(' ');
                let req = Req {
                    method: first.next().unwrap_or("").to_string(),
                    path: first.next().unwrap_or("").to_string(),
                    headers: lines
                        .filter_map(|l| l.split_once(':'))
                        .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
                        .collect(),
                    body: String::from_utf8_lossy(&buf[head_end..head_end + length]).to_string(),
                };
                log.lock().unwrap().push(req.clone());
                let out = match handler(&req) {
                    Resp::Hold => {
                        futures::future::pending::<()>().await;
                        return;
                    }
                    Resp::Stream(bytes) => {
                        let head = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n";
                        let _ = socket.write_all(format!("{head}{bytes}").as_bytes()).await;
                        let _ = socket.flush().await;
                        futures::future::pending::<()>().await;
                        return;
                    }
                    Resp::StreamWhen(first, when, rest) => {
                        let head = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n";
                        let _ = socket.write_all(format!("{head}{first}").as_bytes()).await;
                        let _ = socket.flush().await;
                        when.notified().await;
                        let _ = socket.write_all(rest.as_bytes()).await;
                        let _ = socket.flush().await;
                        futures::future::pending::<()>().await;
                        return;
                    }
                    Resp::Json(status, body) => json_answer(status, &body),
                    Resp::Later(ms, status, body) => {
                        tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
                        json_answer(status, &body)
                    }
                    Resp::Status(status, headers) => {
                        let mut out = format!(
                            "HTTP/1.1 {status} X\r\ncontent-length: 0\r\nconnection: close\r\n"
                        );
                        for (k, v) in headers {
                            out.push_str(&format!("{k}: {v}\r\n"));
                        }
                        out + "\r\n"
                    }
                };
                let _ = socket.write_all(out.as_bytes()).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    Fake { url, seen, task }
}

/// A hand-made JSON-RPC server: `answer` gets each request's message and answers its result, or
/// `None` to never answer. A notification gets 202; a GET or DELETE gets 405.
pub async fn fake_mcp(
    answer: impl Fn(&Value, &Req) -> Option<Value> + Send + Sync + 'static,
) -> Fake {
    fake(move |req| {
        if req.method != "POST" {
            return Resp::Status(405, vec![]);
        }
        let msg = req.json();
        if msg.get("id").is_none_or(Value::is_null) {
            return Resp::Status(202, vec![]);
        }
        match answer(&msg, req) {
            Some(result) => Resp::Json(
                200,
                json!({"jsonrpc": "2.0", "id": msg["id"], "result": result}),
            ),
            None => Resp::Hold,
        }
    })
    .await
}

pub fn init_result() -> Value {
    json!({
        "protocolVersion": "2025-11-25",
        "capabilities": {"tools": {}},
        "serverInfo": {"name": "fake", "version": "1"},
    })
}
