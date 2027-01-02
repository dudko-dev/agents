// The transport over Google's Live API against a server and a sound of the test's: agent-web-ui's
// `tests/voice-gemini-live.test.ts`, case by case (but its browser sound: an AudioContext and a
// worklet, no part of the port). Each `guard:` test is mutation-checked.
import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/gemini_live.dart';
import 'helpers/voice_clock.dart';

const allow = VoiceApprovalVerdict.allow;

VoiceApprovalOptions reader(VoiceApprovalVerdict Function(String reply) read) =>
    VoiceApprovalOptions(
      read: ({required question, required reply, required signal}) async => read(reply),
    );
final yes = reader((_) => allow);
final reads = reader(
  (reply) => reply.contains('не')
      ? VoiceApprovalVerdict.deny
      : reply.toLowerCase().contains('да')
      ? allow
      : VoiceApprovalVerdict.unclear,
);

Future<SpeechAudio> Function(String, {String? lang, required Object signal}) sounding(int bytes) =>
    (text, {lang, required signal}) async => SpeechAudio(Uint8List(bytes), 'audio/wav');

const find = GeminiLiveFunction(name: 'find');
const send = GeminiLiveFunction(name: 'send');
const wait = GeminiLiveFunction(name: 'wait', behavior: GeminiLiveBehavior.blocking);

class Harness {
  Harness({
    List<GeminiLiveFunction> functions = const [],
    VoiceApprovalOptions approvals = const VoiceApprovalOptions(),
    num silenceTimeoutMs = voiceSilenceTimeoutMs,
    Future<GeminiLiveCredential> Function()? credentials,
    GeminiLiveConnect? connect,
    SynthesizeSpeech? synthesize,
    GeminiLiveThinking? thinkingLevel,
    GeminiLiveTurnDetection turnDetection = const GeminiLiveTurnDetection(),
    VoiceSource source = VoiceSource.owner,
    String model = geminiLiveModel,
    String? voice,
    String? instructions,
    num openingGuardMs = voiceOpeningGuardMs,
    num fadeOutMs = voiceFadeOutMs,
    String? Function()? langNow,
  }) {
    transport = GeminiLiveTransport(
      langNow: langNow,
      credentials: () {
        asked++;
        return credentials?.call() ?? Future.value(const GeminiLiveCredential.apiKey('the-key'));
      },
      lang: 'ru-RU',
      connect: connect ?? live.connect,
      createAudio: live.createAudio,
      now: clock.now,
      setTimer: clock.setTimer,
      functions: functions,
      openingGuardMs: openingGuardMs,
      fadeOutMs: fadeOutMs,
      synthesize: synthesize,
      thinkingLevel: thinkingLevel,
      turnDetection: turnDetection,
      source: source,
      model: model,
      voice: voice,
      instructions: instructions,
    );
    session = VoiceSession(
      transport: transport,
      approvals: approvals,
      silenceTimeoutMs: silenceTimeoutMs,
      now: clock.now,
      setTimer: clock.setTimer,
      onEvent: (event) {
        raw.add(event);
        events.add(wireEvent(event));
      },
      onPartial: (p) => partials.add('${p.fromUser ? 'user' : 'agent'}: ${p.text}'),
    );
    session.addListener(() {
      final state = '${now.status.name}${now.reconnecting ? ' reconnecting' : ''}';
      if (states.lastOrNull != state) states.add(state);
    });
  }

  final clock = FakeClock();
  late final live = FakeLive(clock);
  late final GeminiLiveTransport transport;
  late final VoiceSession session;
  final raw = <VoiceSessionEvent>[];
  final partials = <String>[];
  final events = <Json>[];
  final states = <String>[];
  var asked = 0;

  VoiceSessionSnapshot get now => session.value;
  FakeSocket get socket => live.sockets.first;
  FakeSocket get last => live.sockets.last;
  List<Object?> get types => [for (final e in events) e['type']];
  List<Json> of(String type) => [...events.where((e) => e['type'] == type)];
  List<Object?> get spoken => [for (final e in of('agent')) e['spoken']];
  List<(Object?, Object?)> get turns => [
    for (final e in of('agent')) (e['spoken'], e['interrupted']),
  ];
  List<Object?> get said => [for (final e in of('user')) e['text']];

  Future<void> start() async {
    await session.start();
    socket.say({
      'sessionResumptionUpdate': {'newHandle': 'handle-1', 'resumable': true},
    });
    await live.hear(1000);
  }

  /// The person says something; begun now by the server's count.
  Future<void> ask(String text, [FakeSocket? on]) async {
    final s = on ?? socket;
    s.start(s.audioMs);
    await live.hear(400);
    s.end(text);
    await settled();
  }

  /// A reply to a question for approval, and the time more words are waited for.
  Future<void> reply(String text) async {
    await ask(text);
    await clock.advance(800);
  }

  /// A noise of 200 ms.
  Future<void> noise() async {
    socket.start(socket.audioMs);
    await live.hear(200);
    socket.end('');
  }

  Future<VoiceApprovalResult> request([String text = question, String id = 'a']) =>
      session.requestApproval(VoiceApprovalRequest(id: id, question: text));

  /// The reader's connection reads the question as [as].
  Future<FakeSocket> readQuestion([String as = question]) async {
    await settled();
    final reader = last
      ..speak(as, 1000)
      ..done();
    await settled();
    return reader;
  }

  /// The question is being said, and somebody speaks from 300 ms before its end.
  Future<void> speakOverQuestion() async {
    await start();
    unawaited(request());
    await readQuestion();
    await live.hear(1000);
    // 300 ms are taken off for the words Google looks back for: begun at 700.
    socket.start(socket.audioMs);
    await live.hear(600);
    expect(now.approval?.waiting, isTrue);
  }

  void stop() => session.dispose();
}

const question = 'Отправить отчёт Ивану?';

/// A question for approval was answered "yes", and the host was told so.
Future<Harness> approved({List<GeminiLiveFunction>? functions}) async {
  final t = Harness(
    functions: functions ?? const [send, GeminiLiveFunction(name: 'other')],
    approvals: yes,
  );
  await t.start();
  await t.ask('Отправь отчёт');
  t.socket
    ..call('c0', 'send')
    ..done();
  await settled();
  final result = t.request();
  await t.readQuestion();
  await t.live.hear(3000);
  await t.reply('Да');
  expect((await result).decision, VoiceApprovalDecision.allow);
  expect(t.of('function-call'), hasLength(1));
  return t;
}

Matcher failsWith(String words) => throwsA(predicate((e) => '$e'.contains(words), words));

