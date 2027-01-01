//! `config.sandbox`: the `run_js` tool (cargo feature `sandbox`, off by default) - the model's
//! JavaScript runs in QuickJS (quickjs-ng through the `rquickjs` crate, both MIT), never in the
//! agent's own process memory as Rust code. The port of the Node core's `sandbox.ts` and the
//! agent's side of `sandbox-engine.ts` (the browser core's `sandbox/engine.ts`): the same tool
//! name, description, input, limits (defaults, floors, caps), prompt sentences, result shape and
//! sentences of a failure.
//!
//! Like the browser core's, the guest is bound to the agent's workspace when the agent mounts
//! file tools ([`crate::files::create_file_tools`]) and `files` is not `Some(false)`: it imports
//! or requires workspace modules by path and calls `fs.readFile` / `fs.writeFile` /
//! `fs.readdir` - each operation only when the file tool for it is mounted, and each under the
//! consent gate of that tool's name ([`files`]). Without file tools it computes only.
//!
//! Where the guest runs: a fresh QuickJS runtime and context on a thread of its own per call
//! (the cores' fresh worker per run; nothing is kept between calls), at most four at once. The
//! limits are QuickJS's own: its memory limit, its stack limit, the interrupt handler's deadline;
//! no `std` / `os` module is compiled in, and `Atomics.wait` cannot block. The agent's side
//! stops waiting at `timeout_ms` + a grace whatever the guest does (the cores' hard stop is a
//! terminated worker; a thread cannot be killed, so the guest's own deadline ends it - see the
//! README, "Where the Rust port differs").
//!
//! Security boundary. Everything that comes back from the guest is bounded again here
//! ([`sanitize_sandbox_result`]); a guest that throws, loops or runs out of memory is a RESULT
//! (`{ ok: false, error }`), only an unusable sandbox or a stopped run is a tool error. Each guard
//! has a test in `tests/sandbox.rs` and a mutation check.

pub mod files;
mod guest;

use crate::error::{Error, Result};
use crate::tools::tool::{AgentTool, ToolCallContext, ToolSet, define_tool};
use crate::undo::with_undo;
use crate::util::{len16, take16};
use files::{
    SandboxFiles, collect_modules, read_workspace_text, sandbox_files_of, sandbox_host_ops,
};
use futures::StreamExt;
use futures::future::BoxFuture;
use futures::stream::FuturesUnordered;
use guest::{GuestProgram, HostLink, HostReply, HostRequest};
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::{Semaphore, oneshot};

/// The tool's name (`RUN_JS_TOOL`).
pub const RUN_JS_TOOL: &str = "run_js";

/// `config.sandbox` (the cores' `ISandboxConfig`): the limits of one run. `None` (or `0`) takes
/// the default; a value is held between the floor and the cap.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SandboxConfig {
    /// Time one run may take, in ms (default 5000, at least 50, at most 60000), counted from the
    /// program's first instruction: starting the engine does not count.
    pub timeout_ms: Option<u64>,
    /// The guest's memory, in bytes (default 32 MiB, at least 16 MiB, at most 256 MiB): QuickJS's
    /// own limit.
    pub memory_limit_bytes: Option<u64>,
    /// What a run returns to the model, stdout and result together, in characters (UTF-16 code
    /// units, as the cores count; default 8000, at least 200, at most 100000).
    pub max_output_chars: Option<u64>,
    /// The longest program accepted, in characters (default 100000, at least 100, at most
    /// 1000000).
    pub max_code_chars: Option<u64>,
    /// `Some(false)`: never bind the guest to the workspace, even when the agent mounts file
    /// tools (the cores' `files: false`).
    pub files: Option<bool>,
}

/// The limits of one run, resolved (`ISandboxLimits`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SandboxLimits {
    pub timeout_ms: u64,
    pub memory_limit_bytes: u64,
    pub max_output_chars: u64,
    pub max_code_chars: u64,
}

const MIB: u64 = 1024 * 1024;

pub const SANDBOX_DEFAULTS: SandboxLimits = SandboxLimits {
    timeout_ms: 5000,
    memory_limit_bytes: 32 * MIB,
    max_output_chars: 8000,
    max_code_chars: 100_000,
};

/// A host cannot configure past these: the tool is for checking a piece of code, not for hosting
/// one.
pub const SANDBOX_CAPS: SandboxLimits = SandboxLimits {
    timeout_ms: 60_000,
    memory_limit_bytes: 256 * MIB,
    max_output_chars: 100_000,
    max_code_chars: 1_000_000,
};

