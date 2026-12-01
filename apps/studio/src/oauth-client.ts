// The Studio's OAuth client for MCP servers that ask for one. On https://agent.dudko.dev it signs in
// as the site's client ID metadata document (apps/site/public/oauth/client.json, which lists
// https://agent.dudko.dev/studio/ among its redirect addresses: the hooks send the person back to
// this page). Anywhere else (a preview, `vite dev`, the browser tests) the page's address is not in
// that document, so the Studio registers itself (DCR).
export const STUDIO_CLIENT_METADATA_URL = 'https://agent.dudko.dev/oauth/client.json'
const SITE_ORIGIN = 'https://agent.dudko.dev'

export const studioClientMetadataUrl = (
  where: { origin: string } | undefined = globalThis.location,
): string | undefined => (where?.origin === SITE_ORIGIN ? STUDIO_CLIENT_METADATA_URL : undefined)
