// The sandboxed frame's security core - a port of agent-web-ui's `html-preview.ts`, the same
// strings: what untrusted HTML (a file the agent wrote) is wrapped in before it is drawn. Pure;
// `test/files_logic_test.dart` holds every function to the TypeScript (fixtures) and has a test for
// each guard.
//
// The boundary, in three layers (the web's):
//  1. `sandbox` WITHOUT `allow-same-origin`: the document gets an opaque origin - no access to the
//     page, its storage, the key vault, cookies; no navigation, popup, form, modal or download.
//  2. A Content-Security-Policy with no network source at all, given twice: as the first element
//     of the document itself, and by inheritance from the shell (3).
//  3. A shell document of ours between the page and the untrusted one, whose policy says
//     `frame-src 'none'`: a frame may always navigate ITSELF, and only the embedding document's
//     `frame-src` stops that.
// On a device the WebView's own page holds the shell (`buildSandboxedHostPage`): page → sandboxed
// shell → sandboxed document, the web's chain one level down; the page's own navigation is
// refused after it loaded. A `srcdoc` frame INHERITS its parent's policy (the browser adds it to
// the frame's own), so the device page's policy is the frame's, word for word
// (`sandboxedHostPolicy`): stricter, it would also bind the document - `script-src 'none'` there
// stopped the scripts `htmlScripts` asks for, `img-src 'none'` a `data:` picture - and the document
// would see a different policy than on the web.

import '../mcp/mcp_app.dart' show escapeAttribute, cspMetaTag;

export '../mcp/mcp_app.dart' show escapeAttribute, cspMetaTag;

/// The policy of the framed document: nothing is fetched from anywhere.
String sandboxedCsp([bool scripts = false]) => [
  "default-src 'none'",
  scripts ? "script-src 'unsafe-inline'" : "script-src 'none'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "webrtc 'block'",
].join('; ');

/// The `sandbox` attribute: empty (everything off) or `allow-scripts`. Never `allow-same-origin`.
String sandboxTokens([bool scripts = false]) => scripts ? 'allow-scripts' : '';

// A DOCTYPE token ends at the first ">" whatever is inside it (the tokenizer's rule).
final _doctype = RegExp('^[﻿\t\n\f\r ]*<!doctype[^>]*>', caseSensitive: false);

/// The document with our policy as its FIRST element: right after a leading DOCTYPE, otherwise
/// before everything.
String withCspFirst(String html, [bool scripts = false]) =>
    withPolicyFirst(html, sandboxedCsp(scripts));

/// [withCspFirst] with a policy of the caller's.
String withPolicyFirst(String html, String policy) {
  final doctype = _doctype.firstMatch(html)?[0] ?? '';
  return '$doctype${cspMetaTag(policy)}${html.substring(doctype.length)}';
}

/// What goes into the outer frame's `srcdoc`: the shell (the policy, and one inner frame that
/// fills it) carrying the untrusted document, escaped, as the inner frame's `srcdoc`. The OUTER
/// frame takes the same `sandboxTokens(scripts)`.
String buildSandboxedDocument(String html, {bool scripts = false}) =>
    '<!doctype html><html><head>'
    '${cspMetaTag(sandboxedCsp(scripts))}'
    '<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}'
    'iframe{display:block;border:0;width:100%;height:100%}</style></head><body>'
    '<iframe sandbox="${sandboxTokens(scripts)}" referrerpolicy="no-referrer" '
    'srcdoc="${escapeAttribute(withCspFirst(html, scripts))}"></iframe></body></html>';

/// The policy of a WebView's own page (a device): the framed document's, [sandboxedCsp], word for
/// word. The page's frames inherit it, so it is the most the shell and the document can be
/// allowed - exactly what the web allows them, nothing more: no network source at all, frames
/// only from `srcdoc` (no source), `script-src 'none'` unless [scripts]. With [scripts] it says
/// `'unsafe-inline'` and nothing else for scripts: the page itself has no script and no event
/// handler to run (the document is escaped into an attribute), and a hash or nonce of ours would
/// not narrow it - present in an inherited policy, either would switch the document's
/// `'unsafe-inline'` off.
String sandboxedHostPolicy([bool scripts = false]) => sandboxedCsp(scripts);

