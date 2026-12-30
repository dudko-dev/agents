import { cleanActionText } from './action-record.ts'
import { ASK_USER_TOOL } from './ask-user-shared.ts'
import { FORGET_SKILL_TOOL, SAVE_SKILL_TOOL } from './learning.ts'
import { GENERATE_IMAGE_TOOL, GENERATE_SPEECH_TOOL, TRANSCRIBE_AUDIO_TOOL } from './media-shared.ts'
import { RUN_JS_TOOL } from './sandbox-engine.ts'
import { LOAD_SKILL_TOOL, READ_SKILL_FILE_TOOL } from './skills.ts'
import { SPAWN_SUBAGENT_TOOL } from './subagent-dynamic-shared.ts'
import { FIND_TOOLS_TOOL } from './tool-search.ts'
import { isDeniedOutput } from './tiers.ts'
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
  /** Questions to the person that ran out of time without an answer. Absent when there are none. */
  timedOutQuestions?: number
  /**
   * Calls `TaskBoard.actions` no longer lists (more than `TASK_MAX_ACTIONS`), by how they ended.
   * `failed` holds every one that did not succeed. Absent when all are listed.
   */
  dropped?: { succeeded: number; failed: number; unanswered: number }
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
  /**
   * With `ok: false`, when it is not simply a failure that stands:
   *
   *  - `'refused'`: the person said no (a rule, a mode or a time limit that refused is a failure);
   *  - `'not-run'`: the tool was never called - the arguments were wrong, or there is no such tool;
   *  - `'recovered'`: a later call of the same tool succeeded, or the failed step (node) it was made
   *    in was planned (visited) again and that went well. It does not say that the later work was
   *    the same: a mail to Ann after a failed one to Bob looks no different.
   */
  failure?: 'refused' | 'not-run' | 'recovered'
}

/**
 * Tool calls kept for one task. Beyond it the oldest that succeeded go first, then the oldest that
 * answered, and only then those without an answer; `progress.dropped` counts what is gone.
 */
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

/**
 * The tool was never executed: the words the tool loop itself answers with, for this very name (the
 * AI SDK's, or the prompted mode's). An error a tool THREW is not read: it may quote a server.
 */
const neverRan = (name: string, output: unknown): boolean =>
  typeof output === 'string' &&
  [
    `Invalid input for tool ${name}: `,
    `Model tried to call unavailable tool '${name}'`,
    `invalid args for "${name}": `,
    `unknown tool "${name}"`,
  ].some((words) => output.replace(/^AI_\w+: /, '').startsWith(words))

