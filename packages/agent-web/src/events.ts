import type {
  EscalationReason,
  IPlan,
  IPlanStep,
  IStepResult,
  IUsage,
  ModelTier,
  TierReason,
} from './agent/loop-types.js'
import type { IDecisionEvent } from './decision.js'
import type { LimitKind } from './limits.js'
import type { McpAppToolResult } from './mcp/apps.js'
import type { McpElicitationReason, McpElicitationSchema } from './mcp/elicitation.js'
import type { McpSkillConsentView } from './mcp/skills.js'
import type { PipelineDefinition, PipelineEvent } from './pipeline/engine.js'
import type { GraphEditTrigger, IGraphEditOp, IGraphPlan } from './agent/orchestrator-shared.js'
import type { SessionHolder } from './sync/session.js'
import type { ToolApprovalApp, ToolChangeView } from './tools/approval.js'
import type { EgressSite } from './tools/site-consent.js'
import type { EgressSiteWrite } from './tools/site-keys.js'
import type { AskUserEvent } from './tools/ask-user-shared.js'
import type { IReferenceUse } from './tools/media-shared.js'

export type ReplanMode = 'continue' | 'revise' | 'finish'
export type Phase = 'plan' | 'execute' | 'replan' | 'synthesize'
/**
 * Phases a `usage` event can be charged to: the four stages plus compaction and subagents;
 * `decision` - a call to `config.decisionModel` (`usage.decisionCalls`, plus the tokens its API
 * reported); 'media' - a call to an image / speech / transcription model (`config.media`),
 * whose `usage` carries the media fields and zero tokens; and 'search' - a `web_search` through
 * the google provider (`config.search`): the grounding call is a model call, and these are the
 * tokens its API reported.
 */
/** `'app'`: a call outside any run - an MCP App's completion (`sampleForApp`), `decide`. */
export type UsagePhase = Phase | 'compact' | 'subagent' | 'decision' | 'media' | 'search' | 'app'

/**
 * Everything the agent does is streamed as a typed event so any UI (or none)
 * can render progress. The final answer arrives as a `final` event; there is no
 * built-in rendering. This is a browser-focused subset of the Node sibling's
 * event taxonomy (no persistence/otel events), plus `model.load` for WebLLM
 * weight-download progress.
 */
/**
 * Why the replanner was consulted (`replan.decision.cause`): the Node sibling's `ReplanCause`, minus
 * `'last-step'` / `'clean-step'` - this core emits no decision when it does not ask.
 */
export type ReplanCause = 'llm-decision' | 'user-message' | 'user-answer' | 'decision-model'

