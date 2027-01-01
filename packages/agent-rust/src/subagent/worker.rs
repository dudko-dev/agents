//! A host-defined subagent in a worker (the Node core's `isolation: 'worker'`, its default): the
//! child agent is built and run on a thread of its own with a tokio runtime of its own, so its
//! work never runs on the calling run's runtime, and a child that panics fails its call instead
//! of the parent. Nothing is shared but messages: the child's events, its calls of the host's
//! tools and its model calls' questions to the calling run's `shared_limits` come back over a
//! channel and are answered there (the Node core's worker port: `event`, `tool-call` /
//! `tool-result`, `model-call` / `model-call-result`, `model-call-end`, `done` / `error`); a stop
//! is the shared cancel token, after which the child gets a moment to unwind. The calling run
//! tells the worker when its clock stops and runs again (`tool-wait`): a host tool the child
//! called runs over there, and while one is in flight the child's clock follows the calling
//! run's, so a step of the child waiting for that tool does not run out of time while a person
//! is asked.
//!
//! What crosses is a config with no host hook in it: no tools (the host's go through the
//! `tools` option and run in the calling run), no model object and no function
//! ([`assert_worker_safe_config`], the Node core's `assertWorkerSafeConfig`, the same words).

use crate::agent::{CloseOptions, RunOptions, create_agent};
use crate::config::AgentConfig;
use crate::error::{Error, Result};
use crate::events::{AgentEvent, EventEnvelope};
use crate::loop_types::Usage;
use crate::providers::http_util::{send_on, sending_runtime};
use crate::providers::registry::{ModelRef, StageModel};
use crate::shared_limits::{ModelCall, SharedLimits};
use crate::tools::tool::{AgentTool, ToolCallContext, ToolSet};
use crate::tools::wait_clock::{OwnedPause, WaitClock, follow_clock};
use futures::StreamExt;
use futures::future::BoxFuture;
use futures::stream::FuturesUnordered;
use serde_json::Value;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};
use tokio_util::sync::CancellationToken;

/// How long a stopped child gets to unwind before its call gives up on it (the Node core's 1 s
/// before it terminates the worker).
const ABORT_GRACE_MS: u64 = 1_000;

/// How many turns the ends of the child's calls get before its runtime stops (`ends_told`).
const ENDS_TURNS: usize = 256;

fn function_field(path: &str) -> Error {
    Error::Config(format!(
        "{path} is a function and cannot cross into a worker thread; use the `tools` option to proxy host tools, or isolation: 'in-process'"
    ))
}

fn model_object(path: &str) -> Error {
    Error::Config(format!(
        "{path} is a model object, which cannot cross into a worker thread; use isolation 'in-process', or a provider config (providerType + a model id)"
    ))
}

fn stage_is_object(stage: &Option<StageModel>) -> bool {
    matches!(stage, Some(StageModel::Full(ModelRef::Model(_))))
}

