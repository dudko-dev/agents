// The settings and the time of the last backup on the storage ports: what `state/settings.ts` and
// `backup/app-io.ts` keep in localStorage, as `kv` namespace `settings`, keys `app` and
// `last-backup` (where the move puts them). The settings are read with no wait, as before: `load`
// once, then `read` answers what is held. A change is held at once and written after; what is
// written is the change made over what is stored THEN, so another tab's choice is not undone.
//
// A change that could not be written is kept as the VALUES it chose, never as the function that
// chose them (made twice, a pin undoes itself), with the version of the row it was made over. It
// goes with the next write while the row is still at that version. Once the row has changed - or
// where it could not be read, so no version is known - it is dropped and `onFailed` tells the app:
// two values cannot say which was chosen last, so nothing is loosened over a newer row. Only a
// permission chosen STRICTER than what is stored (`stricter.ts`) stays, in this page, for this
// visit, and is not written over the other tab's choice until the person chooses it again.
//
// The write comes a moment after the choice. Until it commits the choice is in `unwritten.ts` as
// well, so that a reload does not lose it.
//
// A window of the release before writes its settings to its own key still (`takeOver`): the text
// it had when last looked at is kept as `kv` `settings`/`previous-window`, first written by the move.
import { encodeStored, unplain } from '@dudko.dev/agent-store-indexeddb'
import { setServers } from '../providers/servers.ts'
import { isFrozen } from '../state/other-tabs.ts'
import {
  SETTINGS_VERSION,
  parseSettings,
  type AppSettings,
  type SettingsPatch,
} from '../state/settings.ts'
import { onStoreSettings, tellStoreSettings } from '../storage.ts'
import { asObject, locked, turns, type PortBackend } from './ports.ts'
import { BUDGETED, STRICTER, takenOver, type Tighten } from './stricter.ts'
import { carried, Unwritten, type EntryStorage } from './unwritten.ts'

const NS = 'settings'

/** The fields a change chooses, each with its value (undefined: the field is taken away). */
type Fields = Partial<AppSettings>
type Change = (stored: AppSettings) => Fields

/** The `app` row: its text as `parseSettings` reads it, and its version (no row: null and 0). */
interface Row {
  raw: string | null
  seq: number
}

/** What could not be written over the row at version `over`; `tried`: the whole it put. */
interface Kept {
  values: Fields
  over: number
  tried: string
}

/** The text, where it is an object's: a damaged one is nobody's choice. */
const settingsText = (text: unknown): string | undefined => {
  if (typeof text !== 'string') return undefined
  try {
    const value: unknown = JSON.parse(text)
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? text : undefined
  } catch {
    return undefined
  }
}

const apply = (stored: AppSettings, fields: Fields): AppSettings => ({
  ...stored,
  ...fields,
  v: SETTINGS_VERSION,
})

/** The row holds what `tried` put - whatever order its fields came back in. */
const holds = (row: Row, tried: string): boolean =>
  row.raw !== null &&
  JSON.stringify(parseSettings(row.raw)) === JSON.stringify(parseSettings(tried))

/** `settings`, no field looser than `held` has it. */
const tightened = (settings: AppSettings, held: Fields): AppSettings => {
  const out: Record<string, unknown> = { ...settings }
  for (const k of Object.keys(held) as (keyof AppSettings)[])
    out[k] = (STRICTER[k] as Tighten<unknown>)(out[k], held[k])
  return out as unknown as AppSettings
}

export class PortSettings {
  private readonly backend: PortBackend
  private readonly dbName?: string
  private readonly turn = turns()
  private readonly unwritten?: Unwritten
  /** The row as last read or written here. */
  private row: Row = { raw: null, seq: 0 }
  /** A load has succeeded: what `read` answers is the person's, not the defaults. */
  private loaded = false
  /** Changes made and not yet tried, in the order made. */
  private queued: Change[] = []
  /** What could not be written and may still be. */
  private kept: Kept | undefined
  /** Permissions chosen stricter than what is stored and not written: this page's. */
  private held: Fields = {}
  private last: number | undefined
  private readonly written = new Set<(settings: AppSettings) => void>()
  private readonly failed = new Set<(error: unknown) => void>()

