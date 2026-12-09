// The sandboxed preview on the web: the web chat's own frame - an
// `<iframe sandbox="<sandboxTokens>" referrerpolicy="no-referrer" srcdoc=buildSandboxedDocument>`.
import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;
import 'dart:js_interop';

import 'html_preview.dart';
import 'sandboxed_surface.dart';

SandboxedFrameSurface? createSandboxedSurface() => _IframeFrame();

class _IframeFrame implements SandboxedFrameSurface {
  String _doc = '';
  bool _scripts = false;
  web.HTMLIFrameElement? _frame;

  @override
  Future<void> load(String html, {bool scripts = false}) async {
    _doc = buildSandboxedDocument(html, scripts: scripts);
    _scripts = scripts;
    _frame?.srcdoc = _doc.toJS;
  }

  @override
  Widget build(BuildContext context) => HtmlElementView.fromTagName(
    tagName: 'iframe',
    onElementCreated: (Object el) {
      final frame = el as web.HTMLIFrameElement;
      _frame = frame;
      frame.setAttribute('sandbox', sandboxTokens(_scripts));
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.style
        ..border = '0'
        ..width = '100%'
        ..height = '100%'
        ..background = 'transparent';
      frame.srcdoc = _doc.toJS;
    },
  );

  @override
  void dispose() {
    _frame?.srcdoc = ''.toJS;
    _frame = null;
  }
}
