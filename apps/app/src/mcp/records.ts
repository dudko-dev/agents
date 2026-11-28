import { storageKey } from '../storage.ts'
import { parseRecords, type McpServerRecord } from './servers.ts'

/**
 * Where the list of a person's MCP servers is kept: `localStorage` (names, addresses, header
 * NAMES - nothing secret: `servers.ts`). The connector (the core's `./mcp`, the MCP SDK) is a
 * chunk loaded only when there is a server here or the MCP settings are opened.
 */
const KEY = storageKey('mcp-servers')

export const readRecords = (): McpServerRecord[] => {
  try {
    return parseRecords(localStorage.getItem(KEY))
  } catch {
    return []
  }
}

export const writeRecords = (records: McpServerRecord[]): void => {
  try {
    localStorage.setItem(KEY, JSON.stringify(records))
  } catch {
    /* private mode: the list lasts for this visit */
  }
}

/** Whether there is anything to connect (decides if the connector's chunk is loaded at all). */
export const hasServers = (): boolean => readRecords().some((r) => r.enabled)
