//! A decision model given as a provider spec (`config.decision_model_spec`, the Node core's
//! `decision-provider.ts` / `decision-logprobs.ts`, the Dart port's `decision_provider.dart`):
//! the Decisions APIs and an OpenAI-compatible server's logprobs, each behind a guarded post, and
//! a pipeline node's route decided by the node's decision model. Real sockets on loopback, no
//! keys (the "key" here is built at run time and goes to a loopback server only).

mod common;

use common::{Reply, Seen, openai_json, openai_text, serve_with, system_of};
use dudko_agent::decision::*;
use dudko_agent::decision_logprobs::*;
use dudko_agent::decision_provider::*;
use dudko_agent::pipeline::{PipelineOptions, PipelineRunOptions, create_pipeline};
use dudko_agent::providers::registry::MapCredentialStore;
use dudko_agent::tools::safe_fetch::{EgressPolicy, EgressProtocol};
use dudko_agent::{
    AgentConfig, AgentEvent, Error, NodeTag, Planning, ProviderModelSpec, Synthesize, ToolMode,
    create_agent,
};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;
use url::Url;

fn question() -> DecisionQuestion {
    DecisionQuestion {
        id: "replan".into(),
        prompt: "What next?".into(),
        options: vec![
            DecisionOption::new("continue", Some("Go on.")),
            DecisionOption::new("finish", None),
        ],
        context: Some("ctx".into()),
    }
}

// A key-shaped value made at run time: no key is ever written in a test.
fn key() -> String {
    format!("sk-{}", "test".repeat(2))
}

fn logprobs_answer(letters: &[(&str, f64)]) -> Value {
    let top: Vec<Value> = letters
        .iter()
        .map(|(t, l)| json!({"token": t, "logprob": l}))
        .collect();
    json!({
        "choices": [{"logprobs": {"content": [{
            "token": letters[0].0, "logprob": letters[0].1, "top_logprobs": top,
        }]}}],
        "usage": {"prompt_tokens": 30, "completion_tokens": 1},
    })
}

fn local_spec(provider: &str, base: &str) -> DecisionModelSpec {
    DecisionModelSpec {
        base_url: Some(base.to_string()),
        api_key: Some(key()),
        allow_private_network: true,
        ..DecisionModelSpec::new(provider, "decider-1")
    }
}

async fn resolve(spec: &DecisionModelSpec) -> Arc<dyn DecisionModel> {
    resolve_decision_model(spec, None).await.unwrap()
}

fn config_error(r: Result<Arc<dyn DecisionModel>, Error>) -> String {
    match r {
        Err(Error::Config(m)) => m,
        Err(other) => panic!("not a configuration error: {other}"),
        Ok(_) => panic!("accepted"),
    }
}

async fn ask(model: &Arc<dyn DecisionModel>) -> DecisionOutcome {
    ask_decision_model(&**model, &question(), None, None)
        .await
        .unwrap()
}

// ── the requests and the answers ─────────────────────────────────────────────

