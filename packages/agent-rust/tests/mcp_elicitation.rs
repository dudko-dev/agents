//! MCP elicitation: a server asks the user for input in the middle of a tool call. The pure
//! rules (the form, the link, the answer, the caps), the one function that asks
//! (`answer_mcp_elicitation`), and whole tool calls against the REAL test server of
//! `packages/test-servers` in both protocol revisions (`elicitation/create` requests on 2025,
//! `input_required` results on 2026-07-28). A consent boundary: every `guard_*` test here has a
//! mutation check (CLAUDE.md, "MCP").

mod common;
mod mcp_support;

use dudko_agent::events::SubagentRef;
use dudko_agent::mcp::*;
use dudko_agent::{
    AgentConfig, AgentEvent, Error, EventEnvelope, ProviderModelSpec, RunOptions, ToolCallContext,
    ToolMode, create_agent,
};
use indexmap::IndexMap;
use mcp_support::LocalMcp;
use serde_json::{Value, json};
use std::num::NonZeroU32;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

const SECRET: &str = "Ann-the-secret-name";

fn profile() -> Value {
    json!({"name": SECRET, "email": "ann@example.com"})
}

fn why(schema: Value) -> String {
    normalize_mcp_elicitation_schema(Some(&schema)).unwrap_err()
}

fn link(raw: &str) -> Result<String, String> {
    check_mcp_elicitation_url(Some(&json!(raw)))
}

// ── the form ─────────────────────────────────────────────────────────────

#[test]
fn guard_only_a_flat_form_reaches_a_host() {
    let ok = normalize_mcp_elicitation_schema(Some(&json!({
        "type": "object",
        "properties": {
            "name": {"type": "string", "title": "Name\u{202E}", "maxLength": 40, "x-extra": 1},
            "age": {"type": "integer", "minimum": 0, "default": -5},
            "color": {"type": "string", "enum": ["red", "blue"]},
            "size": {"type": "string", "oneOf": [{"const": "s", "title": "Small"}, {"const": "l"}]},
            "tags": {"type": "array", "items": {"type": "string", "enum": ["a", "b"]}, "maxItems": 2},
        },
        "required": ["name", "name"],
        "x-form-extra": true,
    })))
    .unwrap();
    let props = &ok["properties"];
    // Cleaned (the override character is gone), and only the keys a form may have are kept.
    assert_eq!(
        props["name"],
        json!({"type": "string", "title": "Name", "maxLength": 40})
    );
    // A default the field itself refuses is left out.
    assert!(props["age"].get("default").is_none());
    assert_eq!(
        props["size"]["oneOf"],
        json!([{"const": "s", "title": "Small"}, {"const": "l", "title": "l"}])
    );
    assert_eq!(ok["required"], json!(["name"]));
    assert!(ok.get("x-form-extra").is_none());

    assert!(why(json!({"type": "array"})).contains("not an object with properties"));
    let one = |field: Value| why(json!({"type": "object", "properties": {"a": field}}));
    assert!(one(json!({"type": "object", "properties": {}})).contains("unsupported type"));
    assert!(one(json!({"type": "string", "properties": {}})).contains("nested object"));
    assert!(one(json!({"type": "string", "additionalProperties": {}})).contains("nested object"));
    assert!(one(json!({"type": "string", "format": "regex"})).contains("unsupported format"));
    assert!(one(json!({"type": "string", "enum": ["a"], "oneOf": []})).contains("both"));
    assert!(one(json!({"type": "string", "enum": [1]})).contains("cannot be shown"));
    assert!(one(json!({"type": "string", "minLength": -1})).contains("not a whole number"));
    assert!(one(json!({"type": "number", "maximum": "9"})).contains("not a number"));
    assert!(
        one(json!({"type": "array", "items": {"type": "object", "properties": {}}}))
            .contains("a form is flat")
    );
    assert!(one(json!({"type": "array", "items": {"type": "string"}})).contains("a form is flat"));
    assert!(one(json!("string")).contains("is not a schema"));
    assert!(
        why(json!({"type": "object", "properties": {"__proto__": {"type": "string"}}}))
            .contains("cannot be used")
    );
    assert!(
        why(json!({"type": "object", "properties": {"a\nb": {"type": "string"}}}))
            .contains("cannot be used")
    );
    let many: serde_json::Map<String, Value> = (0..51)
        .map(|i| (format!("f{i}"), json!({"type": "string"})))
        .collect();
    assert!(why(json!({"type": "object", "properties": many})).contains("more than 50 fields"));
    assert!(
        why(json!({"type": "object", "properties": {"a": {"type": "string"}}, "required": ["b"]}))
            .contains("requires a field it does not have")
    );
    let options: Vec<String> = (0..101).map(|i| format!("o{i}")).collect();
    assert!(one(json!({"type": "string", "enum": options})).contains("cannot be shown"));
}

#[test]
fn guard_the_servers_text_is_cleaned_and_capped() {
    let long = "x".repeat(3000);
    let cleaned = clean_mcp_elicitation_text(Some(&json!(long)), MCP_ELICITATION_MESSAGE_MAX_CHARS);
    assert_eq!(
        cleaned.len(),
        MCP_ELICITATION_MESSAGE_MAX_CHARS + MCP_ELICITATION_TRUNCATED.len()
    );
    assert!(cleaned.ends_with(MCP_ELICITATION_TRUNCATED));
    // Invisible and direction-override characters never reach a host.
    assert_eq!(
        clean_mcp_elicitation_text(Some(&json!("  a\u{200B}b\u{202E}c\u{0007}\r\nd  ")), 100),
        "abc\nd"
    );
    assert_eq!(clean_mcp_elicitation_text(Some(&json!(5)), 100), "");
}

