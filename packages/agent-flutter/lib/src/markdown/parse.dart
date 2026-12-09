// The answers' Markdown as a tree: a line-for-line port of @dudko.dev/agent-web-ui's `./markdown`
// parser (`parse.ts`, and `markdownSettled` of `stream.ts`). The nodes are the same JSON objects
// (`{ t: 'p', c: [...] }`, `{ t: 'link', href, c }`, ...), so the Dart tree can be compared with the
// web one: `test/markdown_test.dart` holds it equal to the TypeScript parser's on a corpus
// (`tool/markdown_corpus.json`, recorded by `tool/gen_ui_data.mjs`).
//
// Model output is untrusted: raw HTML is text (no node is markup or carries an attribute); a link
// only through [safeHref] (`http(s)://` or `mailto:`, then no blank, never decoded); a file link
// only to a workspace path, percent-decoded BEFORE the check; a link's words hold no link; no
// picture (`![a](…)` is `!` and a link). LINEAR on any text (code spans in one pass, brackets and
// destinations from lookups, list nesting bounded).

import '../state/json.dart';

/// The longest workspace path.
const _pathMax = 512;
const _destMax = 9 * _pathMax;
const _titleMax = _pathMax;
const _listNestingMax = 8;

/// A workspace path: absolute, no `..` / `.` / empty segment, no `//host`, no backslash or
/// control character, never normalised (`workspacePathOf`).
String? workspacePathOf(String raw) {
  if (raw.length < 2 || raw.length > _pathMax) return null;
  if (raw[0] != '/' || raw[1] == '/') return null;
  if (RegExp(r'[\u0000-\u001f\u007f\\]').hasMatch(raw)) return null;
  for (final s in raw.substring(1).split('/')) {
    if (s.isEmpty || s == '.' || s == '..' || s.trim() != s) return null;
  }
  return raw;
}

String _decoded(String s) {
  if (!s.contains('%')) return s;
  try {
    return Uri.decodeComponent(s);
  } catch (_) {
    return s;
  }
}

final _safeHref = RegExp(r'^(https?:\/\/|mailto:)[^\s]+$', caseSensitive: false);

/// The URL a link may point to, or null: `http://`, `https://` or `mailto:` (any case), then no
/// blank at all - as the text holds it, never decoded. Blanks around it are dropped.
String? safeHref(String url) {
  final u = url.trim();
  return _safeHref.hasMatch(u) ? u : null;
}

/// The workspace path a link's destination names, or null.
String? workspaceLinkPath(String raw) {
  final runs = parseMarkdownInline('[x]($raw)');
  return runs.length == 1 && runs[0]['t'] == 'file' ? runs[0]['path'] as String : null;
}

final _unicodeSpace = RegExp(r'\s');
final _wordChar = RegExp(r'[\p{L}\p{N}]', unicode: true);

bool _spaceCode(int code) =>
    code == 32 ||
    (code >= 9 && code <= 13) ||
    (code > 127 && _unicodeSpace.hasMatch(String.fromCharCode(code)));

bool _isSpace(String? c) => c == null || _spaceCode(c.codeUnitAt(0));

bool _isWord(String? c) {
  if (c == null) return false;
  final code = c.codeUnitAt(0);
  if (code < 128) {
    return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  }
  return _wordChar.hasMatch(c);
}

final _urlStart = RegExp(r'^https?:\/\/', caseSensitive: false);
final _urlTail = RegExp(r'''[.,;:!?'")\]]+$''');
final _tailMarkers = RegExp(r'(?<![*_~`])[*_~`]+$');
final _spacedBody = RegExp(r'^ .* $', dotAll: true);

List<int> _nextOf(String text, bool Function(int code) test) {
  final next = List<int>.filled(text.length + 1, text.length);
  for (var i = text.length - 1; i >= 0; i--) {
    next[i] = test(text.codeUnitAt(i)) ? i : next[i + 1];
  }
  return next;
}

void _pushText(List<Json> out, String v) {
  if (v.isEmpty) return;
  if (out.isNotEmpty && out.last['t'] == 'text') {
    out.last['v'] = '${out.last['v']}$v';
  } else {
    out.add({'t': 'text', 'v': v});
  }
}

String? _at(String s, int i) => i >= 0 && i < s.length ? s[i] : null;

