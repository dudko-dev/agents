//! One run of the guest in a fresh QuickJS runtime: the port of `runGuest` in the cores'
//! `sandbox-engine.ts` (the browser core's `sandbox/engine.ts`) and of the Dart port's
//! `dudko_agent_quickjs` guest - the same bootstrap (`bootstrap.js`, a copy of the browser
//! core's `BOOTSTRAP`, character for character: `tests/sandbox.rs` compares them), the same
//! clock, timers, results and error sentences.
//!
//! It runs on the calling thread (a thread of its own per run, `mod.rs`) and never touches the
//! agent's async runtime. Timers are a queue here: the thread sleeps until the next one is due.
//!
//! Security boundary. The limits are QuickJS's own: its memory limit, its stack limit, the
//! interrupt handler's deadline (and the agent's stop), no blocking `Atomics.wait` (QuickJS's
//! default for a new runtime), no `std` / `os` module (`rquickjs` compiles neither), no loader
//! but ours (every specifier judged; only the workspace modules handed over before the run are
//! there to load), the `fs` operations only as the agent's side serves them (counted, and the
//! wall clock not judged while one waits: the agent may be asking the person), and the output
//! cap as the guest prints.

use super::files::SANDBOX_MAX_HOST_CALLS;
use super::{ERROR_NAME_CHARS, ERROR_TEXT_CHARS, SandboxLimits, clip16, resolve_module_path};
use crate::util::len16;
use regex::Regex;
use rquickjs::context::EvalOptions;
use rquickjs::loader::{ImportAttributes, Loader, Resolver};
use rquickjs::promise::PromiseState;
use rquickjs::{Context, Ctx, Exception, Function, Module, Object, Runtime, Value};
use serde_json::{Map, Value as Json, json};
use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

/// The browser core's `BOOTSTRAP`: console, the printer, the result's serializer, error reading,
/// timers, `require`. It shares its realm with the program and may be tampered with by it -
/// which only ever damages the program's own output: the host takes nothing from it but strings.
pub const BOOTSTRAP: &str = include_str!("bootstrap.js");

/// The run's thread: room for QuickJS's own stack budget and the Rust frames around it.
pub(crate) const THREAD_STACK_BYTES: usize = 4 * 1024 * 1024;
/// QuickJS's stack check (the cores' `GUEST_STACK_BYTES`).
pub const GUEST_STACK_BYTES: usize = 256 * 1024;
const MAX_TIMERS: usize = 1000;
const BOOTSTRAP_FILE: &str = "<sandbox>";
/// The file a program given as `code` runs as.
pub(crate) const FILENAME: &str = "/main.js";
/// The longest arguments of one `fs` call, in characters (the cores' `maxCall`).
const MAX_CALL_CHARS: usize = 1_000_000 + 2000;

/// The promise side of `fs`: `host.call` returns a promise the agent's answer settles. Made
/// before the bootstrap, with the realm's own `Promise` and `Error`; the guest never sees it.
const HOST_CALLS: &str = r#"(function (send) {
  var P = Promise, E = Error, waiting = Object.create(null);
  return {
    call: function (op, text) {
      var id = send(op, text);
      return new P(function (resolve, reject) { waiting[id] = [resolve, reject]; });
    },
    answer: function (id, ok, text) {
      var w = waiting[id];
      if (!w) return;
      delete waiting[id];
      if (ok) w[0](text); else w[1](new E(text));
    }
  };
})"#;

/// One program: its source, the file it runs as, the workspace modules it may load (`None`: no
/// workspace at all) and the `fs` operations the guest gets.
#[derive(Debug, Clone)]
pub(crate) struct GuestProgram {
    pub code: String,
    pub filename: String,
    pub modules: Option<BTreeMap<String, String>>,
    pub ops: Vec<String>,
}

/// One `fs` call of the guest, for the agent's side.
#[derive(Debug)]
pub(crate) struct HostRequest {
    pub id: u64,
    pub op: String,
    pub args: Vec<Json>,
}