const SANDBOX_FLOORS: SandboxLimits = SandboxLimits {
    timeout_ms: 50,
    memory_limit_bytes: 16 * MIB,
    max_output_chars: 200,
    max_code_chars: 100,
};

/// The extensions a module may have (the cores' `SANDBOX_MODULE_EXTENSIONS`).
pub const SANDBOX_MODULE_EXTENSIONS: [&str; 3] = [".js", ".mjs", ".json"];

pub(crate) const ERROR_NAME_CHARS: usize = 200;
pub(crate) const ERROR_TEXT_CHARS: usize = 4000;
/// Runs at once; further calls wait. Each run is a thread and a heap of its own.
const MAX_CONCURRENT_RUNS: usize = 4;
/// How long the engine may take to start before the sandbox is reported unavailable.
const STARTUP_MS: u64 = 20_000;
/// How long past `timeout_ms` the agent waits for a guest that did not stop by itself.
const GRACE_MS: u64 = 1000;

fn bounded(value: Option<u64>, key: fn(&SandboxLimits) -> u64) -> u64 {
    match value {
        None | Some(0) => key(&SANDBOX_DEFAULTS),
        Some(n) => n.clamp(key(&SANDBOX_FLOORS), key(&SANDBOX_CAPS)),
    }
}

/// The limits of `config.sandbox`, defaulted and held between the floors and the caps
/// (`resolveSandboxLimits`).
pub fn resolve_sandbox_limits(config: &SandboxConfig) -> SandboxLimits {
    SandboxLimits {
        timeout_ms: bounded(config.timeout_ms, |l| l.timeout_ms),
        memory_limit_bytes: bounded(config.memory_limit_bytes, |l| l.memory_limit_bytes),
        max_output_chars: bounded(config.max_output_chars, |l| l.max_output_chars),
        max_code_chars: bounded(config.max_code_chars, |l| l.max_code_chars),
    }
}

/// What the guest threw (`ISandboxError`): guest frames only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SandboxError {
    pub name: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stack: Option<String>,
}

/// What `run_js` returns to the model (`ISandboxResult`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SandboxResult {
    pub ok: bool,
    /// console.log / info / warn / error, in the order they were called.
    pub stdout: String,
    /// The value of the last expression (a module's default export), as JSON data; `None` when
    /// it was `undefined` (`Some(Value::Null)` is the guest's `null`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<SandboxError>,
    /// stdout or result was cut to fit `max_output_chars`.
    pub truncated: bool,
    pub duration_ms: u64,
}

/// The sandbox's prompt sentences, per stage (the stages add them while `run_js` is the
/// sandbox's own tool).
pub const SANDBOX_PLANNER_NOTE: &str = crate::texts::ENGINE__SANDBOX_PLANNER_NOTE;
pub const SANDBOX_SYNTHESIZER_NOTE: &str = crate::texts::ENGINE__SANDBOX_SYNTHESIZER_NOTE;
pub use crate::prompts::sandbox_prompt_note;

/// A string cut to `max` UTF-16 code units (JavaScript's `slice(0, max)`).
pub(crate) fn clip16(s: &str, max: usize) -> String {
    take16(s, max).to_string()
}

fn dirname(path: &str) -> &str {
    match path.rfind('/') {
        Some(i) if i > 0 => &path[..i],
        _ => "/",
    }
}

/// Resolve what the guest asked to load against the file that asked (`resolveModulePath`).
/// `Err` (with a sentence for the model) on anything that is not a workspace file by path: a
/// package, a Node built-in, a path that climbs out of the root, an extension outside the
/// allowed three. In this crate no file is ever there to load: every path it accepts is then
/// refused by the loader ("this sandbox has no files").
pub fn resolve_module_path(base: &str, specifier: &str) -> std::result::Result<String, String> {
    let spec = specifier;
    let relative_or_absolute =
        spec.starts_with("./") || spec.starts_with("../") || spec.starts_with('/');
    if !relative_or_absolute || spec.contains('\\') || spec.contains('\0') {
        return Err(format!(
            "Cannot load \"{}\": the sandbox has no packages and no Node or browser modules - only workspace files by path (\"./lib.js\")",
            clip16(spec, 200)
        ));
    }
    let mut parts: Vec<&str> = if spec.starts_with('/') {
        vec![]
    } else {
        dirname(base).split('/').filter(|s| !s.is_empty()).collect()
    };
    for seg in spec.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if parts.pop().is_none() {
                    return Err(format!(
                        "Cannot load \"{}\": the path leaves the workspace",
                        clip16(spec, 200)
                    ));
                }
            }
            s => parts.push(s),
        }
    }
    let path = format!("/{}", parts.join("/"));
    let lower = path.to_lowercase();
    if !SANDBOX_MODULE_EXTENSIONS
        .iter()
        .any(|ext| lower.ends_with(ext))
    {
        return Err(format!(
            "Cannot load \"{}\": only {} files can be imported",
            clip16(&path, 200),
            SANDBOX_MODULE_EXTENSIONS.join(", ")
        ));
    }
    Ok(path)
}

