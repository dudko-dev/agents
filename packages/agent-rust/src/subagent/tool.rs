//! A subagent the HOST defines (`createSubagentTool` of the Node core's `subagent.ts`): the
//! parent model delegates `{ task }` (and, with profiles, a `profile`), the child runs its own
//! plan -> execute -> synthesize loop, and its final answer comes back as the tool result.
//! Several delegations in one model step run in parallel, bounded by `max_concurrent`.
//!
//! The parent sees `subagent.start` / `subagent.event` / `subagent.complete` / `subagent.error`;
//! the child's tokens are charged to the parent run as they are spent (`usage`, phase
//! `subagent`), so the parent's limits see a long child. Two isolations: in this process (the
//! child is an agent built from `config`), or remote (`dispatch` runs it somewhere else; nothing
//! of a config or a host tool crosses, its events are untrusted and capped).

use crate::agent::{RunOptions, SubagentInfo, create_agent};
use crate::config::AgentConfig;
use crate::error::{Error, Result};
use crate::events::{AgentEvent, EventEnvelope, SubagentRef};
use crate::loop_types::Usage;
use crate::subagent::adopt_subagent_event;
use crate::tools::tool::{AgentTool, ToolSet, define_tool};
use crate::tools::wait_clock::{HumanWaits, WaitClock};
use crate::util::{len16, random_uuid, take16};
use futures::future::BoxFuture;
use indexmap::IndexMap;
use regex::Regex;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

/// Parallel delegations of one tool at once, unless `max_concurrent` says otherwise.
pub const SUBAGENT_DEFAULT_MAX_CONCURRENT: usize = 4;
/// The text handed back to the parent model, at most, unless `output_max_chars` says otherwise.
pub const SUBAGENT_DEFAULT_OUTPUT_MAX_CHARS: usize = 8000;

/// What a remote child may send back, at most (`REMOTE_SUBAGENT_LIMITS`).
pub struct RemoteSubagentLimits {
    /// Events forwarded per call; later ones are dropped (one warning says how many).
    pub max_events: usize,
    /// One event, as JSON (UTF-16 code units, as the Node core counts them).
    pub max_event_chars: usize,
    /// The event's `type`.
    pub max_type_chars: usize,
}

pub const REMOTE_SUBAGENT_LIMITS: RemoteSubagentLimits = RemoteSubagentLimits {
    max_events: 10_000,
    max_event_chars: 64_000,
    max_type_chars: 64,
};

/// A config laid over the base config by a profile.
pub type SubagentProfileApply = Arc<dyn Fn(AgentConfig) -> AgentConfig + Send + Sync>;

/// A named way to run the same subagent (`ISubagentProfile`): the PARENT model picks one per
/// call with the optional `profile` argument.
#[derive(Clone)]
pub struct SubagentProfile {
    /// When to pick it - shown to the parent model, which chooses by it.
    pub description: String,
    /// The fields this profile changes, laid over the base config (a cheaper model, thinking,
    /// other limits, another system prompt, a narrower tool set). In-process only: a remote
    /// profile is a name and a description, and `dispatch` decides what it means.
    pub apply: Option<SubagentProfileApply>,
}

impl SubagentProfile {
    pub fn new(description: impl Into<String>) -> Self {
        SubagentProfile {
            description: description.into(),
            apply: None,
        }
    }

    pub fn with_config(
        description: impl Into<String>,
        apply: impl Fn(AgentConfig) -> AgentConfig + Send + Sync + 'static,
    ) -> Self {
        SubagentProfile {
            description: description.into(),
            apply: Some(Arc::new(apply)),
        }
    }
}

/// One task for a remote child (`IRemoteSubagentTask`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteSubagentTask {
    /// The subagent's id in this run's events.
    pub id: String,
    /// The tool's name.
    pub name: String,
    /// The profile the parent model chose (a name: what it means is yours).
    pub profile: Option<String>,
    /// The task the parent model wrote: the child's whole input.
    pub input: String,
    /// The run whose tool call this is.
    pub parent_run_id: Option<String>,
    /// The run the host started, when this run is it (a helper's run does not know it here).
    pub root_run_id: Option<String>,
    /// 1 for a subagent of the run the host started, 2 for one a helper of that run called, ...
    pub depth: u32,
}

