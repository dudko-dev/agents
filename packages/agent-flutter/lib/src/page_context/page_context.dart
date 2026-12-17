// Page context: what the person is looking at, read at SEND time and passed with the message
// (the Dart core's `RunOptions.context` / `RunControl.send(text, context:)`, a server agent's
// `POST /sessions/:id/messages { context }`). A port of agent-web-ui's `page-context.ts` (the
// collectors, their rules and the caps; the same keys and values), for Flutter on every platform:
//
// - on the web the page the Flutter view is IN (`page_env_web.dart`): a Flutter app on its own
//   page, or one embedded in a host page (Flutter's element embedding: the same document) - the
//   focus and the selection read OUTSIDE Flutter's own view;
// - in an iframe, the host page AROUND it, which posts its own context in
//   (`PageContextFrame`, `frame_context.dart`: an exact origin allow-list, the parent window only);
// - anywhere, the host app's own entries (`PageContextOptions.extra`: a native app's screen, its
//   route, the selected item).
//
// Every collector is its own switch and ALL are OFF by default: a host that turns none on (and
// gives no `extra` and no `frame`) sends nothing, and nothing is read. What a collector reads is
// UNTRUSTED for the agent (the page controls it) and can be PRIVATE for the person: a form
// field's VALUE only with `focusValues`, and never a password's, a hidden field's, a card's or a
// one-time code's; an address without its query and fragment. Every value is capped here, and the
// agent's core cleans and caps the whole again (and shows it to the model as data, never as
// instructions). Pure Dart: the page is read through a `PageContextPlatform` it is given.
//
// Not ported: the location (`geolocation`) - no browser prompt is asked from here.

import 'dart:async';

/// The collectors. Every one is OFF unless set.
class PageContextCollect {
  const PageContextCollect({
    this.url = false,
    this.path = false,
    this.title = false,
    this.language = false,
    this.referrer = false,
    this.focus = false,
    this.focusValues = false,
    this.selection = false,
    this.selectionMaxChars,
    this.viewport = false,
    this.scroll = false,
    this.headings = false,
    this.time = false,
    this.colorScheme = false,
    this.device = false,
  });

  /// The switches named in [names] on (the element's `page-context` attribute's names: `url`,
  /// `path`, `title`, `language`, `referrer`, `focus`, `selection`, `viewport`, `scroll`,
  /// `headings`, `time`, `colorScheme`, `device`; separated by spaces or commas). An unknown name
  /// is left out. A field's value is never switched on by a name ([focusValues] is code only).
  factory PageContextCollect.fromNames(String names) {
    final on = names
        .split(RegExp(r'[\s,]+'))
        .where((n) => n.isNotEmpty && pageContextSwitches.contains(n))
        .toSet();
    return PageContextCollect(
      url: on.contains('url'),
      path: on.contains('path'),
      title: on.contains('title'),
      language: on.contains('language'),
      referrer: on.contains('referrer'),
      focus: on.contains('focus'),
      selection: on.contains('selection'),
      viewport: on.contains('viewport'),
      scroll: on.contains('scroll'),
      headings: on.contains('headings'),
      time: on.contains('time'),
      colorScheme: on.contains('colorScheme'),
      device: on.contains('device'),
    );
  }

  /// `url`: the page's address without its query and fragment (they can carry tokens).
  final bool url;

  /// `path`: the page's path.
  final bool path;

  /// `title`: the document's title.
  final bool title;

  /// `language`: the document's language (`<html lang>`).
  final bool language;

  /// `referrer`: the page the person came from, origin and path only.
  final bool referrer;

  /// `focus.role`, `focus.label`, `focus.type`: the focused element outside the chat.
  final bool focus;

  /// `focus.value` - a form field's value - with [focus] on; never for a password, a hidden, an
  /// `autocomplete` `cc-*` / `one-time-code` / `current-password` / `new-password` field.
  final bool focusValues;

  /// `selection`: the text the person selected outside the chat, capped ([selectionMaxChars],
  /// default [pageContextSelectionMax]).
  final bool selection;
  final int? selectionMaxChars;

  /// `viewport`: the window's inner size, "390x844".
  final bool viewport;