// ── What comes back ──────────────────────────────────────────────────────────────────────────

fn json_safe(value: &Value, max: usize) -> (Value, bool) {
    let text = value.to_string();
    if len16(&text) > max {
        return (Value::String(clip16(&text, max)), true);
    }
    (value.clone(), false)
}

/// The authoritative shape and size of a run's result (`sanitizeSandboxResult`). The engine
/// already bounds what it produces; this runs on the agent's side and trusts none of it.
pub fn sanitize_sandbox_result(raw: &Value, limits: &SandboxLimits) -> SandboxResult {
    let empty = Map::new();
    let r = raw.as_object().unwrap_or(&empty);
    let max_out = limits.max_output_chars as usize;
    let mut truncated = r.get("truncated") == Some(&Value::Bool(true));
    let mut stdout = r
        .get("stdout")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if len16(&stdout) > max_out {
        stdout = clip16(&stdout, max_out);
        truncated = true;
    }
    let mut ok = r.get("ok") == Some(&Value::Bool(true));
    let result = r.get("result").map(|v| {
        let (value, cut) = json_safe(v, max_out.saturating_sub(len16(&stdout)).max(200));
        truncated |= cut;
        value
    });
    let error = match r.get("error") {
        Some(Value::Object(e)) => {
            ok = false;
            let text = |k: &str| e.get(k).and_then(Value::as_str);
            Some(SandboxError {
                name: clip16(text("name").unwrap_or("Error"), ERROR_NAME_CHARS),
                message: clip16(text("message").unwrap_or(""), ERROR_TEXT_CHARS),
                stack: text("stack")
                    .filter(|s| !s.is_empty())
                    .map(|s| clip16(s, ERROR_TEXT_CHARS)),
            })
        }
        _ if !ok => Some(SandboxError {
            name: "Error".into(),
            message: "the run failed".into(),
            stack: None,
        }),
        _ => None,
    };
    let duration_ms = r
        .get("durationMs")
        .and_then(Value::as_f64)
        .filter(|d| d.is_finite() && *d >= 0.0)
        .map_or(0, |d| d.round() as u64);
    SandboxResult {
        ok,
        stdout,
        result,
        error,
        truncated,
        duration_ms,
    }
}

fn failed(name: &str, message: String) -> SandboxResult {
    SandboxResult {
        ok: false,
        stdout: String::new(),
        result: None,
        error: Some(SandboxError {
            name: name.into(),
            message,
            stack: None,
        }),
        truncated: false,
        duration_ms: 0,
    }
}

fn unavailable(message: &str) -> Error {
    Error::Other(format!("SandboxUnavailableError: {message}"))
}

fn aborted() -> Error {
    Error::Aborted("The run was aborted".into())
}

/// Run one program in a fresh QuickJS runtime on a thread of its own and wait for it - or stop
/// waiting (`runInWorker`). The guest's interrupt handler is the soft stop; the agent's own wait
/// of `timeout_ms` + a grace is the hard one, and it does not depend on anything the guest does.
/// `Err` only when the sandbox itself is unavailable (the thread or the engine did not start) or
/// the run was stopped (`cancel`).
pub async fn run_sandboxed(
    code: &str,
    limits: SandboxLimits,
    cancel: &tokio_util::sync::CancellationToken,
) -> Result<SandboxResult> {
    let program = GuestProgram {
        code: code.to_string(),
        filename: guest::FILENAME.to_string(),
        modules: None,
        ops: vec![],
    };
    run_on_thread(program, limits, cancel, None, None).await
}

/// Serves one `fs` call of the guest on the agent's side: a value (`None` = `undefined`) or the
/// error's message.
type HostCall = Arc<
    dyn Fn(String, Vec<Value>) -> BoxFuture<'static, std::result::Result<Option<Value>, String>>
        + Send
        + Sync,
>;

