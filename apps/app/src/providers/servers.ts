import { SERVER_ID, serverIdOf, type ServerProviderId } from './types.ts'

/**
 * The person's own OpenAI-compatible servers ("Your server", the `local` kind): several, each a
 * provider of its own (`local:<id>`). What is known of each WITHOUT decrypting anything is this
 * list - its id and the name the person gave it -, kept in the settings (`settings.servers`: in a
 * backup and followed across tabs like any setting). Its address, key and the rest of its form are
 * its credential in the vault, under `app:local:<id>`, like any provider's key.
 *
 * The registry's names follow the settings: every read of them sets this list (`readSettings`),
 * so `PROVIDERS['local:<id>'].label` is the server's name wherever a provider's name is shown.
 */
export interface ServerEntry {
  /** `SERVER_ID`: the provider is `local:<id>`. */
  id: string
  /** The person's name for it ("Ollama on the desk", "Pictures"): plain text, shown as is. */
  name: string
  /**
   * Which of the models it lists the app may use (`models/in-use.ts`). Absent: the person has
   * chosen nothing - every one is used while the list is short, only their own picks once it is
   * long (a gateway lists thousands, most of which it cannot serve).
   */
  models?: ModelUse
}

/** The person's choice of a server's models. */
export type ModelUse =
  | { use: 'all' }
  /**
   * What is switched on: whole groups (an id's text before its first "/"; '' is the ids without
   * one) with every model in them - those the server adds later too -, single models of other
   * groups, less the single models switched off in a group that is on.
   */
  | { use: 'selected'; groups: string[]; models: string[]; except: string[] }

/** The most entries a choice keeps of a kind (a listing keeps 5000 models at most). */
const MAX_USE_ENTRIES = 5000

/** A stored choice, checked; anything else reads as nothing chosen. */
export const parseModelUse = (value: unknown): ModelUse | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { use, groups, models, except } = value as Record<string, unknown>
  if (use === 'all') return { use }
  if (use !== 'selected') return undefined
  const texts = (list: unknown): string[] =>
    Array.isArray(list)
      ? [
          ...new Set(list.filter((x): x is string => typeof x === 'string' && x.length <= 200)),
        ].slice(0, MAX_USE_ENTRIES)
      : []
  return {
    use,
    groups: texts(groups),
    models: texts(models).filter(Boolean),
    except: texts(except).filter(Boolean),
  }
}

/** At most this many servers (each is a row, a section of every picker and an agent profile). */
export const MAX_SERVERS = 12

/** The longest name a server may have. */
export const MAX_SERVER_NAME = 40

/** A name as kept: one line, trimmed, within `MAX_SERVER_NAME`; empty when nothing is left. */
export const cleanServerName = (value: string): string =>
  // eslint-disable-next-line no-control-regex
  value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, MAX_SERVER_NAME)
    .trim()

/** The stored list, checked: an entry that does not fit is left out, an id only once. */
export const parseServers = (value: unknown): ServerEntry[] => {
  if (!Array.isArray(value)) return []
  const out: ServerEntry[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const { id, name, models } = raw as Record<string, unknown>
    if (typeof id !== 'string' || !SERVER_ID.test(id) || out.some((s) => s.id === id)) continue
    const clean = typeof name === 'string' ? cleanServerName(name) : ''
    const use = parseModelUse(models)
    out.push({ id, name: clean || id, ...(use ? { models: use } : {}) })
    if (out.length >= MAX_SERVERS) break
  }
  return out
}

/** A new server's id: random, never one of `taken`. */
export const newServerId = (taken: readonly string[] = []): string => {
  for (;;) {
    const bytes = new Uint8Array(6)
    globalThis.crypto.getRandomValues(bytes)
    const id = [...bytes].map((b) => (b % 36).toString(36)).join('')
    if (!taken.includes(id) && id !== MIGRATED_SERVER_ID && id !== MIGRATED_VOICE_ID) return id
  }
}

/**
 * The ids an install from before several servers gets (`state/servers-migrate.ts`): its one
 * server, and - when it had "Speech on another server" - that address as a server of its own.
 * Fixed, so two tabs that move the same install at once write the same thing.
 */
export const MIGRATED_SERVER_ID = 'main'
export const MIGRATED_VOICE_ID = 'voice'

let entries: readonly ServerEntry[] = []
/** The kind's name in the UI's language ("Your server"), set by the i18n provider. */
let kindName = 'Your server'

/** The servers as the settings say now (`readSettings` sets them). */
export const setServers = (list: readonly ServerEntry[]): void => {
  entries = list
}
export const serverEntries = (): readonly ServerEntry[] => entries

export const setServerKindName = (name: string): void => {
  kindName = name
}
export const serverKindName = (): string => kindName

/**
 * A server's name: the person's, else - a server the list does not name (its settings not
 * restored with its key) - the kind's name with its id, so two are never shown alike.
 */
export const serverName = (provider: ServerProviderId): string => {
  const id = serverIdOf(provider)
  return entries.find((s) => s.id === id)?.name ?? `${kindName} (${id})`
}

/** Where a server is in the person's list (an unnamed one after every named one). */
export const serverRank = (provider: ServerProviderId): number => {
  const at = entries.findIndex((s) => s.id === serverIdOf(provider))
  return at < 0 ? entries.length : at
}