#[test]
fn guard_a_link_is_https_except_loopback_without_credentials() {
    assert_eq!(
        link("https://example.com/x").unwrap(),
        "https://example.com/x"
    );
    assert!(link("http://127.0.0.1:8/x").is_ok());
    assert!(link("http://localhost:8/x").is_ok());
    assert!(link("http://[::1]:8/x").is_ok());
    for refused in [
        "http://example.com/x",
        "http://127.0.0.1.example.com/x",
        "http://localhost.example.com/",
        "ftp://example.com/x",
        "javascript:alert(1)",
        "file:///etc/passwd",
        "data:text/html,hi",
    ] {
        let reason = link(refused).unwrap_err();
        assert!(
            reason.contains("only https") || reason.contains("not a valid URL"),
            "{refused}: {reason}"
        );
    }
    assert!(
        link("https://u:p@example.com/")
            .unwrap_err()
            .contains("credentials")
    );
    assert!(
        link("https://u@example.com/")
            .unwrap_err()
            .contains("credentials")
    );
    assert!(
        link("https://exa\u{200B}mple.com/")
            .unwrap_err()
            .contains("cannot be shown")
    );
    assert!(
        link("https://example.com/a b")
            .unwrap_err()
            .contains("cannot be shown")
    );
    assert!(
        link(&format!("https://example.com/{}", "a".repeat(2100)))
            .unwrap_err()
            .contains("too long")
    );
    assert!(check_mcp_elicitation_url(Some(&json!(7))).is_err());
    assert!(check_mcp_elicitation_url(None).is_err());
}

// ── the answer ───────────────────────────────────────────────────────────

fn answer_schema() -> Value {
    normalize_mcp_elicitation_schema(Some(&json!({
        "type": "object",
        "properties": {
            "name": {"type": "string", "maxLength": 5},
            "n": {"type": "integer", "maximum": 3},
            "tags": {"type": "array", "items": {"type": "string", "enum": ["a", "b"]}, "maxItems": 1},
            "mail": {"type": "string", "format": "email"},
            "day": {"type": "string", "format": "date"},
            "ok": {"type": "boolean"},
            "pick": {"type": "string", "enum": ["x", "y"]},
        },
        "required": ["name"],
    })))
    .unwrap()
}

#[test]
fn guard_only_what_the_form_asked_goes_back_and_a_refusal_never_quotes_the_value() {
    let schema = answer_schema();
    let check = |content: Value| validate_mcp_elicitation_content(&schema, Some(&content));
    assert_eq!(
        Value::Object(check(json!({"name": "Ann", "n": 2})).unwrap()),
        json!({"name": "Ann", "n": 2})
    );
    assert!(check(json!({"name": "a", "mail": "a@b.c", "day": "2026-01-31", "ok": true})).is_ok());
    let reasons: Vec<String> = [
        json!({"name": "Ann", "extra": "TOPSECRET"}),
        json!({"n": 1}),
        json!({"name": "TOPSECRET"}),
        json!({"name": "a", "n": 2.5}),
        json!({"name": "a", "n": 4}),
        json!({"name": "a", "tags": ["a", "b"]}),
        json!({"name": "a", "tags": ["TOPSECRET"]}),
        json!("TOPSECRET"),
        json!({"name": 7}),
        json!({"name": "a", "mail": "TOPSECRET"}),
        json!({"name": "a", "day": "2026-13-01"}),
        json!({"name": "a", "ok": "TOPSECRET"}),
        json!({"name": "a", "pick": "TOPSECRET"}),
        json!({"name": "a", "n": "TOPSECRET"}),
    ]
    .into_iter()
    .map(|c| check(c).unwrap_err())
    .collect();
    assert!(!reasons.join(" ").contains("TOPSECRET"));
    assert!(reasons[0].contains("\"extra\" is not a field of the form"));
    assert!(reasons[1].contains("\"name\" is required"));
    assert!(reasons[2].contains("too long"));
    assert!(reasons[3].contains("whole number"));
    assert!(reasons[4].contains("above the maximum"));
    assert!(reasons[5].contains("too many selected"));
    assert!(reasons[6].contains("not one of the options"));
    assert!(reasons[7].contains("not an object of field values"));
    assert!(reasons[8].contains("must be a text"));
    assert!(reasons[9].contains("not a valid email"));
    assert!(reasons[10].contains("not a valid date"));
    assert!(reasons[11].contains("true or false"));
    assert!(reasons[12].contains("not one of the options"));
    assert!(reasons[13].contains("must be a number"));
}

#[test]
fn the_settings_have_their_defaults_and_no_limit() {
    let d = resolve_mcp_elicitation_options(None);
    assert_eq!(
        (
            d.timeout_ms,
            d.max_per_tool_call,
            d.max_per_run,
            d.url,
            d.subagents
        ),
        (300_000, 5, 20, false, false)
    );
    let none = |ms| {
        resolve_mcp_elicitation_options(Some(&McpElicitationOptions {
            timeout_ms: Some(ms),
            ..Default::default()
        }))
        .timeout_ms
    };
    assert_eq!(none(0), 0);
    assert_eq!(none(u64::MAX), 0);
    assert_eq!(none(1500), 1500);
}

