import type * as Core from '@dudko.dev/agent-web'

/** The core's module (`@dudko.dev/agent-web`), as `loadAgentCore` resolves it. */
export type AgentCoreModule = typeof Core

let loading: Promise<AgentCoreModule> | undefined
let loaded: AgentCoreModule | undefined

/**
 * The core, imported on the first call (a dynamic `import()`, the same module every time): what
 * this package uses of the core at run time goes through here, never through a static import. A
 * bundler then leaves the core - the AI SDK, zod, the providers - out of the page's first chunk,
 * and a chat whose agent is on a server (`createRemoteAgentController`) never loads it at all.
 * A failed import is tried again on the next call.
 */
export const loadAgentCore = (): Promise<AgentCoreModule> => {
  if (!loading) {
    const next = import('@dudko.dev/agent-web').then((core) => (loaded = core))
    loading = next
    next.catch(() => {
      if (loading === next) loading = undefined
    })
  }
  return loading
}

/** The core if `loadAgentCore` has already resolved, else `undefined` (nothing is imported). */
export const agentCoreIfLoaded = (): AgentCoreModule | undefined => loaded