  /// `scroll`: how far down the page is read, as a percentage, and the offset in px.
  final bool scroll;

  /// `headings`: the h1-h3 in view, " / "-separated, capped.
  final bool headings;

  /// `timeZone` and `localTime`.
  final bool time;

  /// `colorScheme`: "dark" or "light", as the system prefers.
  final bool colorScheme;

  /// `device`: "phone", "tablet" or "desktop", from the pointer and the screen.
  final bool device;

  /// True when no switch is on.
  bool get none =>
      !(url ||
          path ||
          title ||
          language ||
          referrer ||
          focus ||
          selection ||
          viewport ||
          scroll ||
          headings ||
          time ||
          colorScheme ||
          device);
}

/// The names [PageContextCollect.fromNames] takes.
const pageContextSwitches = [
  'url',
  'path',
  'title',
  'language',
  'referrer',
  'focus',
  'selection',
  'viewport',
  'scroll',
  'headings',
  'time',
  'colorScheme',
  'device',
];

/// A host's page context: which collectors, what it adds, which keys go.
class PageContextOptions {
  const PageContextOptions({
    this.collect = const PageContextCollect(),
    this.extra,
    this.frame,
    this.include,
    this.exclude,
    this.maxChars,
  });

  final PageContextCollect collect;

  /// The host's own entries, merged ON TOP of the collected ones (a null value is kept as "nothing
  /// here"; a value that is not a string, a finite number or a boolean is dropped). Any platform:
  /// a native app's current screen, its route, the item selected.
  final Map<String, Object?>? Function()? extra;

  /// The host page AROUND this app when it runs in an iframe: what it posts in (web only).
  final PageContextFrame? frame;

  /// Only these keys are sent (exact names).
  final List<String>? include;

  /// These keys are never sent; wins over [include].
  final List<String>? exclude;

  /// The most the context takes, keys and values together (default [pageContextMaxChars]).
  final int? maxChars;
}

/// The host page around an iframe, which posts its context in (`frame_context.dart` has the
/// protocol). [allowedOrigins] are exact origins (`https://host.example`; http only for a loopback
/// host); anything else - `*`, `null`, a path - is refused at once ([ArgumentError]).
class PageContextFrame {
  PageContextFrame({
    required List<String> allowedOrigins,
    this.requestTimeout = const Duration(milliseconds: 300),
  }) : allowedOrigins = List.unmodifiable(allowedOrigins.map(normalizeFrameOrigin)) {
    if (this.allowedOrigins.isEmpty) {
      throw ArgumentError.value(allowedOrigins, 'allowedOrigins', 'names no origin');
    }
  }

  /// Normalised: `scheme://host[:port]`, lower case, no default port.
  final List<String> allowedOrigins;

  /// How long a send waits for the host page's answer to its request before it uses the last
  /// context the page posted.
  final Duration requestTimeout;
}

/// An origin as [PageContextFrame] keeps it, or [ArgumentError]: https, or http on a loopback
/// host; no user, path, query or fragment; never `*` or `null`.
String normalizeFrameOrigin(String raw) {
  final text = raw.trim();
  final Uri u;
  try {
    u = Uri.parse(text);
  } on FormatException {
    throw ArgumentError.value(raw, 'origin', 'is not an origin');
  }
  final scheme = u.scheme.toLowerCase();
  final host = u.host.toLowerCase();
  final loopback = host == 'localhost' || host == '127.0.0.1' || host == '[::1]' || host == '::1';
  final ok =
      (scheme == 'https' || (scheme == 'http' && loopback)) &&
      host.isNotEmpty &&
      u.userInfo.isEmpty &&
      (u.path.isEmpty || u.path == '/') &&
      !u.hasQuery &&
      !u.hasFragment &&
      !text.contains('*');
  if (!ok) throw ArgumentError.value(raw, 'origin', 'must be an https (or loopback http) origin');
  final port = u.hasPort && u.port != (scheme == 'https' ? 443 : 80) ? ':${u.port}' : '';
  final h = host.contains(':') && !host.startsWith('[') ? '[$host]' : host;
  return '$scheme://$h$port';
}

