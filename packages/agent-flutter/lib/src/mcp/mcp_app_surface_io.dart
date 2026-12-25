// The MCP App surface on a device: a WebView (`webview_flutter`: Android, iOS, macOS) whose page is
// `buildMcpAppHostPage` - the shell in one frame and the relay; on Linux and Windows a window of
// its own (`desktop_webview_window`, `McpAppWindowSurface`: `mcp_app_window.dart` decides, this
// file only opens the plugin's window).
import 'dart:async';
import 'dart:convert';
import 'dart:io' show Directory, Platform;

import 'package:desktop_webview_window/desktop_webview_window.dart' as dww;
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:path_provider/path_provider.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'mcp_app_surface.dart';
import 'mcp_app_window.dart';

bool get _embedded => Platform.isAndroid || Platform.isIOS || Platform.isMacOS;
bool get _windowed => Platform.isLinux || Platform.isWindows;

McpAppSurface? createPlatformSurface() {
  if (kIsWeb) return null;
  if (_embedded) return _WebViewSurface();
  if (_windowed) return McpAppWindowSurface(openPluginWindow);
  return null;
}

bool platformSurfaceSupported() => !kIsWeb && (_embedded || _windowed);

/// The plugin's window for an app (`desktop_webview_window`): the title bar with the title only
/// (no back, forward, reload or address), camera and microphone denied, WebView2's data under the
/// app's support directory (never beside the executable, which may not be writable), in
/// [dataFolder] there (a page's preview has a folder of its own: never the apps' profile).
Future<McpAppNativeWindow> openPluginWindow({
  required String title,
  String dataFolder = 'mcp-apps-webview2',
}) async {
  if (!await dww.WebviewWindow.isWebviewAvailable()) {
    throw StateError('no web view runtime on this device');
  }
  var folder = 'webview_window_WebView2';
  if (Platform.isWindows) {
    final support = await getApplicationSupportDirectory();
    folder = '${support.path}${Platform.pathSeparator}$dataFolder';
    await Directory(folder).create(recursive: true);
  }
  final w = await dww.WebviewWindow.create(
    configuration: dww.CreateConfiguration(
      windowWidth: mcpAppWindowWidth,
      windowHeight: mcpAppWindowHeight,
      title: title,
      titleBar: const dww.TitleBarOptions(
        showNavigation: false,
        showReload: false,
        showTitle: true,
        showHost: false,
      ),
      windows: dww.WindowsWebviewOptions(userDataFolder: folder, denyCameraAndMicrophone: true),
    ),
  );
  return _PluginWindow(w);
}

class _PluginWindow implements McpAppNativeWindow {
  _PluginWindow(this._w);
  final dww.Webview _w;

  @override
  Future<void> addStartScript(String javaScript) =>
      _w.addScriptToExecuteOnDocumentCreated(javaScript);

  @override
  Future<void> setNavigationDecider(bool Function(String url) decide) =>
      _w.setOnUrlRequestCallback(decide);

  @override
  void onMessage(void Function(String name, Object? data, String origin) handler) =>
      _w.addJavaScriptHandler(mcpAppWindowChannel, (data, origin) {
        handler(mcpAppWindowChannel, data, origin);
      });

  @override
  Future<void> post(String name, Object? data, {required String targetOrigin}) =>
      _w.postMessage(name, data, targetOrigin: targetOrigin);

  @override
  Future<void> launch(String url) => _w.launch(url);

  @override
  Future<void> get closed => _w.onClose;

  @override
  Future<void> close() => _w.close();
}

String? platformPageOrigin() => null;

class _WebViewSurface implements McpAppSurface {
  _WebViewSurface();

  final _messages = StreamController<McpAppSurfaceMessage>.broadcast();
  final _loaded = StreamController<void>.broadcast();
  final _pressed = StreamController<void>.broadcast();
  WebViewController? _controller;
  bool _pageLoaded = false;
  bool _disposed = false;

  @override
  Stream<McpAppSurfaceMessage> get messages => _messages.stream;
  @override
  Stream<void> get loaded => _loaded.stream;
  @override
  Stream<void> get pressed => _pressed.stream;

  @override
  Future<void> load({required String shell, required String proxyUrl, String? pageOrigin}) async {
    final c = WebViewController();
    _controller = c;
    final relay = McpAppRelay();
    await c.setJavaScriptMode(JavaScriptMode.unrestricted);
    // No background colour on macOS: webview_flutter throws there (UnimplementedError), and the
    // load would fail. The view keeps WebKit's own background on a Mac.
    if (!Platform.isMacOS) await c.setBackgroundColor(const Color(0x00000000));
    await c.addJavaScriptChannel(
      'DudkoMcpApp',
      onMessageReceived: (m) {
        if (_disposed) return;
        // The channel reaches every frame: only what the page's relay signed is read.
        final read = relay.read(m.message);
        if (read == null) return;
        if (read.loaded) {
          _loaded.add(null);
        } else if (read.message != null) {
          _messages.add(read.message!);
        }
      },
    );
    await c.setNavigationDelegate(
      NavigationDelegate(
        // The page itself never goes anywhere after it loaded: not to a link, not where an app
        // sends it. Frames inside it are the shell's and the sandbox's business.
        onNavigationRequest: (request) => request.isMainFrame && _pageLoaded
            ? NavigationDecision.prevent
            : NavigationDecision.navigate,
        onPageFinished: (_) => _pageLoaded = true,
      ),
    );
    if (_disposed) return;
    await c.loadHtmlString(relay.page(shell, proxyUrl), baseUrl: pageOrigin);
  }

  @override
  void post(Object? message, String targetOrigin) {
    final c = _controller;
    if (c == null || _disposed || targetOrigin == '*') return;
    unawaited(
      c
          .runJavaScript('window.__ddPost(${jsonEncode(message)},${jsonEncode(targetOrigin)})')
          .catchError((_) {}),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = _controller;
    if (c == null) return const SizedBox.shrink();
    // A press Flutter sees (Android, iOS: touches reach the framework). On macOS the WebView is a
    // native view that AppKit hands the mouse directly, so this never fires there; the page's
    // activation, which the relay reports with an app's message, stands in
    // (`McpAppSurfaceMessage.activated`).
    return Listener(
      onPointerDown: (_) => _pressed.add(null),
      child: WebViewWidget(controller: c),
    );
  }

  @override
  void dispose() {
    _disposed = true;
    final c = _controller;
    if (c != null) unawaited(c.loadHtmlString('<!doctype html>').catchError((_) {}));
    _messages.close();
    _loaded.close();
    _pressed.close();
  }
}
