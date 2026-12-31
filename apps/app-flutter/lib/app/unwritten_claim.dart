// An answer that says it saved a file its run never wrote (the web app's
// `agent/unwritten-claim.ts`): a workspace path in the same sentence as a word that claims it was
// made, and not among the files or media of this answer. Conservative: a path only named ("I read
// /data.csv") is never one, nor is one inside a code block.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ChatMessageView;

/// A workspace path in an answer: from a `/`, segments, a file name with an extension.
final _path = RegExp(
  r'(^|[\s`'
  "'"
  r'"(\[«“„*_])(\/(?:[\p{L}\p{N}_.\-]+\/)*[\p{L}\p{N}_\-][\p{L}\p{N}_.\-]*\.[\p{L}\p{N}]{1,8})(?=$|[\s`'
  "'"
  r'")\]»”*_.,;:!?])',
  unicode: true,
);

/// Words that say a file was made: English, and the stems of the languages the web app checks.
final _claim = RegExp(
  r'\b(?:sav(?:e|ed|ing)|creat(?:e|ed|ing)|wr(?:ote|itten|ite|iting)|stor(?:e|ed)|export(?:ed)?|generat(?:ed)|put it|placed)\b'
  r'|сохран|созда|записа|створ|збереж|gespeichert|erstellt|geschrieben|angelegt|enregistr|sauvegard|créé|écrit|guardad|guardé|cread|creé|escrit|escribí|salv[aeo]|criad|gravad|salvat|scritt|zapisa|utworz',
  unicode: true,
  caseSensitive: false,
);

final _fence = RegExp(r'```[\s\S]*?```');

/// The paths [answer] says it saved, created or wrote and that are not in [written].
List<String> unwrittenClaims(String answer, Iterable<String> written) {
  final done = {for (final p in written) p.toLowerCase()};
  final text = answer.replaceAll(_fence, ' ');
  final out = <String>[];
  for (final m in _path.allMatches(text)) {
    final path = m[2]!;
    final start = m.start + m[1]!.length;
    final end = start + path.length;
    // The sentence around it (a dot in the path is not one).
    final before = text.substring(0, start);
    var from = before.lastIndexOf('\n');
    for (final stop in const ['. ', '! ', '? ']) {
      final at = before.lastIndexOf(stop);
      if (at > from) from = at;
    }
    final after = text.substring(end);
    var to = after.length;
    for (final stop in const ['\n', '. ', '! ', '? ']) {
      final at = after.indexOf(stop);
      if (at >= 0 && at < to) to = at;
    }
    final sentence = '${text.substring(from + 1, start)} ${after.substring(0, to)}';
    if (!_claim.hasMatch(sentence)) continue;
    if (done.contains(path.toLowerCase()) || out.contains(path)) continue;
    out.add(path);
  }
  return out;
}

/// The files an answer's run wrote or made: what [unwrittenClaims] reads as done.
Iterable<String> writtenPaths(ChatMessageView m) => [
  for (final f in m.writtenFiles) '${f['path']}',
  for (final f in m.media) f.path,
];
