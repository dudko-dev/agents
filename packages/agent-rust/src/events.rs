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

/// An event of a run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum AgentEvent {
    #[serde(rename = "run.start", rename_all = "camelCase")]
    RunStart {
        goal: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        run_id: Option<String>,
    },
    #[serde(rename = "plan.created")]
    PlanCreated { plan: Plan },
    #[serde(rename = "plan.step-added")]
    PlanStepAdded { step: PlanStep, index: usize },
    #[serde(rename = "plan.revised")]
    PlanRevised { plan: Plan, reason: String },
    #[serde(rename = "triage.decided")]
    TriageDecided {
        planning: bool,
        reason: String,
        /// `model` | `fallback`
        by: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mode: Option<String>,
    },
    #[serde(rename = "step.start")]
    StepStart {
        step: PlanStep,
        index: usize,
        total: usize,
    },
    #[serde(rename = "step.text-delta")]
    StepTextDelta { step: PlanStep, delta: String },
    #[serde(rename = "step.reasoning-delta")]
    StepReasoningDelta { step: PlanStep, delta: String },
    #[serde(rename = "step.tool-call")]
    StepToolCall {
        step: PlanStep,
        name: String,
        input: Value,
    },
    #[serde(rename = "step.tool-result")]
    StepToolResult {
        step: PlanStep,
        name: String,
        output: Value,
        ok: bool,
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
        /// `llm-decision` | `user-message` | `user-answer`
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cause: Option<String>,
        #[serde(default, skip_serializing_if = "is_false")]
        failed: bool,
    },
    #[serde(rename = "final.text-delta")]
    FinalTextDelta { delta: String },
    #[serde(rename = "final.reasoning-delta")]
    FinalReasoningDelta { delta: String },
    #[serde(rename = "final")]
    Final { text: String },
    /// `phase`: `plan` | `execute` | `replan` | `synthesize` | `compact` | `subagent`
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
        /// `history` | `trace`
        scope: String,
        before_tokens: u64,
        after_tokens: u64,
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
    },
    #[serde(rename = "tool.approval-resolved")]
    ToolApprovalResolved {
        id: String,
        name: String,
        approved: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
        automatic: bool,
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
    #[serde(rename = "message.queued")]
    MessageQueued { id: String, text: String },
    #[serde(rename = "message.delivered")]
    MessageDelivered {
        id: String,
        text: String,
        /// `round` | `step` | `final`
        at: String,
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

/// An event as a consumer gets it: numbered within its run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EventEnvelope {
    #[serde(flatten)]
    pub event: AgentEvent,
    /// The event's number in its run, from 1.
    pub seq: u64,
    /// The run's attempt (1 unless the run was resumed).
    pub attempt: u32,
}
