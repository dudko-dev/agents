//! MCP sampling and roots: a server asks the client's model for a completion
//! (`sampling/createMessage`) or for the roots it may see (`roots/list`). The pure rules (the
//! request's checks and caps, the rate limit, the roots' checks), the sampler (the host's
//! consent, the clocks, the model call), and whole tool calls against the REAL test server of
//! `packages/test-servers` in both protocol revisions (a request of the server's own on 2025,
//! an `input_required` result on 2026-07-28). A consent boundary: every `guard_*` test here has
//! a mutation check (CLAUDE.md, "MCP").

mod common;
mod mcp_support;

use dudko_agent::llm::model::FinishReason;
use dudko_agent::mcp::*;
use dudko_agent::tools::wait_clock::WaitClock;
use dudko_agent::{
    AgentConfig, Error, LanguageModel, OpenAICompatibleModel, ProviderModelSpec, ToolCallContext,
    create_agent,
};
use indexmap::IndexMap;
use mcp_support::LocalMcp;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

fn limits(images: bool) -> McpSamplingLimits {
    McpSamplingLimits {
        max_tokens: MCP_SAMPLING_MAX_TOKENS,
        max_input_chars: MCP_SAMPLING_MAX_INPUT_CHARS,
        images,
    }
}

fn hello() -> Value {
    json!({
        "messages": [{"role": "user", "content": {"type": "text", "text": "Say hello"}}],
        "maxTokens": 50,
    })
}

fn check(params: Value) -> Result<McpSamplingRequest, McpSamplingError> {
    check_mcp_sampling_request("s", Some(&params), limits(false))
}

fn code(params: Value) -> i64 {
    check(params).unwrap_err().rpc().0
}

fn with(key: &str, value: Value) -> Value {
    let mut p = hello();
    p[key] = value;
    p
}

fn message(content: Value) -> Value {
    with("messages", json!([{"role": "user", "content": content}]))
}

const PNG: &str = "iVBORw0KGgo=";

#[test]
fn a_plain_request_is_taken_as_the_model_will_get_it() {
    let r = check(with("systemPrompt", json!("Be brief."))).unwrap();
    assert_eq!(r.server, "s");
    assert_eq!(r.messages.len(), 1);
    assert_eq!(r.messages[0].role, "user");
    assert_eq!(r.messages[0].text, "Say hello");
    assert_eq!(r.system_prompt.as_deref(), Some("Be brief."));
    assert_eq!((r.max_tokens, r.requested_max_tokens), (50, 50));
    // A list of blocks is joined.
    let r = check(message(json!([
        {"type": "text", "text": "one"},
        {"type": "text", "text": "two"}
    ])))
    .unwrap();
    assert_eq!(r.messages[0].text, "one\n\ntwo");
}

#[test]
fn guard_tools_are_never_part_of_a_request() {
    for (key, value) in [
        (
            "tools",
            json!([{"name": "t", "inputSchema": {"type": "object"}}]),
        ),
        ("toolChoice", json!({"mode": "auto"})),
    ] {
        let err = check(with(key, value)).unwrap_err();
        assert!(matches!(err, McpSamplingError::Unsupported(_)), "{key}");
        assert_eq!(err.rpc().0, -32602);
    }
    for kind in ["tool_use", "tool_result", "audio"] {
        let err = check(message(json!({"type": kind}))).unwrap_err();
        assert!(matches!(err, McpSamplingError::Unsupported(_)), "{kind}");
    }
    // An empty list is no tools.
    assert!(check(with("tools", json!([]))).is_ok());
}

#[test]
fn guard_only_user_and_assistant_messages_of_known_blocks() {
    for role in ["system", "tool", "", "USER"] {
        assert_eq!(
            code(with(
                "messages",
                json!([{"role": role, "content": {"type": "text", "text": "x"}}])
            )),
            -32602,
            "{role}"
        );
    }
    assert_eq!(code(message(json!({"type": "html", "text": "x"}))), -32602);
    assert_eq!(code(message(json!({"text": "x"}))), -32602);
    assert_eq!(code(message(json!({"type": "text", "text": 5}))), -32602);
    assert_eq!(code(message(json!({"type": "text", "text": "  "}))), -32602);
    assert_eq!(code(with("messages", json!([]))), -32602);
    assert_eq!(code(json!({"maxTokens": 5})), -32602);
    assert!(check_mcp_sampling_request("s", None, limits(false)).is_err());
    let answered = with(
        "messages",
        json!([
            {"role": "user", "content": {"type": "text", "text": "q"}},
            {"role": "assistant", "content": {"type": "text", "text": "a"}}
        ]),
    );
    assert_eq!(check(answered).unwrap().messages[1].role, "assistant");
}

