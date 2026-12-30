import { cleanActionText } from './action-record.ts'
import { ASK_USER_TOOL } from './ask-user-shared.ts'
import { FORGET_SKILL_TOOL, SAVE_SKILL_TOOL } from './learning.ts'
import { GENERATE_IMAGE_TOOL, GENERATE_SPEECH_TOOL, TRANSCRIBE_AUDIO_TOOL } from './media-shared.ts'
import { RUN_JS_TOOL } from './sandbox-engine.ts'
import { LOAD_SKILL_TOOL, READ_SKILL_FILE_TOOL } from './skills.ts'
import { SPAWN_SUBAGENT_TOOL } from './subagent-dynamic-shared.ts'
import { FIND_TOOLS_TOOL } from './tool-search.ts'
import type { AgentEvent } from './types.ts'
import { WEB_FETCH_TOOL } from './web-fetch.ts'
import { WEB_SEARCH_TOOL } from './web-search-shared.ts'

/**
 * How a background task is going, read from its run's own events and from nothing else.
 *
 * A SECURITY BOUNDARY. What comes out of here is read by a model that talks to the person and can
 * start, steer and stop tasks, so nothing a third party wrote may be in it. It is built from
 * numbers counted here and from three kinds of names, each checked:
 *
 *  - the titles of the FIRST plan (or graph) of the run: written by the planner before any tool of
 *    the run was called. A plan or graph revised later was written by a model that had read tool
 *    results, so its steps are counted and never named; so is the one step of a run without a
 *    planner, whose text is the goal (a transcript of an attached recording may be in it);
 *  - the names of tools and of the host's subagents that are in the agent's own catalogue, and of
 *    this package's own tools (`BUILT_IN`). A tool of an MCP server (`server__tool`) shows as the
 *    server's label, which the host wrote; a tool whose name a third party wrote (`foreignName`),
 *    and a name the model made up, are not named;
 *  - never a tool's arguments or result, a subagent's task, role or answer, the text of a question
 *    or of a request, an error, a reason, a thought, a node's id. The id of a call or a request is
 *    kept only when it is a plain id: a remote subagent's events are whatever it sent.
 *
 * Every name is one short, cleaned line. `tests/tasks.test.ts` has a test per guard ("guard: ...").
 *
 * The browser sibling is `packages/agent-web/src/agent/task-progress.ts` (and the Dart port's): the
 * same names, rules and words - change them together.
 */
export interface TaskProgress {
  /** Steps of the plan (nodes of the graph) that are done: not the failed ones. */
  done: number
  /**
   * Failed steps that still stand: they ended blocked or in an error (nodes whose last visit
   * failed). One followed by a revised plan is taken out, here and in `planned`, once a step of the
   * new plan is done; a node only by a later visit of its own.
   */
  failed: number
  /**
   * Every step (node) that failed at any time, never taken back: the events do not say that a new
   * step did the work of a failed one, so nothing here may read as a repair.
   */
  failedEver: number
  /** Steps of the plan as it stands now. Absent before there is one. */
  planned?: number
  /** Steps running now: 0 or 1, or the nodes of the graph at work. */
  active: number
  /** The titles of the running steps, where they may be shown. */
  steps: string[]
  /** Subagents at work now, at any depth (a graph's nodes are steps, not subagents). */
  subagents: number
  /** The names of those the host defined. */
  subagentNames: string[]
  /** Tool calls that have answered, a subagent's included. */
  toolCalls: number
  /** The last tool called that may be named: its name, or its MCP server's label. */
  lastTool?: string
}

export type TaskState =
  | 'queued'
  | 'running'
  | 'waiting-for-approval'
  | 'waiting-for-answer'
  | 'done'
  | 'failed'
  | 'stopped'

/** What the task waits for a person with. The request itself is `TaskBoard.requests(id)`. */
export interface TaskPending {
  /** `'approval'`: a consent request; `'question'`: `ask_user`, or an MCP server's question. */
  kind: 'approval' | 'question'
  /**
   * The `id` of the request's event when it is a plain id, else a number of the board's
   * (`request-1`): the events of a remote subagent are untrusted. In the order of `requests(id)`.
   */
  id: string
  /** The tool the approval is for, where it may be named (the rules of `lastTool`). */
  tool?: string
}

