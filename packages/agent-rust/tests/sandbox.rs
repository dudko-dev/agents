//! The sandbox (`run_js`, the `sandbox` feature): QuickJS on a thread of its own per call. The
//! guards of a security boundary - every `guard_*` test has a mutation check - and the behaviour
//! the cores pin (the bootstrap's printer and serializer, timers, modules, the sentences).
#![cfg(feature = "sandbox")]

mod common;

use common::{Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::sandbox::{
    RUN_JS_TOOL, SANDBOX_CAPS, SANDBOX_DEFAULTS, SANDBOX_PLANNER_NOTE, SANDBOX_SYNTHESIZER_NOTE,
    SandboxConfig, SandboxLimits, create_sandbox_tool, create_sandbox_tools, resolve_module_path,
    resolve_sandbox_limits, run_sandboxed, sandbox_prompt_note, sanitize_sandbox_result,
};
use dudko_agent::{
    AgentConfig, DynamicSubagentsConfig, ProviderModelSpec, RunOptions, ToolCallContext, ToolMode,
    create_agent, define_tool,
};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

fn limits(timeout_ms: u64) -> SandboxLimits {
    resolve_sandbox_limits(&SandboxConfig {
        timeout_ms: Some(timeout_ms),
        ..Default::default()
    })
}

async fn run(code: &str) -> Value {
    run_with(code, SandboxConfig::default()).await
}

async fn run_with(code: &str, config: SandboxConfig) -> Value {
    let tool = create_sandbox_tool(&config);
    (tool.execute)(json!({ "code": code }), ToolCallContext::outside_run())
        .await
        .unwrap()
}

fn error_of(v: &Value) -> (String, String) {
    (
        v["error"]["name"].as_str().unwrap_or("").to_string(),
        v["error"]["message"].as_str().unwrap_or("").to_string(),
    )
}

// ── The tool ─────────────────────────────────────────────────────────────────────────────────

#[test]
fn the_bootstrap_is_the_browser_cores_character_for_character() {
    let ts = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../agent-web/src/sandbox/engine.ts"),
    )
    .unwrap();
    let open = "const BOOTSTRAP = `";
    let start = ts.find(open).unwrap() + open.len();
    let end = start + ts[start..].find("`\n").unwrap();
    // The TypeScript template literal's only escape in it is `\\`.
    let source = ts[start..end].replace("\\\\", "\\");
    let ours = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/sandbox/bootstrap.js"),
    )
    .unwrap();
    assert_eq!(ours, source);
}

#[test]
fn the_tool_is_the_node_cores_run_js() {
    let tools = create_sandbox_tools(Some(&SandboxConfig::default())).unwrap();
    let tool = &tools[RUN_JS_TOOL];
    assert_eq!(
        tool.description,
        "Run JavaScript in an isolated sandbox and get back what it printed (console.log) and the value of its last expression. Use it to actually execute code you wrote - a function on test data, a calculation, a parser on a sample - instead of predicting its output. Plain JavaScript on QuickJS (ES2023, top-level await, setTimeout): no Node or browser APIs, no network, no files, no packages. Limits: 5000 ms, 32 MiB. A failing program returns { ok: false, error } with its stack: read it and fix the code."
    );
    assert_eq!(tool.input_schema["required"], json!(["code"]));
    assert!(!tool.read_only, "the approval gate asks before a run");
    assert!(tool.code_execution, "it runs code");
    assert!(create_sandbox_tools(None).is_none());
    assert_eq!(
        sandbox_prompt_note(false),
        "run_js runs JavaScript you wrote in an isolated sandbox and returns what it printed (console.log) and the value of its last expression. It is plain JavaScript on QuickJS (ES2023, top-level await), not Node and not a browser: no network, no npm packages, no process, no files. Never say that code was run, tested or printed something unless run_js was called and returned it: quote its real output, and if it was not run, say so."
    );
}