/// The agent's answer to one call: a value (`None` = `undefined`) or the error's message.
#[derive(Debug)]
pub(crate) struct HostReply {
    pub id: u64,
    pub answer: std::result::Result<Option<Json>, String>,
}

/// The guest's line to the agent's side: requests out (the agent's async runtime), answers in
/// (this thread).
pub(crate) struct HostLink {
    pub requests: tokio::sync::mpsc::UnboundedSender<HostRequest>,
    pub replies: std::sync::mpsc::Receiver<HostReply>,
}
/// The longest a waiting thread sleeps before it looks at the agent's stop again.
const POLL: Duration = Duration::from_millis(10);

// Static import / export declarations make the program an ES module (its result is then the
// default export); everything else is a script whose result is its last expression.
static LOOKS_LIKE_MODULE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(^|[\n;])\s*(import\s*[\w$*{'"]|export\s+[\w$*{])"#).unwrap());

pub(crate) fn looks_like_module(code: &str) -> bool {
    LOOKS_LIKE_MODULE.is_match(code)
}

/// What the guest asked for and printed: shared by the host functions, the interrupt handler and
/// the loop (one thread).
struct Shared {
    limits: SandboxLimits,
    stop: Arc<AtomicBool>,
    program_at: Cell<Option<Instant>>,
    finished: Cell<bool>,
    interrupted: Cell<bool>,
    out: RefCell<String>,
    out_chars: Cell<usize>,
    truncated: Cell<bool>,
    /// Timer id -> (due, order it was set in).
    timers: RefCell<BTreeMap<u64, (Instant, u64)>>,
    seq: Cell<u64>,
    /// Time spent inside the guest, and when the current entry began.
    cpu: Cell<Duration>,
    entry_at: Cell<Option<Instant>>,
    /// Time spent waiting for the agent to serve an `fs` call, and since when it waits now.
    wait: Cell<Duration>,
    waiting_since: Cell<Option<Instant>>,
    /// `fs` calls sent and not answered yet; all of them in this run.
    pending: Cell<usize>,
    host_calls: Cell<usize>,
    call_seq: Cell<u64>,
    ops: Vec<String>,
    requests: Option<tokio::sync::mpsc::UnboundedSender<HostRequest>>,
}

impl Shared {
    fn timeout(&self) -> Duration {
        Duration::from_millis(self.limits.timeout_ms)
    }

    fn cpu_used(&self) -> Duration {
        self.cpu.get()
            + self
                .entry_at
                .get()
                .map_or(Duration::ZERO, |at| at.elapsed())
    }

    /// The program's wall clock, less the time it waited for the agent to serve a file call.
    fn wall_used(&self) -> Duration {
        let Some(at) = self.program_at.get() else {
            return Duration::ZERO;
        };
        let waited = self.wait.get()
            + self
                .waiting_since
                .get()
                .map_or(Duration::ZERO, |w| w.elapsed());
        at.elapsed().saturating_sub(waited)
    }

    /// Over its time (the cores' `overTime`): the time inside the guest, or - while no file
    /// call waits - the wall clock; or the agent stopped waiting.
    fn over_time(&self) -> bool {
        self.stop.load(Ordering::SeqCst)
            || self.cpu_used() > self.timeout()
            || (self.pending.get() == 0 && self.wall_used() > self.timeout())
    }

    fn log(&self, level: &str, text: &str) {
        let max = self.limits.max_output_chars as usize;
        let used = self.out_chars.get();
        if used >= max {
            self.truncated.set(true);
            return;
        }
        let mut line = format!(
            "{}{}\n",
            if level.is_empty() {
                String::new()
            } else {
                format!("[{level}] ")
            },
            text
        );
        let mut chars = len16(&line);
        if used + chars > max {
            line = clip16(&line, max - used);
            chars = len16(&line);
            self.truncated.set(true);
        }
        self.out.borrow_mut().push_str(&line);
        self.out_chars.set(used + chars);
    }
}

/// The loader: every specifier is judged by `resolve_module_path`, and only a path among the
/// modules handed over before the run is there to load. Always installed, so that
/// `import('node:fs')` fails with a sentence the model can act on.
struct Files(Option<Arc<BTreeMap<String, String>>>);

impl Files {
    fn load(&self, path: &str) -> std::result::Result<&str, String> {
        let Some(modules) = &self.0 else {
            return Err(no_files(path));
        };
        modules.get(path).map(String::as_str).ok_or_else(|| {
            format!(
                "Cannot load \"{}\": no such file in the workspace (a module must exist before the run and be named by a literal path)",
                clip16(path, 200)
            )
        })
    }
}

impl Resolver for Files {
    fn resolve<'js>(
        &mut self,
        ctx: &Ctx<'js>,
        base: &str,
        name: &str,
        _attributes: Option<ImportAttributes<'js>>,
    ) -> rquickjs::Result<String> {
        resolve_module_path(base, name).map_err(|m| Exception::throw_message(ctx, &m))
    }
}

impl Loader for Files {
    fn load<'js>(
        &mut self,
        ctx: &Ctx<'js>,
        name: &str,
        _attributes: Option<ImportAttributes<'js>>,
    ) -> rquickjs::Result<Module<'js, rquickjs::module::Declared>> {
        let source = Files::load(self, name).map_err(|m| Exception::throw_message(ctx, &m))?;
        let source = if name.to_lowercase().ends_with(".json") {
            format!(
                "export default JSON.parse({})",
                Json::String(source.to_string())
            )
        } else {
            source.to_string()
        };
        Module::declare(ctx.clone(), name, source)
    }
}