/// A WebView's page (a device): its policy first, then the shell as the `srcdoc` of one frame
/// with the same sandbox tokens as the web's outer frame. No code of its own in either mode.
String buildSandboxedHostPage(String html, {bool scripts = false}) =>
    '<!doctype html><html><head>'
    '${cspMetaTag(sandboxedHostPolicy(scripts))}'
    '<meta name="viewport" content="width=device-width,initial-scale=1">'
    '<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}'
    'iframe{display:block;border:0;width:100%;height:100%}</style></head><body>'
    '<iframe sandbox="${sandboxTokens(scripts)}" referrerpolicy="no-referrer" '
    'srcdoc="${escapeAttribute(buildSandboxedDocument(html, scripts: scripts))}"></iframe>'
    '</body></html>';

/// HTML above this many characters is not framed at all - it is shown as source.
const htmlPreviewMaxChars = 1000000;

final _assetAttr = RegExp(
  r'''\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))''',
  caseSensitive: false,
);
final _absolute = RegExp(r'^(?:[a-z][a-z0-9+.-]*:|//|#)', caseSensitive: false);

/// The files a document links to by a relative path: the preview does not load them, and says so.
/// A hint, not a guard - the policy is what keeps them from loading.
List<String> linkedFilesOf(String html, [int max = 4]) {
  final found = <String>[];
  for (final m in _assetAttr.allMatches(html)) {
    final ref = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (ref.isEmpty || _absolute.hasMatch(ref)) continue;
    if (!found.contains(ref)) found.add(ref);
    if (found.length >= max) break;
  }
  return found;
}

/// A piece of HTML source, by what it is (for colouring the Source view).
class SourceToken {
  SourceToken(this.kind, this.text);

  /// 'text' | 'tag' | 'attr' | 'string' | 'comment'
  final String kind;
  String text;
  Map<String, Object?> toJson() => {'kind': kind, 'text': text};
}

final _rawText = RegExp(r'^<(script|style|textarea|title)\b', caseSensitive: false);
final _open = RegExp(r'^<[!/?]?[a-zA-Z][^\s/>]*');
final _nameChar = RegExp(r'''[^\s=/>"']''');
final _name = RegExp(r'''^[^\s=/>"']+''');

String _sliceTo(String s, int from, int to) => s.substring(from, to > s.length ? s.length : to);

/// Split HTML source into coloured pieces. Lossless: the pieces joined are the input. It only
/// decides colours - the result is drawn as text, never as markup.
List<SourceToken> tokenizeHtml(String source) {
  final out = <SourceToken>[];
  void push(String kind, String text) {
    if (text.isEmpty) return;
    if (out.isNotEmpty && out.last.kind == kind) {
      out.last.text += text;
    } else {
      out.add(SourceToken(kind, text));
    }
  }

  var i = 0;
  final n = source.length;
  while (i < n) {
    final lt = source.indexOf('<', i);
    if (lt < 0) {
      push('text', source.substring(i));
      break;
    }
    push('text', source.substring(i, lt));
    i = lt;
    if (source.startsWith('<!--', i)) {
      final end = source.indexOf('-->', i + 4);
      final stop = end < 0 ? n : end + 3;
      push('comment', source.substring(i, stop));
      i = stop;
      continue;
    }
    final open = _open.firstMatch(_sliceTo(source, i, i + 80));
    if (open == null) {
      push('text', '<');
      i += 1;
      continue;
    }
    push('tag', open[0]!);
    final raw = _rawText.firstMatch(open[0]!)?[1]?.toLowerCase();
    i += open[0]!.length;
    while (i < n && source[i] != '>') {
      final c = source[i];
      if (c == '"' || c == "'") {
        final end = source.indexOf(c, i + 1);
        final stop = end < 0 ? n : end + 1;
        push('string', source.substring(i, stop));
        i = stop;
      } else if (_nameChar.hasMatch(c)) {
        final name = _name.firstMatch(_sliceTo(source, i, i + 200))?[0] ?? c;
        final before = out.isEmpty ? null : out.last;
        push(
          before != null && before.kind == 'text' && before.text.endsWith('=') ? 'string' : 'attr',
          name,
        );
        i += name.length;
      } else {
        push(c == '/' ? 'tag' : 'text', c);
        i += 1;
      }
    }
    if (i < n) {
      push('tag', '>');
      i += 1;
    }
    if (raw != null) {
      final close = source.toLowerCase().indexOf('</$raw', i);
      final stop = close < 0 ? n : close;
      push('text', source.substring(i, stop));
      i = stop;
    }
  }
  return out;
}

/// The frame's height is the host's: a number of pixels between these.
const frameMinHeight = 120;
const frameMaxHeight = 800;

int clampFrameHeight(num height) {
  final h = height.isFinite ? (height + 0.5).floor() : 300;
  return h < frameMinHeight ? frameMinHeight : (h > frameMaxHeight ? frameMaxHeight : h);
}
