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
//! but ours (every path refused), and the output cap as the guest prints.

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
const FILENAME: &str = "/main.js";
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
}

impl Shared {
    fn timeout(&self) -> Duration {
        Duration::from_millis(self.limits.timeout_ms)
    }

    /// Over its time: the program's wall clock (nothing here waits for the agent), or the
    /// agent stopped waiting.
    fn over_time(&self) -> bool {
        self.stop.load(Ordering::SeqCst)
            || self
                .program_at
                .get()
                .is_some_and(|at| at.elapsed() > self.timeout())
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

/// The loader: every specifier is judged by `resolve_module_path`, and every path it accepts is
/// refused - this crate binds no workspace (the Node core's guest has none either). Installed so
/// that `import('node:fs')` fails with a sentence the model can act on.
struct NoFiles;

impl Resolver for NoFiles {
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

impl Loader for NoFiles {
    fn load<'js>(
        &mut self,
        ctx: &Ctx<'js>,
        name: &str,
        _attributes: Option<ImportAttributes<'js>>,
    ) -> rquickjs::Result<Module<'js, rquickjs::module::Declared>> {
        Err(Exception::throw_message(ctx, &no_files(name)))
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
    code: &str,
    limits: &SandboxLimits,
    stop: &Arc<AtomicBool>,
    on_start: &mut dyn FnMut(),
) -> Json {
    let clock = Instant::now();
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
    });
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
            rt.set_loader(NoFiles, NoFiles);
            match Context::full(&rt) {
                Ok(context) => context.with(|ctx| Run::new(ctx, shared.clone()).go(code, on_start)),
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
}

struct Run<'js> {
    ctx: Ctx<'js>,
    sh: Rc<Shared>,
    internals: Option<Internals<'js>>,
    main: Option<Value<'js>>,
    module: Option<Module<'js, rquickjs::module::Evaluated>>,
    kind: MainKind,
    outcome: Option<Outcome>,
}

impl<'js> Run<'js> {
    fn new(ctx: Ctx<'js>, sh: Rc<Shared>) -> Self {
        Run {
            ctx,
            sh,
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
    fn boot(&mut self) -> rquickjs::Result<()> {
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
        host.set(
            "call",
            Function::new(
                ctx.clone(),
                move |ctx: Ctx<'js>, op: String, _args: Value<'js>| -> rquickjs::Result<()> {
                    Err(Exception::throw_message(
                        &ctx,
                        &format!("fs.{} is not available in this sandbox", clip16(&op, 40)),
                    ))
                },
            )?,
        )?;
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
        host.set(
            "compile",
            Function::new(
                ctx.clone(),
                move |ctx: Ctx<'js>, path: String| -> rquickjs::Result<()> {
                    Err(Exception::throw_message(&ctx, &no_files(&path)))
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
                    "maxCall": 1_000_000 + 2000,
                    "ops": [],
                    "filename": FILENAME,
                })
            ),
            options(BOOTSTRAP_FILE),
        )?;
        let made: Object = boot.call((host, cfg))?;
        self.internals = Some(Internals {
            fire: made.get("fire")?,
            serialize: made.get("serialize")?,
            describe: made.get("describe")?,
        });
        Ok(())
    }

    fn go(mut self, code: &str, on_start: &mut dyn FnMut()) -> Outcome {
        if self.boot().is_err() {
            let _ = self.caught();
            return Outcome::failed("SandboxError", "the sandbox runtime failed to start");
        }
        self.sh.program_at.set(Some(Instant::now()));
        on_start();
        self.enter(|run| run.evaluate(code));
        // Like Node, the run ends when nothing is left to run - not when the last line is
        // reached: the thread sleeps until the next timer is due, never past the deadline.
        while !self.sh.finished.get() {
            let next = self
                .sh
                .timers
                .borrow()
                .iter()
                .min_by_key(|(_, (due, seq))| (*due, *seq))
                .map(|(id, (due, _))| (*id, *due));
            let Some((id, due)) = next else {
                // settle() finishes a run with nothing left to wait for; this is a backstop.
                self.settle();
                break;
            };
            if self.sh.over_time() {
                self.sh.interrupted.set(true);
                let e = self.timed_out();
                self.fail(e);
                break;
            }
            let now = Instant::now();
            if now < due {
                // Woken early, a timer looks at the deadline and nothing else.
                std::thread::sleep((due - now).min(POLL));
                continue;
            }
            self.sh.timers.borrow_mut().remove(&id);
            self.enter(|run| {
                let fire = run.internals.as_ref().map(|i| i.fire.clone());
                if let Some(fire) = fire
                    && fire.call::<_, ()>((id as f64,)).is_err()
                {
                    // An exception nobody caught in a timer callback ends the run, as it would
                    // a process.
                    let e = run.caught();
                    let d = run.describe(e);
                    run.fail(d);
                }
            });
        }
        self.outcome.take().unwrap_or_default()
    }

    fn evaluate(&mut self, code: &str) {
        let mut opts = options(FILENAME);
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
        let evaluated = Module::declare(self.ctx.clone(), FILENAME, code).and_then(|m| m.eval());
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
                        if self.sh.timers.borrow().is_empty() {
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
            if !self.sh.timers.borrow().is_empty() {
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