#[test]
fn limits_are_defaulted_and_held_between_the_floors_and_the_caps() {
    assert_eq!(
        resolve_sandbox_limits(&SandboxConfig::default()),
        SANDBOX_DEFAULTS
    );
    let low = resolve_sandbox_limits(&SandboxConfig {
        timeout_ms: Some(1),
        memory_limit_bytes: Some(1),
        max_output_chars: Some(1),
        max_code_chars: Some(1),
        files: None,
    });
    assert_eq!(
        (
            low.timeout_ms,
            low.memory_limit_bytes,
            low.max_output_chars,
            low.max_code_chars
        ),
        (50, 16 * 1024 * 1024, 200, 100)
    );
    let high = resolve_sandbox_limits(&SandboxConfig {
        timeout_ms: Some(u64::MAX),
        memory_limit_bytes: Some(u64::MAX),
        max_output_chars: Some(u64::MAX),
        max_code_chars: Some(u64::MAX),
        files: None,
    });
    assert_eq!(high, SANDBOX_CAPS);
    assert_eq!(
        resolve_sandbox_limits(&SandboxConfig {
            timeout_ms: Some(0),
            ..Default::default()
        })
        .timeout_ms,
        5000
    );
}

#[tokio::test]
async fn a_program_prints_and_returns_its_last_expression() {
    let r = run("console.log('a', 1, {x: [1, 2]}); console.warn('w'); 6 * 7").await;
    assert_eq!(r["ok"], json!(true), "{r}");
    assert_eq!(r["stdout"], json!("a 1 { x: [ 1, 2 ] }\n[warn] w\n"));
    assert_eq!(r["result"], json!(42));
    assert_eq!(r["truncated"], json!(false));
    assert!(r["durationMs"].is_u64());
    assert!(r.get("error").is_none());
    // undefined: no result at all; null: the guest's null.
    let r = run("let x = 1").await;
    assert!(r.get("result").is_none(), "{r}");
    assert_eq!(run("null").await["result"], json!(null));
}

#[tokio::test]
async fn timers_top_level_await_and_modules_run_as_in_the_cores() {
    let r = run(
        "setTimeout(() => console.log('late'), 30); setTimeout(() => console.log('soon'), 10); \
         await new Promise(r => setTimeout(r, 50)); console.log('after'); 'done'",
    )
    .await;
    assert_eq!(r["stdout"], json!("soon\nlate\nafter\n"), "{r}");
    assert_eq!(r["result"], json!("done"));
    // An interval keeps the run going until it is cleared.
    let r = run(
        "let n = 0; const t = setInterval(() => { if (++n === 3) clearInterval(t) }, 1); \
         await new Promise(r => setTimeout(r, 40)); n",
    )
    .await;
    assert_eq!(r["result"], json!(3), "{r}");
    // Written as a module: its default export is the result.
    let r = run("export default { answer: 42 }").await;
    assert_eq!(r["result"], json!({"answer": 42}), "{r}");
    // The serializer's shapes: Map, Set, Date, BigInt, a function, a cycle.
    let r = run(
        "const o = {m: new Map([[1, 'a']]), s: new Set([2]), d: new Date(0), b: 10n, f: function g() {}}; o.self = o; o",
    )
    .await;
    assert_eq!(
        r["result"],
        json!({"m": [[1, "a"]], "s": [2], "d": "1970-01-01T00:00:00.000Z", "b": "10n", "f": "[Function: g]", "self": "[Circular]"}),
        "{r}"
    );
}

#[tokio::test]
async fn guard_errors_are_the_tools_failed_result_not_a_crash() {
    let r = run("function f() { throw new TypeError('bad input') }\nf()").await;
    assert_eq!(r["ok"], json!(false));
    assert_eq!(error_of(&r), ("TypeError".into(), "bad input".into()));
    let stack = r["error"]["stack"].as_str().unwrap();
    assert!(stack.contains("/main.js"), "{stack}");
    assert!(!stack.contains("<sandbox>"), "{stack}");
    // A syntax error, a rejected await, a thrown non-error, a timer's uncaught throw.
    assert_eq!(error_of(&run("let = ;").await).0, "SyntaxError");
    assert_eq!(
        error_of(&run("await Promise.reject(new RangeError('no'))").await),
        ("RangeError".into(), "no".into())
    );
    assert_eq!(
        error_of(&run("throw 42").await),
        ("Error".into(), "thrown: 42".into())
    );
    let r =
        run("setTimeout(() => { throw new Error('in a timer') }, 1); console.log('before')").await;
    assert_eq!(error_of(&r).1, "in a timer");
    assert_eq!(r["stdout"], json!("before\n"));
    // A promise nothing can settle.
    assert_eq!(
        error_of(&run("await new Promise(() => {})").await).1,
        "the program awaits a promise that can never settle (nothing is left to run)"
    );
}

