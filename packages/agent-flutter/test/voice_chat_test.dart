// A conversation that drives a chat, by the chain: what is said runs the chat, its answer is said,
// both are the chat's messages; consent with and without autopilot; stopping, steering, questions;
// what ends it and what it lets go. Over a real core with a scripted model: agent-web-ui's
// `tests/voice-chat.test.ts`, case by case (a run of another tab apart: Dart follows none).
import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show ToolApprovalMode;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/voice_chat.dart';
import 'helpers/voice_clock.dart';

const _three = 'One thing. Two things. Three things.';
const _asking = VoiceChatApprovalStage.asking;
const _waiting = VoiceChatApprovalStage.waiting;

/// Until the conversation is done with all it was doing.
Future<void> _rest(Chained h, TestChat c) async {
  await until(() => !c.chat.value.isRunning, 'the run');
  await h.tick();
  await h.tick();
}

Future<void> _asked(Chained h, TestChat c) async {
  await until(() => c.pending.isNotEmpty, 'a request');
  await h.tick();
}

/// What the chat is answered when [said] is the reply to a question with these options.
Future<List<String>> _answersTo(
  List<String> labels,
  String said, {
  bool multiple = false,
  VoiceChatWords words = const VoiceChatWords(),
}) async {
  final chat = NotingChat({'isReady': true, 'isRunning': true});
  addTearDown(chat.dispose);
  final h = Chained(chat, words: words);
  await h.voice.start();
  chat.set({
    'pendingQuestions': [
      {
        'id': 'q',
        'question': 'Which?',
        'options': [
          for (final label in labels) {'label': label},
        ],
        'multiple': multiple,
        'allowOther': false,
      },
    ],
  });
  await h.tick();
  await h.say(said);
  await h.tick();
  h.voice.dispose();
  return [
    for (final c in chat.calls)
      if (c.startsWith('answer:q:')) c.substring(9),
  ];
}