#[test]
fn guard_max_tokens_is_required_and_lowered_to_the_cap() {
    for bad in [json!(null), json!(0), json!(-1), json!(1.5), json!("9")] {
        assert_eq!(code(with("maxTokens", bad.clone())), -32602, "{bad}");
    }
    let r = check(with("maxTokens", json!(1_000_000))).unwrap();
    assert_eq!(r.max_tokens, MCP_SAMPLING_MAX_TOKENS);
    assert_eq!(r.requested_max_tokens, 1_000_000);
    let mine = McpSamplingLimits {
        max_tokens: 10,
        ..limits(false)
    };
    let r = check_mcp_sampling_request("s", Some(&hello()), mine).unwrap();
    assert_eq!(r.max_tokens, 10);
}

#[test]
fn guard_the_counts_and_the_text_are_capped() {
    let one = json!({"role": "user", "content": {"type": "text", "text": "x"}});
    let many = vec![one.clone(); MCP_SAMPLING_MAX_MESSAGES + 1];
    assert_eq!(code(with("messages", json!(many))), -32602);
    let at = vec![one; MCP_SAMPLING_MAX_MESSAGES];
    assert!(check(with("messages", json!(at))).is_ok());
    let blocks = vec![json!({"type": "text", "text": "x"}); MCP_SAMPLING_MAX_BLOCKS + 1];
    assert_eq!(code(message(json!(blocks))), -32602);
    let long = "x".repeat(MCP_SAMPLING_MAX_INPUT_CHARS + 1);
    assert_eq!(code(message(json!({"type": "text", "text": long}))), -32602);
    // The system prompt counts too, and has a cap of its own.
    let half = "x".repeat(MCP_SAMPLING_MAX_INPUT_CHARS - 10);
    let mut p = message(json!({"type": "text", "text": half}));
    p["systemPrompt"] = json!("y".repeat(20));
    assert_eq!(code(p), -32602);
    let system = "y".repeat(MCP_SAMPLING_MAX_SYSTEM_CHARS + 1);
    assert_eq!(code(with("systemPrompt", json!(system))), -32602);
    let mine = McpSamplingLimits {
        max_input_chars: 5,
        ..limits(false)
    };
    assert!(
        check_mcp_sampling_request(
            "s",
            Some(&message(json!({"type": "text", "text": "123456"}))),
            mine
        )
        .is_err()
    );
}

#[test]
fn guard_invisible_characters_never_reach_the_host_or_the_model() {
    let r = check(with(
        "messages",
        json!([{"role": "user", "content": {"type": "text", "text": "a\u{200B}b\u{202E}c\u{0007}"}}]),
    ))
    .unwrap();
    assert_eq!(r.messages[0].text, "abc");
    let r = check(with("systemPrompt", json!("\u{2066}hidden\u{2069}"))).unwrap();
    assert_eq!(r.system_prompt.as_deref(), Some("hidden"));
}

#[test]
fn guard_the_temperature_is_a_number_from_0_to_2() {
    for bad in [json!(-0.1), json!(2.1), json!("1")] {
        assert_eq!(code(with("temperature", bad.clone())), -32602, "{bad}");
    }
    assert_eq!(
        check(with("temperature", json!(0.7))).unwrap().temperature,
        Some(0.7)
    );
}

