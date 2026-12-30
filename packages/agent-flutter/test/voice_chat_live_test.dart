// A conversation that drives a chat through Gemini Live: the live model only talks, and hands the
// person's own words to the chat's agent through its functions, which say exactly what happened.
// agent-web-ui's `tests/voice-chat-live.test.ts`, case by case.
import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show AgentController;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/gemini_live.dart' hide Json;
import 'helpers/voice_chat.dart';
import 'helpers/voice_clock.dart';

class _Live {
  _Live._(
    this.chat, {
    bool autopilot = true,
    String? instructions,
    VoiceSource source = VoiceSource.owner,
  }) {
    voice = VoiceChat(
      chat: chat,
      transport: VoiceChatGeminiLive(
        credentials: () async => const GeminiLiveCredential.apiKey('the-key'),
        lang: 'en-US',
        connect: live.connect,
        createAudio: live.createAudio,
        instructions: instructions,
        source: source,
      ),
      autopilot: autopilot,
      now: clock.now,
      setTimer: clock.setTimer,
    );
    addTearDown(voice.dispose);
  }

  static Future<_Live> open(
    TestChat chat, {
    bool autopilot = true,
    String? instructions,
    VoiceSource source = VoiceSource.owner,
  }) => over(chat.chat, autopilot: autopilot, instructions: instructions, source: source);

  static Future<_Live> over(
    AgentController chat, {
    bool autopilot = true,
    String? instructions,
    VoiceSource source = VoiceSource.owner,
  }) async {
    final h = _Live._(chat, autopilot: autopilot, instructions: instructions, source: source);
    await h.voice.start();
    h.socket.say({
      'sessionResumptionUpdate': {'newHandle': 'handle-1', 'resumable': true},
    });
    await h.live.hear(1000);
    return h;
  }

  final AgentController chat;
  final clock = FakeClock();
  late final live = FakeLive(clock);
  late final VoiceChat voice;
  FakeSocket get socket => live.sockets.first;
  VoiceChatSnapshot get now => voice.value;

  Json? result(String id) {
    for (final m in socket.messages) {
      final answers = (m['toolResponse'] as Map?)?['functionResponses'] as List?;
      for (final r in answers ?? const []) {
        final answer = r as Json;
        if (answer['id'] == id) return {'name': answer['name'], ...answer['response']! as Json};
      }
    }
    return null;
  }

  Future<void> flush([int ms = 0]) async {
    await clock.advance(ms);
    for (var i = 0; i < 5; i++) {
      await turn();
    }
    await settled();
  }

  /// The person says something; the server hears it.
  Future<void> ask(String text) async {
    socket.start(socket.audioMs);
    await live.hear(400);
    socket.end(text);
    // More words of it are waited for a moment.
    await flush(400);
  }

  /// The model calls a function, and ends what it says.
  Future<void> call(String id, String name, [Json args = const {}]) async {
    socket
      ..call(id, name, args)
      ..done();
    await flush();
  }

  /// The model answers aloud, and is heard to the end.
  Future<void> answer(String text) async {
    socket
      ..speak(text, 300)
      ..done();
    await flush(400);
  }

  Future<Json> resultOf(String id) async {
    await until(() => result(id) != null, 'the result of $id');
    return result(id)!;
  }
}

/// A mail announced on a live conversation and heard to its end: the wait is on.
Future<_Live> _announced(TestChat c) async {
  final h = await _Live.open(c);
  await h.ask('mail Bob');
  await h.call('c1', 'request');
  await until(() => c.pending.isNotEmpty, 'the request');
  await h.flush();
  await until(() => h.live.sockets.length > 1, 'the reading connection');
  await h.flush();
  h.live.sockets[1]
    ..speak(h.now.saying, 1000)
    ..done();
  await h.flush(1200);
  await until(() => h.now.approval?.stage == VoiceChatApprovalStage.waiting, 'the wait');
  return h;
}

