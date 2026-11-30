/**
 * The "Always allow" the person gave MCP Apps' tools on this page (the React package's
 * `useAgent` `appToolGrants`: the core's `appGrantKey`s - opaque here - for the page's life, a
 * reload forgets them). The app's own set rather than the package's, so that it can be forgotten:
 * the core lets an app's grant answer an 'ask' rule, and a grant given BEFORE the person set a
 * tool to "Always ask" answered the mode's question, not theirs. So when a tool is set to "Always
 * ask" - here or in another tab - every app grant of the page goes (`McpManager`, `newlyAsked`):
 * an app asks again for what it was allowed, never the reverse. A module of its own, light: the
 * chat imports it before the MCP manager's chunk is loaded.
 */
export const APP_TOOL_GRANTS = new Set<string>()

/** Forget every app's "Always allow" of this page. */
export const forgetAppGrants = (): void => APP_TOOL_GRANTS.clear()