#[tokio::test]
async fn each_decisions_api_gets_its_documented_request_and_its_answer_is_read() {
    for provider in ["google", "openai", "openrouter", "typesafe"] {
        let p = provider.to_string();
        let server = serve_with(move |_, _| {
            if p == "openai" {
                Reply::json(
                    200,
                    json!({
                        "answers": [{
                            "type": "choice", "name": "decision", "choice": "finish",
                            "probabilities": [
                                {"value": "finish", "probability": 0.93},
                                {"value": "continue", "probability": 0.07},
                            ],
                        }],
                        "usage": {"input_tokens": 12, "output_tokens": 1},
                    }),
                )
            } else {
                Reply::json(
                    200,
                    json!({
                        "answers": {"decision": {
                            "type": "choice", "choice": "finish",
                            "probabilities": {"finish": 0.93, "continue": 0.07},
                        }},
                        "usage": if p == "google" {
                            json!({"total_input_tokens": 12, "total_output_tokens": 1})
                        } else {
                            json!({"input_tokens": 12, "output_tokens": 1})
                        },
                    }),
                )
            }
        })
        .await;
        let store = MapCredentialStore(HashMap::from([("k".to_string(), key())]));
        let spec = DecisionModelSpec {
            base_url: Some(format!("{}/api", server.url)),
            credential_ref: Some("k".into()),
            allow_private_network: true,
            ..DecisionModelSpec::new(provider, "decider-1")
        };
        let m = resolve_decision_model(&spec, Some(&store)).await.unwrap();
        assert_eq!(m.name().as_deref(), Some(&*format!("{provider}:decider-1")));
        let a = m
            .decide(&question(), CancellationToken::new())
            .await
            .unwrap();
        assert_eq!((a.choice, a.confidence), (json!("finish"), json!(0.93)));
        assert_eq!(a.usage.unwrap().input_tokens, Some(12), "{provider}");
        let sent = server.requests();
        assert_eq!(sent.len(), 1);
        // TypeSafe's Jev answers at its own path.
        let path = if provider == "typesafe" {
            "/api/systemone"
        } else {
            "/api/decisions"
        };
        assert_eq!(sent[0].path, path);
        let body = &sent[0].body;
        assert_eq!(body["model"], "decider-1");
        match provider {
            "google" => {
                assert_eq!(sent[0].header("x-goog-api-key"), Some(&*key()));
                assert_eq!(sent[0].header("authorization"), None);
                assert_eq!(body["input"], json!([{"type": "text", "text": "ctx"}]));
                assert_eq!(
                    body["questions"]["decision"],
                    json!({
                        "type": "choice", "instructions": "What next?",
                        "criteria": {"continue": "Go on.", "finish": "finish"},
                    })
                );
            }
            "openai" => {
                assert_eq!(
                    sent[0].header("authorization"),
                    Some(&*format!("Bearer {}", key()))
                );
                assert_eq!(
                    body["questions"],
                    json!([{
                        "type": "choice", "name": "decision", "instructions": "What next?",
                        "choices": [
                            {"value": "continue", "description": "Go on."},
                            {"value": "finish", "description": "finish"},
                        ],
                    }])
                );
            }
            "typesafe" => {
                assert_eq!(
                    sent[0].header("authorization"),
                    Some(&*format!("Bearer {}", key()))
                );
                // The state as one string, the question by its key, the criteria by option.
                assert_eq!(body["state"], json!("ctx"));
                assert_eq!(
                    body["questions"],
                    json!({"decision": {
                        "type": "choice", "instructions": "What next?",
                        "criteria": {"continue": "Go on.", "finish": "finish"},
                    }})
                );
            }
            _ => {
                assert_eq!(
                    sent[0].header("authorization"),
                    Some(&*format!("Bearer {}", key()))
                );
                assert_eq!(body["state"], json!([{"type": "text", "text": "ctx"}]));
            }
        }
    }
}

#[tokio::test]
async fn an_api_error_and_an_answer_that_is_not_json_fall_back() {
    let server = serve_with(|i, _| match i {
        0 => Reply::json(429, json!({"error": {"message": "slow down"}})),
        _ => Reply {
            content_type: "text/plain".into(),
            body: "not json".into(),
            ..Reply::json(200, Value::Null)
        },
    })
    .await;
    let m = resolve(&local_spec("google", &server.url)).await;
    let o = ask(&m).await;
    assert_eq!(o.reason.as_deref(), Some("error"));
    assert_eq!(
        o.error.as_deref(),
        Some("decisionModel: google answered 429: slow down")
    );
    let o = ask(&m).await;
    assert_eq!(
        o.error.as_deref(),
        Some("decisionModel: google did not answer JSON")
    );
}

#[tokio::test]
async fn guard_an_answer_without_a_probability_is_never_used() {
    let server = serve_with(|_, _| {
        Reply::json(
            200,
            json!({"answers": {"decision": {"type": "choice", "choice": "finish", "probabilities": {}}}}),
        )
    })
    .await;
    let m = resolve(&local_spec("openrouter", &server.url)).await;
    let o = ask(&m).await;
    assert!(!o.accepted);
    assert_eq!(o.reason.as_deref(), Some("low-confidence"));
    assert_eq!(o.confidence, Some(0.0));
}

// ── the logprobs model ───────────────────────────────────────────────────────