#[tokio::test]
async fn guard_the_code_is_bounded_and_never_empty() {
    let tool = create_sandbox_tool(&SandboxConfig {
        max_code_chars: Some(100),
        ..Default::default()
    });
    let err = (tool.execute)(json!({"code": "  "}), ToolCallContext::outside_run())
        .await
        .unwrap_err();
    assert_eq!(err.to_string(), "run_js: \"code\" is empty");
    // Counted as the cores count: UTF-16 code units.
    let long = format!("'{}'", "\u{1F600}".repeat(50));
    let err = (tool.execute)(json!({"code": long}), ToolCallContext::outside_run())
        .await
        .unwrap_err();
    assert_eq!(
        err.to_string(),
        "run_js: the code is 102 characters; the limit is 100"
    );
}

// ── The limits ───────────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_the_time_limit_stops_a_loop() {
    let started = Instant::now();
    let r = run_with(
        "while (true) {}",
        SandboxConfig {
            timeout_ms: Some(300),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(
        error_of(&r),
        (
            "TimeoutError".into(),
            "the run was stopped after 300 ms (timeoutMs)".into()
        ),
        "{r}"
    );
    assert!(started.elapsed() < Duration::from_millis(1200));
    // Caught? The interrupt cannot be caught.
    let r = run_with(
        "try { while (true) {} } catch (e) { 'caught' }",
        SandboxConfig {
            timeout_ms: Some(200),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(error_of(&r).0, "TimeoutError", "{r}");
}

#[tokio::test]
async fn guard_the_time_limit_counts_the_wall_clock_of_timers() {
    let started = Instant::now();
    let r = run_with(
        "await new Promise(r => setTimeout(r, 60000)); 'never'",
        SandboxConfig {
            timeout_ms: Some(200),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(error_of(&r).0, "TimeoutError", "{r}");
    assert!(started.elapsed() < Duration::from_millis(1000));
}

#[tokio::test]
async fn guard_the_memory_limit() {
    let config = SandboxConfig {
        memory_limit_bytes: Some(16 * 1024 * 1024),
        ..Default::default()
    };
    // One allocation over the limit, and many small ones that add up past it.
    for code in [
        "new ArrayBuffer(64 * 1024 * 1024).byteLength",
        "const a = []; for (let i = 0; i < 64; i++) a.push(new Uint8Array(1 << 20)); a.length",
    ] {
        let r = run_with(code, config).await;
        assert_eq!(
            error_of(&r),
            (
                "InternalError".into(),
                "out of memory: the run reached its memory limit (memoryLimitBytes: 16777216)"
                    .into()
            ),
            "{code}: {r}"
        );
    }
}

#[tokio::test]
async fn guard_the_stack_limit() {
    // QuickJS's stack check ends a runaway recursion with a RangeError - long before the run's
    // thread runs out of its own stack, which would end the process.
    let r = run(
        "let d = 0; function f() { d++; f() } try { f() } catch (e) { [e.name, e.message, d] }",
    )
    .await;
    assert_eq!(r["result"][0], json!("RangeError"), "{r}");
    assert_eq!(r["result"][1], json!("Maximum call stack size exceeded"));
    let depth = r["result"][2].as_u64().unwrap();
    assert!(depth > 100, "{depth}");
    // Uncaught, it is the run's failed result.
    let r = run("function f(n) { return f(n + 1) + 1 } f(0)").await;
    assert_eq!(
        error_of(&r),
        (
            "RangeError".into(),
            "Maximum call stack size exceeded".into()
        ),
        "{r}"
    );
}

#[tokio::test]
async fn guard_the_output_is_capped_as_the_guest_prints() {
    let config = SandboxConfig {
        max_output_chars: Some(500),
        ..Default::default()
    };
    let r = run_with(
        "for (let i = 0; i < 1000; i++) console.log('x'.repeat(50)); 1",
        config,
    )
    .await;
    assert_eq!(r["truncated"], json!(true));
    assert_eq!(r["stdout"].as_str().unwrap().encode_utf16().count(), 500);
    // Cut at a UTF-16 boundary the cores' way, and counted the same.
    let r = run_with("console.log('\u{1F600}'.repeat(400))", config).await;
    assert!(r["stdout"].as_str().unwrap().encode_utf16().count() <= 500);
}

#[tokio::test]
async fn guard_the_result_is_bounded() {
    let config = SandboxConfig {
        max_output_chars: Some(1000),
        ..Default::default()
    };
    // Too long as JSON: a cut string, and said.
    let r = run_with("Array.from({length: 100000}, (_, i) => i)", config).await;
    assert_eq!(r["truncated"], json!(true), "{r}");
    assert!(r["result"].as_str().unwrap().encode_utf16().count() <= 1000);
    // Too deep and too many: bounded by the serializer's depth and budget.
    let r = run("let o = {}; for (let i = 0; i < 20; i++) o = {o}; o").await;
    assert!(r.to_string().contains("[Object]"), "{r}");
    let r = run("const a = []; for (let i = 0; i < 30000; i++) a.push([i]); a").await;
    assert_eq!(r["truncated"], json!(true), "{r}");
    // The agent's side trusts none of it: what an engine hands back is bounded again.
    let limits = limits(1000);
    let raw = json!({
        "ok": true,
        "stdout": "y".repeat(50_000),
        "result": "z".repeat(50_000),
        "error": {"name": "N".repeat(1000), "message": "M".repeat(10_000), "stack": "S".repeat(10_000)},
        "truncated": false,
        "durationMs": -5,
    });
    let s = sanitize_sandbox_result(&raw, &limits);
    assert_eq!(s.stdout.len(), 8000);
    assert!(s.truncated);
    assert!(!s.ok);
    assert_eq!(s.result.unwrap().as_str().unwrap().len(), 200);
    let e = s.error.unwrap();
    assert_eq!(
        (e.name.len(), e.message.len(), e.stack.unwrap().len()),
        (200, 4000, 4000)
    );
    assert_eq!(s.duration_ms, 0);
    let s = sanitize_sandbox_result(&json!({"ok": false}), &limits);
    assert_eq!(s.error.unwrap().message, "the run failed");
}

#[tokio::test]
async fn guard_a_fresh_runtime_per_call() {
    let tool = create_sandbox_tool(&SandboxConfig::default());
    let first = (tool.execute)(
        json!({"code": "globalThis.kept = 1; Object.prototype.polluted = 1; Array.prototype.push = null; 'set'"}),
        ToolCallContext::outside_run(),
    )
    .await
    .unwrap();
    assert_eq!(first["result"], json!("set"));
    let second = (tool.execute)(
        json!({"code": "[typeof kept, ({}).polluted, typeof [].push]"}),
        ToolCallContext::outside_run(),
    )
    .await
    .unwrap();
    assert_eq!(
        second["result"],
        json!(["undefined", null, "function"]),
        "{second}"
    );
}

// ── No host access ───────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_no_filesystem_network_process_or_environment() {
    let r = run(
        "[typeof process, typeof std, typeof os, typeof fetch, typeof XMLHttpRequest, typeof WebSocket, typeof Deno, typeof fs, typeof scriptArgs, typeof print]",
    )
    .await;
    assert_eq!(r["result"], json!(vec!["undefined"; 10]), "{r}");
    // Modules and require: no packages, no built-ins, no files.
    for (code, message) in [
        (
            "await import('std')",
            "Cannot load \"std\": the sandbox has no packages and no Node or browser modules - only workspace files by path (\"./lib.js\")",
        ),
        (
            "await import('node:fs')",
            "Cannot load \"node:fs\": the sandbox has no packages and no Node or browser modules - only workspace files by path (\"./lib.js\")",
        ),
        (
            "await import('./data.json')",
            "Cannot load \"/data.json\": this sandbox has no files",
        ),
        (
            "await import('../../etc/passwd.js')",
            "Cannot load \"../../etc/passwd.js\": the path leaves the workspace",
        ),
        (
            "await import('/etc/passwd')",
            "Cannot load \"/etc/passwd\": only .js, .mjs, .json files can be imported",
        ),
        (
            "require('fs')",
            "Cannot load \"fs\": the sandbox has no packages and no Node or browser modules - only workspace files by path (\"./lib.js\")",
        ),
        (
            "require('./lib.js')",
            "Cannot load \"/lib.js\": this sandbox has no files",
        ),
    ] {
        let r = run(code).await;
        assert_eq!(error_of(&r).1, message, "{code}: {r}");
    }
    // A static import makes the program a module; its import is refused the same way.
    let r = run("import fs from 'fs'\nexport default 1").await;
    assert!(error_of(&r).1.starts_with("Cannot load \"fs\""), "{r}");
}

#[tokio::test]
async fn guard_atomics_wait_cannot_block() {
    let started = Instant::now();
    let r = run_with(
        "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000)",
        SandboxConfig {
            timeout_ms: Some(60_000),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(r["ok"], json!(false), "{r}");
    assert!(started.elapsed() < Duration::from_secs(5));
}

#[tokio::test]
async fn guard_nothing_of_the_host_leaks_into_an_error() {
    let here = env!("CARGO_MANIFEST_DIR");
    for code in [
        "throw new Error('x')",
        "null.x",
        "await import('node:child_process')",
        "require('./x.js')",
        "let d = 0; function f() { f() } f()",
        "new ArrayBuffer(1e9)",
        "(function () { return new Error('s').stack })()",
    ] {
        let r = run(code).await;
        let text = r.to_string();
        for leak in [
            here,
            "/home/",
            "/root/",
            ".rs",
            "<sandbox>",
            "rquickjs",
            "quickjs.c",
        ] {
            assert!(!text.contains(leak), "{code}: {leak} in {text}");
        }
    }
}

#[test]
fn the_module_resolver_takes_workspace_paths_only() {
    assert_eq!(
        resolve_module_path("/main.js", "./a/b.js").unwrap(),
        "/a/b.js"
    );
    assert_eq!(
        resolve_module_path("/a/b/c.js", "../d.mjs").unwrap(),
        "/a/d.mjs"
    );
    assert_eq!(
        resolve_module_path("/a/b.js", "/x.JSON").unwrap(),
        "/x.JSON"
    );
    assert!(resolve_module_path("/main.js", "fs").is_err());
    assert!(resolve_module_path("/main.js", "./a\\b.js").is_err());
    assert!(resolve_module_path("/main.js", "./a\0.js").is_err());
    assert!(resolve_module_path("/main.js", "../x.js").is_err());
    assert!(resolve_module_path("/main.js", "./x.ts").is_err());
    assert!(resolve_module_path("/main.js", "https://example.com/x.js").is_err());
}

// ── The agent's side ─────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_a_stop_ends_the_wait_and_the_guest() {
    let tool = create_sandbox_tool(&SandboxConfig {
        timeout_ms: Some(60_000),
        ..Default::default()
    });
    // Four loops - every place in the queue - each stopped after 100 ms.
    let cancel = CancellationToken::new();
    let stopper = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        stopper.cancel();
    });
    let started = Instant::now();
    let runs = (0..4).map(|_| {
        let ctx = ToolCallContext {
            cancel: cancel.clone(),
            ..ToolCallContext::outside_run()
        };
        (tool.execute)(json!({"code": "while (true) {}"}), ctx)
    });
    for r in futures::future::join_all(runs).await {
        assert_eq!(r.unwrap_err().name(), "AbortError");
    }
    assert!(started.elapsed() < Duration::from_secs(2));
    // The guests stopped too: their places in the queue are free again, so the next run goes
    // through at once instead of waiting a minute for a loop.
    let started = Instant::now();
    let r = (tool.execute)(json!({"code": "1 + 1"}), ToolCallContext::outside_run())
        .await
        .unwrap();
    assert_eq!(r["result"], json!(2));
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "{:?}",
        started.elapsed()
    );
    // A run already stopped never starts.
    let stopped = CancellationToken::new();
    stopped.cancel();
    let err = run_sandboxed("1", limits(1000), &stopped)
        .await
        .unwrap_err();
    assert_eq!(err.name(), "AbortError");
}

#[tokio::test]
async fn guard_at_most_four_runs_at_once() {
    let tool = create_sandbox_tool(&SandboxConfig::default());
    let started = Instant::now();
    let runs = (0..5).map(|_| {
        (tool.execute)(
            json!({"code": "const t = Date.now(); while (Date.now() - t < 400) {} 1"}),
            ToolCallContext::outside_run(),
        )
    });
    for r in futures::future::join_all(runs).await {
        assert_eq!(r.unwrap()["ok"], json!(true));
    }
    assert!(
        started.elapsed() >= Duration::from_millis(800),
        "the fifth run waited: {:?}",
        started.elapsed()
    );
}

// ── In a run ─────────────────────────────────────────────────────────────────────────────────

fn say(seen: &Seen, text: &str) -> common::Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

fn tool_results(seen: &Seen) -> Vec<String> {
    seen.body["messages"]
        .as_array()
        .map(|m| {
            m.iter()
                .filter(|m| m["role"] == "tool")
                .map(|m| m["content"].as_str().unwrap_or("").to_string())
                .collect()
        })
        .unwrap_or_default()
}

fn tool_names(seen: &Seen) -> Vec<String> {
    seen.body["tools"]
        .as_array()
        .map(|t| {
            t.iter()
                .filter_map(|t| t["function"]["name"].as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

struct Seen3 {
    systems: Vec<String>,
    executor_tools: Vec<Vec<String>>,
    helper_tools: Vec<Vec<String>>,
    helper_systems: Vec<String>,
    results: Vec<String>,
}

async fn agent_run(configure: impl FnOnce(&mut AgentConfig), spawn: Option<Value>) -> Seen3 {
    let seen: Arc<Mutex<Seen3>> = Arc::new(Mutex::new(Seen3 {
        systems: vec![],
        executor_tools: vec![],
        helper_tools: vec![],
        helper_systems: vec![],
        results: vec![],
    }));
    let keep = seen.clone();
    let server = serve_with(move |_, s| {
        let system = system_of(s);
        let text = s.body["messages"].to_string();
        let helper = text.contains("HELPER-TASK") && !text.contains("PARENT-GOAL");
        let mut k = keep.lock().unwrap();
        if helper {
            k.helper_systems.push(system.clone());
        } else {
            k.systems.push(system.clone());
        }
        if system.contains("You are the PLANNER") {
            return say(s, r#"{"reply": "", "plan": ["compute it"]}"#);
        }
        if system.contains("You are the EXECUTOR") {
            let results = tool_results(s);
            if helper {
                k.helper_tools.push(tool_names(s));
                return say(s, "done");
            }
            k.executor_tools.push(tool_names(s));
            if !results.is_empty() {
                k.results = results;
                return say(s, "done");
            }
            return match &spawn {
                Some(tools) => openai_tool_call(
                    "spawn_subagent",
                    json!({"task": "HELPER-TASK: compute", "tools": tools}),
                ),
                None => openai_tool_call(RUN_JS_TOOL, json!({"code": "console.log(6 * 7); 6 * 7"})),
            };
        }
        if system.contains("You are the REPLANNER") {
            return say(s, r#"{"decision": "continue", "reason": "fine"}"#);
        }
        say(s, "42")
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    configure(&mut config);
    let agent = create_agent(config).await.unwrap();
    agent
        .run("PARENT-GOAL: what is 6 * 7", RunOptions::default())
        .await
        .unwrap();
    let mut kept = seen.lock().unwrap();
    std::mem::replace(
        &mut *kept,
        Seen3 {
            systems: vec![],
            executor_tools: vec![],
            helper_tools: vec![],
            helper_systems: vec![],
            results: vec![],
        },
    )
}

#[tokio::test]
async fn a_run_calls_run_js_and_the_prompts_say_what_it_is() {
    let seen = agent_run(|c| c.sandbox = Some(SandboxConfig::default()), None).await;
    assert!(seen.executor_tools[0].contains(&RUN_JS_TOOL.to_string()));
    let result: Value = serde_json::from_str(&seen.results[0]).unwrap();
    assert_eq!(result["stdout"], json!("42\n"), "{result}");
    assert_eq!(result["result"], json!(42));
    let planner = seen
        .systems
        .iter()
        .find(|s| s.contains("You are the PLANNER"))
        .unwrap();
    assert!(planner.contains(&format!("\n{SANDBOX_PLANNER_NOTE}")));
    let executor = seen
        .systems
        .iter()
        .find(|s| s.contains("You are the EXECUTOR"))
        .unwrap();
    assert!(executor.contains(&format!("\n- {}", sandbox_prompt_note(false))));
    let synthesizer = seen.systems.last().unwrap();
    assert!(
        synthesizer.contains(&format!("\n- {SANDBOX_SYNTHESIZER_NOTE}")),
        "{synthesizer}"
    );
}

#[tokio::test]
async fn guard_no_run_js_unless_the_sandbox_is_switched_on() {
    let seen = agent_run(|_| {}, None).await;
    assert!(!seen.executor_tools[0].contains(&RUN_JS_TOOL.to_string()));
    assert!(seen.systems.iter().all(|s| !s.contains("run_js")));
}

#[tokio::test]
async fn a_hosts_own_run_js_wins_and_the_prompts_do_not_describe_it() {
    let seen = agent_run(
        |c| {
            c.sandbox = Some(SandboxConfig::default());
            c.tools.insert(
                RUN_JS_TOOL.into(),
                define_tool("the host's own", Value::Null, |_, _| async {
                    Ok(json!("host"))
                }),
            );
        },
        None,
    )
    .await;
    assert_eq!(seen.results[0], "host");
    assert!(
        seen.systems
            .iter()
            .all(|s| !s.contains(SANDBOX_PLANNER_NOTE))
    );
    // Filtered out: no tool, no sentences.
    let seen = agent_run(
        |c| {
            c.sandbox = Some(SandboxConfig::default());
            c.excluded_tools = Some(vec![RUN_JS_TOOL.into()]);
        },
        None,
    )
    .await;
    assert!(!seen.executor_tools[0].contains(&RUN_JS_TOOL.to_string()));
    assert!(seen.systems.iter().all(|s| !s.contains("run_js")));
}

#[tokio::test]
async fn guard_a_helper_never_mounts_a_sandbox_of_its_own() {
    let on = |c: &mut AgentConfig| {
        c.sandbox = Some(SandboxConfig::default());
        c.subagents = Some(DynamicSubagentsConfig::default());
    };
    let seen = agent_run(on, Some(json!([]))).await;
    assert!(!seen.helper_tools.is_empty(), "the helper ran");
    for tools in &seen.helper_tools {
        assert!(!tools.contains(&RUN_JS_TOOL.to_string()), "{tools:?}");
    }
    assert!(seen.helper_systems.iter().all(|s| !s.contains("run_js")));
    // Given by name: the caller's own tool, with its sentences.
    let seen = agent_run(on, Some(json!([RUN_JS_TOOL]))).await;
    assert!(seen.helper_tools[0].contains(&RUN_JS_TOOL.to_string()));
    assert!(
        seen.helper_systems
            .iter()
            .any(|s| s.contains(&sandbox_prompt_note(false)))
    );
}