void main() {
  group('opening', () {
    test('nothing is opened, asked for or sent before start', () async {
      final t = Harness();
      await t.clock.advance(10000);
      expect((t.live.opened, t.asked, t.live.sockets.length), (0, 0, 0));
      t.stop();
    });

    test('Google is connected to only once the microphone may be used', () async {
      final t = Harness();
      final allowed = Completer<void>();
      t.live.allowed = () => allowed.future;
      final started = t.session.start();
      expect(t.live.opened, 1, reason: 'in the tap itself');
      await settled();
      expect((t.asked, t.live.sockets.length), (0, 0));
      allowed.complete();
      await started;
      expect(t.live.sockets, hasLength(1));
      expect(t.now.microphone, VoiceMicrophone.on);
    });

    test('guard: stopped while the microphone is asked for: nothing is connected', () async {
      final t = Harness();
      final allowed = Completer<void>();
      t.live.allowed = () => allowed.future;
      final started = expectLater(t.session.start(), throwsA(anything));
      await settled();
      t.session.stop();
      allowed.complete();
      await started;
      await settled();
      expect((t.asked, t.live.sockets.length), (0, 0));
      expect(t.now.microphone, VoiceMicrophone.off);
    });

    // Dart's own.
    test('guard: what is heard before it says it listens is never sent', () async {
      final t = Harness();
      t.live.mute = true;
      final started = t.session.start();
      await settled();
      expect(t.now.microphone, VoiceMicrophone.opening);
      await t.live.hear(400);
      t.live.mute = false;
      t.socket.say({'setupComplete': <String, Object?>{}});
      await started;
      t.socket
        ..say({
          'sessionResumptionUpdate': {'newHandle': 'handle-1', 'resumable': true},
        })
        ..drop(1006);
      await t.clock.advance(100);
      expect(t.live.sockets, hasLength(2));
      expect((t.socket.audioMs, t.last.audioMs), (0, 0));
    });

    test('a refused microphone fails start and lets everything go', () async {
      final t = Harness();
      t.live.allowed = () async => throw StateError('denied');
      await expectLater(t.session.start(), failsWith('denied'));
      expect((t.live.closed, t.live.sockets.length), (1, 0));
    });

    test('the setup: transcripts, a voice in the language, compression, resumption', () async {
      final t = Harness(
        voice: 'Kore',
        instructions: 'Be brief.',
        turnDetection: const GeminiLiveTurnDetection(
          silenceMs: 600,
          endSensitivity: GeminiLiveSensitivity.low,
        ),
        functions: const [
          GeminiLiveFunction(name: 'find', description: 'Find', parameters: {'type': 'OBJECT'}),
          wait,
        ],
      );
      await t.start();
      expect(t.socket.url, endsWith('v1beta.GenerativeService.BidiGenerateContent?key=the-key'));
      expect(t.socket.setup, {
        'model': 'models/gemini-live-1',
        'generationConfig': {
          'responseModalities': ['AUDIO'],
          'speechConfig': {
            'languageCode': 'ru-RU',
            'voiceConfig': {
              'prebuiltVoiceConfig': {'voiceName': 'Kore'},
            },
          },
        },
        'systemInstruction': {
          'parts': [
            {'text': 'Be brief.'},
          ],
        },
        'tools': [
          {
            'functionDeclarations': [
              {
                'name': 'find',
                'description': 'Find',
                'parameters': {'type': 'OBJECT'},
                'behavior': 'NON_BLOCKING',
              },
              {'name': 'wait', 'behavior': 'BLOCKING'},
            ],
          },
        ],
        'inputAudioTranscription': {
          'languageCodes': ['ru-RU'],
        },
        'outputAudioTranscription': <String, Object?>{},
        'realtimeInputConfig': {
          'automaticActivityDetection': {
            'prefixPaddingMs': 300,
            'endOfSpeechSensitivity': 'END_SENSITIVITY_LOW',
            'silenceDurationMs': 600,
          },
        },
        'contextWindowCompression': {'slidingWindow': <String, Object?>{}},
        'sessionResumption': <String, Object?>{},
      });
      expect(t.socket.audioMs, 1000, reason: 'silence too');
    });

    test('a token goes to the constrained method, as an access token', () async {
      final t = Harness(
        credentials: () async => const GeminiLiveCredential.token('auth_tokens/a+b'),
        model: 'gemini-4-live',
      );
      await t.start();
      expect(
        t.socket.url,
        endsWith('BidiGenerateContentConstrained?access_token=auth_tokens%2Fa%2Bb'),
      );
      expect(t.socket.setup['model'], 'models/gemini-4-live');
    });

    test('a refused setup fails start with Google’s words', () async {
      final t = Harness();
      t.live.refusals.add((1007, 'Unsupported language code'));
      await expectLater(
        t.session.start(),
        throwsA(
          isA<GeminiLiveError>()
              .having((e) => e.code, 'code', 1007)
              .having((e) => e.message, 'message', contains('Unsupported language code')),
        ),
      );
      expect(t.live.closed, 1);
      expect(t.now.microphone, VoiceMicrophone.off);
    });

    test('a connection nobody answers is given up', () async {
      final t = Harness();
      t.live.mute = true;
      final failed = expectLater(t.session.start(), failsWith('in time'));
      await t.clock.advance(15000);
      await failed;
      expect(t.clock.pending, 0);
    });

    // Dart's own: the credentials' callback may throw before it gives a future.
    test('credentials that fail, now or later, fail start', () async {
      for (final credentials in <Future<GeminiLiveCredential> Function()>[
        () => throw StateError('no key'),
        () async => throw StateError('no key'),
      ]) {
        final t = Harness(credentials: credentials);
        await expectLater(t.session.start(), failsWith('no key'));
        expect((t.live.closed, t.clock.pending), (1, 0));
      }
    });
  });

  group('a conversation', () {
    test('a question is answered aloud, and both sides are in the events', () async {
      final t = Harness();
      await t.start();
      await t.ask('Почему небо голубое?');
      t.socket
        ..speak('Из-за рассеяния ', 800)
        ..speak('света.', 400);
      expect(t.now.status, VoiceSessionStatus.speaking);
      expect(t.live.given, [800, 400], reason: 'played as it arrives');
      t.socket.done();
      await t.clock.advance(1100);
      expect(t.of('agent'), isEmpty, reason: 'it is still being heard');
      await t.clock.advance(200);
      expect(t.events, [
        {'type': 'started'},
        {
          'type': 'user',
          'id': 'utterance-1',
          'source': 'owner',
          'text': 'Почему небо голубое?',
          // Speech is dated back a little.
          'at': 1700,
          'forApproval': false,
        },
        {
          'type': 'agent',
          'id': 'turn-2',
          'text': 'Из-за рассеяния света.',
          'spoken': 'Из-за рассеяния света.',
          'interrupted': false,
        },
      ]);
      expect(t.states, ['idle', 'listening', 'thinking', 'speaking', 'listening']);
      expect(t.socket.messages, isEmpty, reason: 'the model heard the question itself');
    });

    test('a hesitation of the model is silence, not speech', () async {
      final t = Harness();
      await t.start();
      await t.ask('?');
      t.socket.speak('Сейчас', 400);
      await t.clock.advance(1000);
      expect(t.now.status, VoiceSessionStatus.thinking);
      t.socket.speak(' скажу.', 400);
      expect(t.now.status, VoiceSessionStatus.speaking);
      t.socket.done();
      await t.clock.advance(500);
      expect(t.spoken, ['Сейчас скажу.']);
    });

    test('spoken over, it stops at once and tells what was said', () async {
      final t = Harness();
      await t.start();
      await t.ask('Расскажи про чай');
      t.socket
        ..speak('Чай пьют утром. ', 1000)
        ..speak('Его заваривают кипятком.', 1000)
        ..speak(' И пьют горячим.', 1000);
      await t.live.hear(1520);
      t.socket.start(t.socket.audioMs);
      expect(t.live.sounding, isFalse);
      expect(t.types.skip(t.types.length - 2), ['agent', 'barge-in']);
      expect(t.turns, [('Чай пьют утром. Его', true)]);
      t.socket.interrupted();
      // The next answer is another one.
      await t.live.hear(400);
      t.socket
        ..end('А кофе?')
        ..speak('Кофе тоже.', 400)
        ..done();
      await t.clock.advance(500);
      expect(t.of('agent')[1]['text'], 'Кофе тоже.');
      expect(t.of('barge-in'), hasLength(1));
    });

    test('the words whose sound has not all arrived do not count as said', () async {
      final t = Harness();
      await t.start();
      await t.ask('?');
      t.socket.speak('одно длинное предложение из многих слов', 300);
      await t.clock.advance(290);
      t.socket.start(t.socket.audioMs);
      expect(t.spoken, ['одно']);
      expect(t.of('agent')[0]['text'], 'одно длинное предложение из многих слов');
    });

    test('speech in the pause after an answer does not make it an interrupted one', () async {
      final t = Harness();
      await t.start();
      await t.ask('?');
      t.socket.speak('Готово.', 500);
      await t.live.hear(600);
      // The model holds its turn a little longer than its voice.
      t.socket
        ..start(t.socket.audioMs)
        ..interrupted();
      expect(t.turns, [('Готово.', false)]);
      expect(t.of('barge-in'), isEmpty);
    });

    test('interrupt stops the answer, and the rest of it is never heard', () async {
      final t = Harness(functions: const [find]);
      await t.start();
      await t.ask('?');
      t.socket.speak('Первое.', 500);
      await t.clock.advance(200);
      t.session.interrupt();
      expect(t.live.sounding, isFalse);
      final count = t.live.given.length;
      t.socket
        ..speak('Второе.', 500)
        ..call('c1', 'find');
      expect(t.live.given, hasLength(count));
      expect(t.of('function-call'), isEmpty, reason: 'nor what it calls');
      expect(t.socket.refused('c1'), isTrue);
      expect(t.of('barge-in'), isEmpty);
      expect(t.now.status, VoiceSessionStatus.listening);
    });

    test('interrupt before the answer began: it is not said when it comes', () async {
      final t = Harness();
      await t.start();
      await t.ask('?');
      t.session.interrupt();
      t.socket
        ..speak('Ответ.', 500)
        ..done();
      await t.clock.advance(1000);
      expect(t.live.given, isEmpty);
      expect([for (final e in t.of('agent')) (e['text'], e['interrupted'])], [('', true)]);
    });

    test('a noise is no utterance, and what the model says to it is not heard', () async {
      final t = Harness();
      await t.start();
      await t.noise();
      t.socket.speak('Что?', 300);
      await t.clock.advance(3000);
      expect(t.of('user'), isEmpty);
      expect(t.live.given, isEmpty);
      expect(t.now.hearing, isFalse);
    });

    test('an answer that never comes ends the turn', () async {
      final t = Harness();
      await t.start();
      await t.ask('?');
      await t.clock.advance(20300);
      expect(t.of('agent')[0]['error'], contains('no answer'));
      expect(t.now.status, VoiceSessionStatus.listening);
    });

    test('a model that does not tell when somebody speaks', () async {
      final t = Harness();
      await t.start();
      t.socket
        ..words('Который ')
        ..words('час?')
        ..speak('Полдень.', 400)
        ..done();
      await t.clock.advance(500);
      expect(t.said, ['Который час?']);
      expect(t.spoken, ['Полдень.']);
      // Its interruption is known from the model's own word.
      await t.ask('Ещё');
      t.socket.speak('Долгий ответ', 1000);
      await t.clock.advance(500);
      t.socket.interrupted();
      expect(t.live.sounding, isFalse);
      expect(t.of('barge-in'), hasLength(1));
    });

    test('the microphone lost ends the session', () async {
      final t = Harness();
      await t.start();
      t.live.lose(StateError('unplugged'));
      expect(t.of('ended'), [
        {'type': 'ended', 'reason': 'error', 'error': 'unplugged'},
      ]);
      expect(t.socket.closed, 1000);
    });
  });

  group('functions', () {
    Object? responseOf(Json message) =>
        ((message['toolResponse']! as Json)['functionResponses']! as List).single;

    test('a call runs while the conversation goes on, and its result is told', () async {
      final t = Harness(functions: const [find]);
      await t.start();
      await t.ask('Найди кофейню');
      t.socket
        ..speak('Ищу.', 300)
        ..call('c1', 'find', {'what': 'кофейня'});
      expect(t.of('function-call'), [
        {
          'type': 'function-call',
          'id': 'c1',
          'name': 'find',
          'arguments': {'what': 'кофейня'},
        },
      ]);
      t.socket.done();
      await t.clock.advance(400);
      await t.ask('А столица Казахстана?');
      t.socket
        ..speak('Астана.', 300)
        ..done();
      await t.clock.advance(400);
      t.session.sendFunctionResult('c1', 'Зелёный слон');
      expect(responseOf(t.socket.messages.last), {
        'id': 'c1',
        'name': 'find',
        'response': {'result': 'Зелёный слон'},
        'scheduling': 'WHEN_IDLE',
      });
      // Nobody asked: the model speaks on its own account.
      t.socket
        ..speak('Нашёл: Зелёный слон.', 500)
        ..done();
      await t.clock.advance(600);
      expect(t.spoken, ['Ищу.', 'Астана.', 'Нашёл: Зелёный слон.']);
    });

    test('the scheduling of a result is chosen by function or by result', () async {
      final t = Harness(
        functions: [
          const GeminiLiveFunction(name: 'log', scheduling: GeminiLiveScheduling.silent),
          GeminiLiveFunction(
            name: 'alarm',
            schedulingOf: (out) =>
                out == 'fire' ? GeminiLiveScheduling.interrupt : GeminiLiveScheduling.silent,
          ),
          const GeminiLiveFunction(
            name: 'wait',
            behavior: GeminiLiveBehavior.blocking,
            scheduling: GeminiLiveScheduling.silent,
          ),
        ],
      );
      await t.start();
      await t.ask('?');
      for (final name in ['log', 'alarm', 'wait']) {
        t.socket.call(name, name);
      }
      t.session
        ..sendFunctionResult('log', {'ok': true})
        ..sendFunctionResult('alarm', 'fire')
        ..sendFunctionResult('wait', [1])
        ..sendFunctionResult('wait', 'twice')
        ..sendFunctionResult('unknown', 1);
      expect(t.socket.messages.map(responseOf), [
        {
          'id': 'log',
          'name': 'log',
          'response': {'ok': true},
          'scheduling': 'SILENT',
        },
        {
          'id': 'alarm',
          'name': 'alarm',
          'response': {'result': 'fire'},
          'scheduling': 'INTERRUPT',
        },
        {
          'id': 'wait',
          'name': 'wait',
          'response': {
            'result': [1],
          },
        },
      ]);
    });

    // Dart's own: an object JavaScript would write as `{}` is no JSON here.
    test('a result that is no JSON fails where it is given, and the call stays open', () async {
      final t = Harness(functions: const [find]);
      await t.start();
      await t.ask('?');
      t.socket.call('c1', 'find');
      expect(
        () => t.session.sendFunctionResult('c1', Object()),
        throwsA(isA<JsonUnsupportedObjectError>()),
      );
      expect(t.socket.messages, isEmpty);
      t.session.sendFunctionResult('c1', null);
      expect((responseOf(t.socket.messages.single)! as Json)['response'], {'result': null});
    });

    test('a result that interrupts stops the voice, and is no barge-in', () async {
      final t = Harness(
        functions: const [
          GeminiLiveFunction(name: 'alarm', scheduling: GeminiLiveScheduling.interrupt),
        ],
      );
      await t.start();
      await t.ask('?');
      t.socket
        ..call('a', 'alarm')
        ..speak('Долгая история', 2000);
      await t.clock.advance(500);
      t.session.sendFunctionResult('a', 'fire');
      t.socket.interrupted();
      expect(t.live.sounding, isFalse);
      t.socket
        ..speak('Пожар!', 300)
        ..done();
      await t.clock.advance(400);
      expect(t.turns.map((e) => e.$2), [true, false]);
      expect(t.of('barge-in'), isEmpty);
    });

    test('above minimal thinking no function blocks and no result is scheduled', () async {
      final t = Harness(thinkingLevel: GeminiLiveThinking.low, functions: const [wait]);
      await t.start();
      expect(jsonEncode(t.socket.setup['tools']), contains('"behavior":"NON_BLOCKING"'));
      expect((t.socket.setup['generationConfig']! as Json)['thinkingConfig'], {
        'thinkingLevel': 'LOW',
      });
      await t.ask('?');
      t.socket.call('w', 'wait');
      t.session.sendFunctionResult('w', {'ok': 1});
      expect(responseOf(t.socket.messages.first), {
        'id': 'w',
        'name': 'wait',
        'response': {'ok': 1},
      });
    });

    test('a call the model takes back is told, and its late result not sent', () async {
      final t = Harness(functions: const [wait]);
      await t.start();
      await t.ask('?');
      t.socket
        ..call('w', 'wait')
        ..say({
          'toolCallCancellation': {
            'ids': ['w', 'other'],
          },
        });
      expect(t.of('function-call-cancelled'), [
        {'type': 'function-call-cancelled', 'id': 'w'},
      ]);
      t.session.sendFunctionResult('w', 1);
      expect(t.socket.messages, isEmpty);
    });

    test('a noise while a function runs takes no call from the model', () async {
      for (final when in ['during', 'after', 'no result']) {
        final t = Harness(
          functions: const [
            find,
            GeminiLiveFunction(name: 'next'),
          ],
        );
        await t.start();
        await t.ask('?');
        t.socket
          ..call('c0', 'find')
          ..done();
        await t.noise();
        if (when == 'after') await t.clock.advance(3000);
        if (when != 'no result') t.session.sendFunctionResult('c0', 'x');
        t.socket
          ..call('c1', 'next')
          ..speak('Дальше.', 200)
          ..done();
        await t.clock.advance(4000);
        expect([for (final e in t.of('function-call')) e['id']], ['c0', 'c1'], reason: when);
        expect(t.spoken.last, 'Дальше.', reason: when);
        expect(t.socket.refused('c1'), isFalse, reason: when);
        t.stop();
      }
    });

    test('a noise after a result does not silence what the model says of it', () async {
      final t = Harness(functions: const [find]);
      await t.start();
      await t.ask('?');
      t.socket
        ..call('c0', 'find')
        ..done();
      t.session.sendFunctionResult('c0', 'x');
      await t.noise();
      await t.clock.advance(3000);
      t.socket.speak('Нашёл.', 300);
      expect(t.now.status, VoiceSessionStatus.speaking);
    });

    test('a model that waits for a blocking function is not over', () async {
      final t = Harness(functions: const [wait]);
      await t.start();
      await t.ask('?');
      t.socket.call('w', 'wait');
      await t.clock.advance(60000);
      expect(t.now.status, VoiceSessionStatus.thinking);
      t.session.sendFunctionResult('w', 1);
      t.socket
        ..speak('Готово.', 300)
        ..done();
      await t.clock.advance(400);
      expect(t.spoken, ['Готово.']);
    });
  });

  group('approvals', () {
    test('a question is read on a connection of its own, and the model told of it', () async {
      final t = Harness(functions: const [find], approvals: yes);
      await t.start();
      final result = t.request();
      final reader = await t.readQuestion();
      expect(reader, isNot(t.socket));
      expect(reader.setup, isNot(contains('tools')));
      expect(reader.setup, isNot(contains('sessionResumption')));
      expect(reader.messages, [
        {
          'realtimeInput': {'text': '<text>$question</text>'},
        },
      ]);
      expect(reader.closed, 1000);
      expect(t.now.status, VoiceSessionStatus.speaking);
      await t.live.hear(1040);
      expect(t.now.approval?.waiting, isTrue);
      expect(jsonEncode(t.socket.messages), contains('"turnComplete":false'));
      expect(jsonEncode(t.socket.messages), contains('Отправить отчёт Ивану'));
      await t.live.hear(800);
      await t.reply('Да, отправляй.');
      expect(wireResult(await result), {
        'id': 'a',
        'decision': 'allow',
        'reason': 'spoken',
        'reply': 'Да, отправляй.',
      });
    });

    test(
      'guard: the model’s own answer to a reply for approval is never heard, runs nothing',
      () async {
        final t = Harness(functions: const [send], approvals: yes);
        await t.start();
        final result = t.request();
        await t.readQuestion();
        await t.live.hear(1840);
        final count = t.live.given.length;
        await t.reply('Да');
        await result;
        t.socket
          ..speak('Отправляю!', 500)
          ..call('c1', 'send')
          ..done();
        await t.clock.advance(1000);
        expect(t.live.given, hasLength(count));
        expect(t.of('agent'), isEmpty);
        expect(t.of('function-call'), isEmpty);
        expect(t.socket.refused('c1'), isTrue);
        // What comes of the next question is.
        await t.ask('Который час?');
        t.socket.speak('Полдень.', 300);
        expect(t.live.given, hasLength(count + 1));
      },
    );

    test('guard: speech noticed after the question, but maybe begun under it, is no yes', () async {
      final t = Harness(approvals: yes);
      await t.start();
      unawaited(t.request());
      await t.readQuestion();
      await t.live.hear(1040);
      expect(t.now.approval?.waiting, isTrue);
      // 480 ms after the question by Google's count: less the 300 ms the transcript reaches back,
      // that is within the echo guard.
      await t.live.hear(480);
      await t.reply('Да');
      expect(t.of('approval'), isEmpty);
      expect(t.now.approval?.attempt, 2, reason: 'asked again');
      t.stop();
    });

    test('guard: a question read otherwise than written is not heard, and refused', () async {
      final t = Harness(approvals: yes);
      await t.start();
      final result = t.request();
      for (final said in ['Конечно! $question', 'Отправить отчёт Игорю?', 'Отправить отчёт']) {
        await t.readQuestion(said);
      }
      expect(t.live.sockets, hasLength(4), reason: 'three times');
      expect(wireResult(await result), {'id': 'a', 'decision': 'deny', 'reason': 'not-spoken'});
      expect(t.of('error')[0]['error'], contains('did not read the text as it was given'));
    });

    // Dart's own: the TypeScript's tests have it only in the comment of its code.
    test('guard: a question whose words came without their sound was not asked', () async {
      final t = Harness(approvals: yes);
      await t.start();
      final result = t.request();
      for (var i = 0; i < 3; i++) {
        await settled();
        t.last
          ..say({
            'serverContent': {
              'outputTranscription': {'text': question},
            },
          })
          ..done();
      }
      expect((await result).reason, VoiceApprovalReason.notSpoken);
    });

    test('guard: words added in the middle stop the voice', () async {
      final t = Harness(approvals: yes);
      await t.start();
      final result = t.request();
      await settled();
      final reader = t.last..speak('Отправить отчёт', 1000);
      await t.clock.advance(300);
      expect(t.live.sounding, isTrue, reason: 'as it comes: every word so far is the text’s');
      reader.speak(' Петру?', 500);
      expect(t.live.sounding, isFalse);
      expect((await result).reason, VoiceApprovalReason.notSpoken);
    });

    test('guard: a question with a number is held to its text before a word is heard', () async {
      final t = Harness(approvals: yes);
      await t.start();
      final result = t.request('Удалить 12.5 ГБ?');
      await settled();
      t.last.speak('Удалить', 500);
      expect(t.live.given, isEmpty);
      for (final said in [' 125 ГБ?', 'Удалить двенадцать ГБ?', 'Удалить 12.5 ГБ?']) {
        await t.readQuestion(said);
      }
      expect(t.live.sounding, isTrue, reason: 'the third time it was right');
      t.session.stop();
      await result;
    });

    test('some models’ transcripts have the marks around the text', () async {
      final t = Harness(approvals: yes);
      await t.start();
      final said = t.session.say('Готово, Пётр!');
      await settled();
      t.last
        ..speak('<te', 100)
        ..speak('xt>готово, петр!</text>', 400)
        ..done();
      await t.clock.advance(600);
      expect((await said).completed, isTrue);
      expect((await said).spoken, 'Готово, Пётр!');
    });

    Future<({bool completed, int tries})> readAs(String text, String said) async {
      final t = Harness(approvals: yes);
      await t.start();
      final spoken = t.session.say(text);
      for (var i = 0; i < 3; i++) {
        await settled();
        final reader = t.live.sockets.last;
        if (reader.closed != null) break;
        reader
          ..speak(said, 400)
          ..done();
      }
      await t.clock.advance(2000);
      final completed = (await spoken).completed;
      final tries = t.live.sockets.length - 1;
      t.session.dispose();
      return (completed: completed, tries: tries);
    }

    test('a transcript that differs in punctuation alone is the text, read once', () async {
      for (final (text, said) in [
        ('Send it?', 'send it.'),
        ('Отправить отчёт Ивану.', 'Отправить отчёт Ивану'),
        ('Готово, Пётр, всё отправлено.', 'Готово Пётр всё, отправлено'),
        ('Удалить 1.5 ГБ, да?', 'Удалить 1.5 ГБ: да.'),
      ]) {
        expect(await readAs(text, said), (completed: true, tries: 1), reason: said);
      }
    });

    test('guard: a number or a word read otherwise is not the text', () async {
      for (final (text, said) in [
        ('Удалить 1.5 ГБ?', 'Удалить 15 ГБ?'),
        ('Встреча в 10:30.', 'Встреча в 1030.'),
        ('Перевести 1,000?', 'Перевести 1.000?'),
        ('Send the report to Ann.', 'Send the report.'),
        ('Send the report.', 'Send the report now.'),
        ('Send the report, Ann.', 'Send the report, Dan.'),
      ]) {
        expect((await readAs(text, said)).completed, isFalse, reason: said);
      }
    });

    test('a reader that stays silent is asked again, and given up', () async {
      final t = Harness(approvals: yes);
      await t.start();
      final said = t.session.say('Готово.');
      await t.clock.advance(25000);
      expect(t.live.sockets, hasLength(4));
      expect((await said).completed, isFalse);
      expect((await said).spoken, '');
    });

    test('the answer under way waits for an approval, from a pause in it to its end', () async {
      final t = Harness(approvals: yes);
      await t.start();
      await t.ask('Расскажи');
      t.socket
        ..speak('Начало', 700)
        ..speak('', 200, loud: false)
        ..speak(' и конец.', 1000)
        ..done();
      await t.clock.advance(300);
      final result = t.request();
      await t.clock.advance(300);
      expect(t.live.sounding, isTrue, reason: 'not cut in the middle of a word');
      await t.clock.advance(250);
      expect(t.live.sounding, isFalse, reason: 'stopped in the pause');
      await t.readQuestion();
      await t.live.hear(1840);
      final count = t.live.given.length;
      await t.reply('Да');
      await result;
      t.socket.interrupted();
      expect(t.live.given, hasLength(count + 2), reason: 'the rest of the pause and the end');
      await t.clock.advance(1300);
      expect(t.spoken, ['Начало и конец.']);
      expect(t.of('barge-in'), isEmpty);
    });

    test('with synthesize the host’s own speech is heard, and no reader connects', () async {
      final t = Harness(synthesize: sounding(4), approvals: yes);
      await t.start();
      final said = t.session.say('Report');
      await settled();
      expect(t.live.given, [4]);
      await t.clock.advance(50);
      expect((await said).spoken, 'Report');
      expect(t.live.sockets, hasLength(1));
    });

    test('say waits for the answer, and is dropped when it is spoken over', () async {
      final t = Harness(synthesize: sounding(1000));
      await t.start();
      await t.ask('?');
      t.socket.speak('Ответ.', 500);
      final said = t.session.say('Один два три четыре');
      await t.clock.advance(400);
      expect(t.live.given, [500]);
      t.socket.done();
      await t.clock.advance(600);
      expect(t.live.given, [500, 1000]);
      t.socket.start(t.socket.audioMs);
      expect((await said).completed, isFalse);
      expect((await said).spoken, 'Один два');
    });

    test('guard: a source of several voices approves nothing', () async {
      final t = Harness(source: VoiceSource.other, approvals: yes);
      await t.start();
      final result = t.request();
      await t.readQuestion();
      await t.live.hear(2000);
      await t.reply('Да');
      expect(t.of('user')[0]['source'], 'other');
      await t.clock.advance(60000);
      expect((await result).decision, VoiceApprovalDecision.deny);
    });

    // Google promises no order between a transcript and the rest.

    test(
      'guard: the rest of the words, after the end of speech over the question, is no yes',
      () async {
        for (final late in [120, 900, 2500]) {
          final t = Harness(approvals: reads);
          await t.speakOverQuestion();
          t.socket.end('Ну');
          await t.live.hear(late);
          t.socket.words('да');
          await t.live.hear(1200);
          expect(t.of('approval'), isEmpty, reason: '$late ms later');
          t.stop();
        }
      },
    );

    test('guard: words that come after their utterance was given up are as old as it', () async {
      final t = Harness(approvals: reads);
      await t.speakOverQuestion();
      t.socket.end('');
      await t.live.hear(3400);
      t.socket.words('да');
      await t.live.hear(1200);
      expect(t.of('approval'), isEmpty);
      t.stop();
    });

    test('guard: words that come during the next utterance may be the last one’s', () async {
      // Without words yet, however long ago; with some, a moment ago.
      for (final (first, later) in [('', 400), ('', 6000), ('Ну', 1000)]) {
        final what = '$later ms after "$first"';
        final t = Harness(approvals: reads);
        await t.speakOverQuestion();
        t.socket.end(first);
        await t.live.hear(later);
        expect(t.now.approval?.attempt, 1);
        t.socket
          ..start(t.socket.audioMs)
          ..words('да');
        await t.live.hear(200);
        t.socket.end('');
        await t.live.hear(900);
        expect(t.of('approval'), isEmpty, reason: what);
        expect(t.now.approval?.attempt, 2, reason: 'asked again');
        await t.readQuestion();
        await t.live.hear(3000);
        await t.reply('Да');
        expect(t.of('approval').single['decision'], 'allow', reason: what);
      }
    });

    test('guard: a reply that may be older than the question is not given to the model', () async {
      final t = Harness(functions: const [send], approvals: reads);
      await t.start();
      // A noise, and Google may still have words for it.
      await t.noise();
      await t.live.hear(4000);
      unawaited(t.request());
      await t.readQuestion();
      await t.live.hear(1840);
      await t.reply('Да');
      expect(t.now.approval?.attempt, 2);
      t.socket.call('c1', 'send');
      expect(t.socket.refused('c1'), isTrue);
      expect(t.of('user')[0]['forApproval'], isTrue);
      t.stop();
    });

    test('guard: words of uncertain age said between two questions run nothing', () async {
      final t = Harness(functions: const [send], approvals: reads);
      await t.start();
      await t.noise();
      await t.live.hear(4000);
      unawaited(t.request());
      unawaited(t.request(question, 'b'));
      await t.readQuestion();
      await t.live.hear(1200);
      t.session.answerApproval('a', VoiceApprovalDecision.allow);
      await settled();
      await t.ask('Да');
      t.socket.call('c1', 'send');
      await t.clock.advance(800);
      t.socket.call('c2', 'send');
      expect(t.of('user')[0]['forApproval'], isFalse);
      expect(t.of('function-call'), isEmpty);
      expect(t.socket.refused('c1') && t.socket.refused('c2'), isTrue);
      t.stop();
    });

    // Dart's own.
    test('guard: old words heard during a question run nothing once a button closed it', () async {
      final t = Harness(functions: const [send], approvals: reads);
      await t.start();
      await t.noise();
      await t.live.hear(4000);
      unawaited(t.request());
      await t.readQuestion();
      await t.live.hear(200);
      t.socket.words('Да');
      await t.live.hear(200);
      t.session.answerApproval('a', VoiceApprovalDecision.deny);
      await t.clock.advance(1000);
      t.socket
        ..call('c1', 'send')
        ..speak('Хорошо.', 100)
        ..done();
      await t.clock.advance(1000);
      // Nor when a noise has come between.
      await t.noise();
      await t.clock.advance(4000);
      t.socket.call('c2', 'send');
      await t.clock.advance(1000);
      expect(t.of('function-call'), isEmpty);
      expect(t.socket.refused('c1') && t.socket.refused('c2'), isTrue);
      t.stop();
    });

    test('guard: speech without words after a yes takes it back', () async {
      final answers = <Completer<VoiceApprovalVerdict>>[];
      final t = Harness(
        approvals: VoiceApprovalOptions(
          read: ({required question, required reply, required signal}) {
            answers.add(Completer());
            return answers.last.future;
          },
        ),
      );
      await t.start();
      unawaited(t.request());
      await t.readQuestion();
      await t.live.hear(1840);
      await t.reply('Да');
      await t.live.hear(2000);
      await t.reply('');
      await t.live.hear(3000);
      for (final answer in answers) {
        answer.complete(allow);
      }
      await settled();
      expect(t.of('approval'), isEmpty);
      expect(t.now.approval?.attempt, 2);
      t.stop();
    });

    test('guard: a reply is not taken before its last words', () async {
      final t = Harness(approvals: reads);
      await t.start();
      final result = t.request();
      await t.readQuestion();
      await t.live.hear(1840);
      await t.ask('Да');
      await t.clock.advance(300);
      t.socket
        ..speak('Отправляю', 200)
        ..words(' не надо');
      await t.clock.advance(800);
      expect(wireResult(await result), {
        'id': 'a',
        'decision': 'deny',
        'reason': 'spoken',
        'reply': 'Да не надо',
      });
    });

    test('guard: a reply the connection was lost in can only refuse', () async {
      // While they speak; after it, while more words may come; with no words at all, after a yes.
      for (final lose in ['speaking', 'waiting', 'wordless']) {
        for (final text in ['Да', 'Нет, не надо']) {
          final t = Harness(approvals: reads);
          await t.start();
          unawaited(t.request());
          await t.readQuestion();
          await t.live.hear(1840);
          t.socket.start(t.socket.audioMs);
          await t.live.hear(200);
          if (lose != 'wordless') t.socket.words(text);
          if (lose == 'waiting') t.socket.end('');
          t.socket.drop(1006);
          await t.clock.advance(100);
          final what = '$lose: $text';
          if (lose != 'wordless' && text != 'Да') {
            expect(t.of('approval').single['decision'], 'deny', reason: what);
          } else {
            expect(t.of('approval'), isEmpty, reason: what);
            expect(t.now.approval?.id, 'a');
          }
          t.stop();
        }
      }
    });

    test('guard: what the model does of a yes it overheard is refused however late', () async {
      for (final late in [0, 5100, 60000]) {
        final t = await approved();
        final count = t.live.given.length;
        await t.clock.advance(late);
        t.socket
          ..speak('Отправляю.', 300)
          ..done()
          ..call('c1', 'send')
          ..speak('Отправил.', 300)
          ..done();
        await t.clock.advance(1000);
        expect(t.of('function-call'), hasLength(1), reason: '$late ms later');
        expect(t.socket.refused('c1'), isTrue);
        expect(t.live.given, hasLength(count));
        t.stop();
      }
    });

    test('guard: after a result the model speaks, but may not act on the yes', () async {
      final t = await approved();
      t.session.sendFunctionResult('c0', 'sent');
      t.socket
        ..call('c1', 'send')
        ..speak('Отчёт отправлен.', 300)
        ..call('c2', 'send')
        ..done();
      await t.clock.advance(400);
      expect(t.spoken.last, 'Отчёт отправлен.');
      expect(t.of('function-call'), hasLength(1));
      expect(t.socket.refused('c1') && t.socket.refused('c2'), isTrue);
      // The next request is one again.
      await t.ask('А теперь другое');
      t.socket
        ..speak('Хорошо.', 100)
        ..call('c3', 'other');
      expect(t.of('function-call'), hasLength(2));
    });

    test('guard: a noise after an approval does not let the model act on the yes', () async {
      for (final (result, meanwhile) in [(true, true), (true, false), (false, true)]) {
        final t = await approved();
        if (result) t.session.sendFunctionResult('c0', 'sent');
        await t.noise();
        if (meanwhile) t.socket.call('c1', 'send');
        await t.clock.advance(4000);
        t.socket.call('c2', 'send');
        expect(t.of('function-call'), hasLength(1));
        expect(!meanwhile || t.socket.refused('c1'), isTrue);
        expect(t.socket.refused('c2'), isTrue);
        t.stop();
      }
    });

    test(
      'guard: with no news of speech, a call during an open answer is not made of a yes',
      () async {
        final t = Harness(functions: const [send], approvals: reads);
        await t.start();
        t.socket
          ..words('Расскажи')
          ..speak('Долгий рассказ', 500);
        unawaited(t.request());
        await t.readQuestion();
        await t.live.hear(3000);
        // The answer before the question has no end yet.
        t.socket
          ..words('Да')
          ..call('c1', 'send');
        await t.clock.advance(1000);
        t.socket.call('c2', 'send');
        expect(t.of('function-call'), isEmpty);
        expect(t.socket.refused('c1') && t.socket.refused('c2'), isTrue);
        expect(t.of('approval'), isEmpty);
        t.stop();
      },
    );

    test('guard: speech without words while a question is open is no noise: maybe a yes', () async {
      for (final before in [true, false]) {
        final t = Harness(functions: const [send], approvals: reads);
        await t.start();
        if (before) t.socket.start(t.socket.audioMs);
        unawaited(t.request());
        if (!before) {
          await t.readQuestion();
          await t.live.hear(500);
          t.socket.start(t.socket.audioMs);
        }
        await t.live.hear(200);
        t.socket.end('');
        await t.clock.advance(3500);
        t.socket.call('c1', 'send');
        expect(t.of('function-call'), isEmpty);
        expect(t.socket.refused('c1'), isTrue);
        t.stop();
      }
    });

    test('guard: a hasty yes, noticed as the question began, runs nothing', () async {
      final t = Harness(functions: const [send], approvals: reads);
      await t.start();
      unawaited(t.request());
      await t.readQuestion();
      await t.live.hear(200);
      await t.reply('Да');
      t.socket.call('c1', 'send');
      expect(t.of('user')[0]['forApproval'], isFalse);
      expect(t.of('function-call'), isEmpty);
      expect(t.socket.refused('c1'), isTrue);
      expect(t.of('approval'), isEmpty);
      t.stop();
    });

    test('guard: old words that land in a later reply are no yes, up to 5 s', () async {
      for (final late in [1500, 3500, 4500]) {
        final t = Harness(approvals: reads);
        await t.speakOverQuestion();
        t.socket.end('Ну');
        await t.live.hear(late);
        t.socket
          ..start(t.socket.audioMs)
          ..words('да');
        await t.live.hear(200);
        t.socket.end('');
        await t.live.hear(900);
        expect(t.of('approval'), isEmpty, reason: '$late ms');
        expect(t.now.approval?.attempt, 2);
        t.stop();
      }
    });

    test('guard: a blocking call the model makes of an overheard yes does not jam it', () async {
      final t = Harness(
        functions: const [GeminiLiveFunction(name: 'send', behavior: GeminiLiveBehavior.blocking)],
        approvals: yes,
      );
      await t.start();
      final result = t.request();
      await t.readQuestion();
      await t.live.hear(1840);
      await t.ask('Да');
      // Before the session has the words, and after.
      t.socket.call('c1', 'send');
      expect(t.socket.refused('c1'), isFalse);
      await t.clock.advance(800);
      await result;
      expect(t.socket.refused('c1'), isTrue, reason: 'its turn has not ended: it waits for this');
      t.socket.call('c2', 'send');
      expect(t.socket.refused('c2'), isTrue);
      expect(t.of('function-call'), isEmpty);
      await t.ask('Который час?');
      t.socket
        ..speak('Полдень.', 300)
        ..done();
      await t.clock.advance(400);
      expect(t.spoken.last, 'Полдень.');
    });

    test('guard: speech is dated back though Google is asked not to look back', () async {
      final t = Harness(turnDetection: const GeminiLiveTurnDetection(prefixMs: 0), approvals: yes);
      await t.start();
      expect(jsonEncode(t.socket.setup), contains('"prefixPaddingMs":0'));
      unawaited(t.request());
      await t.readQuestion();
      await t.live.hear(1520);
      await t.reply('Да');
      expect(t.of('approval'), isEmpty);
      t.stop();
    });
  });

  group('words that come late', () {
    test('interrupt in the middle of an answer: none of its parts is said', () async {
      final t = Harness();
      await t.start();
      await t.ask('?');
      t.socket.speak('Первое.', 500);
      t.session.interrupt();
      t.socket
        ..done()
        ..speak('Второе.', 500)
        ..done();
      await t.clock.advance(1000);
      expect(t.live.given, [500]);
    });

    test('the last words of a question are waited for until the model answers', () async {
      final t = Harness();
      await t.start();
      await t.ask('Который');
      await t.clock.advance(100);
      t.socket.words(' час?');
      await t.clock.advance(100);
      expect(t.of('user'), isEmpty);
      t.socket.speak('Полдень.', 300);
      expect(t.said, ['Который час?']);
      expect(t.live.given, [300], reason: 'and its answer waits for nothing');
    });

    test('the last words that come once the model speaks do not touch its answer', () async {
      // While it speaks, when it was heard to its end, and long after; with an end or not.
      for (final late in [0, 200, 400, 1500, 6000]) {
        for (final done in [true, false]) {
          final t = Harness();
          await t.start();
          await t.ask('Который');
          t.socket.speak('Сейчас ', 300);
          await t.clock.advance(late);
          t.socket
            ..words(' ча')
            ..words('с?')
            ..speak('полдень.', 600);
          if (done) t.socket.done();
          await t.clock.advance(1300);
          final what = '$late ms late, $done';
          expect(t.live.given, [300, 600], reason: what);
          expect(t.said, ['Который', 'час?'], reason: what);
          expect(t.of('barge-in'), isEmpty, reason: what);
          if (done) {
            expect(t.turns, [('Сейчас полдень.', false)], reason: what);
            expect(t.now.status, VoiceSessionStatus.listening, reason: what);
          }
          expect(t.socket.messages, isEmpty, reason: what);
          t.stop();
        }
      }
    });

    test('last words that come after the whole answer leave nothing to wait for', () async {
      final t = Harness();
      await t.start();
      await t.ask('Который');
      t.socket
        ..speak('Полдень.', 300)
        ..done();
      await t.clock.advance(1000);
      t.socket.words(' час?');
      await t.clock.advance(400);
      expect(t.now.status, VoiceSessionStatus.listening);
      expect(t.of('agent'), hasLength(1));
      // The next question has an answer of its own.
      await t.ask('А завтра?');
      t.socket
        ..speak('Тоже.', 200)
        ..done();
      await t.clock.advance(300);
      expect(t.spoken[1], 'Тоже.');
    });

    test('an answer that is there before the words it answers is said when they come', () async {
      for (final parts in [1, 2]) {
        final t = Harness(functions: const [find]);
        await t.start();
        await t.noise();
        for (var i = 0; i < parts; i++) {
          t.socket.speak('Часть $i.', 200);
          if (i == 0) t.socket.call('c', 'find');
          t.socket.done();
        }
        await t.clock.advance(1000);
        expect(t.live.given, isEmpty);
        expect(t.of('function-call'), isEmpty);
        t.socket.words('Который час?');
        await t.clock.advance(1000);
        expect(t.live.given, hasLength(parts));
        expect(t.of('function-call'), hasLength(1));
        expect(t.of('agent'), hasLength(parts));
        expect(t.now.status, VoiceSessionStatus.listening);
        t.stop();
      }
    });

    test('words that come after their utterance was given up still get an answer', () async {
      for (final answered in [100, 3200, 0]) {
        final t = Harness();
        await t.start();
        await t.noise();
        await t.clock.advance(answered);
        if (answered > 0) {
          t.socket
            ..speak('Полдень.', 200)
            ..done();
        }
        await t.clock.advance(3500 - answered);
        expect(t.live.given, isEmpty);
        t.socket.words('Который час?');
        await t.clock.advance(400);
        expect(t.said, ['Который час?']);
        if (answered > 0) {
          expect(t.live.given, [200]);
          expect(t.socket.messages, isEmpty);
          await t.clock.advance(300);
          expect(t.now.status, VoiceSessionStatus.listening);
        } else {
          expect(t.socket.messages, [
            {
              'realtimeInput': {'text': 'Который час?'},
            },
          ]);
        }
        t.stop();
      }
    });

    test('a model that does not tell when somebody speaks: late words and new ones', () async {
      final t = Harness();
      await t.start();
      t.socket
        ..words('Который')
        ..speak('Сейчас полдень.', 1000);
      await t.clock.advance(400);
      t.socket.words(' час?');
      await t.clock.advance(400);
      expect(t.live.sounding, isTrue);
      t.socket.interrupted();
      expect(t.of('barge-in'), hasLength(1));
      t.socket
        ..words('А завтра?')
        ..speak('Тоже.', 200)
        ..done();
      await t.clock.advance(300);
      expect(t.said, ['Который', 'час?', 'А завтра?']);
      expect(t.spoken.last, 'Тоже.');
      expect(t.types.skip(t.types.length - 2), ['user', 'agent']);
      // And an answer whose question comes after it.
      await t.clock.advance(3000);
      t.socket.speak('Послезавтра тоже.', 500);
      await t.clock.advance(100);
      t.socket
        ..words('А послезавтра?')
        ..done();
      await t.clock.advance(600);
      expect(t.turns.last.$2, isFalse);
      expect(t.now.status, VoiceSessionStatus.listening);
    });

    test('late words do not cut what the host says', () async {
      final t = Harness(synthesize: sounding(1000));
      await t.start();
      await t.noise();
      await t.clock.advance(3100);
      final said = t.session.say('Готово');
      await t.clock.advance(200);
      t.socket.words('Который час?');
      await t.clock.advance(1000);
      expect((await said).completed, isTrue);
      expect(t.of('barge-in'), isEmpty);
    });

    test('an answer Google never ends is over after a while of silence', () async {
      final t = Harness(synthesize: sounding(100), silenceTimeoutMs: 60000);
      await t.start();
      await t.ask('?');
      t.socket.speak('Ответ.', 500);
      final said = t.session.say('Ещё');
      await t.clock.advance(9000);
      expect(t.of('agent'), isEmpty);
      await t.clock.advance(1500);
      expect(t.spoken, ['Ответ.']);
      expect((await said).completed, isTrue);
      await t.clock.advance(61000);
      expect(t.of('ended').single['reason'], 'silence');
    });

    test('the next question is answered though the last answer had no end', () async {
      final t = Harness(functions: const [find]);
      await t.start();
      for (final (i, text) in ['Раз.', 'Два.'].indexed) {
        await t.ask('?');
        t.socket
          ..speak(text, 300)
          ..call('c$i', 'find');
        await t.live.hear(600);
      }
      await t.ask('?');
      expect(t.spoken, ['Раз.', 'Два.']);
      expect(t.of('function-call'), hasLength(2));
    });

    test('interrupt before the answer began holds however late it comes', () async {
      final t = Harness();
      await t.start();
      await t.ask('?');
      await t.clock.advance(400);
      t.session.interrupt();
      await t.clock.advance(5100);
      t.socket
        ..speak('Ответ.', 500)
        ..done()
        ..speak('Ещё.', 500);
      expect(t.live.given, isEmpty);
      await t.ask('Другое');
      t.socket.speak('Да.', 100);
      expect(t.live.given, [100]);
    });
  });

  group('the life of the connection', () {
    Json goAway(String left) => {
      'goAway': {'timeLeft': left},
    };

    test('told that the connection ends, it changes over in a quiet moment', () async {
      final t = Harness();
      await t.start();
      await t.ask('?');
      t.socket
        ..speak('Ответ.', 500)
        ..say(goAway('50s'));
      expect(t.live.sockets, hasLength(1), reason: 'not in the middle of an answer');
      t.socket.done();
      await t.clock.advance(500);
      final second = t.live.sockets[1];
      expect(t.socket.closed, 1000);
      expect(second.setup['sessionResumption'], {'handle': 'handle-1'});
      expect(t.asked, 2, reason: 'a credential for every connection');
      expect(t.states.any((s) => s.contains('reconnecting')), isTrue);
      expect(t.now.reconnecting, isFalse);
      expect(t.of('error'), isEmpty);
      await t.ask('Как дела?', second);
      second
        ..speak('Хорошо.', 200)
        ..done();
      await t.clock.advance(300);
      expect(t.spoken.last, 'Хорошо.');
    });

    test('the chat’s language changes: told to a new connection in a quiet moment', () async {
      String? lang;
      final t = Harness(langNow: () => lang);
      await t.start();
      Object? listens(FakeSocket s) => s.setup['inputAudioTranscription'];
      expect(listens(t.socket), {
        'languageCodes': ['ru-RU'],
      });
      await t.ask('?');
      t.socket.speak('Ответ.', 500);
      lang = 'en-US';
      t.session.languageChanged();
      expect(t.live.sockets, hasLength(1), reason: 'not in the middle of an answer');
      t.socket.done();
      await t.clock.advance(500);
      final second = t.live.sockets[1];
      expect(listens(second), {
        'languageCodes': ['en-US'],
      });
      expect(
        ((second.setup['generationConfig'] as Map)['speechConfig'] as Map)['languageCode'],
        'en-US',
      );
      expect(second.setup['sessionResumption'], {'handle': 'handle-1'}, reason: 'the same talk');
      // Nothing of the language changed: the connection is left as it is.
      t.session.languageChanged();
      await t.clock.advance(1000);
      expect(t.live.sockets, hasLength(2));
      expect(t.of('error'), isEmpty);
    });

    test('a language changed by a call of the model waits for that call', () async {
      String? lang;
      final t = Harness(
        langNow: () => lang,
        thinkingLevel: GeminiLiveThinking.low,
        functions: const [GeminiLiveFunction(name: 'switch')],
      );
      await t.start();
      await t.ask('?');
      t.socket
        ..call('s', 'switch')
        ..done();
      await t.clock.advance(600);
      lang = 'en-US';
      t.session.languageChanged();
      await t.clock.advance(600);
      expect(t.live.sockets, hasLength(1), reason: 'a resumed session would not know the call');
      t.session.sendFunctionResult('s', {'ok': true});
      expect(t.live.sockets, hasLength(1), reason: 'the result is still to be spoken of');
      t.socket
        ..speak('Done.', 300)
        ..done();
      await t.clock.advance(600);
      expect(t.live.sockets, hasLength(2));
    });

    test('with no quiet moment it changes over before the end', () async {
      final t = Harness();
      await t.start();
      await t.ask('?');
      t.socket
        ..speak('Долгий ответ', 60000)
        ..say(goAway('10s'));
      await t.clock.advance(4900);
      expect(t.live.sockets, hasLength(1));
      await t.clock.advance(200);
      expect(t.live.sockets, hasLength(2));
      expect(t.live.sounding, isTrue, reason: 'what has come is still said');
    });

    test('a lost connection is made again, and what was said meanwhile is not lost', () async {
      final t = Harness(functions: const [find]);
      await t.start();
      await t.ask('?');
      t.socket
        ..call('c1', 'find')
        ..speak('Начало', 500);
      t.live.refusals.addAll([(1006, ''), (1011, 'busy')]);
      t.socket.drop(1006);
      expect(t.now.reconnecting, isTrue);
      expect(t.now.microphone, VoiceMicrophone.on);
      t.session.sendFunctionResult('c1', 'x');
      await t.live.hear(2000);
      expect(t.live.sockets, hasLength(4), reason: 'at once, after 0.5 s, after 1 s');
      expect(t.now.reconnecting, isFalse);
      expect(t.last.audioMs, 2000);
      expect(jsonEncode(t.last.messages.first), contains('"id":"c1"'));
      expect(t.turns, [('Начало', true)]);
      expect(t.of('error'), isEmpty);
    });

    test('an utterance the connection was lost in ends, and the next one counts in time', () async {
      final t = Harness(approvals: yes);
      await t.start();
      t.socket.start(1000);
      await t.live.hear(200);
      t.socket
        ..words('Алло')
        ..drop(1006);
      expect(t.now.hearing, isFalse);
      await t.clock.advance(1);
      final second = t.live.sockets[1];
      await t.live.hear(200);
      final result = t.request();
      await t.readQuestion();
      await t.live.hear(1840);
      // Google counts the sound of the whole session, not of this connection.
      second.start(t.socket.audioMs + second.audioMs);
      await t.live.hear(200);
      second.end('Да');
      await t.clock.advance(800);
      expect((await result).decision, VoiceApprovalDecision.allow);
    });

    test('after a resumption the rest of an answer is a turn, sound without words none', () async {
      final t = Harness();
      await t.start();
      await t.ask('?');
      t.socket
        ..speak('Начало', 500)
        ..drop(1006);
      await t.clock.advance(600);
      final second = t.live.sockets[1];
      final count = t.live.given.length;
      second
        ..speak('', 300)
        ..done();
      await t.clock.advance(400);
      expect(t.live.given, hasLength(count));
      expect(t.of('agent'), hasLength(1));
      // Words that come after their sound are still said from the beginning.
      second
        ..speak('', 200)
        ..speak(' и конец.', 300)
        ..done();
      await t.clock.advance(600);
      expect(t.live.given.skip(count), [200, 300]);
      expect(t.turns, [('Начало', true), (' и конец.', false)]);
    });

    test('a question the connection was lost in is answered once it is back', () async {
      // As Google does: no transcript of the question, at times none of the answer.
      for (final words in ['Полдень.', '']) {
        final t = Harness(functions: const [find]);
        await t.start();
        t.socket.start(t.socket.audioMs);
        await t.live.hear(400);
        t.socket.drop(1006);
        await t.clock.advance(400);
        final second = t.live.sockets[1]
          ..speak(words, 300)
          ..speak('', 300)
          ..done();
        await t.clock.advance(800);
        expect(t.live.given, [300, 300]);
        expect(t.turns, [(words, false)]);
        // Once: sound without words after it is nothing again.
        second
          ..speak('', 300)
          ..done();
        expect(t.live.given, hasLength(2));
        expect(t.now.status, VoiceSessionStatus.listening);
        t.stop();
      }
    });

    test('interrupt after a question was lost: its answer is not said', () async {
      final t = Harness();
      await t.start();
      t.socket.start(t.socket.audioMs);
      await t.live.hear(400);
      t.socket.drop(1006);
      t.session.interrupt();
      await t.clock.advance(400);
      t.live.sockets[1].speak('Полдень.', 300);
      expect(t.live.given, isEmpty);
    });

    test('guard: what the model says to a lost reply for approval is dropped, and calls', () async {
      final t = Harness(functions: const [send], approvals: reads);
      await t.start();
      unawaited(t.request());
      await t.readQuestion();
      await t.live.hear(1840);
      final count = t.live.given.length;
      t.socket.start(t.socket.audioMs);
      await t.live.hear(200);
      t.socket.drop(1006);
      await t.clock.advance(100);
      final second = t.last
        ..call('c1', 'send')
        ..speak('Отправляю.', 300)
        ..done();
      await t.clock.advance(400);
      expect(t.live.given, hasLength(count));
      expect(t.of('function-call'), isEmpty);
      expect(second.refused('c1'), isTrue);
      expect(t.of('approval'), isEmpty);
      t.stop();
    });

    test('a session Google no longer knows ends, saying why', () async {
      final t = Harness();
      await t.start();
      t.live.refusals.add((1008, 'BidiGenerateContent session not found'));
      t.socket.drop(1006);
      await t.clock.advance(1);
      expect(t.of('ended').single['error'], contains('session not found'));
      expect((t.live.closed, t.clock.pending), (1, 0));
    });

    test('without a handle to resume a lost connection is the end', () async {
      final t = Harness();
      await t.session.start();
      t.socket
        ..say({
          'sessionResumptionUpdate': {'newHandle': '', 'resumable': false},
        })
        ..drop(1011, 'internal');
      await settled();
      expect(t.live.sockets, hasLength(1));
      expect(t.of('ended').single['error'], allOf(contains('1011'), contains('internal')));
    });

    // Dart's own.
    test('a connection given up says nothing more, though Google answers it late', () async {
      final t = Harness();
      await t.start();
      t.live.mute = true;
      t.socket.drop(1006);
      await t.clock.advance(15100);
      expect(t.live.sockets, hasLength(2));
      t.last.say({'setupComplete': <String, Object?>{}});
      expect(t.now.reconnecting, isTrue);
      t.live.mute = false;
      await t.clock.advance(600);
      expect(t.now.reconnecting, isFalse);
    });

    test('it does not try for ever', () async {
      final t = Harness();
      await t.start();
      t.live.refusals.addAll(List.filled(9, (1011, 'quota')));
      t.socket.drop(1006);
      await t.clock.advance(30000);
      expect(t.live.sockets, hasLength(6));
      expect(t.of('ended').single['error'], contains('quota'));
    });

    test('a connection lost as soon as it is made is not made for ever either', () async {
      final t = Harness();
      await t.start();
      for (var i = 0; i < 9 && t.of('ended').isEmpty; i++) {
        t.last.drop(1006);
        await t.clock.advance(4000);
      }
      expect(t.of('ended'), hasLength(1));
    });

    // Dart's own: what JavaScript reads as `undefined` must not throw here.
    test('a message that is not what the API sends changes nothing', () async {
      final t = Harness(functions: const [find]);
      await t.start();
      for (final data in <Object>['no json', '[]', '7', 'null', utf8.encode('{"serverContent":')]) {
        t.socket.onMessage(data);
      }
      for (final odd in <Object?>[null, 7, '', <Object?>[], <String, Object?>{}]) {
        t.socket.say({'serverContent': odd, 'toolCall': odd, 'voiceActivity': odd});
        for (final key in ['inputTranscription', 'outputTranscription', 'modelTurn']) {
          t.socket.say({
            'serverContent': {key: odd},
          });
          t.socket.say({
            'serverContent': {
              key: {'text': odd, 'parts': odd},
            },
          });
        }
        t.socket
          ..say({
            'toolCall': {
              'functionCalls': [
                odd,
                {'id': odd, 'name': 'find'},
                {'id': 'c', 'name': odd},
              ],
            },
          })
          ..say({
            'toolCallCancellation': {
              'ids': [odd],
            },
          });
      }
      t.socket.say({
        'serverContent': {
          'modelTurn': {
            'parts': [
              {
                'inlineData': {'data': '%%%'},
              },
            ],
          },
        },
      });
      expect(t.of('function-call'), isEmpty);
      expect(t.live.given, isEmpty);
      t.socket.done();
      await t.ask('Который час?');
      t.socket
        ..speak('Полдень.', 300)
        ..done();
      await t.clock.advance(400);
      expect(t.spoken, ['Полдень.']);
    });
  });

  group('the end', () {
    test(
      'stop closes the microphone, the sound and every connection; nothing late counts',
      () async {
        final t = Harness(functions: const [find]);
        await t.start();
        await t.ask('?');
        t.socket.speak('Первое второе третье', 1200);
        unawaited(t.session.say('Ещё'));
        await t.clock.advance(600);
        final [socket, reader] = t.live.sockets;
        t.session.stop();
        expect((socket.closed, reader.closed, t.live.closed), (1000, 1000, 1));
        expect(t.live.sounding, isFalse);
        expect(t.clock.pending, 0);
        expect(t.types.skip(t.types.length - 2), ['agent', 'ended']);
        expect(t.spoken, ['Первое']);
        final count = t.events.length;
        final sent = socket.sent.length;
        // Even events that were already on their way.
        socket
          ..call('x', 'find')
          ..drop(1006);
        reader.call('x', 'find');
        await t.live.hear(200);
        await t.clock.advance(30000);
        expect(t.events, hasLength(count));
        expect(socket.sent, hasLength(sent));
        expect(t.live.sockets, hasLength(2));
      },
    );

    test('stop while the credential is asked for: no connection is made', () async {
      final credential = Completer<GeminiLiveCredential>();
      final t = Harness(credentials: () => credential.future);
      final started = expectLater(t.session.start(), failsWith('stopped'));
      await settled();
      t.session.stop();
      credential.complete(const GeminiLiveCredential.apiKey('late'));
      await started;
      await settled();
      expect((t.live.sockets.length, t.clock.pending), (0, 0));
    });

    test('it can be started again', () async {
      final t = Harness();
      await t.start();
      t.session.stop();
      await t.session.start();
      expect(t.live.sockets, hasLength(2));
      expect(t.last.setup['sessionResumption'], isEmpty, reason: 'a new conversation');
    });
  });

  group('the beginning of the conversation', () {
    const rain = 'Из-за рассеяния света.';
    test('guard: the first sound cannot be spoken over: Google is sent silence', () async {
      final t = Harness();
      await t.start();
      await t.ask('Почему небо голубое?');
      t.socket.speak(rain, 6000);
      final before = t.socket.loudMs;
      await t.live.hear(2400, level: 3000);
      expect(t.socket.loudMs - before, 0, reason: 'what the echo canceller let through');
      await t.live.hear(600, level: 3000);
      expect(t.socket.loudMs - before, 480, reason: 'after 2.5 s of it, everything');
      t.session.dispose();
    });

    test('quiet does not use it up, and it can be off', () async {
      final t = Harness();
      await t.start();
      await t.live.hear(5000, level: 3000);
      expect(t.socket.loudMs, 5000, reason: 'nothing is played: nothing is held back');
      await t.ask('Почему небо голубое?');
      t.socket
        ..speak('Свет.', 400)
        ..done();
      await t.clock.advance(1000);
      final before = t.socket.loudMs;
      await t.live.hear(1000, level: 3000);
      expect(t.socket.loudMs - before, 1000, reason: 'heard as soon as it is silent');
      t.session.dispose();

      final off = Harness(openingGuardMs: 0);
      await off.start();
      await off.ask('Почему небо голубое?');
      off.socket.speak(rain, 6000);
      final told = off.socket.loudMs;
      await off.live.hear(400, level: 3000);
      expect(off.socket.loudMs - told, 400);
      off.session.dispose();
    });
  });

  test('guard: the credential is in no event, error, snapshot or log', () async {
    const secret = 'AIzaSy/secret+value';
    final seen = StringBuffer();
    final print = debugPrint;
    debugPrint = (message, {wrapWidth}) => seen.writeln(message);
    addTearDown(() => debugPrint = print);
    void see(Harness t) {
      t.events.forEach(seen.writeln);
      seen.writeln(messageOf(t.now.error ?? 'none'));
    }

    for (final (credential, value) in const [
      (GeminiLiveCredential.apiKey(secret), secret),
      (GeminiLiveCredential.token('auth_tokens/$secret'), 'auth_tokens/$secret'),
    ]) {
      seen.writeln(credential);
      final quotes = [
        'bad key $value',
        'bad key ${Uri.encodeComponent(value)}',
        'at wss://x/?key=$value&a=1',
        'at wss://x/?access_token=${Uri.encodeComponent(value).substring(0, 12)}',
        'bad key ${value.substring(0, 12)}',
        // Too little of it to know it by, but in its place in an address.
        'at wss://x/?key=${secret.substring(0, 6)}',
      ];
      final refusals = [for (final q in quotes) (1008, q)];
      for (final quote in quotes) {
        // Refused at the start...
        final t = Harness(credentials: () async => credential);
        t.live.refusals.add((1008, quote));
        await t.session.start().catchError((Object e) => seen.writeln(e));
        see(t);
        // ... when it is made anew, and when a text is read.
        final u = Harness(credentials: () async => credential);
        await u.start();
        u.live.refusals.addAll(refusals);
        await Future.wait([u.session.say('Привет'), u.clock.advance(100)]);
        u.socket.drop(1008, quote);
        u.live.refusals.addAll(refusals);
        await u.clock.advance(60000);
        expect(u.of('ended'), hasLength(1));
        see(u);
      }
      // A socket's error quotes the address it could not take.
      final v = Harness(
        credentials: () async => credential,
        connect: (url, {required onOpen, required onMessage, required onClose}) =>
            throw FormatException('The URL $url is invalid'),
      );
      await v.session.start().catchError((Object e) => seen.writeln(e));
      see(v);
    }
    expect('$seen', contains('[credential]'), reason: 'the words around it are kept');
    expect('$seen', isNot(matches(RegExp('AIza|secret|auth_tokens'))));
  });

  test('the words of both are shown as they come', () async {
    final t = Harness();
    await t.start();
    t.socket.start(t.socket.audioMs);
    await t.live.hear(400);
    t.socket
      ..words('Почему небо ')
      ..words('голубое?')
      ..end('');
    await settled();
    t.socket
      ..speak('Из-за ', 200)
      ..speak('света.', 200)
      ..done();
    await t.clock.advance(1000);
    expect(t.partials, [
      'user: Почему небо',
      'user: Почему небо голубое?',
      'agent: Из-за ',
      'agent: Из-за света.',
    ]);
    t.session.stop();
  });

  test('words that came before the turn was the session\'s are shown with it', () async {
    final t = Harness();
    await t.start();
    t.socket.start(t.socket.audioMs);
    await t.live.hear(400);
    // The answer begins before the last words of the question are here.
    t.socket
      ..words('Привет')
      ..speak('Здравствуйте.', 200);
    await settled();
    expect(t.partials, ['user: Привет']);
    t.socket.end('');
    await t.clock.advance(1000);
    expect(t.partials, ['user: Привет', 'agent: Здравствуйте.']);
    t.session.stop();
  });

  group('spoken over', () {
    test('the sound dies away; interrupt and fadeOutMs 0 stop at once', () async {
      for (final (fadeOutMs, press, fades, silences) in [
        (voiceFadeOutMs, false, [150], 0),
        (300, false, [300], 0),
        (0, false, <num>[], 1),
        (voiceFadeOutMs, true, <num>[], 1),
      ]) {
        final t = Harness(fadeOutMs: fadeOutMs, openingGuardMs: 0);
        await t.start();
        await t.ask('?');
        t.socket.speak('Чай пьют утром. ', 1000);
        await t.live.hear(520);
        if (press) {
          t.session.interrupt();
        } else {
          t.socket.start(t.socket.audioMs);
        }
        await settled();
        expect([t.live.fades, t.live.silences], [fades, silences], reason: '$fadeOutMs $press');
        expect(t.of('agent').first['interrupted'], isTrue);
        t.stop();
      }
    });

    test('Google’s own word that it was interrupted lets the sound die away too', () async {
      final t = Harness(openingGuardMs: 0);
      await t.start();
      await t.ask('?');
      t.socket.speak('Чай пьют утром. ', 3000);
      await t.live.hear(520);
      t.socket.interrupted();
      await settled();
      expect(
        [t.live.fades, t.live.silences],
        [
          [150],
          0,
        ],
      );
      t.stop();
    });

    Iterable<String> toldUnheard(FakeSocket socket) => [
      for (final m in socket.messages)
        if (m['clientContent'] case final Map<Object?, Object?> content) jsonEncode(content),
    ].where((text) => text.contains('stopped before it was all said'));

    test('the model is told what was not heard, without being asked to answer', () async {
      for (final by in ['words', 'Google', 'interrupt']) {
        final t = Harness(openingGuardMs: 0);
        await t.start();
        await t.ask('Расскажи про чай');
        t.socket
          ..speak('Чай пьют утром. ', 1000)
          ..speak('Его заваривают кипятком.', 1000);
        await t.live.hear(1200);
        if (by == 'words') t.socket.start(t.socket.audioMs);
        if (by == 'interrupt') t.session.interrupt();
        t.socket.interrupted();
        await t.clock.advance(100);
        final notes = toldUnheard(t.socket).toList();
        expect(notes, hasLength(1), reason: by);
        expect(notes.single, contains('Чай пьют утром.'), reason: by);
        expect(notes.single, contains('did not hear the rest'), reason: by);
        expect(notes.single, contains('кипятком.'), reason: by);
        expect(notes.single, contains('"turnComplete":false'), reason: by);
        t.stop();
      }
    });

    test('an answer heard to its end is told nothing of', () async {
      final t = Harness(openingGuardMs: 0);
      await t.start();
      await t.ask('?');
      t.socket
        ..speak('Готово.', 500)
        ..done();
      await t.live.hear(900);
      t.socket.start(t.socket.audioMs);
      await t.live.hear(400);
      expect(toldUnheard(t.socket), isEmpty);
      t.stop();
    });
  });
}
