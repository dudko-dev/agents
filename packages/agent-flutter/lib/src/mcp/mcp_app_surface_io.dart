// The MCP App surface on a device: a WebView (`webview_flutter`: Android, iOS, macOS) whose page is
// `buildMcpAppHostPage` - the shell in one frame and the relay. None on Linux and Windows.
import 'dart:async';
import 'dart:convert';
import 'dart:io' show Platform;

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'mcp_app_surface.dart';

McpAppSurface? createPlatformSurface() {
  if (kIsWeb) return null;
  if (!(Platform.isAndroid || Platform.isIOS || Platform.isMacOS)) return null;
  return _WebViewSurface();
}

bool platformSurfaceSupported() =>
    !kIsWeb && (Platform.isAndroid || Platform.isIOS || Platform.isMacOS);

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
    await c.setJavaScriptMode(JavaScriptMode.unrestricted);
    await c.setBackgroundColor(const Color(0x00000000));
    await c.addJavaScriptChannel(
      'DudkoMcpApp',
      onMessageReceived: (m) {
        if (_disposed) return;
        final read = readRelayMessage(m.message);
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
    await c.loadHtmlString(buildMcpAppHostPage(shell, proxyUrl), baseUrl: pageOrigin);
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