/// What `dispatch` gets besides the task (`IRemoteSubagentContext`).
#[derive(Clone)]
pub struct RemoteSubagentContext {
    /// Cancelled when the parent stops (the run, its step, `stop_subagent`, the tool's
    /// `timeout_ms`). The call does not wait for a dispatch that ignores it.
    pub cancel: CancellationToken,
    /// Forward an event of the remote child, as JSON: it reaches the parent's stream as a
    /// `subagent.event` envelope. Untrusted - checked, capped (`REMOTE_SUBAGENT_LIMITS`), and
    /// ignored once dispatch has settled. A forwarded `usage` event is shown, never charged.
    pub emit: Arc<dyn Fn(Value) + Send + Sync>,
}

/// What a remote child answered (`IRemoteSubagentResult`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct RemoteSubagentResult {
    pub text: String,
    /// What the child spent: charged to the parent run once, when dispatch resolves.
    pub usage: Option<Usage>,
}

/// Run the child somewhere else and resolve with its answer - or with
/// `Err(defer_result(note))` when the answer will come later, from outside the run: with
/// `config.persistence.journal` the run parks on the call (its item a tool item), and a resume
/// answers it with `{output}` or `{error}`; without a journal the call fails.
pub type RemoteSubagentDispatch = Arc<
    dyn Fn(
            RemoteSubagentTask,
            RemoteSubagentContext,
        ) -> BoxFuture<'static, Result<RemoteSubagentResult>>
        + Send
        + Sync,
>;

/// Where the child runs.
#[derive(Clone)]
pub enum SubagentIsolation {
    /// An agent built from `config` in this process (the Node core's `'in-process'`). `tools` are
    /// host tools merged into the child's own (they win on a name clash).
    InProcess {
        config: Box<AgentConfig>,
        tools: Option<ToolSet>,
    },
    /// Somewhere else (`'remote'`): nothing of a config, and no host tool, crosses.
    Remote { dispatch: RemoteSubagentDispatch },
    /// In a worker (the Node core's `'worker'`, its default): an agent built from `config` on a
    /// thread and a tokio runtime of its own, talking to the calling run only by messages
    /// (`subagent/worker.rs`). `config` must carry no host hook - no tools, no model object, no
    /// function ([`crate::subagent::worker::assert_worker_safe_config`]); `tools` are host tools
    /// the child calls through the channel, run here in the calling run.
    Worker {
        config: Box<AgentConfig>,
        tools: Option<ToolSet>,
    },
}

/// `ISubagentToolOptions`.
#[derive(Clone)]
pub struct SubagentToolOptions {
    /// Label for events and logs (the tool's KEY in your `ToolSet` is up to you).
    pub name: String,
    /// What the subagent is for - the parent model reads this to decide when to delegate.
    pub description: String,
    pub isolation: SubagentIsolation,
    /// Parallel delegations at once (default 4, at least 1); extra calls queue.
    pub max_concurrent: Option<usize>,
    /// Give up on one delegated task after this many ms (default: none). Measured on the
    /// calling run's clock: time a person takes to answer the child or the calling run does not
    /// count.
    pub timeout_ms: Option<u64>,
    /// Cap on the text handed back to the parent model (default 8000; 0 = none).
    pub output_max_chars: Option<usize>,
    /// Mark the tool read-only for the parent's consent gate (default false).
    pub read_only: bool,
    /// Named variants the parent model chooses between, in this order: the tool gains an
    /// optional `profile` argument. Without profiles the tool is exactly what it was.
    pub profiles: IndexMap<String, SubagentProfile>,
}

impl SubagentToolOptions {
    /// A child in this process, built from `config`.
    pub fn in_process(
        name: impl Into<String>,
        description: impl Into<String>,
        config: AgentConfig,
    ) -> Self {
        Self::with(
            name,
            description,
            SubagentIsolation::InProcess {
                config: Box::new(config),
                tools: None,
            },
        )
    }

