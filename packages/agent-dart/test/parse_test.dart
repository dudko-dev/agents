// parse.dart: the salvage of small models' output - it never throws and never surfaces JSON.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

void main() {
  group('planner', () {
    test('a clean object', () {
      final r = parsePlannerResponse('{"reply":"ok","plan":["a","b"],"skills":["s"]}');
      expect(r.reply, 'ok');
      expect(r.plan, ['a', 'b']);
      expect(r.skills, ['s']);
    });

    test('fenced, with prose around it and a <think> block', () {
      final r = parsePlannerResponse(
        '<think>hmm {"plan":["no"]}</think>Sure:\n```json\n{"reply":"r","plan":["x"]}\n```',
      );
      expect(r.plan, ['x']);
    });

    test('truncated mid-array: the complete strings are kept, the fragment dropped', () {
      final r = parsePlannerResponse('{"reply":"r","plan":["one","two","thr');
      expect(r.reply, 'r');
      expect(r.plan, ['one', 'two']);
    });

    test('a truncated plan does not sweep in later fields', () {
      final r = parsePlannerResponse('{"plan":["a"], "skills":["s1"');
      expect(r.plan, ['a']);
    });

    test('plain prose is the reply; raw JSON never is', () {
      expect(parsePlannerResponse('Just text.').reply, 'Just text.');
      expect(parsePlannerResponse('{"tool": broken').reply, '');
    });

    test('steps are trimmed, de-duplicated (case-insensitive), capped', () {
      expect(normalizeSteps(['a', ' A ', '', 'b', 3]), ['a', 'b']);
      expect(normalizeSteps(List.generate(20, (i) => 's$i')), hasLength(12));
      expect(normalizeSteps('not a list'), isEmpty);
    });

    test('an unterminated <think> is reasoning to the end', () {
      expect(parsePlannerResponse('<think>still thinking about {"plan":["x"]}').plan, isEmpty);
      expect(stripThinking('a<thinking>b</thinking>c'), 'ac');
      expect(stripThinking('orphan</think>answer'), 'answer');
    });
  });

  group('executor', () {
    test('actions with args; bad entries dropped', () {
      final r = parseExecutorResponse(
        '{"reply":"doing","actions":[{"tool":"t","args":{"a":1}},{"tool":"u"},{"x":1},{"tool":"v","args":[1]}]}',
      );
      expect(r.reply, 'doing');
      expect(r.actions.map((a) => a.tool), ['t', 'u', 'v']);
      expect(r.actions.first.args, {'a': 1});
      expect(r.actions[2].args, isEmpty);
    });

    test('the first balanced object wins over a bare array (as in TypeScript)', () {
      final r = parseExecutorResponse('Here: [{"tool":"t","args":{}}]');
      expect(r.actions, isEmpty);
      expect(r.reply, '');
    });
  });

  group('replanner', () {
    test('a decision, else continue', () {
      expect(parseReplannerResponse('{"decision":"finish","reason":"done"}').decision, 'finish');
      final r = parseReplannerResponse('{"decision":"revise","reason":"x","plan":["a"]}');
      expect(r.decision, 'revise');
      expect(r.plan, ['a']);
      final junk = parseReplannerResponse('I think we are done here.');
      expect((junk.decision, junk.reason), ('continue', ''));
    });
  });

  group('plain text', () {
    test('the reply of an object, never raw JSON, code fences kept in prose', () {
      expect(parsePlainText('{"reply":"hi"}'), 'hi');
      expect(parsePlainText('{"actions":[]}'), '');
      expect(parsePlainText('Use:\n```js\nx()\n```'), 'Use:\n```js\nx()\n```');
      expect(parsePlainText('<think>x</think> Answer'), 'Answer');
    });
  });

  test('splitComplexityTag', () {
    final t = splitComplexityTag('[High] - Rework the query ');
    expect((t.description, t.complexity), ('Rework the query', 'high'));
    expect(splitComplexityTag('No tag').complexity, isNull);
  });

  test('looksLikeJson', () {
    expect(looksLikeJson(' {"a":1}'), isTrue);
    expect(looksLikeJson('text "reply": x'), isTrue);
    expect(looksLikeJson('Plain words.'), isFalse);
  });
}
