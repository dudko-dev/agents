// What a hit shows of a file or a message (apps/app's `knowledge/snippet.ts`): a few lines around
// the best match, each line cleaned and cut, the whole cut. A file's text is somebody's text - it
// can say anything, hold control characters, text-direction overrides or a line of a megabyte -
// so nothing of it reaches the model unless it went through [cleanLine]. Pure.

import 'limits.dart';
import 'tokenize.dart';

// Characters with no place in a line a model reads as data: C0 / C1 controls (a tab is a space),
// the soft hyphen, the Arabic letter mark, zero-width and text-direction characters, line /
// paragraph separators, the BOM, interlinear annotation marks.
final _invisible = RegExp(
  '[\x00-\x08\x0a-\x1f\x7f-\x9f\xad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]',
);
final _space = RegExp(r'\s+');

/// One line as plain text: invisible and control characters gone, white space one space, cut.
String cleanLine(String raw, [int max = SearchLimits.snippetLineChars]) {
  final head = raw.length > max * 8 ? raw.substring(0, max * 8) : raw;
  final text = head.replaceAll('\t', ' ').replaceAll(_invisible, '').replaceAll(_space, ' ').trim();
  final runes = text.runes;
  return runes.length > max ? '${String.fromCharCodes(runes.take(max))}…' : text;
}

/// A title or a path as one cleaned line.
String cleanTitle(String raw) => cleanLine(raw, SearchLimits.maxTitleChars);

/// The best line of a text for the words: the most of them; the first such line. -1: none.
int _bestLine(List<String> lines, Set<String> words) {
  var best = -1;
  var most = 0;
  for (var i = 0; i < lines.length; i++) {
    final found = {
      for (final s in tokenSpans(lines[i]))
        if (words.contains(s.token)) s.token,
    };
    if (found.length > most) {
      most = found.length;
      best = i;
    }
  }
  return best;
}

/// A long line cut around its first match (with … where it was cut), cleaned.
String _around(String line, Set<String> words, int max) {
  final chars = line.runes.toList();
  if (chars.length <= max) return cleanLine(line, max);
  TokenSpan? hit;
  for (final s in tokenSpans(line)) {
    if (words.contains(s.token)) {
      hit = s;
      break;
    }
  }
  // Where the match starts, in code points.
  final at = hit == null ? 0 : line.substring(0, hit.start).runes.length;
  var start = at - max ~/ 4;
  if (start > chars.length - max) start = chars.length - max;
  if (start < 0) start = 0;
  final end = start + max < chars.length ? start + max : chars.length;
  final piece = String.fromCharCodes(chars.sublist(start, end));
  return '${start > 0 ? '…' : ''}${cleanLine(piece, max)}${start + max < chars.length ? '…' : ''}';
}

/// A snippet: the lines shown (one line of the text per line), and which line matched best.
typedef Snippet = ({String text, int best});

/// The snippet of a chunk for the matched words: the best line and [context] lines either side
/// (blank ones left out), each cleaned and cut at [lineChars], the whole at [maxChars].
Snippet snippetOf(
  String text,
  Set<String> words, {
  int context = SearchLimits.snippetContextLines,
  int lineChars = SearchLimits.snippetLineChars,
  int maxChars = SearchLimits.snippetChars,
}) {
  final lines = text.split('\n');
  final found = _bestLine(lines, words);
  final best = found < 0 ? lines.indexWhere((l) => l.trim().isNotEmpty) : found;
  final at = best < 0 ? 0 : best;
  final shown = <({int i, String text})>[];
  final main = _around(
    at < lines.length ? lines[at] : '',
    words,
    lineChars < maxChars ? lineChars : maxChars,
  );
  shown.add((i: at, text: main));
  var size = main.length;
  for (var d = 1; d <= context; d++) {
    for (final i in [at - d, at + d]) {
      if (i < 0 || i >= lines.length) continue;
      final line = cleanLine(lines[i], lineChars);
      if (line.isEmpty) continue;
      if (size + line.length + 1 > maxChars) continue;
      size += line.length + 1;
      shown.add((i: i, text: line));
    }
  }
  shown.sort((a, b) => a.i.compareTo(b.i));
  return (text: shown.map((s) => s.text).join('\n'), best: at);
}
