//! What every tool of a run is wrapped in (`tool-wrap.ts`): the consent gate, the run's
//! tool-call budget and the cap on what the model reads of a result. Built-in tools (`ask_user`,
//! `find_tools`, …) skip the gate and the budget. The wrapper also hands the tool its run.

use crate::agent::journal::{CallState, JournalCall, PENDING_OUTPUT};
use crate::error::{Error, Result};
use crate::events::{AgentEvent, SubagentRef};
use crate::files::VirtualFileSystem;
use crate::limits::tool_budget_message;
use crate::llm::model::{OutputKind, ToolResultOutput};
use crate::loop_types::{PlanStep, Usage};
use crate::tools::approval::{
    About, ApprovalEvents, ApprovalState, CallConsent, CanUndo, DescribeWrite, GatedCall,
    PARKED_REASON, PersonQuestion, ToolPermission, ask_person, gate_tool_call_in,
};
use crate::tools::ask_user::AskUserChannel;
use crate::tools::site_consent::{EgressSite, SiteConsent, SiteRun, SiteVerdict, settle_site};
use crate::tools::site_keys::{EgressSiteWrite, SITE_MASK};
use crate::tools::tool::{
    AgentTool, ModelOutputArgs, ToolCallContext, ToolSet, default_model_output,
};
use crate::tools::wait_clock::WaitClock;
use crate::undo::{FileToolNames, OpenUndo, TaskUndoJournal, ToolUndo, UndoDenies};
use crate::util::{len16, take16};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;

pub type Emit = Arc<dyn Fn(AgentEvent) + Send + Sync>;

fn truncated(s: &str, max: usize) -> String {
    let n = len16(s);
    if n > max {
        format!("{}… [truncated {} chars]", take16(s, max), n - max)
    } else {
        s.to_string()
    }
}

/// Clip what the MODEL sees of one tool result to `max_chars` (0 = no cap; the Node core's
/// `truncateToolModelOutput`): a text value, the JSON of a JSON value (which then becomes text),
/// and the text parts of a content value. Errors and the files of a content value pass through.
pub fn truncate_tool_model_output(output: ToolResultOutput, max_chars: usize) -> ToolResultOutput {
    if max_chars == 0 {
        return output;
    }
    match output.kind {
        OutputKind::Text => match output.value.as_str() {
            Some(text) if len16(text) > max_chars => ToolResultOutput {
                kind: OutputKind::Text,
                value: truncated(text, max_chars).into(),
            },
            _ => output,
        },
        OutputKind::Json => {
            let text = output.value.to_string();
            if len16(&text) <= max_chars {
                return output;
            }
            ToolResultOutput {
                kind: OutputKind::Text,
                value: truncated(&text, max_chars).into(),
            }
        }
        OutputKind::Content => ToolResultOutput {
            kind: OutputKind::Content,
            value: match output.value {
                serde_json::Value::Array(parts) => parts
                    .into_iter()
                    .map(|mut part| {
                        let long = part.get("type").and_then(|t| t.as_str()) == Some("text")
                            && part
                                .get("text")
                                .and_then(|t| t.as_str())
                                .is_some_and(|t| len16(t) > max_chars);
                        if long {
                            let text = part["text"].as_str().unwrap_or("").to_string();
                            part["text"] = truncated(&text, max_chars).into();
                        }
                        part
                    })
                    .collect(),
                other => other,
            },
        },
        OutputKind::ErrorText | OutputKind::ErrorJson => output,
    }
}

/// A tool result as the MODEL reads it when the tool shows it as it is, at most `max_chars`
/// long (0 = no cap). The trace and the events keep the whole result.
pub fn limit_model_output(output: &serde_json::Value, max_chars: usize) -> ToolResultOutput {
    truncate_tool_model_output(default_model_output(output), max_chars)
}

/// Counts a run's tool calls against `max_tool_calls` (0 = unlimited). A helper's counter has
/// its parent's: a call of a helper is a call of the run that started it.
#[derive(Debug, Default)]
pub struct CallCounter {
    cap: u32,
    calls: AtomicU32,
    parent: Option<Arc<CallCounter>>,
}

impl CallCounter {
    pub fn new(cap: u32, parent: Option<Arc<CallCounter>>) -> Self {
        Self::resumed(cap, parent, 0)
    }

    /// A counter that starts at `calls`: the calls a resumed run made before its checkpoint.
    pub fn resumed(cap: u32, parent: Option<Arc<CallCounter>>, calls: u32) -> Self {
        CallCounter {
            cap,
            calls: AtomicU32::new(calls),
            parent,
        }
    }

    pub fn calls(&self) -> u32 {
        self.calls.load(Ordering::Relaxed)
    }

    pub fn exhausted(&self) -> bool {
        (self.cap > 0 && self.calls() >= self.cap)
            || self.parent.as_ref().is_some_and(|p| p.exhausted())
    }

    /// Count one call, or fail with [`Error::ToolBudget`] when the budget is spent.
    pub fn count(&self) -> Result<()> {
        if self.cap > 0 && self.calls() >= self.cap {
            return Err(Error::ToolBudget(tool_budget_message(self.cap)));
        }
        if let Some(parent) = &self.parent {
            parent.count()?;
        }
        self.calls.fetch_add(1, Ordering::Relaxed);
        Ok(())
    }
}