#[test]
fn a_lettered_question_and_its_letters_renormalised() {
    assert_eq!(
        logprobs_decision_prompt(&question()),
        "<context>\nctx\n</context>\n\nQuestion: What next?\n\nOptions:\nA. continue: Go on.\nB. finish\n\nAnswer with one letter (A, B) and nothing else."
    );
    let d = logprobs_distribution(
        &[
            TopLogprob::new("B", -0.1),
            TopLogprob::new("B", -0.1),
            TopLogprob::new(" A", -3.0),
            TopLogprob::new("A.", -3.0),
            TopLogprob::new("Z", -0.01),
            TopLogprob::new("hello", -0.01),
        ],
        2,
    )
    .unwrap();
    let get = |l: char| d.iter().find(|(x, _)| *x == l).unwrap().1;
    assert_eq!(d.len(), 2);
    assert!((get('A') + get('B') - 1.0).abs() < 1e-9);
    assert!(get('B') > 0.8);
    assert_eq!(
        logprobs_distribution(&[TopLogprob::new("x", -1.0)], 2),
        None
    );
}

#[tokio::test]
async fn guard_a_server_without_logprobs_is_said_so_and_never_asked_again() {
    let with = Arc::new(Mutex::new(true));
    let w = with.clone();
    let server = serve_with(move |_, _| {
        if *w.lock().unwrap() {
            Reply::json(200, logprobs_answer(&[("B", -0.05), ("A", -3.0)]))
        } else {
            Reply::json(200, json!({"choices": []}))
        }
    })
    .await;
    let spec = DecisionModelSpec {
        api_key: None,
        ..local_spec("openai-compatible", &format!("{}/v1/", server.url))
    };
    let m = resolve(&spec).await;
    let a = m
        .decide(&question(), CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(a.choice, json!("finish"));
    assert!(a.confidence.as_f64().unwrap() > 0.9);
    assert_eq!(a.usage.unwrap().input_tokens, Some(30));
    let sent = server.requests();
    assert_eq!(sent[0].path, "/v1/chat/completions");
    assert_eq!(sent[0].header("authorization"), None, "no key, no header");
    let body = &sent[0].body;
    assert_eq!(
        (
            &body["max_tokens"],
            &body["logprobs"],
            &body["top_logprobs"]
        ),
        (&json!(1), &json!(true), &json!(20))
    );
    assert_eq!(body["messages"][0]["content"], LOGPROBS_DECISION_SYSTEM);
    *with.lock().unwrap() = false;
    let err = m
        .decide(&question(), CancellationToken::new())
        .await
        .unwrap_err();
    assert!(err.to_string().contains("without logprobs"), "{err}");
    assert!(
        m.decide(&question(), CancellationToken::new())
            .await
            .is_err()
    );
    assert_eq!(server.requests().len(), 2, "not asked again");
}

#[tokio::test]
async fn guard_a_lettered_question_takes_two_to_twenty_six_options_and_none_is_sent_otherwise() {
    let server = serve_with(|_, _| Reply::json(200, logprobs_answer(&[("A", -0.01)]))).await;
    let m = resolve(&local_spec(
        "openai-compatible",
        &format!("{}/v1", server.url),
    ))
    .await;
    for count in [1usize, 27] {
        let q = DecisionQuestion {
            options: (0..count)
                .map(|i| DecisionOption::new(format!("o{i}"), None))
                .collect(),
            ..question()
        };
        let err = m.decide(&q, CancellationToken::new()).await.unwrap_err();
        assert!(err.to_string().contains("2 to 26 options"), "{err}");
    }
    assert!(server.requests().is_empty());
    // The legacy completions shape is read too.
    let legacy = serve_with(|_, _| {
        Reply::json(
            200,
            json!({"choices": [{"logprobs": {"top_logprobs": [{"B": -0.01, "A": -5.0}]}}]}),
        )
    })
    .await;
    let m = resolve(&local_spec(
        "openai-compatible",
        &format!("{}/v1", legacy.url),
    ))
    .await;
    let o = ask(&m).await;
    assert_eq!((o.accepted, o.choice.as_deref()), (true, Some("finish")));
}

// ── the spec's checks ────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_a_spec_that_cannot_work_is_refused_at_create_agent() {
    let k = key();
    let spec = |p: &str, m: &str| DecisionModelSpec::new(p, m);
    let cases: Vec<(DecisionModelSpec, &str)> = vec![
        (
            DecisionModelSpec {
                api_key: Some(k.clone()),
                ..spec("anthropic", "claude-haiku")
            },
            "unknown provider",
        ),
        (
            DecisionModelSpec {
                api_key: Some(k.clone()),
                ..spec("openai", "")
            },
            "`model` is required",
        ),
        (spec("openai-compatible", "m"), "needs a baseURL"),
        (spec("google", "gemini-decision-1"), "needs an apiKey"),
        (
            DecisionModelSpec {
                api_key: Some(k.clone()),
                base_url: Some("ftp://x.example".into()),
                ..spec("openai", "m")
            },
            "http(s)",
        ),
        (
            DecisionModelSpec {
                api_key: Some(k.clone()),
                base_url: Some("nope".into()),
                ..spec("openai", "m")
            },
            "not a URL",
        ),
        (
            DecisionModelSpec {
                credential_ref: Some("k".into()),
                ..spec("google", "m")
            },
            "no CredentialStore",
        ),
    ];
    for (s, expected) in cases {
        let message = config_error(resolve_decision_model(&s, None).await);
        assert!(message.contains(expected), "{message} / {expected}");
    }
    let store = MapCredentialStore(HashMap::new());
    let s = DecisionModelSpec {
        credential_ref: Some("k".into()),
        ..spec("google", "m")
    };
    let message = config_error(resolve_decision_model(&s, Some(&store)).await);
    assert!(message.contains("no API key found"), "{message}");

    // createAgent: the spec is checked there, and a model and a spec are not both given.
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "m")
            .base_url("http://127.0.0.1:9/v1")
            .api_key("x"),
    );
    config.decision_model_spec = Some(spec("google", "gemini-decision-1"));
    let err = create_agent(config.clone()).await.err().unwrap();
    assert!(
        matches!(&err, Error::Config(m) if m.contains("needs an apiKey")),
        "{err}"
    );
    config.decision_model_spec = Some(DecisionModelSpec {
        api_key: Some(k.clone()),
        ..spec("google", "gemini-decision-1")
    });
    config.decision_model = Some(Arc::new(FunctionDecisionModel::new(None, |_, _| async {
        Ok(DecisionAnswer::default())
    })));
    let err = create_agent(config).await.err().unwrap();
    assert!(
        matches!(&err, Error::Config(m) if m.contains("not both")),
        "{err}"
    );
}

