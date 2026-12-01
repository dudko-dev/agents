/**
 * Which pages the agent may never act on. Pure: no `chrome.*`, no clock - the service worker and
 * the tests call it alike.
 *
 * An action (open, close, focus, move) never targets:
 *  - anything that is not a web page over http(s): `chrome://`, `chrome-extension://` (this
 *    extension's own pages and every other extension's), `edge://`, `about:`, `devtools://`,
 *    `view-source:`, `file:`, `data:`, `javascript:`, `blob:`, `filesystem:`, …;
 *  - the extension stores (Chrome Web Store, Edge Add-ons): a page there installs code;
 *  - a tab whose address is not known (no `url`, no `pendingUrl`): unknown = protected.
 *
 * Listing them is fine - the model may see that they exist - but each one is marked `protected`.
 */

/** Hosts whose pages install extensions or themes. Compared exactly, after lower-casing. */
const STORE_HOSTS = new Set(['chromewebstore.google.com', 'microsoftedge.microsoft.com'])

/** The old Web Store lived under a path of chrome.google.com. */
const STORE_PATHS: Record<string, RegExp> = { 'chrome.google.com': /^\/webstore(?:\/|$)/i }

/** Why an address is off limits, or `undefined` when an action may target it. */
export const protectedReason = (address: string | undefined): string | undefined => {
  if (!address) return 'the address of this tab is not known'
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return 'not a valid address'
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    return `a ${url.protocol} page (browser, extension and local pages are off limits)`
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (STORE_HOSTS.has(host) || STORE_PATHS[host]?.test(url.pathname))
    return 'an extension store page'
  // Credentials in a URL are refused too: a model could smuggle a password into an address.
  if (url.username || url.password) return 'an address with a user name or password in it'
  return undefined
}

export const isProtectedUrl = (address: string | undefined): boolean =>
  protectedReason(address) !== undefined

/**
 * Why a tab is off limits: what it shows AND what it is loading are both judged (a tab on a web
 * page that is navigating to `chrome://settings` is already that page for our purposes).
 */
export const tabProtectedReason = (tab: {
  url?: string
  pendingUrl?: string
}): string | undefined =>
  protectedReason(tab.url ?? tab.pendingUrl) ??
  (tab.pendingUrl !== undefined ? protectedReason(tab.pendingUrl) : undefined)