class _Delim {
  _Delim(this.ch, this.n, this.open, this.close, {this.lead = false});
  final String ch;
  final int n;
  final bool open;
  final bool close;
  final bool lead;
  int? match;
}

/// Inline runs of one paragraph, heading, list item or table cell (`parseMarkdownInline`).
/// `tail`: the end of a text still being written; `words`: the words of a link.
List<Json> parseMarkdownInline(
  String source, [
  int depth = 0,
  bool tail = false,
  bool words = false,
]) {
  final text = tail ? source.replaceFirst(_tailMarkers, '') : source;
  if (depth > 8) {
    return text.isEmpty
        ? []
        : [
            {'t': 'text', 'v': text},
          ];
  }
  final n = text.length;
  final closeBracket = _nextOf(text, (c) => c == 93);
  final closeParen = _nextOf(text, (c) => c == 41);
  final newline = _nextOf(text, (c) => c == 10);
  final space = _nextOf(text, _spaceCode);
  final runs = <int, List<int>>{};
  for (var i = 0; i < n;) {
    if (text[i] != '`') {
      i++;
      continue;
    }
    var j = i;
    while (j < n && text[j] == '`') {
      j++;
    }
    (runs[j - i] ??= []).add(i);
    i = j;
  }
  final cursor = <int, int>{};

  Map<String, List<int>>? lookups;
  Map<String, List<int>> look() => lookups ??= {
    'lt': _nextOf(text, (c) => c == 60),
    'gt': _nextOf(text, (c) => c == 62),
    'openParen': _nextOf(text, (c) => c == 40),
    'dq': _nextOf(text, (c) => c == 34),
    'sq': _nextOf(text, (c) => c == 39),
    'solid': _nextOf(text, (c) => !_spaceCode(c)),
  };

  // A file link: {path, end}, 'open' or null.
  Object? readFileLink(int start) {
    final x = look();
    final line = newline[start];
    final p = x['solid']![start];
    if (p >= n || p > line) return null;
    int from;
    int to;
    int after;
    if (text[p] == '<') {
      from = p + 1;
      if (from < n && text[from] != '/') return null;
      to = x['gt']![from];
      final lt = x['lt']![from];
      final bad = lt < line ? lt : line;
      if (to >= n) return bad >= n && n - from <= _destMax ? 'open' : null;
      if (bad < to || to - from > _destMax) return null;
      after = to + 1;
    } else if (text[p] == '/') {
      from = p;
      if (_at(text, p + 1) == '/') return null;
      to = space[p] < closeParen[p] ? space[p] : closeParen[p];
      var bad = x['lt']![p];
      if (x['gt']![p] < bad) bad = x['gt']![p];
      if (x['openParen']![p] < bad) bad = x['openParen']![p];
      if (to >= n) return bad >= n && n - from <= _destMax ? 'open' : null;
      if (bad < to || to - from > _destMax) return null;
      after = to;
    } else {
      return null;
    }
    final path = workspacePathOf(_decoded(text.substring(from, to)));
    if (path == null) return null;
    var q = x['solid']![after];
    if (q > line) return null;
    if (q >= n) return 'open';
    if ((text[q] == '"' || text[q] == "'") && q > after) {
      final shut = (text[q] == '"' ? x['dq']! : x['sq']!)[q + 1];
      if (shut >= n) return line >= n && n - q <= _titleMax ? 'open' : null;
      if (shut > line || shut - q > _titleMax) return null;
      q = x['solid']![shut + 1];
      if (q > line) return null;
      if (q >= n) return 'open';
    }
    return text[q] == ')' ? (path: path, end: q) : null;
  }

  var readAt = -1;
  Object? read;
  Object? fileLinkAt(int close) {
    if (close != readAt) {
      readAt = close;
      read = readFileLink(close + 2);
    }
    return read;
  }

  final tokens = <Object>[]; // Json | _Delim
  void flush(int from, int to) {
    var at = from;
    while (at < to) {
      final nl = newline[at] < to ? newline[at] : to;
      if (nl > at) tokens.add({'t': 'text', 'v': text.substring(at, nl)});
      if (nl < to) tokens.add({'t': 'br'});
      at = nl + 1;
    }
  }

  var plain = 0;
  var i = 0;
  while (i < n) {
    final c = text[i];
    if (c == '`') {
      var j = i;
      while (j < n && text[j] == '`') {
        j++;
      }
      final len = j - i;
      final positions = runs[len]!;
      var k = cursor[len] ?? 0;
      while (k < positions.length && positions[k] <= i) {
        k++;
      }
      cursor[len] = k;
      if (k < positions.length) {
        flush(plain, i);
        final end = positions[k];
        cursor[len] = k + 1;
        final body = text.substring(j, end).replaceAll('\n', ' ');
        final v = _spacedBody.hasMatch(body) && body.trim().isNotEmpty
            ? body.substring(1, body.length - 1)
            : body;
        final path = !words && v.contains('/') ? workspacePathOf(v) : null;
        tokens.add(path != null ? {'t': 'code', 'v': v, 'path': path} : {'t': 'code', 'v': v});
        i = plain = end + len;
      } else if (tail) {
        flush(plain, i);
        final body = text.substring(j).replaceAll('\n', ' ');
        tokens.add({
          't': 'code',
          'v': body.startsWith(' ') && body.trim().isNotEmpty ? body.substring(1) : body,
        });
        i = plain = n;
      } else {
        i = j;
      }
      continue;
    }
    if (c == '[') {
      final close = closeBracket[i + 1];
      if (close < n && close > i + 1 && close < newline[i] && _at(text, close + 1) == '(') {
        final end = closeParen[close + 2];
        final href = end < n && space[close + 2] >= end
            ? safeHref(text.substring(close + 2, end))
            : null;
        if (href != null) {
          flush(plain, i);
          tokens.add({
            't': 'link',
            'href': href,
            'c': parseMarkdownInline(text.substring(i + 1, close), depth + 1, false, true),
          });
          i = plain = end + 1;
          continue;
        }
        final file = fileLinkAt(close);
        if (file is ({String path, int end})) {
          flush(plain, i);
          tokens.add({
            't': 'file',
            'path': file.path,
            'c': parseMarkdownInline(text.substring(i + 1, close), depth + 1, false, true),
          });
          i = plain = file.end + 1;
          continue;
        }
        if (tail && (file == 'open' || (end >= n && space[close + 2] >= n))) {
          flush(plain, i);
          tokens.addAll(parseMarkdownInline(text.substring(i + 1, close), depth + 1, false, true));
          i = plain = n;
          continue;
        }
      }
      if (tail && newline[i] >= n && (close >= n || close == n - 1)) {
        flush(plain, i);
        if (close >= n) {
          i = plain = i + 1;
          continue;
        }
        tokens.addAll(parseMarkdownInline(text.substring(i + 1, close), depth + 1));
        i = plain = n;
        continue;
      }
      i++;
      continue;
    }
    if (!words &&
        (c == 'h' || c == 'H') &&
        _urlStart.hasMatch(text.substring(i, i + 8 > n ? n : i + 8)) &&
        !_isWord(_at(text, i - 1))) {
      var end = space[i];
      for (var k = i; k < end; k++) {
        if ('<>()'.contains(text[k])) {
          end = k;
          break;
        }
      }
      final url = text.substring(i, end).replaceFirst(_urlTail, '');
      if (url.length > 8) {
        flush(plain, i);
        tokens.add({
          't': 'link',
          'href': url,
          'c': [
            {'t': 'text', 'v': url},
          ],
        });
        i = plain = i + url.length;
        continue;
      }
      i++;
      continue;
    }
    if (c == '*' || c == '_' || c == '~') {
      var j = i;
      while (j < n && text[j] == c) {
        j++;
      }
      final before = _at(text, i - 1);
      final after = _at(text, j);
      var open = !_isSpace(after);
      var close = !_isSpace(before);
      if (c == '_' && _isWord(before) && _isWord(after)) open = close = false;
      final len = j - i;
      if ((c == '~' && len != 2) || (!open && !close)) {
        i = j;
        continue;
      }
      flush(plain, i);
      final sizes = c == '~'
          ? const [2]
          : len == 1
          ? const [1]
          : len == 2
          ? const [2]
          : open && !close
          ? const [2, 1]
          : const [1, 2];
      var used = 0;
      for (final size in sizes) {
        tokens.add(_Delim(c, size, open, close, lead: !_isWord(before)));
        used += size;
      }
      if (len > used) tokens.add({'t': 'text', 'v': c * (len - used)});
      i = plain = j;
      continue;
    }
    i++;
  }
  flush(plain, n);

  final stacks = List.generate(6, (_) => <int>[]);
  int kindOf(_Delim tok) => (tok.ch == '*' ? 0 : (tok.ch == '_' ? 2 : 4)) + tok.n - 1;
  for (var idx = 0; idx < tokens.length; idx++) {
    final tok = tokens[idx];
    if (tok is! _Delim) continue;
    final own = stacks[kindOf(tok)];
    final top = own.isNotEmpty ? own.last : -1;
    if (tok.close && top >= 0 && top < idx - 1) {
      own.removeLast();
      (tokens[top] as _Delim).match = idx;
      tok.match = top;
      for (final st in stacks) {
        while (st.isNotEmpty && st.last > top) {
          st.removeLast();
        }
      }
      continue;
    }
    if (tok.open) own.add(idx);
  }
  if (tail) {
    final open = [for (final s in stacks) ...s]..sort((a, b) => b - a);
    for (final idx in open) {
      final opener = tokens[idx] as _Delim;
      if (!opener.lead) continue;
      opener.match = tokens.length;
      tokens.add(_Delim(opener.ch, opener.n, false, true)..match = idx);
    }
  }

  final root = <Json>[];
  final frames = <({List<Json> out, Json? node, int until})>[(out: root, node: null, until: -1)];
  for (var idx = 0; idx < tokens.length; idx++) {
    final tok = tokens[idx];
    final frame = frames.last;
    if (tok is! _Delim) {
      final j = tok as Json;
      if (j['t'] == 'text') {
        _pushText(frame.out, j['v'] as String);
      } else {
        frame.out.add(j);
      }
      continue;
    }
    if (tok.match != null && tok.match! > idx) {
      final children = <Json>[];
      final node = <String, Object?>{
        't': tok.ch == '~' ? 'del' : (tok.n == 2 ? 'strong' : 'em'),
        'c': children,
      };
      frames.add((out: children, node: node, until: tok.match!));
      continue;
    }
    if (tok.match != null && frame.until == idx && frame.node != null) {
      frames.removeLast();
      frames.last.out.add(frame.node!);
      continue;
    }
    _pushText(frame.out, tok.ch * tok.n);
  }
  return root;
}

