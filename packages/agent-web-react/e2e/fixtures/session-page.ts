import { createAgent, IndexedDBStore, watchSession, type AgentEvent } from '@dudko.dev/agent-web'
import {
  scriptedModel,
  stageOf,
  type CallInfo,
  type Reply,
} from '../../../agent-web/tests/helpers/scripted-model.ts'

/**
 * A TEST-ONLY page: the core's session lock and relay with the REAL Web Locks API - what the
 * core's unit tests run on a stand-in lock manager. Two pages of this fixture are two tabs: one
 * runs (`run`), the other follows (`watch`). The model is scripted in the page; no network.
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

export interface SessionPageApi {
  /** Run once with `sessionLock: mode`: the answer, or the error's name. Events are kept. */
  run: (goal: string, mode: 'wait' | 'fail') => Promise<{ final?: string; error?: string }>
  /** Follow the session from this page; what it saw so far comes back from `seen()`. */
  watch: () => void
  /** The watcher's state and the run events it was relayed. */
  seen: () => { running: boolean; events: string[] }
  /** Every event type of this page's runs. */
  events: () => string[]
  /** `navigator.locks.query()` - who holds what, right now. */
  held: () => Promise<{ name?: string; mode?: string }[]>
}

const DB = 'session-page'

const route = (info: CallInfo): Reply => {
  switch (stageOf(info)) {
    case 'planner':
      return { text: JSON.stringify({ thought: 'plan', steps: [{ description: 'Answer' }] }) }
    case 'executor':
      return { text: 'done' }
    default:
      return { text: 'the answer' }
  }
}

const events: string[] = []
const relayed: string[] = []
let watcher: ReturnType<typeof watchSession> | undefined

const api: SessionPageApi = {
  run: async (goal, mode) => {
    const agent = await createAgent({
      model: scriptedModel(route).model,
      sessionId: 's',
      memory: new IndexedDBStore({ dbName: DB }),
      sessionLock: mode,
    })
    try {
      const result = await agent.run(goal, {
        onEvent: (e: AgentEvent) => void events.push(e.type),
      })
      return { final: result.final }
    } catch (err) {
      return { error: (err as Error).name || String(err) }
    }
  },
  watch: () => {
    watcher = watchSession({
      dbName: DB,
      sessionId: 's',
      onEvent: (e: AgentEvent) => void relayed.push(e.type),
    })
  },
  seen: () => ({ running: Boolean(watcher?.state.running), events: [...relayed] }),
  events: () => [...events],
  held: async () => (await navigator.locks.query()).held ?? [],
}

;(window as unknown as { sessionPage: SessionPageApi }).sessionPage = api
document.getElementById('status')!.textContent = 'ready'
