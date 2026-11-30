import { isFrozen } from '../state/other-tabs.ts'
import { SHARED_KEYS, onOtherTabChange, storageKey } from '../storage.ts'
import { parseRecords, type McpServerRecord } from './servers.ts'

/**
 * Where the list of a person's MCP servers is kept: `localStorage` (names, addresses, header
 * NAMES - nothing secret: `servers.ts`). The connector (the core's `./mcp`, the MCP SDK) is a
 * chunk loaded only when there is a server here or the MCP settings are opened.
 */
const KEY = storageKey(SHARED_KEYS.mcp)

export const readRecords = (): McpServerRecord[] => {
  try {
    return parseRecords(localStorage.getItem(KEY))
  } catch {
    return []
  }
}

/**
 * Store the list - whole or not at all (`setItem` writes the value or throws). True when it was
 * stored; false when this tab may not write any more (frozen) or the browser refused it (its
 * storage for the site full - `QuotaExceededError` -, or none in a private window): the stored
 * list is then the one before, and a caller that must not lose the change says so
 * (`McpManager.commit`).
 */
export const writeRecords = (records: McpServerRecord[]): boolean => {
  // This tab is going away (the device wiped or restored): nothing of its list comes back.
  if (isFrozen()) return false
  try {
    localStorage.setItem(KEY, JSON.stringify(records))
    return true
  } catch {
    return false
  }
}

/** Whether there is anything to connect (decides if the connector's chunk is loaded at all). */
export const hasServers = (): boolean => readRecords().some((r) => r.enabled)

/**
 * Another tab changed the list (added, removed, switched a server): `listener` is told, and reads
 * it again with `readRecords` - checked as any read (`parseRecords`). No header value is in the
 * list or the event: they stay in the vault.
 */
export const onRecordsChange = (listener: () => void): (() => void) =>
  onOtherTabChange('mcp', listener)