    /// A child in a worker (its own thread and runtime), built from `config`. The Node core's
    /// default isolation; Rust has no default, so the constructor names it.
    pub fn worker(
        name: impl Into<String>,
        description: impl Into<String>,
        config: AgentConfig,
    ) -> Self {
        Self::with(
            name,
            description,
            SubagentIsolation::Worker {
                config: Box::new(config),
                tools: None,
            },
        )
    }

    /// A child that `dispatch` runs somewhere else.
    pub fn remote(
        name: impl Into<String>,
        description: impl Into<String>,
        dispatch: RemoteSubagentDispatch,
    ) -> Self {
        Self::with(name, description, SubagentIsolation::Remote { dispatch })
    }

    fn with(
        name: impl Into<String>,
        description: impl Into<String>,
        isolation: SubagentIsolation,
    ) -> Self {
        SubagentToolOptions {
            name: name.into(),
            description: description.into(),
            isolation,
            max_concurrent: None,
            timeout_ms: None,
            output_max_chars: None,
            read_only: false,
            profiles: IndexMap::new(),
        }
    }
}

/// What `create_subagent_tool` marks its tool with (`tool.subagentWorker`): the profiles by
/// name and whether the child runs remotely.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubagentWorkerMark {
    pub profiles: IndexMap<String, String>,
    pub remote: bool,
}

/// The longest string of a forwarded child event (`EVENT_STRING_MAX`).
const EVENT_STRING_MAX: usize = 4_000;

fn clip_strings(value: Value, depth: usize) -> Value {
    match value {
        Value::String(s) => Value::String(clip_subagent_text(&s, EVENT_STRING_MAX)),
        Value::Array(items) if depth <= 8 => Value::Array(
            items
                .into_iter()
                .map(|v| clip_strings(v, depth + 1))
                .collect(),
        ),
        Value::Object(map) if depth <= 8 => Value::Object(
            map.into_iter()
                .map(|(k, v)| (k, clip_strings(v, depth + 1)))
                .collect(),
        ),
        other => other,
    }
}

/// A child event as forwarded to the parent (`slimEvent`): verbatim, its long strings clipped.
pub fn slim_event(event: AgentEvent) -> AgentEvent {
    let Ok(raw) = serde_json::to_value(&event) else {
        return event;
    };
    serde_json::from_value(clip_strings(raw, 0)).unwrap_or(event)
}

/// The Node core's `clipText`: the first `max` UTF-16 units and how many were cut (0 = no cap).
pub fn clip_subagent_text(text: &str, max: usize) -> String {
    let n = len16(text);
    if max > 0 && n > max {
        format!("{}… [truncated {} chars]", take16(text, max), n - max)
    } else {
        text.to_string()
    }
}

static REMOTE_EVENT_TYPE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$").unwrap());

/// One event a remote child sent, or `None` when it is not one (`remoteSubagentEventOf`): not an
/// object, no well-formed `type`, too big - or, here, not an event this crate knows.
pub fn remote_subagent_event_of(raw: &Value) -> Option<AgentEvent> {
    let obj = raw.as_object()?;
    let kind = obj.get("type")?.as_str()?;
    if len16(kind) > REMOTE_SUBAGENT_LIMITS.max_type_chars || !REMOTE_EVENT_TYPE.is_match(kind) {
        return None;
    }
    let json = serde_json::to_string(raw).ok()?;
    if len16(&json) > REMOTE_SUBAGENT_LIMITS.max_event_chars {
        return None;
    }
    serde_json::from_value(raw.clone()).ok()
}

/// What a remote child says it spent, as a usage that can only ADD to the parent's
/// (`remoteSubagentUsageOf`): the total at least input + output.
pub fn remote_subagent_usage_of(usage: Option<&Usage>) -> Usage {
    let mut u = usage.copied().unwrap_or_default();
    u.total_tokens = u
        .total_tokens
        .max(u.input_tokens.saturating_add(u.output_tokens));
    u
}

fn usage_is_zero(u: &Usage) -> bool {
    *u == Usage::default()
}

fn config_error(message: String) -> Error {
    Error::Config(message)
}