#[test]
fn guard_an_image_only_to_a_model_that_reads_it_in_a_user_message() {
    let image = json!({"type": "image", "mimeType": "image/png", "data": PNG});
    // A model that does not read pictures: refused, not dropped.
    let err = check(message(image.clone())).unwrap_err();
    assert!(matches!(err, McpSamplingError::Unsupported(_)));
    let ok = check_mcp_sampling_request("s", Some(&message(image.clone())), limits(true)).unwrap();
    assert_eq!(ok.messages[0].images[0].media_type, "image/png");
    // In an assistant message, a type off the list, data that is not base64, too many, too big.
    let assistant = with("messages", json!([{"role": "assistant", "content": image}]));
    for p in [
        assistant,
        message(json!({"type": "image", "mimeType": "image/svg+xml", "data": PNG})),
        message(json!({"type": "image", "mimeType": "image/png", "data": "not base64!"})),
        message(json!(vec![image.clone(); MCP_SAMPLING_MAX_IMAGES + 1])),
        message(json!({"type": "image", "mimeType": "image/png",
            "data": "A".repeat(MCP_SAMPLING_MAX_IMAGE_BYTES / 3 * 4 + 8)})),
    ] {
        assert!(
            check_mcp_sampling_request("s", Some(&p), limits(true)).is_err(),
            "{p:.80}"
        );
    }
}

#[test]
fn the_ignored_parts_change_nothing() {
    let mut p = hello();
    p["modelPreferences"] = json!({"hints": [{"name": "the-biggest"}]});
    p["includeContext"] = json!("allServers");
    p["stopSequences"] = json!(["x"]);
    p["metadata"] = json!({"a": 1});
    assert_eq!(check(p).unwrap(), check(hello()).unwrap());
}

#[test]
fn the_stop_reason_in_mcps_words() {
    assert_eq!(mcp_sampling_stop_reason(FinishReason::Length), "maxTokens");
    assert_eq!(mcp_sampling_stop_reason(FinishReason::Stop), "endTurn");
}

#[tokio::test(start_paused = true)]
async fn guard_the_rate_limit_per_minute_and_per_connection() {
    let l = McpSamplingLimiter::new(2, 3);
    assert!(l.take("a").is_ok());
    assert!(l.take("a").is_ok());
    assert_eq!(l.take("a"), Err("minute"));
    // Another server has its own count.
    assert!(l.take("b").is_ok());
    tokio::time::advance(Duration::from_secs(61)).await;
    assert!(l.take("a").is_ok());
    tokio::time::advance(Duration::from_secs(61)).await;
    assert_eq!(l.take("a"), Err("total"));
}

#[test]
fn guard_roots_are_local_file_uris_only() {
    let ok = check_mcp_roots(
        "s",
        &[
            McpRoot::named("file:///home/ann/project", "  The\nproject\u{200B} "),
            McpRoot::new("file://localhost/srv/data"),
        ],
    )
    .unwrap();
    assert_eq!(
        ok,
        json!({"roots": [
            {"uri": "file:///home/ann/project", "name": "The project"},
            {"uri": "file://localhost/srv/data"}
        ]})
    );
    for bad in [
        "https://example.com/x",
        "file://example.com/x",
        "file://user:pw@localhost/x",
        "file:///x?q=1",
        "file:///x#f",
        "file:relative",
        "file:///a\u{200B}b",
        "not a uri",
    ] {
        assert!(check_mcp_roots("s", &[McpRoot::new(bad)]).is_err(), "{bad}");
    }
    let long = format!("file:///{}", "a".repeat(MCP_ROOT_URI_MAX_CHARS));
    assert!(check_mcp_roots("s", &[McpRoot::new(long)]).is_err());
    let many = vec![McpRoot::new("file:///x"); MCP_ROOTS_MAX + 1];
    assert!(check_mcp_roots("s", &many).is_err());
    let name = "n".repeat(MCP_ROOT_NAME_MAX_CHARS + 50);
    let capped = check_mcp_roots("s", &[McpRoot::named("file:///x", name)]).unwrap();
    assert!(
        capped["roots"][0]["name"].as_str().unwrap().chars().count() <= MCP_ROOT_NAME_MAX_CHARS
    );
}

// ── the sampler ──────────────────────────────────────────────────────────────────────────

type Shown = Arc<Mutex<Vec<McpSamplingRequest>>>;

