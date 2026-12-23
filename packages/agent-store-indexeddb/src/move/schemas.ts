// The object stores of the old databases, as the app's code opens them.
import type { PREVIOUS_VERSIONS } from './plan.ts'

/** An object store of an old database: its key path, and an index named as the field it is on. */
export interface OldStoreShape {
  keyPath?: string
  index?: string
}

/** The layout the core opens its databases with (`packages/agent-web/src/storage/db.ts`). */
const CORE: Readonly<Record<string, OldStoreShape>> = {
  keys: {},
  secrets: {},
  sessions: {},
  files: {},
  runs: {},
}

/**
 * The object stores the code of the app opens each of its old databases with. The move makes the
 * ones a database it raises lacks - all of them in a database it has to create: code that opens a
 * database at the version it is already at gets no upgrade to make them in, so the keys of a new
 * install (`agent-app`), and every old database a failed move left to work on, need them made here.
 */
export const OLD_SCHEMAS: Readonly<
  Record<keyof typeof PREVIOUS_VERSIONS, Readonly<Record<string, OldStoreShape>>>
> = {
  'agent-app': CORE,
  'agent-app-files': CORE,
  'agent-app-lessons': CORE,
  'agent-app-skills': CORE,
  'agent-app-chats': { chats: { keyPath: 'id' } },
  'agent-app-models': { models: { keyPath: 'provider' } },
  'agent-app-memory': { facts: { keyPath: 'id' } },
  'agent-app-voices': { clips: { keyPath: 'name' } },
  'agent-app-knowledge': {
    meta: {},
    docs: { keyPath: 'key' },
    chunks: { keyPath: 'id', index: 'doc' },
    vectors: { keyPath: 'id', index: 'doc' },
  },
}
