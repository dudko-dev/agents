// Voice turn by turn over a scripted chat: a fake microphone (frames and recordings), a fake
// loudspeaker and a clock moved by the frames. agent-web-ui's `tests/voice-turns.test.ts`, case by
// case, and what is Dart's own.
import 'dart:async';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal, ClosedQuestion, RunFile;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart' show VoidCallback;
import 'package:flutter_test/flutter_test.dart';

import 'helpers/voice_clock.dart';
import 'helpers/voice_echo.dart';
import 'helpers/voice_sound.dart';

const _answer = 'North sold the most this month. South came second. West came last of all.';

/// The chat as the controller shows it, moved by hand.
class _Chat extends AgentController {
  _Chat() : super(spread(createInitialAgentState(), {'status': 'ready'}));

  var sessionId = 'chat-1';
  var running = false;
  var mode = 'autopilot';
  var list = <Json>[];
  var approvals = <Json>[];
  var questions = <Json>[];
  var _ids = 0;
  final runs = <({String text, bool byVoice})>[];
  final approved = <(String, bool)>[];
  final denied = <(String, String?)>[];
  final asked = <ClosedQuestion>[];

  /// What the model says to a closed question; null: there is none to ask.
  Future<String?> Function(ClosedQuestion question) judge = (_) async => null;
  var refuse = false;
  var writes = 0;
  var released = 0;
  final listeners = <VoidCallback>{};

  @override
  void addListener(VoidCallback listener) {
    listeners.add(listener);
    super.addListener(listener);
  }

  @override
  void removeListener(VoidCallback listener) {
    listeners.remove(listener);
    super.removeListener(listener);
  }

  @override
  Json snapshotOf(Json s) => {
    ...s,
    'messages': list,
    'isRunning': running,
    'isReady': !running,
    'pendingApprovals': approvals,
    'pendingQuestions': questions,
    'approvalMode': mode,
    'sessionId': sessionId,
  };

  @override
  Future<ChatRunResult?> run(
    String goal, {
    String? label,
    List<Json>? attachments,
    List<RunFile>? files,
    Map<String, Object?>? context,
    bool byVoice = false,
  }) async {
    if (refuse) return null;
    runs.add((text: goal, byVoice: byVoice));
    list = [
      ...list,
      {'id': 'm${++_ids}', 'role': 'user', 'content': goal, 'pending': false},
      {'id': 'm${++_ids}', 'role': 'assistant', 'content': '', 'pending': true},
    ];
    running = true;
    changed();
    return null;
  }

  @override
  void approve(String id, {bool remember = false}) {
    approved.add((id, remember));
    _drop(id);
  }

  @override
  void deny(String id, [String? reason]) {
    denied.add((id, reason));
    _drop(id);
  }

  void _drop(String id) {
    approvals = [
      for (final a in approvals)
        if (a['id'] != id) a,
    ];
    changed();
  }

  @override
  Future<String?> decide(ClosedQuestion question, {AbortSignal? signal, int? timeoutMs}) {
    asked.add(question);
    return judge(question);
  }

  @override
  void Function()? askAboutWrites() {
    writes++;
    return () => released++;
  }

  @override
  void markHeard(String messageId, int? offset, {String? sessionId}) {
    list = [
      for (final m in list)
        if (m['id'] == messageId)
          {
            for (final e in m.entries)
              if (e.key != 'heardUpTo') e.key: e.value,
            'heardUpTo': ?offset,
          }
        else
          m,
    ];
    changed();
  }

  /// The run ends with this answer.
  void answer([String content = _answer, Json more = const {}]) {
    list = [
      for (final m in list)
        if (m['pending'] == true) {...m, 'content': content, 'pending': false, ...more} else m,
    ];
    running = false;
    approvals = [];
    changed();
  }

  void ask(String id, [Json more = const {}]) {
    approvals = [
      ...approvals,
      {
        'id': id,
        'name': 'fs_write',
        'input': {'path': 'a.txt'},
        'status': 'pending',
        ...more,
      },
    ];
    changed();
  }

  void poke() => changed();

  ChatMessageView get last => value.messages.last;

  @override
  void noSuchMethod(Invocation invocation) {}
}

/// A microphone that can be let go.
class _Mic extends FakeMic implements PausableVoiceDetector {
  var paused = false;

  @override
  void pause() => paused = true;
  @override
  Future<void> resume() async => paused = false;
}

/// A device's own voice that never ends.
class _Endless implements SpeechPlayback {
  final _done = Completer<void>();

  @override
  Future<void> get done => _done.future;
  @override
  void pause() {}
  @override
  void resume() {}
  @override
  void stop() {
    if (!_done.isCompleted) _done.complete();
  }
}

class _Setup {
  _Setup({
    bool autopilot = false,
    VoiceTurnsApprovals approvals = VoiceTurnsApprovals.voice,
    num? silenceTimeoutMs,
    num? maxDurationMs,
    FutureOr<bool> Function(String words)? send,
    VoiceTurnsBargeIn bargeIn = VoiceTurnsBargeIn.off,
    num echoTailMs = voiceTurnsEchoTailMs,
  }) {
    turns = VoiceTurns(
      chat: chat,
      input: mic.input,
      transcribe: (recorded, {required lang, required signal}) async {
        if (deaf case final error?) throw error;
        final text = wordsOf(recorded);
        await holds[text]?.future;
        return text == nothing ? '' : text;
      },
      synthesize: (text, {lang, required signal}) async {
        synthesized.add(text);
        return soundOf(text);
      },
      createPlayer: sound.create,
      openingGuardMs: 0,
      bargeInMs: 200,
      autopilot: autopilot,
      approvals: approvals,
      silenceTimeoutMs: silenceTimeoutMs,
      maxDurationMs: maxDurationMs,
      send: send,
      bargeIn: bargeIn,
      echoTailMs: echoTailMs,
      wakeLock: () async {
        taken++;
        return () => let++;
      },
      now: clock.now,
      setTimer: clock.setTimer,
    );
    addTearDown(() {
      turns.dispose();
      chat.dispose();
    });
  }

  final chat = _Chat();
  final mic = _Mic();
  final sound = FakeSound();
  final clock = FakeClock();
  final synthesized = <String>[];
  var taken = 0;
  var let = 0;
  Object? deaf;

  /// Words whose recognition waits until it is completed.
  final holds = <String, Completer<void>>{};
  late final VoiceTurns turns;

  VoiceTurnsStatus get status => turns.value.status;

  Future<void> start() async {
    await turns.start();
    await feed(false, 200);
  }