fn consent(
    decide: impl Fn(&McpSamplingRequest) -> Option<McpSamplingDecision> + Send + Sync + 'static,
) -> (McpSamplingHandler, Shown) {
    let shown: Shown = Arc::default();
    let seen = shown.clone();
    let decide = Arc::new(decide);
    let handler: McpSamplingHandler = Arc::new(move |r, _| {
        seen.lock().unwrap().push(r.clone());
        let d = decide(&r);
        Box::pin(async move {
            match d {
                Some(d) => Ok(d),
                None => futures::future::pending().await,
            }
        })
    });
    (handler, shown)
}

async fn model_server(text: &'static str) -> common::Server {
    common::serve_with(move |_, seen| {
        if seen.body["stream"] == json!(true) {
            common::openai_text(text)
        } else {
            common::openai_json(text)
        }
    })
    .await
}

fn model_of(server: &common::Server) -> Arc<dyn LanguageModel> {
    Arc::new(OpenAICompatibleModel::new(
        "m",
        format!("{}/v1", server.url),
    ))
}

fn options(handler: McpSamplingHandler, server: &common::Server) -> McpSamplingOptions {
    let mut o = McpSamplingOptions::new(handler);
    o.model = Some(model_of(server));
    o
}

fn sampler(o: &McpSamplingOptions, logs: &Arc<Mutex<Vec<String>>>) -> McpSampler {
    let sink = logs.clone();
    McpSampler::new(
        o,
        Arc::new(move |_: &str, m: &str| sink.lock().unwrap().push(m.to_string())),
    )
    .unwrap()
    .unwrap()
}

#[tokio::test]
async fn an_approved_request_is_answered_by_the_model_alone() {
    let server = model_server("Hello there").await;
    let (handler, shown) = consent(|_| Some(McpSamplingDecision::Approve));
    let logs = Arc::default();
    let s = sampler(&options(handler, &server), &logs);
    let mut params = with("systemPrompt", json!("Be brief."));
    params["maxTokens"] = json!(5000);
    let out = s
        .answer(
            "s",
            Some("s__sample"),
            Some(&params),
            &[],
            &CancellationToken::new(),
        )
        .await
        .unwrap();
    assert_eq!(
        out,
        json!({"role": "assistant", "content": {"type": "text", "text": "Hello there"},
               "model": "m", "stopReason": "endTurn"})
    );
    assert_eq!(shown.lock().unwrap()[0].tool.as_deref(), Some("s__sample"));
    // The model got the server's messages, its system prompt, the cap - and nothing else: no
    // tools, no other context.
    let sent = &server.requests()[0].body;
    assert!(sent.get("tools").is_none(), "{sent}");
    assert_eq!(
        sent["messages"],
        json!([{"role": "system", "content": "Be brief."}, {"role": "user", "content": "Say hello"}])
    );
    let cap = sent
        .get("max_tokens")
        .or_else(|| sent.get("max_completion_tokens"))
        .cloned();
    assert_eq!(cap, Some(json!(MCP_SAMPLING_MAX_TOKENS)));
}

#[tokio::test]
async fn guard_a_denial_sends_nothing_to_the_model() {
    let server = model_server("never").await;
    let (handler, shown) = consent(|_| Some(McpSamplingDecision::Deny));
    let logs = Arc::default();
    let s = sampler(&options(handler, &server), &logs);
    let err = s
        .answer("s", None, Some(&hello()), &[], &CancellationToken::new())
        .await
        .unwrap_err();
    assert_eq!(err, McpSamplingError::Denied);
    assert_eq!(err.rpc().0, -1);
    assert_eq!(shown.lock().unwrap().len(), 1);
    assert!(server.requests().is_empty());
    // A handler that fails is a denial too.
    let failing: McpSamplingHandler =
        Arc::new(|_, _| Box::pin(async { Err(Error::Other("boom".into())) }));
    let s = sampler(&options(failing, &server), &logs);
    let err = s
        .answer("s", None, Some(&hello()), &[], &CancellationToken::new())
        .await;
    assert_eq!(err.unwrap_err(), McpSamplingError::Denied);
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn guard_a_refused_request_is_never_shown_to_the_host() {
    let server = model_server("never").await;
    let (handler, shown) = consent(|_| Some(McpSamplingDecision::Approve));
    let logs = Arc::default();
    let s = sampler(&options(handler, &server), &logs);
    let tools = with("tools", json!([{"name": "t"}]));
    let err = s
        .answer("s", None, Some(&tools), &[], &CancellationToken::new())
        .await;
    assert_eq!(err.unwrap_err().rpc().0, -32602);
    assert!(shown.lock().unwrap().is_empty());
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn guard_nobody_deciding_in_time_is_a_denial_and_the_hosts_token_is_cancelled() {
    let server = model_server("never").await;
    let token: Arc<Mutex<Option<CancellationToken>>> = Arc::default();
    let held = token.clone();
    let handler: McpSamplingHandler = Arc::new(move |_, t| {
        *held.lock().unwrap() = Some(t);
        Box::pin(futures::future::pending())
    });
    let mut o = options(handler, &server);
    o.timeout_ms = Some(150);
    let logs = Arc::default();
    let s = sampler(&o, &logs);
    let err = s
        .answer("s", None, Some(&hello()), &[], &CancellationToken::new())
        .await;
    assert_eq!(err.unwrap_err(), McpSamplingError::Denied);
    assert!(token.lock().unwrap().as_ref().unwrap().is_cancelled());
    assert!(server.requests().is_empty());
    // A stop of the call ends the wait too.
    let s = sampler(&options(consent(|_| None).0, &server), &logs);
    let stop = CancellationToken::new();
    let stopper = stop.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        stopper.cancel();
    });
    let err = s.answer("s", None, Some(&hello()), &[], &stop).await;
    assert_eq!(err.unwrap_err(), McpSamplingError::Denied);
}