async fn run_on_thread(
    program: GuestProgram,
    limits: SandboxLimits,
    cancel: &tokio_util::sync::CancellationToken,
    permit: Option<tokio::sync::OwnedSemaphorePermit>,
    host: Option<HostCall>,
) -> Result<SandboxResult> {
    if cancel.is_cancelled() {
        return Err(aborted());
    }
    let started_at = Instant::now();
    // Set when the agent stops waiting: the guest's interrupt handler ends it at once.
    let stop = Arc::new(AtomicBool::new(false));
    let (started_tx, started_rx) = oneshot::channel::<()>();
    let (done_tx, mut done_rx) = oneshot::channel::<Option<Value>>();
    let guest_stop = stop.clone();
    // The guest's line to `host`: requests come here, answers go back to its thread.
    let (mut requests, replies_tx, link) = match &host {
        Some(_) => {
            let (req_tx, req_rx) = tokio::sync::mpsc::unbounded_channel::<HostRequest>();
            let (rep_tx, rep_rx) = std::sync::mpsc::channel::<HostReply>();
            (
                Some(req_rx),
                Some(rep_tx),
                Some(HostLink {
                    requests: req_tx,
                    replies: rep_rx,
                }),
            )
        }
        None => (None, None, None),
    };
    std::thread::Builder::new()
        .name("run_js".into())
        .stack_size(guest::THREAD_STACK_BYTES)
        .spawn(move || {
            // The run's place in the queue is held until the thread is really gone: a guest
            // stuck in a long native call keeps it, and no more threads pile up behind it.
            let _permit = permit;
            let mut started = Some(started_tx);
            let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                guest::run_guest(
                    &program,
                    &limits,
                    &guest_stop,
                    &mut || {
                        if let Some(tx) = started.take() {
                            let _ = tx.send(());
                        }
                    },
                    link,
                )
            }));
            let _ = done_tx.send(outcome.ok());
        })
        .map_err(|_| unavailable("the sandbox thread could not start"))?;

    let stop_guard = StopOnDrop(stop.clone());
    let done = |outcome: Option<Value>| match outcome {
        Some(raw) => {
            let mut result = sanitize_sandbox_result(&raw, &limits);
            result.duration_ms = started_at.elapsed().as_millis() as u64;
            result
        }
        // A panic in the engine: nothing of it (a message, a path) is the model's business.
        None => failed(
            "SandboxError",
            "the sandbox stopped unexpectedly: the engine failed".into(),
        ),
    };
    let finish = |result: SandboxResult| {
        let mut result = result;
        result.duration_ms = started_at.elapsed().as_millis() as u64;
        result
    };

    // The engine's own start (the runtime, the bootstrap) is bounded on its own.
    tokio::select! {
        r = started_rx => {
            if r.is_err() {
                // The thread ended before the program started: its answer says why.
                return match (&mut done_rx).await {
                    Ok(outcome) => Ok(done(outcome)),
                    Err(_) => Err(unavailable("the sandbox engine failed")),
                };
            }
        }
        r = &mut done_rx => {
            return match r {
                Ok(outcome) => Ok(done(outcome)),
                Err(_) => Err(unavailable("the sandbox engine failed")),
            };
        }
        _ = tokio::time::sleep(Duration::from_millis(STARTUP_MS)) => {
            return Err(unavailable("the sandbox did not start in time"));
        }
        _ = cancel.cancelled() => return Err(aborted()),
    }
    // The hard stop: `timeout_ms` + the grace, not running while a file call is served (the
    // agent may be asking the person), and armed afresh once none is.
    let hard_stop = || {
        Box::pin(tokio::time::sleep(Duration::from_millis(
            limits.timeout_ms + GRACE_MS,
        )))
    };
    let mut kill = Some(hard_stop());
    let mut serving = FuturesUnordered::new();
    loop {
        let open = requests.is_some();
        tokio::select! {
            r = &mut done_rx => return match r {
                Ok(outcome) => Ok(done(outcome)),
                Err(_) => Ok(finish(failed(
                    "SandboxError",
                    "the sandbox stopped unexpectedly: the engine failed".into(),
                ))),
            },
            request = async {
                match requests.as_mut() {
                    Some(r) => r.recv().await,
                    None => std::future::pending().await,
                }
            }, if open => match (request, &host) {
                (Some(HostRequest { id, op, args }), Some(host)) => {
                    kill = None;
                    let call = host(op, args);
                    serving.push(async move { (id, call.await) });
                }
                // The guest is done asking (its thread is ending).
                _ => requests = None,
            },
            Some((id, answer)) = serving.next(), if !serving.is_empty() => {
                if let Some(tx) = &replies_tx {
                    let _ = tx.send(HostReply { id, answer });
                }
                if serving.is_empty() {
                    kill = Some(hard_stop());
                }
            }
            _ = async {
                match kill.as_mut() {
                    Some(k) => k.await,
                    None => std::future::pending().await,
                }
            }, if kill.is_some() => {
                drop(stop_guard);
                return Ok(finish(failed(
                    "TimeoutError",
                    format!(
                        "the run was killed after {} ms (timeoutMs): it did not stop by itself",
                        limits.timeout_ms
                    ),
                )));
            }
            _ = cancel.cancelled() => return Err(aborted()),
        }
    }
}

