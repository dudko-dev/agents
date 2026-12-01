// Which way the Studio works: IN THIS BROWSER (the default - pipelines, versions and runs on this
// device, runs executed here on the person's own provider key) or ON AN EXECUTOR the person
// deployed (examples/pipelines). The choice is kept in localStorage - not a secret, only which
// screen opens. Pure apart from the two storage helpers: tests/mode.test.ts.
import { startupDecision, type SavedConnection } from './binding.ts'

export type StudioMode = 'local' | 'executor'

export const MODE_KEY = 'agent-studio:mode'

/** Anything but an explicit `executor` is the in-browser mode: a first visit works locally. */
export const parseMode = (raw: string | null | undefined): StudioMode =>
  raw === 'executor' ? 'executor' : 'local'

/** The stored choice as it is, or undefined when none was made yet. */
export const readStoredMode = (): string | undefined => {
  try {
    return localStorage.getItem(MODE_KEY) ?? undefined
  } catch {
    return undefined
  }
}

/**
 * The mode the Studio opens in. A stored choice always wins. With none yet (a first visit, or a
 * Studio from before the two modes), a connection saved in the vault means the person works on
 * their executor: it opens there, as it did. Otherwise: in this browser.
 */
export const initialMode = (stored: string | undefined, hasSavedConnection: boolean): StudioMode =>
  stored !== undefined ? parseMode(stored) : hasSavedConnection ? 'executor' : 'local'

export const saveMode = (mode: StudioMode): void => {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    // private mode: kept for this visit only
  }
}

/**
 * What the Studio does with a saved executor connection when it opens. In the in-browser mode:
 * nothing - no request goes to any executor (the token stays in the vault) until the person
 * switches to the executor mode. In the executor mode: the binding's own decision (connect to the
 * SAVED address, or ask).
 */
export const executorStartup = (
  mode: StudioMode,
  saved: SavedConnection | undefined,
  storedUrl: string | undefined,
): ReturnType<typeof startupDecision> =>
  mode === 'executor' ? startupDecision(saved, storedUrl) : { kind: 'none' }
