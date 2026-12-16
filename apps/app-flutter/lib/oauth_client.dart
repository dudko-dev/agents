// The app's OAuth client for MCP servers: who "AI Agent by dudko.dev" says it is.
//
// On the web, at https://agent.dudko.dev/app-flutter/, the app is a client with a fixed identity
// of its own: its client ID is the address of the client ID metadata document (CIMD) the site
// serves for it, apps/site/public/oauth/app-flutter.json - its name, and this page's `auth.html`
// as its one redirect address. An authorization server that supports CIMD fetches that document
// and registers nothing; one that does not gets a dynamic registration (DCR) with the name and
// metadata below.
//
// Anywhere else (`flutter run`, a preview, another host, the other platforms) the redirect is not
// in that document, so the app registers itself (DCR) - under the same name. The same rule as the
// web demo's apps/demo/src/oauth-client.ts, with a document of the app's own (the demo's
// oauth/client.json is the demo's and Studio's only).

const appClientMetadataUrl = 'https://agent.dudko.dev/oauth/app-flutter.json';

/// The one page whose redirect that document lists.
const appSiteRedirect = 'https://agent.dudko.dev/app-flutter/auth.html';

/// The app's name to MCP servers: the DCR `client_name` and the MCP `clientInfo.name` (the
/// document's `client_name` says the same).
const appClientName = 'AI Agent by dudko.dev';

/// The rest of a dynamic registration's metadata: the document's `client_uri` and `logo_uri`.
const appClientMetadata = <String, Object?>{
  'client_uri': 'https://agent.dudko.dev/app-flutter/',
  'logo_uri': 'https://agent.dudko.dev/apple-touch-icon.png',
};

/// The CIMD URL for a sign-in that comes back to [redirectUrl], or null when that address is not
/// the one the document lists (compared whole: scheme, host, port, path).
String? appClientMetadataUrlFor(String redirectUrl) =>
    redirectUrl == appSiteRedirect ? appClientMetadataUrl : null;