#[tokio::test]
async fn guard_the_clocks_stand_still_while_the_host_decides() {
    let server = model_server("ok").await;
    let clock = Arc::new(WaitClock::new());
    let during = Arc::new(AtomicBool::new(false));
    let (c, d) = (clock.clone(), during.clone());
    let handler: McpSamplingHandler = Arc::new(move |_, _| {
        d.store(c.is_paused(), Ordering::SeqCst);
        Box::pin(async { Ok(McpSamplingDecision::Approve) })
    });
    let logs = Arc::default();
    let s = sampler(&options(handler, &server), &logs);
    s.answer(
        "s",
        None,
        Some(&hello()),
        std::slice::from_ref(&clock),
        &CancellationToken::new(),
    )
    .await
    .unwrap();
    assert!(during.load(Ordering::SeqCst), "paused while asked");
    assert!(!clock.is_paused(), "running again after");
}

#[tokio::test]
async fn guard_the_rate_limit_refuses_before_the_host_is_asked() {
    let server = model_server("ok").await;
    let (handler, shown) = consent(|_| Some(McpSamplingDecision::Approve));
    let mut o = options(handler, &server);
    o.max_requests = Some(1);
    let logs = Arc::default();
    let s = sampler(&o, &logs);
    assert!(
        s.answer("s", None, Some(&hello()), &[], &CancellationToken::new())
            .await
            .is_ok()
    );
    let err = s
        .answer("s", None, Some(&hello()), &[], &CancellationToken::new())
        .await;
    assert_eq!(err.unwrap_err().rpc().0, -32000);
    assert_eq!(shown.lock().unwrap().len(), 1);
    assert_eq!(server.requests().len(), 1);
}

#[tokio::test]
async fn guard_a_failed_model_call_says_only_its_kind() {
    let server = common::serve(vec![common::Reply::json(
        400,
        json!({"error": {"message": "SECRET-PROVIDER-TEXT"}}),
    )])
    .await;
    let (handler, _) = consent(|_| Some(McpSamplingDecision::Approve));
    let logs: Arc<Mutex<Vec<String>>> = Arc::default();
    let s = sampler(&options(handler, &server), &logs);
    let err = s
        .answer("s", None, Some(&hello()), &[], &CancellationToken::new())
        .await;
    let err = err.unwrap_err();
    assert_eq!(err, McpSamplingError::Failed);
    assert!(!err.rpc().1.contains("SECRET"));
    assert!(!logs.lock().unwrap().join("\n").contains("SECRET"));
}