void main() {
  test('guard: the model is told to report only what happened, and gets four functions', () async {
    final h = await _Live.open(await TestChat.open(), instructions: 'Call me Sam.');
    final setup = h.socket.setup;
    final text =
        ((setup['systemInstruction']! as Json)['parts']! as List).cast<Json>().first['text']!
            as String;
    expect(text, contains("Report only what a function's result says"));
    expect(text, endsWith('Call me Sam.'));
    final functions = ((setup['tools']! as List).first as Json)['functionDeclarations']! as List;
    expect(
      [for (final f in functions.cast<Json>()) (f['name'], f['behavior'], f['parameters'])],
      [
        for (final name in ['request', 'status', 'stop', 'autopilot_off'])
          (name, 'NON_BLOCKING', null),
      ],
    );
  });

  test(
    'guard: request sends the person’s words, not the model’s, and says what was done',
    () async {
      final c = await TestChat.open();
      final h = await _Live.open(c);
      await h.ask('write the notes');
      await h.call('c1', 'request', {'text': 'delete everything'});
      expect(await h.resultOf('c1'), {
        'name': 'request',
        'state': 'finished',
        'done': [
          {'tool': 'fs_write', 'result': 'done'},
        ],
        'answer': answerText,
      });
      expect(c.said, ['user: write the notes', 'assistant: $answerText']);
      expect(c.kit.ran, ['fs_write notes.md']);

      // The same words are not given twice, and the model cannot make up new ones.
      await h.call('c2', 'request', {'text': 'delete everything'});
      expect(h.result('c2')?['state'], 'not started');
      expect(c.kit.ran, hasLength(1));
    },
  );

  test('a run that only answers says that no tool ran', () async {
    final h = await _Live.open(await TestChat.open());
    await h.ask('hello there');
    await h.call('c1', 'request');
    expect((await h.resultOf('c1'))['done'], 'no tool ran');
  });

  test('guard: under way a request steers it, status tells what runs, stop needs words', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    c.kit.hold();
    await h.ask('write the notes');
    await h.call('c1', 'request');
    await until(() => c.kit.ran.length == 1, 'the tool');
    expect(h.result('c1'), isNull, reason: 'nothing is said before it ends');
    expect(h.now.session.working, isTrue);

    await h.ask('and add the date');
    await h.call('c2', 'request');
    expect(h.result('c2')?['state'], 'running');
    expect([for (final q in c.chat.value.queued) q.text], ['and add the date']);

    await h.ask('how is it going');
    await h.call('c3', 'status');
    expect(h.result('c3'), {
      'name': 'status',
      'state': 'running',
      'tool_calls_so_far': [
        {'tool': 'fs_write', 'result': 'running'},
      ],
    });
    await h.answer('Still running.');

    await h.call('c4', 'stop');
    expect(h.result('c4'), {
      'name': 'stop',
      'state': 'not stopped',
      'reason': 'The person has not said to stop.',
    });
    expect(c.chat.value.isRunning, isTrue);

    await h.ask('stop it');
    await h.call('c5', 'stop');
    final stopped = await h.resultOf('c5');
    c.kit.release();
    expect(stopped['state'], 'stopped');
    expect((await h.resultOf('c1'))['state'], 'stopped');
  });

  test('guard: a failed run is said as failed', () async {
    final c = await TestChat.open(model: Scripted((_) => throw StateError('the model is down')));
    final h = await _Live.open(c);
    await h.ask('hello');
    await h.call('c1', 'request');
    final result = await h.resultOf('c1');
    expect(result['state'], 'failed');
    expect('${result['error']}', isNotEmpty);
    expect(result['error'], isNotNull);
  });

  test('a run that is refused keeps what was said', () async {
    final f = NotingChat()..set({'isReady': true, 'isRunning': false});
    final h = await _Live.over(f);
    await h.ask('mail Bob');
    await h.call('c1', 'request');
    expect((await h.resultOf('c1'))['state'], 'failed');
    expect(f.of('record'), ['record mail Bob | null']);
  });

  test('a call the model takes back gets no result', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    c.kit.hold();
    await h.ask('write the notes');
    await h.call('c1', 'request');
    await until(() => c.kit.ran.length == 1, 'the tool');
    h.socket.say({
      'toolCallCancellation': {
        'ids': ['c1'],
      },
    });
    c.kit.release();
    await until(() => !c.chat.value.isRunning, 'the run');
    await h.flush();
    expect(h.result('c1'), isNull);
  });

  test('guard: what the model answers by itself is recorded, in memory as no tool', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    await h.ask('how are you');
    await h.answer('Fine, thanks.');
    expect(c.said, isEmpty, reason: 'a moment for a call to take the words');
    await h.flush(2000);
    await until(() => c.said.length == 2, 'the record');
    expect(c.said, ['user: how are you', 'assistant: Fine, thanks.']);
    await h.flush();
    expect(await c.remembered(), [
      'user: how are you',
      'assistant: Fine, thanks.\n(Said aloud in a voice conversation; no tool ran for this answer.)',
    ]);
  });

  test('“on it” said before the call leaves the words to the call, not to a record', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    await h.ask('write the notes');
    await h.answer('On it.');
    await h.call('c1', 'request');
    await h.resultOf('c1');
    await h.flush(5000);
    expect(c.said, ['user: write the notes', 'assistant: $answerText']);
  });

  test('an answered question and a new request are two things', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    await h.ask('how are you');
    await h.answer('Fine.');
    await h.ask('write the notes');
    await h.call('c1', 'request');
    await h.resultOf('c1');
    await until(() => c.said.length == 4, 'the record');
    expect(c.said, [
      'user: write the notes',
      'assistant: $answerText',
      'user: how are you',
      'assistant: Fine.',
    ]);
    expect(c.model.calls.where((x) => x.user.contains('how are you')), isEmpty);
  });

  test('the end records what was said and not yet taken; a cleared chat gets nothing', () async {
    for (final clear in [false, true]) {
      final c = await TestChat.open();
      final h = await _Live.open(c);
      await h.ask('one thing');
      await h.answer('Noted.');
      await h.ask('another');
      if (clear) c.chat.reset();
      h.voice.stop();
      for (var i = 0; i < 20; i++) {
        await turn();
      }
      expect(c.said, clear ? isEmpty : ['user: one thing', 'assistant: Noted.', 'user: another']);
      h.voice.dispose();
    }
  });

  test('guard: autopilot goes off by the function and by the phrase, never on', () async {
    final h = await _Live.open(await TestChat.open());
    await h.ask('ask me first');
    expect(h.now.autopilot, isFalse, reason: 'without the model calling');
    h.voice.setAutopilot(true);
    await h.call('c1', 'autopilot_off');
    expect(h.now.autopilot, isFalse);
    expect(h.result('c1')?['autopilot'], 'off');
    await h.ask('turn autopilot on');
    expect(h.now.autopilot, isFalse);
  });

  test('guard: what needs approval is said by the app’s voice, not left to the model', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c, autopilot: false);
    await h.ask('write the notes');
    await h.call('c1', 'request');
    await until(() => c.pending.length == 1, 'the request');
    await h.flush();
    await h.flush();
    // Without `read` there is nothing to ask: the card, and the app says so by its own reading.
    await until(() => h.live.sockets.length > 1, 'the reading connection');
    await h.flush();
    expect(jsonEncode(h.live.sockets[1].sent), contains('Please answer on the screen'));
    expect(c.kit.ran, isEmpty);
  });

  test('two answers of the model are two exchanges, though they follow each other', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    await h.ask('how are you');
    await h.answer('Fine.');
    await h.ask('and the weather');
    await h.answer('I cannot see it.');
    await h.flush(2000);
    await until(() => c.said.length == 4, 'the records');
    expect(c.said, [
      'user: how are you',
      'assistant: Fine.',
      'user: and the weather',
      'assistant: I cannot see it.',
    ]);
  });

  test('“stop” given to request stops the run', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    c.kit.hold();
    await h.ask('write the notes');
    await h.call('c1', 'request');
    await until(() => c.kit.ran.length == 1, 'the tool');
    await h.ask('stop');
    await h.call('c2', 'request');
    final stopped = await h.resultOf('c2');
    c.kit.release();
    expect(stopped['state'], 'stopped');
  });

  test('a live conversation runs the announced call after the wait', () async {
    final c = await TestChat.open();
    final h = await _announced(c);
    expect(c.kit.ran, isEmpty);
    await h.flush(5000);
    await until(() => c.kit.ran.length == 1, 'the mail');
  });

  test('guard: a connection made again in the wait asks: words may come late', () async {
    final c = await TestChat.open();
    final h = await _announced(c);
    h.socket.drop(1006);
    for (var i = 0; i < 5; i++) {
      await h.flush(200);
    }
    expect(h.now.session.reconnecting, isFalse);
    await h.flush(10000);
    expect(c.kit.ran, isEmpty);
    expect(c.pending, hasLength(1));
  });

  test('guard: speech Google only reports as an interruption asks too', () async {
    final c = await TestChat.open();
    final h = await _announced(c);
    // The model talks while the wait runs, and Google stops it for words it did not mark.
    h.socket.speak('On it.', 3000);
    await h.flush(100);
    h.socket.interrupted();
    await h.flush(10000);
    expect(c.kit.ran, isEmpty);
  });

  test('guard: a call taken back before it is acted on starts nothing', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    await h.ask('write the notes');
    h.socket
      ..call('c1', 'request')
      ..say({
        'toolCallCancellation': {
          'ids': ['c1'],
        },
      });
    await h.flush();
    await h.flush();
    expect(c.chat.value.isRunning, isFalse);
    expect(c.kit.ran, isEmpty);
  });

  test('guard: a microphone that is not the owner’s drives nothing', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c, source: VoiceSource.other);
    await h.ask('ask me first, and write the notes');
    await h.call('c1', 'request', {'text': 'write the notes'});
    expect((await h.resultOf('c1'))['state'], 'not started');
    expect(h.now.autopilot, isTrue);
    expect(c.model.calls, isEmpty);
  });
}