/// Refuses a config that has to cross into a worker but carries a host hook: its first tool, model
/// object or function-valued field, named by its wire path (`config.inputSanitizer`). A
/// `run_lease` is not checked: a subagent runs under its parent's lease, and one in its config
/// is dropped.
pub fn assert_worker_safe_config(config: &AgentConfig, label: &str) -> Result<()> {
    if !config.tools.is_empty() {
        return Err(Error::Config(format!(
            "{label}.tools cannot cross into a worker thread; use the `tools` option of createSubagentTool to proxy host tools (or isolation: 'in-process')"
        )));
    }
    if matches!(config.model, ModelRef::Model(_)) {
        return Err(model_object(&format!("{label}.model")));
    }
    for (name, stage) in [
        ("planner", &config.planner),
        ("synthesizer", &config.synthesizer),
    ] {
        if stage_is_object(stage) {
            return Err(model_object(&format!("{label}.{name}")));
        }
    }
    if let Some(tiers) = &config.executor_tiers {
        for (name, stage) in [
            ("light", &tiers.light),
            ("standard", &tiers.standard),
            ("strong", &tiers.strong),
        ] {
            if stage_is_object(stage) {
                return Err(model_object(&format!("{label}.executorTiers.{name}")));
            }
        }
    }
    if let Some(media) = &config.media {
        use crate::media::MediaModelRef;
        let objects = [
            (
                "imageModel",
                matches!(media.image_model, Some(MediaModelRef::Model(_))),
            ),
            (
                "speechModel",
                matches!(media.speech_model, Some(MediaModelRef::Model(_))),
            ),
            (
                "transcriptionModel",
                matches!(media.transcription_model, Some(MediaModelRef::Model(_))),
            ),
        ];
        for (name, object) in objects {
            if object {
                return Err(model_object(&format!("{label}.media.{name}")));
            }
        }
        if media.fit_reference.is_some() {
            return Err(function_field(&format!("{label}.media.fitReference")));
        }
    }
    let functions = [
        ("describeState", config.describe_state.is_some()),
        ("credentials", config.credentials.is_some()),
        ("memory", config.memory.is_some()),
        (
            "toolApproval.onRequest",
            config
                .tool_approval
                .as_ref()
                .is_some_and(|a| a.on_request.is_some()),
        ),
        ("askUser.onQuestion", config.ask_user.is_some()),
        (
            "learning.store",
            config.learning.as_ref().is_some_and(|l| l.store.is_some()),
        ),
        (
            "search.engine",
            config.search.as_ref().is_some_and(|s| s.engine.is_some()),
        ),
        ("decisionModel", config.decision_model.is_some()),
        (
            "replanAfter",
            matches!(
                config.replan_after,
                crate::config::ReplanAfter::Predicate(_)
            ),
        ),
        ("logger", config.logger.is_some()),
        ("onElicitation", config.on_elicitation.is_some()),
        ("mcpSampling", config.mcp_sampling.is_some()),
        ("outputSanitizer", config.output_sanitizer.is_some()),
        ("inputSanitizer", config.input_sanitizer.is_some()),
        ("onWarning", config.on_warning.is_some()),
        ("persistence", config.persistence.is_some()),
        ("sharedLimits", config.shared_limits.is_some()),
    ];
    for (name, present) in functions {
        if present {
            return Err(function_field(&format!("{label}.{name}")));
        }
    }
    Ok(())
}

/// What the worker says to the calling run.
enum ToParent {
    Event(Box<EventEnvelope>),
    ToolCall {
        call_id: String,
        name: String,
        input: Value,
        reply: oneshot::Sender<std::result::Result<Value, String>>,
    },
    ModelCall {
        call: Box<ModelCall>,
        reply: oneshot::Sender<std::result::Result<(), String>>,
    },
    ModelCallEnd {
        call: Box<ModelCall>,
        usage: Box<Usage>,
        ok: bool,
    },
    Done(std::result::Result<String, Failure>),
}

/// How a child's run ended without an answer: an error's words cross, and whether it was a stop.
enum Failure {
    Aborted(String),
    Failed(String),
}

/// The calling run's `shared_limits`, asked over the channel.
struct ProxiedLimits {
    to_parent: mpsc::UnboundedSender<ToParent>,
    /// The calls allowed whose end was not told yet.
    open: Arc<AtomicUsize>,
}

#[async_trait::async_trait]
impl SharedLimits for ProxiedLimits {
    async fn before_model_call(&self, call: &ModelCall, cancel: &CancellationToken) -> Result<()> {
        let (reply, answer) = oneshot::channel();
        self.to_parent
            .send(ToParent::ModelCall {
                call: Box::new(call.clone()),
                reply,
            })
            .map_err(|_| Error::msg("the calling run is gone"))?;
        tokio::select! {
            _ = cancel.cancelled() => Err(Error::aborted()),
            r = answer => match r {
                Ok(Ok(())) => {
                    self.open.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                }
                Ok(Err(e)) => Err(Error::msg(e)),
                Err(_) => Err(Error::msg("the calling run is gone")),
            },
        }
    }