/// The part of a run its tools share.
pub struct RunShared {
    pub(crate) emit: Emit,
    pub(crate) step: Mutex<Option<PlanStep>>,
    pub(crate) cancel: CancellationToken,
    pub(crate) run_id: String,
    pub(crate) approval: Arc<ApprovalState>,
    pub(crate) counter: Arc<CallCounter>,
    pub(crate) clock: Arc<WaitClock>,
    pub(crate) ask_user: Option<AskUserChannel>,
    pub(crate) subagent: Option<SubagentRef>,
    pub(crate) add_usage: Arc<dyn Fn(&Usage, &str) + Send + Sync>,
    pub(crate) builtins: HashSet<String>,
    pub(crate) discovered: Mutex<Vec<String>>,
    pub(crate) spawn: Option<Arc<crate::subagent::SpawnRun>>,
    pub(crate) skills: Option<Arc<crate::skills::SkillRunState>>,
    /// The MCP skills the run that started this one acts on (a helper works for its caller's
    /// skill too).
    /// The questions MCP servers asked the user in this run (helpers count on their caller's).
    pub(crate) elicitations: Arc<AtomicU32>,
    /// The run's control, when the host passed one: helpers register there, to be listed and
    /// stopped.
    pub(crate) control: Option<crate::agent::RunControl>,
    pub(crate) parent_mcp_skills: Option<Arc<dyn Fn() -> Vec<String> + Send + Sync>>,
    /// The run's call journal, when its store keeps one (a helper's run has none).
    pub(crate) journal: Option<Arc<crate::agent::journal::JournalScope>>,
    /// The cap on what the model reads of a tool's result: what the journal records as read.
    pub(crate) max_tool_output_chars: usize,
    /// The writes of the step in flight, while it may be escalated to a stronger tier (else
    /// `None`, and nothing reads it).
    pub(crate) step_writes: Mutex<Option<crate::tiers::StepWrites>>,
    /// Pages `web_fetch` read in this run (origin + path): provenance for any lesson the run
    /// writes, recorded by the harness, never named by the model.
    pub(crate) fetched: Mutex<Vec<String>>,
    /// The run the host started and the shared limits in force: what a helper, a graph node or
    /// an in-process subagent started from this run is spent for.
    pub(crate) outer: crate::shared_limits::OuterRun,
    /// The run's own directory (`<sandbox_root>/<run_id>/`): where its media tools write, and
    /// the only files they read. Made on first use, removed with the run unless `keep_sandbox`.
    pub(crate) sandbox_dir: Option<std::path::PathBuf>,
    /// Set once the run that owns `sandbox_dir` has removed it.
    pub(crate) sandbox_removed: Arc<AtomicBool>,
    /// The run's media budget and the pictures waiting for its model (`config.media`).
    pub(crate) media: Arc<crate::media::MediaRunState>,
    /// The run's usage so far (a resumed run's earlier spend included).
    pub(crate) usage_now: Arc<dyn Fn() -> Usage + Send + Sync>,
    /// `config.input_sanitizer`: what an approval request and a parked item show of an input.
    pub(crate) input_sanitizer: Option<crate::config::InputSanitizer>,
    /// `RunOptions::undo`: the journal of the task this run works on.
    pub(crate) undo: Option<TaskUndoJournal>,
}

impl RunShared {
    /// The run's directory, as a run started inside this one is given it.
    pub(crate) fn run_dir(&self) -> Option<crate::config::RunDir> {
        Some(crate::config::RunDir {
            path: self.sandbox_dir.clone()?,
            removed: self.sandbox_removed.clone(),
        })
    }

    /// The input as a request or a parked item shows it: after `input_sanitizer` (idempotent);
    /// a sanitizer that fails leaves the placeholder, never the raw input.
    pub(crate) async fn shown_input(
        &self,
        name: &str,
        input: &serde_json::Value,
    ) -> serde_json::Value {
        match &self.input_sanitizer {
            None => input.clone(),
            Some(sanitize) => sanitize(name, input.clone()).await.unwrap_or_else(|_| {
                serde_json::Value::String(crate::config::INPUT_SANITIZER_PLACEHOLDER.into())
            }),
        }
    }

    // The site as a request shows it: its address after `input_sanitizer`, the host always the
    // real one.
    async fn shown_site(
        &self,
        name: &str,
        input: &serde_json::Value,
        site: EgressSite,
    ) -> EgressSite {
        if self.input_sanitizer.is_none() {
            return site;
        }
        let mut asked = input.clone();
        if let Some(o) = asked.as_object_mut() {
            o.insert("url".into(), site.url.clone().into());
        }
        let clean = self.shown_input(name, &asked).await;
        let url = clean
            .get("url")
            .and_then(|v| v.as_str())
            .map_or_else(|| origin_of(&site.url), str::to_string);
        EgressSite {
            host: site.host,
            url,
        }
    }

    /// The MCP skills this run acts on, and those of the run that started it: while there is
    /// one, a tool that runs code is always asked.
    pub(crate) fn mcp_skills_acting(&self) -> Vec<String> {
        let mut names: Vec<String> = self
            .skills
            .as_ref()
            .map(|s| s.active_names())
            .unwrap_or_default()
            .into_iter()
            .filter(|n| crate::mcp::skills::is_mcp_skill_catalog_name(n))
            .collect();
        for name in self
            .parent_mcp_skills
            .as_ref()
            .map(|f| f())
            .unwrap_or_default()
        {
            if !names.contains(&name) {
                names.push(name);
            }
        }
        names
    }
}

/// The run a tool call belongs to, as the tool sees it.
pub struct ToolRun {
    pub run_id: String,
    /// The step that made the call.
    pub step: Option<PlanStep>,
    /// Set when the run is a helper of another run.
    pub subagent: Option<SubagentRef>,
    pub(crate) shared: Arc<RunShared>,
    /// The call's place in the run's journal: a run started inside it (a helper, an in-process
    /// subagent) journals under it.
    pub(crate) journal: Option<crate::agent::journal::JournalCall>,
    /// The id of the item this call would park as (`persistence.journal`): a question asked in
    /// it uses it as its own, so the host answers the question it saw.
    pub(crate) item_id: Option<String>,
    /// Set on a call of a tool that asks about sites (`egress.ask`).
    pub(crate) site: Option<SiteCall>,
    /// Where this call records its changes: the run has an undo journal and the call may
    /// change something ([`crate::undo::tool_undo_of`]).
    pub(crate) undo: Option<ToolUndo>,
    /// The names the file tools are mounted under, by file system: what a way back is judged
    /// by.
    pub(crate) files: Arc<FileTable>,
}

pub(crate) type FileTable = Vec<(Arc<VirtualFileSystem>, FileToolNames)>;

