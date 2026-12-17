// The page on Flutter web: the document the Flutter view is in - a Flutter app on its own page,
// or one embedded in a host page (Flutter's element embedding: the host page IS this document).
// The focus and the selection are read OUTSIDE Flutter's own view (its text field holds the focus
// when a message is sent): a tracker remembers the last element focused and the last text selected
// elsewhere in the page, from the first time a collector reads them until `dispose`. In an iframe,
// the host page AROUND it posts its context in (`frame_context.dart`: the parent window only, an
// exact origin allow-list, requests never to '*'). `package:web` + `dart:js_interop` only.

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:web/web.dart' as web;

import 'frame_context.dart';
import 'page_context.dart';

/// The platform of a page context here: the browser's page.
PageContextPlatform defaultPageContextPlatform() => _PagePlatform();

// Flutter's own elements: what is inside one of them is the chat (or the app), never the page.
const _flutterTags = {
  'flutter-view',
  'flt-glass-pane',
  'flt-text-editing-host',
  'flt-semantics-host',
};

/// Whether [node] is inside Flutter's view (shadow roots crossed).
bool insideFlutter(JSAny? node) {
  var n = node;
  var steps = 0;
  while (n != null && n.isA<web.Node>() && steps++ < 10000) {
    final node = n as web.Node;
    if (node.isA<web.Element>()) {
      final tag = (node as web.Element).tagName.toLowerCase();
      if (_flutterTags.contains(tag)) return true;
    }
    final parent = node.parentNode;
    if (parent != null) {
      n = parent;
    } else if (node.isA<web.ShadowRoot>()) {
      n = (node as web.ShadowRoot).host;
    } else {
      n = null;
    }
  }
  return false;
}

bool _pageElement(JSAny? el) {
  if (el == null || !el.isA<web.Element>()) return false;
  final tag = (el as web.Element).tagName.toLowerCase();
  return tag != 'body' && tag != 'html';
}

// The selection's text: JavaScript's own `toString` (Dart's would name the object).
String _selectionText(web.Selection sel) =>
    (sel as JSObject).callMethod<JSString?>('toString'.toJS)?.toDart.trim() ?? '';

String? _str(JSAny? v) => v.isA<JSString>() ? (v as JSString).toDart : null;

/// The element as the collectors read it.
PageContextElement elementOf(web.Element el) {
  final o = el as JSObject;
  final attrs = <String, String>{};
  for (final name in const [
    'aria-label',
    'autocomplete',
    'type',
    'role',
    'contenteditable',
    'placeholder',
    'title',
  ]) {
    final v = el.getAttribute(name);
    if (v != null) attrs[name] = v;
  }
  String? labelledBy;
  final by = el.getAttribute('aria-labelledby');
  if (by != null) {
    labelledBy = by
        .split(RegExp(r'\s+'))
        .where((id) => id.isNotEmpty)
        .map((id) => web.document.getElementById(id)?.textContent ?? '')
        .join(' ');
  }
  String? label;
  final labels = o['labels'];
  if (labels.isA<web.NodeList>() && (labels as web.NodeList).length > 0) {
    label = labels.item(0)?.textContent;
  }
  final value = o['value'];
  final ce = o['isContentEditable'];
  return PageContextElement(
    tagName: el.tagName,
    attributes: attrs,
    textContent: el.textContent,
    type: _str(o['type']),
    value: _str(value),
    labelText: label,
    labelledByText: labelledBy,
    isContentEditable: ce.isA<JSBoolean>() ? (ce as JSBoolean).toDart : null,
  );
}

class _Tracker {
  _Tracker() {
    _onFocus = ((web.Event e) {
      final path = e.composedPath().toDart;
      final target = path.isEmpty ? e.target : path.first;
      if (_pageElement(target) && !insideFlutter(target)) _last = target as web.Element;
    }).toJS;
    _onSelection = ((web.Event _) {
      final sel = web.document.getSelection();
      if (sel == null || insideFlutter(sel.anchorNode)) return;
      final text = _selectionText(sel);
      _lastSelection = text.isEmpty ? null : text;
    }).toJS;
    web.document.addEventListener('focusin', _onFocus, true.toJS);
    web.document.addEventListener('selectionchange', _onSelection);
  }

  late final JSFunction _onFocus;
  late final JSFunction _onSelection;
  web.Element? _last;
  String? _lastSelection;

  web.Element? element() {
    JSAny? now = web.document.activeElement;
    var steps = 0;
    while (now != null && steps++ < 100) {
      final root = (now as web.Element).shadowRoot;
      final inner = root?.activeElement;
      if (inner == null) break;
      now = inner;
    }
    if (_pageElement(now) && !insideFlutter(now)) return now as web.Element;
    final last = _last;
    return last != null && last.isConnected ? last : null;
  }

  String? selection() {
    final sel = web.document.getSelection();
    if (sel != null && !insideFlutter(sel.anchorNode)) {
      final text = _selectionText(sel);
      if (text.isNotEmpty) return text;
    }
    return _lastSelection;
  }

