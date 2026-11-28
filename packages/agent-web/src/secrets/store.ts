import { postStorageChangeFrom } from '../sync/notices.js'
import { currentTab, type Tab } from '../sync/tab.js'
import { IndexedDBVault, type VaultOptions } from './vault.js'

/**
 * The seam the provider registry uses to fetch API keys at model-build time.
 * Swap in any backend: the encrypted vault (default), an in-memory map (tests /
 * SSR), or a `fetch` to your own short-lived-token endpoint.
 */
export interface CredentialStore {
  getApiKey(ref: string): Promise<string | undefined>
  setApiKey(ref: string, key: string): Promise<void>
  deleteApiKey(ref: string): Promise<void>
}

/**
 * Default CredentialStore: encrypted, IndexedDB-backed (see IndexedDBVault). Every tab of the
 * origin shares it: a key stored or removed tells the other tabs that SOMETHING changed (a
 * `credentials` notice: no ref, never a key - see `onStorageChange`).
 */
export class VaultCredentialStore implements CredentialStore {
  /** The database the vault lives in, and the name its change notices go out under. */
  readonly dbName: string
  private readonly vault: IndexedDBVault
  private readonly tab: Tab

  constructor(opts: VaultOptions = {}) {
    this.dbName = opts.dbName ?? 'agent-web'
    this.vault = new IndexedDBVault({ ...opts, dbName: this.dbName })
    this.tab = currentTab()
  }

  getApiKey(ref: string): Promise<string | undefined> {
    return this.vault.getSecret(ref)
  }
  async setApiKey(ref: string, key: string): Promise<void> {
    await this.vault.setSecret(ref, key)
    postStorageChangeFrom(this.tab, this.dbName, { kind: 'credentials', op: 'put' })
  }
  async deleteApiKey(ref: string): Promise<void> {
    await this.vault.deleteSecret(ref)
    postStorageChangeFrom(this.tab, this.dbName, { kind: 'credentials', op: 'delete' })
  }
}

/** Non-persistent CredentialStore for tests / SSR / ephemeral sessions. */
export class MemoryCredentialStore implements CredentialStore {
  private readonly map = new Map<string, string>()

  constructor(initial?: Record<string, string>) {
    if (initial) for (const [k, v] of Object.entries(initial)) this.map.set(k, v)
  }

  async getApiKey(ref: string): Promise<string | undefined> {
    return this.map.get(ref)
  }
  async setApiKey(ref: string, key: string): Promise<void> {
    this.map.set(ref, key)
  }
  async deleteApiKey(ref: string): Promise<void> {
    this.map.delete(ref)
  }
}