#[test]
fn guard_url_mode_is_declared_only_when_asked_for() {
    let form = resolve_mcp_elicitation_options(None);
    assert_eq!(mcp_elicitation_capability(&form), json!({"form": {}}));
    let both = resolve_mcp_elicitation_options(Some(&McpElicitationOptions {
        url: true,
        ..Default::default()
    }));
    assert_eq!(
        mcp_elicitation_capability(&both),
        json!({"form": {}, "url": {}})
    );
}

// ── the one function that asks ───────────────────────────────────────────

type Asked = Arc<Mutex<Vec<McpElicitationRequest>>>;

fn handler_of(
    answer: impl Fn(&McpElicitationRequest) -> dudko_agent::Result<McpElicitationResult>
    + Send
    + Sync
    + 'static,
) -> (McpElicitationHandler, Asked) {
    let asked: Asked = Arc::default();
    let seen = asked.clone();
    let handler: McpElicitationHandler = Arc::new(move |request, _| {
        seen.lock().unwrap().push(request.clone());
        let answer = answer(&request);
        Box::pin(async move { answer })
    });
    (handler, asked)
}

struct Asking {
    deps: McpElicitationDeps,
    asked: Asked,
    logs: Arc<Mutex<Vec<String>>>,
    events: Arc<Mutex<Vec<Value>>>,
    run: Arc<AtomicU32>,
}

impl Asking {
    fn new(
        options: McpElicitationOptions,
        answer: impl Fn(&McpElicitationRequest) -> dudko_agent::Result<McpElicitationResult>
        + Send
        + Sync
        + 'static,
    ) -> Self {
        let (handler, asked) = handler_of(answer);
        let logs: Arc<Mutex<Vec<String>>> = Arc::default();
        let sink = logs.clone();
        Asking {
            deps: McpElicitationDeps {
                handler,
                options: resolve_mcp_elicitation_options(Some(&options)),
                log: Arc::new(move |_: &str, m: &str| sink.lock().unwrap().push(m.to_string())),
            },
            asked,
            logs,
            events: Arc::default(),
            run: Arc::default(),
        }
    }

    fn call(&self) -> McpElicitationCall {
        let mut call =
            McpElicitationCall::new("s", "s__ask", CancellationToken::new(), self.run.clone());
        let events = self.events.clone();
        call.emit = Some(Arc::new(move |e: AgentEvent| {
            events
                .lock()
                .unwrap()
                .push(serde_json::to_value(&e).unwrap())
        }));
        call.run_id = Some("run-1".into());
        call
    }

    fn events(&self) -> Vec<Value> {
        self.events.lock().unwrap().clone()
    }

    fn asked(&self) -> usize {
        self.asked.lock().unwrap().len()
    }
}

fn form_params() -> Value {
    json!({
        "message": "Fill in the profile",
        "requestedSchema": {
            "type": "object",
            "properties": {"name": {"type": "string"}, "email": {"type": "string", "format": "email"}},
            "required": ["name"],
        },
    })
}

fn url_params(url: &str) -> Value {
    json!({"mode": "url", "message": "Open the page", "url": url, "elicitationId": "e-1"})
}

#[tokio::test]
async fn guard_events_and_logs_carry_field_names_never_values() {
    let a = Asking::new(Default::default(), |_| {
        Ok(McpElicitationResult::Accept(Some(profile())))
    });
    let call = a.call();
    let answer = answer_mcp_elicitation(&a.deps, &call, Some(&form_params()))
        .await
        .unwrap();
    // The values go to the server that asked ...
    assert_eq!(answer, json!({"action": "accept", "content": profile()}));
    let events = a.events();
    let kinds: Vec<&str> = events.iter().map(|e| e["type"].as_str().unwrap()).collect();
    assert_eq!(
        kinds,
        ["mcp.elicitation-requested", "mcp.elicitation-answered"]
    );
    assert_eq!(events[0]["mode"], "form");
    assert_eq!(events[0]["message"], "Fill in the profile");
    assert_eq!(events[0]["id"], events[1]["id"]);
    assert_eq!(events[1]["action"], "accept");
    assert_eq!(events[1]["automatic"], false);
    assert_eq!(events[1]["fields"], json!(["name", "email"]));
    // ... and nowhere else.
    assert!(!json!(events).to_string().contains(SECRET));
    assert!(!a.logs.lock().unwrap().join("\n").contains(SECRET));
    assert!(call.failure().is_none());
    let request = a.asked.lock().unwrap()[0].clone();
    assert_eq!(
        (request.server.as_str(), request.tool.as_str()),
        ("s", "s__ask")
    );
    assert_eq!(request.run_id.as_deref(), Some("run-1"));
}

#[tokio::test]
async fn guard_a_decline_or_a_cancel_is_a_real_answer() {
    for (result, action) in [
        (McpElicitationResult::Decline, "decline"),
        (McpElicitationResult::Cancel, "cancel"),
    ] {
        let a = Asking::new(Default::default(), move |_| Ok(result.clone()));
        let call = a.call();
        let answer = answer_mcp_elicitation(&a.deps, &call, Some(&form_params()))
            .await
            .unwrap();
        assert_eq!(answer, json!({"action": action}));
        // The person decided: the call is not failed, and the event says nobody automated it.
        assert!(call.failure().is_none());
        let answered = a.events().pop().unwrap();
        assert_eq!(answered["action"], action);
        assert_eq!(answered["automatic"], false);
        assert!(answered.get("reason").is_none());
    }
}