/// The most one collected value takes, in characters.
const pageContextValueMax = 500;

/// The selection's default cap.
const pageContextSelectionMax = 500;

/// The default total, keys and values together.
const pageContextMaxChars = 2000;

const _headingsMax = 8;
const _clipMark = '…';

String _clip(String text, int max) =>
    text.length > max ? '${text.substring(0, max - 1 < 0 ? 0 : max - 1)}$_clipMark' : text;
String _oneLine(String text) => text.replaceAll(RegExp(r'\s+'), ' ').trim();

// ── the environment ─────────────────────────────────────────────────────────

/// A DOM element, as the collectors read it.
class PageContextElement {
  const PageContextElement({
    required this.tagName,
    this.attributes = const {},
    this.textContent,
    this.type,
    this.value,
    this.labelText,
    this.labelledByText,
    this.isContentEditable,
  });

  final String tagName;
  final Map<String, String> attributes;
  final String? textContent;

  /// A form field's.
  final String? type;
  final Object? value;

  /// The text of its first `<label>`.
  final String? labelText;

  /// The text of the elements its `aria-labelledby` names.
  final String? labelledByText;
  final bool? isContentEditable;

  String? attribute(String name) => attributes[name];
}

/// A heading of the page and where it is in the viewport (null: no layout).
class PageContextHeading {
  const PageContextHeading(this.text, {this.top, this.bottom});
  final String text;
  final double? top;
  final double? bottom;
}

/// What the collectors read now. A platform fills only what the switches ask for.
class PageContextEnv {
  const PageContextEnv({
    this.href,
    this.pathname,
    this.title,
    this.referrer,
    this.lang,
    this.activeElement,
    this.selection,
    this.innerWidth,
    this.innerHeight,
    this.scrollY,
    this.scrollHeight,
    this.headings,
    this.timeZone,
    this.prefersDark,
    this.coarsePointer,
    this.screenWidth,
    this.now,
  });

  final String? href;
  final String? pathname;
  final String? title;
  final String? referrer;
  final String? lang;
  final PageContextElement? activeElement;
  final String? selection;
  final double? innerWidth;
  final double? innerHeight;
  final double? scrollY;
  final double? scrollHeight;
  final List<PageContextHeading>? headings;
  final String? timeZone;
  final bool? prefersDark;
  final bool? coarsePointer;
  final double? screenWidth;
  final DateTime? now;
}

/// Where a collector reads: the page on the web, the device elsewhere (`page_env.dart`'s
/// `defaultPageContextPlatform`), a fake in tests.
abstract class PageContextPlatform {
  /// The environment now, filled for the switches in [collect] that are on.
  PageContextEnv read(PageContextCollect collect);

  /// The host page around this iframe, or null (not in a frame, not the web).
  PageContextFrameLink? openFrame(PageContextFrame frame) => null;

  /// Stop listening (the focus tracker, the frame).
  void dispose() {}
}

/// The host page around an iframe: the last context it posted, and a request for a fresh one.
abstract class PageContextFrameLink {
  /// The last context the host page posted (checked), or null.
  Map<String, Object?>? get latest;

  /// Ask the host page for its context now; completes on its answer or after [timeout].
  Future<void> request(Duration timeout);
  void dispose();
}

/// A platform that reads nothing: a test's, or what is left after `dispose`.
class NoPageContextPlatform extends PageContextPlatform {
  @override
  PageContextEnv read(PageContextCollect collect) => const PageContextEnv();
}

// ── the rules ───────────────────────────────────────────────────────────────

/// True when NO collector is on and no `extra` and no `frame` are given: nothing is shared.
bool pageContextOff(PageContextOptions? options) =>
    options == null || (options.extra == null && options.frame == null && options.collect.none);

/// An address without its query and fragment (they can carry tokens); null for anything but an
/// http(s) address.
String? addressWithoutQuery(String href) {
  final Uri u;
  try {
    u = Uri.parse(href);
  } on FormatException {
    return null;
  }
  if ((u.scheme != 'http' && u.scheme != 'https') || u.host.isEmpty) return null;
  final path = u.path.isEmpty ? '/' : u.path;
  return '${u.origin}$path';
}

