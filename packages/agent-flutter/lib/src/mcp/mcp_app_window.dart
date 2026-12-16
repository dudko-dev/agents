// An MCP App in a WINDOW of its own: the surface of Linux and Windows, which have no web view that
// Flutter can embed. `desktop_webview_window` (Apache-2.0; WebKitGTK on Linux, WebView2 on
// Windows) opens a native browser window per app; this file is everything that decides about it,
// in pure Dart over a seam (`McpAppNativeWindow`), so that a test drives it without a window.
//
// The window's TOP document must be on the host's page origin (`pageOrigin`), as the WebView's
// page is on Android / iOS / macOS (there `loadHtmlString(baseUrl:)`): the sandbox page binds only
// to an ancestor on an allowed host origin, and its `frame-ancestors` holds every ancestor to them.
// The plugin loads URLs only, so the window is sent to ONE address on that origin
// (`mcpAppWindowUrl`: `<pageOrigin>/mcp-app-window`, which the site does not serve) and a script
// that runs when that document is created, before a byte of it is parsed
// (`mcpAppWindowStartScript`), replaces it - in the top frame, at that exact address, and nowhere
// else - with the page the WebView gets elsewhere (`buildMcpAppWindowPage`: its policy first, the
// web's shell as the `srcdoc` of one `allow-scripts allow-same-origin` frame, the proxy's exact URL
// its only `frame-src`) and a relay over the plugin's bridge instead of a WebView channel.
//
// The guards, each with a test in `test/mcp_app_window_test.dart`:
// - the address: https (or http on loopback) on the page origin exactly, nothing else opened;
// - the start script: once per window - `document.open()` makes a new document, and WebKitGTK
//   runs the script again for it (`mcpAppWindowStarted`);
// - the navigation: the window goes to that address ONCE; after it only the loads of the page's
//   own frames (WebKitGTK asks for a frame's navigation too, without saying which frame): the
//   shell's `about:srcdoc`, a fresh frame's `about:blank`, the proxy's exact URL - every other
//   navigation (a reload, a link, a script) is refused (`McpAppWindowGate.allow`);
// - the messages: only the bridge's `mcpApp` channel, only from the page origin
//   (`McpAppWindowGate.accepts`); the relay's reading is the WebView's (`readRelayMessage`);
// - the posts: to the proxy at an exact origin (never `*`), and to the page only while it is on
//   the page origin (the bridge's `targetOrigin`);
// - the window: no navigation or reload buttons, camera and microphone denied (WebView2; WebKitGTK
//   denies a permission nobody handles), closed with the frame; closed by the person, the app
//   stops (`McpAppWindowSurface.ended`).
//
// A "yes" to an app is still an `ArmedButton` in the chat's window: the app's window is another
// native window, and a press reaches whichever window is on top at that point - an app cannot be
// over the button and let the press through.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';

import 'mcp_app.dart';
import 'mcp_app_surface.dart';

/// The bridge's channel name of the relay (both ways).
const mcpAppWindowChannel = 'mcpApp';

/// The path the window is sent to on the page origin (replaced before it is parsed).
const mcpAppWindowPath = '/mcp-app-window';

/// The window's size, in logical pixels.
const mcpAppWindowWidth = 960;
const mcpAppWindowHeight = 720;

final _loopbackOrigin = RegExp(r'^http://(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$');
final _httpsOrigin = RegExp(
  r'^https://[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$',
);

/// The one address a window is sent to, on [pageOrigin] (an origin exactly: https, or http on
/// loopback), or null when [pageOrigin] is not one.
String? mcpAppWindowUrl(String? pageOrigin) {
  if (pageOrigin == null) return null;
  if (!_httpsOrigin.hasMatch(pageOrigin) && !_loopbackOrigin.hasMatch(pageOrigin)) return null;
  return '$pageOrigin$mcpAppWindowPath';
}

