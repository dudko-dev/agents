// Where a sandboxed HTML preview is drawn (`SandboxedFrame`): the web's three layers on every
// platform that has a web engine -
//
// - on the web, an `<iframe sandbox="<sandboxTokens>" srcdoc=buildSandboxedDocument(html)>` in the
//   page, exactly the web chat's frame (`SandboxedFrame` of the React package);
// - on Android, iOS and macOS, a WebView (`webview_flutter`) whose page is
//   `buildSandboxedHostPage(html)` - its own policy (no script, no network, no frame source), the
//   shell in one sandboxed frame - with the page's own navigation refused after it loaded, and
//   JavaScript off unless the preview runs the document's scripts (then still only inside the
//   sandboxed frames: the page's policy allows none of its own).
//
// Linux and Windows have no embedded web view in Flutter: there the file is shown as its source,
// never rendered another way.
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

/// Makes the surface of this platform, or null where none exists (Linux, Windows).
typedef SandboxedFrameSurfaceFactory = SandboxedFrameSurface? Function();

/// The surface of this platform: an `<iframe>` on the web, a WebView on Android / iOS / macOS,
/// none elsewhere.
SandboxedFrameSurface? createSandboxedFrameSurface() => impl.createSandboxedSurface();
