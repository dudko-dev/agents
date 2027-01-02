//! The typed events of a run (`events.ts`). An event serializes to exactly the JSON the
//! TypeScript cores emit (`packages/agent-protocol/spec/events.schema.json`): `type` first,
//! camelCase fields, optional fields left out; an error is its message. A consumer gets each
//! event inside an [`EventEnvelope`], which adds the run's `seq` (from 1) and `attempt`.

use crate::loop_types::{Plan, PlanStep, StepResult, Usage};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// One option of a question to the user.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct QuestionOption {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// The helper an approval or a question comes from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubagentRef {
    pub id: String,
    pub depth: u32,
}

fn is_false(b: &bool) -> bool {
    !*b
}

/// Set on the `run.start` of a run that continues a checkpointed one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunResumed {
    pub completed_steps: usize,
    pub remaining_steps: usize,
}

/// An event of a run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum AgentEvent {
    #[serde(rename = "run.start", rename_all = "camelCase")]
    RunStart {
        goal: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        run_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        resumed: Option<RunResumed>,
    },
    #[serde(rename = "plan.created")]
    PlanCreated { plan: Plan },
    #[serde(rename = "plan.step-added")]
    PlanStepAdded { step: PlanStep, index: usize },
    #[serde(rename = "plan.revised")]
    PlanRevised { plan: Plan, reason: String },
    /// `config.decision_model` was asked a closed question (`point`: `replan` | `triage`);
    /// `accepted: false` = the ordinary model call ran.
    #[serde(rename = "decision", rename_all = "camelCase")]
    Decision {
        point: String,
        accepted: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        choice: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        confidence: Option<f64>,
        threshold: f64,
        /// `low-confidence` | `invalid-choice` | `invalid-confidence` | `error` | `timeout` |
        /// `needs-model`
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
        duration_ms: u64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
    },
    #[serde(rename = "triage.decided")]
    TriageDecided {
        planning: bool,
        reason: String,
        /// `decision-model` | `model` | `fallback`
        by: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mode: Option<String>,
    },
    /// `tier` / `model` / `tier_reason`: only with `executor_tiers` - the tier the step starts
    /// on, its model id, and why that tier (`planned` | `default` | `fallback`).
    #[serde(rename = "step.start", rename_all = "camelCase")]
    StepStart {
        step: PlanStep,
        index: usize,
        total: usize,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tier: Option<crate::tiers::ModelTier>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tier_reason: Option<String>,
    },
    /// The step failed on `from` and goes on on the stronger tier `to` (`escalation`).
    #[serde(rename = "step.escalated")]
    StepEscalated {
        step: PlanStep,
        from: crate::tiers::ModelTier,
        to: crate::tiers::ModelTier,
        model: String,
        /// `blocked` | `empty-result` | `tool-arguments` | `output-cut` | `error`
        reason: String,
    },
    /// A line for a log (`level`: `debug` | `info` | `warn` | `error`).
    #[serde(rename = "log")]
    Log { level: String, message: String },
    #[serde(rename = "step.text-delta")]
    StepTextDelta { step: PlanStep, delta: String },
    #[serde(rename = "step.reasoning-delta")]
    StepReasoningDelta { step: PlanStep, delta: String },
    #[serde(rename = "step.tool-call")]
    StepToolCall {
        step: PlanStep,
        name: String,
        input: Value,
        /// The id the tool is called with, the same in the call's result. `None` in the prompted
        /// tool mode, where a call has none.
        #[serde(default, rename = "callId", skip_serializing_if = "Option::is_none")]
        call_id: Option<String>,
    },
    #[serde(rename = "step.tool-result")]
    StepToolResult {
        step: PlanStep,
        name: String,
        output: Value,
        ok: bool,
        /// The same id as the call's.
        #[serde(default, rename = "callId", skip_serializing_if = "Option::is_none")]
        call_id: Option<String>,
    },
    #[serde(rename = "step.complete")]
    StepComplete { step: PlanStep, result: StepResult },
    #[serde(rename = "replan.decision", rename_all = "camelCase")]
    ReplanDecision {
        /// `continue` | `revise` | `finish`
        mode: String,
        reason: String,
        #[serde(default, skip_serializing_if = "is_false")]
        by_user: bool,
        /// `llm-decision` | `user-message` | `user-answer` | `decision-model`
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cause: Option<String>,
        #[serde(default, skip_serializing_if = "is_false")]
        failed: bool,
        /// The decision model's confidence, when it decided.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        confidence: Option<f64>,
    },
    #[serde(rename = "final.text-delta")]
    FinalTextDelta { delta: String },
    #[serde(rename = "final.reasoning-delta")]
    FinalReasoningDelta { delta: String },
    #[serde(rename = "final")]
    Final { text: String },
    /// `phase`: `plan` | `execute` | `replan` | `synthesize` | `compact` | `subagent` | `search` |
    /// `media`
    #[serde(rename = "usage")]
    Usage { phase: String, usage: Usage },
    /// A call that is being made again. The retry's own number is not on the wire (the
    /// envelope's `attempt` is the run's).
    #[serde(rename = "retry")]
    Retry {
        phase: String,
        #[serde(skip)]
        retry: u32,
        error: String,
    },
    #[serde(rename = "budget.exceeded")]
    BudgetExceeded { kind: String, tokens: u64, cap: u64 },
    #[serde(rename = "context.compacted", rename_all = "camelCase")]
    ContextCompacted {
        /// `history` | `trace` | `tool-results` (stale results inside a step's tool loop)
        scope: String,
        before_tokens: u64,
        after_tokens: u64,
        /// No summary could be written: the older part was shortened without one, for what this
        /// run sends (the store keeps it whole).
        #[serde(default, skip_serializing_if = "is_false")]
        fallback: bool,
    },
    /// A media tool wrote a file (`config.media`): its path, what its bytes are, its size, the
    /// model; for `generate_image` with `images`, what became of them (paths and a count only).
    #[serde(rename = "media.generated", rename_all = "camelCase")]
    MediaGenerated {
        /// `image` | `speech`
        kind: String,
        path: String,
        media_type: String,
        bytes: u64,
        model: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        references: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<PlanStep>,
    },
    /// A file tool (`fs_write`) or the sandbox's guest (`fs.writeFile`) wrote a workspace file.
    #[serde(rename = "file.written", rename_all = "camelCase")]
    FileWritten {
        path: String,
        media_type: String,
        bytes: u64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<PlanStep>,
    },
    /// A file tool (`fs_delete`) deleted a file that existed.
    #[serde(rename = "file.deleted")]
    FileDeleted {
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<PlanStep>,
    },
    /// An audio file was transcribed (`source`: `attachment` | `tool`).
    #[serde(rename = "media.transcribed", rename_all = "camelCase")]
    MediaTranscribed {
        source: String,
        name: String,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        language: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        duration_in_seconds: Option<f64>,
        model: String,
    },
    #[serde(rename = "tools.discovered")]
    ToolsDiscovered {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<PlanStep>,
        query: String,
        names: Vec<String>,
    },
    #[serde(rename = "tool.approval-requested", rename_all = "camelCase")]
    ToolApprovalRequested {
        id: String,
        name: String,
        input: Value,
        read_only: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<PlanStep>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        subagent: Option<SubagentRef>,
        /// The rule that asked, when an explicit `ask` rule did.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rule: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        summary: Option<String>,
        /// Set when the request is about an MCP server's skill about to enter the model's
        /// context, not a tool call: the server's words, as plain text.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        skill: Option<Value>,
        /// Set when the call is asked only because the tool runs code while the run acts on
        /// these MCP servers' skills.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mcp_skills: Option<Vec<String>>,
        /// Set when the question is about a site off the allow list (`egress.ask`).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        site: Option<crate::tools::site_consent::EgressSite>,
        /// Set when the call would change something at a site with access set up
        /// (`egress.siteHeaders`): header names only, never a value. Boxed: it is larger than
        /// the rest of the events.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        site_write: Option<Box<crate::tools::site_keys::EgressSiteWrite>>,
        /// The call can be undone (`RunOptions::undo` and a tool marked with
        /// [`crate::undo::with_undo`]).
        #[serde(default, skip_serializing_if = "is_false")]
        undoable: bool,
    },
    #[serde(rename = "tool.approval-resolved")]
    ToolApprovalResolved {
        id: String,
        name: String,
        approved: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
        automatic: bool,
        /// The question was not answered: the run parks at the end of the tool round with it
        /// (`persistence.journal`).
        #[serde(default, skip_serializing_if = "is_false")]
        parked: bool,
    },
    #[serde(rename = "user.question-asked", rename_all = "camelCase")]
    UserQuestionAsked {
        id: String,
        question: String,
        options: Vec<QuestionOption>,
        multiple: bool,
        allow_other: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<PlanStep>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        subagent: Option<SubagentRef>,
    },
    #[serde(rename = "user.question-answered")]
    UserQuestionAnswered {
        id: String,
        /// `choice` | `other` | `declined` | `timeout` | `stopped`
        action: String,
        automatic: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        choice: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    /// An MCP server asks the user for input in the middle of a tool call. Its text is
    /// third-party data, cleaned and capped.
    #[serde(rename = "mcp.elicitation-requested", rename_all = "camelCase")]
    McpElicitationRequested {
        id: String,
        server: String,
        tool: String,
        /// `form` | `url`
        mode: String,
        message: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        requested_schema: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        url: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<PlanStep>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        subagent: Option<SubagentRef>,
    },
    /// How an MCP question ended. `fields` are the NAMES of the fields sent, never a value.
    #[serde(rename = "mcp.elicitation-answered")]
    McpElicitationAnswered {
        id: String,
        server: String,
        tool: String,
        /// `accept` | `decline` | `cancel`
        action: String,
        automatic: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fields: Option<Vec<String>>,
    },
    #[serde(rename = "message.queued")]
    MessageQueued { id: String, text: String },
    /// A page context reached the run (`RunOptions::context` at `run`, or one sent with a
    /// message at `message`): its keys only, never the values.
    #[serde(rename = "page.context")]
    PageContext {
        keys: Vec<String>,
        /// `run` | `message`
        at: String,
        /// Entries the caps, the cleaning or `config.page_context` left out.
        #[serde(skip_serializing_if = "is_zero_usize")]
        dropped: usize,
    },
    #[serde(rename = "message.delivered")]
    MessageDelivered {
        id: String,
        text: String,
        /// `round` | `step` (in a graph: the graph editor's decision about it is on record) |
        /// `final`
        at: String,
    },
    /// A resumed run stopped replaying its journal: the call made at `position` is not the one
    /// on record there. The run goes on live from it.
    /// `config.run_lease`: a renew answered `false` (`refused`), failed (`error`, its message in
    /// `error`) or did not answer before the lease ran out (`expired`). The run is stopped at
    /// once and persists nothing more. Fires once, before the run fails with
    /// `Error::RunLease` (`lost: true`).
    #[serde(rename = "lease.lost")]
    LeaseLost {
        owner: String,
        reason: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    #[serde(rename = "journal.diverged")]
    JournalDiverged {
        position: String,
        /// `model` | `tool`
        kind: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stage: Option<String>,
    },
    /// The run parked (`persistence.journal`): it waits for `items` from outside, its
    /// `waiting` snapshot is on record, and `run()` returns with `parked`. Resume it with
    /// `resume_from_run_id` and `answers`.
    #[serde(rename = "run.parked")]
    RunParked {
        items: Vec<crate::agent::journal::ParkedItem>,
        /// When it parked (epoch ms).
        at: u64,
    },
    #[serde(rename = "stopped")]
    Stopped {},
    #[serde(rename = "error")]
    Error {
        phase: String,
        error: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        code: Option<String>,
    },
    #[serde(rename = "subagent.start", rename_all = "camelCase")]
    SubagentStart {
        id: String,
        name: String,
        task: String,
        /// The profile the parent model chose, for a host-defined subagent with profiles.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        profile: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parent_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        depth: Option<u32>,
        #[serde(default, skip_serializing_if = "is_false")]
        dynamic: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        role: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tools: Option<Vec<String>>,
    },
    #[serde(rename = "subagent.event")]
    SubagentEvent {
        id: String,
        name: String,
        event: Box<EventEnvelope>,
    },
    #[serde(rename = "subagent.complete")]
    SubagentComplete {
        id: String,
        name: String,
        text: String,
        usage: Usage,
    },
    #[serde(rename = "subagent.error")]
    SubagentError {
        id: String,
        name: String,
        error: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stopped: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        usage: Option<Usage>,
    },
    #[serde(rename = "skill.activated")]
    SkillActivated {
        name: String,
        /// `plan` (the planner picked it) | `tool` (`load_skill`)
        by: String,
        /// The MCP server whose skill it is.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        server: Option<String>,
    },
    /// A request of the `web_fetch` tool: allowed or refused by the egress policy. `url` is
    /// origin and path only (a query string can carry a secret).
    #[serde(rename = "egress.request")]
    EgressRequest {
        url: String,
        allowed: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        status: Option<u16>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    #[serde(rename = "skill.learned")]
    SkillLearned {
        name: String,
        description: String,
        update: bool,
        /// The length of the lesson; its text is never in the event.
        chars: usize,
        sources: Vec<String>,
    },
    #[serde(rename = "skill.forgotten")]
    SkillForgotten { name: String },
    /// The Orchestrator mode laid the work out as a graph (`plan.created` follows with the nodes
    /// as steps, for consumers that do not know graphs). `definition` is what the engine runs.
    #[serde(rename = "orchestrator.graph", rename_all = "camelCase")]
    OrchestratorGraph {
        version: u32,
        graph: Value,
        definition: Value,
        thought: String,
        /// `orchestrator.max_edits`: the edits the graph editor may make in this run, at most.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max_edits: Option<u32>,
    },
    /// The Orchestrator mode could not lay out a graph that runs: the run goes on in the plan mode.
    #[serde(rename = "orchestrator.fallback")]
    OrchestratorFallback {
        reason: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        issues: Option<Vec<String>>,
    },
    /// The graph editor decided at a pause between waves.
    #[serde(rename = "orchestrator.edit")]
    OrchestratorEdit {
        version: u32,
        /// `edit` | `finish`
        mode: String,
        ops: Vec<Value>,
        reason: String,
        /// `failure` | `review` | `message` | `wave`
        trigger: String,
        /// `applied` | `refused` | `pending-approval`
        status: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        graph: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        definition: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        diff: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        issues: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        widens: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tainted: Option<bool>,
    },
    #[serde(rename = "pipeline.started")]
    PipelineStarted {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pipeline: Option<String>,
    },
    #[serde(rename = "pipeline.node.started", rename_all = "camelCase")]
    PipelineNodeStarted {
        node_id: String,
        visit: u32,
        from: Vec<String>,
    },
    #[serde(rename = "pipeline.node.finished", rename_all = "camelCase")]
    PipelineNodeFinished {
        node_id: String,
        visit: u32,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        route: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        usage: Option<Usage>,
        /// The visit failed, and a reviser is asked what to do.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        failed: Option<String>,
    },
    /// The host's check of a node's answer found work not done.
    #[serde(rename = "pipeline.node.checked", rename_all = "camelCase")]
    PipelineNodeChecked {
        node_id: String,
        visit: u32,
        problems: Vec<String>,
        attempt: u32,
        retrying: bool,
    },
    #[serde(rename = "pipeline.edge", rename_all = "camelCase")]
    PipelineEdge {
        from: String,
        to: String,
        edge_id: String,
        visit: u32,
        fired: bool,
    },
    #[serde(rename = "pipeline.node.skipped", rename_all = "camelCase")]
    PipelineNodeSkipped {
        node_id: String,
        from: Vec<String>,
        /// `maxNodeVisits` | `maxRuns` | `removed`
        reason: String,
    },
    #[serde(rename = "pipeline.node.failed", rename_all = "camelCase")]
    PipelineNodeFailed {
        node_id: String,
        visit: u32,
        error: String,
    },
    #[serde(rename = "pipeline.revised")]
    PipelineRevised {
        version: u32,
        definition: Value,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    /// A human step waits for a person (`settings.human`; the pipelines executor's event):
    /// `kind` `approval` | `form`, `deadline` in milliseconds since the epoch.
    #[serde(rename = "human.waiting", rename_all = "camelCase")]
    HumanWaiting {
        node_id: String,
        visit: u32,
        kind: String,
        prompt: String,
        deadline: i64,
    },
    /// A person answered a human step (`approve` | `reject`; never the note or the values).
    #[serde(rename = "human.answered", rename_all = "camelCase")]
    HumanAnswered {
        node_id: String,
        visit: u32,
        decision: String,
    },
    /// A human step had no answer by its deadline: its `onTimeout` decides.
    #[serde(rename = "human.timeout", rename_all = "camelCase")]
    HumanTimeout { node_id: String, visit: u32 },
    #[serde(rename = "pipeline.finished", rename_all = "camelCase")]
    PipelineFinished {
        /// `maxRuns` | `maxNodeVisits` | `aborted`
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stopped_by: Option<String>,
        runs: u32,
    },
}

impl AgentEvent {
    /// The wire name of this event (`run.start`, `step.tool-call`, …).
    pub fn kind(&self) -> String {
        serde_json::to_value(self)
            .ok()
            .and_then(|v| v.get("type").and_then(Value::as_str).map(str::to_string))
            .unwrap_or_default()
    }
}

/// The node of a graph an event comes from, and the node's visit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NodeTag {
    pub node_id: String,
    pub visit: u32,
}

/// The run's emit with a place for a graph node's tag.
pub(crate) type TaggedEmit = std::sync::Arc<dyn Fn(AgentEvent, Option<&NodeTag>) + Send + Sync>;

/// An event as a consumer gets it: numbered within its run.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventEnvelope {
    #[serde(flatten)]
    pub event: AgentEvent,
    /// Set on an event a graph forwards from one of its nodes (the node's `subagent.*` events).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub node_id: Option<String>,
    /// With `node_id`: the node's visit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visit: Option<u32>,
    /// The event's number in its run, from 1.
    pub seq: u64,
    /// The run's attempt (1 unless the run was resumed).
    pub attempt: u32,
}

impl EventEnvelope {
    pub fn new(event: AgentEvent, seq: u64, attempt: u32) -> Self {
        EventEnvelope {
            event,
            node_id: None,
            visit: None,
            seq,
            attempt,
        }
    }

    /// The same event, said to come from a node of a graph.
    pub fn tagged(mut self, tag: Option<&NodeTag>) -> Self {
        if let Some(tag) = tag {
            self.node_id = Some(tag.node_id.clone());
            self.visit = Some(tag.visit);
        }
        self
    }
}

// By hand: `nodeId` / `visit` are the envelope's tags on a forwarded event, and fields of their
// own on the `pipeline.*` events.
impl<'de> Deserialize<'de> for EventEnvelope {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        use serde::de::Error;
        let value = Value::deserialize(deserializer)?;
        let event: AgentEvent = serde_json::from_value(value.clone()).map_err(D::Error::custom)?;
        let own = serde_json::to_value(&event).map_err(D::Error::custom)?;
        let tag = |key: &str| value.get(key).filter(|_| own.get(key).is_none());
        Ok(EventEnvelope {
            node_id: tag("nodeId").and_then(Value::as_str).map(str::to_string),
            visit: tag("visit").and_then(Value::as_u64).map(|v| v as u32),
            seq: value
                .get("seq")
                .and_then(Value::as_u64)
                .ok_or_else(|| D::Error::missing_field("seq"))?,
            attempt: value
                .get("attempt")
                .and_then(Value::as_u64)
                .ok_or_else(|| D::Error::missing_field("attempt"))? as u32,
            event,
        })
    }
}

fn is_zero_usize(n: &usize) -> bool {
    *n == 0
}
