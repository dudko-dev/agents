//! The pure parts: the JSON salvage parser, the schema checker, the limits, the token estimate,
//! the reasoning maps, the output caps, tool search.

use dudko_agent::config::{AgentConfig, OutputCap, output_cap_notice, stage_output_cap};
use dudko_agent::limits::check_limits;
use dudko_agent::memory::compress::{estimate_tokens, resolve_compaction};
use dudko_agent::parse::{
    looks_like_json, normalize_steps, parse_executor_response, parse_plain_text,
    parse_planner_response, parse_replanner_response, strip_thinking,
};
use dudko_agent::providers::reasoning::{
    map_reasoning_to_provider_budget, map_reasoning_to_provider_effort, resolve_google_thinking,
    resolve_openai_chat_reasoning_effort,
};
use dudko_agent::tools::schema::{strip_unknown, validate_json_schema};
use dudko_agent::tools::search::{render_search_catalog, search_tools, tokenize, tool_catalog_of};
use dudko_agent::{
    PerCallLimits, ProviderModelSpec, Stage, ThinkingConfig, TokenLimits, ToolSet, Usage,
    define_tool,
};
use serde_json::{Value, json};
use std::collections::HashSet;

// ── the salvage parser ───────────────────────────────────────────────────────────────────────

#[test]
fn planner_reply_as_json_fenced_and_broken() {
    let clean = parse_planner_response(r#"{"reply": "ok", "plan": ["a", "b"]}"#);
    assert_eq!((clean.reply.as_str(), clean.plan.len()), ("ok", 2));

    let fenced = parse_planner_response("```json\n{\"reply\": \"ok\", \"plan\": [\"one\"]}\n```");
    assert_eq!(fenced.plan, vec!["one"]);

    // Cut off mid-array: the steps that were written are kept.
    let cut = parse_planner_response(r#"{"reply": "sure", "plan": ["first step", "second st"#);
    assert_eq!(cut.reply, "sure");
    assert_eq!(cut.plan[0], "first step");

    let prose = parse_planner_response("I would just answer directly.");
    assert_eq!(prose.reply, "I would just answer directly.");
    assert!(prose.plan.is_empty());

    let thinking = parse_planner_response("<think>hm</think>{\"reply\":\"\",\"plan\":[\"x\"]}");
    assert_eq!(thinking.plan, vec!["x"]);
}

#[test]
fn planner_steps_are_distinct_non_empty_strings() {
    let r =
        parse_planner_response(r#"{"plan": ["look it up", " Look it up ", 7, "", "write it"]}"#);
    assert_eq!(r.plan, vec!["look it up", "write it"]);
}

// Phi-4-mini-instruct on the device (temperature 0) answered the planner's
// `"plan": ["step text"]` with objects. Each is one step, not nothing: an empty plan cost a second
// planner call.
#[test]
fn an_object_item_is_one_step_from_its_string_and_number_values() {
    let steps = |v: serde_json::Value| normalize_steps(Some(&v), 12);
    // One string.
    assert_eq!(
        steps(json!([{"step": " Look up the order "}])),
        vec!["Look up the order"]
    );
    // Several strings (the measured reply).
    assert_eq!(
        steps(json!([{"step": "lookup_order", "detail": "!lookup_order(order_id: 'A-1042')"}])),
        vec!["lookup_order: !lookup_order(order_id: 'A-1042')"]
    );
    // Numbers: an integer without a fraction, a fraction as it is; an exponent-sized one left out.
    assert_eq!(
        steps(json!([
            {"id": 1, "step": "Look up", "weight": 2.5, "whole": 3.0, "big": 1e21, "tiny": 1e-9}
        ])),
        vec!["1: Look up: 2.5: 3"]
    );
    // Nested objects and arrays, booleans, nulls and blank strings are ignored.
    assert_eq!(
        steps(json!([{
            "step": "Call the tool",
            "args": {"id": "A-1042"},
            "tools": ["lookup"],
            "done": false,
            "x": null,
            "y": " "
        }])),
        vec!["Call the tool"]
    );
    // Nothing usable: dropped, as are an array item and a bare number.
    assert!(steps(json!([{}, {"args": {"a": "b"}}, {"ok": true}, ["a"], 5, null])).is_empty());
}

#[test]
fn steps_of_strings_and_objects_mixed_keep_order_dedupe_and_cap() {
    assert_eq!(
        normalize_steps(
            Some(
                &json!(["First", {"step": "Second"}, {"step": "first"}, " third ", {"a": "x", "b": "y"}])
            ),
            12
        ),
        vec!["First", "Second", "third", "x: y"]
    );
    assert_eq!(
        normalize_steps(Some(&json!([{"step": "a"}, "b", {"step": "c"}, "d"])), 2),
        vec!["a", "b"]
    );
    let many: Vec<serde_json::Value> = (0..20).map(|i| json!({"step": format!("s{i}")})).collect();
    assert_eq!(normalize_steps(Some(&json!(many)), 12).len(), 12);
    // Strings alone behave as before.
    assert_eq!(
        normalize_steps(Some(&json!(["a", " a ", "b", 5, null, ""])), 2),
        vec!["a", "b"]
    );
}

#[test]
fn a_plan_of_objects_is_a_plan_and_skills_stay_names() {
    let r = parse_planner_response(
        r#"{ "reply": "", "plan": [ { "step": "lookup_order", "detail": "!lookup_order(order_id: 'A-1042')" } ], "skills": [ { "name": "orders" }, "billing" ] }"#,
    );
    assert_eq!(
        r.plan,
        vec!["lookup_order: !lookup_order(order_id: 'A-1042')"]
    );
    assert_eq!(r.skills, vec!["billing"]);
    let re = parse_replanner_response(
        r#"{ "decision": "revise", "reason": "r", "plan": [ { "step": "Retry", "n": 2 }, "Report" ] }"#,
    );
    assert_eq!(re.plan, vec!["Retry: 2", "Report"]);
}

#[test]
fn executor_actions_salvaged() {
    let r = parse_executor_response(
        r#"Sure. {"reply": "", "actions": [{"tool": "get", "args": {"q": "x"}}, {"nope": 1}]}"#,
    );
    assert_eq!(r.actions.len(), 1);
    assert_eq!(r.actions[0].tool, "get");
    assert_eq!(r.actions[0].args.get("q"), Some(&json!("x")));

    let bare = parse_executor_response(r#"[{"tool": "a"}, {"tool": "b", "args": {"n": 1}}]"#);
    assert_eq!(
        bare.actions
            .iter()
            .map(|a| a.tool.as_str())
            .collect::<Vec<_>>(),
        ["a", "b"]
    );

    let words = parse_executor_response("The answer is 4.");
    assert_eq!(words.reply, "The answer is 4.");
    assert!(words.actions.is_empty());
}

#[test]
fn replanner_defaults_to_continue() {
    let r = parse_replanner_response(r#"{"decision": "revise", "reason": "r", "plan": ["x"]}"#);
    assert_eq!(
        (r.decision.as_str(), r.reason.as_str(), r.plan.len()),
        ("revise", "r", 1)
    );
    let junk = parse_replanner_response("no idea");
    assert_eq!(junk.decision, "continue");
    let odd = parse_replanner_response(r#"{"decision": "explode"}"#);
    assert_eq!(
        odd.decision, "continue",
        "an unknown decision is not acted on"
    );
}

#[test]
fn plain_text_drops_thinking_and_json_wrappers() {
    assert_eq!(strip_thinking("<think>a</think>b"), "b");
    assert_eq!(parse_plain_text("<thinking>x</thinking>\nHello"), "Hello");
    assert_eq!(parse_plain_text(r#"{"reply": "Hi there"}"#), "Hi there");
    assert!(looks_like_json(" {\"a\": 1"));
    assert!(!looks_like_json("Paris is the capital."));
}

// ── the schema checker ───────────────────────────────────────────────────────────────────────

#[test]
fn schema_checks_types_required_enum_and_extra_keys() {
    let schema = json!({
        "type": "object",
        "properties": {
            "city": {"type": "string"},
            "days": {"type": "integer"},
            "unit": {"type": "string", "enum": ["c", "f"]},
            "tags": {"type": "array", "items": {"type": "string"}},
        },
        "required": ["city"],
        "additionalProperties": false,
    });
    let ok = |v: Value| validate_json_schema(&schema, &v, "");
    assert_eq!(
        ok(json!({"city": "Oslo", "days": 2, "unit": "c", "tags": ["a"]})),
        None
    );
    assert!(ok(json!({})).is_some(), "required");
    assert!(ok(json!({"city": 1})).is_some(), "type");
    assert!(ok(json!({"city": "x", "days": 1.5})).is_some(), "integer");
    assert!(ok(json!({"city": "x", "unit": "k"})).is_some(), "enum");
    assert!(ok(json!({"city": "x", "tags": [1]})).is_some(), "items");
    // A closed schema does not fail on an extra key: `strip_unknown` drops it before the call.
    assert_eq!(ok(json!({"city": "x", "extra": 1})), None);
    assert_eq!(
        strip_unknown(&schema, json!({"city": "x", "extra": 1})),
        json!({"city": "x"})
    );
    let typed = json!({"type": "object", "additionalProperties": {"type": "number"}});
    assert!(
        validate_json_schema(&typed, &json!({"a": "x"}), "").is_some(),
        "extras have a schema"
    );
    assert!(ok(json!("x")).is_some(), "not an object");

    let open = json!({"type": "object", "properties": {"a": {"type": "string"}}});
    assert_eq!(
        validate_json_schema(&open, &json!({"a": "x", "b": 1}), ""),
        None
    );
    assert_eq!(
        strip_unknown(&open, json!({"a": "x", "b": 1})),
        json!({"a": "x", "b": 1}),
        "open: kept"
    );
}

// ── limits ───────────────────────────────────────────────────────────────────────────────────

#[test]
fn limits_report_the_broadest_cap_first_and_ignore_zero() {
    let usage = Usage {
        input_tokens: 80,
        output_tokens: 30,
        total_tokens: 110,
        reasoning_tokens: 5,
        ..Default::default()
    };
    assert_eq!(check_limits(&usage, None), None);
    assert_eq!(check_limits(&usage, Some(&TokenLimits::default())), None);
    let zero = TokenLimits {
        max_total_tokens: Some(0),
        ..Default::default()
    };
    assert_eq!(check_limits(&usage, Some(&zero)), None, "0 = no cap");
    let both = TokenLimits {
        max_total_tokens: Some(110),
        max_input_tokens: Some(10),
        ..Default::default()
    };
    let b = check_limits(&usage, Some(&both)).unwrap();
    assert_eq!(
        (b.kind.as_str(), b.tokens, b.cap),
        ("total", 110, 110),
        "reached counts"
    );
    let under = TokenLimits {
        max_total_tokens: Some(111),
        ..Default::default()
    };
    assert_eq!(check_limits(&usage, Some(&under)), None);
    let out = TokenLimits {
        max_output_tokens: Some(30),
        ..Default::default()
    };
    assert_eq!(check_limits(&usage, Some(&out)).unwrap().kind, "output");
    let reasoning = TokenLimits {
        max_reasoning_tokens: Some(5),
        ..Default::default()
    };
    assert_eq!(
        check_limits(&usage, Some(&reasoning)).unwrap().kind,
        "reasoning"
    );
}

// ── the token estimate: the same numbers as the TypeScript cores ─────────────────────────────

#[test]
fn estimate_tokens_matches_the_typescript_numbers() {
    for (text, expected) in [
        ("", 0),
        ("Hello, world!", 8),
        ("The quick brown fox jumps over 13 lazy dogs.\n", 22),
        ("Привет, мир", 7),
        ("日本語のテキスト 😀", 12),
        ("{\"a\": [1, 2, 3]}\n\tx", 18),
    ] {
        assert_eq!(estimate_tokens(text), expected, "{text:?}");
    }
}

#[test]
fn compaction_defaults() {
    let c = resolve_compaction(None);
    assert_eq!(c.context_window_tokens, 128_000);
    assert_eq!(c.threshold_tokens, 108_800, "0.85 of the window");
    assert_eq!(
        (c.keep_recent_turns, c.keep_recent_steps, c.auto),
        (4, 3, true)
    );
}

// ── output caps ──────────────────────────────────────────────────────────────────────────────

fn config() -> AgentConfig {
    AgentConfig::new(ProviderModelSpec::new("openai-compatible", "m").base_url("http://x"))
}

#[test]
fn output_caps_are_a_share_of_the_window_between_a_floor_and_a_ceiling() {
    let none = HashSet::new();
    let cap = |stage, window| stage_output_cap(&config(), stage, window, &none).tokens;
    assert_eq!(cap(Stage::Planner, 128_000), Some(800));
    assert_eq!(cap(Stage::Executor, 128_000), Some(1200));
    assert_eq!(cap(Stage::Replanner, 128_000), Some(400));
    assert_eq!(cap(Stage::Synthesizer, 128_000), Some(3000));
    assert_eq!(cap(Stage::Planner, 4_000), Some(256), "the floor");
    assert_eq!(
        cap(Stage::Synthesizer, 2_000_000),
        Some(8192),
        "the ceiling"
    );
}

#[test]
fn the_hosts_cap_wins_and_a_thinking_stage_has_none() {
    let none = HashSet::new();
    let mut c = config();
    c.limits = Some(TokenLimits {
        per_call: Some(PerCallLimits {
            executor: Some(64),
            planner: Some(0),
            ..Default::default()
        }),
        ..Default::default()
    });
    assert_eq!(
        stage_output_cap(&c, Stage::Executor, 128_000, &none),
        OutputCap {
            tokens: Some(64),
            derived: false,
            thinking: false,
        }
    );
    assert_eq!(
        stage_output_cap(&c, Stage::Planner, 128_000, &none).tokens,
        None,
        "0 = no cap"
    );

    let mut thinking = config();
    thinking.thinking = Some(ThinkingConfig::level("high"));
    assert_eq!(
        stage_output_cap(&thinking, Stage::Synthesizer, 128_000, &none).tokens,
        None
    );
    thinking.thinking = Some(ThinkingConfig::level("none"));
    assert!(
        stage_output_cap(&thinking, Stage::Synthesizer, 128_000, &none)
            .tokens
            .is_some()
    );

    let seen: HashSet<Stage> = [Stage::Executor].into();
    assert_eq!(
        stage_output_cap(&config(), Stage::Executor, 128_000, &seen).tokens,
        None
    );
    assert!(
        stage_output_cap(&config(), Stage::Planner, 128_000, &seen)
            .tokens
            .is_some()
    );
}

#[test]
fn a_cut_call_names_its_cap() {
    let derived = OutputCap {
        tokens: Some(1200),
        derived: true,
        thinking: false,
    };
    assert_eq!(
        output_cap_notice(derived, Stage::Executor, 128_000, Some("stop")),
        None
    );
    assert_eq!(
        output_cap_notice(derived, Stage::Executor, 128_000, Some("length")).unwrap(),
        "[executor] the model's output was cut off at 1200 tokens, the default cap for this stage (a share of the 128000-token window); raise limits.perCall.executor, or set it to 0 for no cap"
    );
    let set = OutputCap {
        tokens: Some(64),
        derived: false,
        thinking: false,
    };
    assert_eq!(
        output_cap_notice(set, Stage::Executor, 128_000, Some("length")).unwrap(),
        "[executor] the model's output was cut off at limits.perCall.executor (64 tokens); raise it"
    );
    let off = OutputCap {
        tokens: None,
        derived: false,
        thinking: false,
    };
    assert_eq!(
        output_cap_notice(off, Stage::Executor, 128_000, Some("length")),
        None
    );
}

// ── reasoning ────────────────────────────────────────────────────────────────────────────────

#[test]
fn a_level_a_model_lacks_becomes_the_nearest_lower_then_higher() {
    let m = |r, s: &[&str]| map_reasoning_to_provider_effort(r, s);
    assert_eq!(m(Some("medium"), &["low", "high"]).as_deref(), Some("low"));
    assert_eq!(
        m(Some("medium"), &["minimal", "low", "high"]).as_deref(),
        Some("low")
    );
    assert_eq!(m(Some("medium"), &["high", "max"]).as_deref(), Some("high"));
    assert_eq!(
        m(Some("minimal"), &["max", "xhigh"]).as_deref(),
        Some("xhigh")
    );
    assert_eq!(m(Some("max"), &["minimal", "low"]).as_deref(), Some("low"));
    assert_eq!(m(Some("none"), &["high", "low"]).as_deref(), Some("low"));
    assert_eq!(m(Some("none"), &["none", "low"]).as_deref(), Some("none"));
    assert_eq!(
        m(Some("minimal"), &["none", "high"]).as_deref(),
        Some("high")
    );
    assert_eq!(m(Some("high"), &[]), None);
    assert_eq!(m(None, &["low"]), None);
    assert_eq!(m(Some("provider-default"), &["low"]), None);
}

#[test]
fn a_level_as_a_budget_stays_inside_the_bounds() {
    assert_eq!(
        map_reasoning_to_provider_budget("medium", 10_000, 24_576, 1024),
        3000
    );
    assert_eq!(
        map_reasoning_to_provider_budget("minimal", 10_000, 24_576, 1024),
        1024
    );
    assert_eq!(
        map_reasoning_to_provider_budget("max", 100_000, 24_576, 1024),
        24_576
    );
    assert_eq!(
        map_reasoning_to_provider_budget("bogus", 10_000, 24_576, 1024),
        1024
    );
}

#[test]
fn google_and_openai_per_model_rules() {
    assert_eq!(resolve_google_thinking(None, "gemini-2.5-flash"), None);
    assert_eq!(
        resolve_google_thinking(Some("provider-default"), "gemini-2.5-flash"),
        None
    );
    let budget = resolve_google_thinking(Some("none"), "gemini-2.5-flash").unwrap();
    assert_eq!(
        budget.get("thinkingBudget"),
        Some(&json!(0)),
        "2.5 flash can switch thinking off"
    );
    let level = resolve_google_thinking(Some("high"), "gemini-3-pro-preview").unwrap();
    assert_eq!(
        level.get("thinkingLevel"),
        Some(&json!("high")),
        "gemini 3 takes a level"
    );

    let own =
        resolve_openai_chat_reasoning_effort("gpt-5", Some("low"), Some("high"), true).unwrap();
    assert_eq!(
        own.as_deref(),
        Some("high"),
        "the caller's own effort wins, unchanged"
    );
    assert_eq!(
        resolve_openai_chat_reasoning_effort("gpt-4o", None, None, false).unwrap(),
        None
    );
}

// ── tool search ──────────────────────────────────────────────────────────────────────────────

fn tools() -> ToolSet {
    let mut t = ToolSet::new();
    let add = |t: &mut ToolSet, name: &str, description: &str| {
        t.insert(
            name.to_string(),
            define_tool(description, Value::Null, |_, _| async { Ok(Value::Null) }),
        );
    };
    add(&mut t, "get_weather", "Current weather of a city");
    add(
        &mut t,
        "github__listIssues",
        "List the issues of a repository",
    );
    add(&mut t, "github__create_issue", "Open a new issue");
    add(&mut t, "send_email", "Send an email message");
    t
}

#[test]
fn search_scores_name_over_server_over_description() {
    assert_eq!(
        tokenize("listIssues of_repo"),
        ["list", "issues", "of", "repo"]
    );
    let catalog = tool_catalog_of(&tools());
    assert_eq!(catalog[1].server.as_deref(), Some("github"));
    let names = |q: &str, server: Option<&str>| -> Vec<String> {
        search_tools(&catalog, q, server, None)
            .into_iter()
            .map(|t| t.name)
            .collect()
    };
    assert_eq!(names("weather", None), ["get_weather"]);
    assert_eq!(
        names("issue", None),
        ["github__listIssues", "github__create_issue"]
    );
    assert_eq!(names("create issue", None)[0], "github__create_issue");
    assert_eq!(
        names("github", None).len(),
        2,
        "a server's name finds its tools"
    );
    assert!(names("zzz", None).is_empty());
    assert!(
        names("weather", Some("github")).is_empty(),
        "the server filter narrows"
    );
    assert_eq!(search_tools(&catalog, "issue", None, Some(1)).len(), 1);
    let listed = render_search_catalog(&catalog, 12_000);
    assert!(
        listed.contains("[github] 2 tool(s)") && listed.contains("[(host)] 2 tool(s)"),
        "{listed}"
    );
}