/// The file tools among `tools`: the first of each operation on each file system.
fn file_table(tools: &ToolSet) -> Arc<FileTable> {
    let mut table: FileTable = vec![];
    for (name, tool) in tools {
        let Some(binding) = &tool.file_binding else {
            continue;
        };
        if binding.op != "write" && binding.op != "delete" {
            continue;
        }
        let at = match table.iter().position(|(v, _)| Arc::ptr_eq(v, &binding.vfs)) {
            Some(at) => at,
            None => {
                table.push((binding.vfs.clone(), FileToolNames::default()));
                table.len() - 1
            }
        };
        let names = &mut table[at].1;
        let slot = match binding.op {
            "write" => &mut names.write,
            _ => &mut names.delete,
        };
        slot.get_or_insert_with(|| name.clone());
    }
    Arc::new(table)
}

fn names_of(files: &FileTable, vfs: &Arc<VirtualFileSystem>) -> Option<FileToolNames> {
    files
        .iter()
        .find(|(v, _)| Arc::ptr_eq(v, vfs))
        .map(|(_, names)| names.clone())
}

/// What the run's rules refuse, as things are when it is asked.
fn denies_of(shared: &RunShared) -> UndoDenies {
    let approval = shared.approval.clone();
    Arc::new(move |tool| approval.denies(tool))
}

/// What a call of a tool that asks about sites carries: the answer to the question about the
/// address in its input, and what a question about a redirect's says of the call.
pub(crate) struct SiteCall {
    pub(crate) name: String,
    pub(crate) input: serde_json::Value,
    pub(crate) read_only: bool,
    pub(crate) tool_call_id: String,
    pub(crate) verdict: Option<SiteVerdict>,
}

impl ToolRun {
    /// A run of its own for a tool executed by the host, outside an agent (the Dart port's
    /// `ToolRunContext`): its events go to `emit`, the tokens it spends to `add_usage` with
    /// their phase. No gate, no budget, no helpers.
    pub fn standalone(
        run_id: impl Into<String>,
        emit: impl Fn(AgentEvent) + Send + Sync + 'static,
        add_usage: impl Fn(&Usage, &str) + Send + Sync + 'static,
    ) -> Arc<ToolRun> {
        let run_id = run_id.into();
        let run_id_for_outer = run_id.clone();
        Arc::new(ToolRun {
            run_id: run_id.clone(),
            step: None,
            subagent: None,
            journal: None,
            item_id: None,
            site: None,
            undo: None,
            files: Arc::default(),
            shared: Arc::new(RunShared {
                emit: Arc::new(emit),
                step: Mutex::new(None),
                cancel: CancellationToken::new(),
                run_id,
                approval: Arc::new(crate::tools::approval::ApprovalState::new(None)),
                counter: Arc::new(CallCounter::new(0, None)),
                clock: Arc::new(crate::tools::wait_clock::WaitClock::new()),
                ask_user: None,
                subagent: None,
                add_usage: Arc::new(add_usage),
                builtins: HashSet::new(),
                discovered: Mutex::new(vec![]),
                spawn: None,
                skills: None,
                elicitations: Arc::new(AtomicU32::new(0)),
                control: None,
                parent_mcp_skills: None,
                journal: None,
                max_tool_output_chars: usize::MAX,
                step_writes: Mutex::new(None),
                fetched: Mutex::new(vec![]),
                outer: crate::shared_limits::OuterRun {
                    root_run_id: run_id_for_outer,
                    shared_limits: None,
                    journal: None,
                    sites: Arc::default(),
                },
                sandbox_dir: None,
                sandbox_removed: Arc::default(),
                media: Arc::default(),
                usage_now: Arc::new(Usage::default),
                input_sanitizer: None,
                undo: None,
            }),
        })
    }

    /// For a question about a change of this call's own: whether it can be undone, `None` when
    /// nothing of this call is kept.
    #[cfg(feature = "sandbox")]
    pub(crate) fn can_undo(
        &self,
        check: crate::undo::UndoCheck,
        input: serde_json::Value,
    ) -> Option<CanUndo> {
        self.undo.as_ref()?;
        let denies = denies_of(&self.shared);
        self.shared
            .undo
            .as_ref()
            .map(|u| u.asking(check, input, Some(denies), None))
    }

    /// What the file tools of `vfs` are mounted under in this run.
    pub(crate) fn file_names(&self, vfs: &Arc<VirtualFileSystem>) -> Option<FileToolNames> {
        names_of(&self.files, vfs)
    }

    /// This call as a tool run on a subagent's behalf sees it: without the call's place on
    /// the task's undo journal.
    pub(crate) fn without_undo(&self) -> Arc<ToolRun> {
        Arc::new(ToolRun {
            run_id: self.run_id.clone(),
            step: self.step.clone(),
            subagent: self.subagent.clone(),
            shared: self.shared.clone(),
            journal: self.journal.clone(),
            item_id: self.item_id.clone(),
            site: None,
            undo: None,
            files: self.files.clone(),
        })
    }

    /// The run's own directory (`<sandbox_root>/<run_id>/`), where the media tools write and the
    /// only place they read; `None` outside an agent's run. It may not exist yet.
    pub fn sandbox_dir(&self) -> Option<&std::path::Path> {
        self.shared.sandbox_dir.as_deref()
    }

    /// Stop the run's clock while this tool waits for a person (a question of its own, say),
    /// until the guard is dropped: a step's time limit and a subagent's do not count that time.
    /// Waits may overlap.
    pub fn pause_clock(&self) -> crate::tools::wait_clock::OwnedPause {
        self.shared.clock.pause_owned()
    }

    /// The run's usage so far.
    pub fn usage(&self) -> Usage {
        (self.shared.usage_now)()
    }

    /// Emit an event into the run's stream.
    pub fn emit(&self, event: AgentEvent) {
        (self.shared.emit)(event)
    }

    /// Count tokens a tool spent on a model of its own (phase `subagent`).
    pub fn add_usage(&self, usage: &Usage) {
        (self.shared.add_usage)(usage, "subagent")
    }

