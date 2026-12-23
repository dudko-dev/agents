// What a start with the storage switch asks of the browser (`start.ts`'s `StartEnv`).
import { IndexedDbStorage } from '@dudko.dev/agent-store-indexeddb'
import {
  OLD_DATABASES,
  isMoveComplete,
  markMoveComplete,
  moveFromIdb,
} from '@dudko.dev/agent-store-indexeddb/move'
import { parseSkillMarkdown } from '@dudko.dev/agent-web'
import { deleteEverything } from '../state/wipe.ts'
import { STORAGE, storageKey } from '../storage.ts'
import type { Flag } from './decide.ts'
import { answerRunning, holdOldData, oneAtATime, takeOldData } from './locks.ts'
import { newestOfOld, probeOld } from './probe.ts'
import type { StartEnv } from './start.ts'

const KEY = storageKey('storage')

export const flag: StartEnv['flag'] = {
  read: (): Flag => {
    try {
      const value = localStorage.getItem(KEY)
      return value === 'moving' || value === 'moved' ? value : 'none'
    } catch {
      return 'none'
    }
  },
  write: (value) => {
    try {
      localStorage.setItem(KEY, value)
    } catch {
      /* no Web Storage: the store's marker still says it */
    }
  },
}

/** An old database at the previous version raised as the move raises it; nothing else changes. */
const raise = (name: string, version: number): Promise<void> =>
  new Promise((resolve, reject) => {
    const req = indexedDB.open(name, version)
    req.onsuccess = () => {
      req.result.close()
      resolve()
    }
    req.onerror = () => reject(req.error)
  })

export const browserEnv = (): StartEnv => {
  let store: Promise<IndexedDbStorage> | undefined
  const openStore = () => {
    store ??= IndexedDbStorage.open(STORAGE.store)
    // An open that failed is not remembered: the next ask opens again.
    store.catch(() => (store = undefined))
    return store
  }
  const locks = navigator.locks as LockManager | undefined
  return {
    flag,
    openStore,
    deleteStore: async () => {
      await (await store?.catch(() => undefined))?.close()
      store = undefined
      await IndexedDbStorage.deleteDatabase(STORAGE.store)
    },
    isComplete: isMoveComplete,
    markComplete: markMoveComplete,
    probe: probeOld,
    newestOfOld,
    raiseOld: async (versions) => {
      const raisedTo: Readonly<Record<string, number>> = OLD_DATABASES
      for (const [name, version] of Object.entries(versions))
        if (version < raisedTo[name]!) await raise(name, raisedTo[name]!)
    },
    move: (options) => moveFromIdb({ ...options, parseSkill: parseSkillMarkdown }),
    hasLocks: locks !== undefined,
    answerRunning: () => answerRunning(locks!),
    holdOldData: () => holdOldData(locks!),
    takeOldData: () => takeOldData(locks!),
    alone: (waiting, act) => oneAtATime(locks, waiting, act),
    deleteEverything,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    reload: () => window.location.reload(),
  }
}