    async fn after_model_call(&self, call: &ModelCall, usage: &Usage, ok: bool) -> Result<()> {
        let _ = self.to_parent.send(ToParent::ModelCallEnd {
            call: Box::new(call.clone()),
            usage: Box::new(*usage),
            ok,
        });
        self.open.fetch_sub(1, Ordering::SeqCst);
        Ok(())
    }
}

/// Let the ends of the child's calls be told before its runtime stops: each is a task of that
/// runtime, ready to run, and one that did not get its turn would be dropped with it - the calling
/// run's limits would never hear what the call used. Bounded: a call cut off before it was sent has
/// no end to tell.
async fn ends_told(open: &AtomicUsize) {
    for _ in 0..ENDS_TURNS {
        if open.load(Ordering::SeqCst) == 0 {
            return;
        }
        tokio::task::yield_now().await;
    }
}

/// A host tool as the child sees it: its description and schema, its call sent to the calling
/// run and answered from there.
/// `caller` is the calling run's clock as the worker sees it: while the call is in flight the
/// child run's clock follows it.
fn proxied_tool(
    name: &str,
    tool: &AgentTool,
    to_parent: mpsc::UnboundedSender<ToParent>,
    caller: Arc<WaitClock>,
) -> AgentTool {
    let name = name.to_string();
    let mut proxy = tool.clone();
    proxy.execute = Arc::new(move |input: Value, ctx: ToolCallContext| {
        let (to_parent, name, caller) = (to_parent.clone(), name.clone(), caller.clone());
        Box::pin(async move {
            let child_clock = ctx.run.as_ref().map(|r| r.shared.clock.clone());
            let (reply, answer) = oneshot::channel();
            to_parent
                .send(ToParent::ToolCall {
                    call_id: ctx.tool_call_id.clone(),
                    name,
                    input,
                    reply,
                })
                .map_err(|_| Error::msg("the calling run is gone"))?;
            let wait = async {
                tokio::select! {
                    _ = ctx.cancel.cancelled() => Err(Error::aborted()),
                    r = answer => match r {
                        Ok(Ok(v)) => Ok(v),
                        Ok(Err(e)) => Err(Error::msg(e)),
                        Err(_) => Err(Error::msg("the calling run is gone")),
                    },
                }
            };
            match &child_clock {
                Some(clock) => follow_clock(clock, &caller, wait).await,
                None => wait.await,
            }
        }) as BoxFuture<'static, Result<Value>>
    });
    // The child's tool set never carries the host's own objects: only what describes the tool.
    // Its consent is judged by its static mark; a write is put to the calling run's gate where
    // the call is made (`asking_caller`).
    proxy.call_consent = None;
    proxy.site_consent = None;
    proxy.mcp = None;
    proxy.subagent_worker = None;
    proxy.journal_rerun = false;
    proxy
}

/// The child's run, on the worker's own runtime.
async fn child_run(
    name: String,
    config: AgentConfig,
    task: String,
    cancel: CancellationToken,
    to_parent: mpsc::UnboundedSender<ToParent>,
) -> std::result::Result<String, Failure> {
    let failed = |e: Error| match e {
        Error::Aborted(m) => Failure::Aborted(m),
        other => Failure::Failed(other.to_string()),
    };
    let agent = create_agent(config).await.map_err(failed)?;
    let run_error: Arc<std::sync::Mutex<Option<String>>> = Arc::default();
    let on_event = {
        let (err, to_parent) = (run_error.clone(), to_parent.clone());
        Arc::new(move |e: &EventEnvelope| {
            if let AgentEvent::Error { phase, error, .. } = &e.event
                && phase == "run"
            {
                *err.lock().unwrap() = Some(error.clone());
            }
            let _ = to_parent.send(ToParent::Event(Box::new(e.clone())));
        })
    };
    let result = agent
        .run(
            &task,
            RunOptions {
                on_event: Some(on_event),
                cancel: Some(cancel),
                ..Default::default()
            },
        )
        .await;
    agent
        .close_with(CloseOptions {
            wait_for_runs: false,
            timeout_ms: 2_000,
        })
        .await;
    let result = result.map_err(failed)?;
    if result.parked.is_some() {
        return Err(Failure::Failed(format!(
            "subagent \"{name}\": its run parked, and a subagent's run cannot wait - only the run the host started can (give the calling agent persistence.journal instead)"
        )));
    }
    if result.stopped {
        return Err(Failure::Aborted(format!("subagent \"{name}\" was aborted")));
    }
    if let Some(e) = run_error.lock().unwrap().clone() {
        return Err(Failure::Failed(e));
    }
    Ok(result.final_text)
}

