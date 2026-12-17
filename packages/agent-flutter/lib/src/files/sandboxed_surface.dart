// Where a sandboxed HTML preview is drawn (`SandboxedFrame`): the web's three layers on every
// platform that has a web engine -
//
// - on the web, an `<iframe sandbox="<sandboxTokens>" srcdoc=buildSandboxedDocument(html)>` in the
//   page, exactly the web chat's frame (`SandboxedFrame` of the React package);
// - on Android, iOS and macOS, a WebView (`webview_flutter`) whose page is
//   `buildSandboxedHostPage(html)` - its own policy (the frame's: no network, no frame source,
//   inherited by its frames), no code of its own, the shell in one sandboxed frame - with the
//   page's own navigation refused after it loaded, and JavaScript off unless the preview runs the
//   document's scripts (then they run inside the sandboxed frames, as on the web).
//
// - on Linux and Windows, which have no web view Flutter can embed, the same device page in a
//   window of its own, opened on a press (`SandboxedWindowSurface`, `preview_window.dart`: the
//   plugin window MCP Apps use there, `desktop_webview_window`) - its source shown in the chat
//   beside the button; the source alone when no window can be opened.
import 'package:flutter/widgets.dart';

import 'sandboxed_surface_io.dart'
    if (dart.library.js_interop) 'sandboxed_surface_web.dart'
    as impl;

/// A drawn preview of one document.
abstract class SandboxedFrameSurface {
  /// Draw [html] (untrusted), its inline scripts run only when [scripts].
  Future<void> load(String html, {bool scripts = false});

  /// The view.
  Widget build(BuildContext context);
  void dispose();
}

/// Makes the surface of this platform, or null where none exists.
typedef SandboxedFrameSurfaceFactory = SandboxedFrameSurface? Function();

/// The surface of this platform: an `<iframe>` on the web, a WebView on Android / iOS / macOS, a
/// window of its own on Linux / Windows (`SandboxedWindowSurface`), none elsewhere.
SandboxedFrameSurface? createSandboxedFrameSurface() => impl.createSandboxedSurface();
