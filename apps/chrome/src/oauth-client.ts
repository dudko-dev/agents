/**
 * Who the extension is to an MCP server's authorization server.
 *
 * The published extension (the Chrome Web Store item below, the id in its listing's address and
 * in `.github/workflows/publish-chrome.yml`) signs in as its own client ID metadata document
 * (CIMD): `https://agent.dudko.dev/oauth/chrome.json`, served by the site (`apps/site/public/`),
 * whose one redirect URI is that id's chromiumapp.org address. An authorization server that takes
 * such documents reads it and registers nothing; one that does not is asked for a dynamic
 * registration instead (the core's `registration: 'auto'`).
 *
 * The document is named ONLY when the redirect the extension sends is exactly the one it lists.
 * Any other build - an unpacked copy, a fork, another store's id - has another id, so another
 * chromiumapp.org address: it registers itself, and is never sent with a document that names an
 * address it cannot receive. Chrome gives a chromiumapp.org address to the extension of that id
 * alone (`chrome.identity.launchWebAuthFlow`), so no other app can take the answer.
 */

/** The path of the MCP sign-in's redirect URI: `https://<id>.chromiumapp.org/mcp`. */
export const OAUTH_REDIRECT_PATH = 'mcp'

/** The Chrome Web Store item of "Agent by dudko.dev" (its listing's address). */
export const STORE_EXTENSION_ID = 'jkkejkcocnbfmijgepkmophoamgkngll'

/** The published extension's redirect URI: what `chrome.identity.getRedirectURL('mcp')` gives it. */
export const STORE_REDIRECT_URL = `https://${STORE_EXTENSION_ID}.chromiumapp.org/${OAUTH_REDIRECT_PATH}`

/** The extension's client ID metadata document (its address is its client ID). */
export const CHROME_CLIENT_METADATA_URL = 'https://agent.dudko.dev/oauth/chrome.json'

/**
 * The document for the redirect URI this build sends, or none (a dynamic registration): the
 * published id's address, compared whole - no prefix, no case folding, nothing after it.
 */
export const clientMetadataUrlFor = (redirectUrl: string): string | undefined =>
  redirectUrl === STORE_REDIRECT_URL ? CHROME_CLIENT_METADATA_URL : undefined