fn no_files(path: &str) -> String {
    format!(
        "Cannot load \"{}\": this sandbox has no files",
        clip16(path, 200)
    )
}

fn error_json(name: &str, message: String) -> Json {
    json!({"name": name, "message": message})
}

/// Run one program and return what it printed and returned, as the cores' raw result object
/// (`{ ok, stdout, result?, error?, truncated, durationMs }`) - the agent's side sanitizes it.
/// Never fails for anything the GUEST did: a throw, a timeout, running out of memory are results.
/// `on_start` is called right before the program is evaluated (the clock starts there).
pub(crate) fn run_guest(
    program: &GuestProgram,
    limits: &SandboxLimits,
    stop: &Arc<AtomicBool>,
    on_start: &mut dyn FnMut(),
    link: Option<HostLink>,
) -> Json {
    let clock = Instant::now();
    let (requests, replies) = match link {
        Some(l) => (Some(l.requests), Some(l.replies)),
        None => (None, None),
    };
    let shared = Rc::new(Shared {
        limits: *limits,
        stop: stop.clone(),
        program_at: Cell::new(None),
        finished: Cell::new(false),
        interrupted: Cell::new(false),
        out: RefCell::new(String::new()),
        out_chars: Cell::new(0),
        truncated: Cell::new(false),
        timers: RefCell::new(BTreeMap::new()),
        seq: Cell::new(0),
        cpu: Cell::new(Duration::ZERO),
        entry_at: Cell::new(None),
        wait: Cell::new(Duration::ZERO),
        waiting_since: Cell::new(None),
        pending: Cell::new(0),
        host_calls: Cell::new(0),
        call_seq: Cell::new(0),
        ops: if requests.is_some() {
            program.ops.clone()
        } else {
            vec![]
        },
        requests,
    });
    let modules = program.modules.clone().map(Arc::new);
    let outcome = match Runtime::new() {
        Ok(rt) => {
            rt.set_memory_limit(limits.memory_limit_bytes as usize);
            rt.set_max_stack_size(GUEST_STACK_BYTES);
            let sh = shared.clone();
            rt.set_interrupt_handler(Some(Box::new(move || {
                if sh.finished.get() || sh.over_time() {
                    sh.interrupted.set(true);
                    true
                } else {
                    false
                }
            })));
            rt.set_loader(Files(modules.clone()), Files(modules.clone()));
            match Context::full(&rt) {
                Ok(context) => context.with(|ctx| {
                    Run::new(ctx, shared.clone(), modules, replies).go(program, on_start)
                }),
                Err(_) => Outcome::failed("SandboxError", "the sandbox runtime failed to start"),
            }
        }
        Err(_) => Outcome::failed("SandboxError", "the sandbox runtime failed to start"),
    };
    let mut raw = Map::new();
    raw.insert("ok".into(), Json::Bool(outcome.error.is_none()));
    raw.insert("stdout".into(), Json::String(shared.out.borrow().clone()));
    if let Some(result) = outcome.result {
        raw.insert("result".into(), result);
    }
    if let Some(error) = outcome.error {
        raw.insert("error".into(), error);
    }
    raw.insert(
        "truncated".into(),
        Json::Bool(shared.truncated.get() || outcome.truncated),
    );
    raw.insert(
        "durationMs".into(),
        json!(clock.elapsed().as_millis() as u64),
    );
    Json::Object(raw)
}