fn panic_text(panic: &(dyn std::any::Any + Send)) -> String {
    panic
        .downcast_ref::<&str>()
        .map(|s| s.to_string())
        .or_else(|| panic.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "a panic".into())
}

/// Run the child in a worker and serve its messages until it is done. `forward` gets every
/// event of the child; `host_tools` are run here, in the calling run (`run`), when the child calls
/// them; `limits` (the calling run's hooks in force) are asked for each of the child's model
/// calls, under `root_run_id`.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn run_in_worker(
    name: &str,
    mut config: AgentConfig,
    host_tools: Option<&ToolSet>,
    task: &str,
    run: Option<Arc<crate::tools::wrap::ToolRun>>,
    limits: Option<(Arc<dyn SharedLimits>, String)>,
    cancel: &CancellationToken,
    forward: Arc<dyn Fn(&EventEnvelope) + Send + Sync>,
) -> Result<String> {
    if cancel.is_cancelled() {
        return Err(Error::aborted());
    }
    let (to_parent, mut from_child) = mpsc::unbounded_channel::<ToParent>();
    // `tool-wait`: whether the calling run's clock stands still, told to the worker.
    let (to_child, mut tool_wait) = mpsc::unbounded_channel::<bool>();
    let caller = Arc::new(WaitClock::new());
    let host: ToolSet = host_tools.cloned().unwrap_or_default();
    for (n, t) in &host {
        config.tools.insert(
            n.clone(),
            proxied_tool(n, t, to_parent.clone(), caller.clone()),
        );
    }
    config.run_lease = None;
    config.outer_run = None;
    let open = Arc::new(AtomicUsize::new(0));
    if limits.is_some() {
        config.shared_limits = Some(Arc::new(ProxiedLimits {
            to_parent: to_parent.clone(),
            open: open.clone(),
        }));
    }
    let (child_name, child_task, child_cancel) =
        (name.to_string(), task.to_string(), cancel.clone());
    // The child keeps the host's HTTP client, so its requests are sent where that one lives.
    let host_runtime = sending_runtime();
    let spawned = std::thread::Builder::new()
        .name(format!("subagent-{name}"))
        .spawn(move || {
            send_on(host_runtime);
            let done = to_parent.clone();
            let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let rt = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                    .map_err(|e| Failure::Failed(format!("subagent worker: {e}")))?;
                rt.block_on(async move {
                    // The calling run's clock as this thread sees it: stopped while that run
                    // waits for a person.
                    tokio::spawn(async move {
                        let mut held: Option<OwnedPause> = None;
                        while let Some(waiting) = tool_wait.recv().await {
                            if waiting {
                                held.get_or_insert_with(|| caller.pause_owned());
                            } else {
                                held = None;
                            }
                        }
                    });
                    let outcome =
                        child_run(child_name, config, child_task, child_cancel, to_parent).await;
                    ends_told(&open).await;
                    outcome
                })
            }));
            let outcome = outcome.unwrap_or_else(|panic| {
                Err(Failure::Failed(format!(
                    "subagent worker panicked: {}",
                    panic_text(&*panic)
                )))
            });
            let _ = done.send(ToParent::Done(outcome));
        });
    if let Err(e) = spawned {
        return Err(Error::msg(format!("subagent worker could not start: {e}")));
    }
    // The calling run's clock, watched: each time it stops or runs again the worker is told.
    let mut clock_watch = run.as_ref().map(|r| r.shared.clock.watch());
    if let Some(w) = clock_watch.as_mut()
        && *w.borrow_and_update()
    {
        let _ = to_child.send(true);
    }
    let mut calls = FuturesUnordered::<BoxFuture<'static, ()>>::new();
    let grace = tokio::time::sleep(Duration::from_secs(u64::MAX / 4));
    tokio::pin!(grace);
    let mut aborting = false;
    loop {
        tokio::select! {
            msg = from_child.recv() => {
                let Some(msg) = msg else {
                    return Err(Error::msg(format!("subagent \"{name}\": worker exited before finishing")));
                };
                match msg {
                    ToParent::Event(e) => forward(&e),
                    ToParent::ToolCall { call_id, name: tool, input, reply } => {
                        let Some(t) = host.get(&tool).cloned() else {
                            let _ = reply.send(Err(format!("unknown tool \"{tool}\"")));
                            continue;
                        };
                        let ctx = ToolCallContext {
                            tool_call_id: call_id,
                            cancel: cancel.clone(),
                            // A child's changes are not on the task's undo journal: the
                            // subagent call counts as one that cannot be undone.
                            run: run.as_ref().map(|r| r.without_undo()),
                        };
                        calls.push(Box::pin(async move {
                            let r = (t.execute)(input, ctx).await.map_err(|e| e.to_string());
                            let _ = reply.send(r);
                        }));
                    }
                    ToParent::ModelCall { mut call, reply } => {
                        let Some((hooks, root)) = limits.clone() else {
                            let _ = reply.send(Ok(()));
                            continue;
                        };
                        call.run_id = Some(root);
                        let cancel = cancel.clone();
                        calls.push(Box::pin(async move {
                            let r = hooks.before_model_call(&call, &cancel).await.map_err(|e| e.to_string());
                            let _ = reply.send(r);
                        }));
                    }
                    ToParent::ModelCallEnd { mut call, usage, ok } => {
                        if let Some((hooks, root)) = limits.clone() {
                            call.run_id = Some(root);
                            let run = run.clone();
                            // Not one of `calls`: those are dropped when the child is done, and
                            // its last call ends right before that.
                            tokio::spawn(async move {
                                if let Err(e) = hooks.after_model_call(&call, &usage, ok).await
                                    && let Some(run) = &run
                                {
                                    run.emit(AgentEvent::Log {
                                        level: "warn".into(),
                                        message: format!(
                                            "[sharedLimits] afterModelCall threw ({}): {e}",
                                            call.stage
                                        ),
                                    });
                                }
                            });
                        }
                    }
                    ToParent::Done(Ok(text)) => return Ok(text),
                    ToParent::Done(Err(Failure::Aborted(m))) => return Err(Error::Aborted(m)),
                    ToParent::Done(Err(Failure::Failed(m))) => {
                        return Err(if cancel.is_cancelled() { Error::aborted() } else { Error::msg(m) });
                    }
                }
            }
            Some(()) = calls.next(), if !calls.is_empty() => {}
            changed = async { clock_watch.as_mut().unwrap().changed().await }, if clock_watch.is_some() => {
                match changed {
                    Ok(()) => {
                        let waiting = *clock_watch.as_mut().unwrap().borrow_and_update();
                        let _ = to_child.send(waiting);
                    }
                    Err(_) => clock_watch = None,
                }
            }
            _ = cancel.cancelled(), if !aborting => {
                // The child sees the same token; it gets a moment to unwind.
                aborting = true;
                grace.as_mut().reset(tokio::time::Instant::now() + Duration::from_millis(ABORT_GRACE_MS));
            }
            _ = &mut grace, if aborting => return Err(Error::aborted()),
        }
    }
}