/// Tells the guest to stop when the agent stops waiting for it (a result, a timeout, a stop, a
/// dropped future).
struct StopOnDrop(Arc<AtomicBool>);

impl Drop for StopOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::SeqCst);
    }
}

fn describe_tool(limits: &SandboxLimits, files: bool) -> String {
    format!(
        "Run JavaScript in an isolated sandbox and get back what it printed (console.log) and the value of its last expression. \
Use it to actually execute code you wrote - a function on test data, a calculation, a parser on a sample - instead of predicting its output. \
Plain JavaScript on QuickJS (ES2023, top-level await, setTimeout): no Node or browser APIs, no network{}. \
{}Limits: {} ms, {} MiB. \
A failing program returns {{ ok: false, error }} with its stack: read it and fix the code.",
        // The Node core's words without a workspace, the browser core's with one.
        if files {
            ", no packages"
        } else {
            ", no files, no packages"
        },
        if files {
            "Workspace files: import or require them by relative path (.js, .mjs, .json), or use the async fs.readFile(path), fs.writeFile(path, text), fs.readdir(path). "
        } else {
            ""
        },
        limits.timeout_ms,
        crate::util::js_round(limits.memory_limit_bytes as f64 / MIB as f64)
    )
}

/// `run_js({ code })` (`createSandboxTool`): run a program the model wrote and return what it
/// printed and its last value. A guest that throws, loops or runs out of memory is a RESULT
/// (`{ ok: false, error }`), so the model reads it and fixes its code; only an unusable sandbox
/// is a tool error. Not read-only for the approval gate (`ask-writes` asks before each run), and
/// marked as running code (asked whenever the run acts on an MCP server's skill). Computation
/// only: no workspace (see [`create_sandbox_tool_with`]).
pub fn create_sandbox_tool(config: &SandboxConfig) -> AgentTool {
    create_sandbox_tool_with(config, &ToolSet::new())
}

fn tool_error(message: String) -> Error {
    Error::Other(message)
}