#[test]
fn guard_a_spec_prints_neither_its_key_nor_its_headers() {
    let spec = DecisionModelSpec {
        api_key: Some(key()),
        headers: vec![("x-gateway".into(), format!("gw-{}", key()))],
        ..DecisionModelSpec::new("openai", "m")
    };
    let shown = format!("{spec:?}");
    assert!(!shown.contains(&key()), "{shown}");
    assert!(shown.contains("openai"));
}

#[test]
fn a_decision_model_in_one_line() {
    let s = parse_decision_model_spec(" google:gemini-decision-1 ").unwrap();
    assert_eq!(
        (s.provider_type.as_str(), s.model.as_str()),
        ("google", "gemini-decision-1")
    );
    let s = parse_decision_model_spec("typesafe:jev-latest").unwrap();
    assert_eq!(
        (s.provider_type.as_str(), s.model.as_str()),
        ("typesafe", "jev-latest")
    );
    let s = parse_decision_model_spec("openai-compatible:http://127.0.0.1:8080/v1#small").unwrap();
    assert_eq!(
        (s.model.as_str(), s.base_url.as_deref()),
        ("small", Some("http://127.0.0.1:8080/v1"))
    );
    for bad in [
        "anthropic:x",
        "google:",
        "nope",
        "openai-compatible:small",
        "openai-compatible:ftp://x#m",
    ] {
        assert!(parse_decision_model_spec(bad).is_err(), "{bad}");
    }
}

// ── the guarded post ─────────────────────────────────────────────────────────