/// The profile the model named, or none (`pickProfile`). An empty value counts as "not given":
/// models do send `profile: ""`.
fn pick_profile<'a>(
    opts: &'a SubagentToolOptions,
    raw: Option<&Value>,
) -> Result<Option<(String, &'a SubagentProfile)>> {
    let name = match raw {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(s)) if s.is_empty() => return Ok(None),
        Some(Value::String(s)) => s.clone(),
        Some(other) => other.to_string(),
    };
    match opts.profiles.get(&name) {
        Some(p) => Ok(Some((name, p))),
        None => Err(Error::msg(format!(
            "subagent \"{}\": unknown profile \"{name}\" - choose one of: {}",
            opts.name,
            opts.profiles.keys().cloned().collect::<Vec<_>>().join(", ")
        ))),
    }
}

// A worker is handed its config in a message: a site's headers never go into one.
fn no_site_headers(name: &str, config: &AgentConfig) -> Result<()> {
    if config
        .egress
        .as_ref()
        .is_some_and(|e| !e.site_headers.is_empty())
    {
        return Err(Error::Config(format!(
            "subagent \"{name}\": `egress.siteHeaders` cannot go into the `config` of a worker - give `web_fetch` as a host tool (`tools`), so the request is made on this side"
        )));
    }
    Ok(())
}

fn validate(opts: &SubagentToolOptions) -> Result<()> {
    // A worker's config crosses into its thread: no host hook in it (the Node core checks it
    // when the tool is made, and a profile's config at the call).
    if let SubagentIsolation::Worker { config, .. } = &opts.isolation {
        no_site_headers(&opts.name, config)?;
        crate::subagent::worker::assert_worker_safe_config(
            config,
            &format!("subagent \"{}\": config", opts.name),
        )?;
    }
    if opts.name.is_empty() {
        return Err(config_error(
            "createSubagentTool: name is required".to_string(),
        ));
    }
    let remote = matches!(opts.isolation, SubagentIsolation::Remote { .. });
    for (name, p) in &opts.profiles {
        if name.trim().is_empty() {
            return Err(config_error(format!(
                "subagent \"{}\": a profile needs a non-empty name",
                opts.name
            )));
        }
        if p.description.trim().is_empty() {
            return Err(config_error(format!(
                "subagent \"{}\": profile \"{name}\" needs a description - the parent model chooses by it",
                opts.name
            )));
        }
        if remote && p.apply.is_some() {
            return Err(config_error(format!(
                "subagent \"{}\": profile \"{name}\" has a config, which makes no sense with isolation 'remote' - the profile's name is passed to dispatch, which decides what it means",
                opts.name
            )));
        }
    }
    Ok(())
}

fn input_schema(names: &[String]) -> Value {
    let mut properties = json!({
        "task": {
            "type": "string",
            "description": "A complete, self-contained task for the subagent, with all context it needs",
        }
    });
    if !names.is_empty() {
        properties["profile"] = json!({
            "type": "string",
            "enum": names,
            "description": "One of this tool's profiles, described above. Omit it for the default.",
        });
    }
    json!({
        "type": "object",
        "properties": properties,
        "required": ["task"],
        "additionalProperties": false,
    })
}

/// What one delegation came back with.
struct Outcome {
    text: String,
    /// The usage still to charge (a remote child's, once): an in-process child's is charged as
    /// it is spent.
    charge: Option<Usage>,
    usage: Usage,
}

