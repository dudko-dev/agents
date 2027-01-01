import { cleanActionText } from './action-record.ts'
import { ASK_USER_TOOL } from './ask-user-shared.ts'
import { FORGET_SKILL_TOOL, SAVE_SKILL_TOOL } from './learning.ts'
import { GENERATE_IMAGE_TOOL, GENERATE_SPEECH_TOOL, TRANSCRIBE_AUDIO_TOOL } from './media-shared.ts'
import { isDeclinedSite } from './safe-fetch.ts'
import { RUN_JS_TOOL } from './sandbox-engine.ts'
import { SCHEDULE_TOOLS } from './schedules-shared.ts'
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
  /**
   * Questions to the person that got no answer: `ask_user` when nobody decided (a time limit, a
   * failed handler), an MCP server's when its time ran out. Absent when there are none.
   */
  unansweredQuestions?: number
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
   *  - `'no-answer'`: a question to the person (`ask_user`) that got no answer;
   *  - `'recovered'`: the same call - the tool and its arguments - succeeded on a later try;
   *  - `'retried'`: a later call of the tool succeeded, with other arguments (or arguments that are
   *    not known). Whether that made this one good nobody here knows: a corrected address, or a mail
   *    to somebody else. For a tool that only reads it hardly matters; for another the failure stands.
   *
   * A step planned again, or a node visited again, changes none of it: that later work went well
   * does not say that the call was made up for.
   */
  failure?: 'refused' | 'not-run' | 'no-answer' | 'recovered' | 'retried'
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

/** This package's own tools: `listTools()` leaves some of them out, so their names are written here. */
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
  ...SCHEDULE_TOOLS,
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

/** An object of keys and values, from any realm: what JSON shows whole. */
const isPlain = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === null || Object.getPrototypeOf(proto) === null
}

/**
 * The value as JSON with the keys in order; undefined when it has none. So it is for what JSON would
 * show as something else - a `Set` as `{}`, NaN as `null`, a function as nothing -: two of those
 * would look the same. A `Date` or a `URL` says what it is.
 */
const canonical = (value: unknown): string | undefined => {
  try {
    return JSON.stringify(value, (_key, v: unknown) => {
      if (
        typeof v === 'function' ||
        typeof v === 'symbol' ||
        (typeof v === 'number' && !Number.isFinite(v))
      )
        throw new TypeError('not JSON')
      if (!v || typeof v !== 'object' || Array.isArray(v)) return v
      if (!isPlain(v)) throw new TypeError('not JSON')
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
    })
  } catch {
    return undefined
  }
}

/** A fingerprint (64 bits and the length) of a call's arguments: they are compared, never kept. */
const printOf = (input: unknown): string | undefined => {
  const text = input === null ? undefined : canonical(input)
  if (text === undefined) return undefined
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 0x9e3779b1)
    b = Math.imul(b ^ code, 0x5f356495)
    a ^= b >>> 15
    b ^= a >>> 13
  }
  return `${text.length}:${a >>> 0}:${b >>> 0}`
}

interface Refusal {
  path: string
  name: string
  print?: string
  byPerson: boolean
}

