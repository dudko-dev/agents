// Which old stores go where, and in which order; and the versions the old databases are opened at
// (which is how the previous release is shut out of them: see `source.ts`).
//
// The versions are the ones the NEXT release's code opens its own copies of these databases at -
// `DB_VERSION` of the core (`packages/agent-web/src/storage/db.ts`), the chat history's, and the
// app's own - one above what the previous release opens. They live here and nowhere else until the
// release that calls the move (the app switch) changes the opening code to match: a move that bumped
// a database to a version its own app does not open would lock the app out of its keys.
import {
  ChatsHandler,
  FactsHandler,
  LocalSettingsHandler,
  ModelsHandler,
  RunsHandler,
  SessionsHandler,
  VfsFilesHandler,
  type Env,
  type Handler,
} from './handlers.ts'
import { LessonsHandler, SkillsHandler, VoicesHandler } from './handlers-notebook.ts'
import { VectorsHandler, VectorsView } from './handlers-vectors.ts'
import type { OldStore } from './source.ts'

/** The previous release opens these at these versions... */
export const PREVIOUS_VERSIONS = {
  'agent-app': 3,
  'agent-app-files': 3,
  'agent-app-lessons': 3,
  'agent-app-skills': 3,
  'agent-app-chats': 1,
  'agent-app-models': 1,
  'agent-app-memory': 1,
  'agent-app-voices': 1,
  'agent-app-knowledge': 2,
} as const

/** ...and the move opens them at these: the versions of the release that switches to the new store. */
export const OLD_DATABASES: Readonly<Record<keyof typeof PREVIOUS_VERSIONS, number>> = {
  'agent-app': 4,
  'agent-app-files': 4,
  'agent-app-lessons': 4,
  'agent-app-skills': 4,
  'agent-app-chats': 2,
  'agent-app-models': 2,
  'agent-app-memory': 2,
  'agent-app-voices': 2,
  'agent-app-knowledge': 3,
}

/**
 * The stores the move NEVER reads, whatever database they are in: the key of the vault and its
 * encrypted secrets (the provider keys, the MCP headers and OAuth tokens) stay where they are, in
 * use, in `agent-app`. A test holds every step below to this list.
 */
export const NEVER_READ: Readonly<Record<string, readonly string[]>> = {
  'agent-app': ['keys', 'secrets'],
}

/** The pseudo database the localStorage keys are read through. */
export const LOCAL_DATABASE = 'localStorage'

/** A step ready to run: what plans its records, and the old records it reads (null: none there). */
export interface Made {
  handler: Handler
  reader: OldStore | null
}

/** One old store and how it is moved. */
export interface Step {
  /** `<database>.<store>`: what the place, the snapshot and the carried rows are named by. */
  name: string
  database: string
  store: string
  make(env: Env): Made
}

const step = (
  database: string,
  store: string,
  make: (env: Env, name: string, old: OldStore | null) => Handler,
): Step => {
  const name = `${database}.${store}`
  return {
    name,
    database,
    store,
    make: (env) => {
      const reader = env.sources.store(database, store)
      return { handler: make(env, name, reader), reader }
    },
  }
}

/**
 * The steps, in the order they are moved: the chats and the transcripts first (what a person
 * misses most), then the runs, the files, the assistant's notebook, the choices, the search index,
 * and last the settings.
 */
export const STEPS: readonly Step[] = [
  step('agent-app-chats', 'chats', (env, name) => new ChatsHandler(env, name)),
  step('agent-app', 'sessions', (env, name) => new SessionsHandler(env, name)),
  step('agent-app', 'runs', (env, name) => new RunsHandler(env, name)),
  step('agent-app-files', 'files', (env, name) => new VfsFilesHandler(env, name, 'workspace')),
  step('agent-app', 'files', (env, name) => new VfsFilesHandler(env, name, 'core')),
  step('agent-app-skills', 'files', (env, name, old) => new SkillsHandler(env, name, old)),
  step('agent-app-lessons', 'files', (env, name, old) => new LessonsHandler(env, name, old)),
  step('agent-app-memory', 'facts', (env, name) => new FactsHandler(env, name)),
  step('agent-app-models', 'models', (env, name) => new ModelsHandler(env, name)),
  step('agent-app-voices', 'clips', (env, name) => new VoicesHandler(env, name)),
  {
    name: 'agent-app-knowledge.vectors',
    database: 'agent-app-knowledge',
    store: 'vectors',
    // The index's model (`meta`) is read with the vectors, as one more record of this step.
    make: (env) => {
      const view = new VectorsView(
        env.sources.store('agent-app-knowledge', 'meta'),
        env.sources.store('agent-app-knowledge', 'vectors'),
      )
      return { handler: new VectorsHandler(env, 'agent-app-knowledge.vectors', view), reader: view }
    },
  },
  step(LOCAL_DATABASE, 'settings', (env, name) => new LocalSettingsHandler(env, name)),
]
