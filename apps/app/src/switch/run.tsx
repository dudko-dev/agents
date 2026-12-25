// The start of a build with the storage switch, as `main.tsx` calls it: its screens shown until a
// side is chosen, the side set up (`state/side.ts`, `state/versions.ts`), and what the app then
// shows about it. The only module of the switch the app imports, and only behind
// `__STORAGE_SWITCH__`.
// The core and the store bring zod in: before any of them.
import '../zod-config.ts'
import type { ComponentType, ReactNode } from 'react'
import { host } from '#app-host'
import { openAgentWebDB } from '@dudko.dev/agent-web'
import { IndexedDbStorage, type StorageBackend } from '@dudko.dev/agent-store-indexeddb'
import type { Locale } from '../i18n/detect.ts'
import { startAgain } from '../state/other-tabs.ts'
import { pageOutdated } from '../state/outdated.ts'
import { mayReload } from '../state/reload-safety.ts'
import { tellSettingsWritten } from '../state/settings.ts'
import { choosePortSide } from '../state/side.ts'
import { openVersion, useRaised } from '../state/versions.ts'
import { SHARED_KEYS, STORAGE, onOtherTabChange, storageKey } from '../storage.ts'
import { portStores } from '../storage/side.ts'
import { followDetached, LOOK_MS, reloadTurn } from './detached.ts'
import { browserEnv } from './env.ts'
import { keepDeleted } from './keep-deleted.ts'
import { KNOWN_VERSIONS } from './known.ts'
import { raisedAmong } from './probe.ts'
import { StorageBanner } from './StorageBanner.tsx'
import { SwitchScreen } from './SwitchScreen.tsx'
import { takeSide, type Sides } from './sides.ts'
import { letGoWhenAsked, tellShutOut } from './locks.ts'
import type { Screen } from './start.ts'
import { loadSwitchTexts } from './texts/index.ts'

export interface Switched {
  /** Said above every screen where this start stayed on the old data. */
  StorageNote?: ComponentType<{ inSettings: boolean }>
  /** "Restore a backup" was chosen: its dialog is opened on the empty app. */
  openRestore?: boolean
}

/** The databases of the core's own layout: an open of one that names no version would be refused. */
const CORE_LAYOUT = [STORAGE.core, STORAGE.files, STORAGE.lessons, STORAGE.skills] as const

/**
 * The page names the version of a raised database once, before anything opens it: every other
 * opener of the core then uses it.
 */
const pin = async (names: readonly string[], version: (name: string) => number): Promise<void> => {
  // The connection is the page's one: not closed here.
  for (const dbName of names) await openAgentWebDB({ dbName, version: version(dbName) })
}

/** The new store deleted or upgraded from outside while this page runs on it. */
const watch = (backend: StorageBackend) => {
  if (!(backend instanceof IndexedDbStorage)) return
  followDetached(backend, {
    startAgain,
    mayReload,
    outdated: () => pageOutdated(KNOWN_VERSIONS),
    later: (act) => void setTimeout(act, LOOK_MS),
    turn: () => reloadTurn(() => sessionStorage, storageKey('storage-once-closed'), Date.now()),
  })
}

const sides = (): Sides => ({
  async ports(backend) {
    watch(backend)
    // The keys stay in the core's database, which the move raised.
    await pin([STORAGE.core], (name) => KNOWN_VERSIONS[name]!)
    keepDeleted([STORAGE.core])
    const ports = portStores(backend)
    choosePortSide(ports)
    await ports.settings.load()
    // A window of the release before may still be open, and writes its settings where it did.
    const takeOver = async () => {
      const text = localStorage.getItem(storageKey(SHARED_KEYS.settings))
      const taken = await ports.settings.takeOver(text)
      if (taken) tellSettingsWritten(taken)
    }
    onOtherTabChange('settings', () => void takeOver())
    await takeOver()
  },
  async old(versions) {
    const raised = raisedAmong(versions)
    useRaised(raised)
    await pin(
      CORE_LAYOUT.filter((name) => raised.includes(name)),
      openVersion,
    )
    keepDeleted(raised)
  },
})

export const runSwitch = async ({
  locale,
  show,
}: {
  locale: Locale
  show: (screen: ReactNode) => void
}): Promise<Switched> => {
  const texts = await loadSwitchTexts(locale, host.switchTexts)
  const env = browserEnv()
  const screen = (what: Screen) => show(<SwitchScreen screen={what} texts={texts} />)
  const { restore, why, old } = await takeSide(env, screen, sides())
  if (!old) {
    tellShutOut()
    return { openRestore: restore }
  }
  letGoWhenAsked()
  if (!why) return {}
  return {
    StorageNote: ({ inSettings }) => (
      <StorageBanner why={why} texts={texts} inSettings={inSettings} />
    ),
  }
}
