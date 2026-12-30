/**
 * The element's events: names and `detail` shapes, built by pure functions (`tests/events.test.ts`
 * holds them). Every event bubbles and is `composed`, so a framework's listener on the element or
 * on any ancestor (inside a shadow root of the page's own too) hears it.
 */
import type { AgentEvent, RunResult } from '@dudko.dev/agent-web'
import type { ThinkingChoice } from '@dudko.dev/agent-web-ui'

/** The event names, as constants (`el.addEventListener(AGENT_EVENTS.runEnd, …)`). */
export const AGENT_EVENTS = {
  /** The agent was built and can run. Again after `config` changed (a new agent). */
  ready: 'dd-agent-ready',
  /** The person sent a message: from the message box, or to a running agent (`steering`). */
  message: 'dd-agent-message',
  /** A run started (the core's `run.start`). */
  runStart: 'dd-agent-run-start',
  /** A run ended: with its result, stopped, or failed. */
  runEnd: 'dd-agent-run-end',
  /** Something failed: building the agent, or a run (the core's `error`). */
  error: 'dd-agent-error',
  /** A tool call (or an MCP server's skill, or an app's call) waits for the person's consent. */
  approvalRequested: 'dd-agent-approval-requested',
  /** Every event of the core, as it comes (`detail.event`): for a host that wants all of them. */
  event: 'dd-agent-event',
  /**
   * An agent on a server (`backend`): the gateway's session changed - started by the first
   * message, forgotten (`sessionId` undefined: the gateway no longer knew it, or a new chat).
   */
  session: 'dd-agent-session',
  /**
   * Saved chats (in this browser): the saved chat shown changed - a chat picked, a new chat
   * (`chatId` undefined: not saved yet), the open chat deleted, a new chat's first save, the latest
   * opened at the start, the chat shown instead of one `chat` named that is not here. `cause` says
   * which. Not told for what `chat` itself asked.
   */
  chatChange: 'dd-agent-chat-change',
  /**
   * A tool call of the agent ended: its name, output and whether it is LIVE - a call of a run this
   * element started, as it happens (not one replayed from a gateway's session after a reload, nor
   * one another tab started on it). For a host that acts on what a tool returned.
   */
  toolResult: 'dd-agent-tool-result',
  /**
   * The PERSON changed the thinking level for the next run (the chat's thinking chip, or
   * `/think`). Not told for what the page set (`thinking`).
   */
  thinkingChange: 'dd-agent-thinking-change',
} as const

export type AgentEventName = (typeof AGENT_EVENTS)[keyof typeof AGENT_EVENTS]

export interface ReadyDetail {
  /** The core's `Agent` that was built (`detail.agent.run(...)`, `agent.usage`, …). */
  agent: unknown
}

export interface ChatChangeDetail {
  /** The saved chat shown, or `undefined` for a new chat not saved yet. */
  chatId: string | undefined
  /**
   * Why: `pick`, `new`, `delete` (the person's own moves - push a history entry for the first two),
   * `saved`, `latest`, `not-here`, `other` (replace the current entry).
   */
  cause: 'pick' | 'new' | 'delete' | 'saved' | 'latest' | 'not-here' | 'other'
}

export interface ThinkingChangeDetail {
  /** The level picked: `'auto'` (the agent's config), `'off'`, `'low'`, `'medium'` or `'high'`. */
  thinking: ThinkingChoice
}

export interface SessionDetail {
  /** The gateway's session id, or `undefined` when there is none any more. */
  sessionId: string | undefined
}

export interface MessageDetail {
  /** What the person wrote (empty for a message of attachments only). */
  text: string
  /** The names of the files sent with it (never their contents). */
  attachments: string[]
  /** True when it was said to a run under way (the core's `send`), not as a new turn. */
  steering: boolean
}

export interface RunStartDetail {
  goal: string
  runId?: string
}

export interface RunEndDetail {
  /** The run's result (`final` is the answer). `undefined` when the run failed. */
  result?: RunResult
  /** The run was stopped (the Stop button, `el.stop()`, the element removed). */
  stopped: boolean
  /** Why it failed, when it did. */
  error?: string
}

export interface ErrorDetail {
  /** The message, as the chat shows it. */
  error: string
  /** `'build'`: the agent could not be built from `config`; else the core's phase. */
  phase: string
  /** The core's code for an error a host may say in its own words (`'no-plan'`, `'no-answer'`). */
  code?: string
}

export interface ApprovalRequestedDetail {
  id: string
  /** The tool's name. */
  name: string
  input: unknown
  readOnly: boolean
  /** Set when an MCP App asked, not the model. */
  app?: unknown
  /** Set when an MCP server's skill waits to enter the model's context. */
  skill?: unknown
  /** Set when a helper the model started asks. */
  subagent?: unknown
  /**
   * Set when the assistant asks to read a site that is not on the allow list (`egress.ask`): the
   * host and the address from the validated URL. Name these, not `input`, which is the model's.
   */
  site?: { host: string; url: string }
  /**
   * Set when the assistant asks to change something on a site the page set up access for
   * (`egress.siteHeaders`): the method, the full address, the host, the body and the NAMES of the
   * headers added. Name these, not `input`, which is the model's.
   */
  siteWrite?: {
    method: string
    url: string
    host: string
    body?: string
    contentType?: string
    headers: string[]
  }
}

