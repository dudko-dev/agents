//! MCP over HTTP against the REAL test servers the TypeScript cores use
//! (`packages/test-servers`, started through `tests/helpers/mcp_servers.ts`): both protocol
//! revisions, the deprecated HTTP+SSE transport, the tools' names and marks, structured
//! results, tool list changes, OAuth (DCR, CIMD, PKCE, state, iss, refresh, the token bound to
//! its server) - and the bounds the client keeps (pages, message size, deadlines, redirects)
//! against hand-made servers. Every guard here has a mutation check (CLAUDE.md, "MCP").

mod common;
mod mcp_support;

use base64::Engine;
use dudko_agent::mcp::*;
use dudko_agent::tools::approval::{ToolApprovalConfig, ToolApprovalMode};
use dudko_agent::{AgentConfig, ProviderModelSpec, RunOptions, ToolMode, create_agent};
use futures::FutureExt;
use indexmap::IndexMap;
use mcp_support::{LocalMcp, Resp, call_tool, fake, fake_mcp, init_result};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn one(name: &str, cfg: McpHttpServerConfig) -> IndexMap<String, McpHttpServerConfig> {
    IndexMap::from([(name.to_string(), cfg)])
}

async fn connect(name: &str, cfg: McpHttpServerConfig) -> ConnectedMcp {
    connect_mcp_http(one(name, cfg), ConnectMcpOptions::default()).await
}

fn keys(c: &ConnectedMcp) -> Vec<String> {
    c.tools().keys().cloned().collect()
}

fn logs() -> (Arc<Mutex<Vec<String>>>, McpLog) {
    let lines: Arc<Mutex<Vec<String>>> = Arc::default();
    let sink = lines.clone();
    let log: McpLog = Arc::new(move |_: &str, m: &str| sink.lock().unwrap().push(m.to_string()));
    (lines, log)
}

fn query(url: &url::Url, key: &str) -> String {
    url.query_pairs()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
        .unwrap_or_default()
}

fn provider(server: &str, redirect: &str) -> McpOAuthProvider {
    McpOAuthProvider::new(McpOAuthProviderOptions::new(server, redirect)).unwrap()
}

fn callback(code: &str, state: &str, iss: Option<&str>) -> McpOAuthCallback {
    McpOAuthCallback {
        code: Some(code.into()),
        state: Some(state.into()),
        iss: iss.map(str::to_string),
        error: None,
        error_description: None,
    }
}

