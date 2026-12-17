// The sandboxed preview on a device: a WebView (Android, iOS, macOS) whose page is
// `buildSandboxedHostPage`. None on Linux and Windows.
import 'dart:async';
import 'dart:io' show Platform;

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'html_preview.dart';
import 'sandboxed_surface.dart';

SandboxedFrameSurface? createSandboxedSurface() {
  if (kIsWeb) return null;
  if (!(Platform.isAndroid || Platform.isIOS || Platform.isMacOS)) return null;
  return _WebViewFrame();
}

class _WebViewFrame implements SandboxedFrameSurface {
  WebViewController? _controller;
  bool _loaded = false;
  bool _disposed = false;

  @override
  Future<void> load(String html, {bool scripts = false}) async {
    final c = WebViewController();
    _controller = c;
    // The page itself has no script; scripts, when asked for, run only inside the sandboxed
    // frames (`allow-scripts`, never `allow-same-origin`; the page's policy, which they inherit,
    // is theirs) - and a WebView with JavaScript off runs none anywhere.
    await c.setJavaScriptMode(scripts ? JavaScriptMode.unrestricted : JavaScriptMode.disabled);
    // No background colour on macOS: webview_flutter throws there (UnimplementedError), and the
    // load would fail. The view keeps WebKit's own background on a Mac.
    if (!Platform.isMacOS) await c.setBackgroundColor(const Color(0x00000000));
    await c.setNavigationDelegate(
      NavigationDelegate(
        // The page never goes anywhere after it loaded: not a link, not a refresh.
        onNavigationRequest: (request) => request.isMainFrame && _loaded
            ? NavigationDecision.prevent
            : NavigationDecision.navigate,
        onPageFinished: (_) => _loaded = true,
      ),
    );
    if (_disposed) return;
    await c.loadHtmlString(buildSandboxedHostPage(html, scripts: scripts));
  }

  @override
  Widget build(BuildContext context) {
    final c = _controller;
    return c == null ? const SizedBox.shrink() : WebViewWidget(controller: c);
  }

  @override
  void dispose() {
    _disposed = true;
    final c = _controller;
    if (c != null) unawaited(c.loadHtmlString('<!doctype html>').catchError((_) {}));
  }
}
