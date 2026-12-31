import {
  createWebSearchTool,
  WEB_SEARCH_TOOL,
  type AgentToolSet,
  type CredentialStore,
  type IEgressPolicy,
  type IEgressSiteHeaders,
  type ISearchConfig,
} from '@dudko.dev/agent-web'

/** What a run gets of the web: the parts of its config, and the tools beside the run's own. */
export interface WebRun {
  config: { egress?: IEgressPolicy; search?: ISearchConfig; credentials?: CredentialStore }
  tools: AgentToolSet
}

export const webRun = ({
  hosts,
  deny,
  searching,
  onAllowHost,
  siteHeaders,
}: {
  /**
   * The hosts `web_fetch` reads without asking, another public https site asked about in the chat;
   * empty: any public host, each request asked as a write is. Undefined: no `web_fetch`.
   */
  hosts: readonly string[] | undefined
  /** "Always" on a site the chat asked about: the host, for the app to keep. */
  onAllowHost?: ((host: string, from?: { sessionId?: string }) => void) | undefined
  /** The sites with access set up (`state/site-keys.ts`): of no use without `hosts`. */
  siteHeaders?: readonly IEgressSiteHeaders[] | undefined
  /** Hosts no request of the run's goes to (the Chrome extension's sites set to Deny). */
  deny?: readonly string[] | undefined
  /** `searchConfig`'s result; undefined: web search is off. */
  searching: { search: ISearchConfig; credentials?: CredentialStore } | undefined
}): WebRun => {
  if (!hosts) {
    if (!searching) return { config: {}, tools: {} }
    const { search, credentials } = searching
    return { config: { search, ...(credentials ? { credentials } : {}) }, tools: {} }
  }
  const denied = deny?.length ? { deny: [...deny] } : {}
  // `ask` means nothing to the core under an empty list ("Any"). A site with access set up is
  // allowed by that alone, and stays out of the list; the search below never gets one.
  const config = {
    egress: {
      allow: [...hosts],
      ask: true,
      ...(onAllowHost ? { onAllowHost } : {}),
      ...(siteHeaders?.length ? { siteHeaders: [...siteHeaders] } : {}),
      ...denied,
    },
  }
  if (!searching) return { config, tools: {} }
  // The core keeps of a search's results only what the run's `egress` may fetch: under a short
  // list of hosts to READ, a search would find next to nothing. The two are separate switches, so
  // the search is mounted beside `web_fetch` with a policy of its own: results on any public
  // site, the denied hosts still left out.
  return {
    config,
    tools: {
      [WEB_SEARCH_TOOL]: createWebSearchTool({
        search: searching.search,
        egress: { protocols: ['https', 'http'], ...denied },
        ...(searching.credentials ? { credentials: searching.credentials } : {}),
      }),
    },
  }
}