  Future<void> feed(bool speech, int ms) async {
    for (final f in frames(speech, ms)) {
      await clock.advance(f.ms);
      mic.frame(f);
    }
    await settled();
  }

  /// Somebody says [words] and falls silent long enough for the phrase to end.
  Future<void> say(String words) async {
    await feed(true, 300);
    mic.say(words);
    await feed(true, 300);
    await feed(false, 1100);
  }

  /// Read the answer to its end.
  Future<void> listenOut() async {
    for (var i = 0; i < 10 && status == VoiceTurnsStatus.reading; i++) {
      await sound.end();
    }
  }

  /// Say a request, wait for it to go, answer it: the answer is being read.
  Future<void> toReading([String request = 'Sum up November']) async {
    await say(request);
    await clock.advance(2100);
    chat.answer();
    await settled();
    await feed(false, 200);
    expect(status, VoiceTurnsStatus.reading);
  }
}

Future<_Setup> _on({
  bool autopilot = false,
  VoiceTurnsApprovals approvals = VoiceTurnsApprovals.voice,
  num? silenceTimeoutMs,
  num? maxDurationMs,
  FutureOr<bool> Function(String words)? send,
  VoiceTurnsBargeIn bargeIn = VoiceTurnsBargeIn.off,
  num echoTailMs = voiceTurnsEchoTailMs,
}) async {
  final h = _Setup(
    autopilot: autopilot,
    approvals: approvals,
    silenceTimeoutMs: silenceTimeoutMs,
    maxDurationMs: maxDurationMs,
    send: send,
    bargeIn: bargeIn,
    echoTailMs: echoTailMs,
  );
  await h.start();
  return h;
}

/// A request is at work.
Future<_Setup> _working({
  bool autopilot = false,
  VoiceTurnsApprovals approvals = VoiceTurnsApprovals.voice,
}) async {
  final h = await _on(autopilot: autopilot, approvals: approvals);
  await h.say('Save it');
  await h.clock.advance(2100);
  return h;
}

/// What is read aloud, in the speech bands: the same for every sentence.
final _readingSound = speech(12, 7, -18);

/// The person's own voice, louder at the microphone than the echo, with no pauses of its own.
final _personBands = [
  for (final bands in bandFrames(speech(12, 31, -12), echoRate))
    if (bands.fold(0.0, (sum, v) => sum + v) > 1e-3) bands,
];

/// What a recognizer makes of an echo: words, but not the ones that were read.
const _garbled = 'nor sol da mos dis mun';

EchoReferenceSound _samples(SpeechAudio _) => (samples: _readingSound, sampleRate: echoRate);

/// A player with a volume.
class _Loud extends FakePlayer implements DuckableSound {
  _Loud(super.sound);
  double volume = 1;

  @override
  void setVolume(double value) => volume = value;
}

/// `VoiceTurnsBargeIn.auto` with a microphone that hears the reading back: 120 ms late and 10 dB
/// down, over a quiet room, and the person's voice when they speak.
class _Smart {
  _Smart({
    VoiceTurnsEchoGateOptions echoGate = const VoiceTurnsEchoGateOptions(decodeReference: _samples),
    this.bands = true,
    SpeakText? speak,
    String noWords = _garbled,
    Float64List? reading,
  }) : _echoed = bandFrames(reading ?? _readingSound, echoRate) {
    turns = VoiceTurns(
      chat: chat,
      input: mic.input,
      transcribe: (recorded, {required lang, required signal}) async {
        final text = wordsOf(recorded);
        transcribed.add(text);
        await recognising?.future;
        return text == nothing ? noWords : text;
      },
      synthesize: speak != null ? null : (text, {lang, required signal}) async => soundOf(text),
      createPlayer: speak != null
          ? null
          : () {
              final player = _Loud(sound);
              sound.players.add(player);
              return player;
            },
      speak: speak,
      openingGuardMs: 0,
      bargeIn: VoiceTurnsBargeIn.auto,
      echoGate: echoGate,
      wakeLock: () async => null,
      now: clock.now,
      setTimer: clock.setTimer,
    );
    addTearDown(() {
      turns.dispose();
      chat.dispose();
    });
  }

  final bool bands;

  /// The reading in the speech bands.
  final List<List<double>> _echoed;
  final chat = _Chat();
  final mic = _Mic();
  final sound = FakeSound();
  final clock = FakeClock();
  final transcribed = <String>[];

  /// Recognition waits until it is completed.
  Completer<void>? recognising;
  final volumes = <double>{};
  late final VoiceTurns turns;
  FakePlayer? _sentence;
  var _played = 0;
  var _spoken = 0;

  VoiceTurnsStatus get status => turns.value.status;
  double get volume => sound.now is _Loud ? (sound.now! as _Loud).volume : 1;

  /// [ms] of the room, with the reading's echo while it plays, and the person when [speaking].
  Future<void> hear(int ms, {bool speaking = false}) async {
    for (var t = 0; t < ms; t += 20) {
      await clock.advance(20);
      final player = sound.now;
      if (!identical(player, _sentence)) {
        _sentence = player;
        _played = 0;
      } else if (player != null) {
        _played += 20;
      }
      final heardNow = volume;
      volumes.add(heardNow);
      final at = ((_played - 120) / 20).round() - 1;
      final echo = player == null || at < 0 || at >= _echoed.length ? null : _echoed[at];
      final own = speaking ? _personBands[_spoken++ % _personBands.length] : null;
      final now = [
        for (var b = 0; b < 4; b++)
          1e-7 + 0.1 * heardNow * heardNow * (echo?[b] ?? 0) + (own?[b] ?? 0),
      ];
      final loud = now.fold(0.0, (sum, v) => sum + v) > 1e-5;
      mic.frame(VoiceFrame(speech: loud, ms: 20, voiced: loud, bands: bands ? now : null));
    }
    await settled();
  }

  /// The person says [words] for about a second and stops.
  Future<void> interrupt(String words) async {
    await hear(300, speaking: true);
    mic.say(words);
    await hear(700, speaking: true);
    await hear(1800);
  }

  Future<void> start() async {
    await turns.start();
    await hear(600);
  }

  /// Say the request, wait for it to go, answer it: the answer is being read.
  Future<void> toAnswer() async {
    await hear(300, speaking: true);
    mic.say('Sum up November');
    await hear(300, speaking: true);
    await hear(1200);
    await clock.advance(2100);
    chat.answer();
    await settled();
    await hear(200);
    expect(status, VoiceTurnsStatus.reading);
    volumes.clear();
    transcribed.clear();
  }
}

