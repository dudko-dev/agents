//! The consent gate (`approval.ts`): which tool calls run by themselves, which a person is asked
//! about and which are refused. A security boundary: every rule here has a test in
//! `tests/approval.rs`.

use crate::error::{Error, Result};
use crate::events::{AgentEvent, SubagentRef};
use crate::loop_types::PlanStep;
use crate::tools::site_consent::EgressSite;
use crate::tools::site_keys::EgressSiteWrite;
use futures::future::BoxFuture;
use indexmap::IndexMap;
use serde_json::Value;
use std::collections::HashSet;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;

/// How much the agent may do without asking.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ToolApprovalMode {
    /// Every call runs.
    #[default]
    Autopilot,
    /// Read-only tools run; a person is asked about the rest.
    AskWrites,
    /// A person is asked about every call.
    AskAll,
    /// Read-only tools run; the rest are refused.
    ReadOnly,
}

impl ToolApprovalMode {
    pub fn parse(v: &str) -> Result<Self> {
        Ok(match v {
            "autopilot" => Self::Autopilot,
            "ask-writes" => Self::AskWrites,
            "ask-all" => Self::AskAll,
            "read-only" => Self::ReadOnly,
            other => {
                return Err(Error::Config(format!(
                    "unknown tool approval mode \"{other}\""
                )));
            }
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToolPermission {
    Allow,
    Ask,
    Deny,
}

/// What a person is asked.
#[derive(Debug, Clone)]
pub struct ToolApprovalRequest {
    pub id: String,
    pub tool_name: String,
    pub input: Value,
    pub read_only: bool,
    pub step: Option<PlanStep>,
    /// The run that asks (the cores' `runId`): a parked item's request names it too.
    pub run_id: Option<String>,
    pub subagent: Option<SubagentRef>,
    /// The rule that asked, when an explicit `ask` rule did.
    pub rule: Option<String>,
    pub tool_call_id: Option<String>,
    /// Set when the request is about an MCP server's skill about to enter the model's context,
    /// not a tool call (`tool_name` is `load_skill`): the server, the skill, its description,
    /// its size and the very text the model would read (`body`). Every string is the SERVER's:
    /// show it as plain text. `remember` on the answer is then "always for this server".
    pub skill: Option<Value>,
    /// Set when the call is asked ONLY because the tool runs code while the run acts on these
    /// MCP servers' skills (it would have been allowed otherwise).
    pub mcp_skills: Option<Vec<String>>,
    /// Set when the request is about a site off the allow list (`egress.ask`), not about the
    /// tool: the answer is for that address, `remember` is "Always for this host". No mode, rule
    /// or "always allow" of the tools' answers it.
    pub site: Option<EgressSite>,
    /// Set when the call would change something at a site with access set up
    /// (`egress.site_headers`): the method, the address, the body and the NAMES of the headers
    /// that hold a key, never a value.
    pub site_write: Option<EgressSiteWrite>,
    /// The call can be undone: the run has an undo journal (`RunOptions::undo`), the tool says
    /// so ([`crate::undo::with_undo`]) and there is room for what it takes. `false`: take it as
    /// one that cannot be. If it no longer can be once you allowed it, the call fails with
    /// nothing done.
    pub undoable: bool,
}

/// What a tool says of one call for the gate, when it is not the same for every call: `web_fetch`
/// with a site it can write to (`CallConsent`).
#[derive(Default, Clone)]
pub(crate) struct CallConsent {
    /// This call changes nothing. `None`: the tool's mark says.
    pub(crate) read_only: Option<bool>,
    /// The tool refuses this call whatever anybody says, and does nothing for it: nobody is
    /// asked.
    pub(crate) refused: bool,
    /// What "Always" is remembered under, in place of the tool's name.
    pub(crate) grant: Option<String>,
    /// What the request says of the call. Fails when the call cannot be described: then it is
    /// not put at all.
    pub(crate) site_write: Option<DescribeWrite>,
    /// Whether the call can be undone (a task's journal and the tool's check): asked only when
    /// a person is.
    pub(crate) can_undo: Option<CanUndo>,
}

pub(crate) type CanUndo = Arc<dyn Fn() -> BoxFuture<'static, bool> + Send + Sync>;

pub(crate) type DescribeWrite =
    Arc<dyn Fn(CancellationToken) -> BoxFuture<'static, Result<EgressSiteWrite>> + Send + Sync>;

pub(crate) type CallConsentOf = Arc<dyn Fn(&Value) -> CallConsent + Send + Sync>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolApprovalDecision {
    pub approved: bool,
    pub reason: Option<String>,
    /// Allow this tool for the rest of the agent's life without asking again.
    pub remember: bool,
    /// "The answer will come later, from outside the run" (the cores' `{ park: true }`): the run
    /// parks at the end of the tool round with this question, and is resumed with its answer
    /// (`RunOptions::answers`). Needs `persistence.journal` and a question asked from a tool call
    /// of the run; elsewhere it is a denial. `approved`, `reason` and `remember` are not read.
    pub park: bool,
}

impl ToolApprovalDecision {
    pub fn allow() -> Self {
        Self {
            approved: true,
            reason: None,
            remember: false,
            park: false,
        }
    }

    pub fn deny(reason: impl Into<String>) -> Self {
        Self {
            approved: false,
            reason: Some(reason.into()),
            remember: false,
            park: false,
        }
    }

    /// The answer comes later, from outside the run: the run parks (see `park`).
    pub fn park() -> Self {
        Self {
            approved: false,
            reason: None,
            remember: false,
            park: true,
        }
    }
}

/// What the events say of a question the run parks on.
pub(crate) const PARKED_REASON: &str = "parked: the answer comes from outside the run";

/// A request as a parked item shows it (the cores' `IToolApprovalRequest`).
pub(crate) fn request_json(req: &ToolApprovalRequest) -> Value {
    let mut o = serde_json::Map::new();
    o.insert("id".into(), Value::String(req.id.clone()));
    o.insert("toolName".into(), Value::String(req.tool_name.clone()));
    o.insert("input".into(), req.input.clone());
    o.insert("readOnly".into(), Value::Bool(req.read_only));
    if let Some(id) = &req.tool_call_id {
        o.insert("toolCallId".into(), Value::String(id.clone()));
    }
    if let Some(step) = &req.step {
        o.insert(
            "step".into(),
            serde_json::to_value(step).unwrap_or(Value::Null),
        );
    }
    if let Some(id) = &req.run_id {
        o.insert("runId".into(), Value::String(id.clone()));
    }
    if let Some(s) = &req.subagent {
        o.insert(
            "subagent".into(),
            serde_json::to_value(s).unwrap_or(Value::Null),
        );
    }
    if let Some(m) = &req.mcp_skills {
        o.insert(
            "mcpSkills".into(),
            serde_json::to_value(m).unwrap_or(Value::Null),
        );
    }
    if req.undoable {
        o.insert("undoable".into(), Value::Bool(true));
    }
    if let Some(r) = &req.rule {
        o.insert("rule".into(), Value::String(r.clone()));
    }
    if let Some(skill) = &req.skill {
        o.insert("skill".into(), skill.clone());
    }
    if let Some(site) = &req.site {
        o.insert(
            "site".into(),
            serde_json::to_value(site).unwrap_or(Value::Null),
        );
    }
    if let Some(write) = &req.site_write {
        o.insert(
            "siteWrite".into(),
            serde_json::to_value(write).unwrap_or(Value::Null),
        );
    }
    Value::Object(o)
}

/// The host's answer to a request. The token is cancelled when the answer is no longer wanted
/// (the run stopped, the time ran out).
pub type ToolApprovalHandler = Arc<
    dyn Fn(
            ToolApprovalRequest,
            CancellationToken,
        ) -> BoxFuture<'static, Result<ToolApprovalDecision>>
        + Send
        + Sync,
>;

/// Per tool name: what the gate does with a call.
pub type ToolRules = IndexMap<String, ToolPermission>;

#[derive(Clone, Default)]
pub struct ToolApprovalConfig {
    pub mode: ToolApprovalMode,
    /// Per tool name (exact, or a `*` glob): the rule wins over the mode.
    pub rules: IndexMap<String, ToolPermission>,
    pub on_request: Option<ToolApprovalHandler>,
    /// How long a person has, in ms. `None` = 300000; `0` = no limit.
    pub timeout_ms: Option<u64>,
}

pub const TOOL_APPROVAL_TIMEOUT_MS: u64 = 300_000;

fn glob_matches(glob: &str, name: &str) -> bool {
    let parts: Vec<&str> = glob.split('*').collect();
    let (first, last) = (parts[0], parts[parts.len() - 1]);
    if parts.len() == 1 {
        return glob == name;
    }
    if !name.starts_with(first) || name.len() < first.len() + last.len() {
        return false;
    }
    let mut rest = &name[first.len()..name.len() - last.len()];
    if !name[first.len()..].ends_with(last) {
        return false;
    }
    for mid in &parts[1..parts.len() - 1] {
        match rest.find(mid) {
            Some(i) => rest = &rest[i + mid.len()..],
            None => return false,
        }
    }
    true
}

/// The rule for `tool_name`: its exact entry, else the matching glob with the most literal text.
pub fn match_rule_entry(
    rules: &IndexMap<String, ToolPermission>,
    tool_name: &str,
) -> Option<(String, ToolPermission)> {
    if let Some(p) = rules.get(tool_name) {
        return Some((tool_name.to_string(), *p));
    }
    let mut best: Option<(usize, &String, ToolPermission)> = None;
    for (pattern, permission) in rules {
        if !pattern.contains('*') || !glob_matches(pattern, tool_name) {
            continue;
        }
        let len = pattern.replace('*', "").len();
        if best.is_none_or(|(b, _, _)| len > b) {
            best = Some((len, pattern, *permission));
        }
    }
    best.map(|(_, pattern, permission)| (pattern.clone(), permission))
}

fn mode_decision(mode: ToolApprovalMode, read_only: bool) -> ToolPermission {
    match (mode, read_only) {
        (ToolApprovalMode::Autopilot, _) => ToolPermission::Allow,
        (ToolApprovalMode::ReadOnly, true) | (ToolApprovalMode::AskWrites, true) => {
            ToolPermission::Allow
        }
        (ToolApprovalMode::ReadOnly, false) => ToolPermission::Deny,
        (ToolApprovalMode::AskWrites, false) | (ToolApprovalMode::AskAll, _) => ToolPermission::Ask,
    }
}

/// What happens to a call: a rule first, then a refusal by the mode, then what a person
/// remembered ("always allow"), then the mode.
pub fn decide_tool_permission(
    tool_name: &str,
    read_only: bool,
    mode: ToolApprovalMode,
    rules: &IndexMap<String, ToolPermission>,
    remembered: &HashSet<String>,
) -> ToolPermission {
    decide(tool_name, tool_name, read_only, mode, rules, remembered)
}

fn decide(
    tool_name: &str,
    grant: &str,
    read_only: bool,
    mode: ToolApprovalMode,
    rules: &IndexMap<String, ToolPermission>,
    remembered: &HashSet<String>,
) -> ToolPermission {
    if let Some((_, rule)) = match_rule_entry(rules, tool_name) {
        return rule;
    }
    let by_mode = mode_decision(mode, read_only);
    if by_mode == ToolPermission::Deny {
        return ToolPermission::Deny;
    }
    if remembered.contains(grant) {
        ToolPermission::Allow
    } else {
        by_mode
    }
}

/// The one rule that only ever tightens: code that runs (`code_execution`) while the run acts on
/// an MCP server's skill is asked when it would have been allowed. A deny stays a deny.
pub fn tighten_for_mcp_skills(
    permission: ToolPermission,
    code_execution: bool,
    mcp_skills: &[String],
) -> ToolPermission {
    if permission == ToolPermission::Allow && code_execution && !mcp_skills.is_empty() {
        ToolPermission::Ask
    } else {
        permission
    }
}

/// The gate's state for an agent (and for every helper of its runs: one consent state a tree).
pub struct ApprovalState {
    pub config: ToolApprovalConfig,
    mode: Mutex<ToolApprovalMode>,
    remembered: Mutex<HashSet<String>>,
    /// The MCP skills (and servers) a person let in for the agent's life: in memory only.
    pub(crate) mcp_skill_grants: Mutex<crate::mcp::skills::McpSkillGrants>,
    pub timeout_ms: u64,
}

impl ApprovalState {
    pub fn new(config: Option<ToolApprovalConfig>) -> Self {
        let config = config.unwrap_or_default();
        ApprovalState {
            mode: Mutex::new(config.mode),
            timeout_ms: config.timeout_ms.unwrap_or(TOOL_APPROVAL_TIMEOUT_MS),
            remembered: Mutex::new(HashSet::new()),
            mcp_skill_grants: Mutex::new(Default::default()),
            config,
        }
    }

    pub fn mode(&self) -> ToolApprovalMode {
        *self.mode.lock().unwrap()
    }

    pub fn set_mode(&self, mode: ToolApprovalMode) {
        *self.mode.lock().unwrap() = mode;
    }

    pub fn permission(&self, tool_name: &str, read_only: bool) -> ToolPermission {
        self.permission_under(tool_name, tool_name, read_only)
    }

    /// Whether a writing tool of that name is refused by the mode or a rule as things are.
    pub(crate) fn denies(&self, tool_name: &str) -> bool {
        self.permission(tool_name, false) == ToolPermission::Deny
    }

    /// The permission of a call whose "always allow" is remembered under `grant`.
    pub(crate) fn permission_under(
        &self,
        tool_name: &str,
        grant: &str,
        read_only: bool,
    ) -> ToolPermission {
        decide(
            tool_name,
            grant,
            read_only,
            self.mode(),
            &self.config.rules,
            &self.remembered.lock().unwrap(),
        )
    }
}

/// What the model reads when a call was refused.
pub fn tool_denied(reason: Option<&str>) -> Error {
    Error::ToolDenied(format!(
        "Tool call denied by the user{}. Do not retry it; continue without it, or report what is blocked.",
        reason.map(|r| format!(": {r}")).unwrap_or_default()
    ))
}

static SEQ: AtomicU64 = AtomicU64::new(0);

/// What the gate reports while it works.
pub struct ApprovalEvents<'a> {
    pub requested: &'a (dyn Fn(&ToolApprovalRequest) + Send + Sync),
    /// (id, name, approved, reason, automatic)
    pub resolved: &'a (dyn Fn(&str, &str, bool, Option<&str>, bool) + Send + Sync),
}

/// The `tool.approval-requested` event of a request.
pub(crate) fn requested_event(req: &ToolApprovalRequest) -> AgentEvent {
    AgentEvent::ToolApprovalRequested {
        id: req.id.clone(),
        name: req.tool_name.clone(),
        input: req.input.clone(),
        read_only: req.read_only,
        step: req.step.clone(),
        subagent: req.subagent.clone(),
        rule: req.rule.clone(),
        summary: None,
        skill: req.skill.clone(),
        mcp_skills: req.mcp_skills.clone(),
        site: req.site.clone(),
        site_write: req.site_write.clone().map(Box::new),
        undoable: req.undoable,
    }
}

/// The call the gate judges.
pub struct GatedCall<'a> {
    pub tool_name: &'a str,
    pub input: &'a Value,
    pub read_only: bool,
    pub step: Option<PlanStep>,
    /// The run that asks.
    pub run_id: Option<String>,
    pub subagent: Option<SubagentRef>,
    pub tool_call_id: Option<String>,
    /// The tool runs code.
    pub code_execution: bool,
    /// The MCP skills the run acts on (and those of the run that started it).
    pub mcp_skills: Vec<String>,
}

/// Let the call through, or fail with [`Error::ToolDenied`]. A call that needs a person waits
/// for the host's `on_request`: no handler, a handler that fails, no answer in time and a stop
/// of the run are all refusals.
pub async fn gate_tool_call(
    state: &ApprovalState,
    call: GatedCall<'_>,
    events: ApprovalEvents<'_>,
    cancel: &CancellationToken,
) -> Result<()> {
    gate_tool_call_in(
        state,
        call,
        events,
        cancel,
        Err("parking a run needs config.persistence.journal"),
        &|_| {},
        CallConsent::default(),
    )
    .await
    .map(|_| ())
}

/// [`gate_tool_call`] with the run's journal: the call the question is asked in (its id stable,
/// an answer on record or given with a resume, a question parked on) - or why the question
/// cannot park. `parked` hears the question's id when the run parks on it. `Ok(true)`: the call
/// was allowed by an answer given on a request that said it can be undone.
pub(crate) async fn gate_tool_call_in(
    state: &ApprovalState,
    call: GatedCall<'_>,
    events: ApprovalEvents<'_>,
    cancel: &CancellationToken,
    journal: std::result::Result<&crate::agent::journal::JournalCall, &str>,
    parked: &(dyn Fn(&str) + Send + Sync),
    own: CallConsent,
) -> Result<bool> {
    let grant = own.grant.as_deref().unwrap_or(call.tool_name);
    let by_policy = state.permission_under(call.tool_name, grant, call.read_only);
    let permission = tighten_for_mcp_skills(by_policy, call.code_execution, &call.mcp_skills);
    // A call the tool refuses anyway is left to it: a question about it would promise it.
    if permission == ToolPermission::Allow || (permission == ToolPermission::Ask && own.refused) {
        return Ok(false);
    }
    // Asked only because the run acts on an MCP server's skill: the request says which.
    let by_skill = permission != by_policy;
    // persistence.journal: a question has a stable id (its place in the run) and may be on
    // record already - answered, or parked on - from an earlier attempt.
    let (question, refusal) = match (permission, journal) {
        (ToolPermission::Ask, Ok(j)) => (
            Some(j.scope.question(&j.call, call.tool_name, call.input)),
            "",
        ),
        (_, Err(refusal)) => (None, refusal),
        _ => (None, ""),
    };
    let id = match &question {
        Some(q) => q.id.clone(),
        None => {
            let seq = SEQ.fetch_add(1, Ordering::Relaxed) + 1;
            format!(
                "approval-{}-{seq}",
                crate::util::base36(crate::util::now_ms())
            )
        }
    };
    let refuse = |reason: &str| {
        (events.resolved)(&id, call.tool_name, false, Some(reason), true);
        Err(tool_denied(Some(reason)))
    };
    let by_rule = match_rule_entry(&state.config.rules, call.tool_name);
    if permission == ToolPermission::Deny {
        return refuse(
            if state.mode() == ToolApprovalMode::ReadOnly && by_rule.is_none() {
                "the agent is in read-only mode"
            } else {
                "blocked by policy"
            },
        );
    }
    // An answer on record or given with the resume, or a question parked on and still open:
    // nobody is asked.
    let known = question
        .as_ref()
        .and_then(|q| q.recorded.clone().or_else(|| q.given.clone()));
    let waits = question.as_ref().is_some_and(|q| q.pending);
    let on_request = state.config.on_request.clone();
    if on_request.is_none() && known.is_none() && !waits {
        return refuse(if by_skill {
            "code runs only with a person's approval while the run acts on an MCP server's skill, and no approval handler is configured"
        } else {
            "no approval handler configured"
        });
    }
    // Unlike a summary, part of what is decided: without it the call is not put at all.
    let site_write = match &own.site_write {
        Some(describe) => Some(describe(cancel.clone()).await?),
        None => None,
    };
    // An answer on record and a question parked on say what their card said; else the call is
    // asked now.
    let said = question.as_ref().and_then(|q| match &q.recorded {
        Some(answer) => Some(answer.undoable == Some(true)),
        None => q.parked_undoable,
    });
    let undoable = match (said, &own.can_undo) {
        (Some(said), _) => said,
        (None, Some(check)) => check().await,
        (None, None) => false,
    };
    let req = ToolApprovalRequest {
        id: id.clone(),
        tool_name: call.tool_name.to_string(),
        input: call.input.clone(),
        read_only: call.read_only,
        step: call.step,
        run_id: call.run_id,
        subagent: call.subagent,
        rule: by_rule
            .filter(|(_, p)| *p == ToolPermission::Ask)
            .map(|(pattern, _)| pattern),
        tool_call_id: call.tool_call_id,
        skill: None,
        mcp_skills: by_skill.then(|| call.mcp_skills.clone()),
        site: None,
        site_write,
        undoable,
    };
    (events.requested)(&req);
    // The run parks at the end of the tool round with this question.
    let shown = request_json(&req);
    async fn park(
        q: &crate::agent::journal::JournalQuestion,
        shown: Value,
        id: &str,
        parked: &(dyn Fn(&str) + Send + Sync),
    ) -> Result<bool> {
        q.park(shown).await?;
        parked(id);
        Err(Error::RunParked)
    }
    let decision = match (&question, known) {
        (Some(q), None) if waits => return park(q, shown, &id, parked).await,
        (Some(_), Some(k)) => ToolApprovalDecision {
            approved: k.approved,
            reason: k.reason,
            remember: k.remember == Some(true),
            park: false,
        },
        _ => {
            let Some(on_request) = on_request else {
                return refuse("no approval handler configured");
            };
            let asked = CancellationToken::new();
            let answer = on_request(req, asked.clone());
            let timeout = async {
                if state.timeout_ms > 0 {
                    tokio::time::sleep(std::time::Duration::from_millis(state.timeout_ms)).await
                } else {
                    futures::future::pending::<()>().await
                }
            };
            let decision = tokio::select! {
                biased;
                _ = cancel.cancelled() => Err(Error::Aborted("the run was stopped while waiting for approval".into())),
                d = answer => d,
                _ = timeout => Err(Error::Timeout(format!("no approval decision within {} ms", state.timeout_ms))),
            };
            let decision = match decision {
                Ok(d) => d,
                Err(err) => {
                    asked.cancel();
                    return refuse(&err.to_string());
                }
            };
            if decision.park {
                // Parking needs the journal and a tool call to come back to: elsewhere it is
                // a denial.
                return match &question {
                    Some(q) => park(q, shown, &id, parked).await,
                    None => refuse(&format!("cannot park: {refusal}")),
                };
            }
            decision
        }
    };
    // On record before the call goes on: a crash after the answer does not ask again.
    if let Some(q) = &question
        && q.recorded.is_none()
    {
        q.record(&crate::agent::journal::JournalApproval {
            approved: decision.approved,
            reason: decision.reason.clone(),
            remember: decision.remember.then_some(true),
            undoable: undoable.then_some(true),
        })
        .await?;
    }
    if decision.approved && decision.remember {
        state.remembered.lock().unwrap().insert(grant.to_string());
    }
    (events.resolved)(
        &id,
        call.tool_name,
        decision.approved,
        decision.reason.as_deref(),
        false,
    );
    if decision.approved {
        Ok(undoable)
    } else {
        Err(tool_denied(decision.reason.as_deref()))
    }
}

/// What a person answered about an MCP skill (`by`: `person` | `no-handler` | `no-answer`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpSkillAnswer {
    pub approved: bool,
    /// "Always for this server".
    pub remember: bool,
    pub reason: Option<String>,
    pub by: &'static str,
}

/// Ask the person whether an MCP server's skill may enter the model's context: the same
/// `on_request`, `timeout_ms` and events as a tool call (the request carries `skill`,
/// `tool_name` is `load_skill`), but no mode, no rule and no "always allow" of the tools' - a
/// yes with `remember` is "Always for this server", kept by the caller. Answers with who gave
/// the answer; fails only when the run was stopped.
pub async fn ask_mcp_skill_consent(
    state: &ApprovalState,
    input: Value,
    skill: Value,
    step: Option<PlanStep>,
    subagent: Option<SubagentRef>,
    events: ApprovalEvents<'_>,
    cancel: &CancellationToken,
) -> Result<McpSkillAnswer> {
    ask_mcp_skill_consent_in(
        state,
        McpSkillQuestion {
            input,
            skill,
            step,
            run_id: None,
            subagent,
        },
        events,
        cancel,
        Err("parking a run needs config.persistence.journal"),
        &|_| {},
    )
    .await
}

/// What an MCP skill's consent card is about, and who asks.
pub(crate) struct McpSkillQuestion {
    pub input: Value,
    pub skill: Value,
    pub step: Option<PlanStep>,
    pub run_id: Option<String>,
    pub subagent: Option<SubagentRef>,
}

/// What a question put to a person about something else than a call is about.
pub(crate) enum About {
    /// An MCP server's skill about to enter the model's context.
    Skill(Value),
    /// A site off the allow list (`egress.ask`).
    Site(EgressSite),
}

/// A question about a skill or a site, and who asks.
pub(crate) struct PersonQuestion<'a> {
    pub tool_name: &'a str,
    pub input: Value,
    pub about: About,
    pub read_only: bool,
    pub step: Option<PlanStep>,
    pub run_id: Option<String>,
    pub subagent: Option<SubagentRef>,
    pub tool_call_id: Option<String>,
}

