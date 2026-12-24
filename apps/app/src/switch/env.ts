// What a start with the storage switch asks of the browser (`start.ts`'s `StartEnv`).
import { IndexedDbStorage } from '@dudko.dev/agent-store-indexeddb'
import {
  addFromIdb,
  isMoveComplete,
  markMoveComplete,
  moveFromIdb,
  raiseOldDatabases,
} from '@dudko.dev/agent-store-indexeddb/move'
import { parseSkillMarkdown } from '@dudko.dev/agent-web'
import { deleteEverything } from '../state/wipe.ts'
import { STORAGE, storageKey } from '../storage.ts'
import type { Flag } from './decide.ts'
import {
  afterMove,
  answerRunning,
  holdOldData,
  oldDataTaken,
  oneAtATime,
  takeOldData,
} from './locks.ts'
import { newestOfOld, probeOld } from './probe.ts'
import type { StartEnv } from './start.ts'

const KEY = storageKey('storage')

/** Of this tab, over its own reloads. */
export const stay: StartEnv['stay'] = {
  keep: () => {
    try {
      sessionStorage.setItem(storageKey('storage-stay'), '1')
    } catch {
      /* no Web Storage: the next load tries the move again */
    }
  },
  take: () => {
    try {
      const value = sessionStorage.getItem(storageKey('storage-stay'))
      sessionStorage.removeItem(storageKey('storage-stay'))
      return value !== null
    } catch {
      return false
    }
  },
}

/** On the device, over every start: see `StartEnv.ranOut`. */
export const ranOut: StartEnv['ranOut'] = {
  read: () => {
    try {
      return localStorage.getItem(storageKey('storage-ran-out')) !== null
    } catch {
      return false
    }
  },
  write: (on) => {
    try {
      if (on) localStorage.setItem(storageKey('storage-ran-out'), '1')
      else localStorage.removeItem(storageKey('storage-ran-out'))
    } catch {
      /* no Web Storage, or no room in it: the next start tries the move again */
    }
  },
}

export const once = (what: Parameters<StartEnv['once']>[0] | 'closed'): boolean => {
  try {
    if (sessionStorage.getItem(storageKey(`storage-once-${what}`)) !== null) return false
    sessionStorage.setItem(storageKey(`storage-once-${what}`), '1')
    return true
  } catch {
    // Without a note a second time could not be told from the first.
    return false
  }
}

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
    raiseOld: (versions, blocked) => raiseOldDatabases(versions, blocked),
    addOld: async (backend, versions, seen) => {
      const look = {
        // The store `openStore` made: its tombstones are read by its name.
        backend: backend as IndexedDbStorage,
        versions,
        parseSkill: parseSkillMarkdown,
        ...(seen ? { seen } : {}),
      }
      const { seen: now, ...report } = await addFromIdb(look)
      if (report.added || report.aside.length || report.unreadable.length || report.left.length) {
        console.info('[app] added from the old databases', report)
      }
      return now
    },
    move: (options) => moveFromIdb({ ...options, parseSkill: parseSkillMarkdown }),
    hasLocks: locks !== undefined,
    answerRunning: () => answerRunning(locks!),
    holdOldData: () => holdOldData(locks!),
    takeOldData: () => takeOldData(locks!),
    oldDataTaken: () => oldDataTaken(locks!),
    afterMove: () => afterMove(locks!),
    alone: (waiting, act) => oneAtATime(locks, waiting, act),
    deleteEverything,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    after: (ms, act) => {
      const timer = setTimeout(act, ms)
      return () => clearTimeout(timer)
    },
    reload: () => window.location.reload(),
    stay,
    ranOut,
    once,
  }
}