// ── blocks ──

final _fence = RegExp(r'^([ \t]*)(`{3,}|~{3,})\s*([\w+#.-]*)');
final _heading = RegExp(r'^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$');
final _hr = RegExp(r'^ {0,3}([-*_])(?:\s*\1){2,}\s*$');
final _bullet = RegExp(r'^( *)([-*+])\s+(.*)$');
final _ordered = RegExp(r'^( *)(\d{1,9})[.)]\s+(.*)$');
final _quote = RegExp(r'^ {0,3}>\s?(.*)$');
final _tableRule = RegExp(r'^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$');

List<String> _cells(String line) {
  var s = line.trim();
  if (s.startsWith('|')) s = s.substring(1);
  if (s.endsWith('|') && !s.endsWith(r'\|')) s = s.substring(0, s.length - 1);
  final out = <String>[];
  final cur = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (s[i] == r'\' && _at(s, i + 1) == '|') {
      cur.write('|');
      i++;
    } else if (s[i] == '|') {
      out.add(cur.toString().trim());
      cur.clear();
    } else {
      cur.write(s[i]);
    }
  }
  out.add(cur.toString().trim());
  return out;
}

String? _alignOf(String cell) {
  final c = cell.trim();
  final left = c.startsWith(':');
  final right = c.endsWith(':');
  return left && right ? 'center' : (right ? 'right' : (left ? 'left' : null));
}