interface Call {
  key: string
  /** The tool's own name: never shown, only compared. */
  name: string
  path: string
  /** The plan's step it was made in. */
  step: number
  /** Its place among all calls and answers of the task, when it was called and when it answered. */
  began: number
  ended?: number
  action: TaskAction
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
  const calls: Call[] = []
  let clock = 0
  let step = 0
  // The failed steps a revised plan followed (`replacing` counts them).
  let failedSteps: number[] = []
  // The subagents a node's visits ran in: the earlier visits', and the one of now.
  const visits = new Map<string, { before: string[]; now: string[] }>()
  // Consent requests refused, by tool: whether a person did it, oldest first.
  const refusals = new Map<string, boolean[]>()
  const dropped = { succeeded: 0, failed: 0, unanswered: 0 }
  const droppedOpen: string[] = []
  let timedOutQuestions = 0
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
    calls.push({
      key: keyOf(path, name, callId),
      name,
      path,
      step,
      began: (clock += 1),
      action: {
        ...(tool ? { tool } : {}),
        ...(isPlainId(callId) ? { callId } : {}),
        at: Date.now(),
      },
    })
    if (calls.length <= TASK_MAX_ACTIONS) return
    const oldest = (which: (a: TaskAction) => boolean): number =>
      calls.findIndex((c) => which(c.action))
    const at = [oldest((a) => a.ok === true), oldest((a) => a.ok !== undefined), 0].find(
      (i) => i >= 0,
    ) as number
    const [gone] = calls.splice(at, 1)
    if (gone.action.ok === undefined) {
      dropped.unanswered += 1
      droppedOpen.push(gone.key)
    } else dropped[gone.action.ok ? 'succeeded' : 'failed'] += 1
  }
  const recover = (which: (call: Call) => boolean): void => {
    for (const c of calls) {
      if (c.action.ok === false && !c.action.failure && which(c))
        c.action = { ...c.action, failure: 'recovered' }
    }
  }
  const answered = (
    path: string,
    { name, ok: succeeded, output, callId }: Extract<AgentEvent, { type: 'step.tool-result' }>,
  ): void => {
    const waiting = refusals.get(name)
    // The gate's own event says who refused; the result, that it was this call. A tool that asks
    // every time (`host-settings`) answers a refusal with a result.
    const refused =
      waiting?.length &&
      (succeeded
        ? (output as { changed?: unknown } | null | undefined)?.changed === false
        : isDeniedOutput(output))
    const byPerson = refused ? waiting?.shift() : false
    const ok = succeeded === true && !refused
    const key = keyOf(path, name, callId)
    const call = calls.find((c) => c.key === key && c.action.ok === undefined)
    if (!call) {
      const at = droppedOpen.indexOf(key)
      if (at < 0) return
      droppedOpen.splice(at, 1)
      dropped.unanswered -= 1
      dropped[ok ? 'succeeded' : 'failed'] += 1
      return
    }
    const failure = ok ? undefined : byPerson ? 'refused' : neverRan(name, output) ? 'not-run' : ''
    call.ended = clock += 1
    call.action = {
      ...call.action,
      finishedAt: Date.now(),
      ok,
      ...(failure ? { failure } : {}),
    }
    // Only a call made after the failure was known can be another try.
    if (ok) recover((c) => c.name === name && (c.ended ?? 0) < call.began)
  }

  const observe = (event: AgentEvent, path: string): boolean => {
    switch (event.type) {
      case 'subagent.event':
        return observe(event.event, `${path}/${event.id}`)
      case 'subagent.start':
        // A node of the graph is a step of the task, not a subagent of it. A graph's run starts
        // nothing else itself: a node's helpers come inside the node's own envelope.
        if (graph && path === '') {
          // This core's node has its id as the name. One done by a static subagent is not told apart:
          // what failed there keeps standing.
          const node = event.nodeId ?? (event.dynamic ? event.name : undefined)
          if (node !== undefined) visits.get(node)?.now.push(`/${event.id}`)
          return false
        }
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
        answered(path, event)
        return true
      case 'tool.approval-requested':
        return ask(path, 'approval', event.id, event)
      case 'user.question-asked':
      case 'mcp.elicitation-requested':
        return ask(path, 'question', event.id, event)
      case 'tool.approval-resolved':
        if (!event.approved)
          refusals.set(event.name, [...(refusals.get(event.name) ?? []), !event.automatic])
        return asked.delete(`${path}/approval:${event.id}`)
      case 'user.question-answered':
      case 'mcp.elicitation-answered':
        if (event.action === 'timeout' || event.reason === 'timeout') timedOutQuestions += 1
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
        if (lastFailed) {
          replacing += 1
          failedSteps.push(step)
        }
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
        step += 1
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
        recover((c) => failedSteps.includes(c.step))
        failedSteps = []
        return true
      case 'pipeline.node.started':
        nodes.add(event.nodeId)
        // Another visit: its work is not done after all.
        nodesDone.delete(event.nodeId)
        nodesFailed.delete(event.nodeId)
        {
          const { before, now } = visits.get(event.nodeId) ?? { before: [], now: [] }
          visits.set(event.nodeId, { before: [...before, ...now], now: [] })
        }
        return true
      case 'pipeline.node.finished':
        nodes.delete(event.nodeId)
        ;(event.failed === undefined ? nodesDone : nodesFailed).add(event.nodeId)
        if (event.failed !== undefined) nodesFailedEver.add(event.nodeId)
        else {
          const before = visits.get(event.nodeId)?.before ?? []
          recover((c) => before.some((p) => c.path === p || c.path.startsWith(`${p}/`)))
        }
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
        ...(timedOutQuestions ? { timedOutQuestions } : {}),
        ...(Object.values(dropped).some(Boolean) ? { dropped: { ...dropped } } : {}),
      }
    },
    pending: () =>
      [...asked.values()].map(({ kind, id, tool }) => ({ kind, id, ...(tool ? { tool } : {}) })),
    requests: () => [...asked.values()].map((a) => a.request),
    actions: () => calls.map((c) => ({ ...c.action })),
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
    const late = p.timedOutQuestions ?? 0
    return [
      `${head}${steps ? `: ${steps}` : ''}.`,
      ...(task.budgetExceeded ? ['It ended early: the budget was used up.'] : []),
      ...(late
        ? [
            `${late} question${late === 1 ? '' : 's'} to the person ran out of time without an answer.`,
          ]
        : []),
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
