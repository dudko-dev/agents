// The settings and the time of the last backup on the storage ports: what `state/settings.ts` and
// `backup/app-io.ts` keep in localStorage, as `kv` namespace `settings`, keys `app` and
// `last-backup` (where the move puts them). The settings are read with no wait, as before: `load`
// once, then `read` answers what is held. A change is held at once and written after; what is
// written is the change made over what is stored THEN, so another tab's choice is not undone.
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

export class PortSettings {
  private readonly backend: PortBackend
  private readonly dbName?: string
  private readonly turn = turns()
  /** The stored settings as last known, as the text `parseSettings` reads (null: none). */
  private raw: string | null = null
  private last: number | undefined
  /** Changes held and not yet written. */
  private pending = 0
  private readonly written = new Set<(settings: AppSettings) => void>()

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

  /** Read what is stored. Where it cannot be read, what is held stays (at first: the defaults). */
  load(): Promise<void> {
    return this.turn.write(async () => {
      try {
        const raw = await this.text()
        const last = Number(await this.stored('last-backup'))
        if (this.pending > 0) return
        this.raw = raw
        this.last = Number.isFinite(last) && last > 0 ? last : undefined
      } catch {
        /* as before: the choice lasts for this visit */
      }
    })
  }

  /** The changes made so far are written (or have failed to be). */
  flush(): Promise<void> {
    return this.turn.write(async () => undefined)
  }

  read(): AppSettings {
    const settings = parseSettings(this.raw)
    setServers(settings.servers)
    return settings
  }

  private keep(change: (stored: AppSettings) => AppSettings): void {
    this.pending += 1
    void this.turn.write(async () => {
      try {
        await locked(`agent-store:${this.dbName ?? ''}:${NS}`, async () => {
          if (isFrozen()) return
          const next = JSON.stringify(change(parseSettings(await this.text())))
          const json = await encodeStored(JSON.parse(next))
          await this.backend.call('kv.put', { ns: NS, key: 'app', json })
          // With nothing held behind it, what was written is what is stored.
          if (this.pending === 1) this.raw = next
          tellStoreSettings(this.dbName)
        })
      } catch {
        /* as before: the choice lasts for this visit */
      } finally {
        this.pending -= 1
      }
    })
  }

  write(settings: AppSettings): void {
    if (isFrozen()) return
    this.raw = JSON.stringify(settings)
    this.keep(() => settings)
  }

  /** As `updateSettings`; a function of a patch is asked again over what is stored. */
  update(patch: SettingsPatch): AppSettings {
    const change = (stored: AppSettings): AppSettings => ({
      ...stored,
      ...(typeof patch === 'function' ? patch(stored) : patch),
      v: SETTINGS_VERSION,
    })
    const next = change(this.read())
    if (!isFrozen()) {
      this.raw = JSON.stringify(next)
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
      } catch {
        /* not remembered */
      }
    })
  }
}