/// The relay of the window's page: every message to Dart over the plugin's bridge (whether its
/// source is the proxy's window, its origin, its data as JSON; the shell's load; a press inside
/// the app - the window's focus moving into the shell's frame), and the bridge's `mcpApp` events
/// (`{m, o}`) posted to the proxy at the exact origin `o`. It runs nothing it is sent.
const mcpAppWindowRelay =
    '(function(){var f=document.getElementById("shell"),b=window.desktopWebview;if(!b)return;'
    'function send(v){b.postMessage("$mcpAppWindowChannel",JSON.stringify(v))}'
    'function proxy(){try{return f.contentWindow&&f.contentWindow.frames[0]||null}catch(e){return null}}'
    "addEventListener('message',function(e){var p=proxy(),d;try{d=JSON.stringify(e.data)}catch(x){return}"
    "if(d===undefined)d='null';send({p:!!p&&e.source===p,o:String(e.origin),d:d})});"
    'f.addEventListener("load",function(){send({loaded:true})});'
    'addEventListener("blur",function(){setTimeout(function(){if(document.activeElement===f)send({pressed:true})},0)});'
    'b.addEventListener("$mcpAppWindowChannel",function(v){var p=proxy();'
    "if(p&&v&&typeof v.o==='string'&&v.o!=='*')p.postMessage(v.m,v.o)})})()";

/// The window's page: the WebView's (`buildMcpAppHostPage`: its policy first, the shell in one
/// sandboxed frame) with [title] and the window's relay.
String buildMcpAppWindowPage(String shell, String proxyUrl, String title) =>
    '<!doctype html><html><head>${cspMetaTag(mcpAppHostPageCsp(proxyUrl))}'
    '<meta name="viewport" content="width=device-width,initial-scale=1">'
    '<title>${escapeAttribute(title)}</title>'
    '<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}'
    'iframe{display:block;border:0;width:100%;height:100%}</style></head><body>'
    '<iframe id="shell" sandbox="$mcpAppSandboxFrameTokens" referrerpolicy="no-referrer" '
    'srcdoc="${escapeAttribute(shell)}"></iframe>'
    '<script>$mcpAppWindowRelay</script></body></html>';

/// The script the window runs when a document is created: in the TOP frame of the document at
/// [url] exactly, the document is replaced with [page] before any of it is parsed (so nothing the
/// server sent runs); anywhere else - a frame, another address - it does nothing. Once per window:
/// `document.open()` makes a new document in the same window, for which the engine runs this
/// script again (WebKitGTK does) - that run, and any later one, leaves the page alone.
String mcpAppWindowStartScript(String url, String page) =>
    '(function(){try{if(window.top!==window||location.href!==${_js(url)})return}catch(e){return}'
    'if(window.$mcpAppWindowStarted)return;'
    "try{Object.defineProperty(window,'$mcpAppWindowStarted',{value:true})}catch(e){return}"
    'document.open();document.write(${_js(page)});document.close()})()';

/// The window's mark that its page was written (see [mcpAppWindowStartScript]).
const mcpAppWindowStarted = '__mcpAppWindowStarted';

/// A JavaScript string literal that is also safe inside an HTML `<script>`.
String _js(String s) =>
    jsonEncode(s).replaceAll('<', r'<').replaceAll('>', r'>').replaceAll('&', r'&');

/// What the window may do: go to [url] once, and hear the relay from [origin] only.
class McpAppWindowGate {
  McpAppWindowGate({required this.url, required this.origin, required this.proxyUrl});
  final String url;
  final String origin;

  /// The sandbox page the shell frames (its exact URL, a query of the shell's own after it).
  final String proxyUrl;
  bool _went = false;

  /// A navigation of the window, as the engine asks for it (WebKitGTK asks for a frame's too, and
  /// says not which frame): first [url] only, and only once - the window's page; after it only
  /// what the page's frames load - the shell (`about:srcdoc`, a fresh frame's `about:blank`) and
  /// the sandbox page at [proxyUrl]. Nothing else, ever: the page navigates nowhere, and its
  /// frames have no `allow-top-navigation`.
  bool allow(String to) {
    if (!_went) {
      if (to != url) return false;
      _went = true;
      return true;
    }
    return to == 'about:srcdoc' ||
        to == 'about:blank' ||
        to == proxyUrl ||
        to.startsWith('$proxyUrl?');
  }

  /// A bridge message: only the relay's channel, only from the page origin.
  bool accepts(String name, String from) => name == mcpAppWindowChannel && from == origin;
}

/// What the window's relay said (null: not one of its messages).
({bool loaded, bool pressed, McpAppSurfaceMessage? message})? readWindowRelayMessage(Object? raw) {
  if (raw is! String) return null;
  Object? m;
  try {
    m = jsonDecode(raw);
  } catch (_) {
    return null;
  }
  if (m is Map && m['pressed'] == true) return (loaded: false, pressed: true, message: null);
  final read = readRelayMessage(raw);
  if (read == null) return null;
  return (loaded: read.loaded, pressed: false, message: read.message);
}