#[derive(Default)]
struct Outcome {
    error: Option<Json>,
    result: Option<Json>,
    truncated: bool,
}

impl Outcome {
    fn failed(name: &str, message: &str) -> Self {
        Outcome {
            error: Some(error_json(name, message.into())),
            ..Default::default()
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum MainKind {
    /// The async-script wrapper (`{ value }`).
    Script,
    /// A module's evaluation (then the namespace's default).
    Module,
    /// The result itself.
    Value,
}

struct Internals<'js> {
    fire: Function<'js>,
    serialize: Function<'js>,
    describe: Function<'js>,
    answer: Function<'js>,
}

struct Run<'js> {
    ctx: Ctx<'js>,
    sh: Rc<Shared>,
    modules: Option<Arc<BTreeMap<String, String>>>,
    replies: Option<std::sync::mpsc::Receiver<HostReply>>,
    internals: Option<Internals<'js>>,
    main: Option<Value<'js>>,
    module: Option<Module<'js, rquickjs::module::Evaluated>>,
    kind: MainKind,
    outcome: Option<Outcome>,
}

impl<'js> Run<'js> {
    fn new(
        ctx: Ctx<'js>,
        sh: Rc<Shared>,
        modules: Option<Arc<BTreeMap<String, String>>>,
        replies: Option<std::sync::mpsc::Receiver<HostReply>>,
    ) -> Self {
        Run {
            ctx,
            sh,
            modules,
            replies,
            internals: None,
            main: None,
            module: None,
            kind: MainKind::Value,
            outcome: None,
        }
    }

    fn finish(&mut self, error: Option<Json>, result: Option<Json>, truncated: bool) {
        if self.sh.finished.get() {
            return;
        }
        self.sh.finished.set(true);
        self.sh.timers.borrow_mut().clear();
        self.outcome = Some(Outcome {
            error,
            result,
            truncated,
        });
    }

    fn fail(&mut self, error: Json) {
        self.finish(Some(error), None, false);
    }

    fn timed_out(&self) -> Json {
        error_json(
            "TimeoutError",
            format!(
                "the run was stopped after {} ms (timeoutMs)",
                self.sh.limits.timeout_ms
            ),
        )
    }

    fn out_of_memory(&self) -> Json {
        error_json(
            "InternalError",
            format!(
                "out of memory: the run reached its memory limit (memoryLimitBytes: {})",
                self.sh.limits.memory_limit_bytes
            ),
        )
    }

    /// The exception now pending (after an `Err` from the engine).
    fn caught(&self) -> Value<'js> {
        self.ctx.catch()
    }