List<String> _autocompleteTokens(PageContextElement el) => (el.attribute('autocomplete') ?? '')
    .toLowerCase()
    .split(RegExp(r'\s+'))
    .where((t) => t.isNotEmpty)
    .toList();

/// A field whose VALUE is never read: a password, a hidden field, a card (`autocomplete` `cc-*`),
/// a one-time code, a password manager's `current-password` / `new-password`.
bool isSecretField(PageContextElement el) {
  final type = (el.type ?? el.attribute('type') ?? '').toLowerCase();
  if (type == 'password' || type == 'hidden') return true;
  return _autocompleteTokens(el).any(
    (t) =>
        t.startsWith('cc-') ||
        t == 'one-time-code' ||
        t == 'current-password' ||
        t == 'new-password',
  );
}

const _implicitRole = {
  'a': 'link',
  'button': 'button',
  'textarea': 'textbox',
  'select': 'combobox',
  'h1': 'heading',
  'h2': 'heading',
  'h3': 'heading',
  'summary': 'button',
};

String _roleOf(PageContextElement el) {
  final explicit = el.attribute('role');
  if (explicit != null && explicit.isNotEmpty) return explicit.split(RegExp(r'\s+')).first;
  final tag = el.tagName.toLowerCase();
  if (tag == 'input') {
    final type = (el.type ?? el.attribute('type') ?? 'text').toLowerCase();
    return switch (type) {
      'checkbox' => 'checkbox',
      'radio' => 'radio',
      'button' || 'submit' || 'reset' => 'button',
      'range' => 'slider',
      'search' => 'searchbox',
      _ => 'textbox',
    };
  }
  if (tag != 'textarea' && tag != 'select' && isEditableElement(el)) return 'textbox';
  return _implicitRole[tag] ?? tag;
}

const _editableRoles = {'textbox', 'searchbox', 'combobox', 'spinbutton'};

/// A FIELD: an element whose content is what the person typed or picked - an input, a textarea, a
/// select, anything editable or with an editable role. Its content is its VALUE: never its label.
bool isEditableElement(PageContextElement el) {
  final tag = el.tagName.toLowerCase();
  if (tag == 'input' || tag == 'textarea' || tag == 'select') return true;
  if (el.isContentEditable == true) return true;
  final ce = el.attribute('contenteditable');
  if (ce != null && ce.toLowerCase() != 'false') return true;
  final role = (el.attribute('role') ?? '').toLowerCase().split(RegExp(r'\s+')).first;
  return _editableRoles.contains(role);
}

String _nameOf(PageContextElement el) {
  final aria = el.attribute('aria-label');
  if (aria != null && aria.isNotEmpty) return aria;
  final by = el.labelledByText;
  if (by != null && by.trim().isNotEmpty) return by;
  final label = el.labelText ?? '';
  if (label.trim().isNotEmpty) return label;
  final placeholder = el.attribute('placeholder') ?? el.attribute('title');
  if (placeholder != null && placeholder.isNotEmpty) return placeholder;
  // A field's own content is its value: never its name.
  return isEditableElement(el) ? '' : (el.textContent ?? '');
}

/// The focused element as entries (`focus.*`); nothing for the page's body.
Map<String, String> focusEntries(PageContextElement? el, {required bool includeValues}) {
  if (el == null) return const {};
  final tag = el.tagName.toLowerCase();
  if (tag == 'body' || tag == 'html') return const {};
  final out = <String, String>{'focus.role': _roleOf(el)};
  final name = _clip(_oneLine(_nameOf(el)), 120);
  if (name.isNotEmpty) out['focus.label'] = name;
  out['focus.type'] = tag == 'input' ? 'input:${(el.type ?? 'text').toLowerCase()}' : tag;
  // The value: only with includeValues, only of a field, never of a secret one.
  if (includeValues && isEditableElement(el) && !isSecretField(el)) {
    final control = tag == 'input' || tag == 'textarea' || tag == 'select';
    final raw = control ? el.value : el.textContent;
    final value = raw is String ? raw.trim() : '';
    if (value.isNotEmpty) out['focus.value'] = _clip(value, pageContextValueMax);
  }
  return out;
}