bool _startsBlock(String line, String? next) =>
    _fence.hasMatch(line) ||
    _heading.hasMatch(line) ||
    _hr.hasMatch(line) ||
    _bullet.hasMatch(line) ||
    _ordered.hasMatch(line) ||
    _quote.hasMatch(line) ||
    (line.contains('|') && next != null && _tableRule.hasMatch(next) && next.contains('-'));

/// The blocks of a Markdown text (`parseMarkdown`). `streaming`: an answer still being written.
List<Json> parseMarkdown(String text, [int depth = 0, bool streaming = false]) {
  final lines = text.replaceAll(RegExp(r'\r\n?'), '\n').split('\n');
  final out = <Json>[];
  var i = 0;
  bool last(int k) => streaming && k >= lines.length - 1;
  String? lineAt(int k) => k < lines.length ? lines[k] : null;
  while (i < lines.length) {
    final line = lines[i];
    if (line.trim().isEmpty) {
      i++;
      continue;
    }
    final fence = _fence.firstMatch(line);
    if (fence != null) {
      final body = <String>[];
      final indent = RegExp('^[ \\t]{0,${fence[1]!.length}}');
      i++;
      while (i < lines.length && !lines[i].trimLeft().startsWith(fence[2]!)) {
        body.add(lines[i++].replaceFirst(indent, ''));
      }
      i++;
      out.add({'t': 'code', 'lang': fence[3] ?? '', 'v': body.join('\n')});
      continue;
    }
    final heading = _heading.firstMatch(line);
    if (heading != null) {
      out.add({
        't': 'h',
        'level': heading[1]!.length,
        'c': parseMarkdownInline(heading[2]!, 0, last(i)),
      });
      i++;
      continue;
    }
    if (_hr.hasMatch(line)) {
      out.add({'t': 'hr'});
      i++;
      continue;
    }
    if (_quote.hasMatch(line) && depth < 4) {
      final body = <String>[];
      while (i < lines.length && _quote.hasMatch(lines[i])) {
        body.add(_quote.firstMatch(lines[i++])![1]!);
      }
      out.add({
        't': 'quote',
        'c': parseMarkdown(body.join('\n'), depth + 1, streaming && i >= lines.length),
      });
      continue;
    }
    final next = lineAt(i + 1);
    if (line.contains('|') && next != null && _tableRule.hasMatch(next) && next.contains('-')) {
      final head = _cells(line);
      final align = _cells(next).map(_alignOf).toList();
      i += 2;
      final rows = <Object?>[];
      while (i < lines.length && lines[i].trim().isNotEmpty && lines[i].contains('|')) {
        final row = _cells(lines[i]);
        var open = -1;
        if (last(i)) {
          for (var k = 0; k < row.length; k++) {
            if (row[k] != '') open = k;
          }
        }
        i++;
        rows.add([
          for (var k = 0; k < head.length; k++)
            parseMarkdownInline(k < row.length ? row[k] : '', 0, k == open),
        ]);
      }
      out.add({
        't': 'table',
        'align': align,
        'head': [for (final h in head) parseMarkdownInline(h)],
        'rows': rows,
      });
      continue;
    }
    if (_bullet.hasMatch(line) || _ordered.hasMatch(line)) {
      final ordered = !_bullet.hasMatch(line);
      final re = ordered ? _ordered : _bullet;
      final first = re.firstMatch(line)!;
      final indent = first[1]!.length;
      final items = <Json>[];
      final listBlock = <String, Object?>{
        't': 'list',
        'ordered': ordered,
        'start': ordered ? int.parse(first[2]!) : 1,
        'items': items,
      };
      while (i < lines.length) {
        final l = lines[i];
        final m = re.firstMatch(l);
        if (m != null && m[1]!.length <= indent + 1) {
          items.add({'c': parseMarkdownInline(m[3]!, 0, last(i))});
          i++;
          continue;
        }
        final nested = _bullet.firstMatch(l) ?? _ordered.firstMatch(l);
        if (nested != null && nested[1]!.length > indent + 1 && items.isNotEmpty) {
          if (depth >= _listNestingMax) {
            items.add({'c': parseMarkdownInline(nested[3]!, 0, last(i))});
            i++;
            continue;
          }
          final subLines = <String>[];
          while (i < lines.length) {
            final s = _bullet.firstMatch(lines[i]) ?? _ordered.firstMatch(lines[i]);
            if (s == null || s[1]!.length <= indent + 1) break;
            subLines.add(lines[i++].substring(nested[1]!.length));
          }
          final sub = parseMarkdown(
            subLines.join('\n'),
            depth + 1,
            streaming && i >= lines.length,
          ).where((b) => b['t'] == 'list').firstOrNull;
          if (sub != null) items.last['sub'] = sub;
          continue;
        }
        if (l.trim().isNotEmpty &&
            RegExp(r'^\s+').hasMatch(l) &&
            !_startsBlock(l.trim(), lineAt(i + 1)) &&
            items.isNotEmpty) {
          final c = items.last['c'] as List<Json>;
          c.add({'t': 'br'});
          c.addAll(parseMarkdownInline(l.trim(), 0, last(i)));
          i++;
          continue;
        }
        break;
      }
      out.add(listBlock);
      continue;
    }
    final body = <String>[line];
    i++;
    while (i < lines.length &&
        lines[i].trim().isNotEmpty &&
        !_startsBlock(lines[i], lineAt(i + 1))) {
      body.add(lines[i++]);
    }
    out.add({
      't': 'p',
      'c': parseMarkdownInline(
        body.map((l) => l.trim()).join('\n'),
        0,
        streaming && i >= lines.length,
      ),
    });
  }
  return out;
}