    /// Read a guest error. Runs guest code (getters) under the current deadline.
    fn describe(&self, handle: Value<'js>) -> Json {
        if self.sh.interrupted.get() {
            return self.timed_out();
        }
        let raw: Option<Vec<Json>> = self.internals.as_ref().and_then(|i| {
            let text: rquickjs::Result<String> = i.describe.call((handle.clone(),));
            match text {
                Ok(t) => serde_json::from_str::<Vec<Json>>(&t).ok(),
                Err(_) => {
                    let _ = self.caught();
                    None
                }
            }
        });
        if self.sh.interrupted.get() {
            return self.timed_out();
        }
        let raw = match raw {
            Some(r) => r,
            None => {
                let text = handle
                    .as_string()
                    .and_then(|s| s.to_string().ok())
                    .unwrap_or_else(|| {
                        if handle.is_null() {
                            "null".into()
                        } else {
                            String::new()
                        }
                    });
                if text.is_empty() && !handle.is_null() {
                    return error_json(
                        "Error",
                        "the program threw an error that could not be read".into(),
                    );
                }
                vec![json!("Error"), json!(text), json!("")]
            }
        };
        let s = |i: usize| match raw.get(i) {
            Some(Json::String(s)) => s.clone(),
            Some(Json::Null) | None => String::new(),
            Some(other) => other.to_string(),
        };
        let (name, message, stack) = (s(0), s(1), s(2));
        // QuickJS's own refusal of an allocation (its memory limit).
        if name == "InternalError" && message == "out of memory" {
            return self.out_of_memory();
        }
        let frames = stack
            .split('\n')
            .filter(|line| !line.trim().is_empty() && !line.contains(BOOTSTRAP_FILE))
            .collect::<Vec<_>>()
            .join("\n");
        let mut e = Map::new();
        e.insert(
            "name".into(),
            json!(clip16(
                if name.is_empty() { "Error" } else { &name },
                ERROR_NAME_CHARS
            )),
        );
        e.insert("message".into(), json!(clip16(&message, ERROR_TEXT_CHARS)));
        if !frames.is_empty() {
            e.insert("stack".into(), json!(clip16(&frames, ERROR_TEXT_CHARS)));
        }
        Json::Object(e)
    }

