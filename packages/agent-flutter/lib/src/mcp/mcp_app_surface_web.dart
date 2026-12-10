// The MCP App surface on the web: the shell as the `srcdoc` of an
// `<iframe sandbox="allow-scripts allow-same-origin">` in the page (the web chat's own element),
// the page's `message` events matched by the proxy's window (`event.source`) and passed on with
// their origin; posts to the proxy go to an exact origin.
import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;

import 'mcp_app.dart';
import 'mcp_app_surface.dart';

McpAppSurface? createPlatformSurface() => _IframeSurface();

bool platformSurfaceSupported() => true;

String? platformPageOrigin() {
  final origin = web.window.location.origin;
  return origin.isEmpty || origin == 'null' ? null : origin;
}

class _IframeSurface implements McpAppSurface {
  _IframeSurface();

  final _messages = StreamController<McpAppSurfaceMessage>.broadcast();
  final _loaded = StreamController<void>.broadcast();
  final _pressed = StreamController<void>.broadcast();
  web.HTMLIFrameElement? _frame;
  String? _shell;
  StreamSubscription<web.MessageEvent>? _sub;
  StreamSubscription<web.Event>? _blur;
  bool _disposed = false;

  @override
  Stream<McpAppSurfaceMessage> get messages => _messages.stream;
  @override
  Stream<void> get loaded => _loaded.stream;
  @override
  Stream<void> get pressed => _pressed.stream;

  JSObject? _proxy() {
    final w = _frame?.contentWindow;
    if (w == null) return null;
    try {
      final p = (w as JSObject).getProperty<JSAny?>(0.toJS);
      return p != null && p.isA<JSObject>() ? p as JSObject : null;
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> load({required String shell, required String proxyUrl, String? pageOrigin}) async {
    _shell = shell;
    _sub = web.window.onMessage.listen((event) {
      if (_disposed) return;
      final proxy = _proxy();
      final source = event.source;
      final fromProxy = proxy != null && source != null && source.strictEquals(proxy).toDart;
      Object? data;
      try {
        data = event.data.dartify();
      } catch (_) {
        return;
      }
      _messages.add(McpAppSurfaceMessage(fromProxy: fromProxy, origin: event.origin, data: data));
    });
    // A press inside a frame moves the focus to it: the page's window blurs while the frame's
    // element is the active one.
    _blur = web.EventStreamProviders.blurEvent.forTarget(web.window).listen((_) {
      Timer.run(() {
        if (!_disposed && _frame != null && web.document.activeElement == _frame) {
          _pressed.add(null);
        }
      });
    });
  }

  @override
  void post(Object? message, String targetOrigin) {
    if (_disposed || targetOrigin == '*') return;
    final p = _proxy();
    if (p == null) return;
    p.callMethod('postMessage'.toJS, message.jsify(), targetOrigin.toJS);
  }

  @override
  Widget build(BuildContext context) => HtmlElementView.fromTagName(
    tagName: 'iframe',
    onElementCreated: (Object el) {
      final frame = el as web.HTMLIFrameElement;
      _frame = frame;
      frame.setAttribute('sandbox', mcpAppSandboxFrameTokens);
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.style
        ..border = '0'
        ..width = '100%'
        ..height = '100%'
        ..background = 'transparent';
      frame.addEventListener(
        'load',
        ((web.Event _) {
          if (!_disposed) _loaded.add(null);
        }).toJS,
      );
      frame.srcdoc = (_shell ?? '').toJS;
    },
  );

  @override
  void dispose() {
    _disposed = true;
    _sub?.cancel();
    _blur?.cancel();
    _frame?.srcdoc = ''.toJS;
    _messages.close();
    _loaded.close();
    _pressed.close();
  }
}