/// The headings in the viewport (or, with no layout, the first ones), " / "-separated.
String? headingsInView(List<PageContextHeading>? all, double? height) {
  if (all == null) return null;
  final h = height ?? double.infinity;
  final shown = <String>[];
  for (final x in all) {
    if (shown.length >= _headingsMax) break;
    if (x.top != null && x.bottom != null && (x.bottom! < 0 || x.top! > h)) continue;
    final text = _clip(_oneLine(x.text), 120);
    if (text.isNotEmpty) shown.add(text);
  }
  return shown.isEmpty ? null : _clip(shown.join(' / '), pageContextValueMax);
}

String _pad(int n) => n.abs().toString().padLeft(2, '0');

/// A local time as ISO with its offset, to the minute: `2026-12-17T10:05+01:00`.
String localIso(DateTime d) {
  final off = d.timeZoneOffset.inMinutes;
  final sign = off >= 0 ? '+' : '-';
  return '${d.year}-${_pad(d.month)}-${_pad(d.day)}T${_pad(d.hour)}:${_pad(d.minute)}'
      '$sign${_pad(off.abs() ~/ 60)}:${_pad(off.abs() % 60)}';
}

String _text(Object? v) =>
    v == null ? '' : (v is double && v == v.roundToDouble() ? '${v.toInt()}' : '$v');

/// Keys and values together within [max]; the entry that crosses is clipped, the rest dropped.
Map<String, Object?> capPageContext(Map<String, Object?> context, int max) {
  var left = max;
  final out = <String, Object?>{};
  for (final MapEntry(:key, :value) in context.entries) {
    final text = _text(value);
    final room = left - key.length - 2;
    if (room <= 0) break;
    if (value is String && text.length > room) {
      if (room < 8) break;
      out[key] = _clip(text, room);
      break;
    }
    if (value is! String && text.length > room) break;
    out[key] = value;
    left -= key.length + 2 + text.length;
  }
  return out;
}

/// The entries the collectors read from [e].
Map<String, Object?> readPageContext(PageContextEnv e, PageContextCollect c) {
  final out = <String, Object?>{};
  if (c.url && e.href != null) {
    final url = addressWithoutQuery(e.href!);
    if (url != null) out['url'] = _clip(url, pageContextValueMax);
  }
  if (c.path && e.pathname != null) out['path'] = _clip(e.pathname!, pageContextValueMax);
  if (c.title && (e.title ?? '').isNotEmpty) {
    final t = _clip(_oneLine(e.title!), pageContextValueMax);
    if (t.isNotEmpty) out['title'] = t;
  }
  if (c.language && (e.lang ?? '').isNotEmpty) {
    out['language'] = e.lang!.length > 35 ? e.lang!.substring(0, 35) : e.lang!;
  }
  if (c.referrer && (e.referrer ?? '').isNotEmpty) {
    final ref = addressWithoutQuery(e.referrer!);
    if (ref != null) out['referrer'] = _clip(ref, pageContextValueMax);
  }
  if (c.focus) out.addAll(focusEntries(e.activeElement, includeValues: c.focusValues));
  if (c.selection) {
    final max = c.selectionMaxChars == null
        ? pageContextSelectionMax
        : c.selectionMaxChars!.clamp(1, pageContextValueMax * 4);
    final text = (e.selection ?? '').trim();
    if (text.isNotEmpty) out['selection'] = _clip(text, max);
  }
  final w = e.innerWidth;
  final h = e.innerHeight;
  if (c.viewport && w != null && h != null && w > 0 && h > 0) {
    out['viewport'] = '${w.round()}x${h.round()}';
  }
  if (c.scroll && e.scrollY != null) {
    final y = e.scrollY!;
    final total = (e.scrollHeight ?? 0) - (h ?? 0);
    out['scroll'] = total > 0
        ? '${((y / total) * 100).clamp(0, 100).round()}% (${y.round()}px)'
        : '0% (${y.round()}px)';
  }
  if (c.headings) {
    final x = headingsInView(e.headings, h);
    if (x != null) out['headings'] = x;
  }
  if (c.time) {
    if ((e.timeZone ?? '').isNotEmpty) out['timeZone'] = e.timeZone;
    out['localTime'] = localIso(e.now ?? DateTime.now());
  }
  if (c.colorScheme && e.prefersDark != null) {
    out['colorScheme'] = e.prefersDark! ? 'dark' : 'light';
  }
  if (c.device && e.coarsePointer != null) {
    final sw = e.screenWidth ?? w ?? 0;
    out['device'] = e.coarsePointer! ? (sw > 0 && sw < 768 ? 'phone' : 'tablet') : 'desktop';
  }
  return out;
}

