// `ask_user` (tools/ask_user.dart): the input checks, the answer checks, the per-run cap, the
// time limit, a stop, a failed handler - and that the person's own words never reach an event.
// A consent-like boundary: each guard has a mutation check (see the PR).

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

const q = {
  'question': 'Which colour?',
  'options': [
    {'label': 'Red'},
    {'label': 'Blue', 'description': 'the sky'},
  ],
};

AskUserChannel channel(AskUserHandler h, {int timeoutMs = 300000, int maxPerRun = 3}) =>
    AskUserChannel(
      handler: h,
      settings: AskUserSettings(timeoutMs: timeoutMs, maxPerRun: maxPerRun),
    );

void main() {
  group('checkAskUserInput', () {
    test('cleans and accepts a good question (a bare string is a label)', () {
      final c = checkAskUserInput({
        'question': '  Pick\u0000 one  ',
        'options': ['A', 'B'],
      });
      expect(c.question, 'Pick one');
      expect(c.options.map((o) => o.label), ['A', 'B']);
      expect(c.multiple, isFalse);
    });

    test('refuses what breaks the bounds, saying what to fix', () {
      Matcher fails(String part) =>
          throwsA(isA<AskUserInputError>().having((e) => e.message, 'message', contains(part)));
      expect(() => checkAskUserInput('x'), fails('must be an object'));
      expect(() => checkAskUserInput({'question': '', 'options': []}), fails('non-empty text'));
      expect(
        () => checkAskUserInput({
          'question': 'q' * 501,
          'options': ['a', 'b'],
        }),
        fails('keep it to 500'),
      );
      expect(
        () => checkAskUserInput({
          'question': 'q',
          'options': ['a'],
        }),
        fails('give 2 to 6'),
      );
      expect(
        () => checkAskUserInput({'question': 'q', 'options': List.filled(7, 'x')}),
        fails('give 2 to 6'),
      );
      expect(
        () => checkAskUserInput({
          'question': 'q',
          'options': ['Same', ' same '],
        }),
        fails('labels must differ'),
      );
      expect(
        () => checkAskUserInput({
          'question': 'q',
          'options': ['a' * 81, 'b'],
        }),
        fails('keep it to 80'),
      );
      expect(
        () => checkAskUserInput({
          'question': 'q',
          'options': ['a', 'b'],
          'multiple': 'yes',
        }),
        fails('"multiple" must be true or false'),
      );
    });
  });

  group('checkAskUserAnswer', () {
    final question = checkAskUserInput(q);
    test('a label that was offered', () {
      expect(
        checkAskUserAnswer(question, const AskUserChoice(['Red'])).value,
        isA<AskUserChoice>(),
      );
      expect(checkAskUserAnswer(question, const AskUserChoice(['Green'])).value, isNull);
      expect(checkAskUserAnswer(question, const AskUserChoice([])).value, isNull);
      // One unless multiple.
      expect(checkAskUserAnswer(question, const AskUserChoice(['Red', 'Blue'])).value, isNull);
      expect(checkAskUserAnswer(question, const AskUserChoice(['Red', 'Red'])).value, isNull);
    });

    test('own words only when allowed, cut at the cap', () {
      expect(checkAskUserAnswer(question, const AskUserOther('mine')).value, isNull);
      final open = checkAskUserInput({...q, 'allowOther': true});
      final long = checkAskUserAnswer(open, AskUserOther('w' * 2100)).value as AskUserOther;
      expect(long.other, '${'w' * 2000}... [truncated]');
      expect(checkAskUserAnswer(open, const AskUserOther('  ')).value, isNull);
    });
  });

  group('askTheUser', () {
    test('a choice: both events, the labels in the answered one', () async {
      final events = <AgentEvent>[];
      final text = await askTheUser(
        channel: channel((r, c) => const AskUserChoice(['Blue'])),
        raw: q,
        emit: events.add,
      );
      expect(text, 'The user chose: "Blue". Go on with that.');
      expect(events.first, isA<UserQuestionAskedEvent>());
      final answered = events.last.toJson();
      expect(answered, containsPair('action', 'choice'));
      expect(answered['choice'], ['Blue']);
      expect(answered['automatic'], false);
    });

    test("the person's own words go to the model, never into an event", () async {
      final events = <AgentEvent>[];
      final text = await askTheUser(
        channel: channel((r, c) => const AskUserOther('my secret plan')),
        raw: {...q, 'allowOther': true},
        emit: events.add,
      );
      expect(text, contains('my secret plan'));
      for (final e in events) {
        expect(e.toString(), isNot(contains('my secret plan')));
      }
      expect(events.last.toJson(), containsPair('action', 'other'));
    });

    test('past maxPerRun nobody is asked', () async {
      var asked = 0;
      final ch = channel((r, c) {
        asked += 1;
        return const AskUserDeclined();
      }, maxPerRun: 1);
      await askTheUser(channel: ch, raw: q);
      final text = await askTheUser(channel: ch, raw: q);
      expect(asked, 1);
      expect(text, contains('the most allowed'));
    });

    test('a bad input is not counted and asks nobody', () async {
      var asked = 0;
      final ch = channel((r, c) {
        asked += 1;
        return const AskUserDeclined();
      });
      await expectLater(
        askTheUser(channel: ch, raw: {'question': 'q'}),
        throwsA(isA<AskUserInputError>()),
      );
      expect(asked, 0);
      expect(ch.asked.count, 0);
    });

    test('the time limit: timeout, the host signal aborted, the clock resumed', () async {
      AbortSignal? host;
      var resumed = false;
      final events = <AgentEvent>[];
      final text = await askTheUser(
        channel: channel((r, c) {
          host = c.signal;
          return Completer<AskUserAnswer>().future;
        }, timeoutMs: 20),
        raw: q,
        emit: events.add,
        pause: () =>
            () => resumed = true,
      );
      expect(
        text,
        'The user did not answer in time. Do not ask again: go on with your best judgment, and say in your answer what you assumed.',
      );
      expect(host!.aborted, isTrue);
      expect(resumed, isTrue);
      expect(events.last.toJson(), containsPair('action', 'timeout'));
      expect(events.last.toJson(), containsPair('automatic', true));
    });

    test('a stop throws, after a stopped event', () async {
      final stop = AbortController();
      final events = <AgentEvent>[];
      Timer(const Duration(milliseconds: 10), stop.abort);
      await expectLater(
        askTheUser(
          channel: channel((r, c) => Completer<AskUserAnswer>().future),
          raw: q,
          signal: stop.signal,
          emit: events.add,
        ),
        throwsA(isA<AbortError>()),
      );
      expect(events.last.toJson(), containsPair('action', 'stopped'));
    });

    test('a failing handler and an answer that does not fit are "not answered"', () async {
      final events = <AgentEvent>[];
      final t1 = await askTheUser(
        channel: channel((r, c) => throw StateError('typed: my password')),
        raw: q,
        emit: events.add,
      );
      expect(t1, startsWith('The question could not be put to the user'));
      expect(events.last.toJson(), containsPair('reason', 'handler-error'));
      expect(events.map((e) => '$e').join(), isNot(contains('my password')));
      final t2 = await askTheUser(
        channel: channel((r, c) => const AskUserChoice(['Green'])),
        raw: q,
        emit: events.add,
      );
      expect(t2, startsWith('The question could not be put to the user'));
      expect(events.last.toJson(), containsPair('reason', 'invalid-answer'));
    });
  });

  test('resolveAskUser', () {
    expect(resolveAskUser(null), isNull);
    expect(resolveAskUser(false), isNull);
    expect(resolveAskUser(true)!.settings.maxPerRun, 3);
    expect(resolveAskUser(const AskUserConfig(timeoutMs: 0))!.settings.timeoutMs, 0);
    expect(() => resolveAskUser(const AskUserConfig(timeoutMs: -1)), throwsArgumentError);
    expect(() => resolveAskUser(const AskUserConfig(maxPerRun: 0)), throwsArgumentError);
  });

  test('toolResultForLog never logs the answer', () {
    expect(toolResultForLog('ask_user', 'my words'), '[the answer to the question is not logged]');
    expect(toolResultForLog('other', 'x'), 'x');
  });
}