  void stop() {
    web.document.removeEventListener('focusin', _onFocus, true.toJS);
    web.document.removeEventListener('selectionchange', _onSelection);
    _last = null;
    _lastSelection = null;
  }
}

class _PagePlatform extends PageContextPlatform {
  _Tracker? _tracker;
  bool _disposed = false;

  _Tracker? _track() => _disposed ? null : (_tracker ??= _Tracker());

  @override
  PageContextEnv read(PageContextCollect c) {
    final w = web.window;
    final doc = web.document;
    web.Element? active;
    String? selection;
    if (c.focus) active = _track()?.element();
    if (c.selection) selection = _track()?.selection();
    List<PageContextHeading>? headings;
    if (c.headings) {
      final all = doc.querySelectorAll('h1, h2, h3');
      headings = [];
      for (var i = 0; i < all.length; i++) {
        final h = all.item(i);
        if (h == null || !h.isA<web.Element>() || insideFlutter(h)) continue;
        final box = (h as web.Element).getBoundingClientRect();
        headings.add(PageContextHeading(h.textContent ?? '', top: box.top, bottom: box.bottom));
      }
    }
    String? zone;
    if (c.time) {
      try {
        final intl = globalContext['Intl'] as JSObject;
        final format = intl.callMethod<JSObject>('DateTimeFormat'.toJS);
        final resolved = format.callMethod<JSObject>('resolvedOptions'.toJS);
        zone = _str(resolved['timeZone']);
      } catch (_) {
        zone = null;
      }
    }
    final loc = w.location;
    return PageContextEnv(
      href: c.url ? loc.href : null,
      pathname: c.path ? loc.pathname : null,
      title: c.title ? doc.title : null,
      referrer: c.referrer ? doc.referrer : null,
      lang: c.language ? doc.documentElement?.getAttribute('lang') : null,
      activeElement: active == null ? null : elementOf(active),
      selection: selection,
      innerWidth: c.viewport || c.scroll || c.device ? w.innerWidth.toDouble() : null,
      innerHeight: c.viewport || c.scroll || c.headings ? w.innerHeight.toDouble() : null,
      scrollY: c.scroll ? w.scrollY : null,
      scrollHeight: c.scroll ? doc.documentElement?.scrollHeight.toDouble() : null,
      headings: headings,
      timeZone: zone,
      now: c.time ? DateTime.now() : null,
      prefersDark: c.colorScheme ? w.matchMedia('(prefers-color-scheme: dark)').matches : null,
      coarsePointer: c.device ? w.matchMedia('(pointer: coarse)').matches : null,
      screenWidth: c.device ? w.screen.width.toDouble() : null,
    );
  }

  @override
  PageContextFrameLink? openFrame(PageContextFrame frame) => _disposed ? null : WebFrameLink(frame);

  @override
  void dispose() {
    _disposed = true;
    _tracker?.stop();
    _tracker = null;
  }
}

/// Whether this window is in a frame (its parent is another window).
bool inFrame() {
  final parent = web.window.parent;
  return parent != null && !parent.strictEquals(web.window).toDart;
}

/// The host page around this iframe, heard through `message` events on this window.
class WebFrameLink implements PageContextFrameLink {
  WebFrameLink(PageContextFrame frame) : _receiver = FramePageContextReceiver(frame) {
    _listener = ((web.MessageEvent e) {
      final parent = web.window.parent;
      final fromParent = inFrame() && parent != null && e.source.strictEquals(parent).toDart;
      Object? data;
      try {
        data = fromParent ? e.data.dartify() : null;
      } catch (_) {
        data = null;
      }
      if (!_receiver.accept(fromParent: fromParent, origin: e.origin, data: data)) return;
      final id = _receiver.lastId;
      final waiting = _waiting;
      if (id != null && waiting != null && id == _waitingId && !waiting.isCompleted) {
        waiting.complete();
      }
    }).toJS;
    web.window.addEventListener('message', _listener);
  }

  final FramePageContextReceiver _receiver;
  late final JSFunction _listener;
  Completer<void>? _waiting;
  String? _waitingId;
  int _n = 0;
  bool _disposed = false;

  @override
  Map<String, Object?>? get latest => _disposed ? null : _receiver.latest;

  @override
  Future<void> request(Duration timeout) async {
    if (_disposed || !inFrame()) return;
    final parent = web.window.parent!;
    final id = 'r${DateTime.now().microsecondsSinceEpoch}-${_n++}';
    final done = Completer<void>();
    _waiting = done;
    _waitingId = id;
    final message = FramePageContextReceiver.request(id).jsify();
    // To each allowed origin: the browser delivers it only if the parent IS that origin. Never '*'.
    for (final origin in _receiver.frame.allowedOrigins) {
      try {
        parent.postMessage(message, origin.toJS);
      } catch (_) {
        // a closed parent: nothing to ask
      }
    }
    await done.future.timeout(timeout, onTimeout: () {});
    if (identical(_waiting, done)) {
      _waiting = null;
      _waitingId = null;
    }
  }

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    web.window.removeEventListener('message', _listener);
    _receiver.clear();
    final w = _waiting;
    if (w != null && !w.isCompleted) w.complete();
  }
}