/** One tool call of the task, a subagent's included: `TaskBoard.actions(id)`. */
export interface TaskAction {
  /** The tool, where it may be named (the rules of `lastTool`). */
  tool?: string
  /** The id the tool was called with (`callId` of the events), when it is a plain id. */
  callId?: string
  /** When it was called, and when it answered. */
  at: number
  finishedAt?: number
  /**
   * `false`: it failed or was refused. Absent: no answer came (yet) - after a stop, a call that may
   * have taken effect all the same.
   */
  ok?: boolean
}

/** Tool calls kept for one task, the newest; `progress.toolCalls` counts every answered one. */
export const TASK_MAX_ACTIONS = 200
/** The shape of a call's or a request's id that is passed on: one word, no spaces. */
const PLAIN_ID = /^[A-Za-z0-9_.:-]{1,128}$/
const isPlainId = (id: unknown): id is string => typeof id === 'string' && PLAIN_ID.test(id)

/** The longest title of a step, and name of a tool. */
export const TASK_STEP_TITLE_CHARS = 80
const NAME_CHARS = 64
/** Running steps and subagents the summary names; the others are counted. */
const NAMED = 3

const NAME = /^[A-Za-z0-9_.-]+$/

/** One entry of the agent's catalogue, as `IAgent.listTools()` gives it. */
export interface TaskToolName {
  name: string
  /** The name is a third party's: the tool is counted, never named. */
  foreignName?: true
}

/** This package's own tools, which `listTools()` leaves out: their names are written here. */
const BUILT_IN: readonly string[] = [
  ASK_USER_TOOL,
  FIND_TOOLS_TOOL,
  FORGET_SKILL_TOOL,
  GENERATE_IMAGE_TOOL,
  GENERATE_SPEECH_TOOL,
  LOAD_SKILL_TOOL,
  READ_SKILL_FILE_TOOL,
  RUN_JS_TOOL,
  SAVE_SKILL_TOOL,
  SPAWN_SUBAGENT_TOOL,
  TRANSCRIBE_AUDIO_TOOL,
  WEB_FETCH_TOOL,
  WEB_SEARCH_TOOL,
]

export const isBuiltInTool = (name: string): boolean => BUILT_IN.includes(name)

/** What each tool of the catalogue may be called in a summary. */
export const taskToolLabels = (catalog: readonly TaskToolName[]): Map<string, string> => {
  const labels = new Map<string, string>(BUILT_IN.map((name) => [name, name]))
  for (const { name, foreignName } of catalog) {
    if (foreignName) {
      labels.delete(name)
      continue
    }
    const sep = name.indexOf('__')
    const label = sep < 0 ? name : name.slice(0, sep)
    if (label && label.length <= NAME_CHARS && NAME.test(label)) labels.set(name, label)
  }
  return labels
}