final _fenceAny = RegExp(r'^[ \t]*(`{3,}|~{3,})');
final _markersOnly = RegExp(r'^[\s#>*+\-_|`~=:\d.)]{0,16}$');
final _ruleSoFar = RegExp(r'^[\s:|-]*$');

/// The part of a text still being written that is drawn now (`markdownSettled`): without what
/// its last line cannot yet be told to be.
String markdownSettled(String text) {
  final lines = text.split('\n');
  final n = lines.length;
  String? fence;
  for (var i = 0; i < n - 1; i++) {
    final line = lines[i];
    if (fence != null) {
      if (line.trimLeft().startsWith(fence)) fence = null;
    } else {
      final m = _fenceAny.firstMatch(line);
      if (m != null) fence = m[1];
    }
  }
  final lastLine = lines[n - 1];
  String cut(int count) => lines.sublist(0, n - count).join('\n') + (n > count ? '\n' : '');
  if (fence != null) {
    final t = lastLine.trim();
    return t.isEmpty || fence.startsWith(t) ? cut(1) : text;
  }
  bool pipes(String? l) => l != null && l.contains('|');
  bool blank(String? l) => l == null || l.trim().isEmpty;
  bool inTable(int k) => k >= 0 && pipes(lines[k]) && !blank(lines[k]);
  if (n >= 2 &&
      lines[n - 2].trimLeft().startsWith('|') &&
      _ruleSoFar.hasMatch(lastLine) &&
      !inTable(n - 3)) {
    return cut(2);
  }
  if (lastLine.trimLeft().startsWith('|') && !inTable(n - 2)) return cut(1);
  if (lastLine.isNotEmpty && _markersOnly.hasMatch(lastLine)) return cut(1);
  return text;
}