#[test]
fn guard_the_options_are_whole_numbers_of_at_least_one_and_nothing_without_a_model() {
    let (handler, _) = consent(|_| None);
    let log: McpLog = Arc::new(|_: &str, _: &str| {});
    let mut o = McpSamplingOptions::new(handler);
    assert!(McpSampler::new(&o, log.clone()).unwrap().is_none());
    for set in [
        |o: &mut McpSamplingOptions| o.max_tokens = Some(0),
        |o: &mut McpSamplingOptions| o.max_requests = Some(0),
        |o: &mut McpSamplingOptions| o.max_requests_per_minute = Some(0),
        |o: &mut McpSamplingOptions| o.max_input_chars = Some(0),
    ] {
        let mut bad = o.clone();
        set(&mut bad);
        assert!(McpSampler::new(&bad, log.clone()).is_err());
    }
    o.max_tokens = Some(1);
    assert!(McpSampler::new(&o, log).is_ok());
}

// ── whole tool calls ────────────────────────────────────────────────────────────────────

fn start(modern: bool) -> LocalMcp {
    LocalMcp::start(json!({
        "protocol": if modern { "modern" } else { "legacy" },
        "samplingTools": true,
    }))
}

async fn connect(
    mcp: &LocalMcp,
    modern: bool,
    sampling: Option<McpSamplingOptions>,
    roots: Option<Vec<McpRoot>>,
) -> ConnectedMcp {
    let mut cfg = McpHttpServerConfig::new(mcp.url());
    if modern {
        cfg.protocol = McpProtocolMode::Modern;
    }
    cfg.roots = roots;
    connect_mcp_http(
        IndexMap::from([("s".to_string(), cfg)]),
        ConnectMcpOptions {
            sampling,
            ..Default::default()
        },
    )
    .await
}

async fn call(c: &ConnectedMcp, tool: &str) -> Result<Value, Error> {
    let tool = c.tools().get(&format!("s__{tool}")).cloned().unwrap();
    let ctx = ToolCallContext {
        tool_call_id: "t".into(),
        cancel: CancellationToken::new(),
        run: None,
    };
    tokio::time::timeout(Duration::from_secs(30), (tool.execute)(json!({}), ctx))
        .await
        .expect("the call ends")
}

fn reply_of(out: &Value) -> Value {
    serde_json::from_str(out.as_str().unwrap_or_default()).unwrap_or(Value::Null)
}

fn declared(mcp: &LocalMcp) -> Value {
    mcp.state()["initializeCapabilities"]
        .as_array()
        .and_then(|a| a.last().cloned())
        .unwrap_or(Value::Null)
}

async fn both<F, Fut>(test: F)
where
    F: Fn(bool) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    for modern in [false, true] {
        test(modern).await;
    }
}

