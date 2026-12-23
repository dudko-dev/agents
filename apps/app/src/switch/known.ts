// The version a build with the storage switch knows each database at: what the move raises the
// old ones to, and the two of the storage ports. One found above it is a newer build's.
import { SCHEMA_VERSION } from '@dudko.dev/agent-store-indexeddb'
import { OLD_DATABASES } from '@dudko.dev/agent-store-indexeddb/move'
import { BUILT_IN_VERSIONS, OPEN_AT, STORAGE } from '../storage.ts'

export const KNOWN_VERSIONS: Readonly<Record<string, number>> = Object.freeze({
  ...BUILT_IN_VERSIONS,
  ...OLD_DATABASES,
  [STORAGE.store]: SCHEMA_VERSION,
  [STORAGE.search]: OPEN_AT.knowledge,
})
