// The app's OAuth client for MCP servers: who "AI Agent by dudko.dev" says it is.
//
// On the web, at https://agent.dudko.dev/app-flutter/, the app is a client with a fixed identity
// of its own: its client ID is the address of the client ID metadata document (CIMD) the site
// serves for it, apps/site/public/oauth/app-flutter.json - its name, and this page's `auth.html`
// as its one redirect address. An authorization server that supports CIMD fetches that document
// and registers nothing; one that does not gets a dynamic registration (DCR) with the name and
// metadata below.
//
// On Android, iOS, macOS, Linux and Windows the sign-in comes back to the app's own scheme,
// `dudkoagent://oauth` (lib/main.dart; flutter_web_auth_2 on every one of them - a desktop's web
// view catches that address too, no loopback listener). That redirect has a document of its own,
// apps/site/public/oauth/app-flutter-native.json (`application_type` "native", the same name):
// an authorization server that offers CIMD and no registration endpoint is signed in to with it.
//
// Anywhere else (`flutter run` on the web, a preview, another host) the redirect is in neither
// document, so the app registers itself (DCR) - under the same name. A server without CIMD gets a
// registration on every platform, as before. The same rule as the web demo's
// apps/demo/src/oauth-client.ts, with documents of the app's own (the demo's oauth/client.json is
// the demo's and Studio's only).

const appClientMetadataUrl = 'https://agent.dudko.dev/oauth/app-flutter.json';

/// The one page whose redirect that document lists.
const appSiteRedirect = 'https://agent.dudko.dev/app-flutter/auth.html';

/// The native builds' document (Android, iOS, macOS, Linux, Windows).
const appNativeClientMetadataUrl = 'https://agent.dudko.dev/oauth/app-flutter-native.json';

/// The redirects that document lists: the app's own scheme, exactly as lib/main.dart sends it.
const appNativeRedirects = ['dudkoagent://oauth'];

/// The app's name to MCP servers: the DCR `client_name` and the MCP `clientInfo.name` (the
/// document's `client_name` says the same).
const appClientName = 'AI Agent by dudko.dev';

/// The rest of a dynamic registration's metadata: the document's `client_uri` and `logo_uri`.
const appClientMetadata = <String, Object?>{
  'client_uri': 'https://agent.dudko.dev/app-flutter/',
  'logo_uri': 'https://agent.dudko.dev/apple-touch-icon.png',
};

/// The CIMD URL for a sign-in that comes back to [redirectUrl], or null when that address is not
/// one a document lists (compared whole, as a string: scheme, host, port, path, query).
String? appClientMetadataUrlFor(String redirectUrl) {
  if (redirectUrl == appSiteRedirect) return appClientMetadataUrl;
  if (appNativeRedirects.contains(redirectUrl)) return appNativeClientMetadataUrl;
  return null;
}
