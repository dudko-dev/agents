// MCP Apps in the app (a server's apps, each switched on per server - off by default): where they
// run and the host the chat draws them with. ALWAYS on an origin of their own, the same page as
// the web app's (`apps/app/src/mcp/app-sandbox.ts`): the sandbox page of `apps/app-sandbox`, a
// Worker on workers.dev - another site than agent.dudko.dev - which lets only its allowed hosts
// (`ALLOWED_HOST_ORIGINS` in its `wrangler.jsonc`) hand it an app. On the web the frame's page is
// the app's own page (agent.dudko.dev/app-flutter/); on a device the frame's page is given the
// site's origin, one of those hosts: the WebView's page on Android / iOS / macOS, the top document
// of the app's own window on Linux / Windows (`dudko_agent_flutter`'s `McpAppWindowSurface`).
// `test/mcp_apps_test.dart` holds both addresses to the web app's and to the sandbox's hosts.
//
// Which builds have them is `distribution.dart`'s: every build. A store build (Android, iOS,
// macOS) starts with the setting off; Linux and Windows are not store builds: on by default as in
// every other build. Everywhere each server's apps stay off until the person turns them on.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

import 'distribution.dart';

/// The sandbox page's origin (the web app's `APP_SANDBOX_ORIGIN`).
const appSandboxOrigin = 'https://agent-demo-apps.dudko.workers.dev';

/// The sandbox page (`/sandbox/v1/<policy>`).
const appSandboxUrl = '$appSandboxOrigin/sandbox/v1';

/// The origin of the frame's page on a device: the site, an allowed host of the sandbox page.
const appDevicePageOrigin = 'https://agent.dudko.dev';

/// How long the sandbox page may take to answer (the web app's `timeoutMs`).
const appSandboxTimeoutMs = 8000;

/// [McpServers]' `appsSupported` in build [d]: a build without MCP Apps ([Distribution.mcpApps]
/// false - none today) never declares them to a server (false); otherwise the platform decides
/// (null: a WebView on Android / iOS / macOS, a window per app on Linux / Windows).
bool? appMcpAppsSupported(Distribution d) => d.mcpApps ? null : false;

/// The chat's host of MCP Apps for [controller]: its consent gate for an app's tool calls and its
/// model for an app's sampling (both asked of the person first), links opened by [openUrl] on
/// the person's press. Files are not offered (no `ui/download-file`).
McpAppHost appMcpAppHost({
  required McpServers servers,
  required LocalAgentController controller,
  required AppLinkOpener openUrl,
}) => McpAppHost(
  connectionOf: servers.appsOf,
  connections: servers,
  approve: controller.approveAppToolCall,
  sampler: controller.sampleForApp,
  openUrl: openUrl,
  sandboxUrl: appSandboxUrl,
  pageOrigin: kIsWeb ? null : appDevicePageOrigin,
  sandboxTimeoutMs: appSandboxTimeoutMs,
);