/// [`ask_mcp_skill_consent`] with the run's journal: the card's id is stable (its place in the
/// tool call that loads the skill), an answer on record or given with a resume is used, and a
/// `park()` decision parks the run ([`Error::RunParked`]) - or why it cannot park. `parked`
/// hears the card's id when the run parks on it.
pub(crate) async fn ask_mcp_skill_consent_in(
    state: &ApprovalState,
    q: McpSkillQuestion,
    events: ApprovalEvents<'_>,
    cancel: &CancellationToken,
    journal: std::result::Result<&crate::agent::journal::JournalCall, &str>,
    parked: &(dyn Fn(&str) + Send + Sync),
) -> Result<McpSkillAnswer> {
    ask_person(
        state,
        PersonQuestion {
            tool_name: crate::skills::LOAD_SKILL_TOOL,
            input: q.input,
            about: About::Skill(q.skill),
            read_only: true,
            step: q.step,
            run_id: q.run_id,
            subagent: q.subagent,
            tool_call_id: None,
        },
        events,
        cancel,
        journal,
        parked,
    )
    .await
}

/// The same question as a tool call's, about something else (a skill, a site): no mode, no rule
/// and no "always allow" of the tools' answers it, and a yes with `remember` is the caller's to
/// keep. Answers with who gave the answer; fails only when the run was stopped or parks.
pub(crate) async fn ask_person(
    state: &ApprovalState,
    q: PersonQuestion<'_>,
    events: ApprovalEvents<'_>,
    cancel: &CancellationToken,
    journal: std::result::Result<&crate::agent::journal::JournalCall, &str>,
    parked: &(dyn Fn(&str) + Send + Sync),
) -> Result<McpSkillAnswer> {
    let name = q.tool_name;
    let (skill, site) = match q.about {
        About::Skill(skill) => (Some(skill), None),
        About::Site(site) => (None, Some(site)),
    };
    // persistence.journal: the question's stable id, and what is on record for it. A site's is
    // bound to the site: an answer about one is never taken for another.
    let (question, refusal) = match journal {
        Ok(j) => {
            let (kind, about) = match (&skill, &site) {
                (Some(skill), _) => ("skill", Some(("skill", skill.clone()))),
                (None, site) => (
                    "tool",
                    site.as_ref()
                        .map(|s| ("site", serde_json::to_value(s).unwrap_or(Value::Null))),
                ),
            };
            (
                Some(j.scope.question_of(&j.call, kind, name, &q.input, about)),
                "",
            )
        }
        Err(refusal) => (None, refusal),
    };
    let id = match &question {
        Some(q) => q.id.clone(),
        None => {
            let seq = SEQ.fetch_add(1, Ordering::Relaxed) + 1;
            format!(
                "approval-{}-{seq}",
                crate::util::base36(crate::util::now_ms())
            )
        }
    };
    let refused = |reason: String, by: &'static str| {
        (events.resolved)(&id, name, false, Some(&reason), true);
        McpSkillAnswer {
            approved: false,
            remember: false,
            reason: Some(reason),
            by,
        }
    };
    let known = question
        .as_ref()
        .and_then(|q| q.recorded.clone().or_else(|| q.given.clone()));
    let waits = question.as_ref().is_some_and(|q| q.pending);
    let on_request = state.config.on_request.clone();
    if on_request.is_none() && known.is_none() && !waits {
        return Ok(refused(
            "no approval handler configured".into(),
            "no-handler",
        ));
    }
    let req = ToolApprovalRequest {
        id: id.clone(),
        tool_name: name.to_string(),
        input: q.input,
        read_only: q.read_only,
        step: q.step,
        run_id: q.run_id,
        subagent: q.subagent,
        rule: None,
        tool_call_id: q.tool_call_id,
        skill,
        mcp_skills: None,
        site,
        site_write: None,
        undoable: false,
    };
    (events.requested)(&req);
    let shown = request_json(&req);
    async fn park(
        q: &crate::agent::journal::JournalQuestion,
        shown: Value,
        id: &str,
        parked: &(dyn Fn(&str) + Send + Sync),
    ) -> Result<McpSkillAnswer> {
        q.park(shown).await?;
        parked(id);
        Err(Error::RunParked)
    }
    let decision = match (&question, known) {
        (Some(q), None) if waits => return park(q, shown, &id, parked).await,
        (Some(_), Some(k)) => ToolApprovalDecision {
            approved: k.approved,
            reason: k.reason,
            remember: k.remember == Some(true),
            park: false,
        },
        _ => {
            let Some(on_request) = on_request else {
                return Ok(refused(
                    "no approval handler configured".into(),
                    "no-handler",
                ));
            };
            let asked = CancellationToken::new();
            let answer = on_request(req, asked.clone());
            let timeout = async {
                if state.timeout_ms > 0 {
                    tokio::time::sleep(std::time::Duration::from_millis(state.timeout_ms)).await
                } else {
                    futures::future::pending::<()>().await
                }
            };
            let decision = tokio::select! {
                biased;
                _ = cancel.cancelled() => Err(Error::Aborted("the run was stopped while waiting for approval".into())),
                d = answer => d,
                _ = timeout => Err(Error::Timeout(format!("no approval decision within {} ms", state.timeout_ms))),
            };
            match decision {
                Ok(d) if d.park => {
                    // Parking needs the journal and a tool call to come back to: elsewhere it
                    // is a refusal.
                    return match &question {
                        Some(q) => park(q, shown, &id, parked).await,
                        None => Ok(refused(format!("cannot park: {refusal}"), "no-answer")),
                    };
                }
                Ok(d) => d,
                Err(err) => {
                    asked.cancel();
                    let answer = refused(err.to_string(), "no-answer");
                    if cancel.is_cancelled() {
                        return Err(err);
                    }
                    return Ok(answer);
                }
            }
        }
    };
    // On record before the call goes on: a crash after the answer does not ask again.
    if let Some(q) = &question
        && q.recorded.is_none()
    {
        q.record(&crate::agent::journal::JournalApproval {
            approved: decision.approved,
            reason: decision.reason.clone(),
            remember: decision.remember.then_some(true),
            undoable: None,
        })
        .await?;
    }
    (events.resolved)(
        &id,
        name,
        decision.approved,
        decision.reason.as_deref(),
        false,
    );
    Ok(McpSkillAnswer {
        approved: decision.approved,
        remember: decision.remember,
        reason: decision.reason,
        by: "person",
    })
}
