import { useEffect, useState, useSyncExternalStore } from 'react'
import type { McpManager, McpSnapshot } from './manager.ts'
import { hasServers, onRecordsChange } from './records.ts'

const EMPTY: McpSnapshot = { servers: [], elicitations: [], tools: {}, rules: {}, version: 0 }
const noSubscription = () => () => {}

let loading: Promise<McpManager> | undefined

/**
 * The manager, with the connector behind it (the core's `./mcp` and the MCP SDK): a chunk of its
 * own, fetched only here - when a server is in the list, or the MCP settings are opened.
 */
export const loadMcpManager = (): Promise<McpManager> => {
  loading ??= import('./manager.ts')
    .then((m) => {
      const manager = m.getMcpManager()
      void manager.start()
      return manager
    })
    .catch((err: unknown) => {
      // A chunk that failed to load once is tried again the next time it is wanted.
      loading = undefined
      throw err
    })
  return loading
}

/**
 * The person's MCP servers, live - once `wanted` (there is a server to connect, or the settings
 * that list them are open). Until then, and where the chunk cannot be loaded: no servers, no
 * tools, and nothing fetched.
 */
export const useMcp = (
  wanted: boolean,
): { manager: McpManager | undefined; state: McpSnapshot; failed: boolean } => {
  const [manager, setManager] = useState<McpManager | undefined>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!wanted || manager) return
    let active = true
    void loadMcpManager().then(
      (m) => active && setManager(m),
      () => active && setFailed(true),
    )
    return () => {
      active = false
    }
  }, [wanted, manager])
  const state = useSyncExternalStore(
    manager ? manager.subscribe : noSubscription,
    manager ? manager.getSnapshot : () => EMPTY,
  )
  return { manager, state, failed }
}

/**
 * Whether there is a server to connect - and so whether the connector is loaded at all: read
 * again when another tab changes the list (one added there is connected here too).
 */
export const useHasServers = (): boolean => useSyncExternalStore(onRecordsChange, hasServers)
