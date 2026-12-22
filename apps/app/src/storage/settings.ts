// The settings and the time of the last backup on the storage ports: what `state/settings.ts` and
// `backup/app-io.ts` keep in localStorage, as `kv` namespace `settings`, keys `app` and
// `last-backup` (where the move puts them). The settings are read with no wait, as before: `load`
// once, then `read` answers what is held. A change is held at once and written after; what is
// written is the change made over what is stored THEN, so another tab's choice is not undone.
//
// A change that could not be written stays: it is laid over whatever is read later and goes with
// the next write that succeeds - a stricter permission is not loosened because a write failed
// (`onFailed` tells the app). A single value (a switch, a mode) chosen elsewhere since wins over
// it, as any later choice does.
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

const NS = 'settings'

type Change = (stored: AppSettings) => AppSettings

/** A change that could not be written. */
interface Unwritten {
  change: Change
  /**
   * What was stored when it failed - where that could not be read, what is read first - and what
   * it would have stored.
   */
  over?: AppSettings
  tried: string
  /** Single values chosen elsewhere since: theirs now. */
  lost: Set<string>
}

const fields = (a: AppSettings, b: AppSettings) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])] as (keyof AppSettings)[]

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** `change` over `base`, but for what was chosen elsewhere since. */
const laid = (base: AppSettings, { change, lost }: Unwritten): AppSettings => {
  const next = change(base)
  const out: Record<string, unknown> = { ...base }
  for (const k of fields(base, next)) if (!lost.has(k) && !same(base[k], next[k])) out[k] = next[k]
  return out as unknown as AppSettings
}

export class PortSettings {
  private readonly backend: PortBackend
  private readonly dbName?: string
  private readonly turn = turns()
  /** The stored settings as last known, as the text `parseSettings` reads (null: none). */
  private raw: string | null = null
  /** A load has succeeded: what `read` answers is the person's, not the defaults. */
  private loaded = false
  /** Changes made and not yet written, and those that failed to be, in the order made. */
  private queued: Change[] = []
  private unwritten: Unwritten[] = []
  private last: number | undefined
  private lastPending = 0
  private readonly written = new Set<(settings: AppSettings) => void>()
  private readonly failed = new Set<(error: unknown) => void>()

  /** `dbName`: what the tabs share the store under, for the notices and the lock. */
  constructor(backend: PortBackend, options: { dbName?: string } = {}) {
    this.backend = backend
    this.dbName = options.dbName
  }

  private async stored(key: 'app' | 'last-backup'): Promise<unknown> {
    const row = asObject(await this.backend.call('kv.get', { ns: NS, key }))
    return row === null ? undefined : unplain(row.json)
  }

  private async text(): Promise<string | null> {
    const json = await this.stored('app')
    return json === undefined ? null : JSON.stringify(json)
  }

  /** What the store holds now (`raw`), against the changes it does not have. */
  private seen(raw: string | null): void {
    this.raw = raw
    // A write whose answer was lost did arrive, with those before it.
    if (raw !== null)
      this.unwritten.splice(0, this.unwritten.map((u) => u.tried).lastIndexOf(raw) + 1)
    if (this.unwritten.length === 0) return
    const now = parseSettings(raw)
    for (const u of this.unwritten) {
      const over = (u.over ??= now)
      const { lost } = u
      for (const k of fields(over, now))
        if (typeof (now[k] ?? over[k]) !== 'object' && !same(over[k], now[k])) lost.add(k)
    }
  }

  private base(): AppSettings {
    return this.unwritten.reduce(laid, parseSettings(this.raw))
  }

  /**
   * Read what is stored; false where it cannot be read, and what is held stays (at first: the
   * defaults).
   */
  load(): Promise<boolean> {
    return this.turn.write(async () => {
      try {
        const raw = await this.text()
        const last = Number(await this.stored('last-backup'))
        this.seen(raw)
        // One being written is newer than what was read.
        if (this.lastPending === 0) this.last = Number.isFinite(last) && last > 0 ? last : undefined
        this.loaded = true
        return true
      } catch {
        return false
      }
    })
  }

  /** The changes made so far are written (or have failed to be). */
  flush(): Promise<void> {
    return this.turn.write(async () => undefined)
  }

  read(): AppSettings {
    const settings = this.queued.reduce((now, change) => change(now), this.base())
    setServers(settings.servers)
    return settings
  }

  private keep(change: Change): void {
    this.queued.push(change)
    void this.turn.write(async () => {
      let tried = ''
      let over: AppSettings | undefined
      // Out of the queue in the same step its change is stored: read between the two, it would be
      // made twice (a pin toggled back).
      let written = false
      try {
        await locked(`agent-store:${this.dbName ?? ''}:${NS}`, async () => {
          if (isFrozen()) return
          this.seen(await this.text())
          over = parseSettings(this.raw)
          tried = JSON.stringify(change(this.base()))
          const json = await encodeStored(JSON.parse(tried))
          await this.backend.call('kv.put', { ns: NS, key: 'app', json })
          this.raw = tried
          this.unwritten = []
          this.queued.shift()
          written = true
          tellStoreSettings(this.dbName)
        })
      } catch (error) {
        this.unwritten.push({ change, over, tried, lost: new Set() })
        for (const listener of this.failed) listener(error)
      } finally {
        if (!written) this.queued.shift()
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
    const whole = JSON.stringify(settings)
    this.keep(() => JSON.parse(whole) as AppSettings)
  }

  /** As `updateSettings`; a function of a patch is asked again over what is stored. */
  update(patch: SettingsPatch): AppSettings {
    const change = (stored: AppSettings): AppSettings => ({
      ...stored,
      ...(typeof patch === 'function' ? patch(stored) : patch),
      v: SETTINGS_VERSION,
    })
    const next = change(this.read())
    if (!isFrozen()) this.keep(change)
    setServers(next.servers)
    for (const listener of this.written) listener(next)
    return next
  }

  onWritten(listener: (settings: AppSettings) => void): () => void {
    this.written.add(listener)
    return () => this.written.delete(listener)
  }

  /** A change could not be written: it holds here, and is lost with the page. */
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
    this.lastPending += 1
    void this.turn.write(async () => {
      try {
        await this.backend.call('kv.put', { ns: NS, key: 'last-backup', json: at })
      } catch (error) {
        for (const listener of this.failed) listener(error)
      } finally {
        this.lastPending -= 1
      }
    })
  }
}