interface Call {
  key: string
  /** The tool's own name: never shown, only compared. */
  name: string
  path: string
  /** Of its arguments; absent when they are not known. */
  print?: string
  /** They are not what the tool was called with: another call may look the same. */
  changed?: true
  /** The consent gate refused it. */
  refusal?: Refusal
  /** A question the person answered. */
  replied?: boolean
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
  // Refusals told of before their call was.
  let early: Refusal[] = []
  const dropped = { succeeded: 0, failed: 0, unanswered: 0 }
  const droppedOpen: { key: string; name: string }[] = []
  let unansweredQuestions = 0
  // The person kept `web_fetch` from a site (`egress.ask`).
  let siteRefused = false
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
  const called = (
    path: string,
    { name, input, callId, inputChanged }: Extract<AgentEvent, { type: 'step.tool-call' }>,
  ): void => {
    const tool = labelOf(name)
    const print = printOf(input)
    const refusal = early.find(
      (r) =>
        r.path === path &&
        r.name === name &&
        (r.print === undefined || !callId || r.print === print),
    )
    early = early.filter((r) => r !== refusal)
    calls.push({
      key: keyOf(path, name, callId),
      name,
      path,
      ...(print === undefined ? {} : { print }),
      ...(inputChanged ? { changed: true } : {}),
      ...(refusal ? { refusal } : {}),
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
      droppedOpen.push({ key: gone.key, name: gone.name })
    } else dropped[gone.action.ok ? 'succeeded' : 'failed'] += 1
  }
  const openCall = (path: string, name: string): Call[] =>
    calls.filter((c) => c.action.ok === undefined && c.path === path && c.name === name)
  // The gate says which tool it refused, and asked with the arguments: that is the call. In the
  // prompted mode (no ids, one call at a time) it asks with the checked arguments, which may differ.
  // Only a rule or a mode refuses before the call is told of. A person's refusal of no open call was
  // of something else (a tool called by the model's code, a skill nobody loads now): it waits for none.
  // (Or an `inputSanitizer` slower than the answer held the call's event back: a plain failure then.)
  const refuse = (refusal: Refusal): void => {
    const { path, name, print } = refusal
    const could = openCall(path, name).filter(
      (c) => print === undefined || c.print === print || c.key === keyOf(path, name),
    )
    const call = could.find((c) => !c.refusal) ?? could[0]
    if (call) call.refusal = refusal
    else if (!refusal.byPerson) early.push(refusal)
  }
  const replied = (path: string, id: string, automatic: boolean): void => {
    const could = openCall(path, ASK_USER_TOOL)
    const call = could.find((c) => c.key === keyOf(path, ASK_USER_TOOL, id)) ?? could[0]
    if (call && !automatic) call.replied = true
    // Without its call (it is no longer listed) the answer itself counts.
    if (!call && automatic) unansweredQuestions += 1
  }
  const answered = (
    path: string,
    { name, ok: succeeded, output, callId }: Extract<AgentEvent, { type: 'step.tool-result' }>,
  ): void => {
    const key = keyOf(path, name, callId)
    const call = calls.find((c) => c.key === key && c.name === name && c.action.ok === undefined)
    if (!call) {
      const at = droppedOpen.findIndex((d) => d.key === key && d.name === name)
      if (at < 0) return
      droppedOpen.splice(at, 1)
      dropped.unanswered -= 1
      dropped[succeeded === true ? 'succeeded' : 'failed'] += 1
      return
    }
    // The gate's own event says who refused; the result, that it did come to nothing. A tool that
    // asks every time (`host-settings`) answers a refusal with a result.
    const refused =
      call.refusal &&
      (succeeded
        ? (output as { changed?: unknown } | null | undefined)?.changed === false
        : isDeniedOutput(output))
    // A "No" to a site holds for the run: a later call for it is refused without another question.
    const declined = siteRefused && !succeeded && name === WEB_FETCH_TOOL && isDeclinedSite(output)
    const noAnswer = succeeded === true && name === ASK_USER_TOOL && !call.replied
    if (noAnswer) unansweredQuestions += 1
    const ok = succeeded === true && !refused && !noAnswer
    const failure = ok
      ? undefined
      : noAnswer
        ? 'no-answer'
        : declined || (refused && call.refusal?.byPerson)
          ? 'refused'
          : neverRan(name, output)
            ? 'not-run'
            : undefined
    call.ended = clock += 1
    call.action = {
      ...call.action,
      finishedAt: Date.now(),
      ok,
      ...(failure ? { failure } : {}),
    }
    if (!ok) return
    for (const c of calls) {
      const { ok: worked, failure: was } = c.action
      // Only a call made after the failure was known can be another try.
      if (worked !== false || c.name !== name || (c.ended ?? 0) > call.began) continue
      const known = c.print !== undefined && !c.changed && !call.changed
      const same = known && c.print === call.print
      if (!was || (was === 'retried' && same))
        c.action = { ...c.action, failure: same ? 'recovered' : 'retried' }
    }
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
        called(path, event)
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
        if (!event.approved) {
          const asks = asked.get(`${path}/approval:${event.id}`)?.request
          const request = asks?.type === 'tool.approval-requested' ? asks : undefined
          const { skill, site } = request ?? {}
          if (site && !event.automatic) siteRefused = true
          const print = request && !skill ? printOf(request.input) : undefined
          const { name, automatic } = event
          refuse({ path, name, ...(print ? { print } : {}), byPerson: !automatic })
        }
        return asked.delete(`${path}/approval:${event.id}`)
      case 'user.question-answered':
        replied(path, event.id, event.automatic)
        return asked.delete(`${path}/question:${event.id}`)
      case 'mcp.elicitation-answered':
        if (event.reason === 'timeout') unansweredQuestions += 1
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
        ...(unansweredQuestions ? { unansweredQuestions } : {}),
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
    const late = p.unansweredQuestions ?? 0
    return [
      `${head}${steps ? `: ${steps}` : ''}.`,
      ...(task.budgetExceeded ? ['It ended early: the budget was used up.'] : []),
      ...(late ? [`${late} question${late === 1 ? '' : 's'} to the person got no answer.`] : []),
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