    /// The host functions and the bootstrap: the engine's own start, not on the guest's clock.
    fn boot(&mut self, filename: &str) -> rquickjs::Result<()> {
        let ctx = self.ctx.clone();
        let host = Object::new(ctx.clone())?;
        let sh = self.sh.clone();
        host.set(
            "log",
            Function::new(ctx.clone(), move |level: String, text: String| {
                sh.log(&level, &text)
            })?,
        )?;
        let sh = self.sh.clone();
        host.set(
            "timer",
            Function::new(
                ctx.clone(),
                move |ctx: Ctx<'js>, id: f64, ms: f64| -> rquickjs::Result<()> {
                    let id = id as u64;
                    let mut timers = sh.timers.borrow_mut();
                    if !timers.contains_key(&id) && timers.len() >= MAX_TIMERS {
                        return Err(Exception::throw_range(&ctx, "too many timers"));
                    }
                    let ms = if ms.is_finite() && ms > 0.0 { ms } else { 0.0 };
                    let seq = sh.seq.get() + 1;
                    sh.seq.set(seq);
                    timers.insert(
                        id,
                        (Instant::now() + Duration::from_secs_f64(ms / 1000.0), seq),
                    );
                    Ok(())
                },
            )?,
        )?;
        let sh = self.sh.clone();
        host.set(
            "clear",
            Function::new(ctx.clone(), move |id: f64| {
                sh.timers.borrow_mut().remove(&(id as u64));
            })?,
        )?;
        let sh = self.sh.clone();
        let send = Function::new(
            ctx.clone(),
            move |ctx: Ctx<'js>, op: String, text: String| -> rquickjs::Result<f64> {
                let Some(requests) = sh.requests.as_ref().filter(|_| sh.ops.contains(&op)) else {
                    return Err(Exception::throw_message(
                        &ctx,
                        &format!("fs.{} is not available in this sandbox", clip16(&op, 40)),
                    ));
                };
                let calls = sh.host_calls.get() + 1;
                sh.host_calls.set(calls);
                if calls > SANDBOX_MAX_HOST_CALLS {
                    return Err(Exception::throw_range(
                        &ctx,
                        &format!(
                            "too many file operations in one run (limit {SANDBOX_MAX_HOST_CALLS})"
                        ),
                    ));
                }
                let args = serde_json::from_str::<Vec<Json>>(&text).unwrap_or_default();
                if sh.pending.get() == 0 {
                    sh.waiting_since.set(Some(Instant::now()));
                }
                sh.pending.set(sh.pending.get() + 1);
                let id = sh.call_seq.get() + 1;
                sh.call_seq.set(id);
                // The agent's side gone: no answer comes, and the loop says so.
                let _ = requests.send(HostRequest { id, op, args });
                Ok(id as f64)
            },
        )?;
        let calls: Function = ctx.eval_with_options(HOST_CALLS, options(BOOTSTRAP_FILE))?;
        let calls: Object = calls.call((send,))?;
        host.set("call", calls.get::<_, Function>("call")?)?;
        let answer: Function = calls.get("answer")?;
        host.set(
            "resolve",
            Function::new(
                ctx.clone(),
                move |ctx: Ctx<'js>, base: String, spec: String| -> rquickjs::Result<String> {
                    resolve_module_path(&base, &spec)
                        .map_err(|m| Exception::throw_message(&ctx, &m))
                },
            )?,
        )?;
        let files = Files(self.modules.clone());
        host.set(
            "compile",
            Function::new(
                ctx.clone(),
                move |ctx: Ctx<'js>, path: String| -> rquickjs::Result<Value<'js>> {
                    let source = files
                        .load(&path)
                        .map_err(|m| Exception::throw_message(&ctx, &m))?;
                    if path.to_lowercase().ends_with(".json") {
                        return rquickjs::String::from_str(ctx.clone(), source)
                            .map(|s| s.into_value());
                    }
                    ctx.eval_with_options(
                        format!(
                            "(function (module, exports, require, __filename, __dirname) {{{source}\n}})"
                        ),
                        options(&path),
                    )
                },
            )?,
        )?;
        let boot: Function = ctx.eval_with_options(BOOTSTRAP, options(BOOTSTRAP_FILE))?;
        let cfg: Value = ctx.eval_with_options(
            format!(
                "({})",
                json!({
                    "max": self.sh.limits.max_output_chars,
                    "nameMax": ERROR_NAME_CHARS,
                    "textMax": ERROR_TEXT_CHARS,
                    "maxTimers": MAX_TIMERS,
                    "maxCall": MAX_CALL_CHARS,
                    "ops": self.sh.ops,
                    "filename": filename,
                })
            ),
            options(BOOTSTRAP_FILE),
        )?;
        let made: Object = boot.call((host, cfg))?;
        self.internals = Some(Internals {
            fire: made.get("fire")?,
            serialize: made.get("serialize")?,
            describe: made.get("describe")?,
            answer,
        });
        Ok(())
    }

    fn go(mut self, program: &GuestProgram, on_start: &mut dyn FnMut()) -> Outcome {
        if self.boot(&program.filename).is_err() {
            let _ = self.caught();
            return Outcome::failed("SandboxError", "the sandbox runtime failed to start");
        }
        self.sh.program_at.set(Some(Instant::now()));
        on_start();
        self.enter(|run| run.evaluate(&program.code, &program.filename));
        // Like Node, the run ends when nothing is left to run - not when the last line is
        // reached: the thread sleeps until the next timer is due or a file call is answered,
        // never past the deadline.
        while !self.sh.finished.get() {
            while let Some(reply) = self.replies.as_ref().and_then(|r| r.try_recv().ok()) {
                self.reply(reply);
            }
            if self.sh.finished.get() {
                break;
            }
            let next = self
                .sh
                .timers
                .borrow()
                .iter()
                .min_by_key(|(_, (due, seq))| (*due, *seq))
                .map(|(id, (due, _))| (*id, *due));
            if next.is_none() && self.sh.pending.get() == 0 {
                // settle() finishes a run with nothing left to wait for; this is a backstop.
                self.settle();
                break;
            }
            if self.sh.over_time() {
                self.sh.interrupted.set(true);
                let e = self.timed_out();
                self.fail(e);
                break;
            }
            let now = Instant::now();
            if let Some((id, due)) = next
                && now >= due
            {
                self.sh.timers.borrow_mut().remove(&id);
                self.enter(|run| {
                    let fire = run.internals.as_ref().map(|i| i.fire.clone());
                    if let Some(fire) = fire
                        && fire.call::<_, ()>((id as f64,)).is_err()
                    {
                        // An exception nobody caught in a timer callback ends the run, as it
                        // would a process.
                        let e = run.caught();
                        let d = run.describe(e);
                        run.fail(d);
                    }
                });
                continue;
            }
            // Woken early, a timer looks at the deadline and nothing else.
            let nap = next.map_or(POLL, |(_, due)| (due - now).min(POLL));
            if self.sh.pending.get() == 0 {
                std::thread::sleep(nap);
                continue;
            }
            let got = match &self.replies {
                Some(r) => r.recv_timeout(nap),
                None => Err(std::sync::mpsc::RecvTimeoutError::Disconnected),
            };
            match got {
                Ok(reply) => self.reply(reply),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                    self.fail(error_json(
                        "SandboxError",
                        "the sandbox stopped unexpectedly: a file operation was not answered"
                            .into(),
                    ));
                    break;
                }
            }
        }
        self.outcome.take().unwrap_or_default()
    }

    /// The agent answered a file call: the waiting time stops when none is left, and the guest's
    /// promise is settled - an entry like any other, judged first.
    fn reply(&mut self, reply: HostReply) {
        let pending = self.sh.pending.get().saturating_sub(1);
        self.sh.pending.set(pending);
        if pending == 0
            && let Some(since) = self.sh.waiting_since.take()
        {
            self.sh.wait.set(self.sh.wait.get() + since.elapsed());
        }
        if self.sh.finished.get() {
            return;
        }
        let (ok, text) = match reply.answer {
            Ok(None) => (true, String::new()),
            Ok(Some(value)) => (true, value.to_string()),
            Err(message) => (false, clip16(&message, ERROR_TEXT_CHARS)),
        };
        self.enter(|run| {
            let answer = run.internals.as_ref().map(|i| i.answer.clone());
            if let Some(answer) = answer
                && answer.call::<_, ()>((reply.id as f64, ok, text)).is_err()
            {
                let e = run.caught();
                let d = run.describe(e);
                run.fail(d);
            }
        });
    }

    fn evaluate(&mut self, code: &str, filename: &str) {
        let mut opts = options(filename);
        opts.promise = true;
        match self.ctx.eval_with_options::<Value, _>(code, opts) {
            Ok(v) => {
                self.main = Some(v);
                self.kind = MainKind::Script;
                return;
            }
            Err(_) => {
                let e = self.caught();
                // A script that does not compile has run nothing: when it is written as a
                // module, run it as one.
                if self.sh.interrupted.get() || !looks_like_module(code) {
                    let d = self.describe(e);
                    self.fail(d);
                    return;
                }
            }
        }
        let evaluated = Module::declare(self.ctx.clone(), filename, code).and_then(|m| m.eval());
        match evaluated {
            Ok((module, promise)) => {
                self.main = Some(promise.into_value());
                self.module = Some(module);
                self.kind = MainKind::Module;
            }
            Err(_) => {
                let e = self.caught();
                let d = self.describe(e);
                self.fail(d);
            }
        }
    }

    /// Every entry into the guest goes through here: judged, timed, drained, then judged again.
    fn enter(&mut self, f: impl FnOnce(&mut Self)) {
        if self.sh.finished.get() {
            return;
        }
        // A guest whose time is spent is not entered again: the interrupt handler alone would
        // not stop it - it is asked only every so many operations.
        if self.sh.over_time() {
            self.sh.interrupted.set(true);
            let e = self.timed_out();
            self.fail(e);
            return;
        }
        self.sh.entry_at.set(Some(Instant::now()));
        self.entered(f);
        if let Some(at) = self.sh.entry_at.take() {
            self.sh.cpu.set(self.sh.cpu.get() + at.elapsed());
        }
    }

    fn entered(&mut self, f: impl FnOnce(&mut Self)) {
        f(self);
        if !self.sh.finished.get()
            && !self.sh.interrupted.get()
            && let Err(err) = self.ctx.drain_jobs()
        {
            let e = err
                .into_value(&self.ctx)
                .unwrap_or_else(|_| Value::new_undefined(self.ctx.clone()));
            let d = self.describe(e);
            self.fail(d);
            return;
        }
        if !self.sh.finished.get() {
            self.settle();
        }
    }

    /// Look at the program's promise: done, failed, or still waiting on a timer.
    fn settle(&mut self) {
        while !self.sh.finished.get() {
            if self.sh.interrupted.get() {
                let e = self.timed_out();
                self.fail(e);
                return;
            }
            let Some(main) = self.main.clone() else {
                return;
            };
            if let Some(promise) = main.as_promise() {
                match promise.state() {
                    PromiseState::Rejected => {
                        let _ = promise.result::<Value>();
                        let e = self.caught();
                        let d = self.describe(e);
                        self.fail(d);
                        return;
                    }
                    PromiseState::Pending => {
                        if self.sh.timers.borrow().is_empty() && self.sh.pending.get() == 0 {
                            self.fail(error_json(
                                "Error",
                                "the program awaits a promise that can never settle (nothing is left to run)"
                                    .into(),
                            ));
                        }
                        return;
                    }
                    PromiseState::Resolved => {
                        let value = match promise.result::<Value>() {
                            Some(Ok(v)) => v,
                            _ => {
                                let e = self.caught();
                                let d = self.describe(e);
                                self.fail(d);
                                return;
                            }
                        };
                        let next: rquickjs::Result<Value> = match self.kind {
                            MainKind::Script => {
                                self.kind = MainKind::Value;
                                match value.as_object() {
                                    Some(o) => o.get("value"),
                                    None => Ok(Value::new_undefined(self.ctx.clone())),
                                }
                            }
                            MainKind::Module => {
                                self.kind = MainKind::Value;
                                match &self.module {
                                    Some(m) => m.namespace().and_then(|ns| ns.get("default")),
                                    None => Ok(Value::new_undefined(self.ctx.clone())),
                                }
                            }
                            MainKind::Value => Ok(value),
                        };
                        match next {
                            Ok(v) => self.main = Some(v),
                            Err(_) => {
                                let e = self.caught();
                                let d = self.describe(e);
                                self.fail(d);
                                return;
                            }
                        }
                        continue;
                    }
                }
            }
            if !self.sh.timers.borrow().is_empty() || self.sh.pending.get() > 0 {
                return;
            }
            let max = (self.sh.limits.max_output_chars as usize)
                .saturating_sub(self.sh.out_chars.get())
                .max(200);
            let Some(serialize) = self.internals.as_ref().map(|i| i.serialize.clone()) else {
                return;
            };
            let text: rquickjs::Result<String> = serialize.call((main, max as f64));
            let text = match text {
                Ok(t) => t,
                Err(_) => {
                    let e = self.caught();
                    let d = self.describe(e);
                    self.fail(d);
                    return;
                }
            };
            if self.sh.interrupted.get() {
                let e = self.timed_out();
                self.fail(e);
                return;
            }
            if text.is_empty() {
                self.finish(None, None, false);
            } else if let Some(rest) = text.strip_prefix('T') {
                self.finish(None, Some(Json::String(clip16(rest, max))), true);
            } else {
                let cut = text.starts_with('C');
                let value = serde_json::from_str::<Json>(&text[1..])
                    .unwrap_or_else(|_| Json::String("[unserializable]".into()));
                self.finish(None, Some(value), cut);
            }
            return;
        }
    }
}

fn options(filename: &str) -> EvalOptions {
    let mut o = EvalOptions::default();
    o.global = true;
    o.strict = false;
    o.filename = Some(filename.to_string());
    o
}