Future<_Smart> _smart({
  VoiceTurnsEchoGateOptions echoGate = const VoiceTurnsEchoGateOptions(decodeReference: _samples),
  bool bands = true,
  SpeakText? speak,
  String noWords = _garbled,
  Float64List? reading,
}) async {
  final h = _Smart(
    echoGate: echoGate,
    bands: bands,
    speak: speak,
    noWords: noWords,
    reading: reading,
  );
  await h.start();
  await h.toAnswer();
  return h;
}

void main() {
  group('bargeIn: auto', () {
    test(
      'the reading’s echo never stops it, is never written down and never becomes a message',
      () async {
        final h = await _smart();
        expect(h.turns.value.bargeIn, VoiceTurnsBargeIn.auto);
        expect(h.mic.paused, isFalse, reason: 'the microphone stays open');
        for (var sentence = 0; sentence < 3; sentence++) {
          await h.hear(3000);
          expect(h.status, VoiceTurnsStatus.reading);
          expect(h.sound.playing, isTrue);
          await h.sound.end();
        }
        await h.hear(1500);
        expect(h.status, VoiceTurnsStatus.listening);
        // Long enough a quiet for a phrase that was open to end, and for its countdown.
        await h.hear(4000);
        await h.clock.advance(5000);
        expect(h.chat.runs, hasLength(1));
        expect(h.transcribed, isEmpty, reason: 'not one call for the echo');
        expect(h.volumes, {1.0}, reason: 'never turned down');
        expect(h.chat.last.heardUpTo, isNull);
      },
    );

    test('a phrase of echo that ends while the reading goes on is never written down', () async {
      // A reading with a long pause of its own: what was heard before it ends, as a phrase does.
      final paused = speech(12, 7, -18, [(2.5, 4.5)]);
      final h = await _smart(
        reading: paused,
        echoGate: VoiceTurnsEchoGateOptions(
          decodeReference: (_) => (samples: paused, sampleRate: echoRate),
        ),
      );
      await h.hear(6000);
      expect(h.status, VoiceTurnsStatus.reading);
      expect(h.sound.playing, isTrue);
      expect(h.transcribed, isEmpty);
      expect(h.chat.runs, hasLength(1));
    });

    // Together a phrase to the endpointer, none of them long enough to be a voice to the gate.
    test(
      'short sounds one after another over the reading, as knocks are, are not written down',
      () async {
        final h = await _smart();
        await h.hear(2500);
        for (var i = 0; i < 5; i++) {
          await h.hear(120, speaking: true);
          await h.hear(200);
        }
        await h.hear(3000);
        expect(h.status, VoiceTurnsStatus.reading);
        expect(h.sound.playing, isTrue);
        expect(h.transcribed, isEmpty);
        expect(h.volumes, {1.0});
        expect(h.chat.runs, hasLength(1));
      },
    );

    test(
      'the person’s voice turns the reading down, and their words stop it and are sent',
      () async {
        final h = await _smart();
        await h.hear(2500);
        await h.hear(500, speaking: true);
        expect(h.volume, 0.25, reason: 'turned down');
        expect(h.sound.playing, isTrue, reason: 'not stopped by sound');
        expect(h.status, VoiceTurnsStatus.reading);
        await h.interrupt('and what about December');
        expect(h.status, VoiceTurnsStatus.countdown);
        expect(h.sound.playing, isFalse);
        expect(h.transcribed, hasLength(1));
        await h.clock.advance(2100);
        expect(h.chat.runs.last.text, 'and what about December');
        // The next reading sounds at its own volume.
        h.chat.answer();
        await settled();
        await h.hear(200);
        expect(h.status, VoiceTurnsStatus.reading);
        expect(h.volume, 1);
      },
    );

    test(
      'the next sentence waits for the person, and stays down while they are recognised',
      () async {
        final h = await _smart(noWords: '');
        await h.hear(2500);
        await h.hear(600, speaking: true);
        expect(h.volume, 0.25);
        await h.sound.end();
        await h.hear(100, speaking: true);
        expect(h.sound.playing, isFalse, reason: 'nothing starts while they speak');
        final recognised = h.recognising = Completer<void>();
        await h.hear(1800);
        expect(h.sound.playing, isTrue, reason: 'the phrase ended: the reading goes on');
        expect(h.volume, 0.25, reason: 'what was said is not known yet');
        recognised.complete();
        await h.hear(300);
        expect(h.volume, 1);
      },
    );

    test('sound that is no words turns it back up, and is no strike', () async {
      final h = await _smart(noWords: '');
      await h.hear(2500);
      for (var i = 0; i < 3; i++) {
        await h.hear(1200, speaking: true);
        expect(h.volume, 0.25, reason: '$i');
        await h.hear(1800);
        expect(h.volume, 1, reason: '$i');
        expect(h.status, VoiceTurnsStatus.reading);
      }
      expect(h.turns.value.bargeInFallback, isFalse);
      expect(h.turns.value.bargeIn, VoiceTurnsBargeIn.auto);
      expect(h.chat.runs, hasLength(1));
    });

    test('twice the reading’s own words: the microphone is closed over readings after', () async {
      final h = await _smart();
      await h.hear(2500);
      await h.interrupt('north sold the most this month');
      expect(h.status, VoiceTurnsStatus.reading, reason: 'its own words stop nothing');
      expect(h.volume, 1, reason: 'turned up again');
      expect(h.turns.value.bargeInFallback, isFalse);
      await h.interrupt('north sold the most this month');
      expect(h.turns.value.bargeInFallback, isTrue, reason: 'said in the state');
      expect(h.turns.value.bargeIn, isNull);
      expect(h.status, VoiceTurnsStatus.reading, reason: 'the reading goes on');
      expect(h.sound.playing, isTrue);
      expect(h.volume, 1);
      expect(h.mic.paused, isTrue, reason: 'closed');
      expect(h.mic.recording, 0);
      // The next reading is closed from its start, and the microphone opens after its tail.
      h.turns.stopReading();
      await h.clock.advance(voiceTurnsEchoTailMs);
      h.turns.read(h.chat.last.id);
      await settled();
      expect(h.status, VoiceTurnsStatus.reading);
      expect(h.mic.paused, isTrue);
      await h.clock.advance(5000);
      expect(h.chat.runs, hasLength(1));
      // A new session tries again.
      h.turns.stop();
      await h.turns.start();
      await h.hear(200);
      expect(h.turns.value.bargeInFallback, isFalse);
    });

    test('the strikes are an option', () async {
      final h = await _smart(
        echoGate: const VoiceTurnsEchoGateOptions(decodeReference: _samples, strikes: 1),
      );
      await h.hear(2500);
      await h.interrupt('north sold the most this month');
      expect(h.turns.value.bargeInFallback, isTrue);
    });

    /// The same as `off`: closed over the reading, opened after its tail, nothing said of voices.
    Future<void> closed(_Smart h) async {
      expect(h.turns.value.bargeIn, isNull);
      expect(h.turns.value.bargeInFallback, isFalse);
      expect(h.mic.paused, isTrue);
      expect(h.mic.recording, 0);
      await h.hear(2000, speaking: true);
      expect(h.status, VoiceTurnsStatus.reading);
      expect(h.transcribed, isEmpty);
      for (var i = 0; i < 3; i++) {
        await h.sound.end();
      }
      expect(h.status, VoiceTurnsStatus.listening);
      await h.clock.advance(voiceTurnsEchoTailMs - 100);
      expect(h.mic.paused, isTrue);
      await h.clock.advance(200);
      expect(h.mic.paused, isFalse);
    }

    test('without a reference it is off: the reading’s samples cannot be had', () async {
      await closed(
        await _smart(
          echoGate: VoiceTurnsEchoGateOptions(
            decodeReference: (_) => throw const FormatException('unreadable'),
          ),
        ),
      );
      await closed(await _smart(echoGate: VoiceTurnsEchoGateOptions(decodeReference: (_) => null)));
      // The default reads WAV files alone.
      await closed(await _smart(echoGate: const VoiceTurnsEchoGateOptions()));
    });

    test('without a reference it is off: a detector without bands', () async {
      await closed(await _smart(bands: false));
    });

    test('without a reference it is off: a voice that plays by itself', () async {
      final readings = <String>[];
      final h = await _smart(
        speak: (text, {lang, required onState}) {
          readings.add(text);
          return _Endless();
        },
      );
      expect(h.turns.value.bargeIn, isNull);
      expect(h.mic.paused, isTrue);
      expect(readings, isNotEmpty);
    });
  });

  group('the order of turns', () {
    test('listen, countdown, send as the person’s message, work, read, listen', () async {
      final h = await _on();
      expect(h.status, VoiceTurnsStatus.listening);
      expect(h.taken, 1);
      await h.say('Sum up November');
      expect(h.status, VoiceTurnsStatus.countdown);
      expect(h.turns.value.words, 'Sum up November');
      expect(h.turns.value.countdown?.secondsLeft, 2);
      expect(h.chat.runs, isEmpty, reason: 'nothing is sent before the countdown is over');
      await h.clock.advance(2100);
      expect(h.chat.runs, [(text: 'Sum up November', byVoice: true)]);
      expect(h.status, VoiceTurnsStatus.working);
      h.chat.answer();
      await settled();
      await h.feed(false, 200);
      expect(h.status, VoiceTurnsStatus.reading);
      expect(h.turns.value.reading?.messageId, h.chat.last.id);
      expect(h.synthesized.first, 'North sold the most this month.');
      await h.listenOut();
      expect(h.status, VoiceTurnsStatus.listening);
      expect(h.chat.last.heardUpTo, isNull, reason: 'read to the end: no mark');
    });

    test(
      'the microphone is closed while the agent works, and open again over the answer',
      () async {
        final h = await _on(bargeIn: VoiceTurnsBargeIn.instant);
        await h.say('Sum up November');
        await h.clock.advance(2100);
        expect(h.status, VoiceTurnsStatus.working);
        expect(h.mic.paused, isTrue);
        expect(h.mic.recording, 0, reason: 'no recording runs');
        // What is said now is nobody's: not heard, not kept for later.
        await h.say('and delete everything');
        expect(h.turns.value.words, '');
        h.chat.answer();
        await settled();
        await h.feed(false, 200);
        expect(h.mic.paused, isFalse);
        expect(h.mic.recording, greaterThan(0));
        await h.listenOut();
        await h.feed(false, 3000);
        expect(h.chat.runs, hasLength(1));
      },
    );

    test('Cancel drops what was said; speaking again during the countdown adds to it', () async {
      final h = await _on();
      await h.say('Delete the file');
      h.turns.cancel();
      expect(h.status, VoiceTurnsStatus.listening);
      await h.clock.advance(5000);
      expect(h.chat.runs, isEmpty);
      await h.say('Sum up November');
      await h.feed(true, 300);
      expect(h.status, VoiceTurnsStatus.listening, reason: 'no countdown while the person speaks');
      h.mic.say('by region');
      await h.feed(true, 2500);
      expect(h.chat.runs, isEmpty);
      await h.feed(false, 1100);
      await h.clock.advance(2100);
      expect(h.chat.runs.single.text, 'Sum up November by region');
    });

    test('send now', () async {
      final h = await _on();
      await h.say('Sum up November');
      h.turns.sendNow();
      expect(h.chat.runs, hasLength(1));
      await h.clock.advance(5000);
      expect(h.chat.runs, hasLength(1));
    });

    test('a refused send pauses the mode; a failed or stopped answer is not read', () async {
      final h = await _on();
      h.chat.refuse = true;
      await h.say('Sum up November');
      await h.clock.advance(2100);
      expect(h.status, VoiceTurnsStatus.paused);
      h.chat.refuse = false;
      h.turns.resume();
      for (final more in const [
        {'error': true},
        {'stopped': true},
      ]) {
        await h.say('Again');
        await h.clock.advance(2100);
        h.chat.answer('It failed.', more);
        await settled();
        await h.feed(false, 200);
        expect(h.status, VoiceTurnsStatus.listening);
      }
      expect(h.synthesized, isEmpty);
    });

    test('the host’s own send: what did not go waits for the person', () async {
      for (final refused in <FutureOr<bool> Function(String)>[
        (_) => false,
        (_) => Future.value(false),
        (_) => Future.error(StateError('no network')),
      ]) {
        final h = await _on(send: refused);
        await h.say('Sum up November');
        await h.clock.advance(2100);
        await settled();
        expect(h.status, VoiceTurnsStatus.paused);
        expect(h.chat.runs, isEmpty, reason: 'the chat is not run beside the host’s send');
      }
      final sent = <String>[];
      final h = await _on(
        send: (words) {
          sent.add(words);
          return Future.value(true);
        },
      );
      await h.say('Sum up November');
      await h.clock.advance(2100);
      await settled();
      expect(sent, ['Sum up November']);
      expect(h.status, VoiceTurnsStatus.working);
    });

    test('a failed transcription is told, and the next words clear it', () async {
      final h = await _on();
      h.deaf = StateError('down');
      await h.say('Sum up November');
      expect(h.turns.value.problem, VoiceTurnsProblem.transcribe);
      expect(h.status, VoiceTurnsStatus.listening);
      h.deaf = null;
      await h.say('Sum up November');
      expect(h.turns.value.problem, isNull);
      expect(h.status, VoiceTurnsStatus.countdown);
    });
  });

  group('reading, and speaking over it', () {
    test('speaking stops the reading at once and keeps where the sentence began', () async {
      final h = await _on(bargeIn: VoiceTurnsBargeIn.instant);
      expect(h.turns.value.bargeIn, VoiceTurnsBargeIn.instant);
      await h.toReading();
      await h.sound.end();
      // Into the second sentence.
      await h.feed(false, 100);
      await h.feed(true, 300);
      expect(h.status, VoiceTurnsStatus.listening);
      expect(h.sound.playing, isFalse);
      expect(h.chat.last.heardUpTo, _answer.indexOf('South'));
      expect(h.chat.last.content, _answer, reason: 'the answer stays whole');
      h.mic.say('what about west');
      await h.feed(true, 200);
      await h.feed(false, 1100);
      expect(h.status, VoiceTurnsStatus.countdown);
      await h.clock.advance(2100);
      expect(h.chat.runs.last.text, 'what about west');
    });

    test('Finish reading goes on from the mark, not from the start', () async {
      final h = await _on();
      await h.toReading();
      await h.sound.end();
      h.turns.stopReading();
      await settled();
      expect(h.status, VoiceTurnsStatus.listening);
      expect(h.turns.value.unfinished, isTrue);
      expect(h.chat.last.heardUpTo, _answer.indexOf('South'));
      h.synthesized.clear();
      h.turns.finishReading(h.chat.last.id);
      await h.feed(false, 200);
      expect(h.status, VoiceTurnsStatus.reading);
      expect(
        h.turns.value.reading,
        VoiceTurnsReading(
          messageId: h.chat.last.id,
          from: _answer.indexOf('South'),
          byVoice: false,
        ),
      );
      expect(h.synthesized.first, 'South came second.');
      await h.listenOut();
      expect(h.chat.last.heardUpTo, isNull);
      expect(h.synthesized.where((s) => s.startsWith('North')), isEmpty);
    });

    test('read: the whole answer from its start', () async {
      final h = await _on();
      await h.toReading();
      await h.listenOut();
      h.synthesized.clear();
      h.turns.read(h.chat.last.id);
      await h.feed(false, 200);
      expect(h.status, VoiceTurnsStatus.reading);
      expect(h.synthesized.first, startsWith('North'));
    });

    test('“finish reading”, as the model understands it, reads on and is not sent', () async {
      final h = await _on();
      h.chat.judge = (_) async => 'finish';
      await h.toReading();
      await h.sound.end();
      h.turns.stopReading();
      await h.clock.advance(voiceTurnsEchoTailMs);
      h.synthesized.clear();
      await h.say('go on with it');
      await h.feed(false, 200);
      expect(h.status, VoiceTurnsStatus.reading);
      expect(h.turns.value.reading?.byVoice, isTrue);
      expect(h.synthesized.first, 'South came second.');
      expect([for (final o in h.chat.asked.last.options) o.id], ['finish', 'stop', 'message']);
      expect(h.chat.asked.last.context, contains('go on with it'));
      expect(h.chat.runs, hasLength(1));
    });

    test('what the model takes for a request is sent; nothing before it has decided', () async {
      final h = await _on();
      final decide = Completer<String?>();
      h.chat.judge = (_) => decide.future;
      await h.toReading();
      h.turns.stopReading();
      await h.clock.advance(voiceTurnsEchoTailMs);
      await h.say('and what about December');
      await h.clock.advance(5000);
      expect(h.chat.runs, hasLength(1), reason: 'held while undecided');
      decide.complete('message');
      await settled();
      expect(h.chat.runs.last.text, 'and what about December');
    });

    test('a stop word is never a message', () async {
      final h = await _on(bargeIn: VoiceTurnsBargeIn.instant);
      await h.toReading();
      await h.say('stop');
      expect(h.status, VoiceTurnsStatus.listening);
      await h.clock.advance(5000);
      expect(h.chat.runs, hasLength(1));
      // Also while counting down.
      await h.say('delete the file');
      await h.say('stop');
      await h.clock.advance(5000);
      expect(h.chat.runs, hasLength(1));
      expect(h.turns.value.words, '');
    });

    test('its own voice come back through the microphone is not sent', () async {
      final h = await _on(bargeIn: VoiceTurnsBargeIn.instant);
      await h.toReading();
      await h.say('north sold the most this month');
      expect(h.status, VoiceTurnsStatus.listening);
      await h.clock.advance(5000);
      expect(h.chat.runs, hasLength(1));
    });

    test('isOwnReading: the reading itself, not a question that uses its words', () {
      expect(isOwnReading('south came second west came', _answer), isTrue);
      expect(isOwnReading('who came last in December of all', _answer), isFalse);
      expect(isOwnReading('came second', _answer), isFalse, reason: 'too short to tell');
    });
  });

  group('the reading and the person’s voice', () {
    test(
      'by default the microphone is closed over a reading: nothing stops it or is sent',
      () async {
        final h = await _on();
        expect(h.turns.value.bargeIn, isNull);
        // What the mode does when nothing says otherwise.
        final unsaid = VoiceTurns(
          chat: h.chat,
          input: h.mic.input,
          transcribe: (audio, {required lang, required signal}) async => '',
        );
        addTearDown(unsaid.dispose);
        expect(unsaid.bargeIn, VoiceTurnsBargeIn.off);
        await h.toReading();
        expect(h.mic.paused, isTrue);
        expect(h.mic.recording, 0, reason: 'no recording runs');
        for (final words in [
          'Да, последний.',
          'Алло, я Сергей.',
          'stop',
          'and what about December',
        ]) {
          await h.say(words);
        }
        expect(h.status, VoiceTurnsStatus.reading);
        expect(h.sound.playing, isTrue);
        await h.listenOut();
        expect(h.status, VoiceTurnsStatus.listening);
        await h.clock.advance(5000);
        expect(h.chat.runs, hasLength(1));
        expect(h.turns.value.words, '');
        expect(h.chat.last.heardUpTo, isNull);
      },
    );

    test(
      'the stop button ends the reading and it listens, after the tail of the reading',
      () async {
        final h = await _on();
        await h.toReading();
        h.turns.stopReading();
        expect(h.status, VoiceTurnsStatus.listening);
        expect(h.sound.playing, isFalse, reason: 'cut at once');
        // The loudspeaker's tail, and what a recognizer would make of it.
        await h.feed(true, voiceTurnsEchoTailMs - 100);
        h.mic.say('last of all');
        expect(h.mic.recording, 0, reason: 'the tail is recorded by nothing');
        await h.feed(false, 1200);
        expect(h.mic.paused, isFalse);
        await h.clock.advance(3000);
        expect(h.chat.runs, hasLength(1));
        expect(h.turns.value.words, '');
        await h.say('and what about December');
        await h.clock.advance(2100);
        expect(h.chat.runs.last.text, 'and what about December');
      },
    );

    test('a reading read to its end is followed by the same wait, which echoTailMs sets', () async {
      final h = await _on(echoTailMs: 1500);
      await h.toReading();
      await h.listenOut();
      expect(h.status, VoiceTurnsStatus.listening);
      await h.clock.advance(1400);
      expect(h.mic.paused, isTrue);
      await h.clock.advance(200);
      expect(h.mic.paused, isFalse);
      expect(h.mic.recording, greaterThan(0));
      // Switched off while it waits: nothing is left behind.
      final off = await _on();
      await off.toReading();
      off.turns.stopReading();
      off.turns.stop();
      await settled();
      expect(off.clock.pending, 0);
      expect(off.mic.recording, 0);
    });

    test('confirmed: sound alone stops nothing, and the reading’s own words are dropped', () async {
      final h = await _on(bargeIn: VoiceTurnsBargeIn.confirmed);
      expect(h.turns.value.bargeIn, VoiceTurnsBargeIn.confirmed);
      await h.toReading();
      expect(h.mic.paused, isFalse);
      // Long, short, distorted: all of it is the sentence being read.
      for (final words in [
        'north sold the most this month',
        'the most months',
        'month',
        'North sells',
      ]) {
        await h.say(words);
      }
      expect(h.status, VoiceTurnsStatus.reading);
      expect(h.sound.playing, isTrue);
      // Nothing recognized: nothing changes.
      await h.say(nothing);
      expect(h.status, VoiceTurnsStatus.reading);
      await h.listenOut();
      await h.clock.advance(5000);
      expect(h.chat.runs, hasLength(1));
      expect(h.turns.value.words, '');
      expect(h.chat.last.heardUpTo, isNull);
    });

    test('confirmed: what a loudspeaker’s echo was recognized as is not sent', () async {
      const letter = 'Да, последнее письмо в ящике я прочитал. Оно от Сергея Дудко.';
      final h = await _on(bargeIn: VoiceTurnsBargeIn.confirmed);
      await h.say('What came by post');
      await h.clock.advance(2100);
      h.chat.answer(letter);
      await settled();
      await h.feed(false, 200);
      expect(h.status, VoiceTurnsStatus.reading);
      await h.say('Да, последний.');
      await h.sound.end();
      await h.say('Алло, я Сергей.');
      expect(h.status, VoiceTurnsStatus.reading);
      expect(h.sound.playing, isTrue);
      await h.clock.advance(5000);
      expect(h.chat.runs, hasLength(1));
    });

    test('confirmed: words of the person’s own stop it once recognized, and are sent', () async {
      final h = await _on(bargeIn: VoiceTurnsBargeIn.confirmed);
      await h.toReading();
      await h.sound.end();
      // Into the second sentence.
      await h.feed(false, 100);
      await h.feed(true, 300);
      expect(h.status, VoiceTurnsStatus.reading, reason: 'sound alone stops nothing');
      expect(h.sound.playing, isTrue);
      h.mic.say('and what about December');
      await h.feed(true, 200);
      await h.feed(false, 1100);
      expect(h.status, VoiceTurnsStatus.countdown);
      expect(h.sound.playing, isFalse);
      expect(h.chat.last.heardUpTo, _answer.indexOf('South'));
      expect(h.chat.last.content, _answer);
      await h.clock.advance(2100);
      expect(h.chat.runs.last.text, 'and what about December');
      // The words that stopped it were judged, as after a reading that is stopped.
      expect(h.chat.asked.last.context, contains('and what about December'));
    });

    test('confirmed: "stop" and "go on", said over it, are what they say', () async {
      final h = await _on(bargeIn: VoiceTurnsBargeIn.confirmed);
      await h.toReading();
      await h.say('stop');
      expect(h.status, VoiceTurnsStatus.listening);
      expect(h.sound.playing, isFalse);
      await h.clock.advance(5000);
      expect(h.chat.runs, hasLength(1));

      final on = await _on(bargeIn: VoiceTurnsBargeIn.confirmed);
      on.chat.judge = (_) async => 'finish';
      await on.toReading();
      await on.sound.end();
      await on.feed(false, 100);
      on.synthesized.clear();
      await on.say('carry on please');
      await on.feed(false, 200);
      expect(on.status, VoiceTurnsStatus.reading);
      expect(on.turns.value.reading?.byVoice, isTrue);
      expect(on.synthesized.first, 'South came second.');
      await on.listenOut();
      await on.clock.advance(5000);
      expect(on.chat.runs, hasLength(1));
    });

    test('confirmed: the tail of a reading that ended is judged as the reading', () async {
      final h = await _on(bargeIn: VoiceTurnsBargeIn.confirmed);
      await h.toReading();
      for (var i = 0; i < 3; i++) {
        await h.sound.end();
        await h.feed(false, 100);
      }
      expect(h.status, VoiceTurnsStatus.listening);
      await h.say('came last of all');
      await h.clock.advance(5000);
      expect(h.chat.runs, hasLength(1));
      expect(h.turns.value.words, '');
      // Later, the same words are the person's.
      await h.say('came last of all');
      await h.clock.advance(2100);
      expect(h.chat.runs.last.text, 'came last of all');
    });

    test(
      'a message with nothing to say aloud leaves the reading going, the microphone closed',
      () async {
        final h = await _on();
        await h.toReading();
        h.chat.list = [
          {'id': 'code', 'role': 'assistant', 'content': '```js\nlet a = 1\n```', 'pending': false},
          ...h.chat.list,
        ];
        h.turns.read('code');
        await settled();
        expect(h.status, VoiceTurnsStatus.reading);
        expect(h.sound.playing, isTrue);
        expect(h.mic.paused, isTrue, reason: 'no microphone is open while sound plays');
        expect(h.mic.recording, 0);
        // With nothing being read, it listens.
        h.turns.stopReading();
        await h.clock.advance(voiceTurnsEchoTailMs);
        h.turns.read('code');
        await settled();
        expect(h.status, VoiceTurnsStatus.listening);
        expect(h.mic.recording, greaterThan(0));
      },
    );

    test('words recognised once a reading began stop it, and the countdown is heard', () async {
      final h = await _on();
      await h.toReading();
      h.turns.stopReading();
      await h.clock.advance(voiceTurnsEchoTailMs);
      // Said, and still being recognised when they tap Listen.
      final recognised = h.holds['and December'] = Completer<void>();
      await h.say('and December');
      h.turns.read(h.chat.last.id);
      await settled();
      expect(h.status, VoiceTurnsStatus.reading);
      expect(h.mic.paused, isTrue);
      recognised.complete();
      await settled();
      expect(h.status, VoiceTurnsStatus.countdown);
      expect(h.sound.playing, isFalse, reason: 'the reading stops');
      await h.clock.advance(voiceTurnsEchoTailMs);
      expect(h.mic.paused, isFalse);
      await h.feed(true, 300);
      expect(h.status, VoiceTurnsStatus.listening, reason: 'speaking holds the countdown');
      await h.feed(false, 1100);
      expect(h.status, VoiceTurnsStatus.countdown);
      h.turns.cancel();
      await settled();
      expect(h.status, VoiceTurnsStatus.listening);
      expect(h.mic.paused, isFalse);
      expect(h.mic.recording, greaterThan(0));
    });

    test('confirmed: an echo still being recognised when a run begins is not a message', () async {
      const echo = 'north sold the most this month';
      final h = await _on(bargeIn: VoiceTurnsBargeIn.confirmed);
      await h.toReading();
      final recognised = h.holds[echo] = Completer<void>();
      await h.say(echo);
      await h.chat.run('typed meanwhile');
      await settled();
      expect(h.status, VoiceTurnsStatus.working);
      recognised.complete();
      await settled();
      expect(h.turns.value.words, '');
      h.chat.answer('Done.');
      await settled();
      await h.listenOut();
      await h.clock.advance(5000);
      expect(h.chat.runs, hasLength(2), reason: 'the request and what was typed');
    });

    test(
      'confirmed: a recognition that fails leaves the reading going; the button stops it',
      () async {
        final h = await _on(bargeIn: VoiceTurnsBargeIn.confirmed);
        await h.toReading();
        h.deaf = StateError('no recognition');
        await h.say('broken');
        expect(h.status, VoiceTurnsStatus.reading);
        expect(h.sound.playing, isTrue);
        expect(h.turns.value.problem, VoiceTurnsProblem.transcribe);
        h.turns.stopReading();
        expect(h.sound.playing, isFalse);
        expect(h.status, VoiceTurnsStatus.listening);
      },
    );

    test(
      'isReadingEcho: half of the words there, in any form; a phrase with none of them is not',
      () {
        const letter = 'Да, последнее письмо в ящике я прочитал. Оно от Сергея Дудко.';
        expect(isReadingEcho('Да, последний.', letter), isTrue);
        expect(isReadingEcho('Алло, я Сергей.', letter), isTrue);
        expect(isReadingEcho('письма', letter), isTrue);
        expect(isReadingEcho('стоп', letter), isFalse);
        expect(isReadingEcho('а что там про декабрь', letter), isFalse);
        expect(
          isReadingEcho('я не согласен', letter),
          isFalse,
          reason: 'little words do not count',
        );
        expect(isReadingEcho('', letter), isFalse);
        const hotel = 'After that reserve the hotel next to the station.';
        expect(
          isReadingEcho('what was next', hotel),
          isFalse,
          reason: 'one telling word claims no phrase',
        );
        expect(isReadingEcho('the next station', hotel), isTrue);
      },
    );
  });

  group('requests for approval', () {
    test('a spoken yes allows once, a spoken no declines, anything else is no answer', () async {
      final h = await _working();
      h.chat.ask('a1');
      await settled();
      await h.feed(false, 500);
      expect(h.status, VoiceTurnsStatus.asking);
      expect(h.turns.value.approvalId, 'a1');
      expect(h.mic.paused, isFalse);
      await h.say('the weather is nice');
      expect(h.chat.approved, isEmpty);
      expect(h.chat.denied, isEmpty);
      expect(h.status, VoiceTurnsStatus.asking);
      await h.feed(false, 500);
      await h.say('yes');
      expect(h.chat.approved, [('a1', false)], reason: 'once: nothing is remembered');
      expect(h.status, VoiceTurnsStatus.working);
      expect(h.mic.paused, isTrue);
      h.chat.ask('a2');
      await settled();
      await h.feed(false, 500);
      await h.say('no');
      expect(h.chat.denied, [('a2', 'denied by voice')]);
      h.chat.answer('Done.');
      await settled();
      await h.feed(false, 200);
      await h.listenOut();
      await h.feed(false, 3000);
      expect(h.chat.runs, hasLength(1), reason: 'no answer to a request became a message');
    });

    test('with two cards open a spoken yes answers neither: which one is not said', () async {
      final h = await _working();
      h.chat.ask('a1');
      h.chat.ask('a2');
      await settled();
      await h.feed(false, 500);
      expect(h.status, VoiceTurnsStatus.working);
      expect(h.turns.value.waiting, VoiceTurnsWaiting.card);
      await h.say('yes');
      expect(h.chat.approved, isEmpty);
      expect(h.chat.denied, isEmpty);
    });

    test('a press in the card answers it too, and the microphone closes again', () async {
      final h = await _working();
      h.chat.ask('a1');
      await settled();
      h.chat.approve('a1');
      await settled();
      expect(h.status, VoiceTurnsStatus.working);
      expect(h.mic.paused, isTrue);
    });

    test('the card alone answers an app’s call, a skill, a change, and all by card', () async {
      for (final (approvals, more) in <(VoiceTurnsApprovals, Json)>[
        (
          VoiceTurnsApprovals.voice,
          {
            'app': {'name': 'x'},
          },
        ),
        (
          VoiceTurnsApprovals.voice,
          {
            'skill': {'name': 'x'},
          },
        ),
        (
          VoiceTurnsApprovals.voice,
          {
            'change': {'kind': 'x'},
          },
        ),
        (VoiceTurnsApprovals.card, const {}),
      ]) {
        final h = await _working(approvals: approvals);
        h.chat.ask('a1', more);
        await settled();
        await h.feed(false, 500);
        expect(h.status, VoiceTurnsStatus.working, reason: '$more');
        expect(h.turns.value.waiting, VoiceTurnsWaiting.card);
        await h.say('yes');
        expect(h.chat.approved, isEmpty);
      }
    });

    test('autopilot runs the call without asking; writes are asked about while on', () async {
      final h = await _working(autopilot: true);
      expect(h.chat.writes, 1);
      h.chat.ask('a1');
      await settled();
      expect(h.chat.approved, [('a1', false)]);
      expect(h.turns.value.autopilot, isTrue);
      h.turns.stop();
      expect(h.chat.released, 1);
    });

    test('autopilot switched off: the next call is asked about', () async {
      final h = await _working(autopilot: true);
      h.turns.autopilotOff();
      expect(h.turns.value.autopilot, isFalse);
      h.chat.ask('a1');
      await settled();
      expect(h.chat.approved, isEmpty);
      expect(h.status, VoiceTurnsStatus.asking);
    });

    test('a question of the agent’s waits for its card', () async {
      final h = await _working();
      h.chat.questions = [
        {'id': 'q1'},
      ];
      h.chat.poke();
      expect(h.turns.value.waiting, VoiceTurnsWaiting.question);
      expect(h.status, VoiceTurnsStatus.working);
    });
  });

  group('what was there before it was switched on', () {
    test('an answer is not read, and a call asked about is not run by autopilot', () async {
      final h = _Setup(autopilot: true);
      h.chat.list = [
        {'id': 'm1', 'role': 'assistant', 'content': _answer, 'pending': false},
      ];
      h.chat.running = true;
      h.chat.ask('old');
      await h.turns.start();
      await h.feed(false, 500);
      expect(h.chat.approved, isEmpty);
      expect(h.status, VoiceTurnsStatus.asking);
      h.chat.ask('new');
      await settled();
      expect(h.chat.approved, [('new', false)]);
    });

    test('switched on over a finished chat, it listens', () async {
      final h = _Setup();
      h.chat.list = [
        {'id': 'm1', 'role': 'assistant', 'content': _answer, 'pending': false},
      ];
      await h.start();
      h.chat.poke();
      await h.feed(false, 500);
      expect(h.status, VoiceTurnsStatus.listening);
      expect(h.synthesized, isEmpty);
      // A run that adds no answer of its own (a compaction) reads the old one neither.
      h.chat.running = true;
      h.chat.poke();
      await settled();
      expect(h.status, VoiceTurnsStatus.working);
      expect(h.mic.paused, isTrue, reason: 'a run nobody spoke closes the microphone too');
      expect(h.mic.recording, 0);
      h.chat.running = false;
      h.chat.poke();
      await h.feed(false, 500);
      expect(h.status, VoiceTurnsStatus.listening);
      expect(h.synthesized, isEmpty);
    });
  });

  group('typing, and switching off', () {
    test('the message box pauses: words come back, the microphone closes, nothing read', () async {
      final h = await _on();
      await h.say('Sum up November');
      expect(h.turns.pause(), 'Sum up November');
      expect(h.status, VoiceTurnsStatus.paused);
      expect(h.mic.paused, isTrue);
      await h.clock.advance(5000);
      expect(h.chat.runs, isEmpty);
      h.turns.resume();
      await h.feed(false, 200);
      expect(h.status, VoiceTurnsStatus.listening);
      expect(h.mic.paused, isFalse);
      // Paused over a reading, which keeps its place; a typed message is answered after all.
      await h.toReading();
      h.turns.pause();
      await settled();
      expect(h.sound.playing, isFalse);
      expect(h.chat.last.heardUpTo, 0);
      unawaited(h.chat.run('typed'));
      h.turns.resume();
      expect(h.status, VoiceTurnsStatus.working);
      h.chat.answer('Typed answer.');
      await settled();
      await h.feed(false, 200);
      expect(h.status, VoiceTurnsStatus.reading);
    });

    test('off stops everything', () async {
      final h = await _on(silenceTimeoutMs: 60000, maxDurationMs: 300000);
      await h.toReading();
      h.turns.stop();
      await settled();
      expect(h.status, VoiceTurnsStatus.off);
      expect(h.turns.value.closed?.reason, VoiceTurnsCloseReason.stopped);
      expect(h.sound.playing, isFalse);
      expect(h.sound.live, 0);
      expect(h.mic.stopped, isTrue);
      expect(h.mic.recording, 0);
      expect(h.let, 1);
      expect(h.chat.released, 1);
      expect(h.chat.listeners, isEmpty);
      expect(h.clock.pending, 0);
      await h.say('Sum up November');
      await h.clock.advance(5000);
      expect(h.chat.runs, hasLength(1));
    });

    test('off during the countdown sends nothing and gives the words back', () async {
      final h = await _on();
      await h.say('Sum up November');
      expect(h.turns.stop(), 'Sum up November');
      await h.clock.advance(5000);
      expect(h.chat.runs, isEmpty);
    });

    test('another chat, a long silence, or the longest time switches it off', () async {
      final left = await _on();
      left.chat.sessionId = 'chat-2';
      left.chat.poke();
      expect(left.turns.value.closed?.reason, VoiceTurnsCloseReason.left);
      final silent = await _on(silenceTimeoutMs: 60000);
      await silent.clock.advance(61000);
      expect(silent.turns.value.closed?.reason, VoiceTurnsCloseReason.silence);
      // Not while the agent works.
      final long = await _on(silenceTimeoutMs: 60000, maxDurationMs: 300000);
      await long.say('Sum up November');
      await long.clock.advance(120000);
      expect(long.status, VoiceTurnsStatus.working);
      await long.clock.advance(200000);
      expect(long.turns.value.closed?.reason, VoiceTurnsCloseReason.time);
    });

    test('a microphone that cannot be had: start fails and it stays off', () async {
      final h = _Setup();
      h.mic.refuse = StateError('refused');
      await expectLater(h.turns.start(), throwsStateError);
      expect(h.status, VoiceTurnsStatus.off);
      expect(h.turns.value.closed?.reason, VoiceTurnsCloseReason.error);
      expect(h.chat.listeners, isEmpty);
      expect(h.chat.released, 1);
    });

    test('the levels of the microphone reach who listens for them', () async {
      final h = await _on();
      final heard = <double>[];
      final stop = h.turns.subscribeLevel(heard.add);
      h.mic.frame(const VoiceFrame(speech: false, ms: 50, level: 0.5));
      stop();
      h.mic.frame(const VoiceFrame(speech: false, ms: 50, level: 0.9));
      expect(heard, [0.5]);
    });
  });
}