    /// Count tokens a tool spent, under the phase it names (`search` for a grounded web search).
    pub fn add_usage_as(&self, usage: &Usage, phase: &str) {
        (self.shared.add_usage)(usage, phase)
    }

    /// `model` as a call this tool makes inside its own call is made (the Node core's model
    /// calls inside a tool call, `<call>.m<k>` in the journal): under the run's shared limits
    /// (`stage` is the hooks' stage), and with `persistence.journal` recorded under this call -
    /// a resume that replays the call's reply answers it from the record, the model not asked
    /// again. Outside a run, or a run without either, it is `model` itself. The Node core does
    /// this for every model a tool calls inside a run (AsyncLocalStorage); here the tool asks
    /// for it, as it reaches its run through its context.
    pub fn model(
        &self,
        model: Arc<dyn crate::llm::model::LanguageModel>,
        stage: &'static str,
    ) -> Arc<dyn crate::llm::model::LanguageModel> {
        let outer = &self.shared.outer;
        let emit = self.shared.emit.clone();
        let model = crate::shared_limits::limited(
            &model,
            stage,
            outer.shared_limits.as_ref(),
            Some(&outer.root_run_id),
            Arc::new(move |message: String| {
                emit(AgentEvent::Log {
                    level: "warn".into(),
                    message,
                })
            }),
        );
        match &self.journal {
            // Only a call of this run's own journal scope (the Node core's `call.scope === scope`).
            Some(call)
                if self
                    .shared
                    .journal
                    .as_ref()
                    .is_some_and(|j| Arc::ptr_eq(j, &call.scope)) =>
            {
                Arc::new(crate::agent::journal::JournaledModel {
                    inner: model,
                    stage,
                    scope: call.scope.clone(),
                    inside: Some(call.call.clone()),
                })
            }
            _ => model,
        }
    }

    /// Run the run's consent gate for a call this tool makes on the run's behalf (the Dart
    /// port's `ToolRunContext.approve`): `tool_name` is judged by the mode and the rules as a call
    /// of that tool would be, and a person is asked when they say so - the run's clock stands
    /// still meanwhile. `Err` ([`Error::ToolDenied`]) when it is refused. The sandbox asks it for
    /// each workspace operation of its guest, under the file tool that grants it. A question here
    /// cannot park the run: a park answer is a refusal.
    pub async fn approve(
        &self,
        tool_name: &str,
        input: &serde_json::Value,
        read_only: bool,
    ) -> Result<()> {
        self.approve_told(tool_name, input, read_only, None)
            .await
            .map(|_| ())
    }

    /// [`ToolRun::approve`] for a change of its own: the request says whether it can be undone
    /// (`can_undo`), and `Ok(true)` that it was allowed on one that said so.
    pub(crate) async fn approve_told(
        &self,
        tool_name: &str,
        input: &serde_json::Value,
        read_only: bool,
        can_undo: Option<CanUndo>,
    ) -> Result<bool> {
        let shared = &self.shared;
        if shared.approval.permission(tool_name, read_only) == ToolPermission::Allow {
            return Ok(false);
        }
        let emit = shared.emit.clone();
        let emit2 = shared.emit.clone();
        let _pause = shared.clock.pause();
        let shown_input = shared.shown_input(tool_name, input).await;
        gate_tool_call_in(
            &shared.approval,
            GatedCall {
                tool_name,
                input: &shown_input,
                read_only,
                step: self.step.clone(),
                run_id: Some(shared.run_id.clone()),
                subagent: shared.subagent.clone(),
                tool_call_id: None,
                code_execution: false,
                mcp_skills: vec![],
            },
            ApprovalEvents {
                requested: &move |req| emit(crate::tools::approval::requested_event(req)),
                resolved: &move |id, name, approved, reason, automatic| {
                    emit2(AgentEvent::ToolApprovalResolved {
                        id: id.to_string(),
                        name: name.to_string(),
                        approved,
                        reason: reason.map(str::to_string),
                        automatic,
                        parked: false,
                    })
                },
            },
            &shared.cancel,
            Err("the question is asked inside a tool call, so it cannot wait"),
            &|_| {},
            CallConsent {
                can_undo,
                ..CallConsent::default()
            },
        )
        .await
    }

    /// The question about a site a redirect of this call leads to: `None` when it needs none or
    /// cannot be put. Fails when the run stops or parks.
    pub(crate) async fn ask_site(
        &self,
        consent: &SiteConsent,
        cancel: &CancellationToken,
    ) -> Result<Option<SiteVerdict>> {
        let Some(call) = &self.site else {
            return Ok(None);
        };
        let asker = SiteAsker {
            shared: &self.shared,
            step: self.step.clone(),
            name: &call.name,
            input: &call.input,
            read_only: call.read_only,
            tool_call_id: &call.tool_call_id,
            journal: self.journal.as_ref(),
        };
        Ok(asker.ask(consent, cancel).await?.0)
    }

    /// Cancelled when the run stops.
    pub fn cancel(&self) -> &CancellationToken {
        &self.shared.cancel
    }

    /// A page `web_fetch` read (origin + path), kept as the provenance of a lesson.
    pub(crate) fn record_fetched(&self, page: &str) {
        self.shared.fetched.lock().unwrap().push(page.to_string());
    }

    /// The pages `web_fetch` read in this run, each once, at most 10.
    pub(crate) fn fetched(&self) -> Vec<String> {
        let mut out: Vec<String> = vec![];
        for page in self.shared.fetched.lock().unwrap().iter() {
            if !out.contains(page) {
                out.push(page.clone());
            }
        }
        out.truncate(10);
        out
    }
}

// The question about a site for one call (`egress.ask`): the run's refusals and open
// questions, the handler, the events. It waits as long as any question, the run's clock stopped.
struct SiteAsker<'a> {
    shared: &'a Arc<RunShared>,
    step: Option<PlanStep>,
    name: &'a str,
    input: &'a serde_json::Value,
    read_only: bool,
    tool_call_id: &'a str,
    journal: Option<&'a JournalCall>,
}

