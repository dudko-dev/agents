// The pure parts of voice turn by turn held to agent-web-ui's TypeScript by what
// `tool/gen_voice_turns_fixtures.mjs` recorded (test/generated/voice_turns_cases.json).
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

typedef Json = Map<String, Object?>;

Object? run(String fn, List<Object?> a) => switch (fn) {
  'resumeOffset' => resumeOffset(a[0]! as String, a[1]! as int),
  'splitAtHeard' => () {
    final (read, unread) = splitAtHeard(a[0]! as String, a[1]! as int);
    return [read, unread];
  }(),
  'heardTail' => switch (a[2]) {
    final int max => heardTail(a[0]! as String, a[1]! as int, max),
    _ => heardTail(a[0]! as String, a[1]! as int),
  },
  'isOwnReading' => isOwnReading(a[0]! as String, a[1]! as String),
  'isReadingEcho' => isReadingEcho(a[0]! as String, a[1]! as String),
  'turnIntentQuestion' => () {
    final q = turnIntentQuestion(a[0]! as String);
    return {
      'question': q.question,
      'options': [
        for (final o in q.options) {'id': o.id, 'description': o.description},
      ],
      'context': q.context,
    };
  }(),
  _ => throw StateError(fn),
};

void main() {
  final file = jsonDecode(File('test/generated/voice_turns_cases.json').readAsStringSync()) as Json;

  test('the pause before what was said is sent is the web one', () {
    expect(voiceTurnsCountdownMs, file['countdownMs']);
  });

  test('every case answers as the TypeScript did', () {
    final cases = (file['cases']! as List).cast<Json>();
    expect(cases.length, greaterThan(2000));
    final wrong = <String>[];
    for (final c in cases) {
      final got = run(c['fn']! as String, (c['args']! as List).cast<Object?>());
      if (jsonEncode(got) != jsonEncode(c['out'])) {
        wrong.add('${jsonEncode(c)}\n  got ${jsonEncode(got)}');
      }
    }
    expect(wrong.take(5), isEmpty, reason: '${wrong.length} differ');
  });

  test('the fixtures are up to date (tool/gen_voice_turns_fixtures.mjs --check)', () {
    final r = Process.runSync('node', ['tool/gen_voice_turns_fixtures.mjs', '--check']);
    expect(r.exitCode, 0, reason: '${r.stdout}${r.stderr}');
  });
}