#[tokio::test]
async fn guard_an_answer_that_breaks_the_form_is_not_sent() {
    let a = Asking::new(Default::default(), |_| {
        Ok(McpElicitationResult::Accept(Some(
            json!({"name": SECRET, "extra": "x"}),
        )))
    });
    let call = a.call();
    let answer = answer_mcp_elicitation(&a.deps, &call, Some(&form_params()))
        .await
        .unwrap();
    assert_eq!(answer, json!({"action": "cancel"}));
    assert!(!answer.to_string().contains(SECRET));
    let failure = call.failure().unwrap();
    assert!(failure.contains("did not fit the form") && !failure.contains(SECRET));
    let answered = a.events().pop().unwrap();
    assert_eq!(answered["reason"], "invalid-answer");
    assert_eq!(answered["automatic"], true);
}

#[tokio::test]
async fn guard_a_form_that_cannot_be_shown_is_declined_unasked() {
    let a = Asking::new(Default::default(), |_| {
        Ok(McpElicitationResult::Accept(None))
    });
    for (params, reason) in [
        (
            json!({"message": "m", "requestedSchema": {"type": "object", "properties": {"a": {"type": "object"}}}}),
            "unsupported-schema",
        ),
        (json!({"message": "m"}), "unsupported-schema"),
        (
            json!({"requestedSchema": {"type": "object", "properties": {}}}),
            "invalid-request",
        ),
        (json!({"mode": "voice", "message": "m"}), "unsupported-mode"),
        (json!("nope"), "invalid-request"),
    ] {
        let call = a.call();
        let answer = answer_mcp_elicitation(&a.deps, &call, Some(&params))
            .await
            .unwrap();
        assert_eq!(answer, json!({"action": "decline"}), "{reason}");
        assert_eq!(a.events().pop().unwrap()["reason"], reason);
        assert!(call.failure().is_some());
    }
    assert_eq!(a.asked(), 0);
    assert_eq!(a.run.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn guard_url_mode_is_refused_unless_offered_and_only_a_safe_link_is_handed_over() {
    // Not offered: nobody is asked.
    let off = Asking::new(Default::default(), |_| {
        Ok(McpElicitationResult::Accept(None))
    });
    let call = off.call();
    let answer =
        answer_mcp_elicitation(&off.deps, &call, Some(&url_params("https://example.com/p")))
            .await
            .unwrap();
    assert_eq!(answer, json!({"action": "decline"}));
    assert_eq!(off.events().pop().unwrap()["reason"], "unsupported-mode");
    assert_eq!(off.asked(), 0);

    let on = Asking::new(
        McpElicitationOptions {
            url: true,
            ..Default::default()
        },
        |_| Ok(McpElicitationResult::Accept(Some(json!({"ignored": 1})))),
    );
    // Offered, but the link is not https: refused, nobody is asked.
    for bad in [
        "http://example.com/p",
        "javascript:alert(1)",
        "https://u:p@example.com/",
    ] {
        let call = on.call();
        let answer = answer_mcp_elicitation(&on.deps, &call, Some(&url_params(bad)))
            .await
            .unwrap();
        assert_eq!(answer, json!({"action": "decline"}), "{bad}");
        assert_eq!(on.events().pop().unwrap()["reason"], "insecure-url");
        assert!(
            call.failure()
                .unwrap()
                .contains("the link it sent was refused")
        );
    }
    assert_eq!(on.asked(), 0);
    // A safe link is handed to the host, with no form; an accept carries no content.
    let call = on.call();
    let answer =
        answer_mcp_elicitation(&on.deps, &call, Some(&url_params("https://example.com/p")))
            .await
            .unwrap();
    assert_eq!(answer, json!({"action": "accept"}));
    let request = on.asked.lock().unwrap()[0].clone();
    assert_eq!(request.mode, McpElicitationMode::Url);
    assert_eq!(request.url.as_deref(), Some("https://example.com/p"));
    assert_eq!(request.elicitation_id.as_deref(), Some("e-1"));
    assert!(request.requested_schema.is_none());
    let events = on.events();
    let requested = &events[events.len() - 2];
    assert_eq!(requested["url"], "https://example.com/p");
    assert!(requested.get("requestedSchema").is_none());
}

#[tokio::test]
async fn guard_the_cap_per_call_cancels_the_next_question_unasked() {
    let a = Asking::new(
        McpElicitationOptions {
            max_per_tool_call: NonZeroU32::new(1),
            ..Default::default()
        },
        |_| Ok(McpElicitationResult::Decline),
    );
    let call = a.call();
    answer_mcp_elicitation(&a.deps, &call, Some(&form_params()))
        .await
        .unwrap();
    let second = answer_mcp_elicitation(&a.deps, &call, Some(&form_params()))
        .await
        .unwrap();
    assert_eq!(second, json!({"action": "cancel"}));
    assert_eq!(a.asked(), 1);
    assert!(call.failure().unwrap().contains("maxPerToolCall"));
    let last = a.events().pop().unwrap();
    assert_eq!(
        (last["reason"].as_str(), last["automatic"].as_bool()),
        (Some("cap-per-call"), Some(true))
    );
    // After a failed question, the same call asks nobody again.
    let third = answer_mcp_elicitation(&a.deps, &call, Some(&form_params()))
        .await
        .unwrap();
    assert_eq!(third, json!({"action": "cancel"}));
    assert_eq!(a.events().pop().unwrap()["reason"], "after-failure");
    assert_eq!(a.asked(), 1);
}

#[tokio::test]
async fn guard_the_cap_per_run_is_counted_on_the_run_across_calls() {
    let a = Asking::new(
        McpElicitationOptions {
            max_per_run: NonZeroU32::new(2),
            ..Default::default()
        },
        |_| Ok(McpElicitationResult::Decline),
    );
    for _ in 0..2 {
        let call = a.call();
        answer_mcp_elicitation(&a.deps, &call, Some(&form_params()))
            .await
            .unwrap();
        assert!(call.failure().is_none());
    }
    let call = a.call();
    let third = answer_mcp_elicitation(&a.deps, &call, Some(&form_params()))
        .await
        .unwrap();
    assert_eq!(third, json!({"action": "cancel"}));
    assert!(call.failure().unwrap().contains("maxPerRun"));
    assert_eq!(a.events().pop().unwrap()["reason"], "cap-per-run");
    assert_eq!(a.asked(), 2);
    assert_eq!(a.run.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn guard_a_helpers_call_does_not_ask_the_person() {
    let a = Asking::new(Default::default(), |_| {
        Ok(McpElicitationResult::Accept(Some(profile())))
    });
    let mut call = a.call();
    call.subagent = Some(SubagentRef {
        id: "h1".into(),
        depth: 1,
    });
    let answer = answer_mcp_elicitation(&a.deps, &call, Some(&form_params()))
        .await
        .unwrap();
    assert_eq!(answer, json!({"action": "cancel"}));
    assert!(call.failure().unwrap().contains("helper is not allowed"));
    assert_eq!(a.asked(), 0);
    assert_eq!(a.events().pop().unwrap()["reason"], "subagent");

    // `elicitation.subagents`: the host said a helper may ask; the request names the helper.
    let allowed = Asking::new(
        McpElicitationOptions {
            subagents: true,
            ..Default::default()
        },
        |_| Ok(McpElicitationResult::Decline),
    );
    let mut call = allowed.call();
    call.subagent = Some(SubagentRef {
        id: "h1".into(),
        depth: 1,
    });
    answer_mcp_elicitation(&allowed.deps, &call, Some(&form_params()))
        .await
        .unwrap();
    assert_eq!(allowed.asked(), 1);
    assert_eq!(
        allowed.events()[0]["subagent"],
        json!({"id": "h1", "depth": 1})
    );
}

#[tokio::test]
async fn guard_nobody_answering_in_time_cancels_and_the_hosts_token_is_cancelled() {
    let seen: Arc<Mutex<Option<CancellationToken>>> = Arc::default();
    let keep = seen.clone();
    let handler: McpElicitationHandler = Arc::new(move |_, token| {
        *keep.lock().unwrap() = Some(token);
        Box::pin(futures::future::pending())
    });
    let deps = McpElicitationDeps {
        handler,
        options: resolve_mcp_elicitation_options(Some(&McpElicitationOptions {
            timeout_ms: Some(150),
            ..Default::default()
        })),
        log: Arc::new(|_: &str, _: &str| {}),
    };
    let call = McpElicitationCall::new("s", "s__ask", CancellationToken::new(), Arc::default());
    let answer = tokio::time::timeout(
        Duration::from_secs(5),
        answer_mcp_elicitation(&deps, &call, Some(&form_params())),
    )
    .await
    .expect("the question has a time limit of its own")
    .unwrap();
    assert_eq!(answer, json!({"action": "cancel"}));
    assert!(call.failure().unwrap().contains("timeoutMs"));
    assert!(seen.lock().unwrap().as_ref().unwrap().is_cancelled());
}

#[tokio::test]
async fn guard_a_handler_that_fails_says_only_the_kind_of_error() {
    let a = Asking::new(Default::default(), |_| {
        Err(Error::msg(format!("typed {SECRET}")))
    });
    let call = a.call();
    let answer = answer_mcp_elicitation(&a.deps, &call, Some(&form_params()))
        .await
        .unwrap();
    assert_eq!(answer, json!({"action": "cancel"}));
    let failure = call.failure().unwrap();
    assert!(failure.contains("handler failed") && !failure.contains(SECRET));
    assert!(!a.logs.lock().unwrap().join("\n").contains(SECRET));
    assert!(!json!(a.events()).to_string().contains(SECRET));
}

#[tokio::test]
async fn guard_a_stop_while_the_person_is_asked_ends_the_question() {
    let handler: McpElicitationHandler = Arc::new(|_, _| Box::pin(futures::future::pending()));
    let deps = McpElicitationDeps {
        handler,
        options: resolve_mcp_elicitation_options(None),
        log: Arc::new(|_: &str, _: &str| {}),
    };
    let stop = CancellationToken::new();
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let sink = events.clone();
    let mut call = McpElicitationCall::new("s", "s__ask", stop.clone(), Arc::default());
    call.emit = Some(Arc::new(move |e: AgentEvent| {
        sink.lock().unwrap().push(serde_json::to_value(&e).unwrap())
    }));
    let stopper = stop.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        stopper.cancel();
    });
    let outcome = tokio::time::timeout(
        Duration::from_secs(5),
        answer_mcp_elicitation(&deps, &call, Some(&form_params())),
    )
    .await
    .expect("a stop ends the wait");
    assert!(matches!(outcome, Err(McpError::Aborted(_))));
    let last = events.lock().unwrap().pop().unwrap();
    assert_eq!(
        (last["action"].as_str(), last["reason"].as_str()),
        (Some("cancel"), Some("aborted"))
    );
    // Already stopped: the next question is not shown at all.
    assert!(
        answer_mcp_elicitation(&deps, &call, Some(&form_params()))
            .await
            .is_ok_and(|a| a == json!({"action": "cancel"}))
    );
}

// ── whole tool calls against the real server, in both revisions ──────────

struct Connected {
    c: ConnectedMcp,
    asked: Asked,
    logs: Arc<Mutex<Vec<String>>>,
}

async fn connect(
    mcp: &LocalMcp,
    modern: bool,
    options: Option<McpElicitationOptions>,
    answer: Option<
        Box<
            dyn Fn(&McpElicitationRequest) -> dudko_agent::Result<McpElicitationResult>
                + Send
                + Sync,
        >,
    >,
) -> Connected {
    let logs: Arc<Mutex<Vec<String>>> = Arc::default();
    let sink = logs.clone();
    let (handler, asked) = match answer {
        Some(answer) => {
            let (h, a) = handler_of(move |r| answer(r));
            (Some(h), a)
        }
        None => (None, Asked::default()),
    };
    let mut cfg = McpHttpServerConfig::new(mcp.url());
    if modern {
        cfg.protocol = McpProtocolMode::Modern;
    }
    let c = connect_mcp_http(
        IndexMap::from([("s".to_string(), cfg)]),
        ConnectMcpOptions {
            on_log: Some(Arc::new(move |_: &str, m: &str| {
                sink.lock().unwrap().push(m.to_string())
            })),
            on_elicitation: handler,
            elicitation: options,
            ..Default::default()
        },
    )
    .await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    Connected { c, asked, logs }
}

async fn call(c: &ConnectedMcp, tool: &str, cancel: CancellationToken) -> Result<Value, Error> {
    let tool = c.tools().get(&format!("s__{tool}")).cloned().unwrap();
    let ctx = ToolCallContext {
        tool_call_id: "t".into(),
        cancel,
        run: None,
    };
    tokio::time::timeout(Duration::from_secs(30), (tool.execute)(json!({}), ctx))
        .await
        .expect("the call ends")
}

fn text_of(out: &Value) -> Value {
    serde_json::from_str(out.as_str().unwrap_or_default()).unwrap_or(Value::Null)
}

fn start(modern: bool) -> LocalMcp {
    LocalMcp::start(json!({
        "protocol": if modern { "modern" } else { "legacy" },
        "elicitationTools": true,
    }))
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
async fn a_form_is_shown_answered_checked_and_sent() {
    both(|modern| async move {
        let mcp = start(modern);
        let s = connect(
            &mcp,
            modern,
            None,
            Some(Box::new(|_| {
                Ok(McpElicitationResult::Accept(Some(profile())))
            })),
        )
        .await;
        let out = call(&s.c, "elicit_form", CancellationToken::new())
            .await
            .unwrap();
        assert_eq!(text_of(&out)["action"], "accept", "modern={modern}: {out}");
        let asked = s.asked.lock().unwrap().clone();
        assert_eq!(asked.len(), 1);
        assert_eq!(
            (asked[0].server.as_str(), asked[0].tool.as_str()),
            ("s", "s__elicit_form")
        );
        assert_eq!(asked[0].mode, McpElicitationMode::Form);
        assert_eq!(asked[0].message, "Fill in the profile");
        let schema = asked[0].requested_schema.as_ref().unwrap();
        assert!(schema["properties"].get("toppings").is_some());
        // What the person typed is nowhere but in the answer to the server.
        assert!(!s.logs.lock().unwrap().join("\n").contains(SECRET));
        let rounds = mcp.state()["elicitations"].clone();
        assert!(rounds.to_string().contains(SECRET));
        s.c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_a_decline_is_a_result_not_a_failure() {
    both(|modern| async move {
        let mcp = start(modern);
        let s = connect(
            &mcp,
            modern,
            None,
            Some(Box::new(|_| Ok(McpElicitationResult::Decline))),
        )
        .await;
        let out = call(&s.c, "elicit_form", CancellationToken::new())
            .await
            .unwrap();
        assert_eq!(text_of(&out)["action"], "decline", "modern={modern}");
        s.c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_the_cap_per_call_fails_the_call_and_nothing_is_sent_again() {
    both(|modern| async move {
        let mcp = start(modern);
        let s = connect(
            &mcp,
            modern,
            Some(McpElicitationOptions {
                max_per_tool_call: NonZeroU32::new(1),
                ..Default::default()
            }),
            Some(Box::new(|r| {
                Ok(McpElicitationResult::Accept(Some(
                    if r.message == "Who is it?" {
                        json!({"name": "Ann"})
                    } else {
                        json!({"color": "red"})
                    },
                )))
            })),
        )
        .await;
        let err = call(&s.c, "elicit_twice", CancellationToken::new())
            .await
            .unwrap_err();
        assert!(err.to_string().contains("maxPerToolCall"), "{err}");
        assert_eq!(s.asked.lock().unwrap().len(), 1);
        s.c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_an_invalid_answer_never_reaches_the_server() {
    both(|modern| async move {
        let mcp = start(modern);
        let before = mcp.state()["elicitations"].as_array().unwrap().len();
        let s = connect(
            &mcp,
            modern,
            None,
            Some(Box::new(|_| {
                let mut answer = profile();
                answer["extra"] = json!("x");
                Ok(McpElicitationResult::Accept(Some(answer)))
            })),
        )
        .await;
        let err = call(&s.c, "elicit_form", CancellationToken::new())
            .await
            .unwrap_err();
        assert!(err.to_string().contains("did not fit the form"), "{err}");
        assert!(!err.to_string().contains(SECRET));
        let rounds: Vec<Value> = mcp.state()["elicitations"]
            .as_array()
            .unwrap()
            .iter()
            .skip(before)
            .cloned()
            .collect();
        assert!(!json!(rounds).to_string().contains(SECRET));
        s.c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_no_answer_in_time_fails_the_call() {
    both(|modern| async move {
        let mcp = start(modern);
        let (handler, _) = (
            Arc::new(|_: McpElicitationRequest, _: CancellationToken| {
                Box::pin(futures::future::pending())
                    as futures::future::BoxFuture<
                        'static,
                        dudko_agent::Result<McpElicitationResult>,
                    >
            }) as McpElicitationHandler,
            (),
        );
        let mut cfg = McpHttpServerConfig::new(mcp.url());
        if modern {
            cfg.protocol = McpProtocolMode::Modern;
        }
        let c = connect_mcp_http(
            IndexMap::from([("s".to_string(), cfg)]),
            ConnectMcpOptions {
                on_elicitation: Some(handler),
                elicitation: Some(McpElicitationOptions {
                    timeout_ms: Some(200),
                    ..Default::default()
                }),
                ..Default::default()
            },
        )
        .await;
        let err = call(&c, "elicit_form", CancellationToken::new())
            .await
            .unwrap_err();
        assert!(err.to_string().contains("timeoutMs"), "{err}");
        c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_url_mode_is_not_offered_unless_asked_for() {
    both(|modern| async move {
        let mcp = start(modern);
        let s = connect(
            &mcp,
            modern,
            None,
            Some(Box::new(|_| Ok(McpElicitationResult::Accept(None)))),
        )
        .await;
        // Only the form is declared, so the server sends no link: the call fails.
        assert!(
            call(&s.c, "elicit_url", CancellationToken::new())
                .await
                .is_err()
        );
        assert!(s.asked.lock().unwrap().is_empty());
        assert!(
            !mcp.state()["elicitations"]
                .to_string()
                .contains("\"url\":{}")
        );
        s.c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_a_link_is_handed_to_the_host_and_never_opened_here() {
    both(|modern| async move {
        let mcp = start(modern);
        let s = connect(
            &mcp,
            modern,
            Some(McpElicitationOptions {
                url: true,
                ..Default::default()
            }),
            Some(Box::new(|_| Ok(McpElicitationResult::Decline))),
        )
        .await;
        let out = call(&s.c, "elicit_url", CancellationToken::new())
            .await
            .unwrap();
        assert_eq!(text_of(&out)["action"], "decline", "modern={modern}");
        let asked = s.asked.lock().unwrap().clone();
        assert_eq!(asked[0].mode, McpElicitationMode::Url);
        let url = asked[0].url.clone().unwrap();
        assert!(url.starts_with("http://127.0.0.1:"), "{url}");
        assert!(asked[0].requested_schema.is_none());
        // Nothing here fetched the page: the server saw no request for it.
        let path = url::Url::parse(&url).unwrap().path().to_string();
        let fetched = mcp.state()["requests"]
            .as_array()
            .map(|r| r.iter().any(|r| r.to_string().contains(&path)))
            .unwrap_or(false);
        assert!(!fetched, "the client opened the link");
        s.c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_a_stop_while_the_person_is_asked_ends_the_call_with_the_stop() {
    both(|modern| async move {
        let mcp = start(modern);
        let stop = CancellationToken::new();
        let stopper = stop.clone();
        let handler: McpElicitationHandler = Arc::new(move |_, _| {
            let stopper = stopper.clone();
            Box::pin(async move {
                tokio::time::sleep(Duration::from_millis(100)).await;
                stopper.cancel();
                futures::future::pending().await
            })
        });
        let mut cfg = McpHttpServerConfig::new(mcp.url());
        if modern {
            cfg.protocol = McpProtocolMode::Modern;
        }
        let c = connect_mcp_http(
            IndexMap::from([("s".to_string(), cfg)]),
            ConnectMcpOptions {
                on_elicitation: Some(handler),
                ..Default::default()
            },
        )
        .await;
        let err = call(&c, "elicit_form", stop).await.unwrap_err();
        assert!(err.is_abort(), "modern={modern}: {err}");
        c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_without_a_handler_nothing_is_declared_and_nobody_is_asked() {
    both(|modern| async move {
        let mcp = start(modern);
        let s = connect(&mcp, modern, None, None).await;
        if !modern {
            let declared = mcp.state()["initializeCapabilities"]
                .as_array()
                .and_then(|c| c.last().cloned())
                .unwrap();
            assert!(declared.get("elicitation").is_none(), "{declared}");
        }
        let err = call(&s.c, "elicit_form", CancellationToken::new())
            .await
            .unwrap_err();
        // The server cannot ask a client that declared nothing: the call fails, saying so.
        assert!(!err.to_string().is_empty());
        assert!(s.asked.lock().unwrap().is_empty());
        s.c.close().await;
    })
    .await;
}

#[tokio::test]
async fn guard_with_a_handler_the_capability_is_declared() {
    let mcp = start(false);
    let s = connect(
        &mcp,
        false,
        None,
        Some(Box::new(|_| Ok(McpElicitationResult::Decline))),
    )
    .await;
    let declared = mcp.state()["initializeCapabilities"]
        .as_array()
        .and_then(|c| c.last().cloned())
        .unwrap();
    assert_eq!(declared["elicitation"], json!({"form": {}}));
    s.c.close().await;
}

// ── inside a run ─────────────────────────────────────────────────────────

#[tokio::test]
async fn a_run_shows_the_question_in_its_events_with_the_step_and_never_the_answer() {
    let mcp = start(true);
    let s = connect(
        &mcp,
        true,
        None,
        Some(Box::new(|_| {
            Ok(McpElicitationResult::Accept(Some(profile())))
        })),
    )
    .await;
    let model = common::serve_with(|_, seen| {
        let results = seen.body["messages"]
            .as_array()
            .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
            .unwrap_or(0);
        if common::system_of(seen).contains("You are the EXECUTOR") && results == 0 {
            common::openai_tool_call("s__elicit_form", json!({}))
        } else if seen.body["stream"] == json!(true) {
            common::openai_text("done")
        } else {
            common::openai_json("done")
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
    config.tools = s.c.tools();
    let agent = create_agent(config).await.unwrap();
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let sink = events.clone();
    let result = agent
        .run(
            "ask me",
            RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    sink.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(result.applied, 1, "{}", result.final_text);
    let events = events.lock().unwrap().clone();
    let of = |kind: &str| -> Vec<Value> {
        events
            .iter()
            .filter(|e| e["type"] == kind)
            .cloned()
            .collect()
    };
    let requested = of("mcp.elicitation-requested");
    let answered = of("mcp.elicitation-answered");
    assert_eq!((requested.len(), answered.len()), (1, 1));
    assert_eq!(requested[0]["tool"], "s__elicit_form");
    assert!(requested[0]["step"]["id"].is_string(), "{}", requested[0]);
    assert_eq!(answered[0]["fields"], json!(["name", "email"]));
    // The question's events are the run's: what was typed is in none of them but the tool's own
    // result, which the server chose to echo.
    for e in requested.iter().chain(&answered) {
        assert!(!e.to_string().contains(SECRET));
    }
    assert_eq!(
        s.asked.lock().unwrap()[0].run_id.as_deref(),
        Some(result.run_id.as_str())
    );
    s.c.close().await;
}

// ── a 2026-07-28 server that keeps asking (a hand-made one) ──────────────

/// A 2026-07-28 server with one tool whose every call is answered by `result`.
async fn asking_server(result: Value) -> mcp_support::Fake {
    mcp_support::fake_mcp(move |msg, _| {
        Some(match msg["method"].as_str() {
            Some("server/discover") => json!({
                "supportedVersions": ["2026-07-28"],
                "capabilities": {"tools": {}},
            }),
            Some("tools/list") => {
                json!({"tools": [{"name": "ask", "inputSchema": {"type": "object"}}]})
            }
            _ => result.clone(),
        })
    })
    .await
}

async fn connect_fake(server: &mcp_support::Fake) -> (ConnectedMcp, Asked) {
    let (handler, asked) = handler_of(|_| Ok(McpElicitationResult::Decline));
    let mut cfg = McpHttpServerConfig::new(format!("{}/mcp", server.url));
    cfg.protocol = McpProtocolMode::Modern;
    let c = connect_mcp_http(
        IndexMap::from([("s".to_string(), cfg)]),
        ConnectMcpOptions {
            on_elicitation: Some(handler),
            ..Default::default()
        },
    )
    .await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    (c, asked)
}

fn calls_of(server: &mcp_support::Fake) -> usize {
    server
        .requests()
        .iter()
        .filter(|r| r.json()["method"] == "tools/call")
        .count()
}

#[tokio::test]
async fn guard_a_server_that_keeps_asking_for_input_is_cut_off_after_the_rounds() {
    // No question, only a state to send back: the call would go round for ever.
    let server = asking_server(json!({"resultType": "input_required", "requestState": "s"})).await;
    let (c, asked) = connect_fake(&server).await;
    let err = call(&c, "ask", CancellationToken::new()).await.unwrap_err();
    assert!(
        err.to_string()
            .contains("still asked for input after 10 rounds"),
        "{err}"
    );
    // The first request and ten answers, and not one more.
    assert_eq!(calls_of(&server), 1 + MCP_INPUT_REQUIRED_MAX_ROUNDS);
    assert!(asked.lock().unwrap().is_empty());
    c.close().await;
}

#[tokio::test]
async fn guard_an_input_request_that_is_not_an_elicitation_fails_the_call_unasked() {
    let server = asking_server(json!({
        "resultType": "input_required",
        "inputRequests": {
            "a": {"method": "elicitation/create", "params": form_params()},
            "b": {"method": "sampling/createMessage", "params": {"messages": []}},
        },
    }))
    .await;
    let (c, asked) = connect_fake(&server).await;
    let err = call(&c, "ask", CancellationToken::new()).await.unwrap_err();
    assert!(err.to_string().contains("sampling/createMessage"), "{err}");
    // Nobody was asked the question that came with it, and nothing was sent again.
    assert!(asked.lock().unwrap().is_empty());
    assert_eq!(calls_of(&server), 1);
    c.close().await;

    // Neither a question nor a state: nothing to answer with.
    let empty = asking_server(json!({"resultType": "input_required"})).await;
    let (c, _) = connect_fake(&empty).await;
    assert!(call(&c, "ask", CancellationToken::new()).await.is_err());
    assert_eq!(calls_of(&empty), 1);
    c.close().await;
}