impl SiteAsker<'_> {
    async fn ask(
        &self,
        consent: &SiteConsent,
        cancel: &CancellationToken,
    ) -> Result<(Option<SiteVerdict>, bool)> {
        let shared = self.shared;
        // A tool that is denied asks nothing: the gate says so.
        if shared.approval.permission(self.name, self.read_only) == ToolPermission::Deny {
            return Ok((None, false));
        }
        // Under the journal each call asks its own question, so that a parked one gets its own
        // answer back; the refusals are the run's all the same.
        let own: SiteRun;
        let run: &SiteRun = if shared.journal.is_some() {
            own = shared.outer.sites.unshared();
            &own
        } else {
            &shared.outer.sites
        };
        settle_site(
            run,
            consent,
            self.input,
            cancel,
            &shared.clock,
            |site| async move { self.put(site, cancel).await },
        )
        .await
    }

    async fn put(
        &self,
        site: EgressSite,
        cancel: &CancellationToken,
    ) -> Result<crate::tools::approval::McpSkillAnswer> {
        let shared = self.shared;
        let _pause = shared.clock.pause();
        let (emit, emit2, emit3) = (
            shared.emit.clone(),
            shared.emit.clone(),
            shared.emit.clone(),
        );
        let parked_name = self.name.to_string();
        ask_person(
            &shared.approval,
            PersonQuestion {
                tool_name: self.name,
                input: shared.shown_input(self.name, self.input).await,
                about: About::Site(shared.shown_site(self.name, self.input, site).await),
                read_only: self.read_only,
                step: self.step.clone(),
                run_id: Some(shared.run_id.clone()),
                subagent: shared.subagent.clone(),
                tool_call_id: Some(self.tool_call_id.to_string()),
            },
            ApprovalEvents {
                requested: &move |req| emit(crate::tools::approval::requested_event(req)),
                resolved: &move |id, name, approved, reason, automatic| {
                    emit2(AgentEvent::ToolApprovalResolved {
                        id: id.to_string(),
                        name: name.to_string(),
                        approved,
                        reason: reason.map(str::to_string),
                        automatic,
                        parked: false,
                    })
                },
            },
            cancel,
            match (self.journal, &shared.journal) {
                (Some(c), _) => Ok(c),
                (None, Some(_)) => {
                    Err("the question is not asked from a tool call of the run, so it cannot wait")
                }
                (None, None) => Err("parking a run needs config.persistence.journal"),
            },
            &move |id| {
                emit3(AgentEvent::ToolApprovalResolved {
                    id: id.to_string(),
                    name: parked_name.clone(),
                    approved: false,
                    reason: Some(PARKED_REASON.into()),
                    automatic: false,
                    parked: true,
                })
            },
        )
        .await
    }
}

// What a write's card says, after input_sanitizer: an address it does not give back is its
// origin, a body it does not give back is masked.
pub(crate) fn shown_write(
    shared: &Arc<RunShared>,
    name: &str,
    input: &serde_json::Value,
    describe: DescribeWrite,
) -> DescribeWrite {
    let (shared, name, input) = (shared.clone(), name.to_string(), input.clone());
    Arc::new(move |cancel| {
        let (shared, name, mut asked) = (shared.clone(), name.clone(), input.clone());
        let made = describe(cancel);
        Box::pin(async move {
            let write: EgressSiteWrite = made.await?;
            if shared.input_sanitizer.is_none() {
                return Ok(write);
            }
            if let Some(o) = asked.as_object_mut() {
                o.insert("url".into(), write.url.clone().into());
                if let Some(body) = &write.body {
                    o.insert("body".into(), body.clone().into());
                }
            }
            let clean = shared.shown_input(&name, &asked).await;
            let text = |key: &str| clean.get(key).and_then(|v| v.as_str()).map(str::to_string);
            Ok(EgressSiteWrite {
                url: text("url").unwrap_or_else(|| origin_of(&write.url)),
                body: write
                    .body
                    .as_ref()
                    .map(|_| text("body").unwrap_or_else(|| SITE_MASK.into())),
                ..write
            })
        })
    })
}

fn origin_of(url: &str) -> String {
    url::Url::parse(url)
        .map(|u| format!("{}/", u.origin().ascii_serialization()))
        .unwrap_or_default()
}

/// A host tool lent to a subagent is judged by the child's gate. A write to a site with access
/// set up (`egress.siteHeaders`), made on the calling run's behalf, is put to that run's gate
/// too: its mode, its rules, its handler and its "Always" - with the card that says what is
/// written.
pub(crate) fn asking_caller(tools: &ToolSet, caller: Option<&ToolRun>) -> ToolSet {
    tools
        .iter()
        .map(|(name, t)| {
            let (Some(consent), Some(caller)) = (t.call_consent.clone(), caller) else {
                return (name.clone(), t.clone());
            };
            let (shared, step) = (caller.shared.clone(), caller.step.clone());
            let (tool_name, inner) = (name.clone(), t.execute.clone());
            let mut lent = t.clone();
            lent.execute = Arc::new(move |input: serde_json::Value, ctx: ToolCallContext| {
                let own = consent(&input);
                let (shared, step) = (shared.clone(), step.clone());
                let (name, inner) = (tool_name.clone(), inner.clone());
                Box::pin(async move {
                    if own.site_write.is_some() {
                        // An in-process child's step waits for this call: its clock stops as
                        // the caller's does.
                        let _child = ctx
                            .run
                            .as_ref()
                            .filter(|r| !Arc::ptr_eq(&r.shared.clock, &shared.clock))
                            .map(|r| r.pause_clock());
                        let _pause = shared.clock.pause();
                        let read_only = own.read_only.unwrap_or(false);
                        let shown_input = shared.shown_input(&name, &input).await;
                        let own = CallConsent {
                            site_write: own
                                .site_write
                                .clone()
                                .map(|d| shown_write(&shared, &name, &input, d)),
                            ..own
                        };
                        let (emit, emit2) = (shared.emit.clone(), shared.emit.clone());
                        gate_tool_call_in(
                            &shared.approval,
                            GatedCall {
                                tool_name: &name,
                                input: &shown_input,
                                read_only,
                                step,
                                run_id: Some(shared.run_id.clone()),
                                subagent: shared.subagent.clone(),
                                tool_call_id: Some(ctx.tool_call_id.clone()),
                                code_execution: false,
                                mcp_skills: vec![],
                            },
                            ApprovalEvents {
                                requested: &move |req| {
                                    emit(crate::tools::approval::requested_event(req))
                                },
                                resolved: &move |id, name, approved, reason, automatic| {
                                    emit2(AgentEvent::ToolApprovalResolved {
                                        id: id.to_string(),
                                        name: name.to_string(),
                                        approved,
                                        reason: reason.map(str::to_string),
                                        automatic,
                                        parked: false,
                                    })
                                },
                            },
                            &ctx.cancel,
                            Err("the question is asked for a subagent, so it cannot wait"),
                            &|_| {},
                            own,
                        )
                        .await?;
                    }
                    inner(input, ctx).await
                })
            });
            (name.clone(), lent)
        })
        .collect()
}

