// conformance/reducer-traces/*.json - for a client in any language that runs an agent ON THE
// DEVICE (the Flutter one first): the events the BROWSER core (@dudko.dev/agent-web) emits for a
// core scenario, and the state the web UI's reducer (`agentStateReducer` of
// @dudko.dev/agent-web-ui) reaches after them. A client folds the same events into its own state
// and compares at every checkpoint. The Orchestrator mode's scenarios only: a graph of agents is
// what a gateway's client trace does not show yet (the reference backend runs the plan mode).
//
//   node --experimental-strip-types scripts/reducer-traces.ts           # write them
//   node --experimental-strip-types scripts/reducer-traces.ts --check   # fail when they are stale
//
// Made deterministic: crypto.randomUUID draws from a counter while the run goes, the clock-valued
// fields of the events are set to 0, and the reducer's clock (`at`) is the event's index.
import { readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import {
  createAgent,
  defineTool,
  type AgentToolSet,
  type BrowserAgentConfig,
} from '@dudko.dev/agent-web'
import { agentStateReducer, createInitialAgentState } from '@dudko.dev/agent-web-ui'
import { jsonSchema } from 'ai'
import { PROTOCOL_VERSION } from '../src/conformance.ts'
import { PACKAGE_ROOT } from '../src/paths.ts'
import { startScriptedModel } from '../src/scripted-model.ts'
import type { ICoreScenario } from '../src/core-scenario.ts'

const CORE_SCENARIOS_DIR = join(PACKAGE_ROOT, 'conformance', 'core', 'scenarios')
export const REDUCER_TRACES_DIR = join(PACKAGE_ROOT, 'conformance', 'reducer-traces')
export const TRACE_EPOCH = 1_700_000_000_000

// The core scenarios a reducer trace is made of.
export const REDUCER_TRACE_SCENARIOS = ['orchestrator-review-loop', 'orchestrator-node-failed']

export interface IReducerTrace {
  protocolVersion: string
  scenario: string
  description: string
  goal: string
  // The core's events in order (clock fields 0). Event i is folded with `at` = TRACE_EPOCH +
  // (i + 1) * 1000.
  events: unknown[]
  // The reducer's state (without its raw event log) after event `after` (0-based): after every
  // event of the run but its usage and deltas, after a node's steps, and after the last.
  checkpoints: { after: number; state: unknown }[]
}

const VOLATILE = new Set(['at', 'durationMs', 'startedAt', 'endedAt'])

const normalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(normalize)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        VOLATILE.has(k) && typeof v === 'number' ? 0 : normalize(v),
      ]),
    )
  }
  return value
}

const withCountedUuids = async <T>(fn: () => Promise<T>): Promise<T> => {
  const c = globalThis.crypto as Crypto & { randomUUID: () => string }
  const original = c.randomUUID
  let n = 0
  Object.defineProperty(c, 'randomUUID', {
    configurable: true,
    writable: true,
    value: () => {
      n += 1
      return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    },
  })
  try {
    return await fn()
  } finally {
    Object.defineProperty(c, 'randomUUID', { configurable: true, writable: true, value: original })
  }
}

const stateOf = (state: Record<string, unknown>): unknown => {
  const { events: _events, ...rest } = state
  void _events
  return JSON.parse(JSON.stringify(rest))
}

// Where a state is recorded: after every event of the run itself but its usage, and after the
// steps of a node's agent (their start and end) - not after each delta of their text.
const isCheckpoint = (event: unknown): boolean => {
  const type = (event as { type?: string }).type ?? ''
  if (type === 'subagent.event') {
    const inner = (event as { event?: { type?: string } }).event?.type ?? ''
    return inner === 'step.start' || inner === 'step.complete'
  }
  return type !== 'usage' && !type.endsWith('-delta')
}

