// The app's OAuth client for MCP servers: who "AI Agent by dudko.dev" says it is, and where each
// build's sign-in comes back.
//
// On the web, at https://agent.dudko.dev/app-flutter/, the app is a client with a fixed identity
// of its own: its client ID is the address of the client ID metadata document (CIMD) the site
// serves for it, apps/site/public/oauth/app-flutter.json - its name, and this page's `auth.html`
// as its one redirect address. An authorization server that supports CIMD fetches that document
// and registers nothing; one that does not gets a dynamic registration (DCR) with the name and
// metadata below.
//
// The native builds have a document of their own, apps/site/public/oauth/app-flutter-native.json
// (`application_type` "native", the same name), with two redirects - both kinds an authorization
// server can trust, and never a custom scheme (any app may claim one, RFC 8252 section 8.6):
//
// - Linux, Windows and macOS: RFC 8252's LOOPBACK redirect. The authorization page opens in the
//   system browser and comes back to `http://127.0.0.1:<port>/callback`, a one-answer listener of
//   the package's (`McpServers(loopbackSignIn: true)`). The document lists it without a port; the
//   authorization server takes any port there (section 7.3).
// - Android and iOS: an https APP LINK, https://agent.dudko.dev/app-flutter/oauth-native - an
//   Android App Link (verified through the site's /.well-known/assetlinks.json) and an iOS
//   Universal Link (the Associated Domains entitlement and the site's
//   /.well-known/apple-app-site-association). The system sheet closes on exactly that host and
//   path (flutter_web_auth_2's `httpsHost` / `httpsPath`); iOS needs 17.4 for it. Opened in a
//   browser without the app, the page (web/oauth-native.html) says to go back to the app.
// - iOS 16.4 to 17.3 (the system sheet cannot come back to an https address there): the LOOPBACK
//   redirect, as on a desktop, in a sheet INSIDE the app - the package's listener on 127.0.0.1 and
//   a port of its own, the authorization page in an `ASWebAuthenticationSession` that watches for
//   no callback (`lib/sign_in_sheet.dart` and its Swift side in ios/Runner/AppDelegate.swift); the
//   app stays in the foreground under the sheet, the listener takes the answer and the sheet is
//   closed. A version that cannot be read takes the app link, as before.
//
// Anywhere else (`flutter run` on the web, a preview, another host) the redirect is in neither
// document, so the app registers itself (DCR) - under the same name. A server without CIMD gets a
// registration on every platform, as before. The same rule as the web demo's
// apps/demo/src/oauth-client.ts, with documents of the app's own (the demo's oauth/client.json is
// the demo's and Studio's only).

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show mcpHttpsCallbackProblem, mcpOperatingSystemVersion;
import 'package:flutter/foundation.dart' show TargetPlatform;

const appClientMetadataUrl = 'https://agent.dudko.dev/oauth/app-flutter.json';

/// The one page whose redirect that document lists.
const appSiteRedirect = 'https://agent.dudko.dev/app-flutter/auth.html';

/// The native builds' document (Android, iOS, macOS, Linux, Windows).
const appNativeClientMetadataUrl = 'https://agent.dudko.dev/oauth/app-flutter-native.json';

/// The phones' redirect: an https app link of the app's (Android App Link, iOS Universal Link).
const appLinkRedirect = 'https://agent.dudko.dev/app-flutter/oauth-native';

/// The desktops' redirect as it is REGISTERED: the package's loopback listener
/// (`mcpLoopbackRedirectUrl`) without a port - the sign-in itself adds the listener's.
const appLoopbackRedirect = 'http://127.0.0.1/callback';

/// The redirects that document lists, exactly as the app registers them.
const appNativeRedirects = [appLinkRedirect, appLoopbackRedirect];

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

/// How a build signs in to an MCP server: where the sign-in comes back, whether through the
/// loopback listener, and whether its page opens in a sheet inside the app (iOS before 17.4)
/// rather than the system browser.
typedef AppMcpSignIn = ({String redirect, bool loopback, bool sheet});

/// The sign-in of the build on [platform] ([web]: the page at [base], its `auth.html`).
/// [osVersion] is the running system's (`Platform.operatingSystemVersion`): an iPhone or iPad whose
/// system sheet cannot come back to an https app link (`mcpHttpsCallbackProblem`, before iOS 17.4)
/// signs in through the loopback listener in a sheet of the app's.
AppMcpSignIn appMcpSignInFor({
  required bool web,
  required TargetPlatform platform,
  Uri? base,
  String Function() osVersion = mcpOperatingSystemVersion,
}) {
  if (web) {
    final u = (base ?? Uri.base).resolve('auth.html');
    final redirect = Uri(
      scheme: u.scheme,
      host: u.host,
      port: u.hasPort ? u.port : null,
      path: u.path,
    ).toString();
    return (redirect: redirect, loopback: false, sheet: false);
  }
  return switch (platform) {
    TargetPlatform.iOS when mcpHttpsCallbackProblem(platform, osVersion()) != null => (
      redirect: appLoopbackRedirect,
      loopback: true,
      sheet: true,
    ),
    TargetPlatform.android ||
    TargetPlatform.iOS => (redirect: appLinkRedirect, loopback: false, sheet: false),
    TargetPlatform.linux ||
    TargetPlatform.windows ||
    TargetPlatform.macOS ||
    TargetPlatform.fuchsia => (redirect: appLoopbackRedirect, loopback: true, sheet: false),
  };
}
