// A page's preview in a WINDOW of its own: the sandboxed frame's surface on Linux and Windows,
// which have no web view that Flutter can embed. The same plugin and the same native window as an
// MCP App there (`desktop_webview_window`, Apache-2.0: WebKitGTK on Linux, WebView2 on Windows;
// `McpAppNativeWindow`, `mcp_app_window.dart`), and the same page as a WebView's on Android / iOS /
// macOS (`buildSandboxedHostPage`: its own policy first - no script, no network, no frame source -,
// the web's shell in one sandboxed frame, the document in another). Everything that decides is
// here, in pure Dart over the window's seam, so that a test drives it without a window.
//
// Why a window and not a view in the chat: Flutter has no embedded web view on Linux at all, and on
// Windows the plugins that embed one would be a second native dependency with a second set of
// guards for one platform; the window is the plugin the package already has, audited for MCP Apps.
//
// The plugin loads addresses only (no `loadHtmlString`). A preview needs no origin (unlike an MCP
// App, whose sandbox page binds to its ancestor's): the window is sent to ONE `data:` address that
// holds the page itself, base64 (`previewWindowUrl`) - an opaque origin, nothing on disk, nothing
// fetched, no script of ours in the window.
//
// The guards, each with a test in `test/preview_window_test.dart`:
// - the page: exactly the device page (`buildSandboxedHostPage(html, scripts:)`), nothing else;
// - the address: that `data:text/html` address only, and none above `previewWindowMaxUrlChars`
//   (WebView2's limit of an address) - the page is then its source, said so;
// - the navigation: the window goes to that address ONCE; after it only the loads of the page's
//   own frames (`about:srcdoc`, a fresh frame's `about:blank`) - a reload, a link, a script sending
//   the window anywhere, the same address again: refused (`PreviewWindowGate.allow`);
// - nothing heard from the window: no bridge handler and no start script (the page has no way to
//   reach the app), nothing posted to it;
// - the window: no navigation or reload buttons, camera and microphone denied, WebView2's data in
//   a folder of its own (never the MCP Apps' profile); closed with the frame, when the page changes
//   (the window would show what is no longer the file), and when the surface goes; one at a time.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';

import '../mcp/mcp_app_window.dart' show McpAppNativeWindow, McpAppWindowOpener;
import 'html_preview.dart';
import 'sandboxed_surface.dart';

/// The longest address a preview window is sent to: WebView2 (Chromium) refuses longer ones.
const previewWindowMaxUrlChars = 2000000;

/// WebView2's data folder of a preview window, under the app's support directory.
const previewWindowDataFolder = 'previews-webview2';

/// The scheme and type of a preview window's address.
const previewWindowUrlPrefix = 'data:text/html;charset=utf-8;base64,';

/// The one address a window shows [html] at: the device page (`buildSandboxedHostPage`) as a
/// base64 `data:` address, or null when it would be longer than [previewWindowMaxUrlChars].
String? previewWindowUrl(String html, {bool scripts = false}) {
  final page = buildSandboxedHostPage(html, scripts: scripts);
  final body = utf8.encode(page);
  // base64: 4 characters per 3 bytes, rounded up.
  if (previewWindowUrlPrefix.length + (body.length + 2) ~/ 3 * 4 > previewWindowMaxUrlChars) {
    return null;
  }
  return '$previewWindowUrlPrefix${base64Encode(body)}';
}

/// Where a preview window may go: [url] once, then only its own frames' documents.
class PreviewWindowGate {
  PreviewWindowGate(this.url);
  final String url;
  bool _went = false;

  /// A navigation as the engine asks for it (WebKitGTK may ask for a frame's too, without saying
  /// which frame): first [url] only, and only once; after it only the shell's `about:srcdoc` and
  /// a fresh frame's `about:blank`. Nothing else, ever - the page navigates nowhere, and its
  /// frames have no `allow-top-navigation`.
  bool allow(String to) {
    if (!_went) {
      if (to != url) return false;
      _went = true;
      return true;
    }
    return to == 'about:srcdoc' || to == 'about:blank';
  }
}

/// Where a preview window is.
enum PreviewWindowState {
  /// Not open: the person may open it.
  ready,

  /// Being opened.
  opening,

  /// Open.
  open,

  /// The page is too large for a window's address: its source only.
  tooLarge,

  /// No window could be opened (no web view runtime on this device): its source only.
  failed,
}

/// The sandboxed frame's surface on Linux and Windows: the page in a window of its own, opened on
/// a press ([open]). [build] draws nothing - `SandboxedFrame` draws the button, the state and the
/// source.
class SandboxedWindowSurface extends ChangeNotifier implements SandboxedFrameSurface {
  SandboxedWindowSurface(this._open);
  final McpAppWindowOpener _open;

  /// The window's title (the frame sets it before [open]).
  String title = '';

  String? _url;
  PreviewWindowState _state = PreviewWindowState.failed;
  McpAppNativeWindow? _window;
  int _generation = 0;
  bool _disposed = false;

  PreviewWindowState get state => _state;

  void _set(PreviewWindowState s) {
    if (_disposed || _state == s) return;
    _state = s;
    notifyListeners();
  }

  @override
  Future<void> load(String html, {bool scripts = false}) async {
    if (_disposed) return;
    _closeWindow();
    _url = previewWindowUrl(html, scripts: scripts);
    _set(_url == null ? PreviewWindowState.tooLarge : PreviewWindowState.ready);
  }

  /// Open the window (a press). One at a time: an open window is closed first.
  Future<void> open() async {
    final url = _url;
    if (_disposed || url == null) return;
    _closeWindow();
    final generation = ++_generation;
    _set(PreviewWindowState.opening);
    final McpAppNativeWindow w;
    try {
      w = await _open(title: title);
    } catch (_) {
      if (generation == _generation) _set(PreviewWindowState.failed);
      return;
    }
    if (_disposed || generation != _generation) {
      unawaited(w.close().catchError((_) {}));
      return;
    }
    _window = w;
    unawaited(
      w.closed.then((_) {
        if (_window == w) {
          _window = null;
          _set(PreviewWindowState.ready);
        }
      }, onError: (_) {}),
    );
    final gate = PreviewWindowGate(url);
    try {
      await w.setNavigationDecider(gate.allow);
      if (_disposed || _window != w) return;
      await w.launch(url);
      if (_window == w) _set(PreviewWindowState.open);
    } catch (_) {
      if (_window == w) {
        _window = null;
        unawaited(w.close().catchError((_) {}));
        _set(PreviewWindowState.failed);
      }
    }
  }

  /// Close the window, if one is open.
  void close() {
    _closeWindow();
    if (_url != null) _set(PreviewWindowState.ready);
  }

  void _closeWindow() {
    _generation++;
    final w = _window;
    _window = null;
    if (w != null) unawaited(w.close().catchError((_) {}));
  }

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();

  @override
  void dispose() {
    if (_disposed) return;
    _closeWindow();
    _disposed = true;
    super.dispose();
  }
}