/** A core scenario run on the browser core: its events, normalized. */
const recordEvents = async (scenario: ICoreScenario, baseURL: string): Promise<unknown[]> => {
  const tools: AgentToolSet = {}
  for (const t of scenario.tools ?? []) {
    tools[t.name] = defineTool({
      description: t.description,
      inputSchema: jsonSchema(t.inputSchema as Parameters<typeof jsonSchema>[0]),
      execute: async () => t.result,
      ...(t.readOnly ? { readOnly: true } : {}),
    })
  }
  const events: unknown[] = []
  await withCountedUuids(async () => {
    const agent = await createAgent({
      model: { providerType: 'openai-compatible', baseURL, model: 'conformance', apiKey: 'x' },
      toolMode: 'native',
      clientName: 'reducer-trace',
      logLevel: 'silent',
      ...scenario.agent,
      tools,
    } as unknown as BrowserAgentConfig)
    await agent.run(scenario.goal, {
      onEvent: (e) => void events.push(normalize(JSON.parse(JSON.stringify(e)))),
    })
  })
  return events
}

/** The events folded by the web UI's reducer, with the checkpoints. */
export const foldEvents = (events: unknown[]): IReducerTrace['checkpoints'] => {
  let state = createInitialAgentState()
  const checkpoints: IReducerTrace['checkpoints'] = []
  events.forEach((event, i) => {
    state = agentStateReducer(state, {
      type: 'event',
      event: event as never,
      at: TRACE_EPOCH + (i + 1) * 1000,
    })
    if (isCheckpoint(event) || i === events.length - 1) {
      checkpoints.push({ after: i, state: stateOf(state as unknown as Record<string, unknown>) })
    }
  })
  return checkpoints
}

export const generateReducerTraces = async (): Promise<Map<string, string>> => {
  const files = new Map<string, string>()
  const model = await startScriptedModel()
  try {
    for (const name of REDUCER_TRACE_SCENARIOS) {
      const file = readdirSync(CORE_SCENARIOS_DIR).find((f) => f.endsWith(`-${name}.json`))
      if (!file) throw new Error(`no core scenario ${name}`)
      const scenario = JSON.parse(
        readFileSync(join(CORE_SCENARIOS_DIR, file), 'utf8'),
      ) as ICoreScenario
      model.use(scenario.model)
      const events = await recordEvents(scenario, model.baseURL)
      const trace: IReducerTrace = {
        protocolVersion: PROTOCOL_VERSION,
        scenario: name,
        description: scenario.description,
        goal: scenario.goal,
        events,
        checkpoints: foldEvents(events),
      }
      files.set(`${name}.json`, `${JSON.stringify(trace)}\n`)
    }
  } finally {
    await model.close()
  }
  return files
}

export const staleReducerTraces = async (dir = REDUCER_TRACES_DIR): Promise<string[]> => {
  const fresh = await generateReducerTraces()
  const stale: string[] = []
  for (const [name, text] of fresh) {
    let had: string | undefined
    try {
      had = readFileSync(join(dir, name), 'utf8')
    } catch {
      had = undefined
    }
    if (had !== text) stale.push(name)
  }
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    if (!fresh.has(f)) stale.push(f)
  }
  return stale
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const { values } = parseArgs({ options: { check: { type: 'boolean', default: false } } })
  if (values.check) {
    const stale = await staleReducerTraces()
    if (stale.length) {
      console.error(
        `stale reducer traces: ${stale.join(', ')} - run \`pnpm --filter @dudko.dev/agent-protocol traces:reducer\``,
      )
      process.exit(1)
    }
    console.log('reducer traces are up to date')
  } else {
    mkdirSync(REDUCER_TRACES_DIR, { recursive: true })
    const fresh = await generateReducerTraces()
    for (const f of readdirSync(REDUCER_TRACES_DIR).filter((x) => x.endsWith('.json'))) {
      if (!fresh.has(f)) rmSync(join(REDUCER_TRACES_DIR, f))
    }
    for (const [name, text] of fresh) writeFileSync(join(REDUCER_TRACES_DIR, name), text)
    console.log(`wrote ${fresh.size} reducer traces to ${REDUCER_TRACES_DIR}`)
  }
  process.exit(0)
}
