import { onOtherTabChange, storageKey } from '../storage.ts'

/**
 * What another tab did that this one cannot follow piece by piece: "Delete everything" (`wiped`)
 * or a backup restored (`restored`). Everything this tab holds in memory - the settings, the
 * model records, the MCP list, the open chat, a run's memory - is then older than the device, and
 * a write of any of it would bring back what the other tab deleted or replaced. So the tab
 * freezes (it writes nothing more of its own, and its run is stopped), notes why in its own
 * `sessionStorage` (per tab: nothing another tab cleared), and reloads; the new page says it.
 */
export type Replaced = 'wiped' | 'restored'

const KEY = storageKey('replaced-elsewhere')

let frozen = false
let overtaken = false
const stops = new Set<() => void>()

/** This tab is going away (it wipes the device itself, or another tab replaced it): no writes. */
export const isFrozen = (): boolean => frozen

/**
 * The device's data was deleted or replaced, here or in another tab: what this tab holds of it is
 * not the person's any more. False when a newer copy of the app is taking over - the data is theirs.
 */
export const isReplaced = (): boolean => frozen && !overtaken

/** Run `stop` when this tab freezes - the agent's run: stopped, so it writes nothing more. */
export const onFreeze = (stop: () => void): (() => void) => {
  stops.add(stop)
  return () => {
    stops.delete(stop)
  }
}

/**
 * From now on this tab writes nothing of the app's own (settings, the MCP list, the model
 * records: their writers check `isFrozen`) and what runs here is stopped. Once; for good.
 */
export const freeze = (): void => {
  if (frozen) return
  frozen = true
  for (const stop of [...stops]) {
    try {
      stop()
    } catch {
      /* the next one still stops */
    }
  }
}

/**
 * Another tab replaced the device's data (or a newer copy of the app upgrades a database: `updated`,
 * said by nothing): frozen, the reason kept for the new page, reloaded. Once.
 */
export const startAgain = (
  what: Replaced | 'updated',
  reload: () => void = () => window.location.reload(),
): void => {
  if (frozen) return
  overtaken = what === 'updated'
  freeze()
  if (what !== 'updated') {
    try {
      sessionStorage.setItem(KEY, what)
    } catch {
      /* no Web Storage here: reloaded without the note */
    }
  }
  reload()
}

/** Once per page (`main.tsx`): another tab's "Delete everything" or restore starts this one again. */
export const followReplacements = (): (() => void) => {
  const offs = [
    onOtherTabChange('wiped', () => startAgain('wiped')),
    onOtherTabChange('restored', () => startAgain('restored')),
  ]
  return () => {
    for (const off of offs) off()
  }
}

/** Why this page was reloaded by another tab, if it was: said once, then forgotten. */
export const takeReplacedNote = (): Replaced | undefined => {
  try {
    const value = sessionStorage.getItem(KEY)
    sessionStorage.removeItem(KEY)
    return value === 'wiped' || value === 'restored' ? value : undefined
  } catch {
    return undefined
  }
}

/** For the tests: as a fresh page. */
export const _resetOtherTabs = (): void => {
  frozen = false
  overtaken = false
  stops.clear()
}
