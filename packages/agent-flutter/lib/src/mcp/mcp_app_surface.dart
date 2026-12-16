// Where an MCP App's shell is drawn. The shell (`buildMcpAppSandboxShell`: no script, one frame of
// the sandbox page, `frame-src` pinned to its exact URL) is the same document the web frames:
//
// - on the web, an `<iframe sandbox="allow-scripts allow-same-origin" srcdoc=shell>` in the page
//   (`HtmlElementView`), the page's `message` events read with `event.source` and `event.origin`;
// - on Android, iOS and macOS, a WebView (`webview_flutter`) whose page - given the host's
//   `pageOrigin` - holds that same `<iframe>` and a relay that hands each message to Dart with
//   whether it came from the proxy's window and from which origin, and posts to the proxy to an
//   exact origin. Navigation of the WebView's page itself is refused after it loaded;
// - on Linux and Windows, which have no web view Flutter can embed, a WINDOW of its own per app
//   (`desktop_webview_window`: WebKitGTK, WebView2) whose top document, on the host's
//   `pageOrigin`, is the same page with the relay over the plugin's bridge (`mcp_app_window.dart`).
//   The frame in the chat says where the app is.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';

import 'mcp_app.dart';
import 'mcp_app_surface_io.dart' if (dart.library.js_interop) 'mcp_app_surface_web.dart' as impl;

/// One message that reached the page: whether its source is the proxy's window, its origin, data.
class McpAppSurfaceMessage {
  const McpAppSurfaceMessage({required this.fromProxy, required this.origin, required this.data});
  final bool fromProxy;
  final String origin;
  final Object? data;
}

/// A drawn shell.
abstract class McpAppSurface {
  /// Draw [shell] for a page on [pageOrigin]; [proxyUrl] is the one frame it may hold.
  Future<void> load({required String shell, required String proxyUrl, String? pageOrigin});

  /// Post to the proxy's window, to [targetOrigin] (never `*`).
  void post(Object? message, String targetOrigin);

  /// The messages that reach the page.
  Stream<McpAppSurfaceMessage> get messages;

  /// The shell (and the proxy in it) finished loading, or failed.
  Stream<void> get loaded;

  /// The person pressed inside the drawn app (a pointer down on it).
  Stream<void> get pressed;

  /// The view.
  Widget build(BuildContext context);
  void dispose();
}

/// Makes the surface of this platform, or null where none exists.
typedef McpAppSurfaceFactory = McpAppSurface? Function();

/// The surface of this platform: an `<iframe>` on the web, a WebView on Android / iOS / macOS, a
/// window of its own on Linux / Windows (`McpAppWindowSurface`), none elsewhere.
McpAppSurface? createMcpAppSurface() => impl.createPlatformSurface();

/// Whether this platform can draw an MCP App at all (the web, Android, iOS, macOS, Linux, Windows):
/// what `McpAppHost.supported` answers by default.
bool mcpAppSurfaceSupported() => impl.platformSurfaceSupported();

/// The page's own origin on the web; null on a device (the host gives one: `McpAppHost.pageOrigin`).
String? platformPageOrigin() => impl.platformPageOrigin();

/// The relay of the WebView's page: every message to Dart (its source the proxy's window or not,
/// its origin, its data as JSON), and `__ddPost(message, origin)` to the proxy at an exact origin.
/// It runs nothing it is sent and reads nothing else.
const mcpAppHostRelay =
    '(function(){var f=document.getElementById("shell");'
    'function proxy(){try{return f.contentWindow&&f.contentWindow.frames[0]||null}catch(e){return null}}'
    "addEventListener('message',function(e){var p=proxy(),d;try{d=JSON.stringify(e.data)}catch(x){return}"
    "if(d===undefined)d='null';"
    'DudkoMcpApp.postMessage(JSON.stringify({p:!!p&&e.source===p,o:String(e.origin),d:d}))});'
    'f.addEventListener("load",function(){DudkoMcpApp.postMessage(JSON.stringify({loaded:true}))});'
    "window.__ddPost=function(m,o){var p=proxy();if(p&&typeof o==='string'&&o!=='*')p.postMessage(m,o)}})()";

/// The policy of the page around the shell (the WebView's, the window's): inline script for the
/// relay only, frames from the proxy's exact URL, nothing else.
String mcpAppHostPageCsp(String proxyUrl) => [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'frame-src $proxyUrl',
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

/// The WebView's page: its policy first ([mcpAppHostPageCsp]), the shell as the `srcdoc` of one
/// `allow-scripts allow-same-origin` frame (the web's page → shell → proxy, the same tokens), then
/// the relay.
String buildMcpAppHostPage(String shell, String proxyUrl) =>
    '<!doctype html><html><head>${cspMetaTag(mcpAppHostPageCsp(proxyUrl))}'
    '<meta name="viewport" content="width=device-width,initial-scale=1">'
    '<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}'
    'iframe{display:block;border:0;width:100%;height:100%}</style></head><body>'
    '<iframe id="shell" sandbox="$mcpAppSandboxFrameTokens" referrerpolicy="no-referrer" '
    'srcdoc="${escapeAttribute(shell)}"></iframe>'
    '<script>$mcpAppHostRelay</script></body></html>';

/// What the relay hands Dart, read (null: not one of its messages).
({bool loaded, McpAppSurfaceMessage? message})? readRelayMessage(String raw) {
  Object? m;
  try {
    m = jsonDecode(raw);
  } catch (_) {
    return null;
  }
  if (m is! Map) return null;
  if (m['loaded'] == true) return (loaded: true, message: null);
  if (m['o'] is! String || m['d'] is! String) return null;
  Object? data;
  try {
    data = jsonDecode(m['d'] as String);
  } catch (_) {
    return null;
  }
  return (
    loaded: false,
    message: McpAppSurfaceMessage(fromProxy: m['p'] == true, origin: m['o'] as String, data: data),
  );
}
