// How a write to a site with access set up (`ApprovalView.siteWrite`, the core's
// `egress.siteHeaders`) is shown (agent-web-ui's `site-write.ts`).

import 'dart:convert';

import 'format.dart';

// What would be unseen, or would reorder the text around it, in a body shown to be agreed to:
// controls (but tab and the line's ends), direction marks and overrides, line and paragraph
// separators, the zero-width space and the invisibles. The joiners that words and emoji are
// written with stay.
final _unseen = RegExp(
  r'[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]',
);

String _written(Match char) => '\\u${char[0]!.codeUnitAt(0).toRadixString(16).padLeft(4, '0')}';

// Deeper than this a line is not indented further: the text shown stays in proportion to the body.
const _depthMax = 16;

final _token = RegExp(r'"(?:\\[\s\S]|[^"\\])*"|[{}\[\]:,]|[^\s"{}\[\]:,]+');

/// JSON laid out on lines by the whitespace between its tokens alone: every token is copied as it
/// is written - a repeated key, a number no double holds, an escape.
String _laidOut(String json) {
  final tokens = [for (final m in _token.allMatches(json)) m[0]!];
  String line(int depth) => '\n${'  ' * depth.clamp(0, _depthMax)}';
  final out = StringBuffer();
  var depth = 0;
  for (var i = 0; i < tokens.length; i += 1) {
    final token = tokens[i];
    if (token == '{' || token == '[') {
      final close = token == '{' ? '}' : ']';
      if (i + 1 < tokens.length && tokens[i + 1] == close) {
        out.write('$token$close');
        i += 1;
      } else {
        depth += 1;
        out.write('$token${line(depth)}');
      }
    } else if (token == '}' || token == ']') {
      depth -= 1;
      out.write('${line(depth)}$token');
    } else if (token == ',') {
      out.write('$token${line(depth)}');
    } else {
      out.write(token == ':' ? ': ' : token);
    }
  }
  return out.toString();
}

/// The body of a write as a card shows it, whole: one sent as JSON laid out on lines (only the
/// whitespace between its tokens differs from what is sent), any other as it is. A character that
/// would be unseen or would reorder the text is written as `\uXXXX`.
String readableBody(String body, [String? contentType]) {
  var text = body;
  if (contentType?.startsWith('application/json') ?? false) {
    try {
      jsonDecode(body);
      text = _laidOut(body);
    } on FormatException {
      // Not JSON after all: as it is.
    }
  }
  return text.replaceAllMapped(_unseen, _written);
}

final _writes = RegExp(r'^(?:post|put|patch|delete)$', caseSensitive: false);

/// The one-line preview of a call's input (`previewValue`), but for a `web_fetch` that writes: its
/// method and address rather than its JSON.
String toolInputPreview(String name, Object? input) {
  if (name == 'web_fetch' && input is Map) {
    final method = input['method'];
    final url = input['url'];
    if (method is String && _writes.hasMatch(method) && url is String) {
      final at = Uri.tryParse(url);
      if (at != null && at.scheme == 'https' && at.host.isNotEmpty) {
        final port = at.hasPort && at.port != 443 ? ':${at.port}' : '';
        final query = at.hasQuery && at.query.isNotEmpty ? '?${at.query}' : '';
        return previewValue(
          '${method.toUpperCase()} ${at.host}$port${at.path.isEmpty ? '/' : at.path}$query',
        );
      }
    }
  }
  return previewValue(input);
}
