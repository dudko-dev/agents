// The `./secrets` entry: the vault and the credential stores WITHOUT the agent. The main entry
// carries the whole agent (`ai`, `zod`, the prompts and schemas at module scope): a page that
// only stores or lists the user's keys - an onboarding screen, a settings form, the first script
// of an app - imports them from here and loads `idb` and these files only
// (`tests/secrets-entry.test.ts` checks the built graph). The same classes as the main entry's:
// in an ESM build both import one chunk, so one connection cache and one key per database.
export { IndexedDBVault } from './vault.js'
export type { VaultOptions } from './vault.js'
export { VaultCredentialStore, MemoryCredentialStore } from './store.js'
export type { CredentialStore } from './store.js'
export { getOrCreateVaultKey, encryptJSON, decryptJSON } from './crypto.js'
export type { EncryptedBlob } from './crypto.js'
export { findSecret } from './scan.js'
