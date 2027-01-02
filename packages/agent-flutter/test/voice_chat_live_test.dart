// A conversation that drives a chat through Gemini Live: the live model only talks, and hands the
// person's own words to the chat's agent through its functions, which say exactly what happened.
// agent-web-ui's `tests/voice-chat-live.test.ts`, case by case.
import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show AgentController;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart' show FlutterError;
import 'package:flutter_test/flutter_test.dart';

import 'helpers/gemini_live.dart' hide Json;
import 'helpers/voice_chat.dart';
import 'helpers/voice_clock.dart';
import 'helpers/voice_sound.dart';

String _toldOf(FakeSocket socket) =>
    ((socket.setup['systemInstruction']! as Json)['parts']! as List).cast<Json>().first['text']!
        as String;

class _Live {
  _Live._(
    this.chat, {
    bool autopilot = true,
    String? instructions,
    VoiceSource source = VoiceSource.owner,
    VoiceListenFor listenFor = VoiceListenFor.addressed,
    String? assistantName,
    GeminiLiveThinking? thinkingLevel,
    VoiceChatWords words = const VoiceChatWords(),
    bool reads = false,
    num openingGuardMs = 0,
  }) {
    voice = VoiceChat(
      chat: chat,
      transport: VoiceChatGeminiLive(
        credentials: () async => const GeminiLiveCredential.apiKey('the-key'),
        lang: 'en-US',
        connect: live.connect,
        createAudio: live.createAudio,
        instructions: instructions,
        openingGuardMs: openingGuardMs,
        source: source,
        thinkingLevel: thinkingLevel,
        // What the app itself says is made by a call, and heard at once.
        synthesize: reads
            ? (text, {lang, required signal}) async =>
                  soundOf(text.substring(0, text.length < 20 ? text.length : 20))
            : null,
      ),
      words: words,
      listenFor: listenFor,
      assistantName: assistantName,
      autopilot: autopilot,
      announce: true,
      tasks: null,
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
    VoiceListenFor listenFor = VoiceListenFor.addressed,
    String? assistantName,
    GeminiLiveThinking? thinkingLevel,
    VoiceChatWords words = const VoiceChatWords(),
    bool reads = false,
    num openingGuardMs = 0,
  }) => over(
    chat.chat,
    autopilot: autopilot,
    instructions: instructions,
    source: source,
    listenFor: listenFor,
    assistantName: assistantName,
    thinkingLevel: thinkingLevel,
    words: words,
    reads: reads,
    openingGuardMs: openingGuardMs,
  );

