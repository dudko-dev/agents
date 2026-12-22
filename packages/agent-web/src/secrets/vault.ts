import type { IDBPDatabase } from 'idb'
import { SECRETS_STORE, withAgentWebDB } from '../storage/db.js'
import { decryptJSON, encryptJSON, vaultKeyOf, type EncryptedBlob } from './crypto.js'

export interface VaultOptions {
  /** Database name, forwarded to the shared IDB owner (default 'agent-web'). */
  dbName?: string
  /** The schema version to open the database at (see `AgentWebDBOptions.version`). */
  version?: number
  /** Told when an upgrade is held back (see `AgentWebDBOptions.onBlocked`). */
  onBlocked?: () => void
}

/**
 * Encrypted key/value secret store backed by IndexedDB. Values are encrypted at
 * rest with the non-extractable AES-GCM vault key (see crypto.ts).
 *
 * ── THREAT MODEL (read before shipping any app-owned key to a browser) ──
 * This vault PROTECTS secrets **at rest** — an IndexedDB / disk dump yields
 * only ciphertext — and against **casual DevTools inspection** — no plaintext
 * key is stored, and the AES key cannot be exported even by in-page script.
 *
 * It does **NOT** defend against **active XSS on your origin**: any script that
 * already runs on the page can call `getSecret()`, or use the live `CryptoKey`
 * to decrypt. Browser storage is not a secrets manager.
 *
 * Therefore this vault is for the **end user's OWN key on their OWN device**
 * (bring-your-own-key). A shared, app-owned key must NEVER reach the client —
 * put it behind a server proxy (`ProviderModelSpec.baseURL`) or the Vercel AI
 * Gateway instead.
 */
export class IndexedDBVault {
  private readonly dbName?: string
  private readonly version?: number
  private readonly onBlocked?: () => void

  constructor(opts: VaultOptions = {}) {
    this.dbName = opts.dbName
    this.version = opts.version
    this.onBlocked = opts.onBlocked
  }

  /** One operation on the database (`withAgentWebDB`). */
  private use<T>(f: (db: IDBPDatabase) => Promise<T>): Promise<T> {
    const { dbName, version, onBlocked } = this
    return withAgentWebDB({ dbName, version, onBlocked }, f)
  }

  /** Encrypt and store a secret string under `id`. */
  async setSecret(id: string, value: string): Promise<void> {
    // ONE connection for the key and the write: the secret is written under the key of the very
    // database it lands in. A database deleted by another tab while this encrypts closes this
    // connection, and the write then fails (the browser's InvalidStateError) - never a secret in
    // the new database under a key it does not hold. The next call opens the new one.
    await this.use(async (db) => {
      const blob = await encryptJSON(await vaultKeyOf(db), value)
      await db.put(SECRETS_STORE, blob, id)
    })
  }

  /** Fetch and decrypt a secret, or undefined if absent. */
  async getSecret(id: string): Promise<string | undefined> {
    return this.use(async (db) => {
      const blob = (await db.get(SECRETS_STORE, id)) as EncryptedBlob | undefined
      if (!blob) return undefined
      return decryptJSON<string>(await vaultKeyOf(db), blob)
    })
  }

  async deleteSecret(id: string): Promise<void> {
    await this.use((db) => db.delete(SECRETS_STORE, id))
  }

  async listSecretIds(): Promise<string[]> {
    return this.use(async (db) => (await db.getAllKeys(SECRETS_STORE)).map(String))
  }
}