/// Expose a whole agent as ONE tool of a parent agent (`createSubagentTool`): input
/// `{ task }` (and `profile` with profiles), output the child's final text, clipped.
pub fn create_subagent_tool(opts: SubagentToolOptions) -> Result<AgentTool> {
    validate(&opts)?;
    let names: Vec<String> = opts.profiles.keys().cloned().collect();
    let worker_profiles: IndexMap<String, String> = opts
        .profiles
        .iter()
        .map(|(n, p)| (n.clone(), p.description.clone()))
        .collect();
    let remote = matches!(opts.isolation, SubagentIsolation::Remote { .. });
    let in_process = matches!(opts.isolation, SubagentIsolation::InProcess { .. });
    // The profiles are described in the tool's DESCRIPTION, not only on the schema property: a
    // prompted-mode model reads the catalogue and a one-line shape.
    let description = if names.is_empty() {
        opts.description.clone()
    } else {
        format!(
            "{}\n\nOptional `profile` (omit it for the default):\n{}",
            opts.description,
            names
                .iter()
                .map(|n| format!("- {n}: {}", opts.profiles[n].description))
                .collect::<Vec<_>>()
                .join("\n")
        )
    };
    let hint = if names.is_empty() {
        "{ task: string }".to_string()
    } else {
        format!(
            "{{ task: string, profile?: {} }}",
            names
                .iter()
                .map(|n| Value::String(n.clone()).to_string())
                .collect::<Vec<_>>()
                .join(" | ")
        )
    };
    let gate = Arc::new(Semaphore::new(
        opts.max_concurrent
            .unwrap_or(SUBAGENT_DEFAULT_MAX_CONCURRENT)
            .max(1),
    ));
    let output_max = opts
        .output_max_chars
        .unwrap_or(SUBAGENT_DEFAULT_OUTPUT_MAX_CHARS);
    let read_only = opts.read_only;
    let schema = input_schema(&names);
    let opts = Arc::new(opts);
    let mut tool = define_tool(description, schema, move |raw, ctx| {
        let opts = opts.clone();
        let gate = gate.clone();
        async move {
            let task = match raw.get("task") {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Null) | None => String::new(),
                Some(other) => other.to_string(),
            };
            // Before taking a slot or announcing a start: an unknown name is a tool error the
            // model can correct, not a delegation that began and died.
            let profile = pick_profile(&opts, raw.get("profile"))?;
            let profile_name = profile.as_ref().map(|(n, _)| n.clone());
            let run = ctx.run.clone();
            let emit = |e: AgentEvent| {
                if let Some(run) = &run {
                    run.emit(e)
                }
            };
            let id = random_uuid();
            let name = opts.name.clone();
            let _permit = tokio::select! {
                biased;
                _ = ctx.cancel.cancelled() => return Err(Error::aborted()),
                p = gate.clone().acquire_owned() => p.map_err(|e| Error::msg(e.to_string()))?,
            };
            let cancel = ctx.cancel.child_token();
            let timed_out = Arc::new(AtomicBool::new(false));
            let stopped_by_user = Arc::new(AtomicBool::new(false));
            // The child's time limit is a deadline of the calling run's clock, and that clock is
            // stopped while the child waits for a person.
            let clock = run
                .as_ref()
                .map(|r| r.shared.clock.clone())
                .unwrap_or_else(|| Arc::new(WaitClock::new()));
            let waits = Arc::new(HumanWaits::new(clock.clone()));
            emit(AgentEvent::SubagentStart {
                id: id.clone(),
                name: name.clone(),
                task: task.clone(),
                profile: profile_name.clone(),
                parent_id: run.as_ref().map(|r| r.run_id.clone()),
                depth: Some(1),
                dynamic: false,
                role: None,
                tools: None,
            });
            // Listed in the run's control from here, so the host can stop THIS child alone.
            let _registered = run
                .as_ref()
                .and_then(|r| r.shared.control.clone())
                .map(|control| {
                    let (flag, token) = (stopped_by_user.clone(), cancel.clone());
                    control.register_subagent(
                        SubagentInfo {
                            id: id.clone(),
                            name: name.clone(),
                            task: task.clone(),
                            profile: profile_name.clone(),
                            started_at: crate::util::now_ms(),
                            parent_id: None,
                            depth: None,
                            dynamic: false,
                            role: None,
                        },
                        Arc::new(move || {
                            flag.store(true, Ordering::SeqCst);
                            token.cancel();
                        }),
                    )
                });
            let spent = Arc::new(Mutex::new(Usage::default()));
            let forward = {
                let (run, waits, id, name, spent) = (
                    run.clone(),
                    waits.clone(),
                    id.clone(),
                    name.clone(),
                    spent.clone(),
                );
                // An in-process or worker child's usage events are its spending as it happens.
                let charge = !matches!(opts.isolation, SubagentIsolation::Remote { .. });
                Arc::new(move |e: &EventEnvelope| {
                    waits.see(&e.event);
                    // A remote child's usage is charged once, from what dispatch returns: a
                    // forwarded usage event is shown, not charged (it would count twice).
                    if charge && let AgentEvent::Usage { usage, .. } = &e.event {
                        spent.lock().unwrap().add(usage);
                        // Counted on the parent as it happens, so its limits see a long child.
                        if let Some(run) = &run {
                            run.add_usage(usage);
                        }
                    }
                    if let Some(run) = &run {
                        run.emit(AgentEvent::SubagentEvent {
                            id: id.clone(),
                            name: name.clone(),
                            event: Box::new(EventEnvelope {
                                event: slim_event(adopt_subagent_event(e.event.clone(), &id)),
                                ..e.clone()
                            }),
                        });
                    }
                }) as Arc<dyn Fn(&EventEnvelope) + Send + Sync>
            };
            let work = async {
                match &opts.isolation {
                    SubagentIsolation::InProcess { config, tools } => {
                        run_in_process(
                            &opts,
                            config,
                            tools.as_ref(),
                            profile.as_ref().map(|(_, p)| *p),
                            &task,
                            &id,
                            run.as_deref(),
                            &cancel,
                            forward.clone(),
                            &spent,
                        )
                        .await
                    }
                    SubagentIsolation::Remote { dispatch } => {
                        let task = RemoteSubagentTask {
                            id: id.clone(),
                            name: name.clone(),
                            profile: profile_name.clone(),
                            input: task.clone(),
                            parent_run_id: run.as_ref().map(|r| r.run_id.clone()),
                            root_run_id: run
                                .as_ref()
                                .filter(|r| r.subagent.is_none())
                                .map(|r| r.run_id.clone()),
                            depth: run
                                .as_ref()
                                .and_then(|r| r.subagent.as_ref())
                                .map_or(0, |s| s.depth)
                                + 1,
                        };
                        run_remote(&opts, dispatch, task, &cancel, forward.clone(), &emit).await
                    }
                    SubagentIsolation::Worker { config, tools } => {
                        let base = (**config).clone();
                        let mut child = match profile.as_ref().and_then(|(_, p)| p.apply.clone()) {
                            Some(apply) => apply(base),
                            None => base,
                        };
                        // What a profile laid over the config is checked again: it crosses too.
                        no_site_headers(&name, &child)?;
                        if let Some((pname, _)) = &profile {
                            crate::subagent::worker::assert_worker_safe_config(
                                &child,
                                &format!("subagent \"{name}\": profile \"{pname}\" config"),
                            )?;
                        }
                        // The files it writes go into the calling run's directory.
                        child.run_dir = run.as_ref().and_then(|r| r.shared.run_dir());
                        // The calling run's hooks in force, asked for the child's calls under
                        // the root run's id.
                        let limits = run.as_ref().and_then(|r| {
                            r.shared
                                .outer
                                .shared_limits
                                .clone()
                                .map(|h| (h, r.shared.outer.root_run_id.clone()))
                        });
                        let lent = tools
                            .as_ref()
                            .map(|t| crate::tools::wrap::asking_caller(t, run.as_deref()));
                        crate::subagent::worker::run_in_worker(
                            &name,
                            child,
                            lent.as_ref(),
                            &task,
                            run.clone(),
                            limits,
                            &cancel,
                            forward.clone(),
                        )
                        .await
                        .map(|text| Outcome {
                            text,
                            charge: None,
                            usage: *spent.lock().unwrap(),
                        })
                    }
                }
            };
            let timer = async {
                if let Some(ms) = opts.timeout_ms.filter(|ms| *ms > 0) {
                    clock.sleep(ms).await;
                    timed_out.store(true, Ordering::SeqCst);
                    cancel.cancel();
                }
                futures::future::pending::<()>().await
            };
            let outcome: Result<Outcome> = tokio::select! {
                r = work => r,
                _ = timer => unreachable!(),
            };
            waits.end();
            match outcome {
                Ok(out) => {
                    if let (Some(charge), Some(run)) = (&out.charge, &run)
                        && !usage_is_zero(charge)
                    {
                        run.add_usage(charge);
                    }
                    let text = clip_subagent_text(&out.text, output_max);
                    emit(AgentEvent::SubagentComplete {
                        id,
                        name,
                        text: text.clone(),
                        usage: out.usage,
                    });
                    Ok(Value::String(text))
                }
                // The answer comes later (a remote dispatch's `defer_result`): the call hands it
                // on, and the journal parks the run on it.
                Err(err @ Error::Deferred { .. }) => Err(err),
                Err(err) => {
                    // The user's stop wins over a deadline that fired at the same moment; a stop
                    // of the whole call is the parent's, not this child's.
                    let stopped =
                        stopped_by_user.load(Ordering::SeqCst) && !ctx.cancel.is_cancelled();
                    let timed_out = timed_out.load(Ordering::SeqCst) && !stopped;
                    let message = if stopped {
                        format!(
                            "subagent \"{name}\" was stopped by the user before it finished - carry on without its result, or take another approach"
                        )
                    } else if timed_out {
                        format!(
                            "subagent \"{name}\" timed out after {}ms",
                            opts.timeout_ms.unwrap_or_default()
                        )
                    } else {
                        err.to_string()
                    };
                    // A remote child that failed may still say what it spent (an error with
                    // `usage`): charged, and named on the event.
                    let spent = match &opts.isolation {
                        SubagentIsolation::Remote { .. } => err
                            .usage()
                            .map(|u| remote_subagent_usage_of(Some(&u)))
                            .filter(|u| !usage_is_zero(u)),
                        SubagentIsolation::InProcess { .. } | SubagentIsolation::Worker { .. } => {
                            None
                        }
                    };
                    if let (Some(spent), Some(run)) = (&spent, &run) {
                        run.add_usage(spent);
                    }
                    emit(AgentEvent::SubagentError {
                        id,
                        name,
                        error: message.clone(),
                        stopped: stopped.then_some(true),
                        usage: spent,
                    });
                    if stopped || timed_out {
                        return Err(Error::msg(message));
                    }
                    Err(err)
                }
            }
        }
    })
    .read_only(read_only)
    .prompt_hint(hint);
    // As the cores' input: the tool reads it itself.
    tool.raw_input = true;
    // A worker the Orchestrator mode may run a node on (`orchestrator/mod.rs`): its profiles.
    tool.subagent_worker = Some(SubagentWorkerMark {
        profiles: worker_profiles,
        remote,
    });
    // In-process: the child's run replays from the journal, so the call runs again. A remote
    // or worker child keeps no journal of the calling run: its result is recorded.
    tool.journal_rerun = in_process;
    Ok(tool)
}