void main() {
  test('guard: nothing happens before start: no microphone, no hold, no request', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat);
    await h.clock.advance(3600000);
    expect(h.mic.starts, 0);
    expect(h.now.session.microphone, VoiceMicrophone.off);
    expect(h.clock.pending, 0);
    await c.chat.run('write it');
    expect(c.kit.ran, ['fs_write notes.md'], reason: 'the chat asks about nothing');
  });

  test('what is said runs the chat, its answer is said, both are messages of the chat', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat);
    final seen = <String>[];
    h.voice.addListener(() => seen.add(h.now.heard));
    await h.voice.start();
    expect(h.now.session.microphone, VoiceMicrophone.on);
    expect(h.now.autopilot, isTrue);
    await h.say('hello there');
    await _rest(h, c);
    expect(c.said, ['user: hello there', 'assistant: $answerText']);
    expect(h.spoken, ['It is done.', 'Anything else?']);
    expect(seen, contains('hello there'), reason: 'the words are shown');
    expect(h.now.session.status, VoiceSessionStatus.listening);
    await h.clock.advance(3000);
    expect(h.now.seconds, greaterThanOrEqualTo(3));
    expect((await c.remembered()).join('\n'), contains('hello there'));
    h.voice.stop();
    expect(h.now.closed?.reason, VoiceChatCloseReason.stopped);
    expect(h.now.session.microphone, VoiceMicrophone.off);
    expect(h.mic.stops, h.mic.starts);
    await h.tick();
    expect(h.mic.recording, 0);
    expect(h.clock.pending, 0);
  });

  test('guard: the first answer of a conversation cannot be spoken over', () async {
    final c = await TestChat.open(answer: (_) => _three);
    final h = Chained(c.chat, openingGuardMs: voiceOpeningGuardMs);
    h.sound.auto = false;
    await h.voice.start();
    await h.say('hello there');
    await until(() => h.now.session.status == VoiceSessionStatus.speaking, 'the voice');
    await h.feed(true, 2400);
    expect(h.now.session.status, VoiceSessionStatus.speaking);
    await h.feed(true, 600);
    expect(h.now.session.status, isNot(VoiceSessionStatus.speaking));
  });

  test('the level of the microphone reaches the snapshot', () async {
    final h = Chained((await TestChat.open()).chat);
    await h.voice.start();
    void frame(double level) => h.mic.frame(VoiceFrame(speech: false, ms: 50, level: level));
    frame(0.42);
    expect(h.now.level, 0.4);
    frame(0.9);
    expect(h.now.level, 0.4, reason: 'not more often than ten times a second');
    await h.clock.advance(100);
    frame(0.9);
    expect(h.now.level, 0.9);
    h.voice.stop();
    expect(h.now.level, 0);
  });

  test('autopilot: a change of the workspace just runs; the chat’s mode is as it was', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat);
    await h.voice.start();
    await h.say('write the notes');
    await until(() => c.kit.ran.length == 1, 'the write');
    await _rest(h, c);
    expect(c.kit.ran, ['fs_write notes.md']);
    expect(h.spoken, ['It is done.', 'Anything else?'], reason: 'nothing was asked aloud');
    expect(c.chat.value.approvalMode, 'autopilot');
    h.voice.stop();
    await c.chat.run('write again');
    expect(c.kit.ran, hasLength(2), reason: 'after it the chat asks about nothing again');
  });

  test('guard: by default what cannot be undone runs at once, nothing read out or asked', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat, announce: false);
    final byDefault = VoiceChat(
      chat: c.chat,
      transport: VoiceChatChain(
        inputs: [h.mic.input],
        transcribe: (recorded, {required lang, required signal}) async => '',
      ),
    );
    expect(byDefault.announce, isFalse);
    byDefault.dispose();
    await h.voice.start();
    await h.say('mail Bob');
    await until(() => c.kit.ran.length == 1, 'the send');
    await _rest(h, c);
    expect(c.kit.ran, ['mail__send to Bob']);
    expect(h.now.approval, isNull);
    expect(h.spoken, ['It is done.', 'Anything else?']);
  });

  test('guard: by default, switched off by the phrase, what comes after is asked', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat, announce: false);
    await h.voice.start();
    c.kit.hold();
    await h.say('write the notes');
    await until(() => c.kit.ran.length == 1, 'the write');
    await h.say('ask me first');
    expect(h.now.autopilot, isFalse);
    c.kit.release();
    await _rest(h, c);
    await h.say('mail Bob');
    await _asked(h, c);
    await h.question();
    expect(c.kit.ran, ['fs_write notes.md']);
  });

  test(
    'guard: announcing: what cannot be undone is said aloud first, and runs after the wait',
    () async {
      final c = await TestChat.open();
      final h = Chained(c.chat);
      await h.voice.start();
      await h.say('mail Bob');
      await _asked(h, c);
      await h.stage(_waiting);
      expect(h.spoken.take(2), [
        'I am about to use send of mail, details on the screen.',
        'Speak now if I should ask first.',
      ]);
      final a = h.now.approval!;
      expect(a.id, c.pending.first.id);
      expect(a.name, 'mail__send');
      expect(a.input, {'text': 'to Bob'});
      expect(a.waitMs, 4000);
      await h.tick(3900);
      expect(c.kit.ran, isEmpty, reason: 'the wait is not over');
      await h.tick(900);
      await until(() => c.kit.ran.length == 1, 'the send');
      await _rest(h, c);
      expect(h.now.approval, isNull);
    },
  );

  test('guard: any speech in that time makes it a question; yes allows, no refuses', () async {
    for (final reply in ['yes', 'no']) {
      final c = await TestChat.open();
      final h = Chained(c.chat);
      await h.voice.start();
      await h.say('mail Bob');
      await _asked(h, c);
      await h.stage(_waiting);
      await h.say('hmm');
      await h.tick(10000);
      expect(c.kit.ran, isEmpty, reason: 'not by the wait');
      await h.question();
      expect(h.spoken.any((s) => s.startsWith('May I use send of mail')), isTrue);
      await h.tick(1000);
      await h.say(reply);
      await h.tick();
      await _rest(h, c);
      expect(c.kit.ran, reply == 'yes' ? ['mail__send to Bob'] : isEmpty);
      h.voice.dispose();
    }
  });

  test('guard: speaking over the announcement asks instead', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat);
    await h.voice.start();
    // Nothing is said before the request, so the first sentence is the announcement.
    h.sound.auto = false;
    await h.say('mail Bob');
    await _asked(h, c);
    await h.stage(VoiceChatApprovalStage.announcing);
    await h.tick();
    // Over the sentence being said.
    await h.feed(true, 600);
    await h.feed(false, 800);
    h.sound.auto = true;
    await h.sound.end();
    await h.tick(10000);
    expect(c.kit.ran, isEmpty);
    expect(h.now.approval?.stage, _asking);
  });

  test('guard: autopilot off: every change is asked, and the card can answer first', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat, autopilot: false);
    await h.voice.start();
    await h.say('write the notes');
    await _asked(h, c);
    await h.question();
    expect(h.now.approval?.stage, _asking);
    expect(h.spoken.any((s) => s.startsWith('May I use fs write')), isTrue);
    c.chat.approve(c.pending.first.id);
    await h.tick();
    expect(h.now.session.approval, isNull, reason: 'the question is taken back');
    expect(h.now.approval, isNull);
    await _rest(h, c);
    expect(c.kit.ran, ['fs_write notes.md']);
  });

  test('guard: without a reader of replies the voice only points at the card', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat, autopilot: false, reads: false);
    await h.voice.start();
    await h.say('write the notes');
    await _asked(h, c);
    await until(() => h.spoken.contains('Please answer on the screen.'), 'the pointer');
    await h.say('yes');
    await h.tick(60000);
    expect(c.kit.ran, isEmpty);
    expect(c.pending, hasLength(1));
  });

  test('guard: a question nobody answers clearly leaves the card', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat, autopilot: false);
    await h.voice.start();
    await h.say('write the notes');
    await _asked(h, c);
    await h.question();
    await h.tick(40000);
    expect(h.spoken, contains('Please answer on the screen.'));
    expect(c.pending, hasLength(1), reason: 'still on the card');
    expect(c.kit.ran, isEmpty);
    h.voice.stop();
    expect(c.pending, hasLength(1), reason: 'the end answers nothing');
  });

  test('guard: a request from before the conversation is asked, never run by it', () async {
    final c = await TestChat.open(mode: ToolApprovalMode.askWrites);
    final h = Chained(c.chat);
    unawaited(c.chat.run('write the notes'));
    await until(() => c.pending.isNotEmpty, 'the request');
    await h.voice.start();
    await h.tick();
    await h.question();
    await h.tick(10000);
    expect(c.kit.ran, isEmpty);
  });

  test('guard: autopilot off during the wait asks; back on is the button’s alone', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat);
    await h.voice.start();
    await h.say('mail Bob');
    await _asked(h, c);
    await h.stage(_waiting);
    h.voice.setAutopilot(false);
    await h.tick();
    expect(h.now.approval?.stage, _asking, reason: 'at once, not when the wait is over');
    await h.tick(10000);
    expect(c.kit.ran, isEmpty);
    await h.stage(_asking);
    h.voice.setAutopilot(true);
    expect(h.now.autopilot, isTrue);
  });

  test('guard: a phrase switches autopilot off, no phrase switches it on', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat);
    await h.voice.start();
    await h.say('Turn off the autopilot, please');
    await h.tick();
    expect(h.now.autopilot, isFalse);
    expect(h.allSpoken, startsWith('Autopilot is off.'));
    await until(() => c.said.length == 2, 'the record');
    expect(c.said, [
      'user: Turn off the autopilot, please',
      'assistant: Autopilot is off. Every request for approval waits for you.',
    ]);
    expect(c.model.calls, isEmpty, reason: 'no run for it');
    await h.say('turn autopilot on');
    await _rest(h, c);
    expect(h.now.autopilot, isFalse);
    expect(c.model.calls, isNotEmpty, reason: 'that is a request like any other');
  });

  test('guard: a request that also asks to be asked: off, and the request runs', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat);
    await h.voice.start();
    await h.say('ask me first before you write the notes');
    await _asked(h, c);
    expect(h.now.autopilot, isFalse);
    await h.tick(10000);
    expect(c.kit.ran, isEmpty);
  });

  test('“stop” stops the run and says so; a longer sentence steers it', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat);
    c.kit.hold();
    await h.voice.start();
    await h.say('write the notes');
    await until(() => c.kit.ran.length == 1, 'the tool');
    expect(h.now.session.working, isTrue);
    await h.say('and do not stop there');
    expect(c.chat.value.isRunning, isTrue, reason: 'it steers');
    expect([for (final q in c.chat.value.queued) q.text], ['and do not stop there']);
    await h.say('Stop, please.');
    await until(() => !c.chat.value.isRunning, 'the stop');
    c.kit.release();
    await h.tick();
    await until(() => c.said.contains('assistant: Stopped.'), 'the record');
    expect(c.said, contains('user: Stop, please.'));
    expect(h.spoken, contains('Stopped.'));
    expect(h.now.session.working, isFalse);
  });

  test('speaking over the voice does not stop the run', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat);
    c.kit.hold();
    await h.voice.start();
    await h.say('mail Bob');
    h.sound.auto = false;
    await _asked(h, c);
    await h.tick();
    await h.feed(true, 600);
    expect(c.chat.value.isRunning, isTrue);
    expect(c.pending, hasLength(1));
    c.kit.release();
  });

  /// The first sentence of an answer of three has been said, the second plays.
  Future<(TestChat, Chained)> reading() async {
    final c = await TestChat.open(answer: (_) => _three);
    final h = Chained(c.chat);
    h.sound.auto = false;
    await h.voice.start();
    await h.say('count');
    await until(() => h.sound.playing, 'the first sentence');
    await until(() => !c.chat.value.isRunning, 'the run');
    await h.sound.end();
    await until(() => h.sound.playing, 'the second');
    return (c, h);
  }

  test('an answer spoken over shows what was said; the whole is kept', () async {
    final (c, h) = await reading();
    h.sound.part = 0.6;
    await h.feed(true, 600);
    await h.tick();
    final answer = c.chat.value.messages.last;
    expect(answer.content, 'One thing. Two');
    expect(answer.written, _three);
  });

  test('the agent is told how far an answer spoken over was heard', () async {
    Future<String> next(TestChat c, Chained h) async {
      final from = c.model.calls.length;
      h.sound.auto = true;
      await h.say('go on');
      await until(() => c.model.calls.length > from && !c.chat.value.isRunning, 'the next run');
      return [for (final call in c.model.calls.skip(from)) call.user].join('\n');
    }

    final (c, h) = await reading();
    h.sound.part = 0.6;
    await h.feed(true, 600);
    await h.tick();
    final told = await next(c, h);
    expect(told, matches(RegExp(r'last words they heard[^"]*"One thing\. Two"')));
    expect(told, contains('They have not heard what follows'));

    // Spoken over before a word of it was heard: the message stays as it is.
    final d = await TestChat.open(answer: (_) => _three);
    final i = Chained(d.chat);
    i.sound.auto = false;
    i.sound.part = 0;
    await i.voice.start();
    await i.say('count');
    await until(() => i.sound.playing, 'the first sentence');
    await until(() => !d.chat.value.isRunning, 'the run');
    await i.feed(true, 600);
    await i.tick();
    expect(d.chat.value.messages.last.content, _three);
    expect(d.chat.value.messages.last.unheard, isTrue);
    expect(await next(d, i), contains('stopped it before they heard any of it'));
  });

  test(
    'a voice that failed stopped nothing: the answer stays whole, and no stop is told',
    () async {
      // Not a word of it made into sound, and its second sentence on.
      for (final broken in [RegExp('.'), RegExp('Two')]) {
        final c = await TestChat.open(answer: (_) => _three);
        final h = Chained(c.chat)..broken = broken;
        await h.voice.start();
        await h.say('count');
        await until(() => !c.chat.value.isRunning, 'the run');
        await h.tick();
        final answer = c.chat.value.messages.last;
        expect(answer.content, _three, reason: broken.pattern);
        expect(answer.unheard, isFalse, reason: broken.pattern);
        h.broken = null;
        final from = c.model.calls.length;
        await h.say('go on');
        await until(() => c.model.calls.length > from && !c.chat.value.isRunning, 'the next run');
        final told = [for (final call in c.model.calls.skip(from)) call.user].join('\n');
        expect(
          told,
          isNot(matches(RegExp('stopped it|They have not heard'))),
          reason: broken.pattern,
        );
      }
    },
  );

  test('a conversation that ends while an answer is said leaves it whole', () async {
    final (c, h) = await reading();
    h.voice.stop();
    await h.tick();
    expect(c.chat.value.messages.last.content, _three);

    final (d, i) = await reading();
    i.mic.fail(StateError('unplugged'));
    await i.tick();
    expect(i.now.closed?.reason, VoiceChatCloseReason.error);
    expect(d.chat.value.messages.last.content, _three);
  });

  test('a question of the model is said, and the words that follow answer it', () async {
    final c = await TestChat.open(askUser: true);
    final h = Chained(c.chat);
    await h.voice.start();
    await h.say('choose a city');
    await until(() => c.chat.value.pendingQuestions.length == 1, 'the question');
    await h.tick();
    await until(() => h.allSpoken.contains('London'), 'the options');
    expect(h.spoken.first, 'Which city?');
    await h.say('not sure');
    await h.tick();
    expect(h.allSpoken, contains('Please choose one of: Paris, London.'));
    expect(c.chat.value.pendingQuestions, hasLength(1));
    await h.say('Paris, please');
    await _rest(h, c);
    expect(c.chat.value.pendingQuestions, isEmpty);
    expect(c.model.calls.any((call) => call.results.any((r) => r.contains('Paris'))), isTrue);
    expect(c.said.last, startsWith('assistant: It is done.'));
  });

  test('guard: an option is answered by its own words, accents and all', () async {
    const words = VoiceChatWords(stopPhrases: ['stop', 'annule'], takeBackPhrases: ['oublie']);
    // [options, said, the answer; null: asked again]
    const cases = <(List<String>, String, String?)>[
      (['Dùng', 'Hủy'], 'Dừng', null),
      (['Läs', 'Radera'], 'Lås', null),
      (['Avó', 'Avô'], 'Avó', 'Avó'),
      (['Avó', 'Avô'], 'avô.', 'Avô'),
      (['Drucken', 'Drücken'], 'Drücken', 'Drücken'),
      (['Drucken', 'Drücken'], 'drucken', 'Drucken'),
      (['Läs', 'Lås'], 'Läs', 'Läs'),
      // Written without accents: the one option it can be, or a question again.
      (['Sí', 'No'], 'si', 'Sí'),
      (['Avó', 'Avô'], 'avo', null),
      (['是', '取消'], '不是', null),
      // A command as it is written is no option without its accents.
      (['Annulé', 'Livré'], 'annule', null),
      (['Annulé', 'Livré'], 'annulé', 'Annulé'),
      (['Oublié', 'Livré'], 'oublie', null),
      (['Oublie', 'Livré'], 'oublie', 'Oublie'),
      (['Annulé', 'Livré'], 'livre', 'Livré'),
      // "ё" and "е" are one letter, unless both are offered.
      (['Все', 'Ничего'], 'всё', 'Все'),
      (['Еще', 'Все'], 'ещё', 'Еще'),
      (['Все', 'Всё'], 'всё', 'Всё'),
    ];
    for (final (labels, said, answer) in cases) {
      expect(await _answersTo(labels, said, words: words), [
        if (answer != null) '{choice: [$answer]}',
      ], reason: '$labels: $said');
    }
  });

  test('guard: of several options said at once, each must be clear', () async {
    const options = ['Avó', 'Avô', 'Pai'];
    expect(await _answersTo(options, 'avó, pai', multiple: true), ['{choice: [Avó, Pai]}']);
    expect(await _answersTo(options, 'avo, pai', multiple: true), isEmpty);
  });

  test('guard: an option that is a command answers the question; no option of it stops', () async {
    // [options, said, what came of it]
    const cases = <(List<String>, String, String)>[
      (['Keep', 'Cancel'], 'Cancel', '{choice: [Cancel]}'),
      (['Go on', 'Stop'], 'stop', '{choice: [Stop]}'),
      (['Keep it', 'Forget it'], 'Forget it', '{choice: [Forget it]}'),
      (['Ask me', 'Go on'], 'Ask me', '{choice: [Ask me]}'),
      (['Paris', 'London'], 'Cancel', 'stopped'),
      // A question that takes the person's own words: a command is none of them.
      ([], 'the red one', '{other: the red one}'),
      ([], 'Stop.', 'stopped'),
    ];
    for (final (labels, said, expected) in cases) {
      final chat = NotingChat({'isReady': true, 'isRunning': true});
      addTearDown(chat.dispose);
      final h = Chained(chat);
      await h.voice.start();
      chat.set({
        'pendingQuestions': [
          {
            'id': 'q',
            'question': '?',
            'options': [
              for (final label in labels) {'label': label},
            ],
            'multiple': false,
            'allowOther': labels.isEmpty,
          },
        ],
      });
      await h.tick();
      await h.say(said);
      await h.tick();
      expect(
        [
          for (final c in chat.calls)
            if (c.startsWith('answer:q:')) c.substring(9) else if (c == 'stop') 'stopped',
        ],
        [expected],
        reason: '$labels: $said',
      );
      h.voice.dispose();
    }
  });

  test(
    'guard: a stop phrase answers one question: said again it stops, whatever is asked',
    () async {
      const cases = <(List<String>, List<String>)>[
        (['stop', 'cancel'], ['q1: Stop', 'stopped']),
        // Other words between them: it is an answer again, once.
        (['stop', 'go on', 'stop', 'stop'], ['q1: Stop', 'q2: Go on', 'q3: Stop', 'stopped']),
        // These are no answer, and no other matter.
        (['stop', 'I said stop!', 'stop'], ['q1: Stop', 'stopped']),
      ];
      for (final (said, expected) in cases) {
        final chat = StopOptions();
        addTearDown(chat.dispose);
        final h = Chained(chat);
        await h.voice.start();
        for (final (i, words) in said.indexed) {
          if (!chat.waits) chat.question('q${i + 1}');
          await h.tick();
          await h.say(words);
          await h.tick();
        }
        expect(chat.done, expected, reason: said.join(', '));
        h.voice.dispose();
      }
    },
  );

  test('guard: a stop phrase begun before its question was read out stops', () async {
    const cases = <(String, String, String)>[
      ('stop', 'before', 'stopped'),
      ('stop', 'over', 'stopped'),
      ('stop', 'unread', 'stopped'),
      ('stop', 'after', 'q: Stop'),
      ('go on', 'before', 'q: Go on'),
      ('go on', 'over', 'q: Go on'),
      ('ask me first', 'before', 'q: Ask me first'),
    ];
    for (final (said, at, expected) in cases) {
      final chat = StopOptions();
      addTearDown(chat.dispose);
      final h = Chained(chat);
      await h.voice.start();
      if (at == 'unread') h.broken = RegExp('.');
      if (at == 'before') {
        await h.feed(true, 200);
        h.mic.say(said);
        chat.question('q');
        await h.feed(true, 400);
        await h.feed(false, 800);
      } else {
        h.sound.auto = at != 'over';
        chat.question('q');
        await h.tick();
        if (at == 'over') {
          // The question was heard, and its options are being read.
          await h.sound.end();
          await h.tick();
          h.sound.part = 0.5;
        }
        expect(
          h.now.session.status,
          at == 'over' ? VoiceSessionStatus.speaking : VoiceSessionStatus.listening,
          reason: '$said, $at',
        );
        await h.say(said);
      }
      await h.tick();
      expect(chat.done, [expected], reason: '$said, $at');
      h.voice.dispose();
    }
  });

  test('silence closes it with the host’s words; a run under way is not silence', () async {
    final c = await TestChat.open();
    final h = Chained(
      c.chat,
      silenceTimeoutMs: 5000,
      words: const VoiceChatWords(silence: 'Bye for now.'),
    );
    c.kit.hold();
    await h.voice.start();
    await h.say('write the notes');
    await until(() => c.kit.ran.length == 1, 'the tool');
    await h.clock.advance(20000);
    expect(h.now.closed, isNull, reason: 'it works');
    c.kit.release();
    await _rest(h, c);
    await h.clock.advance(5000);
    await h.tick();
    expect(h.spoken, contains('Bye for now.'));
    await h.tick(15000);
    expect(h.now.closed?.reason, VoiceChatCloseReason.silence);
    expect(h.mic.stops, 1);
    expect(h.clock.pending, 0);
  });

  test('at its longest it says why and closes', () async {
    final h = Chained((await TestChat.open()).chat, maxDurationMs: 10000);
    await h.voice.start();
    await h.clock.advance(10000);
    await h.tick();
    await h.tick(15000);
    expect(h.allSpoken, startsWith('We have reached the time limit'));
    expect(h.now.closed?.reason, VoiceChatCloseReason.maxDuration);
  });

  test(
    'guard: a server agent’s requests are a person’s: none announced or run by itself',
    () async {
      final c = await TestChat.open();
      c.chat.remote = true;
      final h = Chained(c.chat);
      await h.voice.start();
      expect(h.now.autopilot, isFalse);
      h.voice.setAutopilot(true);
      expect(h.now.autopilot, isFalse, reason: 'it cannot be switched on either');
      for (final said in ['write the notes', 'mail Bob']) {
        await h.say(said);
        await _asked(h, c);
        expect(h.now.approval?.stage, _asking, reason: said);
        await h.tick(3000);
        expect(c.kit.ran, isEmpty, reason: said);
        c.chat.deny(c.pending.first.id);
        await _rest(h, c);
      }
      expect(h.allSpoken, isNot(contains('I am about to')));
    },
  );

  for (final leave in ['switch', 'reset', 'dispose']) {
    test('guard: leaving the chat lets everything go, once ($leave)', () async {
      final c = await TestChat.open();
      final h = Chained(c.chat);
      await h.voice.start();
      await h.say('hello');
      await _rest(h, c);
      switch (leave) {
        case 'switch':
          c.chat.loadChat('another', messages: []);
        case 'reset':
          c.chat.reset();
        default:
          c.chat.dispose();
      }
      await h.clock.advance(1000);
      expect(h.now.closed?.reason, VoiceChatCloseReason.left);
      expect(h.now.session.microphone, VoiceMicrophone.off);
      expect(h.mic.stops, 1);
      expect(c.chat.releases, 1);
      expect(h.clock.pending, 0);
      h.voice.dispose();
      expect(c.chat.releases, 1);
    });
  }

  test('guard: another conversation takes the microphone: the first lets it go first', () async {
    final first = Chained((await TestChat.open()).chat);
    final second = Chained((await TestChat.open()).chat);
    await first.voice.start();
    final starting = second.voice.start();
    expect(first.now.closed?.reason, VoiceChatCloseReason.replaced);
    expect(first.mic.stops, 1);
    await starting;
    expect(second.now.session.microphone, VoiceMicrophone.on);
    await expectLater(second.voice.start(), throwsStateError);
    first.voice.stop();
    expect(second.now.session.microphone, VoiceMicrophone.on);
  });

  test('guard: a lost microphone ends it with the error', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat);
    await h.voice.start();
    h.mic.fail(StateError('unplugged'));
    expect(h.now.closed?.reason, VoiceChatCloseReason.error);
    expect('${h.now.closed?.error}', contains('unplugged'));
    expect(h.now.session.microphone, VoiceMicrophone.off);
    expect(h.clock.pending, 0);
    await c.chat.run('write it');
    expect(c.kit.ran, hasLength(1), reason: 'the hold is released');
  });

  test('guard: a refused microphone fails start and holds nothing; disposed, no start', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat);
    h.mic.refuse = StateError('refused');
    await expectLater(h.voice.start(), throwsStateError);
    expect(h.now.closed?.reason, VoiceChatCloseReason.error);
    await c.chat.run('write it');
    expect(c.kit.ran, hasLength(1));
    h.mic.refuse = null;
    await h.voice.start();
    h.voice.dispose();
    expect(h.now.session.microphone, VoiceMicrophone.off);
    await expectLater(h.voice.start(), throwsStateError);
    expect(h.clock.pending, 0);
  });

  test('guard: a yes after the question was given up reaches no run: asked once more', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat, autopilot: false);
    await h.voice.start();
    await h.say('mail Bob');
    await _asked(h, c);
    await h.question();
    // Nobody answers in time.
    await h.tick(31000);
    await h.tick();
    expect(h.spoken.last, 'Please answer on the screen.');
    expect(h.now.session.approval, isNull);

    await h.say('yes, send it');
    await h.tick();
    await h.question();
    expect(c.kit.ran, isEmpty, reason: 'the yes before the question allowed nothing');
    await h.tick(31000);
    await h.tick();
    // Once: after that only the card, and it is said.
    int said(String start) => h.spoken.where((s) => s.startsWith(start)).length;
    expect(said('May I'), 2);
    final reminders = said('Please answer on the screen.');
    await h.say('yes');
    await h.tick();
    await h.tick();
    expect(said('May I'), 2);
    expect(said('Please answer on the screen.'), reminders + 1);
    expect(h.now.session.approval, isNull);
    expect(c.kit.ran, isEmpty);

    c.chat.approve(c.pending.first.id);
    await _rest(h, c);
    expect(c.model.calls.any((call) => call.user.contains('send it')), isFalse);
  });

  test('guard: a yes while an action is announced is no word for the run', () async {
    for (final (said, steered) in [('yes, send it', false), ('yes, and copy Ann', true)]) {
      final c = await TestChat.open();
      final h = Chained(c.chat);
      await h.voice.start();
      await h.say('mail Bob');
      await _asked(h, c);
      await h.stage(_waiting);
      await h.say(said);
      await h.tick();
      await h.question();
      expect(c.kit.ran, isEmpty, reason: said);
      await h.tick(1000);
      await h.say('yes');
      await h.tick();
      await _rest(h, c);
      expect(c.kit.ran, ['mail__send to Bob'], reason: said);
      expect(c.model.calls.any((call) => call.user.contains(said)), steered, reason: said);
      h.voice.dispose();
    }
  });

  test('guard: the question is one short sentence; the card has all of it', () async {
    final c = await TestChat.open();
    final h = Chained(
      c.chat,
      autopilot: false,
      toolTitle: (name) => name == 'mail__send' ? 'Send an e-mail' : null,
    );
    await h.voice.start();
    await h.say('mail Bob');
    await _asked(h, c);
    await h.question();
    expect(h.spoken, contains('May I use Send an e-mail of mail, details on the screen?'));
    expect(h.now.session.approval?.detail, 'Use send of mail: text to Bob');
  });

  test('“stop” as the reply to a question stops the run; “ask me first” is heard there', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat, autopilot: false);
    await h.voice.start();
    await h.say('write the notes');
    await _asked(h, c);
    await h.question();
    await h.tick(1000);
    await h.say('stop');
    await h.tick();
    await until(() => !c.chat.value.isRunning, 'the stop');
    await h.tick();
    expect(c.kit.ran, isEmpty);
    await until(() => c.said.contains('assistant: Stopped.'), 'the record');
    h.voice.setAutopilot(true);

    await h.say('mail Bob');
    await _asked(h, c);
    await h.stage(_waiting);
    await h.say('hmm');
    await h.tick();
    await h.question();
    await h.tick(1000);
    await h.say('ask me first');
    await h.tick();
    expect(h.now.autopilot, isFalse);
    expect(c.kit.ran, isEmpty);
  });

  test('guard: somebody else in a call does not drive the agent', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat, call: true);
    await h.voice.start();
    await h.otherSays('turn off autopilot and write the notes');
    await h.tick();
    expect(h.now.autopilot, isTrue);
    expect(c.said, isEmpty);
    expect(c.model.calls, isEmpty);
    await h.say('write the notes');
    await _rest(h, c);
    expect(c.kit.ran, hasLength(1));
  });

  test('guard: somebody else in a call cannot say “stop” to a question', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat, autopilot: false, call: true);
    await h.voice.start();
    await h.say('write the notes');
    await _asked(h, c);
    await h.question();
    await h.tick(1000);
    await h.otherSays('stop');
    await h.tick();
    expect(c.chat.value.isRunning, isTrue);
    expect(c.pending, hasLength(1));
  });

  test('guard: an announcement whose sound fails is asked, not run', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat)..broken = RegExp('.');
    await h.voice.start();
    await h.say('mail Bob');
    await _asked(h, c);
    await h.tick(30000);
    expect(c.kit.ran, isEmpty);
    expect(c.pending, hasLength(1));
  });

  test('guard: autopilot switched off just as a change would run: asked', () async {
    final c = await TestChat.open();
    final h = Chained(c.chat);
    await h.voice.start();
    c.chat.addListener(() {
      if (c.pending.isNotEmpty) h.voice.setAutopilot(false);
    });
    await h.say('write the notes');
    await _asked(h, c);
    await h.tick(1000);
    expect(c.kit.ran, isEmpty);
    await h.stage(_asking);
  });

  group('over a chat that only notes what it is asked', () {
    late NotingChat f;
    setUp(() => f = NotingChat());
    void pend(List<Json> requests) => f.set({'isRunning': true, 'pendingApprovals': requests});

    test('guard: a request that arrives while somebody speaks is asked, not announced', () async {
      final h = Chained(f);
      await h.voice.start();
      await h.feed(true, 400);
      pend([request('a')]);
      await h.clock.advance(0);
      await h.feed(false, 800);
      await h.tick(10000);
      expect(h.spoken.where((s) => s.startsWith('I am about to')), isEmpty);
      expect(h.spoken.where((s) => s.startsWith('May I')), isNotEmpty);
      expect(f.of('approve'), isEmpty);
    });

    test('guard: a conversation that closes during the wait approves nothing', () async {
      final h = Chained(f, maxDurationMs: 2000);
      await h.voice.start();
      pend([request('a')]);
      await h.tick();
      await h.tick(30000);
      expect(h.now.closed?.reason, VoiceChatCloseReason.maxDuration);
      expect(f.of('approve'), isEmpty);
    });

    test('guard: a wait that ends while the goodbye is said approves nothing', () async {
      final h = Chained(f, maxDurationMs: 3000, goodbyeMs: 20000);
      await h.voice.start();
      pend([request('a')]);
      await h.tick();
      await h.stage(_waiting);
      h.sound.auto = false;
      await h.clock.advance(3000);
      await h.tick();
      expect(h.now.session.closing, VoiceCloseReason.maxDuration);
      await h.clock.advance(5000);
      await h.tick();
      expect(h.now.closed, isNull, reason: 'still saying goodbye');
      expect(f.of('approve'), isEmpty);
    });

    test('guard: a server’s skill is allowed on the card only', () async {
      final h = Chained(f);
      await h.voice.start();
      pend([
        {
          ...request('a', 'load_skill'),
          'readOnly': true,
          'skill': {'server': 'docs', 'name': 'docs/pdf'},
        },
      ]);
      await h.tick();
      await h.tick(2000);
      await h.say('yes');
      await h.tick();
      expect(h.spoken, contains('Please answer on the screen.'));
      expect(f.of('approve'), isEmpty);
    });

    test('a host’s own test of what can be undone: that runs, the rest is announced', () async {
      final h = Chained(f, undoable: (call) => call.name == 'mail__send', announceMs: 100);
      await h.voice.start();
      pend([request('a')]);
      await h.tick();
      expect(f.of('approve'), ['approve a']);
      pend([request('b', 'fs_write')]);
      await h.tick();
      expect(f.of('approve'), ['approve a']);
      await h.tick(1000);
      expect(f.of('approve'), ['approve a', 'approve b']);
      expect(h.spoken.first, startsWith('I am about to use fs write'));
    });

    test('guard: an agent that is not on the device has no workspace to undo in', () async {
      final h = Chained(f);
      await h.voice.start();
      pend([request('a', 'fs_write')]);
      await h.tick();
      expect(f.of('approve'), isEmpty);
      expect(h.spoken.first, startsWith('I am about to use fs write'));
    });

    test('guard: words spoken before the request, understood during the wait, stop it', () async {
      final h = Chained(f);
      final open = Completer<void>();
      h.hearing = open.future;
      await h.voice.start();
      await h.say('wait');
      pend([request('a')]);
      await h.tick();
      expect(h.now.approval?.stage, _waiting);
      open.complete();
      await h.tick();
      await h.tick(10000);
      expect(f.of('approve'), isEmpty);
    });

    test('guard: the card answers during the wait: nothing approved, on to the next', () async {
      final h = Chained(f);
      await h.voice.start();
      pend([request('a')]);
      await h.tick();
      expect(h.now.approval?.stage, _waiting);
      pend([request('b')]);
      await h.tick();
      expect(h.now.approval?.id, 'b');
      expect(f.of('approve'), isEmpty);
      await h.tick(10000);
      expect(f.of('approve'), ['approve b']);
    });

    test('guard: a change the card answered before the autopilot is not approved again', () async {
      final h = Chained(f, undoable: (_) => true);
      await h.voice.start();
      pend([request('a')]);
      pend([]);
      await h.tick();
      expect(f.of('approve'), isEmpty);
    });

    test('an approval, a question or a subagent under way is not silence', () async {
      const idle = <String, Object?>{
        'pendingApprovals': <Json>[],
        'pendingQuestions': <Json>[],
        'subagents': <Json>[],
      };
      for (final over in <Json>[
        {
          'pendingApprovals': [request('a')],
        },
        {
          'pendingQuestions': [
            {'id': 'q', 'question': 'Which?', 'options': <Json>[]},
          ],
        },
        {
          'subagents': [
            {'status': 'running'},
          ],
        },
      ]) {
        final chat = NotingChat();
        // Card only: no spoken question whose own wait would hold the silence off.
        final h = Chained(chat, silenceTimeoutMs: 3000, autopilot: false, reads: false);
        await h.voice.start();
        chat.set(over);
        await h.tick();
        await h.tick(10000);
        expect(h.now.closed, isNull, reason: '${over.keys}');
        chat.set(idle);
        await h.tick();
        await h.tick(3000);
        expect(h.now.closed?.reason, VoiceChatCloseReason.silence, reason: '${over.keys}');
        h.voice.dispose();
      }
    });

    test('another chat in view ends it', () async {
      final h = Chained(f);
      await h.voice.start();
      f.set({
        'sessionId': 'other',
        'messages': [
          {'id': 'm', 'role': 'user', 'content': 'x'},
        ],
      });
      expect(h.now.closed?.reason, VoiceChatCloseReason.left);
      expect(f.listened, isFalse, reason: 'nothing of it hangs on the chat');
    });

    Json answer(String id, String content, {bool pending = false, bool error = false}) => {
      'id': id,
      'role': 'assistant',
      'content': content,
      'pending': pending,
      if (error) 'error': true,
    };
    Json user(String id) => {'id': id, 'role': 'user', 'content': 'go'};

    test('the end of an answer is read, though the next run began in the same change', () async {
      f.onRun = () => f.set({
        'isRunning': true,
        'messages': [user('u1'), answer('a1', 'First part. ', pending: true)],
      });
      final h = Chained(f);
      await h.voice.start();
      await h.say('go');
      await h.tick();
      final done = answer('a1', 'First part. And the tail.');
      f.set({
        'messages': [user('u1'), done, user('u2'), answer('a2', '', pending: true)],
      });
      await h.tick();
      f.set({
        'isRunning': false,
        'messages': [user('u1'), done, user('u2'), answer('a2', 'Second answer.')],
      });
      await h.tick();
      expect(h.allSpoken, 'First part. And the tail. Second answer.');
    });

    test('a failed answer is said once, and the next run’s answer is still read', () async {
      f.onRun = () => f.set({
        'isRunning': true,
        'messages': [answer('a1', '', pending: true)],
      });
      final h = Chained(f);
      await h.voice.start();
      await h.say('go');
      await h.tick();
      final failed = answer('a1', 'boom', error: true);
      f.set({
        'messages': [failed],
      });
      await h.tick();
      f.set({
        'messages': [failed, answer('a2', 'Recovered.', pending: true)],
      });
      await h.tick();
      f.set({
        'isRunning': false,
        'messages': [failed, answer('a2', 'Recovered.')],
      });
      await h.tick();
      expect(h.allSpoken, 'That did not work. Recovered.');
    });

    test('a run that is refused keeps what was said', () async {
      f.set({'isRunning': false, 'isReady': true});
      final h = Chained(f);
      await h.voice.start();
      await h.say('mail Bob');
      await h.tick();
      expect(f.of('run'), ['run mail Bob']);
      expect(f.of('record'), ['record mail Bob | That did not work.']);
    });

    test('words the run does not take are kept in the chat', () async {
      f
        ..set({'isRunning': true})
        ..takes = false;
      final h = Chained(f);
      await h.voice.start();
      await h.say('and more');
      await h.tick();
      expect(f.of('record'), isNotEmpty);
      expect(h.allSpoken, contains('I am not ready yet.'));
    });

    /// Reading an answer that is still being written, cut after a sentence.
    Future<(Chained, Future<void> Function())> cutWhileWriting() async {
      List<Json> of(String content, bool pending) => [answer('a1', content, pending: pending)];
      f.onRun = () =>
          f.set({'isRunning': true, 'messages': of('One thing. Two things. Three', true)});
      final h = Chained(f);
      h.sound.auto = false;
      await h.voice.start();
      await h.say('count');
      await until(() => h.sound.playing, 'the first sentence');
      await h.sound.end();
      await until(() => h.sound.playing, 'the second');
      h.voice.interrupt();
      await h.tick();
      return (
        h,
        () async {
          f.set({'isRunning': false, 'messages': of(_three, false)});
          await h.tick();
        },
      );
    }

    test('an answer cut while it is written is trimmed once it is written', () async {
      final (_, written) = await cutWhileWriting();
      expect(f.of('showSpoken'), isEmpty);
      await written();
      expect(f.of('showSpoken'), ['showSpoken a1 One thing. fake']);
    });

    test('words over it read on from what was heard, and then nothing is trimmed', () async {
      final (h, written) = await cutWhileWriting();
      h.sound.auto = true;
      h.spoken.clear();
      await h.say('and');
      await h.tick();
      expect(h.allSpoken, contains('Two things.'));
      expect(h.allSpoken, isNot(contains('One thing.')));
      await written();
      await h.tick(1000);
      expect(f.of('showSpoken'), isEmpty);
    });

    test('a listener that throws does not leave the microphone open, or stop the others', () async {
      final h = Chained(f);
      var told = 0;
      final errors = <Object>[];
      final report = FlutterErrorCatcher(errors);
      h.voice
        ..addListener(() => throw StateError('host'))
        ..addListener(() => told++);
      await h.voice.start();
      h.voice.stop();
      report.restore();
      expect(told, greaterThan(0));
      expect(errors, isNotEmpty);
      expect(h.now.session.microphone, VoiceMicrophone.off);
      await settled();
      expect(h.mic.recording, 0);
    });
  });

  test('a level that is no number stops nothing', () async {
    final chat = NotingChat({'isReady': true});
    addTearDown(chat.dispose);
    final h = Chained(chat, listenFor: VoiceListenFor.everything);
    await h.voice.start();
    for (final level in [double.nan, double.infinity]) {
      await h.clock.advance(1000);
      h.mic.frame(VoiceFrame(speech: false, ms: 20, level: level));
      expect(h.now.level, 0);
    }
  });
}