type AgentEventBody =
  /**
   * `runId` names the run for `persistence` / `resumeFromRunId`. `resumed` is set when it
   * continues a checkpointed run: the steps already done and the ones still to come.
   */
  | {
      type: 'run.start'
      goal: string
      runId?: string
      resumed?: { completedSteps: number; remainingSteps: number }
    }
  | { type: 'model.load'; progress: number; text: string }
  | { type: 'plan.thought-delta'; delta: string }
  | { type: 'plan.step-added'; step: IPlanStep; index: number }
  | { type: 'plan.created'; plan: IPlan }
  | { type: 'plan.revised'; plan: IPlan; reason: string }
  /**
   * `tier` / `model` / `tierReason`: only when `config.executorTiers` is on - the tier the step
   * starts on, its model id, and why that tier (see `TierReason`).
   */
  | {
      type: 'step.start'
      step: IPlanStep
      index: number
      total: number
      tier?: ModelTier
      model?: string
      tierReason?: TierReason
    }
  /**
   * The step failed on `from` and is retried on the stronger tier `to` (`config.escalation`);
   * `model` is the model id of `to`. Fires between the step's start and its completion.
   */
  | {
      type: 'step.escalated'
      step: IPlanStep
      from: ModelTier
      to: ModelTier
      model: string
      reason: EscalationReason
    }
  | { type: 'step.text-delta'; step: IPlanStep; delta: string }
  /** The executor model's streamed thoughts (thinking enabled + provider support). */
  | { type: 'step.reasoning-delta'; step: IPlanStep; delta: string }
  /**
   * `callId`: the id the tool is called with (`toolCallId`), the same in the call's result. Absent in
   * the prompted tool mode, where a call has none.
   */
  | { type: 'step.tool-call'; step: IPlanStep; name: string; input: unknown; callId?: string }
  | {
      type: 'step.tool-result'
      step: IPlanStep
      name: string
      output: unknown
      ok: boolean
      callId?: string
    }
  | { type: 'step.complete'; step: IPlanStep; result: IStepResult }
  /**
   * `byUser`: the replanner ran because the user sent a message (`RunControl.send`), not because a
   * step failed. `cause` (the Node sibling's field and values): `'user-message'` - the user sent a
   * message; `'user-answer'` - the person answered a question (`ask_user`: a pick or their own
   * words) in the step just done, and their answer may select work the plan does not hold;
   * `'decision-model'` - `config.decisionModel` decided; `'llm-decision'` - the replanner did. `failed`: the replanner call itself failed (unparsable output, the provider
   * down) and `mode: 'continue'` is the fallback, not the model's decision — the failure is the
   * `error` event (phase 'replan') just before this one. `confidence`: `config.decisionModel`
   * made this decision (the replanner was not called) - the probability it gave its choice.
   */
  | {
      /**
       * The triage of `planning: 'auto'` decided how this run starts: with the planner
       * (`planning: true`) or on one direct step. `by`: the decision model, the language model,
       * or 'fallback' (nobody could decide: planned). Before `plan.created`; not on a resume.
       */
      type: 'triage.decided'
      planning: boolean
      reason: string
      by: 'decision-model' | 'model' | 'fallback'
      /** `mode: 'auto'` only: the triage chose a graph of agents (the Orchestrator mode). */
      mode?: 'orchestrator'
    }
  /**
   * The Orchestrator mode laid the work out as a graph (instead of a plan; `plan.created` follows
   * with the nodes as steps, for consumers that do not know graphs). `version` is 1 for the
   * planner's graph; a resume announces it again. `definition` is what the engine runs.
   */
  | {
      type: 'orchestrator.graph'
      version: number
      graph: IGraphPlan
      definition: PipelineDefinition
      thought: string
      /** `orchestrator.maxEdits`: the edits the graph editor may make in this run, at most. */
      maxEdits?: number
    }
  /**
   * The Orchestrator mode could not lay out a graph that runs (the call failed, or the graph was
   * still invalid after one repair): the run goes on in the plan mode. `issues`: what was wrong.
   */
  | { type: 'orchestrator.fallback'; reason: string; issues?: string[] }
  /**
   * The graph editor decided at a pause between waves (`orchestrator.reviseOn`): an edit that was
   * `applied` (the graph is now `version`), `refused` (it broke a rule - `issues` - or the person
   * said no), or `pending-approval` (it widens what the run does, or follows untrusted input, and
   * waits for the person: `widens`, `tainted`, `diff`). 'finish' ends the graph. A replay of a
   * resumed run announces its applied edits again.
   */
  | {
      type: 'orchestrator.edit'
      version: number
      mode: 'edit' | 'finish'
      ops: IGraphEditOp[]
      reason: string
      trigger: GraphEditTrigger
      status: 'applied' | 'refused' | 'pending-approval'
      graph?: IGraphPlan
      definition?: PipelineDefinition
      diff?: string[]
      issues?: string[]
      widens?: string[]
      tainted?: boolean
    }
  | {
      type: 'replan.decision'
      mode: ReplanMode
      reason: string
      byUser?: boolean
      cause?: ReplanCause
      failed?: true
      confidence?: number
    }
  /**
   * `config.decisionModel` was asked a question: its answer was used (`accepted`), or the
   * ordinary model call ran and `reason` says why.
   */
  | IDecisionEvent
  | { type: 'final.text-delta'; delta: string }
  /** The synthesizer's streamed thoughts. */
  | { type: 'final.reasoning-delta'; delta: string }
  | { type: 'final'; text: string }
  | { type: 'usage'; phase: UsagePhase; usage: IUsage }
  | { type: 'retry'; phase: Phase; attempt: number; error: string }
  /** A run-level limit was reached; the run stops executing and writes its answer. */
  /** `scope: 'tasks'`: it is the budget the tasks of a board share (`createTaskBoard`), not the run's. */
  | { type: 'budget.exceeded'; kind: LimitKind; tokens: number; cap: number; scope?: 'tasks' }
  /** Older context was summarised to fit the window. */
  | {
      type: 'context.compacted'
      /** history = stored transcript; trace = the run's done steps; tool-results = stale results inside a step's tool loop. */
      scope: 'history' | 'trace' | 'tool-results'
      beforeTokens: number
      afterTokens: number
      /** No summary could be written: the older part was shortened without one. */
      fallback?: true
    }
  /** A skill's instructions entered the context (picked by the planner, or loaded by a tool call). */
  /** `server`: the MCP server the skill came from (a skill served with `skills: true`). */
  | { type: 'skill.activated'; name: string; by: 'plan' | 'tool'; server?: string }
  /** The agent wrote a lesson down as a skill (`config.learning`). */
  | {
      type: 'skill.learned'
      name: string
      description: string
      /** true when it rewrote an earlier lesson of the same name. */
      update: boolean
      chars: number
      /** What it consulted: the sources it named, then the pages web_fetch read in the run. */
      sources: string[]
    }
  /** A lesson was deleted (by the agent's forget_skill, or the host's forgetSkill). */
  | { type: 'skill.forgotten'; name: string }
  /**
   * A media tool (`config.media`) wrote a file to the virtual file system: `path` is where (read
   * it with `vfs.readDataUrl(path)` to show the picture or play the audio), `mediaType` what its
   * bytes are, `bytes` its size. `references`: a `generate_image` call with `images` - whether
   * those pictures were sent (`used`; false: the model takes none), how many and their paths.
   * The bytes themselves are never in an event.
   */
  | {
      type: 'media.generated'
      kind: 'image' | 'speech'
      path: string
      mediaType: string
      bytes: number
      model: string
      references?: IReferenceUse
      step?: IPlanStep
    }
  /**
   * A file tool (`createFileTools`: `fs_write`) or the sandbox's `fs.writeFile` wrote a file to
   * the virtual file system during the run: `path` is where, `mediaType` its MIME type, `bytes`
   * its size. The content is never in an event - read it with `vfs.read(path)`. Emitted once per
   * successful write; a write that was refused or failed emits nothing.
   */
  | { type: 'file.written'; path: string; mediaType: string; bytes: number; step?: IPlanStep }
  /** A file tool (`fs_delete`) deleted a file that existed. */
  | { type: 'file.deleted'; path: string; step?: IPlanStep }
  /**
   * An audio file was transcribed: one the user attached to the run ('attachment') or one the
   * model asked about ('tool'). `text` is what the model reads of it (cleaned and capped).
   */
  | {
      type: 'media.transcribed'
      source: 'attachment' | 'tool'
      name: string
      text: string
      language?: string
      durationInSeconds?: number
      model: string
    }
  /** find_tools activated more tools (large-catalogue search mode). */
  | { type: 'tools.discovered'; step?: IPlanStep; query: string; names: string[] }
  /** A tool call is waiting for the user's consent (see `toolApproval`). */
  | {
      type: 'tool.approval-requested'
      id: string
      name: string
      input: unknown
      readOnly: boolean
      step?: IPlanStep
      /** Set when a helper the model started is asking (see `ToolApprovalRequest.subagent`). */
      subagent?: { id: string; depth: number }
      /**
       * Set when an MCP App asks (`Agent.approveAppToolCall`), not the model: the app's server,
       * the tool's own name there and the app's `ui://` resource (see `ToolApprovalRequest.app`).
       */
      app?: ToolApprovalApp
      /** See `ToolApprovalRequest.mcpSkills`. */
      mcpSkills?: string[]
      /**
       * Set when the request is about an MCP server's skill about to enter the model's context,
       * not a tool call (see `ToolApprovalRequest.skill`): the server's words, as plain text.
       */
      skill?: McpSkillConsentView
      /**
       * Set when an explicit `'ask'` rule asked: its name or pattern (see
       * `ToolApprovalRequest.rule`). No remembered "always allow" answers it.
       */
      rule?: string
      /** The call is outside the run's `toolGrant` (see `ToolApprovalRequest.beyondGrant`). */
      beyondGrant?: true
      /** The tool's own words about the call, for the card (see `ToolApprovalRequest.summary`). */
      summary?: string
      /**
       * Set when the call would change the app itself: what and how, from the host's data (see
       * `ToolApprovalRequest.change`). Asked every time.
       */
      change?: ToolChangeView
      /**
       * The question is whether `web_fetch` may read this site, which is not on the allow list
       * (`egress.ask`, `ToolApprovalRequest.site`): show the host and the address, not `input`.
       */
      site?: EgressSite
      /** The call can be undone (see `ToolApprovalRequest.undoable`). */
      undoable?: true
      /**
       * The question is about a write by `web_fetch` to a site with access set up
       * (`ToolApprovalRequest.siteWrite`): method, address, body and header names.
       */
      siteWrite?: EgressSiteWrite
    }
  /** A consent decision: from the user, or `automatic` (policy denial). */
  | {
      type: 'tool.approval-resolved'
      id: string
      name: string
      approved: boolean
      reason?: string
      automatic: boolean
    }
  /**
   * The model asked the person a question (`ask_user`, `config.askUser`): `onQuestion` is being
   * called. `question` and the options are the MODEL's text, cleaned - show them as plain text.
   * `subagent`: a helper or a subagent of the run asks. Followed by `user.question-answered` with
   * the same id - unless the run parked on it (the Node package only).
   *
   * `user.question-answered`: how it ended - `action` 'choice' (with the labels picked in
   * `choice`), 'other' (the person's own words: they go to the model as the tool's result and
   * NEVER into an event), 'declined', 'timeout' or 'stopped'. `automatic`: nobody decided (a time
   * limit, a stop, a failed handler - `reason` - or an answer that did not fit the question).
   */
  | AskUserEvent<IPlanStep>
  /**
   * An MCP server asked the user for input during a tool call (the connection's `onElicitation`
   * is being called). `message`, `requestedSchema` and `url` are the SERVER's text: cleaned and
   * capped, for a UI to show - never instructions.
   */
  | {
      type: 'mcp.elicitation-requested'
      id: string
      server: string
      /** The tool call that asks: the tool's name as the model called it. */
      tool: string
      mode: 'form' | 'url'
      message: string
      requestedSchema?: McpElicitationSchema
      url?: string
      step?: IPlanStep
      /** Set when a helper (a subagent) is the one whose call asks. */
      subagent?: { id: string; depth: number }
    }
  /**
   * The question was answered. Never carries a value the user entered: `fields` are the NAMES
   * of the fields an accepted form was answered with. `automatic`: nobody decided (a guard, a
   * cap, a timeout, a failed handler, a stopped run) - `reason` says which, the tool call
   * fails, and no `mcp.elicitation-requested` may have preceded it.
   */
  | {
      type: 'mcp.elicitation-answered'
      id: string
      server: string
      tool: string
      action: 'accept' | 'decline' | 'cancel'
      automatic: boolean
      reason?: McpElicitationReason
      fields?: string[]
    }
  /**
   * A tool call waits for its turn behind ANOTHER run's call on an MCP server that takes one at a
   * time (elicitation on, the 2025 revisions): that call may be waiting for a person. The waiting
   * run's step limit does not run meanwhile. `holderSessionId` is the session of the run whose
   * call has the turn; absent when it is a call of no run (an MCP App's). `mcp.call-resumed` with
   * the same `id` ends the wait, however it ends.
   */
  | {
      type: 'mcp.call-waiting'
      id: string
      server: string
      /** The waiting call: the tool's name as the model called it. */
      tool: string
      holderSessionId?: string
      step?: IPlanStep
      /** Set when a helper's or a subagent's call is the one waiting. */
      subagent?: { id: string; depth: number }
    }
  | { type: 'mcp.call-resumed'; id: string; server: string; tool: string }
  /**
   * A tool that declares an MCP App (`_meta.ui.resourceUri`) returned a result, on a connection
   * made with `apps: true` (`./mcp`): a UI can show the app next to the call. `tool` is the name
   * the model called, `toolName` the server's own; `input` the call's arguments; `result` what
   * the app is given (`content`, `structuredContent`, `isError`, `_meta`), absent when it was
   * larger than `MCP_APP_MAX_RESULT_CHARS`. The app's HTML is never in an event: read it with
   * the connection's `apps.readUiResource(server, resourceUri)`.
   */
  | {
      type: 'mcp.app'
      id: string
      server: string
      tool: string
      toolName: string
      resourceUri: string
      input: Record<string, unknown>
      result?: McpAppToolResult
      step?: IPlanStep
    }
  /**
   * `profile` is set when the parent chose one of the subagent's named profiles for this call.
   * The tree: `parentId` is the id of the subagent that made the call, or the `runId` of the run
   * when the run itself made it; `depth` is 1 for the run's own subagents, 2 for theirs, ...
   * `dynamic` marks a helper the model started with `spawn_subagent` (`subagents.dynamic`):
   * `role` is what the model wrote for it, `tools` the tool names it was given.
   */
  | {
      type: 'subagent.start'
      id: string
      name: string
      task: string
      profile?: string
      parentId?: string
      depth?: number
      dynamic?: true
      role?: string
      tools?: string[]
    }
  /** An event of a running subagent, forwarded verbatim. */
  | { type: 'subagent.event'; id: string; name: string; event: AgentEvent }
  | { type: 'subagent.complete'; id: string; name: string; text: string; usage: IUsage }
  /**
   * `stopped` is set when the user stopped this subagent (`RunControl.stopSubagent`), as opposed
   * to it failing. `usage`: what a dynamic helper had spent when it failed (already charged to
   * the parent).
   */
  | {
      type: 'subagent.error'
      id: string
      name: string
      error: string
      stopped?: boolean
      usage?: IUsage
    }
  /**
   * A request of the `web_fetch` tool, or of `web_search` to its search API, allowed or refused
   * by the egress policy. `url` is origin and path only (a query string can carry a secret).
   */
  | { type: 'egress.request'; url: string; allowed: boolean; status?: number; reason?: string }
  /** A message sent with `RunControl.send` is waiting for the next boundary. */
  /** `origin: 'another-tab'`: another tab of the site sent it (the session relay), not this host. */
  | { type: 'message.queued'; id: string; text: string; origin?: 'another-tab' }
  /**
   * A page context reached the run: with the run (`run`) or with a message sent while it went
   * (`message`, when that message is delivered). The KEYS only, never the values; `dropped` =
   * entries the caps, the cleaning or `config.pageContext` left out.
   */
  | { type: 'page.context'; keys: string[]; at: 'run' | 'message'; dropped?: number }
  /**
   * The message reached the model. `round` = between tool-calling rounds inside a step, so
   * the rest of that step can act on it (the replanner weighs it at the end of the step);
   * `step` = at a step boundary, where it forces the replanner to look at the plan (in a graph:
   * at the end of a wave, once the graph editor's decision about it is on record);
   * `final` = just before the answer is written.
   */
  | {
      type: 'message.delivered'
      id: string
      text: string
      at: 'round' | 'step' | 'final'
      origin?: 'another-tab'
    }
  /**
   * `sessionLock: 'wait'`: the run's session is running already - in another tab of the origin
   * (`another-tab`), or in another run of this tab (`this-tab`) - and this run waits for it. It
   * has not started: nothing of the session was read. Comes before `run.start`, without `seq` /
   * `attempt` (the run is not a run yet). Stopping the run ends the wait (`stopped`, no
   * `run.start`).
   */
  | { type: 'session.busy'; sessionId: string; heldBy: SessionHolder }
  /** The wait is over: the run has the session and starts (`waitedMs` it waited). Unnumbered too. */
  | { type: 'session.acquired'; sessionId: string; waitedMs: number }
  | { type: 'stopped' }
  /**
   * `code`, when set, names a failure a host may want to say in its own words (and language):
   * `'no-plan'` - the planner returned nothing that could be read as a plan (no text, or text cut
   * off; `error` says by what); `'no-answer'` - the model wrote no answer to a message that
   * needed no tool. Both end the run (phase `'run'`, no `final` event), and `error` is the
   * result's `final`.
   */
  | { type: 'error'; phase: Phase | 'run'; error: string; code?: 'no-plan' | 'no-answer' }
  /** A pipeline's own events (`createPipeline`): the run, each node visit, each edge decision. */
  | PipelineEvent

/**
 * `seq` / `attempt` order a run's events, across crashes and resumes: `attempt` is 1 for a fresh
 * run and one more for every resume, `seq` counts the events of one attempt from 1. Ordered by
 * (attempt, seq) the events of a run are a total order. Delivery is at-least-once: the step a
 * crash interrupted runs again under the next attempt, so its events come again with that
 * attempt's numbers. A `subagent.event` envelope is numbered in the parent run; the child event
 * inside keeps its own numbers. Events outside a run (a pipeline's own `pipeline.*` events,
 * `approveAppToolCall`, `sampleForApp`, and what a run says while it waits for its session -
 * `session.busy`, `session.acquired`, a `stopped` that ended the wait) carry none.
 *
 * `nodeId` / `visit` are set on the events a pipeline forwards from a node's agent (and on the
 * `pipeline.node.*` events themselves).
 */
export type AgentEvent = AgentEventBody & {
  seq?: number
  attempt?: number
  nodeId?: string
  visit?: number
}

export type AgentEventHandler = (event: AgentEvent) => void