#[allow(clippy::too_many_arguments)]
async fn run_in_process(
    opts: &SubagentToolOptions,
    config: &AgentConfig,
    host_tools: Option<&ToolSet>,
    profile: Option<&SubagentProfile>,
    task: &str,
    id: &str,
    run: Option<&crate::tools::wrap::ToolRun>,
    cancel: &CancellationToken,
    forward: Arc<dyn Fn(&EventEnvelope) + Send + Sync>,
    spent: &Arc<Mutex<Usage>>,
) -> Result<Outcome> {
    let base = config.clone();
    let mut child = match profile.and_then(|p| p.apply.clone()) {
        Some(apply) => apply(base),
        None => base,
    };
    if let Some(host) = host_tools {
        for (n, t) in crate::tools::wrap::asking_caller(host, run) {
            child.tools.insert(n, t);
        }
    }
    // A child the host lets ask (`ask_user` in its config) asks through THE CALLING RUN: its
    // handler, its count and cap, the question marked with this subagent - never through a
    // handler of its own.
    if child.ask_user.is_some()
        && let Some(channel) = run.and_then(|r| r.shared.ask_user.clone())
    {
        let depth = run
            .and_then(|r| r.subagent.as_ref().map(|s| s.depth))
            .or(channel.route.as_ref().map(|s| s.depth))
            .unwrap_or(0)
            + 1;
        child.ask_route = Some(channel.routed(SubagentRef {
            id: id.to_string(),
            depth,
        }));
    }
    // A child runs under the calling run's lease (one in its config is dropped), is spent for
    // the run the host started, and asks that run's shared limits when its own agent has none.
    child.run_lease = None;
    if let Some(r) = run {
        child.outer_run = Some(crate::shared_limits::OuterRun {
            journal: r.journal.clone(),
            ..r.shared.outer.clone()
        });
        child.run_dir = r.shared.run_dir();
    }
    if cancel.is_cancelled() {
        return Err(Error::aborted());
    }
    let agent = create_agent(child).await?;
    let run_error: Arc<Mutex<Option<String>>> = Arc::default();
    let on_event = {
        let err = run_error.clone();
        Arc::new(move |e: &EventEnvelope| {
            if let AgentEvent::Error { phase, error, .. } = &e.event
                && phase == "run"
            {
                *err.lock().unwrap() = Some(error.clone());
            }
            forward(e);
        })
    };
    let result = agent
        .run(
            task,
            RunOptions {
                on_event: Some(on_event),
                cancel: Some(cancel.clone()),
                ..Default::default()
            },
        )
        .await;
    agent
        .close_with(crate::agent::CloseOptions {
            wait_for_runs: false,
            timeout_ms: 5_000,
        })
        .await;
    let result = result?;
    // Its own journal parked it (the calling run has none): only the run the host started can
    // wait.
    if result.parked.is_some() {
        return Err(Error::msg(format!(
            "subagent \"{}\": its run parked, and a subagent's run cannot wait - only the run the host started can (give the calling agent persistence.journal instead)",
            opts.name
        )));
    }
    if result.stopped {
        return Err(Error::Aborted(format!(
            "subagent \"{}\" was aborted",
            opts.name
        )));
    }
    if let Some(e) = run_error.lock().unwrap().clone() {
        return Err(Error::msg(e));
    }
    Ok(Outcome {
        text: result.final_text,
        charge: None,
        usage: *spent.lock().unwrap(),
    })
}

