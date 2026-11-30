// What the binding's tests share: counted fakes (BroadcastChannels, timers - installed on import,
// before the core makes any), two "tabs" in one process, and scripted models for a REAL core
// (the ui package's `tests/helpers/scripted-model.ts`, imported from there). The same fakes as
// the ui package's `tests/controller.test.ts`: the binding is held to the controller's own
// standard of "nothing left behind".
import 'fake-indexeddb/auto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { defineTool, type BrowserAgentConfig } from '@dudko.dev/agent-web'
import {
  scriptedModel,
  stageOf,
  type Reply,
} from '../../../agent-web-ui/tests/helpers/scripted-model.ts'

export { scriptedModel, stageOf }

// ── counted fakes ────────────────────────────────────────────────────────

const als = new AsyncLocalStorage<string>()
;(globalThis as Record<symbol, unknown>)[Symbol.for('@dudko.dev/agent-web:tab-test')] = () =>
  als.getStore()
/** Run `fn` as tab `name` (the core's test seam names the tab a caller is in). */
export const inTab = <T>(name: string, fn: () => T): T => als.run(name, fn)

const openChannels = new Map<string, number>()
const RealChannel = globalThis.BroadcastChannel
class CountedChannel extends RealChannel {
  #open = true
  #key: string
  constructor(name: string) {
    super(name)
    this.#key = `${als.getStore() ?? ''}|${name}`
    openChannels.set(this.#key, (openChannels.get(this.#key) ?? 0) + 1)
  }
  close(): void {
    if (this.#open) openChannels.set(this.#key, (openChannels.get(this.#key) ?? 1) - 1)
    this.#open = false
    super.close()
  }
}
globalThis.BroadcastChannel = CountedChannel as typeof BroadcastChannel
/** Channels tab `tab` has open whose name has `part` (and passes `keep`). */
export const channelsFor = (tab: string, part: string, keep = (_name: string) => true): number =>
  [...openChannels]
    .filter(([key]) => key.startsWith(`${tab}|`) && key.includes(part) && keep(key))
    .reduce((n, [, c]) => n + c, 0)
/** The core's stores keep a channel to POST their own writes' notices: not the controller's. */
export const notStoragePosts = (key: string) => !key.includes('/storage:')

/** Timers made while `timers.on`, still pending (neither fired nor cleared). */
export const timers = { on: false, live: new Set<unknown>() }
export const realTimers = {
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
}
globalThis.setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
  const handle: unknown = realTimers.setTimeout(
    (...a: unknown[]) => {
      timers.live.delete(handle)
      fn(...a)
    },
    ms,
    ...args,
  )
  if (timers.on) timers.live.add(handle)
  return handle
}) as typeof setTimeout
globalThis.clearTimeout = ((handle: unknown) => {
  timers.live.delete(handle)
  realTimers.clearTimeout(handle as never)
}) as typeof clearTimeout
globalThis.setInterval = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
  const handle: unknown = realTimers.setInterval(fn, ms, ...args)
  if (timers.on) timers.live.add(handle)
  return handle
}) as typeof setInterval
globalThis.clearInterval = ((handle: unknown) => {
  timers.live.delete(handle)
  realTimers.clearInterval(handle as never)
}) as typeof clearInterval

// ── waiting ──────────────────────────────────────────────────────────────

export const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => realTimers.setTimeout(resolve, ms))
export const until = async (check: () => boolean, what: string, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await turn()
  }
}

let uid = 0
export const unique = (what: string) => `svelte-${what}-${process.pid}-${(uid += 1)}`

// ── configs and models ───────────────────────────────────────────────────

/** The AI SDK's schema shape, by hand (no `ai` / `zod` here). */
const anyObject = {
  [Symbol.for('vercel.ai.schema')]: true,
  jsonSchema: { type: 'object', properties: { text: { type: 'string' } } },
  validate: async (value: unknown) => ({ success: true, value }),
}

/** A tool that writes (so `ask-writes` asks), counting its calls. */
export const noteTool = () => {
  const written: string[] = []
  const tool = defineTool({
    description: 'Save a note.',
    inputSchema: anyObject as never,
    execute: async (input: { text?: string }) => {
      written.push(String(input.text))
      return 'saved'
    },
  })
  return { tool, written }
}

/** A model that answers at once, saying `answer`. */
export const plain = (answer: string) =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Say it.', steps: [{ description: 'Say' }] }) }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: answer }
    }
  })

/** A model whose step calls `save_note` once, then finishes with `answer`. */
export const noting = (answer = 'All done.') =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Note it.', steps: [{ description: 'Note' }] }) }
      case 'executor':
        return info.results.length < 1
          ? { toolCalls: [{ name: 'save_note', args: { text: 'note 1' } }] }
          : { text: 'Noted.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: answer }
    }
  })

/** A model that asks the person one question (`ask_user`) and then says `Done.` */
export const asking = () =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Ask.', steps: [{ description: 'Ask' }] }) }
      case 'executor':
        return info.results.length === 0
          ? {
              toolCalls: [
                {
                  name: 'ask_user',
                  args: {
                    question: 'Which colour?',
                    options: [{ label: 'Red' }, { label: 'Blue' }],
                  },
                },
              ],
            }
          : { text: 'Asked.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'Done.' }
    }
  })

export const base = (
  model: unknown,
  over: Partial<BrowserAgentConfig> = {},
): BrowserAgentConfig => ({
  model: model as BrowserAgentConfig['model'],
  toolMode: 'native',
  ...over,
})

/**
 * A config that counts how often its `model` is read: the core reads it to build an agent, the
 * initial snapshot never does - so `reads()` says whether a controller was made.
 */
export const counted = (config: BrowserAgentConfig) => {
  let reads = 0
  const { model, ...rest } = config
  const out = { ...rest } as BrowserAgentConfig
  Object.defineProperty(out, 'model', {
    enumerable: true,
    get: () => {
      reads += 1
      return model
    },
  })
  return { config: out, reads: () => reads }
}