bool _flat(Object? v) => v == null || v is bool || v is String || (v is num && v.isFinite);

// ── the collector ───────────────────────────────────────────────────────────

/// Reads the page context over [options] (read at every call: the host may change them). One per
/// chat; [dispose] stops what it listens to.
class PageContextCollector {
  PageContextCollector(this.options, {PageContextPlatform? platform})
    : _platform = platform ?? NoPageContextPlatform();

  final PageContextOptions? Function() options;
  final PageContextPlatform _platform;
  PageContextFrameLink? _frame;
  PageContextFrame? _frameFor;
  bool _disposed = false;

  PageContextFrameLink? _frameOf(PageContextFrame? f) {
    if (_disposed) return null;
    if (!identical(f, _frameFor)) {
      _frame?.dispose();
      _frame = f == null ? null : _platform.openFrame(f);
      _frameFor = f;
    }
    return _frame;
  }

  /// Start listening to the host page around an iframe now (a host page that posts its context
  /// before the first message is heard): the controllers call it when they are made.
  void start() {
    final o = options();
    if (o != null) _frameOf(o.frame);
  }

  Map<String, Object?>? _finish(PageContextOptions o, Map<String, Object?> out) {
    final f = _frameOf(o.frame)?.latest;
    if (f != null) {
      for (final MapEntry(:key, :value) in f.entries) {
        if (_flat(value)) {
          out[key] = value is String ? _clip(value, pageContextValueMax * 4) : value;
        }
      }
    }
    Map<String, Object?>? extra;
    try {
      extra = o.extra?.call();
    } catch (_) {
      extra = null;
    }
    if (extra != null) {
      for (final MapEntry(:key, :value) in extra.entries) {
        if (_flat(value)) {
          out[key] = value is String ? _clip(value, pageContextValueMax * 4) : value;
        }
      }
    }
    final include = o.include?.toSet();
    final exclude = (o.exclude ?? const []).toSet();
    final kept = <String, Object?>{
      for (final MapEntry(:key, :value) in out.entries)
        if ((include == null || include.contains(key)) && !exclude.contains(key)) key: value,
    };
    final capped = capPageContext(kept, o.maxChars ?? pageContextMaxChars);
    return capped.isEmpty ? null : capped;
  }

  Map<String, Object?> _read(PageContextOptions o) =>
      o.collect.none ? <String, Object?>{} : readPageContext(_platform.read(o.collect), o.collect);

  /// What the next message would share, read now without asking anything: for the composer's chip
  /// and a message sent into a running turn. Null when nothing is on or left.
  Map<String, Object?>? preview() {
    final o = options();
    if (_disposed || pageContextOff(o)) return null;
    return _finish(o!, _read(o));
  }

  /// What goes with a message, read now. With [ask] (a send) the host page around an iframe is
  /// asked for a fresh context first (at most its `requestTimeout`).
  Future<Map<String, Object?>?> collect({bool ask = false}) async {
    final o = options();
    if (_disposed || pageContextOff(o)) return null;
    final frame = _frameOf(o!.frame);
    if (ask && frame != null) await frame.request(o.frame!.requestTimeout);
    if (_disposed) return null;
    return _finish(o, _read(o));
  }

  void dispose() {
    if (_disposed) return;
    _disposed = true;
    _frame?.dispose();
    _frame = null;
    _platform.dispose();
  }
}

/// The context's entries as rows for the chip's details.
List<({String key, String value})> pageContextRows(Map<String, Object?>? context) => [
  for (final MapEntry(:key, :value) in (context ?? const {}).entries)
    (key: key, value: _text(value)),
];
