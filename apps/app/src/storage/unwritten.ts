// The settings chosen and not in the store yet, kept where a write is done at once
// (`localStorage`). The store's write comes a moment later - tens of milliseconds, a few hundred
// while a long answer is saved - and a reload or a close before it would lose the choice: a
// stricter one lost leaves the page looser than the person chose. One entry a page, rewritten as
// its writes commit and dropped with the last; a start applies what another page left, before the
// settings are used (`carried`). The settings as the store holds them, never a key or a secret.
//
// What an entry can do is narrow. Nothing in it makes a permission looser than the store has it,
// and a field chosen since - by another page (`strike`), or in a row that no longer holds what the
// entry was made over (`from`) - keeps the newer choice.
import type { AppSettings } from '../state/settings.ts'
import { storageKey } from '../storage.ts'
import { STRICTER, type Tighten } from './stricter.ts'

export type EntryStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

/**
 * Field by field: the choice (`to`; absent: the field was taken away), and what the field held
 * before it - as stored, then after each earlier choice not yet written.
 */
export type EntryFields = Record<string, { from: unknown[]; to?: unknown }>

export interface Entry {
  /** When it was written: of two pages' choices the later is applied. */
  at: number
  fields: EntryFields
}

const PREFIX = storageKey('settings-unwritten:')

/** A value as text, whatever order the fields in it are in. */
const text = (value: unknown): string =>
  JSON.stringify(value ?? null, (_, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  )

/** What to write over `stored` for the entries `left` behind. */
export const carried = (stored: AppSettings, left: readonly Entry[]): Partial<AppSettings> => {
  const now = stored as unknown as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const { fields } of [...left].sort((a, b) => a.at - b.at))
    for (const [k, { from, to }] of Object.entries(fields)) {
      // Not a field of this release, or chosen again since.
      if (!(k in STRICTER) || !from.some((was) => text(was) === text(now[k]))) continue
      const tighten = STRICTER[k as keyof AppSettings] as Tighten<unknown> | null
      // A permission: the choice, with nothing in it looser than what is stored.
      const next = tighten ? tighten(to, now[k]) : to
      if (text(next) === text(now[k])) delete out[k]
      else out[k] = next
    }
  return out as Partial<AppSettings>
}

const entryOf = (raw: string | null): Entry | undefined => {
  try {
    const entry = JSON.parse(raw ?? '') as Entry
    const fields = Object.values(entry.fields)
    return Number.isFinite(entry.at) && fields.every((f) => Array.isArray(f.from))
      ? entry
      : undefined
  } catch {
    return undefined
  }
}

/** The entries of the pages in `storage`. Never fails: what cannot be kept there is lost, as before. */
export class Unwritten {
  private readonly storage: EntryStorage
  private readonly own = `${PREFIX}${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

  constructor(storage: EntryStorage) {
    this.storage = storage
  }

  private put(key: string, entry: Entry): void {
    try {
      if (Object.keys(entry.fields).length) this.storage.setItem(key, JSON.stringify(entry))
      else this.storage.removeItem(key)
    } catch {
      // Full, or refused: the store's write is still to come.
    }
  }

  /** This page's entry, as it is now (no field: dropped). */
  note(fields: EntryFields): void {
    this.put(this.own, { at: Date.now(), fields })
  }

  /** The other pages' entries, by key. A damaged one is dropped. */
  others(): [string, Entry][] {
    const out: [string, Entry][] = []
    try {
      const keys: string[] = []
      for (let i = 0; i < this.storage.length; i++) {
        const key = this.storage.key(i)
        if (key?.startsWith(PREFIX) && key !== this.own) keys.push(key)
      }
      for (const key of keys) {
        const entry = entryOf(this.storage.getItem(key))
        if (entry) out.push([key, entry])
        else this.storage.removeItem(key)
      }
    } catch {
      // Not to be read: nothing is carried over.
    }
    return out
  }

  /** These fields are chosen here, now: an older choice of one in another page's entry is gone. */
  strike(chosen: string[]): void {
    for (const [key, { at, fields }] of this.others()) {
      const left = Object.fromEntries(Object.entries(fields).filter(([k]) => !chosen.includes(k)))
      if (Object.keys(left).length < Object.keys(fields).length) this.put(key, { at, fields: left })
    }
  }

  remove(keys: string[]): void {
    try {
      for (const key of keys) this.storage.removeItem(key)
    } catch {
      // Read again at the next start, and judged again then.
    }
  }
}
