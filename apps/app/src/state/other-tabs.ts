import { onOtherTabChange, storageKey } from '../storage.ts'

/**
 * What another tab did that this one cannot follow piece by piece: "Delete everything" (`wiped`)
 * or a backup restored (`restored`). Everything this tab holds in memory - the settings, the
 * model records, the MCP list, the open chat, a run's memory - is then older than the device, and
 * a write of any of it would bring back what the other tab deleted or replaced. So the tab
 * freezes (it writes nothing more of its own, and its run is stopped), notes why in its own
 * `sessionStorage` (per tab: nothing another tab cleared), and reloads; the new page says it.
 *
 * One thing is not older than the device: a chat of this window's that is not saved yet. After a
 * restore (never after a deletion) a tab that has one waits to reload until it is saved - merged
 * into the restored chats, as two tabs' saves are - and only the chats' saves go on meanwhile
 * (`isKeeping`). One that cannot be saved stays on screen, said there, for as long as the page is.
 */
export type Replaced = 'wiped' | 'restored'

const KEY = storageKey('replaced-elsewhere')

let frozen = false
let keeping = false
/** The reload a restore left for later (`keeping`). */
let later: (() => void) | undefined
const stops = new Set<() => void>()
const discards = new Set<() => void>()
const keepers = new Set<() => boolean>()
const watchers = new Set<() => void>()

/** This tab is going away (it wipes the device itself, or another tab replaced it): no writes. */
export const isFrozen = (): boolean => frozen

const call = (all: Set<() => void>): void => {
  for (const one of [...all]) {
    try {
      one()
    } catch {
      /* the next one still hears it */
    }
  }
}

const add = <T>(all: Set<T>, one: T): (() => void) => {
  all.add(one)
  return () => {
    all.delete(one)
  }
}

/** Run `stop` when this tab freezes - the agent's run: stopped, so it writes nothing more. */
export const onFreeze = (stop: () => void): (() => void) => add(stops, stop)

/**
 * Run `drop` when the device's data is deleted, here or in another tab: what this tab holds of it
 * is not the person's any more. Not for a restore, whose data what is unsaved goes into, nor for a
 * newer copy of the app taking over - the chat is still the person's to copy.
 */
export const onDiscard = (drop: () => void): (() => void) => add(discards, drop)

/**
 * Asked when another tab restored a backup: `true` while this window has a chat to save before it
 * may load again.
 */
export const keepBeforeRestart = (has: () => boolean): (() => void) => add(keepers, has)

/** This tab was told of a restore and stays until what only it has is saved (`restartKept`). */
export const isKeeping = (): boolean => keeping
export const watchKeeping = (listener: () => void): (() => void) => add(watchers, listener)

/** Everything of this window's is saved: the reload that waited for it. */
export const restartKept = (): void => {
  const reload = later
  later = undefined
  reload?.()
}

const stop = (): void => {
  if (frozen) return
  frozen = true
  call(stops)
}

/**
 * This tab restored a backup itself: what it holds is older than the device, and an answer that
 * did not stop when told must write nothing into the restored data. No writes and no runs from
 * here on; the page starts again when the person closes the dialog.
 */
export const stopForRestore = (): void => {
  stop()
  call(watchers)
}

/**
 * From now on this tab writes nothing of the app's own (settings, the MCP list, the model
 * records: their writers check `isFrozen`) and what runs here is stopped. Once; for good. For a
 * deletion: what was held of the data goes too.
 */
export const freeze = (): void => {
  stop()
  keeping = false
  later = undefined
  call(discards)
  call(watchers)
}

/**
 * Another tab replaced the device's data (or a newer copy of the app upgrades a database: `updated`,
 * said by nothing): frozen, the reason kept for the new page, reloaded. Once - but a deletion still
 * wins over a restore this window is keeping a chat for, and none of it is brought back.
 */
export const startAgain = (
  what: Replaced | 'updated',
  reload: () => void = () => window.location.reload(),
): void => {
  if (frozen && !(what === 'wiped' && keeping)) return
  // Asked before anything is stopped, and said before it too: the render the stop causes keeps
  // the chats' saves on.
  keeping = what === 'restored' && [...keepers].some((has) => has())
  later = keeping ? reload : undefined
  if (what === 'wiped') freeze()
  else stop()
  if (what !== 'updated') {
    try {
      sessionStorage.setItem(KEY, what)
    } catch {
      /* no Web Storage here: reloaded without the note */
    }
  }
  if (keeping) call(watchers)
  else reload()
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
  keeping = false
  later = undefined
  stops.clear()
  discards.clear()
  keepers.clear()
  watchers.clear()
}