/// The blocks of an answer still being written: what is settled, the end drawn as if closed.
List<Json> parseMarkdownStreamingText(String text) {
  final source = text.contains('\r') ? text.replaceAll(RegExp(r'\r\n?'), '\n') : text;
  return parseMarkdown(markdownSettled(source).replaceFirst(RegExp(r'\n$'), ''), 0, true);
}

/// A tree's plain text (for a screen reader's label, a copy).
String markdownPlainText(List<Json> blocks) {
  final out = StringBuffer();
  void inline(List<Object?> runs) {
    for (final r in runs) {
      if (r is! Map) continue;
      switch (r['t']) {
        case 'text' || 'code':
          out.write(r['v']);
        case 'br':
          out.write('\n');
        default:
          inline(r['c'] as List? ?? const []);
      }
    }
  }

  void block(Map<Object?, Object?> b) {
    switch (b['t']) {
      case 'p' || 'h':
        inline(b['c'] as List);
      case 'code':
        out.write(b['v']);
      case 'quote':
        for (final x in b['c'] as List) {
          block(x as Map);
        }
      case 'list':
        for (final item in b['items'] as List) {
          inline((item as Map)['c'] as List);
          out.write('\n');
          if (item['sub'] != null) block(item['sub'] as Map);
        }
      case 'table':
        for (final row in [b['head'], ...(b['rows'] as List)]) {
          out.write(
            (row as List)
                .map((c) {
                  final s = StringBuffer();
                  final keep = out.toString();
                  out.clear();
                  inline(c as List);
                  s.write(out);
                  out
                    ..clear()
                    ..write(keep);
                  return s;
                })
                .join(' | '),
          );
          out.write('\n');
        }
    }
    out.write('\n');
  }

  for (final b in blocks) {
    block(b);
  }
  return out.toString().trim();
}