  /**
   * `dbName`: what the tabs share the store under, for the notices and the lock. `unwritten`:
   * where a choice is kept until the store has it (`localStorage`).
   */
  constructor(backend: PortBackend, options: { dbName?: string; unwritten?: EntryStorage } = {}) {
    this.backend = backend
    this.dbName = options.dbName
    if (options.unwritten) this.unwritten = new Unwritten(options.unwritten)
  }

  private async stored(key: 'app' | 'last-backup' | 'previous-window') {
    return asObject(await this.backend.call('kv.get', { ns: NS, key }))
  }

  private async storedRow(): Promise<Row> {
    const row = await this.stored('app')
    return row === null
      ? { raw: null, seq: 0 }
      : { raw: JSON.stringify(unplain(row.json)), seq: Number(row.changeSeq) }
  }

  private tell(error: unknown): void {
    for (const listener of this.failed) listener(error)
  }

  /** A change that will not be written: forgotten, but for what it makes stricter. */
  private drop(values: Fields): void {
    const now = parseSettings(this.row.raw)
    const held = this.held as Record<string, unknown>
    for (const [k, value] of Object.entries(values)) {
      const tighten = STRICTER[k as keyof AppSettings] as Tighten<unknown> | null
      if (!tighten || tighten(now[k as keyof AppSettings], value) === now[k as keyof AppSettings])
        continue
      held[k] = k in held ? tighten(held[k], value) : value
    }
  }

  /** What the row holds now, against the change kept for it. */
  private seen(row: Row): void {
    this.row = row
    const kept = this.kept
    if (!kept) return
    // Written after all (only the answer was lost); or the row is as it was, and it waits.
    const done = holds(row, kept.tried)
    if (!done && row.seq === kept.over) return
    this.kept = undefined
    if (done) return
    this.drop(kept.values)
    this.tell(new Error('a change of the settings was not saved: they have changed since'))
  }

  /**
   * A change that found no row to be made over: dropped. What it chose is the later choice, so an
   * older value kept for the same field does not come back - but for a stricter permission.
   */
  private unmade(values: Fields): void {
    const kept = this.kept?.values as Record<string, unknown> | undefined
    const now = parseSettings(this.row.raw)
    for (const [k, value] of Object.entries(values)) {
      if (!kept || !(k in kept)) continue
      const field = k as keyof AppSettings
      const tighten = STRICTER[field] as Tighten<unknown> | null
      if (tighten && BUDGETED.has(field)) {
        // Limit by limit: the older stricter ones stay, over what is stored; nothing else of it.
        const stays = tighten(now[field], kept[k])
        if (stays === now[field]) delete kept[k]
        else kept[k] = stays
      } else if (!tighten || tighten(kept[k], value) !== kept[k]) delete kept[k]
    }
    this.drop(values)
  }

  private base(): AppSettings {
    const stored = parseSettings(this.row.raw)
    return this.kept ? apply(stored, this.kept.values) : stored
  }

  /** This page's entry in `unwritten`: every field chosen and not stored, and what it held. */
  private note(): void {
    if (!this.unwritten || isFrozen()) return
    let made = this.base()
    const before = [parseSettings(this.row.raw), made]
    const chosen = new Set(Object.keys(this.kept?.values ?? {}))
    for (const change of this.queued) {
      const fields = change(made)
      for (const k of Object.keys(fields)) chosen.add(k)
      made = apply(made, fields)
      before.push(made)
    }
    before.pop()
    const fields = [...(chosen as Set<keyof AppSettings>)].map((k) => [
      k,
      { from: before.map((s) => s[k]), to: made[k] },
    ])
    this.unwritten.note(Object.fromEntries(fields))
  }