/// `run_js` bound to the workspace of the file tools among `mounted` (the agent's tools after
/// its allow / exclude filters), unless `config.files` is `Some(false)` (`createSandbox`): the
/// input takes `entry` (a workspace .js / .mjs file) instead of `code` while a read tool is
/// mounted; the modules a program names by literal path are read (and asked about) before the
/// run, and each `fs` call is served here, under the file tool that grants it.
pub fn create_sandbox_tool_with(config: &SandboxConfig, mounted: &ToolSet) -> AgentTool {
    let limits = resolve_sandbox_limits(config);
    let files = if config.files == Some(false) {
        None
    } else {
        sandbox_files_of(mounted)
    };
    let with_files = files.as_ref().is_some_and(|f| f.read.is_some());
    let queue = Arc::new(Semaphore::new(MAX_CONCURRENT_RUNS));
    let mut properties = json!({
        "code": {
            "type": "string",
            "description": "The program. Print with console.log; the value of the last expression is returned as \"result\"."
        }
    });
    let mut schema = json!({"type": "object", "additionalProperties": false});
    if with_files {
        properties["entry"] = json!({
            "type": "string",
            "description": "Instead of \"code\": the path of a workspace .js / .mjs file to run, e.g. \"/main.js\"."
        });
    } else {
        schema["required"] = json!(["code"]);
    }
    schema["properties"] = properties;
    let bound = files.is_some();
    let files = files.map(Arc::new);
    let mut tool = define_tool(
        describe_tool(&limits, bound),
        schema,
        move |input: Value, ctx: ToolCallContext| {
            let queue = queue.clone();
            let files = files.clone();
            async move {
                let text = |key: &str| {
                    input
                        .get(key)
                        .and_then(Value::as_str)
                        .filter(|c| !c.trim().is_empty())
                        .map(str::to_string)
                };
                let (code, entry) = (text("code"), text("entry"));
                let readable = files.as_ref().filter(|f| f.read.is_some());
                if entry.is_some() && readable.is_none() {
                    return Err(tool_error(format!(
                        "{RUN_JS_TOOL}: \"entry\" needs workspace files; pass the program as \"code\""
                    )));
                }
                if code.is_some() == entry.is_some() {
                    return Err(tool_error(match (&files, readable) {
                        (None, _) => format!("{RUN_JS_TOOL}: \"code\" is empty"),
                        (Some(_), Some(_)) => format!(
                            "{RUN_JS_TOOL}: pass either \"code\" or \"entry\" (a workspace file)"
                        ),
                        (Some(_), None) => format!("{RUN_JS_TOOL}: pass \"code\""),
                    }));
                }
                let run = ctx.run.clone();
                let (code, filename) = match (code, entry, readable) {
                    (_, Some(entry), Some(f)) => {
                        let filename = crate::files::normalize_path(&entry).map_err(tool_error)?;
                        let lower = filename.to_lowercase();
                        if !(lower.ends_with(".js") || lower.ends_with(".mjs")) {
                            return Err(tool_error(format!(
                                "{RUN_JS_TOOL}: \"entry\" must be a .js or .mjs file, got \"{filename}\""
                            )));
                        }
                        let code = read_workspace_text(
                            f,
                            &filename,
                            run.as_ref(),
                            limits.max_code_chars as usize,
                        )
                        .await?;
                        (code, filename)
                    }
                    (code, _, _) => (code.unwrap_or_default(), guest::FILENAME.to_string()),
                };
                let chars = len16(&code);
                if chars as u64 > limits.max_code_chars {
                    return Err(tool_error(format!(
                        "{RUN_JS_TOOL}: the code is {chars} characters; the limit is {}",
                        limits.max_code_chars
                    )));
                }
                let mut program = GuestProgram {
                    code,
                    filename,
                    modules: None,
                    ops: vec![],
                };
                let mut host: Option<HostCall> = None;
                if let Some(f) = &files {
                    program.modules = Some(
                        collect_modules(
                            f,
                            &program.code,
                            &program.filename,
                            run.as_ref(),
                            limits.max_code_chars as usize,
                        )
                        .await,
                    );
                    program.ops = sandbox_host_ops(f);
                    host = Some(file_host(f.clone(), run.clone()));
                }
                let permit = tokio::select! {
                    p = queue.acquire_owned() => p.map_err(|_| unavailable("the sandbox is closed"))?,
                    _ = ctx.cancel.cancelled() => return Err(aborted()),
                };
                let result = run_on_thread(program, limits, &ctx.cancel, Some(permit), host).await?;
                serde_json::to_value(result).map_err(|e| Error::Other(e.to_string()))
            }
        },
    )
    .code_execution(true);
    tool.sandbox = true;
    tool.sandbox_files = bound;
    // What it does to the workspace it records itself, write by write, and it can do nothing
    // else; as a whole it is never said to be one that can be undone, for what it will write is
    // not known.
    with_undo(tool, |_, _| async { false })
}

/// The `fs` calls of one run, served against the workspace (`createFileHost`).
fn file_host(files: Arc<SandboxFiles>, run: Option<Arc<crate::tools::wrap::ToolRun>>) -> HostCall {
    Arc::new(move |op: String, args: Vec<Value>| {
        let files = files.clone();
        let run = run.clone();
        Box::pin(async move {
            files::serve_file_call(&files, run.as_ref(), &op, &args)
                .await
                .map_err(|e| e.to_string())
        })
    })
}

/// The tools `config.sandbox` turns on (`createSandboxTools`): none when it is off - nothing is
/// created, no engine, no thread.
pub fn create_sandbox_tools(config: Option<&SandboxConfig>) -> Option<ToolSet> {
    create_sandbox_tools_with(config, &ToolSet::new())
}

/// [`create_sandbox_tools`] with the agent's mounted tools: file tools among them bind the
/// guest to their workspace (see [`create_sandbox_tool_with`]).
pub fn create_sandbox_tools_with(
    config: Option<&SandboxConfig>,
    mounted: &ToolSet,
) -> Option<ToolSet> {
    let config = config?;
    let mut tools = ToolSet::new();
    tools.insert(
        RUN_JS_TOOL.to_string(),
        create_sandbox_tool_with(config, mounted),
    );
    Some(tools)
}
