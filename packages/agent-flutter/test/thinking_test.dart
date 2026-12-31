// The thinking levels a chat offers (lib/src/controller/thinking.dart): the pure helpers the
// controllers share - agent-web-ui's tests/thinking.test.ts, case for case.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('the levels, in menu order; all by default', () {
    expect(thinkingChoices, ['auto', 'off', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(() => thinkingChoices.add('more'), throwsUnsupportedError);
    expect(isThinkingChoice('high'), isTrue);
    for (final v in <Object?>['none', 'minimal', 'MAX', '', null, 1, <String, Object?>{}]) {
      expect(isThinkingChoice(v), isFalse, reason: '$v');
    }
  });

  test('thinkingLevelsOf keeps the known levels, once, in menu order; none left = all', () {
    expect(thinkingLevelsOf(), thinkingChoices);
    expect(thinkingLevelsOf(['high', 'auto', 'high', 'bogus']), ['auto', 'high']);
    expect(thinkingLevelsOf(['bogus']), thinkingChoices);
    expect(thinkingLevelsOf(const []), thinkingChoices);
  });

  test("the initial level - the host's when offered, else auto, else the first offered", () {
    expect(initialThinkingOf(null, thinkingChoices), 'auto');
    expect(initialThinkingOf('low', thinkingChoices), 'low');
    expect(initialThinkingOf('low', ['auto', 'high']), 'auto');
    expect(initialThinkingOf('low', ['off', 'high']), 'off');
    expect(initialThinkingOf(null, ['medium', 'high']), 'medium');
  });

  test("what a run is given - auto nothing, off the core's none, the rest as they are", () {
    expect(thinkingRunLevelOf('auto'), isNull);
    expect(thinkingRunLevelOf('off'), 'none');
    for (final level in ['low', 'medium', 'high', 'xhigh', 'max']) {
      expect(thinkingRunLevelOf(level), level);
    }
  });

  test('guard: the state refuses a level not offered and tells only a change', () {
    var told = 0;
    final t = ThinkingChoiceState(
      () => told += 1,
      thinking: 'high',
      thinkingLevels: ['auto', 'high'],
    );
    expect(
      [t.current, t.levels, t.runLevel()],
      [
        'high',
        ['auto', 'high'],
        'high',
      ],
    );
    expect(t.set('low'), isFalse, reason: 'not offered');
    expect(t.set('none'), isFalse, reason: "not a choice (the core's word)");
    expect(t.set(null), isFalse);
    expect(t.set('high'), isTrue);
    expect(told, 0, reason: 'the same level is no change');
    expect(t.set('auto'), isTrue);
    expect([t.current, t.runLevel(), told], ['auto', null, 1]);
    // New levels: the current kept while offered; told once for the new list.
    t.offer(thinkingLevels: ['auto', 'off']);
    expect(
      [t.current, t.levels, told],
      [
        'auto',
        ['auto', 'off'],
        2,
      ],
    );
    t.offer(thinkingLevels: ['auto', 'off']);
    expect(told, 2, reason: 'the same list is no change');
    // The current one no longer offered: the start rule again.
    t.set('off');
    t.offer(thinkingLevels: ['low', 'high']);
    expect(
      [t.current, t.levels],
      [
        'low',
        ['low', 'high'],
      ],
    );
  });

  test(
    'sameThinkingLevels - compared after the menu rule (order, unknown entries, none = all)',
    () {
      expect(sameThinkingLevels(['high', 'auto'], ['auto', 'high']), isTrue);
      expect(sameThinkingLevels(null, thinkingChoices), isTrue);
      expect(sameThinkingLevels(null, const []), isTrue);
      expect(sameThinkingLevels(['auto', 'nope'], ['auto']), isTrue);
      expect(sameThinkingLevels(['auto', 'low'], ['auto', 'high']), isFalse);
      expect(sameThinkingLevels(['auto'], null), isFalse);
    },
  );

  test('a level the models do not offer: the default says so', () {
    final en = AgentLabels.english;
    expect(thinkingChoiceLabel(en, 'auto'), 'Default');
    expect(
      thinkingChoiceLabel(en, 'auto', fellBack: 'xhigh'),
      'Default (Extra high not available for these models)',
    );
    // Only the default says it.
    expect(thinkingChoiceLabel(en, 'high', fellBack: 'xhigh'), 'High');
  });
}