export interface EventDetail {
  event: AgentEvent
}

export interface ToolResultDetail {
  /** The tool's name. */
  tool: string
  /**
   * The result's id: with `backend`, its event's cursor on the gateway's stream (unique in the
   * session); else a number the element counts. Act on one id once.
   */
  callId: string
  /** The call succeeded (`output` is its result) or failed (`output` is the error). */
  ok: boolean
  output: unknown
  /**
   * A call of a run started from THIS element, as it happens. With `backend`, false for every call
   * of the session's replay (a reload, a `session` set) and of a turn another tab or client started.
   */
  live: boolean
}

/** Where an event came from, as the element tells it (see {@link ToolResultDetail}). */
export interface EventSource {
  live: boolean
  id: string
}

/** The `detail` of each event, by name. */
export interface AgentElementEventMap {
  'dd-agent-ready': CustomEvent<ReadyDetail>
  'dd-agent-message': CustomEvent<MessageDetail>
  'dd-agent-run-start': CustomEvent<RunStartDetail>
  'dd-agent-run-end': CustomEvent<RunEndDetail>
  'dd-agent-error': CustomEvent<ErrorDetail>
  'dd-agent-approval-requested': CustomEvent<ApprovalRequestedDetail>
  'dd-agent-event': CustomEvent<EventDetail>
  'dd-agent-tool-result': CustomEvent<ToolResultDetail>
  'dd-agent-session': CustomEvent<SessionDetail>
  'dd-agent-chat-change': CustomEvent<ChatChangeDetail>
  'dd-agent-thinking-change': CustomEvent<ThinkingChangeDetail>
}

/** Options every event is made with: it bubbles, crosses shadow roots, and cannot be cancelled. */
export const EVENT_INIT = { bubbles: true, composed: true, cancelable: false } as const

/** A name for each file of a message (`File`, the composer's attachment, a string). */
export const attachmentNames = (attachments: unknown): string[] => {
  if (!Array.isArray(attachments)) return []
  return attachments.flatMap((a): string[] => {
    if (typeof a === 'string') return [a]
    if (a && typeof a === 'object') {
      const name = (a as { name?: unknown }).name ?? (a as { path?: unknown }).path
      if (typeof name === 'string') return [name]
    }
    return []
  })
}

/**
 * What the core's event says to the element's own events: `run.start` → run-start, `error` →
 * error, `tool.approval-requested` → approval-requested, `step.tool-result` → tool-result (with
 * `source`: live or not, and its id). Every event also goes out as
 * `dd-agent-event`. A helper's events come wrapped (`subagent.event`): a consent request inside one
 * is lifted, as the chat lifts it, so the host hears the prompt the person sees.
 */
export const elementEventsOf = (
  event: AgentEvent,
  source: EventSource = { live: true, id: '' },
): { name: AgentEventName; detail: unknown }[] => {
  const out: { name: AgentEventName; detail: unknown }[] = [
    { name: AGENT_EVENTS.event, detail: { event } satisfies EventDetail },
  ]
  const approval = approvalOf(event)
  if (approval) out.push({ name: AGENT_EVENTS.approvalRequested, detail: approval })
  if (event.type === 'run.start') {
    const detail: RunStartDetail = { goal: event.goal }
    if (event.runId) detail.runId = event.runId
    out.push({ name: AGENT_EVENTS.runStart, detail })
  } else if (event.type === 'error') {
    const detail: ErrorDetail = { error: event.error, phase: event.phase }
    if (event.code) detail.code = event.code
    out.push({ name: AGENT_EVENTS.error, detail })
  } else if (event.type === 'step.tool-result') {
    // The run's own calls only (a helper's come wrapped in `subagent.event`).
    const detail: ToolResultDetail = {
      tool: event.name,
      callId: source.id,
      ok: event.ok,
      output: event.output,
      live: source.live,
    }
    out.push({ name: AGENT_EVENTS.toolResult, detail })
  }
  return out
}

const approvalOf = (event: AgentEvent): ApprovalRequestedDetail | undefined => {
  if (event.type === 'subagent.event') {
    const inner = approvalOf(event.event)
    return inner && { ...inner, subagent: inner.subagent ?? { id: event.id, name: event.name } }
  }
  if (event.type !== 'tool.approval-requested') return undefined
  const detail: ApprovalRequestedDetail = {
    id: event.id,
    name: event.name,
    input: event.input,
    readOnly: event.readOnly,
  }
  if (event.app) detail.app = event.app
  if (event.skill) detail.skill = event.skill
  if (event.subagent) detail.subagent = event.subagent
  if (event.site) detail.site = event.site
  if (event.siteWrite) detail.siteWrite = event.siteWrite
  return detail
}

/** The run-end detail of a run that resolved. */
export const runEndOf = (result: RunResult | undefined): RunEndDetail => ({
  ...(result ? { result } : {}),
  stopped: Boolean(result?.stopped),
})

/** The run-end detail of a run that threw. */
export const runFailedOf = (error: unknown): RunEndDetail => ({
  stopped: false,
  error: error instanceof Error ? error.message : String(error),
})