#[test]
fn guard_each_api_by_its_exact_host_scheme_and_port_post_only_no_redirect() {
    let policy = |p: &str, base: Option<&str>| {
        decision_egress_policy(&DecisionModelSpec {
            api_key: Some(key()),
            base_url: base.map(str::to_string),
            ..DecisionModelSpec::new(p, "m")
        })
        .unwrap()
    };
    let check = |got: EgressPolicy, host: &str, protocol: EgressProtocol, port: u16| {
        assert_eq!(got.allow, vec![host.to_string()]);
        assert!(got.deny.is_empty());
        assert_eq!(got.protocols, vec![protocol]);
        assert_eq!(got.ports, vec![port]);
        assert_eq!(got.methods, vec!["POST".to_string()]);
        assert!(!got.allow_private_network);
        assert_eq!(got.max_redirects, Some(0));
        assert_eq!(got.max_response_bytes, Some(1_000_000));
        assert_eq!(got.timeout_ms, Some(15_000));
    };
    check(
        policy("google", None),
        "generativelanguage.googleapis.com",
        EgressProtocol::Https,
        443,
    );
    check(
        policy("openai", None),
        "api.openai.com",
        EgressProtocol::Https,
        443,
    );
    check(
        policy("openrouter", None),
        "openrouter.ai",
        EgressProtocol::Https,
        443,
    );
    check(
        policy("typesafe", None),
        "api.typesafe.ai",
        EgressProtocol::Https,
        443,
    );
    check(
        policy("openai-compatible", Some("http://10.0.0.5:8080/v1")),
        "10.0.0.5",
        EgressProtocol::Http,
        8080,
    );
}

#[tokio::test]
async fn guard_the_post_reaches_the_apis_origin_and_nothing_else() {
    let server = serve_with(|_, _| Reply::json(200, json!({"ok": true}))).await;
    let base = Url::parse(&format!("{}/v1", server.url)).unwrap();
    let port = base.port().unwrap();
    let post = DecisionPost::new(&decision_egress_policy_for(&base, true));
    let send = |url: String| {
        let post = post.clone();
        async move {
            post.post(&url, vec![], "{}".into(), CancellationToken::new())
                .await
        }
    };
    assert_eq!(send(format!("{}/v1/x", server.url)).await.unwrap().0, 200);
    for (url, why) in [
        (
            format!("http://localhost:{port}/v1/x"),
            "not on the allow list",
        ),
        (
            format!("https://127.0.0.1:{port}/v1/x"),
            "https is not allowed",
        ),
        (
            "http://127.0.0.1:1/v1/x".to_string(),
            "port 1 is not allowed",
        ),
    ] {
        let err = send(url.clone()).await.unwrap_err().to_string();
        assert!(err.contains("egress denied"), "{url}: {err}");
        assert!(err.contains(why), "{url}: {err}");
    }
    assert_eq!(server.requests().len(), 1, "only the allowed post arrived");
}

#[tokio::test]
async fn guard_a_redirect_is_never_followed() {
    let elsewhere = serve_with(|_, _| Reply::json(200, logprobs_answer(&[("A", -0.01)]))).await;
    let target = format!("{}/v1/chat/completions", elsewhere.url);
    let api =
        serve_with(move |_, _| Reply::json(307, Value::Null).header("location", &target)).await;
    for provider in ["openai-compatible", "openai"] {
        let m = resolve(&local_spec(provider, &format!("{}/v1", api.url))).await;
        let o = ask(&m).await;
        assert_eq!(o.reason.as_deref(), Some("error"), "{provider}");
        assert!(o.error.unwrap().contains("redirect"), "{provider}");
    }
    assert_eq!(api.requests().len(), 2);
    assert!(
        elsewhere.requests().is_empty(),
        "the redirect target was never asked"
    );
}

#[tokio::test]
async fn guard_a_private_address_needs_the_switch() {
    let server = serve_with(|_, _| Reply::json(200, logprobs_answer(&[("A", -0.01)]))).await;
    for provider in ["openai-compatible", "openrouter"] {
        let spec = DecisionModelSpec {
            allow_private_network: false,
            ..local_spec(provider, &format!("{}/v1", server.url))
        };
        let o = ask(&resolve(&spec).await).await;
        assert_eq!(o.reason.as_deref(), Some("error"));
        assert!(o.error.unwrap().contains("egress denied"));
    }
    assert!(server.requests().is_empty(), "nothing reached the server");
}