/// A native browser window as the surface uses it (`desktop_webview_window`'s `Webview`; a fake in
/// the tests).
abstract class McpAppNativeWindow {
  /// Run [javaScript] whenever a document is created (before the page's own scripts).
  Future<void> addStartScript(String javaScript);

  /// Decide every top-level navigation (false cancels it).
  Future<void> setNavigationDecider(bool Function(String url) decide);

  /// Messages of the bridge: their name, data and the sending document's origin.
  void onMessage(void Function(String name, Object? data, String origin) handler);

  /// Deliver [data] to the page's `name` listeners while it is on [targetOrigin].
  Future<void> post(String name, Object? data, {required String targetOrigin});

  Future<void> launch(String url);

  /// Completes once the window has closed (by the person or by [close]).
  Future<void> get closed;
  Future<void> close();
}

/// Opens a window titled [title].
typedef McpAppWindowOpener = Future<McpAppNativeWindow> Function({required String title});

/// How a window's app ended: the person closed the window, or it could not be opened.
enum McpAppWindowEnd { closed, failed }

/// The surface of Linux and Windows: the app in a window of its own. [build] draws nothing (the
/// frame says where the app is), [ended] says when the window went away.
class McpAppWindowSurface implements McpAppSurface {
  McpAppWindowSurface(this._open);
  final McpAppWindowOpener _open;

  final _messages = StreamController<McpAppSurfaceMessage>.broadcast();
  final _loaded = StreamController<void>.broadcast();
  final _pressed = StreamController<void>.broadcast();
  final _ended = Completer<McpAppWindowEnd>();
  McpAppNativeWindow? _window;
  McpAppWindowGate? _gate;
  bool _disposed = false;

  /// The window's title (the frame sets it before [load]).
  String title = '';

  @override
  Stream<McpAppSurfaceMessage> get messages => _messages.stream;
  @override
  Stream<void> get loaded => _loaded.stream;
  @override
  Stream<void> get pressed => _pressed.stream;

  /// Completes when the window closed or could not be opened - never after [dispose].
  Future<McpAppWindowEnd> get ended => _ended.future;

  void _end(McpAppWindowEnd how) {
    if (!_disposed && !_ended.isCompleted) _ended.complete(how);
  }

  @override
  Future<void> load({required String shell, required String proxyUrl, String? pageOrigin}) async {
    final url = mcpAppWindowUrl(pageOrigin);
    if (url == null) return _end(McpAppWindowEnd.failed);
    final gate = McpAppWindowGate(url: url, origin: pageOrigin!, proxyUrl: proxyUrl);
    _gate = gate;
    final McpAppNativeWindow w;
    try {
      w = await _open(title: title);
    } catch (_) {
      return _end(McpAppWindowEnd.failed);
    }
    if (_disposed) {
      unawaited(w.close().catchError((_) {}));
      return;
    }
    _window = w;
    unawaited(w.closed.then((_) => _end(McpAppWindowEnd.closed), onError: (_) {}));
    w.onMessage((name, data, origin) {
      if (_disposed || !gate.accepts(name, origin)) return;
      final read = readWindowRelayMessage(data);
      if (read == null) return;
      if (read.loaded) {
        _loaded.add(null);
      } else if (read.pressed) {
        _pressed.add(null);
      } else if (read.message != null) {
        _messages.add(read.message!);
      }
    });
    try {
      await w.setNavigationDecider(gate.allow);
      await w.addStartScript(
        mcpAppWindowStartScript(url, buildMcpAppWindowPage(shell, proxyUrl, title)),
      );
      if (_disposed) return;
      await w.launch(url);
    } catch (_) {
      unawaited(w.close().catchError((_) {}));
      _end(McpAppWindowEnd.failed);
    }
  }

  @override
  void post(Object? message, String targetOrigin) {
    final w = _window;
    final gate = _gate;
    if (w == null || gate == null || _disposed || targetOrigin == '*') return;
    unawaited(
      w
          .post(mcpAppWindowChannel, {'m': message, 'o': targetOrigin}, targetOrigin: gate.origin)
          .catchError((_) {}),
    );
  }

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    final w = _window;
    if (w != null) unawaited(w.close().catchError((_) {}));
    _messages.close();
    _loaded.close();
    _pressed.close();
  }
}
