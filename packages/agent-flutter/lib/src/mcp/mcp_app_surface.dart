// Where an MCP App's shell is drawn. The shell (`buildMcpAppSandboxShell`: no script, one frame of
// the sandbox page, `frame-src` pinned to its exact URL) is the same document the web frames:
//
// - on the web, an `<iframe sandbox="allow-scripts allow-same-origin" srcdoc=shell>` in the page
//   (`HtmlElementView`), the page's `message` events read with `event.source` and `event.origin`;
// - on Android, iOS and macOS, a WebView (`webview_flutter`) whose page - given the host's
//   `pageOrigin` - holds that same `<iframe>` and a relay that hands each message to Dart with
//   whether it came from the proxy's window and from which origin, and posts to the proxy to an
//   exact origin. The WebView's JavaScript channel is open to every frame of the page, the app's
//   among them, so the relay signs what it sends with a key only the page's own script holds
//   ([McpAppRelay]); anything else on the channel is dropped. Navigation of the WebView's page
//   itself is refused after it loaded;
// - on Linux and Windows, which have no web view Flutter can embed, a WINDOW of its own per app
//   (`desktop_webview_window`: WebKitGTK, WebView2) whose top document, on the host's
//   `pageOrigin`, is the same page with the relay over the plugin's bridge (`mcp_app_window.dart`).
//   The frame in the chat says where the app is.
import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/widgets.dart';

import 'mcp_app.dart';
import 'mcp_app_surface_io.dart' if (dart.library.js_interop) 'mcp_app_surface_web.dart' as impl;

/// One message that reached the page: whether its source is the proxy's window, its origin, data,
/// and whether the page had the person's transient activation when it arrived ([activated]).
class McpAppSurfaceMessage {
  const McpAppSurfaceMessage({
    required this.fromProxy,
    required this.origin,
    required this.data,
    this.activated = false,
  });
  final bool fromProxy;
  final String origin;
  final Object? data;

  /// The WebView's page (OUR top document, not the app's) had transient user activation when the
  /// message reached it: `navigator.userActivation.isActive`, read by the relay outside the
  /// message's data. A click inside the app's cross-origin frame activates every ANCESTOR
  /// document, whatever its origin (HTML: "activation notification"), so this is the person's
  /// press where Flutter never sees one - on macOS the WebView is a native view that gets the
  /// mouse directly, and the `Listener` around it hears nothing. Never from the app's data, nor
  /// from a frame that writes to the channel itself: only what carries the page's key is read.
  final bool activated;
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
/// its origin, its data as JSON, whether this page had the person's transient activation at that
/// moment - `navigator.userActivation.isActive`, false where the engine has no
/// `navigator.userActivation`), and `__ddPost(message, origin)` to the proxy at an exact origin.
/// Each with the key its `<script>` element was given (`data-key`), which no frame of another
/// origin can read. It runs nothing it is sent and reads nothing else.
const mcpAppHostRelay =
    '(function(){var f=document.getElementById("shell"),s=document.currentScript,'
    'k=s&&s.getAttribute("data-key")||"";'
    'function proxy(){try{return f.contentWindow&&f.contentWindow.frames[0]||null}catch(e){return null}}'
    'function active(){try{var u=navigator.userActivation;return !!u&&u.isActive===true}'
    'catch(e){return false}}'
    "addEventListener('message',function(e){var p=proxy(),d;try{d=JSON.stringify(e.data)}catch(x){return}"
    "if(d===undefined)d='null';"
    'DudkoMcpApp.postMessage(JSON.stringify({k:k,p:!!p&&e.source===p,o:String(e.origin),d:d,'
    'u:active()}))});'
    'f.addEventListener("load",function(){'
    'DudkoMcpApp.postMessage(JSON.stringify({k:k,loaded:true}))});'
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
/// the relay, with the [key] it signs its messages with.
String buildMcpAppHostPage(String shell, String proxyUrl, {String key = ''}) =>
    '<!doctype html><html><head>${cspMetaTag(mcpAppHostPageCsp(proxyUrl))}'
    '<meta name="viewport" content="width=device-width,initial-scale=1">'
    '<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}'
    'iframe{display:block;border:0;width:100%;height:100%}</style></head><body>'
    '<iframe id="shell" sandbox="$mcpAppSandboxFrameTokens" referrerpolicy="no-referrer" '
    'srcdoc="${escapeAttribute(shell)}"></iframe>'
    '<script${key.isEmpty ? '' : ' data-key="${escapeAttribute(key)}"'}>'
    '$mcpAppHostRelay</script></body></html>';

/// The WebView page's relay as one surface holds it: the page with a key of its own, and what
/// comes in on the channel read with that key.
class McpAppRelay {
  McpAppRelay() : key = _newKey();

  final String key;

  static String _newKey() {
    final random = Random.secure();
    return [
      for (var i = 0; i < 16; i++) random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ].join();
  }

  /// The page to load ([buildMcpAppHostPage]).
  String page(String shell, String proxyUrl) => buildMcpAppHostPage(shell, proxyUrl, key: key);

  /// A message of the channel: null when the relay did not send it.
  ({bool loaded, McpAppSurfaceMessage? message})? read(String raw) =>
      readRelayMessage(raw, key: key);
}

/// What the relay hands Dart, read (null: not one of its messages). Only the relay's own fields
/// count: `p`, `o`, `d` and `u` (the page's activation) - the app's message is the string `d`.
/// With [key], only a message that carries it (`k`) is the relay's: every frame of a WebView's
/// page can write to its channel.
({bool loaded, McpAppSurfaceMessage? message})? readRelayMessage(String raw, {String? key}) {
  Object? m;
  try {
    m = jsonDecode(raw);
  } catch (_) {
    return null;
  }
  if (m is! Map) return null;
  if (key != null && m['k'] != key) return null;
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
    message: McpAppSurfaceMessage(
      fromProxy: m['p'] == true,
      origin: m['o'] as String,
      data: data,
      // The relay's own field, beside the data: an app's message is inside `d` (a JSON string),
      // so nothing it sends can set this.
      activated: m['u'] == true,
    ),
  );
}