async fn run_remote(
    opts: &SubagentToolOptions,
    dispatch: &RemoteSubagentDispatch,
    task: RemoteSubagentTask,
    cancel: &CancellationToken,
    forward: Arc<dyn Fn(&EventEnvelope) + Send + Sync>,
    emit: &(dyn Fn(AgentEvent) + Sync),
) -> Result<Outcome> {
    let open = Arc::new(AtomicBool::new(true));
    let forwarded = Arc::new(AtomicUsize::new(0));
    let dropped = Arc::new(AtomicUsize::new(0));
    let sink = {
        let (open, forwarded, dropped) = (open.clone(), forwarded.clone(), dropped.clone());
        Arc::new(move |raw: Value| {
            if !open.load(Ordering::SeqCst) {
                return;
            }
            let event = remote_subagent_event_of(&raw);
            match event {
                Some(event)
                    if forwarded.load(Ordering::SeqCst) < REMOTE_SUBAGENT_LIMITS.max_events =>
                {
                    let seq = forwarded.fetch_add(1, Ordering::SeqCst) as u64 + 1;
                    forward(&EventEnvelope::new(event, seq, 1));
                }
                _ => {
                    dropped.fetch_add(1, Ordering::SeqCst);
                }
            }
        })
    };
    let context = RemoteSubagentContext {
        cancel: cancel.clone(),
        emit: sink,
    };
    let out = if cancel.is_cancelled() {
        Err(Error::aborted())
    } else {
        // A stop does not wait for a dispatch that ignores it.
        tokio::select! {
            biased;
            _ = cancel.cancelled() => Err(Error::aborted()),
            r = (dispatch)(task, context) => r,
        }
    };
    open.store(false, Ordering::SeqCst);
    let lost = dropped.load(Ordering::SeqCst);
    if lost > 0 {
        emit(AgentEvent::Log {
            level: "warn".into(),
            message: format!(
                "[subagent] {}: {lost} event(s) of the remote child were dropped (not an event, too big, or past {})",
                opts.name, REMOTE_SUBAGENT_LIMITS.max_events
            ),
        });
    }
    let out = out?;
    let usage = remote_subagent_usage_of(out.usage.as_ref());
    Ok(Outcome {
        text: out.text,
        charge: Some(usage),
        usage,
    })
}