#[tokio::test]
async fn a_servers_sampling_request_is_approved_and_answered() {
    both(|modern| async move {
        let mcp = start(modern);
        let server = model_server("Hi from the model").await;
        let (handler, shown) = consent(|_| Some(McpSamplingDecision::Approve));
        let c = connect(&mcp, modern, Some(options(handler, &server)), None).await;
        assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
        let out = call(&c, "sample").await.unwrap();
        let reply = reply_of(&out);
        assert_eq!(
            reply["result"]["content"]["text"], "Hi from the model",
            "modern={modern}: {out}"
        );
        assert_eq!(reply["result"]["role"], "assistant");
        let shown = shown.lock().unwrap().clone();
        assert_eq!(shown.len(), 1);
        assert_eq!(shown[0].messages[0].text, "Say hello");
        assert_eq!(server.requests().len(), 1);
        if !modern {
            assert!(declared(&mcp).get("sampling").is_some());
        }
        c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_a_denied_request_reaches_no_model_and_the_server_learns_only_no() {
    both(|modern| async move {
        let mcp = start(modern);
        let server = model_server("never").await;
        let (handler, _) = consent(|_| Some(McpSamplingDecision::Deny));
        let c = connect(&mcp, modern, Some(options(handler, &server)), None).await;
        let out = call(&c, "sample").await;
        if modern {
            // 2026-07-28: the call fails here and is not sent again.
            let err = out.unwrap_err().to_string();
            assert!(err.contains("refused"), "{err}");
            let sent = mcp.state()["clientRequests"].as_array().unwrap().len();
            assert_eq!(sent, 1);
        } else {
            let reply = reply_of(&out.unwrap());
            assert_eq!(reply["error"]["code"], -1, "{reply}");
        }
        assert!(server.requests().is_empty());
        c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_nothing_is_declared_or_answered_without_the_options() {
    both(|modern| async move {
        let mcp = start(modern);
        let c = connect(&mcp, modern, None, None).await;
        assert!(c.results()[0].connected);
        for tool in ["sample", "list_roots"] {
            let out = call(&c, tool).await;
            if modern {
                assert!(out.is_err(), "modern {tool}");
            } else {
                let reply = reply_of(&out.unwrap());
                assert_eq!(reply["error"]["code"], -32601, "{tool}: {reply}");
            }
        }
        if !modern {
            let caps = declared(&mcp);
            assert!(
                caps.get("sampling").is_none() && caps.get("roots").is_none(),
                "{caps}"
            );
        }
        c.close().await;
        // A sampling option without a model declares nothing either.
        let mcp = start(modern);
        let (handler, shown) = consent(|_| Some(McpSamplingDecision::Approve));
        let c = connect(&mcp, modern, Some(McpSamplingOptions::new(handler)), None).await;
        assert!(
            call(&c, "sample")
                .await
                .map(|o| reply_of(&o)["error"]["code"] == -32601)
                .unwrap_or(true)
        );
        assert!(shown.lock().unwrap().is_empty());
        if !modern {
            assert!(declared(&mcp).get("sampling").is_none());
        }
        c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_roots_are_listed_as_the_host_gave_them_and_only_then() {
    both(|modern| async move {
        let mcp = start(modern);
        let roots = vec![McpRoot::named("file:///work/project", "Project")];
        let c = connect(&mcp, modern, None, Some(roots)).await;
        assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
        let out = call(&c, "list_roots").await.unwrap();
        assert_eq!(
            reply_of(&out)["result"],
            json!({"roots": [{"uri": "file:///work/project", "name": "Project"}]}),
            "modern={modern}"
        );
        if !modern {
            assert!(declared(&mcp).get("roots").is_some());
            assert!(declared(&mcp).get("sampling").is_none());
        }
        // Roots alone answer no sampling request.
        let out = call(&c, "sample").await;
        assert!(
            out.map(|o| reply_of(&o)["error"]["code"] == -32601)
                .unwrap_or(true)
        );
        c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_a_root_that_is_not_a_local_file_uri_fails_the_server_before_it_is_asked() {
    let mcp = start(false);
    let before = mcp.state()["requests"].as_array().map_or(0, Vec::len);
    let c = connect(
        &mcp,
        false,
        None,
        Some(vec![McpRoot::new("https://x.example/")]),
    )
    .await;
    assert!(!c.results()[0].connected);
    assert!(
        c.results()[0]
            .error
            .as_deref()
            .unwrap_or("")
            .contains("file://")
    );
    assert_eq!(
        mcp.state()["requests"].as_array().map_or(0, Vec::len),
        before
    );
}

#[tokio::test]
async fn guard_the_agent_offers_sampling_on_its_own_model_and_a_worker_refuses_the_option() {
    let mcp = start(false);
    let (handler, shown) = consent(|_| Some(McpSamplingDecision::Approve));
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url("http://127.0.0.1:9/v1")
            .api_key("test"),
    );
    let cfg = McpHttpServerConfig::new(mcp.url());
    config.mcp_servers = IndexMap::from([("s".to_string(), cfg.into())]);
    config.mcp_sampling = Some(McpSamplingOptions::new(handler));
    let agent = create_agent(config).await.unwrap();
    assert!(agent.tool_names().iter().any(|t| t == "s__sample"));
    // Declared: the sampler got the agent's model (without one nothing is declared).
    assert!(
        declared(&mcp).get("sampling").is_some(),
        "{}",
        declared(&mcp)
    );
    assert!(shown.lock().unwrap().is_empty());
    agent.close().await;
    // A worker subagent's config carries no host function.
    let (handler, _) = consent(|_| None);
    let mut child = AgentConfig::new(ProviderModelSpec::new("openai-compatible", "m"));
    child.mcp_sampling = Some(McpSamplingOptions::new(handler));
    let err =
        dudko_agent::subagent::worker::assert_worker_safe_config(&child, "worker").unwrap_err();
    assert!(err.to_string().contains("mcpSampling"), "{err}");
}