  /** What another page chose and did not store, written before the settings are used. */
  private async adopt(): Promise<void> {
    const left = this.unwritten?.others() ?? []
    if (!left.length || isFrozen()) return
    const entries = left.map(([, entry]) => entry)
    if (Object.keys(carried(this.base(), entries)).length)
      this.keep((stored) => carried(stored, entries))
    // This page's entry has it now.
    this.unwritten?.remove(left.map(([key]) => key))
    await this.flush()
  }

  /**
   * Read what is stored; false where it cannot be read, and what is held stays (at first: the
   * defaults). The first read also writes what a page before this one did not (`adopt`).
   */
  async load(): Promise<boolean> {
    const first = !this.loaded
    const read = await this.turn.write(async () => {
      try {
        const row = await this.storedRow()
        const last = Number((await this.stored('last-backup'))?.json)
        this.seen(row)
        // Forward only: a later backup whose time could not be written stays for this visit.
        if (Number.isFinite(last) && last > (this.last ?? 0)) this.last = last
        this.loaded = true
        return true
      } catch {
        return false
      }
    })
    if (read && first) await this.adopt()
    return read
  }

  /**
   * The settings as they are stored, after the changes made so far were written or failed to be:
   * nothing this page holds over them. Undefined where they cannot be read.
   */
  storedSettings(): Promise<AppSettings | undefined> {
    return this.turn.write(async () => {
      try {
        return parseSettings((await this.storedRow()).raw)
      } catch {
        return undefined
      }
    })
  }

  /**
   * What a window of the release before changed under its own key (`text`: what it holds now,
   * null where it has none) since it was last looked at here: what that makes STRICTER is written,
   * nothing looser (`takenOver`). With nothing to compare with - none was noted, or what was is
   * damaged - nothing is taken over, and the text of now is noted. Resolves with the settings as
   * they are then, where something was taken over.
   */
  takeOver(text: string | null): Promise<AppSettings | undefined> {
    return this.turn.write(async () => {
      // No key at all: that window has chosen nothing yet, which is compared with from then on.
      const now = text === null ? '{}' : settingsText(text)
      if (now === undefined) return undefined
      let values: Fields = {}
      let next: AppSettings | undefined
      try {
        await locked(`agent-store:${this.dbName ?? ''}:${NS}`, async () => {
          if (isFrozen()) return
          const before = settingsText((await this.stored('previous-window'))?.json)
          // A key taken away says nothing of what the person wants: the last text stays.
          if (text === null && before !== undefined) return
          this.seen(await this.storedRow())
          const base = this.base()
          if (before !== undefined)
            values = takenOver(base, parseSettings(before), parseSettings(now))
          if (Object.keys(values).length) {
            const tried = JSON.stringify(apply(base, values))
            const json = await encodeStored(JSON.parse(tried))
            const put = asObject(await this.backend.call('kv.put', { ns: NS, key: 'app', json }))
            this.row = { raw: tried, seq: Number(put?.changeSeq) }
            this.kept = undefined
            this.note()
            next = this.read()
            tellStoreSettings(this.dbName)
          }
          // After the settings: a death in between looks again.
          // Where only this fails the next look takes the same again.
          if (before !== now)
            await this.backend
              .call('kv.put', { ns: NS, key: 'previous-window', json: now })
              .catch((error: unknown) => console.warn('[app] settings look not noted', error))
        })
      } catch (error) {
        // Not written: stricter in this page all the same.
        this.drop(values)
        next = this.read()
        this.tell(error)
      }
      return next
    })
  }

  /** The changes made so far are written (or have failed to be). */
  flush(): Promise<void> {
    return this.turn.write(async () => undefined)
  }

  read(): AppSettings {
    const made = this.queued.reduce((now, change) => apply(now, change(now)), this.base())
    const settings = tightened(made, this.held)
    setServers(settings.servers)
    return settings
  }

