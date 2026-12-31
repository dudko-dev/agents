// Where reading an answer aloud stopped: the start of the sentence it was in, so that "finish
// reading" says it again from there, and where the text is cut to show it. A port of
// agent-web-ui's `voice/read-position.ts`. Pure.

import '../speak.dart' show speakableText;
import 'sentences.dart';

final _blank = RegExp(r'\s');
final _fence = RegExp(r'^[ \t]*(`{3,}|~{3,})', multiLine: true);
final _tableRow = RegExp(r'^[ \t]*\|');
final _blockStart = RegExp(r'^[ \t]*(?:[-*+]|\d+[.)]|#{1,6}|>)[ \t]');
final _blankLines = RegExp(r'^(?:[ \t]*\n)+');

/// The offset to read on from, when the first [heard] characters of [text] were said: the start of
/// the sentence the reading was in. Null: nothing is left to say.
int? resumeOffset(String text, int heard) {
  final segmenter = SentenceSegmenter();
  var at = 0;
  for (final piece in [...segmenter.push(text), ...segmenter.flush()]) {
    if (at + piece.length > heard) break;
    at += piece.length;
  }
  // Blanks between two sentences belong to neither.
  while (at < text.length && _blank.hasMatch(text[at])) {
    at++;
  }
  return speakableText(text.substring(at)).trim().isEmpty ? null : at;
}

/// What of a text was said, for the model: the last words before [offset], at most [max].
String heardTail(String text, int offset, [int max = 200]) {
  final said = text.substring(0, offset.clamp(0, text.length)).trimRight();
  if (said.length <= max) return said;
  final tail = said.substring(said.length - max);
  final space = tail.indexOf(' ');
  return '…${space >= 0 && space < max / 2 ? tail.substring(space + 1) : tail}';
}

/// Markdown cut at [offset] into what was read and what was not, without breaking a table or a
/// code block apart, and a list item only at its start.
(String read, String unread) splitAtHeard(String text, int offset) {
  if (offset <= 0) return ('', text);
  if (offset >= text.length) return (text, '');
  final head = text.substring(0, offset);
  final lineStart = head.lastIndexOf('\n') + 1;
  final blank = head.lastIndexOf('\n\n');
  final blockStart = blank < 0 ? 0 : blank + 2;
  final fences = _fence.allMatches(head).toList();
  var at = offset;
  if (fences.length.isOdd) {
    at = fences.last.start;
  } else if (_tableRow.hasMatch(text.substring(blockStart))) {
    at = blockStart;
  } else if (_blockStart.hasMatch(text.substring(lineStart))) {
    at = lineStart;
  }
  return (text.substring(0, at).trimRight(), text.substring(at).replaceFirst(_blankLines, ''));
}