/// `tools` wrapped for one run.
pub fn wrap_tools_for_run(tools: &ToolSet, shared: &Arc<RunShared>) -> ToolSet {
    let files = file_table(tools);
    tools
        .iter()
        .map(|(name, t)| {
            let builtin = shared.builtins.contains(name);
            let marked = builtin || t.read_only;
            // A tool that says call by call whether it only reads, and one that asks about
            // sites (`web_fetch`).
            let call_consent = t.call_consent.clone().filter(|_| !builtin);
            let site_consent = t.site_consent.clone().filter(|_| !builtin);
            let code_execution = t.code_execution;
            // Undo (`RunOptions::undo`): what the tool says of its calls, and the name a
            // report may say for it.
            let undo_check = t.undo_check.clone();
            let label = crate::undo::tool_label(name, t);
            let files = files.clone();
            let mounted = t
                .file_binding
                .as_ref()
                .and_then(|b| names_of(&files, &b.vfs));
            // What the call is to the journal: a built-in runs again on a replay (its effects
            // are on the run's own state), and so does a tool that runs a run inside it (an
            // in-process subagent: that run replays); every other result is recorded and
            // replayed. A question to the user is recorded like a tool's result.
            let journaled = !builtin || name == crate::tools::ask_user::ASK_USER_TOOL;
            let rerun = t.journal_rerun;
            let journaled = journaled && !rerun;
            let (name, inner, shared) = (name.clone(), t.execute.clone(), shared.clone());
            let key = name.clone();
            // What the model is shown of a result: the tool's own `to_model_output` under the
            // run's output cap. A result the journal recorded or handed back is shown as
            // recorded, the tool not asked again (the Node core's `journalModelOutput`).
            let own = t.clone();
            let max_chars = shared.max_tool_output_chars;
            let shown_of_call = {
                let own = own.clone();
                move |args: ModelOutputArgs| {
                    let own = own.clone();
                    async move {
                        truncate_tool_model_output(own.model_output(args).await, max_chars)
                    }
                }
            };
            let to_model_output: crate::tools::tool::ToModelOutput = {
                let (journal, shown_of_call) = (shared.journal.clone(), shown_of_call.clone());
                Arc::new(move |args: ModelOutputArgs| {
                    let recorded = journal
                        .as_ref()
                        .and_then(|j| j.take_shown(&args.tool_call_id))
                        .and_then(|v| ToolResultOutput::from_record(&v));
                    let shown_of_call = shown_of_call.clone();
                    Box::pin(async move {
                        match recorded {
                            Some(shown) => shown,
                            None => shown_of_call(args).await,
                        }
                    })
                })
            };
            let execute = move |input: serde_json::Value, ctx: ToolCallContext| {
                let (name, inner, shared) = (name.clone(), inner.clone(), shared.clone());
                let shown_of_call = shown_of_call.clone();
                let own = call_consent.as_ref().map(|c| c(&input)).unwrap_or_default();
                let read_only = own.read_only.unwrap_or(marked);
                let site_consent = site_consent.clone();
                let (undo_check, label) = (undo_check.clone(), label.clone());
                let (files, mounted) = (files.clone(), mounted.clone());
                let fut: crate::tools::tool::ToolFuture = Box::pin(async move {
                    let step = shared.step.lock().unwrap().clone();
                    let (call_id, call_input) = (ctx.tool_call_id.clone(), input.clone());
                    let shown_of = {
                        let shown_of_call = shown_of_call.clone();
                        move |output: serde_json::Value| -> futures::future::BoxFuture<'static, serde_json::Value> {
                            let args = ModelOutputArgs {
                                tool_call_id: call_id.clone(),
                                input: call_input.clone(),
                                output,
                            };
                            let shown_of_call = shown_of_call.clone();
                            Box::pin(async move { shown_of_call(args).await.to_record() })
                        }
                    };
                    let journal = shared.journal.clone();
                    let at = journal
                        .as_ref()
                        .and_then(|j| j.begin_tool_call(&name, &input, &ctx.tool_call_id));
                    // The journal: a call the interrupted attempt already made is answered
                    // from its record - the tool does not run, nobody is asked again; a call
                    // deferred then is answered from `answers`, or pending again.
                    if let (true, Some(journal), Some(at)) = (journaled, &journal, &at)
                        && !matches!(at.state, CallState::Live)
                    {
                        // A call answered without running is still a call of the run: it counts.
                        if !builtin {
                            let _ = shared.counter.count();
                        } else if let Some(channel) = &shared.ask_user {
                            channel.asked.fetch_add(1, Ordering::Relaxed);
                        }
                        let answered = match &at.state {
                            CallState::Replay(hit) => crate::agent::journal::replayed_result(hit),
                            CallState::Pending(entry) => {
                                // A question parked on: its answer is checked against the
                                // question and worded for the model, as a live one is.
                                let (asked, emit) = (input.clone(), shared.emit.clone());
                                let words = move |answer: &serde_json::Value, id: &str| {
                                    serde_json::Value::String(
                                        crate::tools::ask_user::answer_parked_question(
                                            &asked, answer, id, &*emit,
                                        ),
                                    )
                                };
                                let words: Option<&(dyn Fn(&serde_json::Value, &str) -> serde_json::Value + Send + Sync)> =
                                    (name == crate::tools::ask_user::ASK_USER_TOOL).then_some(&words);
                                journal.answer_deferred(at, entry, &shown_of, words).await
                            }
                            CallState::Live => unreachable!(),
                        };
                        // Made on an attempt this undo journal did not see: it cannot be
                        // undone from here. One refused before it made anything changed nothing,
                        // also as one that could no longer be undone: the journal's name for
                        // that says so, whatever the words of another failure are.
                        let unmade = matches!(
                            &at.state,
                            CallState::Replay(hit) if hit
                                .error
                                .as_ref()
                                .is_some_and(|e| e.name == crate::undo::NOT_KEPT_ERROR)
                        );
                        if !read_only
                            && !unmade
                            && let Some(undo) = &shared.undo
                            && !matches!(
                                answered,
                                Err(Error::ToolDenied(_) | Error::ToolBudget(_))
                            )
                            && !matches!(&answered, Ok(o) if crate::tiers::is_replayed_tool_output(o))
                        {
                            let done = match &answered {
                                Ok(output) if output.as_str() == Some(PENDING_OUTPUT) => None,
                                answered => Some(answered.is_ok()),
                            };
                            undo.replayed(&journal.item_id_of(at), &name, label.as_deref(), done);
                        }
                        if !read_only
                            && let Ok(output) = &answered
                            && output.as_str() != Some(PENDING_OUTPUT)
                            && let Some(w) = shared.step_writes.lock().unwrap().as_mut()
                            && !w.has(&name, &input)
                        {
                            w.record(&name, &input, output);
                        }
                        return answered;
                    }
                    let call = match (&journal, &at) {
                        (Some(j), Some(at)) => Some(JournalCall {
                            scope: j.clone(),
                            call: at.call.clone(),
                        }),
                        _ => None,
                    };
                    let cancel = ctx.cancel.clone();
                    // Refused as one that can no longer be undone, before anything was made.
                    let refused_unmade = AtomicBool::new(false);
                    let (write_name, write_input) = (name.clone(), input.clone());
                    let (deferred_input, deferred_step) = (input.clone(), step.clone());
                    let ran = async {
                    // A write that already succeeded in an EARLIER attempt at this step (the
                    // step was escalated to a stronger model) is not made again: its result
                    // then is the answer. Before the budget and the consent gate - a call that
                    // is not made costs neither. Read-only and built-in tools are never held.
                    if !read_only {
                        let earlier = shared
                            .step_writes
                            .lock()
                            .unwrap()
                            .as_ref()
                            .and_then(|w| w.replayed(&name, &input));
                        if let Some(output) = earlier {
                            return Ok(serde_json::Value::String(
                                crate::tiers::replay_output(&output),
                            ));
                        }
                    }
                    let mut site_call = None;
                    // Whether the person allowed the call as one that can be undone.
                    let mut told = false;
                    if !builtin {
                        // A site off the allow list is its own question, before the tool's. A
                        // call whose own question was shown, or whose site is refused, is not
                        // put to the gate as well.
                        let mut covered = false;
                        if let Some(consent) = &site_consent {
                            let asker = SiteAsker {
                                shared: &shared,
                                step: step.clone(),
                                name: &name,
                                input: &input,
                                read_only,
                                tool_call_id: &ctx.tool_call_id,
                                journal: call.as_ref(),
                            };
                            let (verdict, asked) = asker.ask(consent, &ctx.cancel).await?;
                            covered = asked || matches!(verdict, Some(SiteVerdict::Refused(_)));
                            site_call = Some(SiteCall {
                                name: name.clone(),
                                input: input.clone(),
                                read_only,
                                tool_call_id: ctx.tool_call_id.clone(),
                                verdict,
                            });
                        }
                        let mcp_skills = if code_execution {
                            shared.mcp_skills_acting()
                        } else {
                            vec![]
                        };
                        let grant = own.grant.as_deref().unwrap_or(&name);
                        if !covered
                            && crate::tools::approval::tighten_for_mcp_skills(
                                shared.approval.permission_under(&name, grant, read_only),
                                code_execution,
                                &mcp_skills,
                            ) != ToolPermission::Allow
                        {
                            let emit = shared.emit.clone();
                            let emit2 = shared.emit.clone();
                            let emit3 = shared.emit.clone();
                            let parked_name = name.clone();
                            let _pause = shared.clock.pause();
                            // The request shows the input after input_sanitizer.
                            let shown_input = shared.shown_input(&name, &input).await;
                            let own = CallConsent {
                                site_write: own
                                    .site_write
                                    .clone()
                                    .map(|d| shown_write(&shared, &name, &input, d)),
                                can_undo: match (&shared.undo, &undo_check) {
                                    (Some(undo), Some(check)) if !read_only => Some(undo.asking(
                                        check.clone(),
                                        input.clone(),
                                        Some(denies_of(&shared)),
                                        mounted.clone(),
                                    )),
                                    _ => None,
                                },
                                ..own.clone()
                            };
                            told = gate_tool_call_in(
                                &shared.approval,
                                GatedCall {
                                    tool_name: &name,
                                    input: &shown_input,
                                    read_only,
                                    step: step.clone(),
                                    run_id: Some(shared.run_id.clone()),
                                    subagent: shared.subagent.clone(),
                                    tool_call_id: Some(ctx.tool_call_id.clone()),
                                    code_execution,
                                    mcp_skills,
                                },
                                ApprovalEvents {
                                    requested: &move |req| {
                                        emit(crate::tools::approval::requested_event(req))
                                    },
                                    resolved: &move |id, name, approved, reason, automatic| {
                                        emit2(AgentEvent::ToolApprovalResolved {
                                            id: id.to_string(),
                                            name: name.to_string(),
                                            approved,
                                            reason: reason.map(str::to_string),
                                            automatic,
                                            parked: false,
                                        })
                                    },
                                },
                                &ctx.cancel,
                                match (&call, &journal) {
                                    (Some(c), _) => Ok(c),
                                    (None, Some(_)) => Err("the question is not asked from a tool call of the run, so it cannot wait"),
                                    (None, None) => Err("parking a run needs config.persistence.journal"),
                                },
                                &move |id| {
                                    emit3(AgentEvent::ToolApprovalResolved {
                                        id: id.to_string(),
                                        name: parked_name.clone(),
                                        approved: false,
                                        reason: Some(PARKED_REASON.into()),
                                        automatic: false,
                                        parked: true,
                                    })
                                },
                                own,
                            )
                            .await?;
                        }
                        shared.counter.count()?;
                    }
                    // A card about this very call said it can be undone: that holds, asked
                    // again or not ("always allow" lets a call through unasked).
                    if !told && let Some(c) = &call {
                        let cards = c.scope.told_undoable(&c.call);
                        if !cards.is_empty() {
                            let shown = shared.shown_input(&name, &input).await;
                            let hash = crate::agent::journal::journal_hash(
                                &serde_json::json!({"kind": "tool", "tool": name, "input": shown}),
                            );
                            told = cards.contains(&hash.as_str());
                        }
                    }
                    // Allowed as one that can be undone, and nothing here keeps it: not made.
                    if told && !read_only && (shared.undo.is_none() || undo_check.is_none()) {
                        refused_unmade.store(true, Ordering::SeqCst);
                        return Err(Error::msg(crate::undo::NOT_KEPT));
                    }
                    let item_id = match (&journal, &at) {
                        (Some(j), Some(at)) => Some(j.item_id_of(at)),
                        _ => None,
                    };
                    // A call that may change something is on the undo journal from here: once
                    // the task was undone it is not made at all.
                    let key = item_id.clone();
                    let open = match &shared.undo {
                        Some(undo) if !read_only => Some(undo.begin(
                            &name,
                            label.as_deref(),
                            undo_check.is_some(),
                            told,
                            item_id.as_deref(),
                        )?),
                        _ => None,
                    };
                    let run = Arc::new(ToolRun {
                        run_id: shared.run_id.clone(),
                        step: step.clone(),
                        subagent: shared.subagent.clone(),
                        shared: shared.clone(),
                        item_id,
                        journal: call.clone(),
                        site: site_call,
                        undo: open.as_ref().map(OpenUndo::handle),
                        files: files.clone(),
                    });
                    // Listed while it runs: a step ended under it does not know what it did.
                    let begun = (!read_only).then(|| input.clone());
                    if let Some(begun) = &begun
                        && let Some(w) = shared.step_writes.lock().unwrap().as_mut()
                    {
                        w.begin(&name, begun);
                    }
                    let out = inner(
                        input,
                        ToolCallContext {
                            run: Some(run),
                            ..ctx
                        },
                    )
                    .await;
                    if let Some(open) = open {
                        if out.is_err() && open.refused_unmade() {
                            refused_unmade.store(true, Ordering::SeqCst);
                        }
                        // Its result comes later - from outside the run, or from a run parked
                        // inside it: what it changed waits for that.
                        // A call that cannot defer is refused: it failed.
                        let waits = match &out {
                            Err(Error::Deferred { .. }) => journaled,
                            Err(Error::RunParked) => true,
                            _ => at
                                .as_ref()
                                .is_some_and(|a| a.call.child_parked.load(Ordering::SeqCst)),
                        };
                        match &key {
                            Some(key) if waits => open.park(key),
                            _ => open.end(out.is_ok()),
                        }
                    }
                    if let Some(begun) = &begun
                        && let Some(w) = shared.step_writes.lock().unwrap().as_mut()
                    {
                        w.settle(&name, begun);
                    }
                    out
                    }
                    .await;
                    // Parked: a question of the gate waits, or a run inside the call parked.
                    // The call is pending; the run parks at the end of the round.
                    if matches!(ran, Err(Error::RunParked))
                        || at
                            .as_ref()
                            .is_some_and(|a| a.call.child_parked.load(Ordering::SeqCst))
                    {
                        return Ok(serde_json::Value::String(PENDING_OUTPUT.into()));
                    }
                    // The result comes later, from outside: only a journaled call of the run's
                    // model can wait for it.
                    if let Err(Error::Deferred { note }) = &ran {
                        let (Some(journal), Some(at), true) = (&journal, &at, journaled) else {
                            return Err(Error::defer_refused(&name));
                        };
                        // The parked item shows the input after input_sanitizer.
                        let deferred_input = shared.shown_input(&name, &deferred_input).await;
                        journal
                            .defer_call(
                                at,
                                note.clone(),
                                &deferred_input,
                                deferred_step,
                                shared.subagent.clone(),
                            )
                            .await?;
                        return Ok(serde_json::Value::String(PENDING_OUTPUT.into()));
                    }
                    if !read_only
                        && let Ok(output) = &ran
                        && !crate::tiers::is_replayed_tool_output(output)
                        && let Some(w) = shared.step_writes.lock().unwrap().as_mut()
                    {
                        w.record(&write_name, &write_input, output);
                    }
                    // On record before the model reads it: a failed append ends the run.
                    if let (true, Some(journal), Some(at)) = (journaled, &journal, &at)
                        && (ran.is_ok() || crate::agent::journal::worth_recording_result(&ran, &cancel))
                    {
                        match &ran {
                            Err(error) if refused_unmade.load(Ordering::SeqCst) => {
                                journal.record_unmade_refusal(at, error).await?;
                            }
                            _ => {
                                let shown = match &ran {
                                    Ok(output) => Some(shown_of(output.clone()).await),
                                    Err(_) => None,
                                };
                                journal
                                    .record_tool_result(at, &ran, shown, 0, false)
                                    .await?;
                            }
                        }
                    }
                    ran
                });
                fut
            };
            (
                key,
                AgentTool {
                    execute: Arc::new(execute),
                    to_model_output: Some(to_model_output),
                    model_output_final: true,
                    ..t.clone()
                },
            )
        })
        .collect()
}