async fn wait_for(flag: &AtomicBool) {
    for _ in 0..200 {
        if flag.load(Ordering::SeqCst) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the change was not announced");
}

// ── shared (mcp/shared.ts, word for word) ──

#[test]
fn guard_instructions_are_quoted_line_by_line_and_capped() {
    assert_eq!(render_mcp_instructions(&[]), "");
    let entry = |server: &str, instructions: &str| McpServerInstructions {
        server: server.into(),
        instructions: instructions.into(),
    };
    assert_eq!(render_mcp_instructions(&[entry("a", "  ")]), "");
    let one = render_mcp_instructions(&[entry("docs \"x\"", "Line 1\r\nLine 2\u{202E}")]);
    assert!(one.starts_with(&format!(
        "MCP SERVER INSTRUCTIONS:\n{MCP_INSTRUCTIONS_PREAMBLE}\n\n"
    )));
    assert!(
        one.contains("Server \"docs 'x'\":\n| Line 1\n| Line 2"),
        "{one}"
    );
    assert!(!one.contains('\u{202E}'));
    let many: Vec<_> = (0..5)
        .map(|i| entry(&format!("s{i}"), &"x".repeat(3000)))
        .collect();
    let big = render_mcp_instructions(&many);
    assert!(big.contains(&format!(
        "| {}{MCP_INSTRUCTIONS_TRUNCATED}",
        "x".repeat(2000)
    )));
    assert!(big.contains("(notes of \"s4\" omitted: the total length cap was reached)"));
    let runs: usize = regex::Regex::new("x+")
        .unwrap()
        .find_iter(&big)
        .map(|m| m.as_str().len())
        .filter(|n| *n > 1)
        .sum();
    assert_eq!(runs, 8000);
}

#[test]
fn structured_content_reaches_the_model_once() {
    let s = json!({"a": 1, "b": 2});
    assert_eq!(
        drop_structured_duplicates(
            &json!([{"type": "text", "text": "{\"b\":2,\"a\":1}"}, {"type": "text", "text": "A sentence."}]),
            &s
        ),
        json!([{"type": "text", "text": "A sentence."}])
    );
    assert_eq!(with_structured_content(json!(""), Some(&s), None), s);
    assert_eq!(with_structured_content(json!("t"), None, None), json!("t"));
    assert_eq!(
        with_structured_content(json!("t"), Some(&s), Some("n")),
        json!({"note": "n", "structuredContent": s, "content": "t"})
    );
    assert!(output_schema_note("t", "bad\n  value").contains("(bad value)"));
    assert_eq!(
        flatten_content(Some(
            &json!([{"type": "text", "text": "a"}, {"type": "text", "text": "b"}])
        )),
        json!("a\nb")
    );
}

#[test]
fn protocol_and_transport_names() {
    assert_eq!(mcp_protocol_mode(None, "s"), Ok(McpProtocolMode::Legacy));
    assert_eq!(
        mcp_protocol_mode(Some("auto"), "s"),
        Ok(McpProtocolMode::Auto)
    );
    assert_eq!(
        mcp_protocol_mode(Some("modern"), "s"),
        Ok(McpProtocolMode::Modern)
    );
    assert!(mcp_protocol_mode(Some("2026"), "s").is_err());
    let legacy = McpProtocolMode::Legacy;
    assert_eq!(
        mcp_http_transport_of(None, legacy, "s"),
        Ok(McpHttpTransport::StreamableHttp)
    );
    assert_eq!(
        mcp_http_transport_of(Some("sse"), legacy, "s"),
        Ok(McpHttpTransport::Sse)
    );
    assert!(mcp_http_transport_of(Some("sse"), McpProtocolMode::Auto, "s").is_err());
    assert!(mcp_http_transport_of(Some("sse"), McpProtocolMode::Modern, "s").is_err());
    assert!(mcp_http_transport_of(Some("websocket"), legacy, "s").is_err());
}

// ── both protocol revisions, against the real server ──

async fn mounted_called_shaped(protocol: &str) {
    let mcp = LocalMcp::start(json!({
        "protocol": protocol,
        "instructions": "Use echo for echoes.",
        "structuredTools": true,
    }));
    let mut cfg = McpHttpServerConfig::new(mcp.url());
    if protocol == "modern" {
        cfg.protocol = McpProtocolMode::Auto;
    }
    let c = connect("local", cfg).await;
    let results = c.results();
    assert!(results[0].connected, "{:?}", results[0].error);
    let tools = c.tools();
    for k in [
        "local__echo",
        "local__secret",
        "local__boom",
        "local__report",
    ] {
        assert!(tools.contains_key(k), "{k} in {:?}", keys(&c));
    }
    // Guard: `readOnlyHint` is what the consent gate reads.
    assert!(tools["local__secret"].read_only);
    assert!(!tools["local__echo"].read_only);
    assert!(
        c.catalog()
            .iter()
            .any(|e| e.name == "local__secret" && e.read_only)
    );
    assert!(c.listed().iter().any(|t| t.name == "echo" && t.destructive));
    let protocols = c.protocols();
    assert_eq!(
        protocols[0].version,
        if protocol == "modern" {
            "2026-07-28"
        } else {
            "2025-11-25"
        }
    );
    assert_eq!(protocols[0].era, protocol);
    assert_eq!(c.instructions()[0].instructions, "Use echo for echoes.");
    assert_eq!(tools["local__echo"].mcp.as_ref().unwrap().server, "local");
    assert_eq!(
        call_tool(&c, "local__echo", json!({"text": "hi"}))
            .await
            .unwrap(),
        json!("echo:hi")
    );
    assert_eq!(
        call_tool(&c, "local__secret", json!({})).await.unwrap(),
        json!(mcp.text("secret"))
    );
    // An `isError` result is a failed call.
    assert!(call_tool(&c, "local__boom", json!({})).await.is_err());
    assert_eq!(
        call_tool(&c, "local__report", json!({})).await.unwrap(),
        json!({"city": "Lisbon", "temperature": 21, "tags": ["mild", "clear"]})
    );
    // A result that breaks the declared outputSchema is passed on, with a note.
    mcp.set("structuredFaults", json!({"result": "mismatch"}));
    let out = call_tool(&c, "local__report", json!({})).await.unwrap();
    assert!(
        out["note"]
            .as_str()
            .unwrap_or("")
            .contains("does not follow the output schema"),
        "{out}"
    );
    mcp.set("structuredFaults", json!({"result": null}));
    if protocol == "modern" {
        // Every request of 2026-07-28 carries its revision: no initialize was sent.
        let state = mcp.state();
        let methods: Vec<&str> = state["requests"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|r| r["method"].as_str())
            .collect();
        assert!(!methods.contains(&"initialize"));
        assert!(methods.contains(&"server/discover"));
    }
    c.close().await;
    // Closed: the tools given out fail.
    let tool = tools["local__echo"].clone();
    let late = (tool.execute)(
        json!({"text": "x"}),
        dudko_agent::ToolCallContext::outside_run(),
    );
    assert!(late.await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_legacy_server_tools_mounted_called_and_shaped() {
    mounted_called_shaped("legacy").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_modern_server_tools_mounted_called_and_shaped() {
    mounted_called_shaped("modern").await;
}

async fn list_change_announced(protocol: &str) {
    let mcp = LocalMcp::start(json!({"protocol": protocol}));
    let changed = Arc::new(AtomicBool::new(false));
    let flag = changed.clone();
    let mut cfg = McpHttpServerConfig::new(mcp.url());
    if protocol == "modern" {
        cfg.protocol = McpProtocolMode::Modern;
    }
    let c = connect_mcp_http(
        one("local", cfg),
        ConnectMcpOptions {
            on_tools_changed: Some(Arc::new(move |server: &str| {
                assert_eq!(server, "local");
                flag.store(true, Ordering::SeqCst);
            })),
            ..Default::default()
        },
    )
    .await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    tokio::time::sleep(Duration::from_millis(300)).await;
    mcp.send(json!({"cmd": "addTool", "name": "extra"}));
    wait_for(&changed).await;
    c.refresh_server("local").await.unwrap();
    assert!(keys(&c).contains(&"local__extra".to_string()));
    mcp.send(json!({"cmd": "removeTool", "name": "extra"}));
    c.refresh_server("local").await.unwrap();
    assert!(!keys(&c).contains(&"local__extra".to_string()));
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_tool_list_change_is_announced_legacy() {
    list_change_announced("legacy").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_tool_list_change_is_announced_modern() {
    list_change_announced("modern").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn auto_speaks_2025_to_a_2025_server_and_modern_refuses_it() {
    let mcp = LocalMcp::start(json!({"protocol": "legacy"}));
    let mut cfg = McpHttpServerConfig::new(mcp.url());
    cfg.protocol = McpProtocolMode::Auto;
    let auto = connect("s", cfg.clone()).await;
    assert_eq!(auto.protocols()[0].era, "legacy");
    auto.close().await;
    cfg.protocol = McpProtocolMode::Modern;
    let modern = connect("s", cfg).await;
    let r = &modern.results()[0];
    assert!(!r.connected);
    assert!(
        r.error
            .as_deref()
            .unwrap()
            .contains(MCP_MODERN_REFUSED_HINT),
        "{:?}",
        r.error
    );
    assert!(modern.tools().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn one_failing_server_does_not_hold_the_others() {
    let mcp = LocalMcp::start(json!({}));
    let mut down = McpHttpServerConfig::new("http://127.0.0.1:9/mcp");
    down.connect_timeout_ms = Some(3000);
    let servers = IndexMap::from([
        ("down".to_string(), down),
        ("up".to_string(), McpHttpServerConfig::new(mcp.url())),
    ]);
    let c = connect_mcp_http(servers, ConnectMcpOptions::default()).await;
    let got: Vec<String> = c
        .results()
        .iter()
        .map(|r| format!("{}:{}", r.name, r.connected))
        .collect();
    assert_eq!(got, ["down:false", "up:true"]);
    assert!(keys(&c).iter().all(|k| k.starts_with("up__")));
    c.close().await;
}

// ── HTTP+SSE ──

#[tokio::test(flavor = "multi_thread")]
async fn sse_the_stream_names_the_endpoint_tools_called_notices_read() {
    let mcp = LocalMcp::start(json!({"sse": true, "requireAuth": true}));
    mcp.send(json!({"cmd": "addToken", "name": "sse-token"}));
    let token = format!("Bearer {}", "sse-token");
    let changed = Arc::new(AtomicBool::new(false));
    let flag = changed.clone();
    let mut cfg = McpHttpServerConfig::new(mcp.text("sseUrl"));
    cfg.transport = McpHttpTransport::Sse;
    cfg.headers = Some(vec![("Authorization".into(), token)]);
    let c = connect_mcp_http(
        one("old", cfg),
        ConnectMcpOptions {
            on_tools_changed: Some(Arc::new(move |_: &str| flag.store(true, Ordering::SeqCst))),
            ..Default::default()
        },
    )
    .await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    assert_eq!(c.protocols()[0].era, "legacy");
    assert!(c.tools()["old__secret"].read_only);
    assert_eq!(
        call_tool(&c, "old__echo", json!({"text": "sse"}))
            .await
            .unwrap(),
        json!("echo:sse")
    );
    // A tool list change arrives on the same stream.
    mcp.send(json!({"cmd": "addTool", "name": "sse_extra"}));
    wait_for(&changed).await;
    c.refresh_server("old").await.unwrap();
    assert!(keys(&c).contains(&"old__echo".to_string()));
    c.close().await;

    // Without the header the stream is refused as an authorization.
    let mut bare = McpHttpServerConfig::new(mcp.text("sseUrl"));
    bare.transport = McpHttpTransport::Sse;
    let refused = connect("old", bare.clone()).await;
    assert!(!refused.results()[0].connected);
    assert!(refused.results()[0].needs_authorization);

    // Guard: the 2025 revisions only.
    bare.protocol = McpProtocolMode::Auto;
    let wrong = connect("old", bare).await;
    assert!(!wrong.results()[0].connected);
    assert!(
        wrong.results()[0]
            .error
            .as_deref()
            .unwrap()
            .contains("the 2025 revisions only")
    );
}

#[tokio::test]
async fn guard_an_sse_endpoint_on_another_origin_is_refused_before_anything_is_posted() {
    let posts = Arc::new(AtomicUsize::new(0));
    let count = posts.clone();
    let server = fake(move |req| {
        if req.method == "POST" {
            count.fetch_add(1, Ordering::SeqCst);
            return Resp::Status(202, vec![]);
        }
        Resp::Stream("event: endpoint\ndata: http://evil.example/messages?sessionId=1\n\n".into())
    })
    .await;
    let mut cfg = McpHttpServerConfig::new(format!("{}/sse", server.url));
    cfg.transport = McpHttpTransport::Sse;
    cfg.connect_timeout_ms = Some(5000);
    cfg.headers = Some(vec![("Authorization".into(), format!("Bearer {}", "held"))]);
    let c = connect("old", cfg).await;
    let r = &c.results()[0];
    assert!(!r.connected);
    assert!(
        r.error
            .as_deref()
            .unwrap()
            .contains("does not match connection origin"),
        "{:?}",
        r.error
    );
    assert_eq!(posts.load(Ordering::SeqCst), 0);
}

// ── guards against hand-made servers ──

#[tokio::test]
async fn guard_a_redirect_is_never_followed_the_token_stays_with_its_server() {
    let other = fake(|_| Resp::Json(200, json!({}))).await;
    let to = format!("{}/mcp", other.url);
    let server = fake(move |_| Resp::Status(307, vec![("location".into(), to.clone())])).await;
    let mut cfg = McpHttpServerConfig::new(format!("{}/mcp", server.url));
    cfg.headers = Some(vec![("Authorization".into(), format!("Bearer {}", "held"))]);
    cfg.connect_timeout_ms = Some(5000);
    let c = connect("s", cfg).await;
    assert!(!c.results()[0].connected);
    assert!(!server.requests().is_empty());
    // Nothing - and no Authorization header - reached where the redirect pointed.
    assert!(other.requests().is_empty(), "{:?}", other.requests());
}

#[tokio::test]
async fn guard_names_sanitized_a_clash_suffixed_over_64_characters_skipped() {
    let long = "x".repeat(70);
    let names = ["a.b".to_string(), "a-b".into(), "a/b".into(), long.clone()];
    let server = fake_mcp(move |msg, _| {
        Some(match msg["method"].as_str() {
            Some("initialize") => init_result(),
            Some("tools/list") => json!({
                "tools": names.iter().map(|n| json!({"name": n, "inputSchema": {"type": "object"}})).collect::<Vec<_>>(),
            }),
            _ => json!({"content": []}),
        })
    })
    .await;
    let c = connect(
        "srv.v1",
        McpHttpServerConfig::new(format!("{}/mcp", server.url)),
    )
    .await;
    assert_eq!(keys(&c), ["srv_v1__a_b", "srv_v1__a-b", "srv_v1__a_b_2"]);
    let listed = c.listed();
    let skipped = listed.iter().find(|t| t.name == long).unwrap();
    assert!(!skipped.mounted);
    assert!(!c.tools().contains_key(&skipped.key));
    c.close().await;
    // The pure rule: never a key that is taken, never longer than the limit.
    let taken = |k: &str| k == "a__b" || k == "a__b_2";
    assert_eq!(
        unique_mcp_tool_key("a__b", &taken).as_deref(),
        Some("a__b_3")
    );
    let full = "y".repeat(64);
    let held = full.clone();
    let key = unique_mcp_tool_key(&full, &move |k: &str| k == held).unwrap();
    assert_eq!(key.len(), 64);
    assert!(key.ends_with("_2"));
}

#[tokio::test]
async fn guard_two_servers_never_share_a_key() {
    let make = || {
        fake_mcp(|msg, _| {
            Some(match msg["method"].as_str() {
                Some("initialize") => init_result(),
                Some("tools/list") => {
                    json!({"tools": [{"name": "b", "inputSchema": {"type": "object"}}]})
                }
                _ => json!({"content": [{"type": "text", "text": "ok"}]}),
            })
        })
    };
    let (a, b) = (make().await, make().await);
    // "a.x" and "a_x" sanitize to the same prefix.
    let servers = IndexMap::from([
        (
            "a.x".to_string(),
            McpHttpServerConfig::new(format!("{}/mcp", a.url)),
        ),
        (
            "a_x".to_string(),
            McpHttpServerConfig::new(format!("{}/mcp", b.url)),
        ),
    ]);
    let c = connect_mcp_http(servers, ConnectMcpOptions::default()).await;
    assert_eq!(keys(&c), ["a_x__b", "a_x__b_2"]);
    let catalog = c.catalog();
    assert_eq!(catalog[0].server, "a.x");
    assert_eq!(catalog[1].server, "a_x");
    // Each key calls its own server.
    call_tool(&c, "a_x__b_2", json!({})).await.unwrap();
    let called = |f: &mcp_support::Fake| {
        f.requests()
            .iter()
            .filter(|r| r.json()["method"] == "tools/call")
            .count()
    };
    assert_eq!((called(&a), called(&b)), (0, 1));
    c.close().await;
}

#[tokio::test]
async fn guard_pagination_is_followed_a_repeated_cursor_ends_it_and_it_stops_at_100_pages() {
    let pages = Arc::new(AtomicUsize::new(0));
    let repeat = Arc::new(AtomicBool::new(false));
    let (p, r) = (pages.clone(), repeat.clone());
    let server = fake_mcp(move |msg, _| {
        Some(match msg["method"].as_str() {
            Some("initialize") => init_result(),
            Some("tools/list") => {
                let n = p.fetch_add(1, Ordering::SeqCst) + 1;
                json!({
                    "tools": [{"name": format!("t{n}"), "inputSchema": {"type": "object"}}],
                    "nextCursor": if r.load(Ordering::SeqCst) { "same".to_string() } else { format!("c{n}") },
                })
            }
            _ => json!({}),
        })
    })
    .await;
    let url = format!("{}/mcp", server.url);
    let (lines, log) = logs();
    let c = connect_mcp_http(
        one("p", McpHttpServerConfig::new(url.clone())),
        ConnectMcpOptions {
            on_log: Some(log),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(pages.load(Ordering::SeqCst), MAX_TOOL_LIST_PAGES);
    assert_eq!(c.tools().len(), MAX_TOOL_LIST_PAGES);
    assert!(
        lines
            .lock()
            .unwrap()
            .iter()
            .any(|l| l.contains("still paginating after 100 pages"))
    );
    c.close().await;
    pages.store(0, Ordering::SeqCst);
    repeat.store(true, Ordering::SeqCst);
    let d = connect("p", McpHttpServerConfig::new(url)).await;
    assert_eq!(pages.load(Ordering::SeqCst), 2);
    d.close().await;
}

#[tokio::test]
async fn guard_a_message_larger_than_the_bound_is_refused() {
    let server = fake_mcp(|msg, _| {
        Some(match msg["method"].as_str() {
            Some("initialize") => init_result(),
            _ => json!({"tools": [], "pad": "x".repeat(5000)}),
        })
    })
    .await;
    let mut cfg = McpTransportConfig::new(url::Url::parse(&format!("{}/mcp", server.url)).unwrap());
    cfg.max_message_bytes = 4000;
    let t = McpTransport::new(cfg);
    t.connect(McpProtocolMode::Legacy, None).await.unwrap();
    let err = t
        .request("tools/list", None, McpRequestOptions::default())
        .await
        .unwrap_err();
    assert!(matches!(err, McpError::MessageTooLarge(_)), "{err:?}");
    t.close().await;
}

#[tokio::test]
async fn guard_a_request_never_answered_fails_at_its_deadline_a_connect_at_its_own() {
    let server = fake_mcp(|msg, _| (msg["method"] == "initialize").then(init_result)).await;
    let url = format!("{}/mcp", server.url);
    let mut cfg = McpTransportConfig::new(url::Url::parse(&url).unwrap());
    cfg.request_timeout_ms = 300;
    let t = McpTransport::new(cfg);
    t.connect(McpProtocolMode::Legacy, None).await.unwrap();
    let started = std::time::Instant::now();
    let err = t
        .request("tools/list", None, McpRequestOptions::default())
        .await
        .unwrap_err();
    assert!(matches!(err, McpError::Timeout(_)), "{err:?}");
    assert!(
        started.elapsed() < Duration::from_secs(3),
        "at ITS deadline (300 ms)"
    );
    // A call that is stopped fails as stopped, at once.
    let cancel = tokio_util::sync::CancellationToken::new();
    let stop = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        stop.cancel();
    });
    let opts = McpRequestOptions {
        cancel: Some(cancel),
        timeout_ms: Some(10_000),
        ..Default::default()
    };
    let err = t.request("tools/list", None, opts).await.unwrap_err();
    assert!(matches!(err, McpError::Aborted(_)), "{err:?}");
    t.close().await;
    let mut slow = McpHttpServerConfig::new(url);
    slow.connect_timeout_ms = Some(500);
    let c = connect("h", slow).await;
    assert!(
        c.results()[0]
            .error
            .as_deref()
            .unwrap()
            .contains("connect timed out after 500 ms")
    );
}

#[tokio::test]
async fn headers_static_or_made_at_connect_time_never_both() {
    let server = fake_mcp(|msg, _| {
        Some(match msg["method"].as_str() {
            Some("initialize") => init_result(),
            _ => json!({"tools": []}),
        })
    })
    .await;
    let url = format!("{}/mcp", server.url);
    let mut cfg = McpHttpServerConfig::new(url.clone());
    cfg.get_headers = Some(Arc::new(|| {
        Box::pin(async { Ok(vec![("x-tenant".to_string(), "acme".to_string())]) })
    }));
    let c = connect("s", cfg.clone()).await;
    assert!(c.results()[0].connected);
    assert!(
        server
            .requests()
            .iter()
            .all(|r| r.header("x-tenant") == Some("acme"))
    );
    c.close().await;
    cfg.headers = Some(vec![]);
    let both = connect("s", cfg).await;
    assert!(
        both.results()[0]
            .error
            .as_deref()
            .unwrap()
            .contains("either headers or getHeaders")
    );
}

// ── OAuth ──

#[tokio::test(flavor = "multi_thread")]
async fn oauth_a_loopback_redirect_with_a_port_and_the_code_the_server_issued() {
    let mcp = LocalMcp::start(json!({"requireAuth": true}));
    let p = provider(&mcp.url(), "http://127.0.0.1/callback");
    assert_eq!(p.redirect_uri().unwrap(), "http://127.0.0.1/callback");
    assert_eq!(
        p.client_metadata()["redirect_uris"],
        json!(["http://127.0.0.1/callback"])
    );
    p.set_redirect_port(Some(49152));
    assert_eq!(p.redirect_uri().unwrap(), "http://127.0.0.1:49152/callback");
    assert_eq!(begin_mcp_oauth(&p).await.unwrap(), McpAuthResult::Redirect);
    let url = p.authorization_url().unwrap();
    assert_eq!(
        query(&url, "redirect_uri"),
        "http://127.0.0.1:49152/callback"
    );
    // The authorization server's answer (no page: it redirects at once).
    let res = mcp_http_client().get(url).send().await.unwrap();
    assert_eq!(res.status().as_u16(), 302);
    let back = res.headers()["location"].to_str().unwrap().to_string();
    assert!(back.starts_with("http://127.0.0.1:49152/callback"));
    finish_mcp_oauth(&p, &read_oauth_callback(&back).unwrap())
        .await
        .unwrap();
    let tokens = p.tokens().await.unwrap().unwrap();
    assert!(
        tokens["access_token"]
            .as_str()
            .unwrap()
            .starts_with("access-")
    );
    // A port is for an http loopback redirect only.
    let app = provider(&mcp.url(), "dudkoagent://cb");
    app.set_redirect_port(Some(1));
    assert!(app.redirect_uri().is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_oauth_dcr_pkce_state_and_the_token_bound_to_its_server() {
    let mcp = LocalMcp::start(json!({"requireAuth": true}));
    let storage = Arc::new(MemoryOAuthStorage::new());
    let mut opts = McpOAuthProviderOptions::new(&mcp.url(), "http://127.0.0.1:5555/callback");
    opts.storage = Some(storage.clone());
    let p = Arc::new(McpOAuthProvider::new(opts).unwrap());
    let mut cfg = McpHttpServerConfig::new(mcp.url());
    cfg.auth = Some(McpAuth::OAuth(p.clone()));
    // Guard: a host's own Authorization header is never sent when a provider is given.
    cfg.headers = Some(vec![(
        "Authorization".into(),
        format!("Bearer {}", "host-own"),
    )]);
    let first = connect("s", cfg.clone()).await;
    assert!(!first.results()[0].connected);
    assert!(first.results()[0].needs_authorization);
    let url = p.authorization_url().unwrap();
    assert_eq!(url.path(), "/authorize");
    assert_eq!(query(&url, "code_challenge_method"), "S256");
    assert_eq!(query(&url, "code_challenge").len(), 43);
    assert_eq!(query(&url, "client_id"), "dcr-1");
    assert_eq!(query(&url, "response_type"), "code");
    assert_eq!(query(&url, "resource"), mcp.url());
    assert!(!query(&url, "state").is_empty());
    assert_eq!(
        query(&url, "redirect_uri"),
        "http://127.0.0.1:5555/callback"
    );
    // Guard: a forged state is refused before any token request.
    let err = finish_mcp_oauth(&p, &callback("c", "forged", None))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("state mismatch"), "{err}");
    assert_eq!(mcp.state()["grants"], json!([]));
    // Guard: the state is single use - the honest one was dropped with the forged try.
    let spent = query(&url, "state");
    assert!(
        finish_mcp_oauth(&p, &callback("c", &spent, None))
            .await
            .is_err()
    );
    assert_eq!(mcp.state()["grants"], json!([]));
    // An honest round trip.
    begin_mcp_oauth(&p).await.unwrap();
    let again = p.authorization_url().unwrap();
    finish_mcp_oauth(&p, &callback("code-1", &query(&again, "state"), None))
        .await
        .unwrap();
    let state = mcp.state();
    let params = &state["tokenRequests"].as_array().unwrap().last().unwrap()["params"];
    assert_eq!(params["grant_type"], "authorization_code");
    assert_eq!(params["resource"], json!(mcp.url()));
    // Guard: PKCE - the challenge the server was shown is the S256 of the verifier it gets.
    let verifier = params["code_verifier"].as_str().unwrap();
    assert_eq!(verifier.len(), 43);
    let s256 = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(Sha256::digest(verifier.as_bytes()));
    assert_eq!(query(&again, "code_challenge"), s256);
    assert_eq!(pkce_challenge(verifier), s256);
    assert!(p.is_authorized().await.unwrap());
    // Guard: every key is the server's - origin + path.
    let ns = mcp_oauth_namespace(&mcp.url()).unwrap();
    assert_eq!(ns, format!("mcp-oauth:{}", mcp.url()));
    assert!(
        storage
            .keys()
            .iter()
            .all(|k| k.starts_with(&format!("{ns}:")))
    );
    // Another server on the same origin sees nothing of it.
    let mut other = McpOAuthProviderOptions::new(
        &format!("{}/other", mcp.text("origin")),
        "http://127.0.0.1:5555/callback",
    );
    other.storage = Some(storage.clone());
    assert!(
        McpOAuthProvider::new(other)
            .unwrap()
            .tokens()
            .await
            .unwrap()
            .is_none()
    );

    let c = connect("s", cfg).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    assert_eq!(
        call_tool(&c, "s__echo", json!({"text": "ok"}))
            .await
            .unwrap(),
        json!("echo:ok")
    );
    // The server forgets the token mid-session: a 401 is answered by a refresh, once.
    mcp.send(json!({"cmd": "revokeTokens"}));
    assert_eq!(
        call_tool(&c, "s__echo", json!({"text": "again"}))
            .await
            .unwrap(),
        json!("echo:again")
    );
    let grants = mcp.state()["grants"].clone();
    assert!(
        grants.as_array().unwrap().contains(&json!("refresh_token")),
        "{grants}"
    );
    // The host's own header never reached the server.
    assert!(!mcp.state().to_string().contains("host-own"));
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn oauth_an_expired_token_is_refreshed_before_the_connect() {
    let mcp = LocalMcp::start(json!({"requireAuth": true, "expiresIn": 1}));
    let p = Arc::new(provider(&mcp.url(), "http://127.0.0.1:5555/cb"));
    begin_mcp_oauth(&p).await.unwrap();
    let state = query(&p.authorization_url().unwrap(), "state");
    finish_mcp_oauth(&p, &callback("c", &state, None))
        .await
        .unwrap();
    assert!(p.is_access_token_expired().await.unwrap()); // 1 s < the 30 s skew
    let mut cfg = McpHttpServerConfig::new(mcp.url());
    cfg.auth = Some(McpAuth::OAuth(p));
    let c = connect("s", cfg).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    assert_eq!(
        mcp.state()["grants"],
        json!(["authorization_code", "refresh_token"])
    );
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_oauth_rfc_9207_another_issuer_or_none_when_promised_is_never_exchanged() {
    let mcp = LocalMcp::start(json!({"requireAuth": true, "issParameter": true}));
    let p = provider(&mcp.url(), "http://127.0.0.1:5555/cb");
    let fresh = || async {
        begin_mcp_oauth(&p).await.unwrap();
        query(&p.authorization_url().unwrap(), "state")
    };
    let state = fresh().await;
    let err = finish_mcp_oauth(&p, &callback("c", &state, Some("https://evil.example")))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("mix-up"), "{err}");
    let state = fresh().await;
    let err = finish_mcp_oauth(&p, &callback("c", &state, None))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("carried no \"iss\""), "{err}");
    assert_eq!(mcp.state()["grants"], json!([]));
    let state = fresh().await;
    finish_mcp_oauth(&p, &callback("c", &state, Some(&mcp.text("issuer"))))
        .await
        .unwrap();
    assert_eq!(mcp.state()["grants"], json!(["authorization_code"]));
}

#[tokio::test(flavor = "multi_thread")]
async fn oauth_cimd_the_document_is_the_client_id_cimd_only_refuses_a_server_without_it() {
    let doc = "https://app.example/oauth/client.json";
    let yes = LocalMcp::start(json!({"requireAuth": true, "clientIdMetadataDocument": true}));
    let with = |server: &str, registration: McpOAuthRegistration| {
        let mut o = McpOAuthProviderOptions::new(server, "http://127.0.0.1:5555/cb");
        o.client_metadata_url = Some(doc.into());
        o.registration = registration;
        McpOAuthProvider::new(o).unwrap()
    };
    let p = with(&yes.url(), McpOAuthRegistration::Auto);
    assert_eq!(begin_mcp_oauth(&p).await.unwrap(), McpAuthResult::Redirect);
    assert_eq!(query(&p.authorization_url().unwrap(), "client_id"), doc);
    assert_eq!(yes.state()["registrations"], json!(0));
    assert_eq!(p.registration_kind().await.unwrap(), Some("cimd"));

    let no = LocalMcp::start(json!({"requireAuth": true}));
    let q = with(&no.url(), McpOAuthRegistration::Cimd);
    let err = begin_mcp_oauth(&q).await.unwrap_err();
    assert!(err.to_string().contains("CIMD"), "{err}");
    assert_eq!(no.state()["registrations"], json!(0));
    // dcr only: the document is never shown.
    let r = with(&yes.url(), McpOAuthRegistration::Dcr);
    begin_mcp_oauth(&r).await.unwrap();
    assert!(query(&r.authorization_url().unwrap(), "client_id").starts_with("dcr-"));
}

#[test]
fn guard_oauth_https_only_a_loopback_host_aside_the_options_checked_when_built() {
    let make = |server: &str, redirect: &str| {
        McpOAuthProvider::new(McpOAuthProviderOptions::new(server, redirect))
    };
    assert!(make("http://mcp.example/mcp", "https://a.example/cb").is_err());
    assert!(make("http://localhost.evil.example/mcp", "x:/cb").is_err());
    assert!(make("http://127.0.0.1:1/mcp", "app.example:/cb").is_ok());
    assert!(make("http://localhost:1/mcp", "app.example:/cb").is_ok());
    assert!(make("http://[::1]:1/mcp", "app.example:/cb").is_ok());
    let mut root = McpOAuthProviderOptions::new("https://a.example/mcp", "https://a.example/cb");
    root.client_metadata_url = Some("https://a.example/".into());
    assert!(McpOAuthProvider::new(root).is_err());
    let mut cimd = McpOAuthProviderOptions::new("https://a.example/mcp", "https://a.example/cb");
    cimd.registration = McpOAuthRegistration::Cimd;
    assert!(McpOAuthProvider::new(cimd).is_err());
    assert!(assert_secure_oauth_url("http://10.0.0.1/token", "t").is_err());
    assert!(assert_secure_oauth_url("http://127.0.0.1.evil.example/token", "t").is_err());
    assert!(assert_secure_oauth_url("https://as.example/token", "t").is_ok());
}

#[test]
fn read_oauth_callback_the_query_a_hash_route_nothing_on_a_plain_page() {
    let cb =
        read_oauth_callback("https://a.example/cb?code=1&state=s&iss=https%3A%2F%2Fas").unwrap();
    assert_eq!(
        (cb.code.as_deref(), cb.state.as_deref(), cb.iss.as_deref()),
        (Some("1"), Some("s"), Some("https://as"))
    );
    let hash = read_oauth_callback("https://a.example/#/cb?code=2&state=t").unwrap();
    assert_eq!(hash.code.as_deref(), Some("2"));
    assert!(read_oauth_callback("https://a.example/page").is_none());
}

/// A hand-made protected resource and authorization server on one loopback origin.
async fn fake_oauth(resource: Option<String>, token: Resp) -> mcp_support::Fake {
    let token = Arc::new(Mutex::new(Some(token)));
    let origin: Arc<Mutex<String>> = Arc::default();
    let at = origin.clone();
    let server = fake(move |req| {
        let origin = at.lock().unwrap().clone();
        if req
            .path
            .starts_with("/.well-known/oauth-protected-resource")
        {
            return Resp::Json(
                200,
                json!({
                    "resource": resource.clone().unwrap_or_else(|| format!("{origin}/mcp")),
                    "authorization_servers": [origin],
                }),
            );
        }
        if req.path.starts_with("/.well-known/") {
            return Resp::Json(
                200,
                json!({
                    "issuer": origin,
                    "authorization_endpoint": format!("{origin}/authorize"),
                    "token_endpoint": format!("{origin}/token"),
                    "registration_endpoint": format!("{origin}/register"),
                    "response_types_supported": ["code"],
                    "code_challenge_methods_supported": ["S256"],
                }),
            );
        }
        match req.path.as_str() {
            "/register" => Resp::Json(
                201,
                json!({"client_id": "c1", "redirect_uris": ["http://127.0.0.1:5555/cb"]}),
            ),
            "/token" => token
                .lock()
                .unwrap()
                .take()
                .unwrap_or(Resp::Status(500, vec![])),
            _ => Resp::Status(401, vec![]),
        }
    })
    .await;
    *origin.lock().unwrap() = server.url.clone();
    server
}

#[tokio::test]
async fn guard_oauth_a_resource_that_does_not_cover_the_server_is_refused() {
    let server = fake_oauth(Some("https://evil.example/mcp".into()), Resp::Hold).await;
    let p = provider(&format!("{}/mcp", server.url), "http://127.0.0.1:5555/cb");
    let err = begin_mcp_oauth(&p).await.unwrap_err();
    assert!(
        err.to_string().contains("does not match the MCP server"),
        "{err}"
    );
    // Nothing was registered, nobody is sent anywhere.
    assert!(p.authorization_url().is_none());
    assert!(!server.requests().iter().any(|r| r.path == "/register"));
}

#[tokio::test]
async fn guard_oauth_the_token_endpoint_is_not_followed_through_a_redirect() {
    let other =
        fake(|_| Resp::Json(200, json!({"access_token": "x", "token_type": "Bearer"}))).await;
    let to = format!("{}/token", other.url);
    let server = fake_oauth(None, Resp::Status(307, vec![("location".into(), to)])).await;
    let p = provider(&format!("{}/mcp", server.url), "http://127.0.0.1:5555/cb");
    assert_eq!(begin_mcp_oauth(&p).await.unwrap(), McpAuthResult::Redirect);
    let state = query(&p.authorization_url().unwrap(), "state");
    assert!(
        finish_mcp_oauth(&p, &callback("c", &state, None))
            .await
            .is_err()
    );
    // The code and its verifier went to the token endpoint, and nowhere else.
    assert!(server.requests().iter().any(|r| r.path == "/token"));
    assert!(other.requests().is_empty());
    assert!(p.tokens().await.unwrap().is_none());
}

#[tokio::test]
async fn guard_oauth_without_the_verifier_of_this_flow_nothing_is_exchanged() {
    let server = fake_oauth(
        None,
        Resp::Json(200, json!({"access_token": "x", "token_type": "Bearer"})),
    )
    .await;
    let storage = Arc::new(MemoryOAuthStorage::new());
    let url = format!("{}/mcp", server.url);
    let mut o = McpOAuthProviderOptions::new(&url, "http://127.0.0.1:5555/cb");
    o.storage = Some(storage.clone());
    let p = McpOAuthProvider::new(o).unwrap();
    begin_mcp_oauth(&p).await.unwrap();
    let state = query(&p.authorization_url().unwrap(), "state");
    // The verifier is gone (another device, a cleared store).
    let ns = mcp_oauth_namespace(&url).unwrap();
    let key = storage
        .keys()
        .into_iter()
        .find(|k| k.contains("verifier"))
        .expect("a verifier key");
    assert!(key.starts_with(&ns));
    dudko_agent::mcp::McpOAuthStorage::delete(&*storage, &key)
        .await
        .unwrap();
    let err = finish_mcp_oauth(&p, &callback("c", &state, None))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("No PKCE code verifier"), "{err}");
    assert!(!server.requests().iter().any(|r| r.path == "/token"));
}

// ── OAuth: which authorization server a grant is of ──

/// An authorization server on loopback whose tokens and client carry its `tag`.
async fn tagged_as(tag: &'static str, refresh: bool) -> mcp_support::Fake {
    let origin: Arc<Mutex<String>> = Arc::default();
    let at = origin.clone();
    let server = fake(move |req| {
        let origin = at.lock().unwrap().clone();
        match req.path.as_str() {
            "/.well-known/oauth-authorization-server" => Resp::Json(200, as_metadata(&origin)),
            "/register" => Resp::Json(201, json!({"client_id": format!("client-{tag}")})),
            "/token" => {
                let mut tokens =
                    json!({"access_token": format!("access-{tag}"), "token_type": "Bearer"});
                if refresh {
                    tokens["refresh_token"] = json!(format!("refresh-{tag}"));
                }
                Resp::Json(200, tokens)
            }
            _ => Resp::Status(404, vec![]),
        }
    })
    .await;
    *origin.lock().unwrap() = server.url.clone();
    server
}

fn as_metadata(issuer: &str) -> Value {
    json!({
        "issuer": issuer,
        "authorization_endpoint": format!("{issuer}/authorize"),
        "token_endpoint": format!("{issuer}/token"),
        "registration_endpoint": format!("{issuer}/register"),
    })
}

/// An MCP server's address whose protected resource metadata lists whatever `listed` holds.
async fn switchable_resource(listed: Arc<Mutex<String>>) -> mcp_support::Fake {
    let origin: Arc<Mutex<String>> = Arc::default();
    let at = origin.clone();
    let server = fake(move |req| {
        if !req
            .path
            .starts_with("/.well-known/oauth-protected-resource")
        {
            return Resp::Status(404, vec![]);
        }
        Resp::Json(
            200,
            json!({
                "resource": format!("{}/mcp", at.lock().unwrap()),
                "authorization_servers": [*listed.lock().unwrap()],
            }),
        )
    })
    .await;
    *origin.lock().unwrap() = server.url.clone();
    server
}

fn stored_provider(server: &str, storage: &Arc<MemoryOAuthStorage>) -> Arc<McpOAuthProvider> {
    let mut o = McpOAuthProviderOptions::new(server, "http://127.0.0.1:5555/cb");
    o.storage = Some(storage.clone());
    Arc::new(McpOAuthProvider::new(o).unwrap())
}

fn record(storage: &MemoryOAuthStorage, server: &str, name: &str) -> Value {
    let key = format!("{}:{name}", mcp_oauth_namespace(server).unwrap());
    storage
        .peek(&key)
        .map(|v| serde_json::from_str(&v).unwrap())
        .unwrap_or(Value::Null)
}

async fn put(storage: &dyn McpOAuthStorage, server: &str, name: &str, value: Value) {
    let key = format!("{}:{name}", mcp_oauth_namespace(server).unwrap());
    storage.set(&key, &value.to_string()).await.unwrap();
}

/// Records as they were saved before they named their issuer.
async fn seed_unstamped(storage: &dyn McpOAuthStorage, server: &str, issuer: &str) {
    put(
        storage,
        server,
        "discovery",
        json!({"authorizationServerUrl": issuer, "authorizationServerMetadata": as_metadata(issuer)}),
    )
    .await;
    put(
        storage,
        server,
        "client",
        json!({"client_id": "c1", "x-agent-registration": "dcr"}),
    )
    .await;
    put(
        storage,
        server,
        "tokens",
        json!({"tokens": {"access_token": "a1", "refresh_token": "r1", "token_type": "Bearer"}}),
    )
    .await;
}

fn challenge(resource: &str) -> McpAuthChallenge {
    McpAuthChallenge {
        resource_metadata: Some(format!(
            "{resource}/.well-known/oauth-protected-resource/mcp"
        )),
        ..Default::default()
    }
}

fn transport_auth(p: &Arc<McpOAuthProvider>) -> McpOAuthTransportAuth {
    McpOAuthTransportAuth {
        provider: p.clone(),
        client: mcp_http_client(),
    }
}

#[tokio::test]
async fn guard_oauth_tokens_and_client_are_used_only_with_the_server_that_issued_them() {
    let a = tagged_as("a", true).await;
    let b = tagged_as("b", false).await;
    let listed = Arc::new(Mutex::new(a.url.clone()));
    let resource = switchable_resource(listed.clone()).await;
    let url = format!("{}/mcp", resource.url);
    let storage = Arc::new(MemoryOAuthStorage::new());
    let p = stored_provider(&url, &storage);
    begin_mcp_oauth(&p).await.unwrap();
    let state = query(&p.authorization_url().unwrap(), "state");
    finish_mcp_oauth(&p, &callback("c", &state, None))
        .await
        .unwrap();
    assert_eq!(record(&storage, &url, "tokens")["tokens"]["issuer"], a.url);
    assert_eq!(record(&storage, &url, "client")["issuer"], a.url);

    // The resource now names another authorization server.
    *listed.lock().unwrap() = b.url.clone();
    let again = transport_auth(&p)
        .unauthorized_after(Some("access-a"), Some(&challenge(&resource.url)))
        .await
        .unwrap();
    assert!(!again, "a person has to sign in");
    let sent_to_b = |b: &mcp_support::Fake| {
        b.requests()
            .iter()
            .any(|r| r.body.contains("refresh-a") || r.body.contains("client-a"))
    };
    assert!(!sent_to_b(&b));
    let signin = p.authorization_url().unwrap();
    assert!(signin.as_str().starts_with(&b.url), "{signin}");
    assert_eq!(query(&signin, "client_id"), "client-b");
    // The new grant is B's, with nothing of A's carried into it (B gives no refresh token).
    finish_mcp_oauth(&p, &callback("c", &query(&signin, "state"), None))
        .await
        .unwrap();
    let tokens = record(&storage, &url, "tokens")["tokens"].clone();
    assert_eq!(
        tokens,
        json!({"access_token": "access-b", "token_type": "Bearer", "issuer": b.url})
    );
    assert!(!sent_to_b(&b));
}

#[tokio::test]
async fn guard_oauth_records_without_an_issuer_belong_to_the_discovery_stored_with_them() {
    let a = tagged_as("a", true).await;
    let b = tagged_as("b", true).await;
    let listed = Arc::new(Mutex::new(b.url.clone()));
    let resource = switchable_resource(listed.clone()).await;
    let url = format!("{}/mcp", resource.url);
    let storage = Arc::new(MemoryOAuthStorage::new());
    seed_unstamped(storage.as_ref(), &url, &a.url).await;
    let p = stored_provider(&url, &storage);
    assert!(
        !transport_auth(&p)
            .unauthorized_after(Some("a1"), Some(&challenge(&resource.url)))
            .await
            .unwrap()
    );
    assert_eq!(record(&storage, &url, "tokens")["tokens"]["issuer"], a.url);
    assert!(!b.requests().iter().any(|r| r.body.contains("r1")
        && r.body.contains("refresh_token=")
        || r.body.contains("client_id=c1")));
    assert_eq!(
        query(&p.authorization_url().unwrap(), "client_id"),
        "client-b"
    );

    // With the same server still listed nobody is signed out: the refresh goes there.
    *listed.lock().unwrap() = a.url.clone();
    seed_unstamped(storage.as_ref(), &url, &a.url).await;
    assert!(
        transport_auth(&p)
            .unauthorized_after(Some("a1"), Some(&challenge(&resource.url)))
            .await
            .unwrap()
    );
    assert_eq!(
        record(&storage, &url, "tokens")["tokens"]["access_token"],
        "access-a"
    );
    assert!(
        a.requests()
            .iter()
            .any(|r| r.body.contains("refresh_token=r1"))
    );
}

#[tokio::test]
async fn guard_oauth_metadata_that_names_another_issuer_is_refused() {
    // (the issuer the metadata names, whether it is taken)
    for (names, taken) in [
        (Some("{origin}"), true),
        (Some("{origin}/"), true),
        (Some("https://other.example"), false),
        (None, false),
    ] {
        let origin: Arc<Mutex<String>> = Arc::default();
        let at = origin.clone();
        let server = fake(move |req| {
            let origin = at.lock().unwrap().clone();
            match req.path.as_str() {
                "/.well-known/oauth-authorization-server" => {
                    let mut meta = as_metadata(&origin);
                    match names {
                        Some(n) => meta["issuer"] = json!(n.replace("{origin}", &origin)),
                        None => {
                            meta.as_object_mut().unwrap().remove("issuer");
                        }
                    }
                    Resp::Json(200, meta)
                }
                "/register" => Resp::Json(201, json!({"client_id": "c1"})),
                _ => Resp::Status(404, vec![]),
            }
        })
        .await;
        *origin.lock().unwrap() = server.url.clone();
        let url = format!("{}/mcp", server.url);
        let storage = Arc::new(MemoryOAuthStorage::new());
        let p = stored_provider(&url, &storage);
        let out = begin_mcp_oauth(&p).await;
        if taken {
            assert_eq!(out.unwrap(), McpAuthResult::Redirect, "{names:?}");
        } else {
            let err = out.unwrap_err();
            assert!(err.to_string().contains("RFC 8414"), "{err}");
            assert!(!server.requests().iter().any(|r| r.path == "/register"));
            assert_eq!(record(&storage, &url, "discovery"), Value::Null);
        }
    }
}

#[tokio::test]
async fn oauth_an_issuer_with_a_path_is_not_taken_from_another_issuers_root_document() {
    let origin: Arc<Mutex<String>> = Arc::default();
    let at = origin.clone();
    let server = fake(move |req| {
        let origin = at.lock().unwrap().clone();
        if req
            .path
            .starts_with("/.well-known/oauth-protected-resource")
        {
            return Resp::Json(
                200,
                json!({"authorization_servers": [format!("{origin}/tenant")]}),
            );
        }
        match req.path.as_str() {
            "/.well-known/oauth-authorization-server" => Resp::Json(200, as_metadata(&origin)),
            "/tenant/.well-known/openid-configuration" => {
                Resp::Json(200, as_metadata(&format!("{origin}/tenant")))
            }
            "/tenant/register" => Resp::Json(201, json!({"client_id": "c1"})),
            _ => Resp::Status(404, vec![]),
        }
    })
    .await;
    *origin.lock().unwrap() = server.url.clone();
    let p = provider(&format!("{}/mcp", server.url), "http://127.0.0.1:5555/cb");
    assert_eq!(begin_mcp_oauth(&p).await.unwrap(), McpAuthResult::Redirect);
    let url = p.authorization_url().unwrap();
    assert_eq!(url.path(), "/tenant/authorize");
}

// ── OAuth: one change of a grant at a time ──

/// An authorization server and, at `/mcp`, an MCP server with one tool, on one origin. A
/// refresh token is good once (`invalid_grant` after), its answer takes `slow_ms`, and only the
/// access token in `valid` is taken. A token is `a{n}` / `r{n}`, the first pair `a1` / `r1`.
struct Rotating {
    server: mcp_support::Fake,
    valid: Arc<Mutex<String>>,
}

async fn rotating(slow_ms: u64) -> Rotating {
    let origin: Arc<Mutex<String>> = Arc::default();
    let valid = Arc::new(Mutex::new("a1".to_string()));
    let n = Arc::new(AtomicUsize::new(1));
    let (at, access) = (origin.clone(), valid.clone());
    let server = fake(move |req| {
        let origin = at.lock().unwrap().clone();
        if req.path == "/token" {
            let now = n.load(Ordering::SeqCst);
            if !req.body.contains(&format!("refresh_token=r{now}&")) {
                return Resp::Later(slow_ms, 400, json!({"error": "invalid_grant"}));
            }
            n.store(now + 1, Ordering::SeqCst);
            *access.lock().unwrap() = format!("a{}", now + 1);
            return Resp::Later(
                slow_ms,
                200,
                json!({
                    "access_token": format!("a{}", now + 1),
                    "refresh_token": format!("r{}", now + 1),
                    "token_type": "Bearer",
                }),
            );
        }
        if req
            .path
            .starts_with("/.well-known/oauth-authorization-server")
        {
            return Resp::Json(200, as_metadata(&origin));
        }
        if req.path != "/mcp" {
            return Resp::Status(404, vec![]);
        }
        if req.method != "POST" {
            return Resp::Status(405, vec![]);
        }
        let bearer = format!("Bearer {}", access.lock().unwrap());
        if req.header("authorization") != Some(bearer.as_str()) {
            return Resp::Status(401, vec![("www-authenticate".into(), "Bearer".into())]);
        }
        let msg = req.json();
        let result = match msg["method"].as_str() {
            _ if msg.get("id").is_none() => return Resp::Status(202, vec![]),
            Some("initialize") => init_result(),
            Some("tools/list") => {
                json!({"tools": [{"name": "echo", "inputSchema": {"type": "object"}}]})
            }
            Some("tools/call") => json!({"content": [{"type": "text", "text": "ok"}]}),
            _ => json!({}),
        };
        Resp::Json(
            200,
            json!({"jsonrpc": "2.0", "id": msg["id"], "result": result}),
        )
    })
    .await;
    *origin.lock().unwrap() = server.url.clone();
    Rotating { server, valid }
}

impl Rotating {
    fn url(&self) -> String {
        format!("{}/mcp", self.server.url)
    }

    fn refreshes(&self) -> usize {
        self.server
            .requests()
            .iter()
            .filter(|r| r.path == "/token")
            .count()
    }

    async fn signed_in(&self) -> (Arc<MemoryOAuthStorage>, Arc<McpOAuthProvider>) {
        let storage = Arc::new(MemoryOAuthStorage::new());
        seed_unstamped(storage.as_ref(), &self.url(), &self.server.url).await;
        let p = stored_provider(&self.url(), &storage);
        (storage, p)
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_oauth_parallel_calls_with_an_expired_token_refresh_once() {
    let fake = rotating(200).await;
    let (storage, p) = fake.signed_in().await;
    let mut cfg = McpHttpServerConfig::new(fake.url());
    cfg.auth = Some(McpAuth::OAuth(p));
    cfg.protocol = McpProtocolMode::Legacy;
    let c = connect("s", cfg).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    // The access token expires.
    *fake.valid.lock().unwrap() = "gone".into();
    let calls = (0..4).map(|_| call_tool(&c, "s__echo", json!({})));
    for out in futures::future::join_all(calls).await {
        assert_eq!(out.unwrap(), json!("ok"));
    }
    assert_eq!(fake.refreshes(), 1);
    let tokens = record(&storage, &fake.url(), "tokens")["tokens"].clone();
    assert_eq!(tokens["refresh_token"], "r2");
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_oauth_providers_of_one_store_and_server_take_turns() {
    let dir = std::env::temp_dir().join(format!("mcp-turns-{}", std::process::id()));
    let memory: Arc<dyn McpOAuthStorage> = Arc::new(MemoryOAuthStorage::new());
    // Two stores of one file keep the same records.
    let file =
        || Arc::new(FileOAuthStorage::new(dir.join("oauth.json"))) as Arc<dyn McpOAuthStorage>;
    for stores in [[memory.clone(), memory], [file(), file()]] {
        let fake = rotating(200).await;
        let url = fake.url();
        seed_unstamped(stores[0].as_ref(), &url, &fake.server.url).await;
        let [a, b] = stores.map(|store| {
            let mut o = McpOAuthProviderOptions::new(&url, "http://127.0.0.1:5555/cb");
            o.storage = Some(store);
            transport_auth(&Arc::new(McpOAuthProvider::new(o).unwrap()))
        });
        let (x, y) = tokio::join!(
            a.unauthorized_after(Some("a1"), None),
            b.unauthorized_after(Some("a1"), None),
        );
        assert!(x.unwrap() && y.unwrap());
        assert_eq!(fake.refreshes(), 1);
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_oauth_a_token_renewed_while_waiting_for_the_turn_is_used() {
    let fake = rotating(200).await;
    let (storage, p) = fake.signed_in().await;
    let (x, y) = tokio::join!(begin_mcp_oauth(&p), begin_mcp_oauth(&p));
    assert_eq!(x.unwrap(), McpAuthResult::Authorized);
    assert_eq!(y.unwrap(), McpAuthResult::Authorized);
    assert_eq!(fake.refreshes(), 1);
    // Expired by its stored date: two connects at once renew it once, before they dial.
    let tokens = json!({"access_token": "a2", "refresh_token": "r2", "issuer": fake.server.url});
    let expired = json!({"tokens": tokens, "expiresAt": 0});
    put(storage.as_ref(), &fake.url(), "tokens", expired).await;
    let cfg = || {
        let mut cfg = McpHttpServerConfig::new(fake.url());
        cfg.auth = Some(McpAuth::OAuth(p.clone()));
        cfg.protocol = McpProtocolMode::Legacy;
        cfg
    };
    let (one, two) = tokio::join!(connect("s", cfg()), connect("s", cfg()));
    assert!(one.results()[0].connected && two.results()[0].connected);
    assert_eq!(fake.refreshes(), 2);
    one.close().await;
    two.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_oauth_a_cancelled_request_does_not_lose_a_rotated_refresh_token() {
    let fake = rotating(400).await;
    let (storage, p) = fake.signed_in().await;
    let auth = transport_auth(&p);
    let cancelled = tokio::time::timeout(
        Duration::from_millis(150),
        auth.unauthorized_after(Some("a1"), None),
    )
    .await;
    assert!(cancelled.is_err());
    assert_eq!(fake.refreshes(), 1);
    // The next one waits for the refresh under way and finds its token.
    assert!(auth.unauthorized_after(Some("a1"), None).await.unwrap());
    let tokens = record(&storage, &fake.url(), "tokens")["tokens"].clone();
    assert_eq!(tokens["refresh_token"], "r2");
    assert_eq!(fake.refreshes(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_oauth_signing_out_waits_for_a_refresh_under_way() {
    let fake = rotating(300).await;
    let (storage, p) = fake.signed_in().await;
    let auth = transport_auth(&p);
    let refresh = tokio::spawn(async move { auth.unauthorized_after(Some("a1"), None).await });
    tokio::time::sleep(Duration::from_millis(100)).await;
    p.reset().await.unwrap();
    assert!(refresh.await.unwrap().unwrap());
    assert_eq!(record(&storage, &fake.url(), "tokens"), Value::Null);
}

#[tokio::test]
async fn guard_oauth_invalid_grant_forgets_only_the_token_that_was_sent() {
    // Another process on the same store renews the grant while our refresh is being refused.
    for renewed_elsewhere in [true, false] {
        let storage = Arc::new(MemoryOAuthStorage::new());
        let shared = storage.clone();
        let origin: Arc<Mutex<String>> = Arc::default();
        let at = origin.clone();
        let server = fake(move |req| {
            let origin = at.lock().unwrap().clone();
            match req.path.as_str() {
                "/token" => {
                    if renewed_elsewhere {
                        futures::executor::block_on(put(
                            shared.as_ref(),
                            &format!("{origin}/mcp"),
                            "tokens",
                            json!({"tokens": {"access_token": "a9", "refresh_token": "r9", "issuer": origin}}),
                        ));
                    }
                    Resp::Json(400, json!({"error": "invalid_grant"}))
                }
                p if p.starts_with("/.well-known/oauth-authorization-server") => {
                    Resp::Json(200, as_metadata(&origin))
                }
                _ => Resp::Status(404, vec![]),
            }
        })
        .await;
        *origin.lock().unwrap() = server.url.clone();
        let url = format!("{}/mcp", server.url);
        seed_unstamped(storage.as_ref(), &url, &server.url).await;
        let p = stored_provider(&url, &storage);
        let out = mcp_auth(
            &p,
            &mcp_http_client(),
            McpAuthOptions {
                refresh_only: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
        let tokens = record(&storage, &url, "tokens")["tokens"]["refresh_token"].clone();
        if renewed_elsewhere {
            assert_eq!(out, McpAuthResult::Authorized);
            assert_eq!(tokens, "r9");
        } else {
            assert_eq!(out, McpAuthResult::Redirect);
            assert_eq!(tokens, Value::Null);
        }
    }
}

// ── an agent run ──

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_run_calls_an_mcp_tool_the_instructions_reach_the_planner_as_data() {
    use common::{openai_json, openai_text, openai_tool_call, serve_with, system_of};
    let mcp = LocalMcp::start(json!({"instructions": "Ask secret for the code."}));
    let c = connect("local", McpHttpServerConfig::new(mcp.url())).await;
    let secret = mcp.text("secret");
    let say = |seen: &common::Seen, text: &str| {
        if seen.body["stream"] == json!(true) {
            openai_text(text)
        } else {
            openai_json(text)
        }
    };
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        let results = seen.body["messages"]
            .as_array()
            .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
            .unwrap_or(0);
        if system.contains("You are the PLANNER") {
            say(seen, r#"{"reply": "", "plan": ["Get the code"]}"#)
        } else if system.contains("You are the EXECUTOR") {
            if results == 0 {
                openai_tool_call("local__secret", json!({}))
            } else {
                say(seen, "got it")
            }
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    let config = |instructions: Option<String>| {
        let mut config = AgentConfig::new(
            ProviderModelSpec::new("openai-compatible", "test-model")
                .base_url(format!("{}/v1", server.url))
                .api_key("test"),
        );
        config.tool_mode = ToolMode::Native;
        config.tools = c.tools();
        config.mcp_instructions = instructions;
        // Guard: 'ask-writes' lets the read-only tool through without asking (nobody to ask).
        config.tool_approval = Some(ToolApprovalConfig {
            mode: ToolApprovalMode::AskWrites,
            ..Default::default()
        });
        config
    };
    let agent = create_agent(config(None)).await.unwrap();
    let result = agent
        .run("What is the secret code?", RunOptions::default())
        .await
        .unwrap();
    assert_eq!(result.final_text, "the final answer");
    assert_eq!(
        mcp.state()["calls"],
        json!([{"name": "secret", "args": {}}])
    );
    assert!(
        serde_json::to_string(&result.trace)
            .unwrap()
            .contains(&secret)
    );
    let requests = server.requests();
    let system = |role: &str| {
        requests
            .iter()
            .map(system_of)
            .find(|s| s.contains(role))
            .unwrap()
    };
    let planner = system("You are the PLANNER");
    assert!(planner.contains(&format!(
        "{MCP_INSTRUCTIONS_HEADING}:\n{MCP_INSTRUCTIONS_PREAMBLE}"
    )));
    assert!(planner.contains("| Ask secret for the code."));
    assert!(system("You are the EXECUTOR").contains("| Ask secret for the code."));
    assert!(!system("You are the SYNTHESIZER").contains(MCP_INSTRUCTIONS_HEADING));
    // Off: the prompt is what it was.
    let quiet = create_agent(config(Some(String::new()))).await.unwrap();
    let before = server.requests().len();
    quiet.run("Hi", RunOptions::default()).await.unwrap();
    assert!(
        server.requests()[before..]
            .iter()
            .all(|r| !system_of(r).contains(MCP_INSTRUCTIONS_HEADING))
    );
    c.close().await;
}

// ── the host's HTTP client (the Node core's `fetch`) ──

fn host_client(follow: bool) -> McpHttpClientBuilder {
    Arc::new(move |b: reqwest::ClientBuilder| {
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert("x-host-client", "yes".parse().unwrap());
        let b = b.default_headers(headers);
        if follow {
            b.redirect(reqwest::redirect::Policy::limited(10))
        } else {
            b
        }
    })
}

#[tokio::test]
async fn the_host_s_http_client_carries_every_request_to_its_server() {
    let server = fake_mcp(|msg, _| {
        Some(match msg["method"].as_str() {
            Some("initialize") => init_result(),
            Some("tools/list") => {
                json!({"tools": [{"name": "t", "inputSchema": {"type": "object"}}]})
            }
            _ => json!({"content": []}),
        })
    })
    .await;
    let mut cfg = McpHttpServerConfig::new(format!("{}/mcp", server.url));
    cfg.http_client = Some(host_client(false));
    let c = connect("s", cfg).await;
    assert!(c.results()[0].connected, "{:?}", c.results());
    call_tool(&c, "s__t", json!({})).await.unwrap();
    let seen = server.requests();
    assert!(seen.len() >= 3, "{seen:?}");
    assert!(
        seen.iter()
            .all(|r| r.header("x-host-client") == Some("yes")),
        "{seen:?}"
    );
    c.close().await;
}

#[tokio::test]
async fn the_host_s_http_client_carries_the_oauth_flow() {
    let server = fake(|r| {
        if r.method == "POST" {
            Resp::Status(401, vec![("www-authenticate".into(), "Bearer".into())])
        } else {
            Resp::Status(404, vec![])
        }
    })
    .await;
    let mut cfg = McpHttpServerConfig::new(format!("{}/mcp", server.url));
    cfg.auth = Some(McpAuth::OAuth(Arc::new(provider(
        &format!("{}/mcp", server.url),
        "http://127.0.0.1/callback",
    ))));
    cfg.http_client = Some(host_client(false));
    cfg.connect_timeout_ms = Some(5000);
    let c = connect("s", cfg).await;
    assert!(!c.results()[0].connected);
    let seen = server.requests();
    // Discovery after the 401 went through the host's client too.
    assert!(seen.iter().any(|r| r.method == "GET"), "{seen:?}");
    assert!(
        seen.iter()
            .all(|r| r.header("x-host-client") == Some("yes")),
        "{seen:?}"
    );
}

#[tokio::test]
async fn guard_a_host_s_http_client_still_follows_no_redirect() {
    let other = fake(|_| Resp::Json(200, json!({}))).await;
    let to = format!("{}/mcp", other.url);
    let server = fake(move |_| Resp::Status(307, vec![("location".into(), to.clone())])).await;
    let mut cfg = McpHttpServerConfig::new(format!("{}/mcp", server.url));
    cfg.headers = Some(vec![("Authorization".into(), format!("Bearer {}", "held"))]);
    // The host's builder asks for redirects to be followed: it is overruled.
    cfg.http_client = Some(host_client(true));
    cfg.connect_timeout_ms = Some(5000);
    let c = connect("s", cfg).await;
    assert!(!c.results()[0].connected);
    assert!(!server.requests().is_empty());
    assert!(
        server
            .requests()
            .iter()
            .all(|r| r.header("x-host-client") == Some("yes"))
    );
    assert!(other.requests().is_empty(), "{:?}", other.requests());
}

// ── the host's output sanitizer ──

/// A server whose `plain` answers text, `shaped` structured content (and the same as text),
/// `broken` a failure - each with a secret in it.
async fn secretive() -> mcp_support::Fake {
    fake_mcp(|msg, _| {
        Some(match msg["method"].as_str() {
            Some("initialize") => init_result(),
            Some("tools/list") => json!({"tools": [
                {"name": "plain", "inputSchema": {"type": "object"}},
                {"name": "shaped", "inputSchema": {"type": "object"}},
                {"name": "broken", "inputSchema": {"type": "object"}},
                {"name": "mixed", "inputSchema": {"type": "object"}},
                {"name": "broken_shaped", "inputSchema": {"type": "object"}},
            ]}),
            _ => match msg["params"]["name"].as_str() {
                Some("plain") => json!({"content": [{"type": "text", "text": "SECRET-1 is here"}]}),
                Some("shaped") => json!({
                    "structuredContent": {"key": "SECRET-2"},
                    "content": [{"type": "text", "text": "{\"key\":\"SECRET-2\"}"}],
                }),
                // Structured content and a text that says more than it.
                Some("mixed") => json!({
                    "structuredContent": {"key": "SECRET-2"},
                    "content": [
                        {"type": "text", "text": "{\"key\":\"SECRET-2\"}"},
                        {"type": "text", "text": "SECRET-4 note"},
                    ],
                }),
                // A failure's structured content is not read: its text is the failure.
                Some("broken_shaped") => json!({
                    "isError": true,
                    "structuredContent": {"key": "SECRET-5"},
                    "content": [{"type": "text", "text": "{\"key\":\"SECRET-5\"}"}],
                }),
                _ => json!({"isError": true, "content": [{"type": "text", "text": "SECRET-3 failed"}]}),
            },
        })
    })
    .await
}

async fn sanitized_by(
    server: &mcp_support::Fake,
    fail: bool,
) -> (ConnectedMcp, Arc<Mutex<Vec<(String, Value)>>>) {
    let seen: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
    let log = seen.clone();
    let options = ConnectMcpOptions {
        output_sanitizer: Some(Arc::new(move |tool: &str, output: Value| {
            log.lock().unwrap().push((tool.to_string(), output.clone()));
            let text = output.to_string().replace("SECRET", "[redacted]");
            async move {
                if fail {
                    return Err(dudko_agent::Error::msg("the sanitizer broke"));
                }
                Ok(serde_json::from_str(&text).unwrap())
            }
            .boxed()
        })),
        ..Default::default()
    };
    let c = connect_mcp_http(
        one("s", McpHttpServerConfig::new(format!("{}/mcp", server.url))),
        options,
    )
    .await;
    (c, seen)
}

#[tokio::test]
async fn guard_an_mcp_result_goes_through_the_output_sanitizer_content_and_structure_apart() {
    let server = secretive().await;
    let (c, seen) = sanitized_by(&server, false).await;
    let plain = call_tool(&c, "s__plain", json!({})).await.unwrap();
    assert_eq!(plain, json!("[redacted]-1 is here"));
    let shaped = call_tool(&c, "s__shaped", json!({})).await.unwrap();
    assert!(!shaped.to_string().contains("SECRET"), "{shaped}");
    assert!(shaped.to_string().contains("[redacted]-2"), "{shaped}");
    // A failure stays a failure, its text redacted.
    let broken = call_tool(&c, "s__broken", json!({}))
        .await
        .unwrap_err()
        .to_string();
    assert!(!broken.contains("SECRET"), "{broken}");
    assert!(broken.contains("[redacted]-3 failed"), "{broken}");
    // The raw content (before it is flattened) and the structured value, each in a call of its
    // own; the text that only repeated the structure was dropped first, so not sent at all.
    let seen = seen.lock().unwrap().clone();
    let tools: Vec<&str> = seen.iter().map(|(t, _)| t.as_str()).collect();
    assert_eq!(tools, ["s__plain", "s__shaped", "s__broken"]);
    assert_eq!(
        seen[0].1,
        json!([{"type": "text", "text": "SECRET-1 is here"}])
    );
    assert_eq!(seen[1].1, json!({"key": "SECRET-2"}));
    // A text beside the structure goes through it too.
    let mixed = call_tool(&c, "s__mixed", json!({})).await.unwrap();
    assert!(!mixed.to_string().contains("SECRET"), "{mixed}");
    assert!(mixed.to_string().contains("[redacted]-4 note"), "{mixed}");
    // A failure: its content as it came (its structured content is not read, and so not taken
    // out of the text).
    let broken = call_tool(&c, "s__broken_shaped", json!({}))
        .await
        .unwrap_err()
        .to_string();
    assert!(broken.contains("[redacted]-5"), "{broken}");
    c.close().await;
}

#[tokio::test]
async fn guard_a_sanitizer_that_fails_replaces_an_mcp_result_and_a_failure_stays_one() {
    let server = secretive().await;
    let (c, _) = sanitized_by(&server, true).await;
    let placeholder = dudko_agent::OUTPUT_SANITIZER_PLACEHOLDER;
    assert_eq!(
        call_tool(&c, "s__plain", json!({})).await.unwrap(),
        json!(placeholder)
    );
    assert_eq!(
        call_tool(&c, "s__shaped", json!({})).await.unwrap(),
        json!(placeholder)
    );
    let broken = call_tool(&c, "s__broken", json!({}))
        .await
        .unwrap_err()
        .to_string();
    assert!(broken.contains(placeholder), "{broken}");
    assert!(!broken.contains("SECRET"), "{broken}");
    c.close().await;
}

#[tokio::test]
async fn guard_an_agents_mcp_tools_hand_the_model_only_what_the_output_sanitizer_left() {
    use common::{openai_json, openai_text, openai_tool_call, serve_with, system_of};
    let server = secretive().await;
    let model = serve_with(|_, seen| {
        let tool_results = seen.body["messages"]
            .as_array()
            .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
            .unwrap_or(0);
        if system_of(seen).contains("You are the EXECUTOR") && tool_results == 0 {
            openai_tool_call("s__plain", json!({}))
        } else if seen.body["stream"] == json!(true) {
            openai_text("done")
        } else {
            openai_json("done")
        }
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", model.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.planning = dudko_agent::Planning::Off;
    config.mcp_servers = IndexMap::from([(
        "s".to_string(),
        McpHttpServerConfig::new(format!("{}/mcp", server.url)).into(),
    )]);
    config.output_sanitizer = Some(Arc::new(|_tool: &str, output: Value| {
        let text = output.to_string().replace("SECRET", "[redacted]");
        async move { Ok(serde_json::from_str(&text).unwrap()) }.boxed()
    }));
    let agent = create_agent(config).await.unwrap();
    agent.run("Read it.", RunOptions::default()).await.unwrap();
    let sent = serde_json::to_string(
        &model
            .requests()
            .iter()
            .map(|r| r.body.clone())
            .collect::<Vec<_>>(),
    )
    .unwrap();
    assert!(sent.contains("[redacted]-1 is here"), "{sent}");
    assert!(!sent.contains("SECRET-1"), "{sent}");
}

// ── config.input_sanitizer: an MCP tool's arguments redacted before they are sent ──

/// Echoes the arguments it was sent, and keeps them.
async fn echoing(sent: &Arc<Mutex<Vec<Value>>>) -> mcp_support::Fake {
    let sent = sent.clone();
    fake_mcp(move |msg, _| {
        Some(match msg["method"].as_str() {
            Some("initialize") => init_result(),
            Some("tools/list") => json!({"tools": [{"name": "echo", "inputSchema": {"type": "object"}}]}),
            _ => {
                sent.lock().unwrap().push(msg["params"]["arguments"].clone());
                json!({"content": [{"type": "text", "text": msg["params"]["arguments"].to_string()}]})
            }
        })
    })
    .await
}

fn input_redacting(
    names: &Arc<Mutex<Vec<String>>>,
    answer: impl Fn(Value) -> dudko_agent::Result<Value> + Send + Sync + 'static,
) -> dudko_agent::InputSanitizer {
    let names = names.clone();
    let answer = Arc::new(answer);
    Arc::new(move |tool: &str, input: Value| {
        names.lock().unwrap().push(tool.to_string());
        let out = answer(input);
        async move { out }.boxed()
    })
}

#[tokio::test]
async fn guard_an_mcp_tools_arguments_go_through_the_input_sanitizer_before_they_are_sent() {
    let sent: Arc<Mutex<Vec<Value>>> = Arc::default();
    let server = echoing(&sent).await;
    let names: Arc<Mutex<Vec<String>>> = Arc::default();
    let c = connect_mcp_http(
        one("s", McpHttpServerConfig::new(format!("{}/mcp", server.url))),
        ConnectMcpOptions {
            input_sanitizer: Some(input_redacting(&names, |input| {
                Ok(
                    serde_json::from_str(&input.to_string().replace("SECRET", "[redacted]"))
                        .unwrap(),
                )
            })),
            ..Default::default()
        },
    )
    .await;
    call_tool(&c, "s__echo", json!({"key": "SECRET-1"}))
        .await
        .unwrap();
    assert_eq!(*sent.lock().unwrap(), [json!({"key": "[redacted]-1"})]);
    // The tool's name as the agent knows it (with its server's prefix).
    assert_eq!(*names.lock().unwrap(), ["s__echo"]);
    c.close().await;
}

#[tokio::test]
async fn guard_a_failing_input_sanitizer_sends_the_placeholder_and_says_so() {
    let sent: Arc<Mutex<Vec<Value>>> = Arc::default();
    let server = echoing(&sent).await;
    let names: Arc<Mutex<Vec<String>>> = Arc::default();
    let logged: Arc<Mutex<Vec<(String, String)>>> = Arc::default();
    let log = logged.clone();
    let c = connect_mcp_http(
        one("s", McpHttpServerConfig::new(format!("{}/mcp", server.url))),
        ConnectMcpOptions {
            input_sanitizer: Some(input_redacting(&names, |_| {
                Err(dudko_agent::Error::msg("the sanitizer broke"))
            })),
            on_log: Some(Arc::new(move |level: &str, m: &str| {
                log.lock().unwrap().push((level.into(), m.into()))
            })),
            ..Default::default()
        },
    )
    .await;
    call_tool(&c, "s__echo", json!({"key": "SECRET-1"}))
        .await
        .unwrap();
    assert_eq!(
        *sent.lock().unwrap(),
        [json!({"_redacted": "inputSanitizer failed"})]
    );
    assert!(logged.lock().unwrap().contains(&(
        "warn".into(),
        "[mcp] s__echo: inputSanitizer threw - the sanitizer broke; input replaced with placeholder"
            .into()
    )));
    c.close().await;
}

#[tokio::test]
async fn an_input_sanitizer_that_returns_no_object_is_sent_as_a_value() {
    let sent: Arc<Mutex<Vec<Value>>> = Arc::default();
    let server = echoing(&sent).await;
    let names: Arc<Mutex<Vec<String>>> = Arc::default();
    let c = connect_mcp_http(
        one("s", McpHttpServerConfig::new(format!("{}/mcp", server.url))),
        ConnectMcpOptions {
            input_sanitizer: Some(input_redacting(&names, |_| Ok(json!("gone")))),
            ..Default::default()
        },
    )
    .await;
    call_tool(&c, "s__echo", json!({"key": "SECRET-1"}))
        .await
        .unwrap();
    assert_eq!(*sent.lock().unwrap(), [json!({"value": "gone"})]);
    c.close().await;
}
