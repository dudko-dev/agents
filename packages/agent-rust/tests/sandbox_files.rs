//! The sandbox bound to the workspace (`run_js` with file tools mounted, the `sandbox` feature):
//! workspace modules, `fs.readFile` / `fs.writeFile` / `fs.readdir`, `entry`. A security
//! boundary - every `guard_*` test has a mutation check: an operation only when its file tool is
//! mounted, the consent gate under that tool's name, the paths, the size caps, the modules' count
//! and total, the count of `fs` calls, the time a served call takes kept off the guest's clock
//! (the wall clock and the hard stop) while the time inside the guest still counts.
#![cfg(feature = "sandbox")]

mod common;

use common::{openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::files::{FileToolsOptions, VirtualFileSystem, create_file_tools};
use dudko_agent::sandbox::files::{
    SANDBOX_MAX_FILE_CHARS, SANDBOX_MAX_HOST_CALLS, SANDBOX_MAX_MODULES, module_specifiers_of,
};
use dudko_agent::sandbox::{
    RUN_JS_TOOL, SandboxConfig, create_sandbox_tool_with, sandbox_prompt_note,
};
use dudko_agent::{
    AgentConfig, EventEnvelope, ProviderModelSpec, RunOptions, ToolApprovalConfig,
    ToolApprovalDecision, ToolApprovalMode, ToolCallContext, ToolMode, ToolPermission, ToolSet,
    create_agent,
};
use futures::FutureExt;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn workspace() -> Arc<VirtualFileSystem> {
    Arc::new(VirtualFileSystem::new())
}

fn mounted(vfs: &Arc<VirtualFileSystem>, read_only: bool) -> ToolSet {
    create_file_tools(
        vfs.clone(),
        &FileToolsOptions {
            read_only,
            ..Default::default()
        },
    )
}

async fn call(tools: &ToolSet, config: SandboxConfig, input: Value) -> dudko_agent::Result<Value> {
    let tool = create_sandbox_tool_with(&config, tools);
    (tool.execute)(input, ToolCallContext::outside_run()).await
}

async fn run_in(vfs: &Arc<VirtualFileSystem>, code: &str) -> Value {
    call(
        &mounted(vfs, false),
        SandboxConfig::default(),
        json!({ "code": code }),
    )
    .await
    .unwrap()
}

fn error_message(v: &Value) -> String {
    v["error"]["message"].as_str().unwrap_or("").to_string()
}

// ── The tool ─────────────────────────────────────────────────────────────────────────────────

#[test]
fn the_tool_says_it_has_files_and_takes_an_entry() {
    let vfs = workspace();
    let tool = create_sandbox_tool_with(&SandboxConfig::default(), &mounted(&vfs, false));
    assert_eq!(
        tool.description,
        "Run JavaScript in an isolated sandbox and get back what it printed (console.log) and the value of its last expression. Use it to actually execute code you wrote - a function on test data, a calculation, a parser on a sample - instead of predicting its output. Plain JavaScript on QuickJS (ES2023, top-level await, setTimeout): no Node or browser APIs, no network, no packages. Workspace files: import or require them by relative path (.js, .mjs, .json), or use the async fs.readFile(path), fs.writeFile(path, text), fs.readdir(path). Limits: 5000 ms, 32 MiB. A failing program returns { ok: false, error } with its stack: read it and fix the code."
    );
    assert_eq!(
        tool.input_schema["properties"]["entry"]["description"],
        json!(
            "Instead of \"code\": the path of a workspace .js / .mjs file to run, e.g. \"/main.js\"."
        )
    );
    assert!(tool.input_schema.get("required").is_none());
    // No file tools: computation only, as before.
    let bare = create_sandbox_tool_with(&SandboxConfig::default(), &ToolSet::new());
    assert!(bare.description.contains("no files, no packages."));
    assert_eq!(bare.input_schema["required"], json!(["code"]));
    assert!(bare.input_schema["properties"].get("entry").is_none());
}

#[test]
fn module_specifiers_are_the_literal_paths_a_source_names() {
    let source = r#"
        import a from './a.js'
        import { b } from "./b.mjs";
        import './side.js'
        export * from './c.js'
        const d = require('./d.json')
        const e = await import("./e.js")
        const f = require('./a.js')
        const g = require(name)
    "#;
    assert_eq!(
        module_specifiers_of(source),
        [
            "./a.js",
            "./b.mjs",
            "./side.js",
            "./c.js",
            "./d.json",
            "./e.js"
        ]
    );
}

#[tokio::test]
async fn workspace_modules_load_by_import_and_require() {
    let vfs = workspace();
    vfs.write(
        "/lib/math.js",
        "export const twice = (n) => n * 2",
        None,
        None,
    )
    .await
    .unwrap();
    vfs.write(
        "/lib/util.js",
        "module.exports = { inc: (n) => n + 1 }",
        None,
        None,
    )
    .await
    .unwrap();
    vfs.write("/data.json", r#"{"n": 20}"#, None, None)
        .await
        .unwrap();
    vfs.write(
        "/lib/chain.mjs",
        "import { twice } from './math.js'\nexport default twice(100)",
        None,
        None,
    )
    .await
    .unwrap();
    let out = run_in(
        &vfs,
        "import { twice } from './lib/math.js'\nimport data from './data.json'\nimport chained from './lib/chain.mjs'\nconst { inc } = require('./lib/util.js')\nconst again = require('./data.json')\nexport default [twice(data.n), inc(1), chained, again.n]",
    )
    .await;
    assert_eq!(out["ok"], json!(true), "{out}");
    assert_eq!(out["result"], json!([40, 2, 200, 20]));
}

#[tokio::test]
async fn fs_reads_writes_and_lists_the_workspace() {
    let vfs = workspace();
    vfs.write("/notes/a.txt", "alpha", None, None)
        .await
        .unwrap();
    let out = run_in(
        &vfs,
        "const a = await fs.readFile('/notes/a.txt')\nawait fs.writeFile('notes/b.txt', a.toUpperCase())\nconst all = await fs.readdir('/notes')\nconst root = await fs.readdir()\n;[a, all, root]",
    )
    .await;
    assert_eq!(out["ok"], json!(true), "{out}");
    assert_eq!(
        out["result"],
        json!([
            "alpha",
            ["/notes/a.txt", "/notes/b.txt"],
            ["/notes/a.txt", "/notes/b.txt"]
        ])
    );
    assert_eq!(
        vfs.read("/notes/b.txt").await.unwrap().unwrap().content,
        "ALPHA"
    );
}

#[tokio::test]
async fn an_entry_runs_a_workspace_file() {
    let vfs = workspace();
    vfs.write(
        "/app/main.js",
        "import { x } from './x.js'\nexport default x + 1",
        None,
        None,
    )
    .await
    .unwrap();
    vfs.write("/app/x.js", "export const x = 41", None, None)
        .await
        .unwrap();
    vfs.write("/app/readme.txt", "hi", None, None)
        .await
        .unwrap();
    let tools = mounted(&vfs, false);
    let out = call(
        &tools,
        SandboxConfig::default(),
        json!({"entry": "app/main.js"}),
    )
    .await
    .unwrap();
    assert_eq!(out["result"], json!(42), "{out}");
    let err = |input: Value| {
        let tools = tools.clone();
        async move {
            call(&tools, SandboxConfig::default(), input)
                .await
                .unwrap_err()
                .to_string()
        }
    };
    assert_eq!(
        err(json!({"entry": "/app/readme.txt"})).await,
        "run_js: \"entry\" must be a .js or .mjs file, got \"/app/readme.txt\""
    );
    assert_eq!(
        err(json!({"entry": "/app/main.js", "code": "1"})).await,
        "run_js: pass either \"code\" or \"entry\" (a workspace file)"
    );
    assert_eq!(
        err(json!({})).await,
        "run_js: pass either \"code\" or \"entry\" (a workspace file)"
    );
    assert_eq!(
        err(json!({"entry": "/app/none.js"})).await,
        "no file \"/app/none.js\""
    );
    // Without a read tool an entry cannot be read.
    let bare = call(
        &ToolSet::new(),
        SandboxConfig::default(),
        json!({"entry": "/app/main.js"}),
    )
    .await
    .unwrap_err()
    .to_string();
    assert_eq!(
        bare,
        "run_js: \"entry\" needs workspace files; pass the program as \"code\""
    );
}

// ── Guards ───────────────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_no_file_tools_no_files() {
    let out = call(
        &ToolSet::new(),
        SandboxConfig::default(),
        json!({"code": "const t = typeof fs\nlet e = ''\ntry { require('./a.js') } catch (x) { e = x.message }\n;[t, e]"}),
    )
    .await
    .unwrap();
    assert_eq!(
        out["result"],
        json!([
            "undefined",
            "Cannot load \"/a.js\": this sandbox has no files"
        ]),
        "{out}"
    );
}

#[tokio::test]
async fn guard_files_false_unbinds_the_workspace() {
    let vfs = workspace();
    vfs.write("/a.js", "module.exports = 1", None, None)
        .await
        .unwrap();
    let config = SandboxConfig {
        files: Some(false),
        ..Default::default()
    };
    let tool = create_sandbox_tool_with(&config, &mounted(&vfs, false));
    assert!(tool.description.contains("no files"));
    let out = (tool.execute)(
        json!({"code": "let e = ''\ntry { require('./a.js') } catch (x) { e = x.message }\n;[typeof fs, e]"}),
        ToolCallContext::outside_run(),
    )
    .await
    .unwrap();
    assert_eq!(
        out["result"],
        json!([
            "undefined",
            "Cannot load \"/a.js\": this sandbox has no files"
        ]),
        "{out}"
    );
}

#[tokio::test]
async fn guard_an_operation_only_when_its_tool_is_mounted() {
    let vfs = workspace();
    vfs.write("/a.txt", "a", None, None).await.unwrap();
    let out = call(
        &mounted(&vfs, true),
        SandboxConfig::default(),
        json!({"code": "[typeof fs.readFile, typeof fs.writeFile, typeof fs.readdir, await fs.readFile('/a.txt')]"}),
    )
    .await
    .unwrap();
    assert_eq!(
        out["result"],
        json!(["function", "undefined", "function", "a"]),
        "{out}"
    );
    // A write tool alone: no read, no modules.
    let mut write_only = mounted(&vfs, false);
    write_only.retain(|name, _| name == "fs_write");
    let out = call(
        &write_only,
        SandboxConfig::default(),
        json!({"code": "let e = ''\ntry { require('./a.txt.js') } catch (x) { e = x.message }\n;[typeof fs.readFile, typeof fs.writeFile, e]"}),
    )
    .await
    .unwrap();
    assert_eq!(
        out["result"],
        json!([
            "undefined",
            "function",
            "Cannot load \"/a.txt.js\": no such file in the workspace (a module must exist before the run and be named by a literal path)"
        ]),
        "{out}"
    );
}

#[tokio::test]
async fn guard_paths_never_leave_the_workspace() {
    let vfs = workspace();
    vfs.write("/a.txt", "a", None, None).await.unwrap();
    let out = run_in(
        &vfs,
        r#"const seen = []
for (const p of ['../../etc/passwd', '', 42]) {
  try { await fs.readFile(p); seen.push('read') } catch (e) { seen.push(e.message) }
}
try { require('../up.js') } catch (e) { seen.push(e.message) }
seen.push(await fs.readFile('/x/../a.txt'))
seen"#,
    )
    .await;
    assert_eq!(
        out["result"],
        json!([
            "path \"../../etc/passwd\" escapes the root",
            "fs.readFile: a path (string) is required",
            "fs.readFile: a path (string) is required",
            "Cannot load \"../up.js\": the path leaves the workspace",
            "a"
        ]),
        "{out}"
    );
}

#[tokio::test]
async fn guard_reads_and_writes_are_capped_and_text_only() {
    let vfs = workspace();
    let big = "x".repeat(SANDBOX_MAX_FILE_CHARS + 1);
    vfs.write("/big.txt", big.as_str(), None, None)
        .await
        .unwrap();
    vfs.write(
        "/ok.txt",
        "x".repeat(SANDBOX_MAX_FILE_CHARS).as_str(),
        None,
        None,
    )
    .await
    .unwrap();
    vfs.write("/pic.png", vec![0x89u8, b'P', b'N', b'G'], None, None)
        .await
        .unwrap();
    let out = call(
        &mounted(&vfs, false),
        SandboxConfig {
            timeout_ms: Some(20_000),
            ..Default::default()
        },
        json!({"code": format!(r#"const seen = []
try {{ await fs.readFile('/big.txt') }} catch (e) {{ seen.push(e.message) }}
seen.push((await fs.readFile('/ok.txt')).length)
try {{ await fs.readFile('/pic.png') }} catch (e) {{ seen.push(e.message) }}
try {{ await fs.writeFile('/w.txt', 'y'.repeat({n})) }} catch (e) {{ seen.push(e.message) }}
try {{ await fs.writeFile('/w.txt', 5) }} catch (e) {{ seen.push(e.message) }}
seen"#, n = SANDBOX_MAX_FILE_CHARS + 1)}),
    )
    .await
    .unwrap();
    assert_eq!(
        out["result"],
        json!([
            format!(
                "\"/big.txt\" is {} characters; the sandbox reads at most {SANDBOX_MAX_FILE_CHARS}",
                SANDBOX_MAX_FILE_CHARS + 1
            ),
            SANDBOX_MAX_FILE_CHARS,
            "\"/pic.png\" is a binary file (image/png) and cannot be read as text",
            format!(
                "fs.writeFile: {} characters; the sandbox writes at most {SANDBOX_MAX_FILE_CHARS}",
                SANDBOX_MAX_FILE_CHARS + 1
            ),
            "fs.writeFile: the content must be a string"
        ]),
        "{out}"
    );
    assert!(vfs.read("/w.txt").await.unwrap().is_none());
}

#[tokio::test]
async fn guard_modules_are_capped_in_count() {
    let vfs = workspace();
    let n = SANDBOX_MAX_MODULES + 6;
    for i in 0..n {
        vfs.write(
            &format!("/m{i}.js"),
            format!("module.exports = {i}").as_str(),
            None,
            None,
        )
        .await
        .unwrap();
    }
    let requires: String = (0..n)
        .map(|i| format!("try {{ got.push(require('./m{i}.js')) }} catch (e) {{}}\n"))
        .collect();
    let out = run_in(&vfs, &format!("const got = []\n{requires}got.length")).await;
    assert_eq!(out["result"], json!(SANDBOX_MAX_MODULES), "{out}");
}

#[tokio::test]
async fn guard_modules_are_capped_in_size() {
    let vfs = workspace();
    // Each module under the code limit, three of them over the total.
    let body = |c: char| format!("module.exports = '{c}'//{}", "x".repeat(900_000));
    for c in ['a', 'b', 'c'] {
        vfs.write(&format!("/{c}.js"), body(c).as_str(), None, None)
            .await
            .unwrap();
    }
    // One module over the code limit.
    vfs.write(
        "/huge.js",
        format!("module.exports = 'h'//{}", "x".repeat(1_000_001)).as_str(),
        None,
        None,
    )
    .await
    .unwrap();
    let out = call(
        &mounted(&vfs, false),
        SandboxConfig {
            max_code_chars: Some(1_000_000),
            timeout_ms: Some(20_000),
            ..Default::default()
        },
        json!({"code": "const got = []\nfor (const load of [() => require('./huge.js'), () => require('./a.js'), () => require('./b.js'), () => require('./c.js')]) { try { got.push(load()) } catch (e) { got.push('-') } }\ngot"}),
    )
    .await
    .unwrap();
    assert_eq!(out["result"], json!(["-", "a", "b", "-"]), "{out}");
}

#[tokio::test]
async fn guard_file_operations_are_counted() {
    let vfs = workspace();
    let out = run_in(
        &vfs,
        "let n = 0, e = null\nfor (let i = 0; i < 600; i++) { try { await fs.readdir('/'); n++ } catch (x) { e = [x.name, x.message]; break } }\n;[n, e]",
    )
    .await;
    assert_eq!(
        out["result"],
        json!([
            SANDBOX_MAX_HOST_CALLS,
            [
                "RangeError",
                format!("too many file operations in one run (limit {SANDBOX_MAX_HOST_CALLS})")
            ]
        ]),
        "{out}"
    );
}

// ── Whole runs: the consent gate, the clock, the events ──────────────────────────────────────

struct Outcome {
    result: Value,
    asked: Vec<(String, Value)>,
    events: Vec<Value>,
    executor_system: String,
}

async fn agent_run(
    vfs: &Arc<VirtualFileSystem>,
    code: &str,
    sandbox: SandboxConfig,
    approval: Option<(ToolApprovalMode, Vec<(&str, ToolPermission)>, u64)>,
) -> Outcome {
    let results: Arc<Mutex<(Vec<String>, String)>> = Arc::default();
    let keep = results.clone();
    let code = code.to_string();
    let server = serve_with(move |_, s| {
        let system = system_of(s);
        let say = |t: &str| {
            if s.body["stream"] == json!(true) {
                openai_text(t)
            } else {
                openai_json(t)
            }
        };
        if system.contains("You are the PLANNER") {
            return say(r#"{"reply": "", "plan": ["compute it"]}"#);
        }
        if system.contains("You are the EXECUTOR") {
            let tool: Vec<String> = s.body["messages"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|m| m["role"] == "tool")
                .map(|m| m["content"].as_str().unwrap_or("").to_string())
                .collect();
            let mut k = keep.lock().unwrap();
            k.1 = system.clone();
            if !tool.is_empty() {
                k.0 = tool;
                return say("done");
            }
            return openai_tool_call(RUN_JS_TOOL, json!({ "code": code }));
        }
        if system.contains("You are the REPLANNER") {
            return say(r#"{"decision": "continue", "reason": "fine"}"#);
        }
        say("ok")
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.sandbox = Some(sandbox);
    config.tools = mounted(vfs, false);
    let asked: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
    if let Some((mode, rules, delay_ms)) = approval {
        let ask = asked.clone();
        config.tool_approval = Some(ToolApprovalConfig {
            mode,
            rules: rules.into_iter().map(|(n, p)| (n.to_string(), p)).collect(),
            on_request: Some(Arc::new(move |req, _cancel| {
                ask.lock()
                    .unwrap()
                    .push((req.tool_name.clone(), req.input.clone()));
                async move {
                    tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                    Ok(ToolApprovalDecision::allow())
                }
                .boxed()
            })),
            timeout_ms: None,
        });
    }
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let agent = create_agent(config).await.unwrap();
    agent
        .run(
            "go",
            RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let (tool, system) = results.lock().unwrap().clone();
    let result = tool
        .first()
        .map(|t| serde_json::from_str(t).unwrap_or(json!(t)))
        .unwrap_or(Value::Null);
    let asked = asked.lock().unwrap().clone();
    let events = events.lock().unwrap().clone();
    Outcome {
        result,
        asked,
        events,
        executor_system: system,
    }
}

#[tokio::test]
async fn a_run_says_the_sandbox_has_files_and_reports_what_it_wrote() {
    let vfs = workspace();
    let out = agent_run(
        &vfs,
        "await fs.writeFile('/out.txt', 'made'); 'ok'",
        SandboxConfig::default(),
        None,
    )
    .await;
    assert_eq!(out.result["result"], json!("ok"), "{}", out.result);
    assert!(
        out.executor_system
            .contains(&format!("\n- {}", sandbox_prompt_note(true))),
        "{}",
        out.executor_system
    );
    let written: Vec<&Value> = out
        .events
        .iter()
        .filter(|e| e["type"] == "file.written")
        .collect();
    assert_eq!(written.len(), 1, "{:?}", out.events);
    assert_eq!(written[0]["path"], json!("/out.txt"));
    assert_eq!(written[0]["mediaType"], json!("text/plain"));
    assert_eq!(written[0]["bytes"], json!(4));
    assert_eq!(vfs.read("/out.txt").await.unwrap().unwrap().content, "made");
}

#[tokio::test]
async fn guard_every_operation_passes_the_gate_under_its_tools_name() {
    let vfs = workspace();
    vfs.write("/lib.js", "module.exports = 'lib'", None, None)
        .await
        .unwrap();
    vfs.write("/a.txt", "a", None, None).await.unwrap();
    let out = agent_run(
        &vfs,
        "const lib = require('./lib.js')\nconst a = await fs.readFile('/a.txt')\nconst list = await fs.readdir('/')\nlet w = ''\ntry { await fs.writeFile('/b.txt', 'b') } catch (e) { w = e.message }\n;[lib, a, list.length, w]",
        SandboxConfig::default(),
        Some((
            ToolApprovalMode::AskAll,
            vec![
                (RUN_JS_TOOL, ToolPermission::Allow),
                ("fs_write", ToolPermission::Deny),
            ],
            0,
        )),
    )
    .await;
    assert_eq!(out.result["ok"], json!(true), "{}", out.result);
    assert_eq!(out.result["result"][0], json!("lib"));
    assert_eq!(out.result["result"][1], json!("a"));
    assert_eq!(out.result["result"][2], json!(2));
    assert!(
        out.result["result"][3]
            .as_str()
            .is_some_and(|m| !m.is_empty()),
        "the write was refused: {}",
        out.result
    );
    assert_eq!(
        out.asked,
        [
            ("fs_read".to_string(), json!({"path": "/lib.js"})),
            ("fs_read".to_string(), json!({"path": "/a.txt"})),
            ("fs_list".to_string(), json!({"prefix": "/"})),
        ]
    );
    assert!(
        vfs.read("/b.txt").await.unwrap().is_none(),
        "nothing written"
    );
    assert!(
        !out.events.iter().any(|e| e["type"] == "file.written"),
        "no file.written for a refused write"
    );
}

#[tokio::test]
async fn guard_a_served_call_is_not_on_the_guests_clock() {
    // The person takes longer than the run's whole limit plus the grace: the guest waits, its
    // wall clock and the agent's hard stop do not run meanwhile.
    let vfs = workspace();
    vfs.write("/a.txt", "a", None, None).await.unwrap();
    let out = agent_run(
        &vfs,
        "const a = await fs.readFile('/a.txt'); a + '!'",
        SandboxConfig {
            timeout_ms: Some(200),
            ..Default::default()
        },
        Some((
            ToolApprovalMode::AskAll,
            vec![(RUN_JS_TOOL, ToolPermission::Allow)],
            1600,
        )),
    )
    .await;
    assert_eq!(out.result["ok"], json!(true), "{}", out.result);
    assert_eq!(out.result["result"], json!("a!"));
}

#[tokio::test]
async fn guard_the_time_inside_the_guest_counts_while_a_call_waits() {
    let vfs = workspace();
    vfs.write("/a.txt", "a", None, None).await.unwrap();
    let out = agent_run(
        &vfs,
        "fs.readFile('/a.txt'); while (true) {}",
        SandboxConfig {
            timeout_ms: Some(200),
            ..Default::default()
        },
        Some((
            ToolApprovalMode::AskAll,
            vec![(RUN_JS_TOOL, ToolPermission::Allow)],
            3000,
        )),
    )
    .await;
    assert_eq!(out.result["ok"], json!(false), "{}", out.result);
    assert_eq!(out.result["error"]["name"], json!("TimeoutError"));
    assert_eq!(
        error_message(&out.result),
        "the run was stopped after 200 ms (timeoutMs)"
    );
}