  static Future<_Live> over(
    AgentController chat, {
    bool autopilot = true,
    String? instructions,
    VoiceSource source = VoiceSource.owner,
    VoiceListenFor listenFor = VoiceListenFor.addressed,
    String? assistantName,
    GeminiLiveThinking? thinkingLevel,
    VoiceChatWords words = const VoiceChatWords(),
    bool reads = false,
    num openingGuardMs = 0,
  }) async {
    final h = _Live._(
      chat,
      autopilot: autopilot,
      instructions: instructions,
      source: source,
      listenFor: listenFor,
      assistantName: assistantName,
      thinkingLevel: thinkingLevel,
      words: words,
      reads: reads,
      openingGuardMs: openingGuardMs,
    );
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

  String get told => _toldOf(socket);

  /// The functions the model was given, with what it is told of each.
  Map<Object?, Object?> get functions => {
    for (final f
        in (((socket.setup['tools']! as List).first as Json)['functionDeclarations']! as List)
            .cast<Json>())
      f['name']: f['description'],
  };

  /// What the model was answered, as it went over the wire.
  List<Json> get responses => [
    for (final m in socket.messages)
      ...(((m['toolResponse'] as Map?)?['functionResponses'] as List?) ?? const []).cast<Json>(),
  ];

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

  /// What the app says is heard to its end. (The server dates speech by the sound it was sent.)
  Future<void> reading() async {
    await live.hear(3000);
    await flush();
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
  test('guard: the model is told to report only what happened, and what it may call', () async {
    final h = await _Live.open(await TestChat.open(), instructions: 'Call me Sam.');
    final setup = h.socket.setup;
    final text =
        ((setup['systemInstruction']! as Json)['parts']! as List).cast<Json>().first['text']!
            as String;
    expect(text, contains("Report only what a function's result says"));
    expect(text, contains('Do not ask the person to confirm'));
    expect(text, contains('say in one short sentence what was done'));
    expect(text, endsWith('Call me Sam.'));
    final functions = ((setup['tools']! as List).first as Json)['functionDeclarations']! as List;
    expect(
      [for (final f in functions.cast<Json>()) (f['name'], f['behavior'], f['parameters'])],
      [
        for (final name in ['request', 'status', 'stop', 'autopilot_off', 'not_for_me'])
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

  test('the chat’s language set during the conversation: the live model hears it', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    Object? listens(FakeSocket s) => s.setup['inputAudioTranscription'];
    expect(listens(h.socket), {
      'languageCodes': ['en-US'],
    }, reason: 'the host’s');
    c.chat.setChatLanguage('ru-RU');
    await h.clock.advance(600);
    await until(() => h.live.sockets.length == 2, 'a connection in the new language');
    expect(listens(h.live.sockets[1]), {
      'languageCodes': ['ru-RU'],
    });
    expect(h.live.sockets[1].setup['sessionResumption'], {'handle': 'handle-1'});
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
      // In a talk with others, words nothing was done with are not kept: see below.
      final h = await _Live.open(c, listenFor: VoiceListenFor.everything);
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

  test('guard: a yes said during the wait is no word for the run, passed on or not', () async {
    final c = await TestChat.open();
    final h = await _announced(c);
    await h.ask('yes, send it');
    await h.call('c2', 'request');
    expect((await h.resultOf('c2'))['state'], 'waiting for approval');
    await h.flush(10000);
    expect(c.kit.ran, isEmpty, reason: 'not allowed by it');
    c.chat.approve(c.pending.first.id);
    await until(() => c.kit.ran.length == 1 && !c.chat.value.isRunning, 'the run');
    expect(c.model.calls.any((call) => call.user.contains('send it')), isFalse);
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

  // ── one of those talking, not an executor of what it hears ──

  test('addressed: the model is told it takes part in a talk, and by which name', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c, assistantName: 'Nova');
    expect(h.told, contains("You are the voice of an app's assistant. Your name is \"Nova\""));
    expect(h.told, contains('Act and speak only when you are spoken to'));
    expect(h.told, contains('needs no name'));
    expect(h.told, contains('call not_for_me and say nothing'));
    expect(h.functions['request'], contains('call not_for_me'));
    expect(h.functions['not_for_me'], contains('say nothing'));
    expect(h.now.assistantName, 'Nova');
    h.voice.dispose();

    final plain = await _Live.open(c);
    expect(plain.told, contains("You are the voice of an app's assistant. You do not"));
    expect(plain.told, isNot(contains('Your name is')));
    expect(plain.now.assistantName, isNull);
    plain.voice.dispose();

    final all = await _Live.open(c, listenFor: VoiceListenFor.everything);
    expect(all.told, isNot(contains('not_for_me')));
    expect(all.told, isNot(contains('spoken to')));
    expect(all.functions.keys, ['request', 'status', 'stop', 'autopilot_off']);
    expect(all.functions['request'], isNot(contains('not_for_me')));
  });

  test('addressed: another name is the next connection’s', () async {
    final h = await _Live.open(await TestChat.open(), assistantName: 'Nova');
    h.voice.setAssistantName('Вега');
    expect(h.now.assistantName, 'Вега');
    h.voice.stop();
    await h.voice.start();
    expect(_toldOf(h.live.sockets.last), contains('Your name is "Вега"'));
  });

  test('not_for_me is answered silently: nothing runs, nothing is said or kept', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    await h.ask('what time is it');
    await h.answer('Noon.');
    await h.ask('and now the news, write it down');
    // Against its instructions it says something too: no answer to keep.
    h.socket
      ..speak('Okay.', 300)
      ..call('n1', 'not_for_me')
      ..done();
    await h.flush(400);
    await h.flush(2000);
    expect(
      [for (final r in h.responses) (r['id'], r['name'], r['scheduling'])],
      [('n1', 'not_for_me', 'SILENT')],
    );
    expect(h.now.overheard?.text, 'and now the news, write it down');
    await until(() => c.said.length == 2, 'the exchange before');
    expect(c.said, ['user: what time is it', 'assistant: Noon.']);
    // What it says next is an answer again.
    await h.ask('and in Rome');
    await h.answer('One.');
    await h.flush(2000);
    expect(c.said.skip(2), ['user: and in Rome', 'assistant: One.']);
    h.voice.stop();
    await h.flush();
    expect(h.now.overheard, isNull);
    expect(c.said, hasLength(4));
    expect((await c.remembered()).join('\n'), isNot(contains('the news')));
    expect(c.kit.ran, isEmpty);
  });

  test('not_for_me said over an answer leaves the answer and its question', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    await h.ask('tell me about Rome');
    h.socket.speak('Rome is an old city.', 14000);
    await h.live.hear(4000);
    await h.ask('did you feed the cat');
    h.socket.call('n1', 'not_for_me');
    await h.flush();
    expect(h.now.overheard?.text, 'did you feed the cat');
    h.socket.done();
    await h.live.hear(12000);
    await h.flush(12000);
    expect(c.said, ['user: tell me about Rome', startsWith('assistant: Rome')]);
    expect((await c.remembered()).join('\n'), isNot(contains('cat')));
  });

  test('guard: the first answer of a conversation cannot be spoken over', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c, openingGuardMs: voiceOpeningGuardMs);
    await h.ask('tell me about Rome');
    h.socket.speak('Rome is an old city.', 6000);
    final before = h.socket.loudMs;
    await h.live.hear(2400, level: 3000);
    expect(h.socket.loudMs - before, 0);
    await h.live.hear(600, level: 3000);
    expect(h.socket.loudMs - before, 480);
  });

  test('guard: after not_for_me the model has no words to stop the task with', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    c.kit.hold();
    await h.ask('write the notes');
    await h.call('c1', 'request');
    await until(() => c.kit.ran.length == 1, 'the tool');
    await h.ask('stop that car');
    await h.call('n1', 'not_for_me');
    await h.call('c2', 'stop');
    expect((await h.resultOf('c2'))['state'], 'not stopped');
    expect(c.chat.value.isRunning, isTrue);
    c.kit.release();
  });

  test('not_for_me of a model that thinks gets no answer: Google takes no scheduling', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c, thinkingLevel: GeminiLiveThinking.low);
    await h.ask('the news at nine');
    await h.call('n1', 'not_for_me');
    expect(h.responses, isEmpty);
    expect(h.now.overheard?.text, 'the news at nine');
  });