const titleOf = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const text = cleanActionText(value.replace(/"/g, "'"), TASK_STEP_TITLE_CHARS)
  return text === '?' ? undefined : text
}

interface Pending extends TaskPending {
  request: AgentEvent
}

export interface TaskTracker {
  /** Take one event of the run; true when something of the task changed. */
  observe(event: AgentEvent): boolean
  progress(): TaskProgress
  pending(): TaskPending[]
  requests(): AgentEvent[]
  actions(): TaskAction[]
  /** The replanner (the graph editor) ended the run: it found the goal met. */
  readonly choseToFinish: boolean
  /** The run is over: nothing is running and nobody is asked any more. */
  end(): void
}

export const createTaskTracker = (labels: ReadonlyMap<string, string>): TaskTracker => {
  let done = 0
  let failed = 0
  let failedEver = 0
  let planned: number | undefined
  // The first plan's titles, by step (or node) id.
  let titles: Map<string, string> | undefined
  let running: string | undefined
  let graph = false
  const nodes = new Set<string>()
  const nodesDone = new Set<string>()
  const nodesFailed = new Set<string>()
  const nodesFailedEver = new Set<string>()
  // Failed steps a revised plan followed: `replacing` until its first step is done, then `replaced`.
  let lastFailed = false
  let replacing = 0
  let replaced = 0
  let choseToFinish = false
  // By the path of envelopes: `<id>`, `<id>/<id of its own subagent>`.
  const subagents = new Map<string, string | undefined>()
  const asked = new Map<string, Pending>()
  let oddIds = 0
  const actions: { key: string; action: TaskAction }[] = []
  let toolCalls = 0
  let lastTool: string | undefined

  const labelOf = (name: unknown): string | undefined =>
    typeof name === 'string' ? labels.get(name) : undefined

  const forget = (path: string): void => {
    for (const map of [subagents, asked]) {
      for (const key of [...map.keys()])
        if (key === path || key.startsWith(`${path}/`)) map.delete(key)
    }
  }

  const ask = (path: string, kind: TaskPending['kind'], id: string, request: AgentEvent): true => {
    const tool = request.type === 'tool.approval-requested' ? labelOf(request.name) : undefined
    asked.set(`${path}/${kind}:${id}`, {
      kind,
      id: isPlainId(id) ? id : `request-${(oddIds += 1)}`,
      ...(tool ? { tool } : {}),
      request,
    })
    return true
  }

  // A call and its result share the id; without one (the prompted mode: a call at a time) the name.
  const keyOf = (path: string, name: string, callId?: string): string =>
    callId ? `${path}/#${callId}` : `${path}/${name}`
  const called = (path: string, name: string, callId?: string): void => {
    const tool = labelOf(name)
    actions.push({
      key: keyOf(path, name, callId),
      action: {
        ...(tool ? { tool } : {}),
        ...(isPlainId(callId) ? { callId } : {}),
        at: Date.now(),
      },
    })
    if (actions.length > TASK_MAX_ACTIONS) actions.shift()
  }
  const answered = (path: string, name: string, ok: boolean, callId?: string): void => {
    const key = keyOf(path, name, callId)
    const open = actions.find((a) => a.key === key && a.action.ok === undefined)
    if (open) open.action = { ...open.action, finishedAt: Date.now(), ok }
  }

  const observe = (event: AgentEvent, path: string): boolean => {
    switch (event.type) {
      case 'subagent.event':
        return observe(event.event, `${path}/${event.id}`)
      case 'subagent.start':
        // A node of the graph is a step of the task, not a subagent of it. A graph's run starts
        // nothing else itself: a node's helpers come inside the node's own envelope.
        if (graph && path === '') return false
        // A helper the model started has a name and a role of the model's: counted, not named.
        subagents.set(`${path}/${event.id}`, event.dynamic ? undefined : labelOf(event.name))
        return true
      case 'subagent.complete':
      case 'subagent.error':
        forget(`${path}/${event.id}`)
        return true
      case 'step.tool-call':
        lastTool = labelOf(event.name) ?? lastTool
        called(path, event.name, event.callId)
        return true
      case 'step.tool-result':
        toolCalls += 1
        answered(path, event.name, event.ok === true, event.callId)
        return true
      case 'tool.approval-requested':
        return ask(path, 'approval', event.id, event)
      case 'user.question-asked':
      case 'mcp.elicitation-requested':
        return ask(path, 'question', event.id, event)
      case 'tool.approval-resolved':
        return asked.delete(`${path}/approval:${event.id}`)
      case 'user.question-answered':
      case 'mcp.elicitation-answered':
        return asked.delete(`${path}/question:${event.id}`)
    }
    // The plan and its steps are the run's own; a subagent's are not the task's.
    if (path !== '') return false
    switch (event.type) {
      case 'orchestrator.graph':
        graph = true
        return false
      case 'plan.created':
        planned = event.plan.steps.length
        titles ??= new Map(
          event.plan.steps.flatMap((s) => {
            const title = s.direct ? undefined : titleOf(s.description)
            return title ? [[s.id, title] as const] : []
          }),
        )
        return true
      case 'plan.revised':
        if (lastFailed) replacing += 1
        lastFailed = false
        planned = done + failed + event.plan.steps.length
        titles = new Map()
        return true
      case 'replan.decision':
        if (event.mode === 'finish' && !event.failed) choseToFinish = true
        return false
      case 'orchestrator.edit':
        if (event.status !== 'applied') return false
        if (event.mode === 'finish') choseToFinish = true
        if (!event.graph) return false
        planned = event.graph.nodes.length
        return true
      case 'step.start':
        running = event.step.id
        planned = Math.max(event.total, event.index) - replaced
        return true
      case 'step.complete':
        running = undefined
        // Blocked: the step ended in an error, or its model could not do it.
        lastFailed = event.result.blocked === true
        if (lastFailed) {
          failed += 1
          failedEver += 1
          return true
        }
        done += 1
        failed -= replacing
        replaced += replacing
        if (planned !== undefined) planned -= replacing
        replacing = 0
        return true
      case 'pipeline.node.started':
        nodes.add(event.nodeId)
        // Another visit: its work is not done after all.
        nodesDone.delete(event.nodeId)
        nodesFailed.delete(event.nodeId)
        return true
      case 'pipeline.node.finished':
        nodes.delete(event.nodeId)
        ;(event.failed === undefined ? nodesDone : nodesFailed).add(event.nodeId)
        if (event.failed !== undefined) nodesFailedEver.add(event.nodeId)
        return true
      case 'pipeline.node.failed':
        nodes.delete(event.nodeId)
        nodesFailed.add(event.nodeId)
        nodesFailedEver.add(event.nodeId)
        return true
      default:
        return false
    }
  }

  return {
    observe: (event) => observe(event, ''),
    progress: () => {
      const at = graph ? [...nodes] : running !== undefined ? [running] : []
      return {
        done: graph ? nodesDone.size : done,
        failed: graph ? nodesFailed.size : failed,
        failedEver: graph ? nodesFailedEver.size : failedEver,
        // An empty plan is an answer without steps: nothing to count.
        ...(planned ? { planned } : {}),
        active: at.length,
        steps: at.flatMap((id) => titles?.get(id) ?? []),
        subagents: subagents.size,
        subagentNames: [...new Set([...subagents.values()].filter((n) => n !== undefined))],
        toolCalls,
        ...(lastTool ? { lastTool } : {}),
      }
    },
    pending: () =>
      [...asked.values()].map(({ kind, id, tool }) => ({ kind, id, ...(tool ? { tool } : {}) })),
    requests: () => [...asked.values()].map((a) => a.request),
    actions: () => actions.map((a) => ({ ...a.action })),
    get choseToFinish() {
      return choseToFinish
    },
    end: () => {
      running = undefined
      nodes.clear()
      subagents.clear()
      asked.clear()
    },
  }
}

/** The first few names, and how many more there are ("" when none may be shown). */
const listed = (names: readonly string[], all: number): string => {
  const shown = names.slice(0, NAMED)
  if (!shown.length) return ''
  const more = all - shown.length
  return `${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

/**
 * The task's state in one or two short English sentences, from a template: the same state and
 * progress always give the same words. A host that speaks another language builds its own from
 * `state`, `progress` and `pending`, which carry nothing else.
 */
export const renderTaskSummary = (task: {
  state: TaskState
  progress: TaskProgress
  pending: readonly TaskPending[]
  budgetExceeded?: unknown
  undelivered?: number
}): string => {
  const { state, progress: p } = task
  const earlier = p.failedEver - p.failed
  const steps = [
    p.planned !== undefined
      ? `${Math.min(p.done, p.planned)} of ${p.planned} steps done${p.failed ? `, ${p.failed} failed` : ''}`
      : '',
    // Never dropped: whether later work made up for it, nobody here knows.
    earlier > 0 ? `${earlier} step${earlier === 1 ? '' : 's'} failed earlier` : '',
  ]
    .filter(Boolean)
    .join('; ')
  if (state === 'queued') return 'Waiting to start.'
  if (state === 'done' || state === 'failed' || state === 'stopped') {
    const head = {
      done: p.failed ? 'Finished with failures' : 'Finished',
      failed: 'Failed',
      stopped: 'Stopped',
    }[state]
    const lost = task.undelivered ?? 0
    return [
      `${head}${steps ? `: ${steps}` : ''}.`,
      ...(task.budgetExceeded ? ['It ended early: the budget was used up.'] : []),
      ...(lost
        ? [
            `${lost} message${lost === 1 ? '' : 's'} sent to it came too late and ${lost === 1 ? 'was' : 'were'} not delivered.`,
          ]
        : []),
    ].join(' ')
  }
  const waits = task.pending.find(
    (w) => w.kind === (state === 'waiting-for-approval' ? 'approval' : 'question'),
  )
  const head =
    state === 'waiting-for-approval'
      ? `Waiting for approval${waits?.tool ? ` to use ${waits.tool}` : ''}`
      : state === 'waiting-for-answer'
        ? 'Waiting for an answer to a question'
        : 'Working'
  const parts = [
    steps,
    p.steps.length
      ? `now: ${listed(
          p.steps.map((s) => `"${s}"`),
          p.active,
        )}`
      : '',
    p.subagents
      ? `${p.subagents} subagent${p.subagents === 1 ? '' : 's'} at work${
          p.subagentNames.length ? ` (${listed(p.subagentNames, p.subagentNames.length)})` : ''
        }`
      : '',
    p.lastTool ? `last tool: ${p.lastTool}` : '',
  ].filter(Boolean)
  return `${head}${parts.length ? `: ${parts.join('; ')}` : ''}.`
}
