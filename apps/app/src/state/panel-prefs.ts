// What the chat's side panels remember on this device: the widths a person dragged them to, and
// which folders of the Files panel they opened or closed. The chat keeps them itself while it is
// up; this only holds them for the next time. A key of the app's own (`isOwnKey`), so "Delete
// everything" removes it; not in a backup - it is about this screen.
import { storageKey } from '../storage.ts'

export interface PanelPrefs {
  historyWidth?: number
  filesWidth?: number
  openFolders?: Record<string, boolean>
}

const KEY = storageKey('panels')

const width = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined

export const readPanelPrefs = (): PanelPrefs => {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null
    if (!stored || typeof stored !== 'object') return {}
    const folders = stored.openFolders
    return {
      historyWidth: width(stored.historyWidth),
      filesWidth: width(stored.filesWidth),
      ...(folders && typeof folders === 'object' && !Array.isArray(folders)
        ? {
            openFolders: Object.fromEntries(
              Object.entries(folders).filter(
                (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
              ),
            ),
          }
        : {}),
    }
  } catch {
    return {}
  }
}

/** Keep a change; `null` forgets that one (back to the default). */
export const keepPanelPrefs = (change: {
  [K in keyof PanelPrefs]?: PanelPrefs[K] | null
}): void => {
  try {
    const next: Record<string, unknown> = { ...readPanelPrefs() }
    for (const [key, value] of Object.entries(change))
      if (value === null) delete next[key]
      else next[key] = value
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Kept for this window only (the chat holds it): a full or closed storage is not a problem.
  }
}
