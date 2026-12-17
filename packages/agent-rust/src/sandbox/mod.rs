//! `config.sandbox`: the `run_js` tool (cargo feature `sandbox`, off by default) - the model's
//! JavaScript runs in QuickJS (quickjs-ng through the `rquickjs` crate, both MIT), never in the
//! agent's own process memory as Rust code. The port of the Node core's `sandbox.ts` and the
//! agent's side of `sandbox-engine.ts` (the browser core's `sandbox/engine.ts`): the same tool
//! name, description, input, limits (defaults, floors, caps), prompt sentences, result shape and
//! sentences of a failure.
//!
//! Like the Node core's, this sandbox computes only: the crate has no workspace to bind, so the
//! guest gets no loader for files and no `fs` (the browser core binds its virtual file system).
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

mod guest;

use crate::error::{Error, Result};
use crate::tools::tool::{AgentTool, ToolCallContext, ToolSet, define_tool};
use crate::util::{len16, take16};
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
    run_on_thread(code.to_string(), limits, cancel, None).await
}

async fn run_on_thread(
    code: String,
    limits: SandboxLimits,
    cancel: &tokio_util::sync::CancellationToken,
    permit: Option<tokio::sync::OwnedSemaphorePermit>,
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
    std::thread::Builder::new()
        .name("run_js".into())
        .stack_size(guest::THREAD_STACK_BYTES)
        .spawn(move || {
            // The run's place in the queue is held until the thread is really gone: a guest
            // stuck in a long native call keeps it, and no more threads pile up behind it.
            let _permit = permit;
            let mut started = Some(started_tx);
            let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                guest::run_guest(&code, &limits, &guest_stop, &mut || {
                    if let Some(tx) = started.take() {
                        let _ = tx.send(());
                    }
                })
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
    tokio::select! {
        r = &mut done_rx => match r {
            Ok(outcome) => Ok(done(outcome)),
            Err(_) => Ok(finish(failed(
                "SandboxError",
                "the sandbox stopped unexpectedly: the engine failed".into(),
            ))),
        },
        _ = tokio::time::sleep(Duration::from_millis(limits.timeout_ms + GRACE_MS)) => {
            drop(stop_guard);
            Ok(finish(failed(
                "TimeoutError",
                format!(
                    "the run was killed after {} ms (timeoutMs): it did not stop by itself",
                    limits.timeout_ms
                ),
            )))
        }
        _ = cancel.cancelled() => Err(aborted()),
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

fn describe_tool(limits: &SandboxLimits) -> String {
    format!(
        "Run JavaScript in an isolated sandbox and get back what it printed (console.log) and the value of its last expression. \
Use it to actually execute code you wrote - a function on test data, a calculation, a parser on a sample - instead of predicting its output. \
Plain JavaScript on QuickJS (ES2023, top-level await, setTimeout): no Node or browser APIs, no network, no files, no packages. \
Limits: {} ms, {} MiB. \
A failing program returns {{ ok: false, error }} with its stack: read it and fix the code.",
        limits.timeout_ms,
        crate::util::js_round(limits.memory_limit_bytes as f64 / MIB as f64)
    )
}

/// `run_js({ code })` (`createSandboxTool`): run a program the model wrote and return what it
/// printed and its last value. A guest that throws, loops or runs out of memory is a RESULT
/// (`{ ok: false, error }`), so the model reads it and fixes its code; only an unusable sandbox
/// is a tool error. Not read-only for the approval gate (`ask-writes` asks before each run), and
/// marked as running code (asked whenever the run acts on an MCP server's skill).
pub fn create_sandbox_tool(config: &SandboxConfig) -> AgentTool {
    let limits = resolve_sandbox_limits(config);
    let queue = Arc::new(Semaphore::new(MAX_CONCURRENT_RUNS));
    let mut tool = define_tool(
        describe_tool(&limits),
        json!({
            "type": "object",
            "properties": {
                "code": {
                    "type": "string",
                    "description": "The program. Print with console.log; the value of the last expression is returned as \"result\"."
                }
            },
            "required": ["code"],
            "additionalProperties": false
        }),
        move |input: Value, ctx: ToolCallContext| {
            let queue = queue.clone();
            async move {
                let code = match input.get("code").and_then(Value::as_str) {
                    Some(c) if !c.trim().is_empty() => c.to_string(),
                    _ => {
                        return Err(Error::Other(format!(
                            "{RUN_JS_TOOL}: \"code\" is empty"
                        )));
                    }
                };
                let chars = len16(&code);
                if chars as u64 > limits.max_code_chars {
                    return Err(Error::Other(format!(
                        "{RUN_JS_TOOL}: the code is {chars} characters; the limit is {}",
                        limits.max_code_chars
                    )));
                }
                let permit = tokio::select! {
                    p = queue.acquire_owned() => p.map_err(|_| unavailable("the sandbox is closed"))?,
                    _ = ctx.cancel.cancelled() => return Err(aborted()),
                };
                let result = run_on_thread(code, limits, &ctx.cancel, Some(permit)).await?;
                serde_json::to_value(result).map_err(|e| Error::Other(e.to_string()))
            }
        },
    )
    .code_execution(true);
    tool.sandbox = true;
    tool
}

/// The tools `config.sandbox` turns on (`createSandboxTools`): none when it is off - nothing is
/// created, no engine, no thread.
pub fn create_sandbox_tools(config: Option<&SandboxConfig>) -> Option<ToolSet> {
    let config = config?;
    let mut tools = ToolSet::new();
    tools.insert(RUN_JS_TOOL.to_string(), create_sandbox_tool(config));
    Some(tools)
}