#[tokio::test]
async fn guard_the_answer_is_bounded_in_size_and_time() {
    // The spec's own bound: an answer bigger than an answer is refused.
    let mut padded = logprobs_answer(&[("A", -0.01)]);
    padded["padding"] = json!("x".repeat(1_100_000));
    let big = serve_with(move |_, _| Reply::json(200, padded.clone())).await;
    let m = resolve(&local_spec("openai-compatible", &format!("{}/v1", big.url))).await;
    let o = ask(&m).await;
    assert_eq!(o.reason.as_deref(), Some("error"));
    assert_eq!(big.requests().len(), 1);

    // The post's bounds, small: the size and the time.
    let server = serve_with(|_, seen: &Seen| match seen.path.as_str() {
        "/big" => Reply::json(200, json!("x".repeat(2000))),
        _ => Reply::hang(),
    })
    .await;
    let base = Url::parse(&server.url).unwrap();
    let post = DecisionPost::new(&EgressPolicy {
        max_response_bytes: Some(1000),
        timeout_ms: Some(300),
        ..decision_egress_policy_for(&base, true)
    });
    let err = post
        .post(
            &format!("{}/big", server.url),
            vec![],
            "{}".into(),
            CancellationToken::new(),
        )
        .await
        .unwrap_err();
    assert!(err.to_string().contains("1000"), "{err}");
    let started = std::time::Instant::now();
    let err = post
        .post(
            &format!("{}/slow", server.url),
            vec![],
            "{}".into(),
            CancellationToken::new(),
        )
        .await
        .unwrap_err();
    assert!(
        started.elapsed() < std::time::Duration::from_secs(5),
        "{err}"
    );
    // The caller's stop is a stop.
    let cancel = CancellationToken::new();
    let c = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        c.cancel();
    });
    let err = DecisionPost::new(&decision_egress_policy_for(&base, true))
        .post(&format!("{}/slow", server.url), vec![], "{}".into(), cancel)
        .await
        .unwrap_err();
    assert!(matches!(err, Error::Aborted(_)), "{err}");
}

// ── a pipeline node's route ──────────────────────────────────────────────────

fn review() -> Value {
    json!({
        "version": 1,
        "entry": "critic",
        "nodes": [
            {"id": "critic", "routes": [
                {"label": "approved", "description": "the work is good"},
                {"label": "rejected"},
            ]},
            {"id": "ship"},
            {"id": "fix"},
        ],
        "edges": [
            {"from": "critic", "to": "ship", "when": {"kind": "route", "label": "approved"}},
            {"from": "critic", "to": "fix", "when": {"kind": "route", "label": "rejected"}},
        ],
    })
}