  test('words the model did nothing with are not sent with later ones, nor kept', () async {
    for (final listenFor in VoiceListenFor.values) {
      final addressed = listenFor == VoiceListenFor.addressed;
      final c = await TestChat.open();
      final h = await _Live.open(c, listenFor: listenFor);
      await h.ask('blah blah');
      await h.flush(9000);
      await h.ask('write the notes');
      await h.call('c1', 'request');
      await h.resultOf('c1');
      expect(c.said.first, addressed ? 'user: write the notes' : 'user: blah blah write the notes');
      await h.ask('mumble');
      h.voice.stop();
      await h.flush();
      expect(c.said.contains('user: mumble'), !addressed, reason: '$listenFor');
      h.voice.dispose();
    }
  });

  test('words said within a few seconds go to the task together', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    // Long after the conversation began.
    await h.flush(20000);
    await h.ask('write');
    await h.flush(5000);
    await h.ask('the notes');
    await h.call('c1', 'request');
    await h.resultOf('c1');
    expect(c.said.first, 'user: write the notes');
  });

  test('a bare “stop” is taken at once, before the model calls anything', () async {
    for (final by in ['stop', 'request']) {
      final c = await TestChat.open();
      final h = await _Live.open(c);
      c.kit.hold();
      await h.ask('write the notes');
      await h.call('c1', 'request');
      await until(() => c.kit.ran.length == 1, 'the tool');
      await h.ask('stop');
      await h.flush();
      await until(() => !c.chat.value.isRunning, 'stopped');
      expect(c.said, contains('user: stop'));
      // What the model then asks for is told what came of it.
      await h.call('c2', by);
      expect((await h.resultOf('c2'))['state'], 'stopped');
      // Once.
      await h.call('c3', by);
      expect((await h.resultOf('c3'))['state'], isNot('stopped'));
      c.kit.release();
      h.voice.dispose();
    }
  });

  test('what was overheard goes to the agent on the person’s press, its answer is said', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    await h.ask('write the notes');
    await h.call('n1', 'not_for_me');
    final id = h.now.overheard!.id;
    expect(h.voice.sendOverheard('another'), isFalse);
    expect(h.voice.sendOverheard(id), isTrue);
    expect(h.now.overheard, isNull);
    expect(h.voice.sendOverheard(id), isFalse, reason: 'once');
    // The autopilot allows the write on the conversation's own clock.
    for (var i = 0; i < 200 && c.chat.value.isRunning; i++) {
      await h.flush();
    }
    expect(c.kit.ran, ['fs_write notes.md']);
    expect(c.said, ['user: write the notes', 'assistant: $answerText']);
    // Said by a reader of its own, word for word.
    await until(() => h.live.sockets.length == 2, 'the reader');
    await h.flush();
    expect(jsonEncode(h.live.sockets[1].messages), contains(answerText));
  });

  test('an answer the overheard words got is said without its marks; a refusal is said', () async {
    final c = await TestChat.open(answer: (_) => '**Bold** [link](https://a.example/x).');
    final h = await _Live.open(c);
    await h.ask('hello');
    await h.call('n1', 'not_for_me');
    h.voice.sendOverheard(h.now.overheard!.id);
    for (var i = 0; i < 200 && c.chat.value.isRunning; i++) {
      await h.flush();
    }
    await until(() => h.now.saying.isNotEmpty, 'the answer');
    expect(h.now.saying, 'Bold link.');
    h.voice.dispose();

    final n = NotingChat({'isReady': false});
    addTearDown(n.dispose);
    final k = await _Live.over(n);
    await k.ask('hello');
    await k.call('n1', 'not_for_me');
    k.voice.sendOverheard(k.now.overheard!.id);
    await k.flush();
    expect(k.now.saying, const VoiceChatWords().notReady);
    expect(n.of('record'), ['record hello | ${const VoiceChatWords().notReady}']);
  });

  test('a “stop” is over with the next words: its outcome is not told for them', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    c.kit.hold();
    await h.ask('write the notes');
    await h.call('c1', 'request');
    await until(() => c.kit.ran.length == 1, 'the tool');
    await h.ask('stop');
    await h.flush();
    await until(() => !c.chat.value.isRunning, 'stopped');
    c.kit.release();
    await h.ask('leave it');
    await h.call('c2', 'stop');
    expect((await h.resultOf('c2'))['state'], 'nothing running');
  });

  test(
    'overheard words sent into a task under way, or one then stopped, get no answer twice',
    () async {
      final c = await TestChat.open();
      final h = await _Live.open(c);
      c.kit.hold();
      await h.ask('write the notes');
      await h.call('c1', 'request');
      await until(() => c.kit.ran.length == 1, 'the tool');
      await h.ask('and the news');
      await h.call('n1', 'not_for_me');
      h.voice.sendOverheard(h.now.overheard!.id);
      await h.flush();
      expect(c.chat.value.queued.single.text, 'and the news');
      c.kit.release();
      await h.resultOf('c1');
      for (var i = 0; i < 30; i++) {
        await h.flush();
      }
      expect(h.live.sockets, hasLength(1), reason: 'the model tells of it');
      expect(h.now.saying, isEmpty);

      c.kit.hold();
      await h.ask('write more');
      await h.call('n2', 'not_for_me');
      h.voice.sendOverheard(h.now.overheard!.id);
      for (var i = 0; i < 200 && c.kit.ran.length < 2; i++) {
        await h.flush();
      }
      c.chat.stop();
      await until(() => !c.chat.value.isRunning, 'stopped');
      c.kit.release();
      for (var i = 0; i < 30; i++) {
        await h.flush();
      }
      expect(c.chat.value.messages.last.stopped, isTrue);
      expect(h.live.sockets, hasLength(1));
      expect(h.now.saying, isEmpty);
    },
  );

  test('what came of overheard words is said when it is their own answer, not stopped', () async {
    Json message(String id, String role, String content, {bool stopped = false}) => {
      'id': id,
      'role': role,
      'content': content,
      if (stopped) 'stopped': true,
    };
    final cases = [
      (running: false, stopped: false, said: 'Part of it.'),
      (running: false, stopped: true, said: ''),
      // A task was under way: whoever waits for it tells of what follows.
      (running: true, stopped: false, said: ''),
    ];
    for (final x in cases) {
      final n = NotingChat({'isReady': true, 'isRunning': x.running});
      addTearDown(n.dispose);
      n.onRun = () => n.set({'isRunning': true});
      final h = await _Live.over(n);
      await h.ask('hello');
      await h.call('n1', 'not_for_me');
      expect(h.voice.sendOverheard(h.now.overheard!.id), isTrue);
      await h.flush();
      n.set({
        'isRunning': false,
        'messages': [
          message('1', 'user', 'hello'),
          message('2', 'assistant', 'Part of it.', stopped: x.stopped),
        ],
      });
      await h.flush();
      expect(h.now.saying, x.said, reason: '$x');
      h.voice.dispose();
    }
  });

  test(
    'guard: an option that is a stop phrase answers the question, whatever the model calls',
    () async {
      for (final name in ['request', 'stop']) {
        final c = await TestChat.open(askUser: true);
        final h = await _Live.open(
          c,
          reads: true,
          words: const VoiceChatWords(stopPhrases: ['stop', 'london']),
        );
        await h.ask('choose a city');
        await h.call('c1', 'request');
        await until(() => c.chat.value.pendingQuestions.length == 1, 'the question');
        await h.reading();
        await h.ask('London');
        expect(c.chat.value.isRunning, isTrue, reason: '$name: the run goes on');
        await h.call('c2', name);
        expect(h.result('c2')!['note'], 'The answer was passed to the task.', reason: name);
        expect((await h.resultOf('c1'))['state'], 'finished', reason: name);
        expect(c.model.calls.any((call) => call.results.any((r) => r.contains('London'))), isTrue);
        h.voice.dispose();
      }
    },
  );

  test('guard: live: a stop phrase answers one question: said again it stops at once', () async {
    // Also when the model did nothing with the first one.
    for (final calls in [true, false]) {
      final chat = StopOptions();
      addTearDown(chat.dispose);
      final h = await _Live.over(chat, reads: true);
      chat.question('q1');
      await h.reading();
      await h.ask('stop');
      if (calls) {
        await h.call('c1', 'request');
        chat.question('q2');
        await h.reading();
      }
      expect(chat.done, calls ? ['q1: Stop'] : isEmpty);
      await h.ask('stop');
      await h.flush();
      expect(chat.done, calls ? ['q1: Stop', 'stopped'] : ['stopped']);
      h.voice.dispose();
    }
  });

  test('guard: live: nor does a function answer another question with a stop phrase', () async {
    for (final name in ['request', 'stop']) {
      // No run of the chat goes: "stop" is not taken before the model calls.
      final chat = StopOptions(isRunning: false);
      addTearDown(chat.dispose);
      final h = await _Live.over(chat, reads: true);
      Future<void> asks(String id) {
        chat.question(id);
        return h.reading();
      }

      await asks('q1');
      await h.ask('stop');
      await h.call('c1', name);
      await asks('q2');
      await h.ask('stop');
      await h.call('c2', name);
      expect(chat.done, ['q1: Stop'], reason: name);
      expect(h.result('c2')!['state'], 'nothing running', reason: name);
      await h.answer('Nothing is running.');
      // Other words, and it is an answer again.
      await h.ask('go on');
      await h.call('c3', 'request');
      await asks('q3');
      await h.ask('stop');
      await h.call('c4', name);
      expect(chat.done, ['q1: Stop', 'q2: Go on', 'q3: Stop'], reason: name);
      h.voice.dispose();
    }
  });

  test(
    'guard: live: a stop phrase said before a question was read out is no answer to it',
    () async {
      for (final name in ['request', 'stop']) {
        final chat = StopOptions();
        addTearDown(chat.dispose);
        final h = await _Live.over(chat, reads: true);
        chat.question('q1');
        await h.reading();
        await h.ask('stop');
        // Answered on the screen before the model calls, and another one is asked.
        chat
          ..set({'pendingQuestions': <Json>[]})
          ..question('q2');
        await h.reading();
        await h.call('c1', name);
        expect(chat.done, ['stopped'], reason: name);
        h.voice.dispose();
      }
    },
  );

  test(
    'guard: with a question waiting, a stop phrase that is no option of it stops at once',
    () async {
      final c = await TestChat.open(askUser: true);
      final h = await _Live.open(c);
      await h.ask('choose a city');
      await h.call('c1', 'request');
      await until(() => c.chat.value.pendingQuestions.length == 1, 'the question');
      await h.flush();
      await h.ask('stop');
      await until(() => !c.chat.value.isRunning, 'the stop');
    },
  );

  test('guard: the end lets go of the host’s sound, also of one that is broken', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    h.socket.speak('A long story.', 3000);
    await h.flush(200);
    final report = FlutterError.onError;
    FlutterError.onError = (_) {};
    addTearDown(() => FlutterError.onError = report);
    h.live.lostClock = StateError('no clock');
    h.voice.stop();
    await h.flush();
    FlutterError.onError = report;
    expect(h.live.closed, 1);
    expect(h.now.session.microphone, VoiceMicrophone.off);
  });

  test('the model’s voice spoken over in a chat dies away; memory keeps what was heard', () async {
    final c = await TestChat.open();
    final h = await _Live.open(c);
    await h.ask('Tell me about tea');
    h.socket.speak('Tea is drunk in the morning. ', 2000);
    await h.live.hear(520);
    h.socket.start(h.socket.audioMs);
    await settled();
    expect(h.live.fades, [150]);
    await h.flush(5000);
    final answer = (await c.remembered()).firstWhere((m) => m.startsWith('assistant'));
    expect(answer, startsWith('assistant: Tea'));
    expect(answer, contains('stopped before it was all said'));
    expect(answer, contains('did not hear the rest'));
    expect(c.said.where((m) => m.contains('stopped before')), isEmpty, reason: 'not on the screen');
    h.voice.stop();
  });
}
