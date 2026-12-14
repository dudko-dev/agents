// The demo's OAuth client for MCP servers, on the web.
//
// At https://agent.dudko.dev/demo-flutter/ the demo is a client with a fixed identity: its client
// ID is the address of the client ID metadata document (CIMD) the site serves,
// apps/site/public/oauth/client.json, which names this page's `auth.html` among its redirect
// addresses. An authorization server that supports CIMD fetches that document and registers
// nothing; one that does not gets a dynamic registration (DCR), as before.
//
// Anywhere else (`flutter run`, a preview, another host, the other platforms) the redirect is not
// in that document, so the demo registers itself (DCR). The same rule as the web demo's
// apps/demo/src/oauth-client.ts.

const demoClientMetadataUrl = 'https://agent.dudko.dev/oauth/client.json';

/// The one page whose redirect that document lists.
const demoSiteRedirect = 'https://agent.dudko.dev/demo-flutter/auth.html';

/// The CIMD URL for a sign-in that comes back to [redirectUrl], or null when that address is not
/// the one the document lists (compared whole: scheme, host, port, path).
String? demoClientMetadataUrlFor(String redirectUrl) =>
    redirectUrl == demoSiteRedirect ? demoClientMetadataUrl : null;