  private keep(change: Change): void {
    this.queued.push(change)
    this.note()
    void this.turn.write(async () => {
      let attempt: Kept | undefined
      // Out of the queue in the same step its change is stored or kept: read between the two, it
      // would be made twice (a pin toggled back).
      let queued = true
      const taken = () => {
        if (queued) this.queued.shift()
        queued = false
      }
      try {
        await locked(`agent-store:${this.dbName ?? ''}:${NS}`, async () => {
          if (isFrozen()) return
          this.seen(await this.storedRow())
          const base = this.base()
          const fields = change(base)
          const tried = JSON.stringify(apply(base, fields))
          attempt = { values: { ...this.kept?.values, ...fields }, over: this.row.seq, tried }
          try {
            const json = await encodeStored(JSON.parse(tried))
            const put = asObject(await this.backend.call('kv.put', { ns: NS, key: 'app', json }))
            this.row = { raw: tried, seq: Number(put?.changeSeq) }
          } catch (error) {
            // It may be written and only the answer lost: the row says.
            const row = await this.storedRow().catch(() => undefined)
            if (!row || !holds(row, tried)) throw error
            this.row = row
          }
          this.kept = undefined
          taken()
          this.note()
          tellStoreSettings(this.dbName)
        })
      } catch (error) {
        if (attempt) this.kept = attempt
        else {
          const fields = change(this.base())
          taken()
          this.unmade(fields)
        }
        this.tell(error)
      } finally {
        taken()
      }
    })
  }

  /**
   * The whole settings, as a restore writes them. Refused until a load has succeeded: what the
   * caller made them of would be the defaults, and they would go over the person's own.
   */
  write(settings: AppSettings): void {
    if (isFrozen()) return
    if (!this.loaded) throw new Error('the settings have not been read')
    const whole = JSON.parse(JSON.stringify(settings)) as Record<string, unknown>
    this.held = {}
    this.unwritten?.strike(Object.keys(STRICTER))
    // Every field is chosen: the ones it does not have are taken away.
    this.keep((stored) =>
      Object.fromEntries(Object.keys({ ...stored, ...whole }).map((k) => [k, whole[k]])),
    )
  }

  /** As `updateSettings`; a function of a patch is asked again over what is stored. */
  update(patch: SettingsPatch): AppSettings {
    const view = this.read()
    const chosen = Object.keys(typeof patch === 'function' ? patch(view) : patch)
    // A permission held for this visit and chosen again: chosen from what the person saw.
    const saw: Record<string, unknown> = {}
    for (const k of chosen as (keyof AppSettings)[])
      if (k in this.held) {
        saw[k] = view[k]
        delete this.held[k]
      }
    const change: Change = (stored) =>
      typeof patch === 'function' ? patch(tightened(stored, saw as Fields)) : patch
    const now = this.read()
    const fields = change(now)
    const next = apply(now, fields)
    if (!isFrozen()) {
      this.unwritten?.strike(Object.keys(fields))
      this.keep(change)
    }
    setServers(next.servers)
    for (const listener of this.written) listener(next)
    return next
  }

  onWritten(listener: (settings: AppSettings) => void): () => void {
    this.written.add(listener)
    return () => this.written.delete(listener)
  }

  /**
   * A change could not be written, or is now dropped for good: it may hold here for a while, and
   * is lost with the page.
   */
  onFailed(listener: (error: unknown) => void): () => void {
    this.failed.add(listener)
    return () => this.failed.delete(listener)
  }

  /** Another tab changed the settings: `apply` gets them read again. */
  follow(apply: (settings: AppSettings) => void): () => void {
    if (this.dbName === undefined) return () => {}
    return onStoreSettings(this.dbName, () => {
      void this.load().then(() => apply(this.read()))
    })
  }

  readLastBackup(): number | undefined {
    return this.last
  }

  writeLastBackup(at: number): void {
    this.last = at
    void this.turn.write(async () => {
      try {
        await this.backend.call('kv.put', { ns: NS, key: 'last-backup', json: at })
      } catch (error) {
        this.tell(error)
      }
    })
  }
}