async fn route_run(
    decision_model: Option<Arc<dyn DecisionModel>>,
    decision: Option<DecisionConfig>,
    definition: Value,
) -> (Vec<Seen>, Vec<(Value, Option<NodeTag>)>, Value) {
    let server = serve_with(move |_, seen: &Seen| {
        if system_of(seen).contains("You are the Router") {
            openai_json(&json!({"route": "rejected", "reason": "router"}).to_string())
        } else {
            openai_text("ok")
        }
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.planning = Planning::Off;
    config.synthesize = Synthesize::Auto;
    config.decision_model = decision_model;
    config.decision = decision;
    let pipeline = create_pipeline(
        &definition,
        PipelineOptions {
            resolve_node: Some(Arc::new(move |_| Ok(config.clone()))),
            ..Default::default()
        },
    )
    .unwrap();
    let events: Arc<Mutex<Vec<(Value, Option<NodeTag>)>>> = Arc::default();
    let log = events.clone();
    let options = PipelineRunOptions {
        on_event: Some(Arc::new(move |e: &AgentEvent, tag: Option<&NodeTag>| {
            log.lock()
                .unwrap()
                .push((serde_json::to_value(e).unwrap(), tag.cloned()))
        })),
        ..Default::default()
    };
    let result = pipeline.run("x", options).await.unwrap();
    let finished = events
        .lock()
        .unwrap()
        .iter()
        .find(|(e, _)| e["type"] == "pipeline.node.finished" && e["nodeId"] == "critic")
        .map(|(e, _)| e.clone())
        .unwrap();
    let _ = result;
    let events = events.lock().unwrap().clone();
    (server.requests(), events, finished)
}

fn routing(asked: Arc<Mutex<Vec<DecisionQuestion>>>, confidence: f64) -> Arc<dyn DecisionModel> {
    Arc::new(FunctionDecisionModel::new(Some("tiny"), move |q, _| {
        asked.lock().unwrap().push(q);
        async move {
            Ok(DecisionAnswer {
                choice: json!("approved"),
                confidence: json!(confidence),
                usage: Some(DecisionUsage {
                    input_tokens: Some(7),
                    output_tokens: Some(1),
                }),
            })
        }
    }))
}

fn routers(requests: &[Seen]) -> usize {
    requests
        .iter()
        .filter(|r| system_of(r).contains("You are the Router"))
        .count()
}

#[tokio::test]
async fn guard_a_confident_decision_model_decides_the_route() {
    let asked: Arc<Mutex<Vec<DecisionQuestion>>> = Arc::default();
    let (requests, events, finished) =
        route_run(Some(routing(asked.clone(), 0.95)), None, review()).await;
    assert_eq!(finished["route"], "approved");
    assert_eq!(routers(&requests), 0, "no route call");
    let q = asked.lock().unwrap()[0].clone();
    assert_eq!(q.id, "route");
    assert_eq!(
        q.options,
        vec![
            DecisionOption::new("approved", Some("the work is good")),
            DecisionOption::new("rejected", None),
        ]
    );
    let (decision, tag) = events
        .iter()
        .find(|(e, _)| e["type"] == "decision")
        .unwrap();
    assert_eq!(
        (&decision["point"], &decision["accepted"]),
        (&json!("route"), &json!(true))
    );
    assert_eq!(tag.as_ref().unwrap().node_id, "critic");
    assert!(events.iter().any(|(e, _)| e["type"] == "usage"
        && e["phase"] == "decision"
        && e["usage"]["decisionCalls"] == 1));
    assert_eq!(finished["usage"]["decisionCalls"], 1);
}

#[tokio::test]
async fn guard_an_unsure_decision_model_leaves_the_route_to_the_route_call() {
    let asked: Arc<Mutex<Vec<DecisionQuestion>>> = Arc::default();
    let (requests, events, finished) =
        route_run(Some(routing(asked.clone(), 0.5)), None, review()).await;
    assert_eq!(asked.lock().unwrap().len(), 1);
    assert_eq!(finished["route"], "rejected", "the router's answer");
    assert_eq!(routers(&requests), 1);
    let (decision, _) = events
        .iter()
        .find(|(e, _)| e["type"] == "decision")
        .unwrap();
    assert_eq!(decision["reason"], "low-confidence");
    // Both calls are counted.
    assert_eq!(finished["usage"]["decisionCalls"], 1);
}

#[tokio::test]
async fn guard_the_route_question_is_not_asked_when_switched_off_or_with_one_route() {
    let asked: Arc<Mutex<Vec<DecisionQuestion>>> = Arc::default();
    let off = DecisionConfig {
        route: Some(false),
        ..Default::default()
    };
    let (requests, events, finished) =
        route_run(Some(routing(asked.clone(), 0.99)), Some(off), review()).await;
    assert!(asked.lock().unwrap().is_empty());
    assert_eq!(routers(&requests), 1);
    assert_eq!(finished["route"], "rejected");
    assert!(!events.iter().any(|(e, _)| e["type"] == "decision"));

    let mut one = review();
    one["nodes"][0]["routes"] = json!([{"label": "rejected"}]);
    one["edges"] =
        json!([{"from": "critic", "to": "fix", "when": {"kind": "route", "label": "rejected"}}]);
    one["nodes"] = json!([one["nodes"][0], {"id": "fix"}]);
    let (requests, _, _) = route_run(Some(routing(asked.clone(), 0.99)), None, one).await;
    assert!(
        asked.lock().unwrap().is_empty(),
        "one route: nothing to decide"
    );
    assert_eq!(routers(&requests), 1);
}

#[tokio::test]
async fn a_spec_decides_a_route_through_its_own_server() {
    let decider =
        serve_with(|_, _| Reply::json(200, logprobs_answer(&[("A", -0.01), ("B", -6.0)]))).await;
    let model = resolve(&local_spec(
        "openai-compatible",
        &format!("{}/v1", decider.url),
    ))
    .await;
    let (requests, events, finished) = route_run(Some(model), None, review()).await;
    assert_eq!(finished["route"], "approved");
    assert_eq!(routers(&requests), 0);
    let (decision, _) = events
        .iter()
        .find(|(e, _)| e["type"] == "decision")
        .unwrap();
    assert_eq!(decision["model"], "openai-compatible:decider-1");
    let sent = decider.requests();
    assert_eq!(sent.len(), 1);
    let user = sent[0].body["messages"][1]["content"].as_str().unwrap();
    assert!(
        user.contains("A. approved: the work is good\nB. rejected"),
        "{user}"
    );
}
