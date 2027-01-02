// Voice turn by turn over a scripted chat: a fake microphone (frames and recordings), a fake
// loudspeaker and a clock moved by the frames. agent-web-ui's `tests/voice-turns.test.ts`, case by
// case, and what is Dart's own.
import 'dart:async';
import 'dart:math' as math;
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

  /// The chat's own language, or `'app'`.
  var language = 'app';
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
    'chatLanguage': language,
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

/// What a microphone that is let go still gives: nothing, or frames of digital silence, its
/// filters ringing down in the first of them, as a copy of an older detector may.
var _silentWhilePaused = false;
const _ringingPowers = [1e-8, 1e-9, 1e-10];

/// A microphone that can be let go.
class _Mic extends FakeMic implements PausableVoiceDetector {
  var paused = false;
  var _ringing = 0;

  /// [resume] waits for this: the microphone is still being opened.
  Future<void>? opening;

  /// Every [resume] takes as long as this one says.
  Future<void> Function()? reopen;

  var _pauses = 0;

  @override
  void pause() {
    paused = true;
    _pauses++;
    _ringing = 0;
  }

  @override
  Future<void> resume() async {
    final mine = _pauses;
    if (opening case final wait?) await wait;
    if (reopen case final take?) await take();
    // Let go again while it was being opened: it stays let go.
    if (mine == _pauses) paused = false;
  }

  @override
  void frame(VoiceFrame f) {
    if (!paused) return super.frame(f);
    if (!_silentWhilePaused) return;
    final power = _ringing < _ringingPowers.length ? _ringingPowers[_ringing++] : 0.0;
    super.frame(
      VoiceFrame(speech: false, ms: f.ms, bands: f.bands == null ? null : List.filled(4, power)),
    );
  }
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
    bool Function()? bargeInBlocked,
    String? lang,
  }) {
    turns = VoiceTurns(
      chat: chat,
      input: mic.input,
      lang: lang,
      transcribe: (recorded, {required lang, required signal}) async {
        heardIn.add(lang);
        if (deaf case final error?) throw error;
        final text = wordsOf(recorded);
        await holds[text]?.future;
        return text == nothing ? '' : text;
      },
      synthesize: (text, {lang, required signal}) async {
        synthesized.add(text);
        readIn.add(lang);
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
      bargeInBlocked: bargeInBlocked,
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

  /// The language each recording was to be written down in, and each piece read in.
  final heardIn = <String>[];
  final readIn = <String?>[];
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

/// A player with a volume that says where it is.
class _Loud extends FakePlayer implements DuckableSound, TimedSound {
  _Loud(super.sound, {this.volumeSettable = true});
  @override
  final bool volumeSettable;
  double volume = 1;
  @override
  Duration position = Duration.zero;

  @override
  void setVolume(double value) {
    if (volumeSettable) volume = value;
  }
}

/// One with a volume that does not say where it is.
class _Untimed extends FakePlayer implements DuckableSound {
  _Untimed(super.sound);

  @override
  bool get volumeSettable => true;
  @override
  void setVolume(double value) {}
}

/// `VoiceTurnsBargeIn.auto` with a microphone that hears the reading back: [delay] ms late and
/// 10 dB down, over a quiet room, and the person's voice when they speak.
class _Smart {
  _Smart({
    VoiceTurnsEchoGateOptions echoGate = const VoiceTurnsEchoGateOptions(decodeReference: _samples),
    this.bands = true,
    SpeakText? speak,
    TranscribeAudio? transcribe,
    String noWords = _garbled,
    Float64List? reading,
    this.delay = 120,
    this.from = 0,
    this.words = false,
    this.jitterDb = 0,
    this.bandsAfter = 0,
    this.personGain = 1,
    this.stuckFrom = double.infinity,
    bool fixedVolume = false,
    bool untimed = false,
    bool plainFirst = false,
    num echoTailMs = voiceTurnsEchoTailMs,
    bool Function()? bargeInBlocked,
  }) : _echoed = bandFrames(reading ?? _readingSound, echoRate) {
    turns = VoiceTurns(
      chat: chat,
      input: mic.input,
      transcribe:
          transcribe ??
          (recorded, {required lang, required signal}) async {
            final text = wordsOf(recorded);
            transcribed.add(text);
            await recognising?.future;
            return text == nothing ? noWords : text;
          },
      synthesize: speak != null ? null : (text, {lang, required signal}) async => soundOf(text),
      createPlayer: speak != null
          ? null
          : () {
              final player = plainFirst && sound.players.isEmpty
                  ? FakePlayer(sound)
                  : untimed
                  ? _Untimed(sound)
                  : _Loud(sound, volumeSettable: !fixedVolume);
              sound.players.add(player);
              return player;
            },
      speak: speak,
      openingGuardMs: 0,
      bargeIn: VoiceTurnsBargeIn.auto,
      bargeInBlocked: bargeInBlocked,
      echoGate: echoGate,
      echoTailMs: echoTailMs,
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

  /// The echo's delay, ms.
  int delay;

  /// The echo over its usual loudness: the device turned up.
  double echoGain = 1;

  /// The person's voice at the microphone, over its usual loudness.
  final double personGain;

  /// After so much of the reading the player is stuck: silent, and its position stands.
  final num stuckFrom;

  /// It comes back only after so much of the reading was heard: a loudspeaker taken into use.
  num from;

  /// Another loudspeaker was taken into use at this step: nothing played before it comes of it.
  int since = 0;

  /// The steps gone by ([since]).
  int get steps => _out.length;

  /// The echo's words are in what is recorded, as a recognizer would write them down.
  final bool words;

  /// The echo's gain varies by up to this many dB every 100 ms: a distorted echo.
  final num jitterDb;

  /// The detector tells speech bands only after so much of a reading was heard.
  final num bandsAfter;
  var _gain = 1.0;
  var _heardFrames = 0;
  var _seed = 7;
  double _chance() => (_seed = (_seed * 16807) % 2147483647) / 2147483647;

  /// The reading in the speech bands.
  final List<List<double>> _echoed;
  final chat = _Chat();
  final mic = _Mic();
  final sound = FakeSound();
  final clock = FakeClock();
  final transcribed = <String>[];

  /// Recognition waits until it is completed.
  Completer<void>? recognising;
  final volumes = <double>[];
  late final VoiceTurns turns;

  /// The words of each sentence of the answer.
  static final _answered = [
    for (final m in RegExp(r'[^.]+\.').allMatches(_answer)) m[0]!.trim().split(RegExp(r'\s+')),
  ];
  FakePlayer? _sentence;

  /// Which of them sounds.
  var _sounding = -1;
  var _played = 0;
  var _spoken = 0;

  /// How much of the reading was heard in all.
  var _sounded = 0;
  var _word = 0;

  /// What was played: the loudspeaker gives it back [delay] later.
  final _out = <({List<double> bands, double volume})?>[];

  VoiceTurnsStatus get status => turns.value.status;
  double get volume => sound.now is _Loud ? (sound.now! as _Loud).volume : 1;

  /// 20 ms go by: what the reading plays, and what of it comes back now.
  Future<({List<double> bands, double volume})?> _step() async {
    await clock.advance(20);
    final player = sound.now;
    if (!identical(player, _sentence)) {
      _sentence = player;
      _played = 0;
      _word = 0;
      if (player != null && status == VoiceTurnsStatus.reading) _sounding++;
    } else if (player != null && _sounded < stuckFrom) {
      _played += 20;
    }
    if (player is _Loud) player.position = Duration(milliseconds: _played);
    final loud = volume;
    volumes.add(loud);
    final playing = status == VoiceTurnsStatus.reading && player != null && _sounded < stuckFrom;
    final at = (_played / 20).round() - 1;
    final now = playing && at >= 0 && at < _echoed.length ? _echoed[at] : null;
    if (playing) _sounded += 20;
    _out.add(now == null ? null : (bands: now, volume: loud));
    final back = _out.length - 1 - delay ~/ 20;
    return _sounded > from && back >= since ? _out[back] : null;
  }

  /// [ms] of the room, with the reading's echo while it plays, and the person when [speaking].
  Future<void> hear(int ms, {bool speaking = false, bool tone = true}) async {
    for (var t = 0; t < ms; t += 20) {
      final back = await _step();
      if (_heardFrames++ % 5 == 0) {
        _gain = math.pow(10, ((_chance() - 0.5) * 2 * jitterDb) / 10).toDouble();
      }
      final echo = back == null ? null : 0.1 * back.volume * back.volume * _gain * echoGain;
      final own = speaking ? _personBands[_spoken++ % _personBands.length] : null;
      final heard = [
        for (var b = 0; b < 4; b++)
          1e-7 + (echo == null ? 0 : echo * back!.bands[b]) + (own?[b] ?? 0) * personGain,
      ];
      // (A reading turned down is too faint to be made out.)
      if (words && back != null && back.volume > 0.5 && _out.length % 15 == 0) {
        final sentence = _answered[math.max(0, _sounding) % _answered.length];
        mic.say(sentence[_word++ % sentence.length]);
      }
      final loud = heard.fold(0.0, (sum, v) => sum + v) > 1e-5;
      final told = bands && _sounded >= bandsAfter;
      // (A sound is a voice's unless the test says it has no tone of one.)
      mic.frame(VoiceFrame(speech: loud, ms: 20, voiced: loud && tone, bands: told ? heard : null));
    }
    await settled();
  }

  /// A sound of the person's voice [ms] long, then quiet.
  Future<void> blip([int ms = 300]) async {
    await hear(ms, speaking: true);
    await hear(1800);
  }

  /// The person speaks until the reading stops.
  Future<void> stopIt() async {
    for (var t = 0; t < 3000 && status == VoiceTurnsStatus.reading; t += 20) {
      await hear(20, speaking: true);
    }
    expect(status, VoiceTurnsStatus.listening, reason: 'their voice stopped the reading');
  }

  /// Go on in quiet until it records again.
  Future<void> records() async {
    for (var t = 0; t < 6000 && turns.value.settling; t += 20) {
      await hear(20);
    }
    expect(turns.value.settling, isFalse);
    expect(mic.recording, greaterThan(0), reason: 'recording');
  }

  /// The person says [words] as a turn of their own, and the countdown runs out.
  Future<void> ask(String words) async {
    await hear(300, speaking: true);
    mic.say(words);
    await hear(300, speaking: true);
    await hear(1500);
    await clock.advance(2100);
    await settled();
  }

  /// What was sent after the request that brought the reading.
  List<String> get sent => [for (final r in chat.runs.skip(1)) r.text];

  /// [ms] go by that the microphone does not deliver.
  Future<void> missing(int ms) async {
    for (var t = 0; t < ms; t += 20) {
      await _step();
    }
    await settled();
  }

  Future<void> start() async {
    await turns.start();
    await hear(600);
  }

  /// Say the request, wait for it to go, answer it: the answer is being read. The agent works
  /// [working] ms first, with the microphone closed.
  Future<void> toAnswer([int working = 0]) async {
    await hear(300, speaking: true);
    mic.say('Sum up November');
    await hear(300, speaking: true);
    await hear(1200);
    await clock.advance(2100);
    await settled();
    await hear(working);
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
  TranscribeAudio? transcribe,
  String noWords = _garbled,
  Float64List? reading,
  int delay = 120,
  num from = 0,
  bool words = false,
  num jitterDb = 0,
  num bandsAfter = 0,
  double personGain = 1,
  num stuckFrom = double.infinity,
  int working = 0,
  bool fixedVolume = false,
  bool untimed = false,
  bool plainFirst = false,
  num echoTailMs = voiceTurnsEchoTailMs,
  double echoGain = 1,
  bool Function()? bargeInBlocked,
}) async {
  final h = _Smart(
    bargeInBlocked: bargeInBlocked,
    echoGate: echoGate,
    bands: bands,
    speak: speak,
    transcribe: transcribe,
    noWords: noWords,
    reading: reading,
    delay: delay,
    from: from,
    words: words,
    jitterDb: jitterDb,
    bandsAfter: bandsAfter,
    personGain: personGain,
    stuckFrom: stuckFrom,
    fixedVolume: fixedVolume,
    untimed: untimed,
    plainFirst: plainFirst,
    echoTailMs: echoTailMs,
  );
  h.echoGain = echoGain;
  await h.start();
  await h.toAnswer(working);
  return h;
}

/// A recognizer that invents words of its own from whatever it is given.
TranscribeAudio _invents([List<String>? transcribed]) =>
    (recorded, {required lang, required signal}) async {
      transcribed?.add(wordsOf(recorded));
      return 'delete the old invoices';
    };

/// Nothing of the reading was taken for the person: it goes on, and nothing was sent.
void _untouched(_Smart h) {
  expect(h.status, VoiceTurnsStatus.reading);
  expect(h.sound.playing, isTrue);
  expect(h.chat.runs, hasLength(1), reason: '${h.chat.runs}');
}

/// The same as `off`: closed over the reading, opened after its tail, nothing said of voices.
Future<void> _closed(_Smart h) async {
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
  expect(h.turns.value.settling, isFalse);
  await h.clock.advance(voiceTurnsEchoTailMs - 100);
  expect(h.mic.paused, isTrue);
  await h.clock.advance(200);
  expect(h.mic.paused, isFalse);
}

void main() {
  test('recognition and reading take the chat’s language, from the next phrase on', () async {
    final h = _Setup(lang: 'de-DE');
    await h.start();
    await h.say('а завтра');
    h.chat.language = 'ru-RU';
    await h.clock.advance(2100);
    h.chat.answer('Завтра дождь.');
    await settled();
    await h.feed(false, 200);
    await h.listenOut();
    await h.feed(false, 600);
    await h.say('а потом');
    expect(h.heardIn, ['de-DE', 'ru-RU']);
    expect(h.readIn.toSet(), {'ru-RU'});
    await h.clock.advance(2100);
    // Said while it was German: read in it again, the chat since gone on to another.
    h.chat.answer('Morgen regnet es.', const {'lang': 'de-DE'});
    await settled();
    await h.listenOut();
    h.readIn.clear();
    h.turns.read(h.chat.last.id);
    await settled();
    expect(h.readIn.toSet(), {'de-DE'});
  });

  for (final silent in [false, true]) {
    group('bargeIn: auto, a paused microphone gives ${silent ? 'silence' : 'nothing'}', () {
      setUp(() => _silentWhilePaused = silent);
      tearDown(() => _silentWhilePaused = false);

      /// The reading over: every sentence of it.
      Future<void> end(_Smart h) async {
        for (var i = 0; i < 3 && h.status == VoiceTurnsStatus.reading; i++) {
          await h.sound.end();
        }
      }

      test(
        'the reading’s echo never stops it, is never recorded and never becomes a message',
        () async {
          final h = await _smart();
          expect(h.turns.value.bargeIn, VoiceTurnsBargeIn.auto);
          expect(h.mic.paused, isFalse, reason: 'the detector goes on');
          for (var sentence = 0; sentence < 3; sentence++) {
            await h.hear(3000);
            expect(h.status, VoiceTurnsStatus.reading);
            expect(h.sound.playing, isTrue);
            expect(h.mic.recording, 0, reason: 'nothing is recorded while it sounds');
            await h.sound.end();
          }
          await h.hear(1500);
          expect(h.status, VoiceTurnsStatus.listening);
          await h.hear(4000);
          await h.clock.advance(5000);
          expect(h.chat.runs, hasLength(1));
          expect(h.transcribed, isEmpty, reason: 'not one call for the echo');
          expect(h.volumes.toSet(), {1.0}, reason: 'never turned down');
          expect(h.chat.last.heardUpTo, isNull);
        },
      );

      test('a player that can be turned down only once it sounds: nothing is recorded before '
          'its echo is gone', () async {
        // The player made at the tap has no volume, the one that says the sentence does.
        final h = await _smart(plainFirst: true);
        await h.hear(3000);
        await end(h);
        await settled();
        expect(h.turns.value.bargeIn, VoiceTurnsBargeIn.auto);
        expect(h.turns.value.settling, isTrue);
        await h.hear(300);
        expect(h.mic.recording, 0, reason: 'the echo may still come');
        await h.records();
        await h.clock.advance(5000);
        expect(h.transcribed, isEmpty);
        expect(h.sent, isEmpty);
      });

      test('short sounds one after another over the reading, as knocks are, do nothing', () async {
        final h = await _smart();
        await h.hear(2500);
        for (var i = 0; i < 5; i++) {
          await h.hear(120, speaking: true);
          await h.hear(200);
        }
        await h.hear(3000);
        expect(h.status, VoiceTurnsStatus.reading);
        expect(h.transcribed, isEmpty);
        expect(h.volumes.toSet(), {1.0});
      });

      test(
        'the person’s voice stops the reading and no more: they are asked to say it again',
        () async {
          final h = await _smart();
          await h.hear(2500);
          await h.hear(400, speaking: true);
          expect(h.volume, 0.25, reason: 'turned down');
          expect(h.sound.playing, isTrue, reason: 'not stopped yet');
          h.mic.say('and what about December');
          await h.hear(1500, speaking: true);
          expect(h.status, VoiceTurnsStatus.listening, reason: 'stopped, while they still speak');
          expect(h.sound.playing, isFalse);
          expect(h.turns.value.settling, isTrue, reason: 'not recording yet');
          expect(h.mic.recording, 0);
          await h.hear(600, speaking: true);
          expect(h.mic.recording, 0, reason: 'and not while they go on');
          await h.records();
          expect(h.turns.value.problem, VoiceTurnsProblem.transcribe, reason: 'say it again');
          await h.clock.advance(5000);
          expect(h.transcribed, isEmpty, reason: 'nothing said over the reading is written down');
          expect(h.sent, isEmpty);
          expect(h.chat.last.heardUpTo, isNotNull, reason: 'where it stopped is kept');
          await h.ask('and what about December');
          expect(h.sent, ['and what about December']);
        },
      );

      test('a short interruption stops it, and they are asked to say it again', () async {
        final h = await _smart();
        await h.hear(2500);
        await h.stopIt();
        await h.records();
        // Whatever they said was not taken, however little of it there was.
        expect(h.turns.value.problem, VoiceTurnsProblem.transcribe);
        await h.ask('finish it later');
        expect(h.sent, ['finish it later']);
      });

      test(
        'stopped by their voice with no word more, they are still asked to say it again',
        () async {
          // In headphones nothing follows the stop: no echo, and not a word.
          final h = await _smart(from: double.infinity);
          await h.hear(4500);
          await h.stopIt();
          await h.records();
          expect(h.turns.value.problem, VoiceTurnsProblem.transcribe);
        },
      );

      test('louder than the echo right after the end, and gone with it: they are asked to say it '
          'again', () async {
        final h = await _smart(from: double.infinity);
        await h.hear(4500);
        await end(h);
        await h.hear(240, speaking: true);
        await h.records();
        expect(h.turns.value.problem, VoiceTurnsProblem.transcribe);
        expect(h.sent, isEmpty);
      });

      test('a request that begins with the reading’s words is sent as it was said', () async {
        for (final said in [
          'North sold the most, why is that',
          'came last of all why',
          'South came second is wrong, check March',
        ]) {
          final h = await _smart(words: true);
          await h.hear(2500);
          await h.stopIt();
          await h.records();
          await h.ask(said);
          expect(h.sent, [said]);
          expect(h.transcribed, [said], reason: 'nothing of the reading is in the recording');
        }
      });

      test('what began before the reading ended is never sent, in whole or in part', () async {
        const rooms = [
          ('a loudspeaker, a long reading', 0.0, 4500, true),
          ('headphones, a long reading', double.infinity, 4500, true),
          ('headphones, a short reading', double.infinity, 800, false),
          ('a loudspeaker, a short reading', 0.0, 800, false),
        ];
        for (final (room, from, listen, told) in rooms) {
          for (final before in [300, 1500]) {
            final how = '$room, $before ms before the end';
            final h = await _smart(from: from);
            await h.hear(listen);
            h.mic.say('do not');
            await h.hear(before, speaking: true);
            await end(h);
            // A pause shorter than one that ends a phrase, and on.
            await h.hear(600, speaking: true);
            await h.hear(500);
            h.mic.say('delete the file');
            await h.hear(600, speaking: true);
            await h.hear(voiceTurnsAfreshMs + 300);
            final problem = h.turns.value.problem;
            await h.clock.advance(5000);
            await h.hear(3000);
            expect(h.sent, isEmpty, reason: how);
            expect(h.transcribed, isEmpty, reason: how);
            // Where the echo is known, what came after it is known to be theirs.
            if (told) expect(problem, VoiceTurnsProblem.transcribe, reason: how);
            await h.records();
            await h.ask('do not delete the file');
            expect(h.sent, ['do not delete the file'], reason: how);
          }
        }
      });

      test(
        'a pause just as the echo could be gone does not let the rest of a sentence in',
        () async {
          // Headphones after a short reading: the echo is not known, and it is waited for.
          final h = await _smart(from: double.infinity);
          await h.hear(800);
          h.mic.say('do not');
          await h.hear(300, speaking: true);
          await end(h);
          // On to a little before the echo could be gone, and a pause that lasts over it.
          await h.hear(echoGateLongestDelayMs, speaking: true);
          await h.hear(500);
          h.mic.say('delete the file');
          await h.hear(600, speaking: true);
          await h.hear(1500);
          await h.clock.advance(5000);
          await h.hear(3000);
          expect(h.sent, isEmpty);
          expect(h.transcribed, isEmpty);
        },
      );

      test('a detector that has told no bands yet: that reading is as with `off`', () async {
        final h = await _smart(bandsAfter: 500);
        await h.hear(2500);
        // A microphone closed over the reading gives nothing to tell the bands by.
        expect(h.mic.paused, isTrue);
        await end(h);
        expect(h.turns.value.settling, isFalse);
        await h.clock.advance(voiceTurnsEchoTailMs - 100);
        expect(h.mic.paused, isTrue);
        await h.clock.advance(200);
        await settled();
        expect(h.mic.recording, greaterThan(0));
      });

      test('an answer after the end is heard whole once the echo has passed', () async {
        Future<(List<String>, VoiceTurnsProblem?)> answer(double from, int listen, int wait) async {
          final h = await _smart(from: from);
          await h.hear(listen);
          await end(h);
          await h.hear(wait);
          await h.ask('yes do it');
          // (Where it is to be said again, that is said after the longer quiet.)
          await h.hear(1000);
          return (h.sent, h.turns.value.problem);
        }

        // Headphones, a reading long enough to show that nothing comes back: as soon as with
        // `off`, and no sooner.
        expect((await answer(double.infinity, 4500, 700)).$1, ['yes do it']);
        final soon = await answer(double.infinity, 4500, 300);
        expect(soon.$1, isEmpty);
        expect(soon.$2, VoiceTurnsProblem.transcribe);
        // A loudspeaker whose delay is known: after the delay, and a pause after the echo.
        expect((await answer(0, 4500, 1200)).$1, ['yes do it']);
        expect(await answer(0, 4500, 600).then((a) => (a.$1.length, a.$2)), (
          0,
          VoiceTurnsProblem.transcribe,
        ));
        final early = await answer(0, 4500, 100);
        expect(early.$1, isEmpty);
        expect(early.$2, VoiceTurnsProblem.transcribe);
        // A short reading says nothing of the echo: the latest one is waited for.
        expect((await answer(0, 800, 1500)).$1, isEmpty);
        expect((await answer(0, 800, echoGateLongestDelayMs + 400)).$1, ['yes do it']);
        // In headphones the quiet goes on showing it, and it is done sooner.
        expect((await answer(double.infinity, 2000, 900)).$1, ['yes do it']);
      });

      test('it says that it is not recording yet, and for how long', () async {
        final h = await _smart();
        await h.hear(800);
        await end(h);
        expect(h.status, VoiceTurnsStatus.listening);
        expect(h.turns.value.settling, isTrue);
        await h.hear(echoGateLongestDelayMs);
        expect(h.mic.recording, 0);
        expect(h.turns.value.settling, isTrue);
        await h.hear(400);
        expect(h.turns.value.settling, isFalse);
        expect(h.mic.recording, greaterThan(0));
        expect(h.turns.value.problem, isNull);
      });

      test('a distorted echo that comes late is never taken for words', () async {
        for (final delay in [800, 1500, 2200]) {
          for (final jitterDb in [12, 18]) {
            for (final listen in [600, 3000]) {
              final transcribed = <String>[];
              final h = await _smart(
                transcribe: _invents(transcribed),
                delay: delay,
                jitterDb: jitterDb,
                words: true,
              );
              transcribed.clear();
              await h.hear(listen);
              await end(h);
              await h.hear(6000);
              await h.clock.advance(5000);
              await h.hear(100);
              final how = '$delay ms, $jitterDb dB, $listen ms heard';
              expect(transcribed, isEmpty, reason: how);
              expect(h.chat.runs, hasLength(1), reason: how);
              expect(h.mic.recording, greaterThan(0), reason: how);
            }
          }
        }
      });

      test('how long an interruption must be, over a loudspeaker and in headphones', () async {
        for (final (room, from, tooShort, long) in [
          ('a loudspeaker', 0.0, 500, 900),
          ('headphones', double.infinity, 900, 1300),
        ]) {
          final h = await _smart(from: from);
          await h.hear(3600);
          await h.blip(tooShort);
          expect(h.status, VoiceTurnsStatus.reading, reason: '$room: $tooShort ms');
          expect(h.volumes, contains(0.25), reason: '$room: heard, and turned down meanwhile');
          expect(h.volume, 1, reason: '$room: turned back up');
          await h.blip(long);
          expect(h.status, VoiceTurnsStatus.listening, reason: '$room: $long ms');
        }
      });

      test(
        'the reading is turned back up where the sound does not go on, and still stops for them',
        () async {
          final h = await _smart();
          await h.hear(2500);
          h.volumes.clear();
          for (var i = 0; i < 4; i++) {
            await h.hear(500, speaking: true);
            await h.hear(1800);
            expect(h.volume, 1, reason: '$i: back up');
          }
          expect(h.volumes, contains(0.25), reason: 'turned down meanwhile');
          expect(h.status, VoiceTurnsStatus.reading);
          expect(h.turns.value.bargeInFallback, isFalse, reason: 'no strike for short sounds');
          await h.stopIt();
        },
      );

      test('a verdict is acted on once: a later short sound does not stop on an old one', () async {
        final h = await _smart();
        await h.hear(2500);
        await h.stopIt();
        await h.records();
        await h.ask('and what about December');
        h.chat.answer();
        await settled();
        await h.hear(2500);
        expect(h.status, VoiceTurnsStatus.reading);
        await h.blip(300);
        expect(h.status, VoiceTurnsStatus.reading);
        expect(h.sound.playing, isTrue);
      });

      /// Read the answer once more.
      Future<void> again(_Smart h) async {
        h.turns.read(h.chat.last.id);
        await settled();
        await h.hear(2500);
      }

      const oneStrike = VoiceTurnsEchoGateOptions(decodeReference: _samples, strikes: 1);

      test('stops with nothing said after them never close the microphone over readings', () async {
        final h = await _smart(echoGate: oneStrike);
        await h.hear(2500);
        for (var i = 0; i < 4; i++) {
          await h.stopIt();
          await h.records();
          await h.hear(10000);
          expect(h.turns.value.bargeInFallback, isFalse, reason: '$i');
          expect(h.turns.value.bargeIn, VoiceTurnsBargeIn.auto, reason: '$i');
          await again(h);
          expect(h.status, VoiceTurnsStatus.reading);
        }
        await h.stopIt();
        expect(h.chat.runs, hasLength(1));
      });

      /// A loudspeaker taken into use in the middle of the reading going on, when nothing came back
      /// of its beginning: it is taken for a voice and turned down for, and the microphone follows.
      Future<void> appears(_Smart h) async {
        h.from = double.infinity;
        await again(h);
        await h.hear(4500);
        h.volumes.clear();
        h.from = 0;
        await h.hear(5000);
        expect(h.volumes, contains(0.25), reason: 'turned down for it');
      }

      test(
        'what the gate then finds to be the reading is a strike: two close it over readings',
        () async {
          final h = await _smart(from: 4500);
          await h.hear(8000);
          expect(h.status, VoiceTurnsStatus.reading, reason: 'read on');
          expect(h.turns.value.bargeInFallback, isFalse, reason: 'one is not enough');
          h.turns.stopReading();
          await h.hear(3000);
          await appears(h);
          expect(h.turns.value.bargeInFallback, isTrue, reason: 'said in the state');
          expect(h.turns.value.bargeIn, isNull);
          expect(h.status, VoiceTurnsStatus.reading);
          expect(h.mic.paused, isTrue, reason: 'closed over the reading');
          await h.clock.advance(100);
          expect(h.mic.recording, 0);
          await end(h);
          // Given up: from here on as `off`, in this reading too.
          expect(h.turns.value.settling, isFalse);
          await h.clock.advance(voiceTurnsEchoTailMs - 100);
          expect(h.mic.paused, isTrue);
          await h.clock.advance(200);
          await settled();
          expect(h.mic.recording, greaterThan(0));
          expect(h.chat.runs, hasLength(1));
          // A new session tries again.
          h.turns.stop();
          await h.turns.start();
          await h.hear(200);
          expect(h.turns.value.bargeInFallback, isFalse);
        },
      );

      test('a strike is forgotten after three readings without one', () async {
        final h = await _smart(from: 4500);
        await h.hear(8000);
        h.turns.stopReading();
        await h.hear(3000);
        // Three readings with no strike, and the next one counts as the first.
        for (var i = 0; i < 3; i++) {
          await again(h);
          h.turns.stopReading();
          await h.hear(3000);
        }
        await appears(h);
        expect(h.turns.value.bargeInFallback, isFalse);
        h.turns.stopReading();
        await h.hear(3000);
        await appears(h);
        expect(h.turns.value.bargeInFallback, isTrue);
      });

      test('the strikes are an option', () async {
        final h = await _smart(echoGate: oneStrike, from: 4500);
        await h.hear(8000);
        expect(h.turns.value.bargeInFallback, isTrue);
      });

      test(
        'after their voice stopped a reading it records after a longer quiet than a phrase ends in',
        () async {
          final h = await _smart();
          await h.hear(2500);
          await h.stopIt();
          await h.hear(voiceTurnsAfreshMs - 200);
          expect(h.turns.value.settling, isTrue);
          expect(h.mic.recording, 0);
          await h.hear(400);
          expect(h.turns.value.settling, isFalse);
          expect(h.mic.recording, greaterThan(0));
          expect(
            h.turns.value.problem,
            VoiceTurnsProblem.transcribe,
            reason: 'their voice was not taken',
          );
        },
      );

      test(
        'the rest of a sentence, after a pause, is not taken either where they are to say it again',
        () async {
          final cases = <(String, double, Future<void> Function(_Smart h))>[
            (
              'the reading ran out under them',
              0,
              (h) async {
                h.mic.say('do not');
                await h.hear(900, speaking: true);
                await end(h);
                await h.hear(600, speaking: true);
              },
            ),
            (
              'headphones, the reading ran out under them',
              double.infinity,
              (h) async {
                h.mic.say('do not');
                await h.hear(300, speaking: true);
                await end(h);
                await h.hear(600, speaking: true);
              },
            ),
            (
              'their voice stopped it, and they went on',
              0,
              (h) async {
                h.mic.say('do not');
                await h.stopIt();
                await h.hear(900, speaking: true);
              },
            ),
            (
              'their voice stopped it, and they paused at once',
              0,
              (h) async {
                h.mic.say('do not');
                await h.stopIt();
              },
            ),
            (
              'heard over its end, not long enough to stop it',
              0,
              (h) async {
                h.mic.say('do not');
                await h.hear(500, speaking: true);
                await h.hear(300);
                expect(h.status, VoiceTurnsStatus.reading);
                await end(h);
              },
            ),
          ];
          for (final (what, from, first) in cases) {
            final h = await _smart(from: from);
            await h.hear(4500);
            await first(h);
            // A pause that would end a phrase, and shorter than the one it waits for.
            await h.hear(voiceTurnsAfreshMs - 600);
            h.mic.say('delete the file');
            await h.hear(900, speaking: true);
            await h.records();
            expect(h.turns.value.problem, VoiceTurnsProblem.transcribe, reason: what);
            await h.clock.advance(5000);
            expect(h.sent, isEmpty, reason: what);
            expect(h.transcribed, isEmpty, reason: what);
            // Said afresh, it is taken.
            await h.ask('do not delete the file');
            expect(h.sent, ['do not delete the file'], reason: what);
          }
        },
      );

      test('heard over the reading well before it ran out, nothing is to be said again', () async {
        final h = await _smart();
        await h.hear(4500);
        await h.hear(500, speaking: true);
        await h.hear(voiceTurnsAfreshMs + 500);
        await end(h);
        await h.records();
        expect(h.turns.value.problem, isNull);
      });

      test('they went on after the stop, and ended before it could record: say it again', () async {
        // A late loudspeaker: the longest wait for an echo there is.
        final h = await _smart(delay: 500);
        await h.hear(4500);
        await h.stopIt();
        await h.hear(820, speaking: true);
        await h.records();
        expect(h.turns.value.problem, VoiceTurnsProblem.transcribe);
        expect(h.sent, isEmpty);
      });

      test('short sounds far apart over a reading do not add up to something said', () async {
        final h = await _smart();
        await h.hear(3500);
        await h.hear(140, speaking: true);
        await h.hear(voiceTurnsAfreshMs + 300);
        await h.hear(140, speaking: true);
        await end(h);
        await h.records();
        expect(h.turns.value.problem, isNull);
      });

      test(
        'the reading’s button stops it as before, and what follows waits for its echo',
        () async {
          final h = await _smart();
          await h.hear(2500);
          h.mic.say('delete the old invoices');
          h.turns.stopReading();
          expect(h.turns.value.settling, isTrue);
          await h.records();
          await h.clock.advance(5000);
          expect(h.chat.runs, hasLength(1));
          await h.ask('and what about December');
          expect(h.sent, ['and what about December']);
        },
      );

      test('a phrase under way when a reading begins is dropped, not carried over it', () async {
        final h = await _smart();
        h.turns.stopReading();
        await h.records();
        // They begin to speak, and the same answer is read again over them.
        await h.hear(300, speaking: true);
        h.mic.say('and what about December');
        await h.hear(300, speaking: true);
        h.turns.read(h.chat.last.id);
        await settled();
        await h.hear(100);
        expect(h.turns.value.hearing, isFalse);
        expect(h.mic.recording, 0);
        await h.hear(2500);
        await h.clock.advance(5000);
        expect(h.chat.runs, hasLength(1));
        expect(h.transcribed, isEmpty);
      });

      test('a talker over a headphones reading does not end it for the session', () async {
        final h = await _smart(from: double.infinity);
        await h.hear(9000, speaking: true);
        expect(h.turns.value.bargeInFallback, isFalse);
        expect(h.turns.value.bargeIn, VoiceTurnsBargeIn.auto);
        await end(h);
        await h.records();
        await again(h);
        await h.hear(1000);
        await h.stopIt();
      });

      test('the reading back later than it can be: never stopped, and it is waited out', () async {
        for (final delay in [800, 1500]) {
          final transcribed = <String>[];
          final h = await _smart(transcribe: _invents(transcribed), delay: delay, words: true);
          transcribed.clear();
          await h.hear(9000);
          _untouched(h);
          expect(h.turns.value.bargeInFallback, isFalse, reason: '$delay ms');
          await end(h);
          await h.hear(echoGateLongestDelayMs);
          expect(h.mic.recording, 0, reason: '$delay ms');
          await h.hear(400);
          expect(h.mic.recording, greaterThan(0), reason: '$delay ms');
          await h.clock.advance(5000);
          expect(h.chat.runs, hasLength(1), reason: '$delay ms');
          expect(transcribed, isEmpty, reason: '$delay ms');
        }
      });

      test('frames the microphone does not deliver are no voice', () async {
        final transcribed = <String>[];
        final h = await _smart(transcribe: _invents(transcribed), delay: 300);
        transcribed.clear();
        await h.hear(4000);
        for (var i = 0; i < 4; i++) {
          await h.missing(160);
          await h.hear(1200);
        }
        _untouched(h);
        expect(h.volumes.toSet(), {1.0});
        expect(transcribed, isEmpty);
      });

      test(
        'headphones, then the loudspeaker: the next reading proves nothing by the last',
        () async {
          // Nothing comes back for the first reading (6 s of it), then it does.
          final transcribed = <String>[];
          final h = await _smart(transcribe: _invents(transcribed), from: 6000);
          transcribed.clear();
          await h.hear(5800);
          await end(h);
          await h.hear(1000);
          await again(h);
          await h.hear(6500);
          _untouched(h);
          expect(h.volumes.toSet(), {1.0}, reason: 'never taken for a voice');
          expect(transcribed, isEmpty);
        },
      );

      test('that nothing comes back is shown anew for each reading', () async {
        // Headphones for the first answer; when it is read again, a loudspeaker so far behind that
        // its echo is later than any delay that is taken.
        for (final delay in [2700, 2900]) {
          final h = await _smart(from: 5000, words: true, delay: delay);
          await h.hear(4800);
          h.turns.stopReading();
          await h.hear(3000);
          h.turns.read(h.chat.last.id);
          await settled();
          h.volumes.clear();
          await h.hear(5000);
          _untouched(h);
          expect(h.volumes.toSet(), {1.0}, reason: '$delay ms: never taken for a voice');
        }
      });

      test(
        'the loudspeaker taken into use mid-reading: turned down, it follows, and reads on',
        () async {
          final transcribed = <String>[];
          final h = await _smart(transcribe: _invents(transcribed), from: 4500);
          transcribed.clear();
          await h.hear(8000);
          _untouched(h);
          expect(
            h.volumes,
            contains(0.25),
            reason: 'it was taken for a voice, and turned down for it',
          );
          expect(h.volume, 1, reason: 'turned up again');
          expect(transcribed, isEmpty);
        },
      );

      test('the same with one strike: closed in the middle of the reading', () async {
        final transcribed = <String>[];
        final h = await _smart(
          transcribe: _invents(transcribed),
          echoGate: const VoiceTurnsEchoGateOptions(decodeReference: _samples, strikes: 1),
          from: 4500,
        );
        transcribed.clear();
        await h.hear(8000);
        expect(h.turns.value.bargeInFallback, isTrue);
        expect(h.mic.paused, isTrue);
        expect(h.mic.recording, 0);
        expect(h.volume, 1);
        _untouched(h);
        expect(transcribed, isEmpty);
      });

      test('in headphones, once nothing was seen to come back, the person is heard', () async {
        final h = await _smart(from: double.infinity);
        await h.hear(500);
        // Not yet shown: nothing they say can be told from a late loudspeaker.
        await h.blip(1500);
        expect(h.status, VoiceTurnsStatus.reading);
        await h.hear(4000);
        await h.stopIt();
      });

      test('where the volume cannot be set it is off, and says why', () async {
        final h = await _smart(fixedVolume: true);
        expect(h.turns.value.bargeInUnavailable, VoiceTurnsBargeInUnavailable.volume);
        await _closed(h);
        await h.hear(3000);
        expect(h.chat.runs, hasLength(1));
      });

      test('without samples, bands or a position it says why it is off', () async {
        for (final h in [
          await _smart(echoGate: VoiceTurnsEchoGateOptions(decodeReference: (_) => null)),
          await _smart(bands: false),
          await _smart(untimed: true),
        ]) {
          expect(h.turns.value.bargeInUnavailable, VoiceTurnsBargeInUnavailable.reference);
          expect(h.turns.value.bargeIn, isNull);
          expect(h.mic.paused, isTrue);
        }
      });

      test(
        'a sentence whose samples cannot be had closes the microphone over the reading',
        () async {
          var calls = 0;
          final later = Completer<EchoReferenceSound?>();
          final transcribed = <String>[];
          final h = await _smart(
            transcribe: _invents(transcribed),
            echoGate: VoiceTurnsEchoGateOptions(
              decodeReference: (audio) => ++calls < 2 ? _samples(audio) : later.future,
            ),
          );
          transcribed.clear();
          await h.hear(2500);
          expect(h.turns.value.bargeIn, VoiceTurnsBargeIn.auto);
          later.completeError(const FormatException('unreadable'));
          await settled();
          await h.hear(200);
          expect(h.turns.value.bargeIn, isNull);
          expect(h.turns.value.bargeInUnavailable, VoiceTurnsBargeInUnavailable.reference);
          expect(h.mic.paused, isTrue);
          await h.hear(2000, speaking: true);
          _untouched(h);
          expect(transcribed, isEmpty);
          // From here on as `off`: the usual tail, and no more.
          await end(h);
          await h.clock.advance(voiceTurnsEchoTailMs + 100);
          await settled();
          expect(h.mic.paused, isFalse);
          expect(h.mic.recording, greaterThan(0));
          expect(h.turns.value.settling, isFalse);
        },
      );

      test('without a reference it is off: the reading’s samples cannot be had', () async {
        await _closed(
          await _smart(
            echoGate: VoiceTurnsEchoGateOptions(
              decodeReference: (_) => throw const FormatException('unreadable'),
            ),
          ),
        );
        await _closed(
          await _smart(echoGate: VoiceTurnsEchoGateOptions(decodeReference: (_) => null)),
        );
        // The default reads WAV files alone.
        await _closed(await _smart(echoGate: const VoiceTurnsEchoGateOptions()));
      });

      test('without a reference it is off: a detector without bands', () async {
        await _closed(await _smart(bands: false));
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

      /// Read the answer once more, for [ms].
      Future<void> readAgain(_Smart h, int ms) async {
        h.turns.read(h.chat.last.id);
        await settled();
        await h.hear(ms);
      }

      test('given up mid-reading, that reading is waited out as with `off`, and no less', () async {
        final h = await _smart(echoGate: oneStrike, from: 4500);
        await h.hear(8000);
        expect(h.turns.value.bargeInFallback, isTrue);
        expect(h.status, VoiceTurnsStatus.reading);
        // It reads on with the microphone closed, and ends.
        await h.hear(3000);
        await end(h);
        expect(h.status, VoiceTurnsStatus.listening);
        expect(h.turns.value.settling, isFalse);
        await h.hear(voiceTurnsEchoTailMs - 100);
        expect(h.mic.paused, isTrue, reason: 'not before the tail of `off`');
        expect(h.mic.recording, 0);
        await h.hear(300);
        expect(h.mic.recording, greaterThan(0));
        await h.hear(3000);
        await h.clock.advance(5000);
        expect(h.chat.runs, hasLength(1));
        expect(h.transcribed, isEmpty);
      });

      test('the level is 0 while the microphone is closed', () async {
        final h = await _smart();
        final levels = <double>[];
        h.turns.subscribeLevel(levels.add);
        await h.sound.end();
        await h.sound.end();
        await h.sound.end();
        await h.records();
        await h.hear(300, speaking: true);
        h.mic.say('and what about December');
        await h.hear(300, speaking: true);
        await h.hear(1200);
        h.mic.frame(const VoiceFrame(speech: false, ms: 20, level: 0.3));
        expect(levels.last, 0.3);
        await h.clock.advance(2100);
        expect(h.mic.paused, isTrue);
        expect(levels.last, 0);
      });

      test('after a turn with the microphone closed, headphones are found as before', () async {
        final h = await _smart(from: double.infinity, working: 1000);
        await h.hear(4500);
        await end(h);
        await h.hear(voiceTurnsEchoTailMs + 100);
        expect(h.mic.recording, greaterThan(0), reason: 'recording as soon as with `off`');
        await again(h);
        await h.hear(2000);
        await h.stopIt();
      });

      test(
        'an opening that was overtaken leaves what the closed microphone gives unheard',
        () async {
          final h = await _smart(from: double.infinity);
          await h.hear(4500);
          await end(h);
          await h.records();
          // The microphone is asked for again, and before it is there the agent has work anew.
          await h.chat.run('typed');
          final open = Completer<void>();
          h.mic.opening = open.future;
          h.chat.answer();
          await settled();
          await h.chat.run('typed once more');
          open.complete();
          await settled();
          h.mic.opening = null;
          await h.hear(1000);
          h.chat.answer();
          await settled();
          await h.hear(4500);
          await end(h);
          await h.hear(voiceTurnsEchoTailMs + 100);
          expect(h.mic.recording, greaterThan(0), reason: 'headphones are found as before');
        },
      );

      test(
        'a delay of an earlier loudspeaker does not shorten the wait of a short reading',
        () async {
          for (final later in [1200, 1500, 2000]) {
            final h = await _smart();
            await h.hear(4500);
            await end(h);
            await h.records();
            // Later, another loudspeaker, which nothing tells of, and a short answer.
            await h.hear(3000);
            h.delay = later;
            await readAgain(h, 800);
            await end(h);
            for (var t = 0; t < later + 200; t += 20) {
              await h.hear(20);
              expect(h.mic.recording, 0, reason: '$later ms: recording $t ms after the end');
            }
            await h.records();
            await h.clock.advance(5000);
            expect(h.chat.runs, hasLength(1), reason: '$later ms');
            expect(h.transcribed, isEmpty, reason: '$later ms');
          }
        },
      );

      test('a reading that shows the delay again is waited out by it', () async {
        final h = await _smart(delay: 300);
        await h.hear(4500);
        await end(h);
        await h.records();
        await readAgain(h, 2000);
        await end(h);
        await h.hear(1800);
        expect(h.turns.value.settling, isFalse, reason: 'the delay and a pause, no more');
      });

      test('told that the devices changed, it lets go of the delay; and stops listening', () async {
        void Function()? changed;
        final h = await _smart(
          echoGate: VoiceTurnsEchoGateOptions(
            decodeReference: _samples,
            onDeviceChange: (listener) {
              changed = listener;
              return () => changed = null;
            },
          ),
        );
        await h.hear(4500);
        await end(h);
        changed!();
        await h.hear(echoGateLongestDelayMs);
        expect(h.turns.value.settling, isTrue, reason: 'as where nothing is known');
        await h.records();
        h.turns.stop();
        expect(changed, isNull);
      });

      test('off the web nothing tells of the devices', () {
        const options = VoiceTurnsEchoGateOptions();
        var changed = false;
        options.onDeviceChange(() => changed = true)();
        expect(changed, isFalse);
      });

      test('whatever of theirs is not taken, they are asked to say it again', () async {
        final cases = <(String, double, Future<void> Function(_Smart h))>[
          (
            'their voice stopped it, and that was all',
            0,
            (h) async {
              await h.hear(2500);
              await h.stopIt();
            },
          ),
          (
            'headphones, a short reading, an answer that goes on past any echo',
            double.infinity,
            (h) async {
              await h.hear(800);
              await end(h);
              await h.hear(300);
              await h.hear(echoGateLongestDelayMs.toInt() + 700, speaking: true);
            },
          ),
          (
            'headphones, the stop button, and they speak',
            double.infinity,
            (h) async {
              // (Long enough to have shown that nothing comes back.)
              await h.hear(4500);
              h.turns.stopReading();
              await h.hear(300);
              await h.hear(700, speaking: true);
            },
          ),
          (
            'a loudspeaker, a short reading, an answer right after it',
            0,
            (h) async {
              await h.hear(1200);
              await end(h);
              await h.hear(500);
              await h.hear(700, speaking: true);
            },
          ),
        ];
        for (final (what, from, first) in cases) {
          final h = await _smart(from: from);
          await first(h);
          await h.records();
          expect(h.turns.value.problem, VoiceTurnsProblem.transcribe, reason: what);
          await h.clock.advance(5000);
          expect(h.sent, isEmpty, reason: what);
          expect(h.transcribed, isEmpty, reason: what);
        }
      });

      test(
        'what may still be a short reading’s echo is neither taken nor asked for again',
        () async {
          final h = await _smart(from: double.infinity);
          await h.hear(800);
          await end(h);
          await h.hear(300);
          await h.hear(700, speaking: true);
          await h.records();
          expect(h.turns.value.problem, isNull, reason: 'it could be a loudspeaker’s');
          await h.clock.advance(5000);
          expect(h.transcribed, isEmpty);
          expect(h.sent, isEmpty);
        },
      );

      test('a second ask for the microphone does not make its frames heard before the first has '
          'it', () async {
        final h = await _smart(from: double.infinity);
        await h.hear(4500);
        await end(h);
        await h.records();
        h.turns.pause();
        final open = Completer<void>();
        h.mic.opening = open.future;
        h.turns.resume();
        await settled();
        // Asked for again while it is still being opened: this one answers at once.
        h.turns.read(h.chat.last.id);
        await settled();
        await h.hear(100);
        open.complete();
        await settled();
        h.mic.opening = null;
        await h.hear(4500);
        await end(h);
        await h.hear(voiceTurnsEchoTailMs + 100);
        expect(h.mic.recording, greaterThan(0), reason: 'headphones are found as before');
      });

      test('with nobody speaking they are never asked to say it again', () async {
        for (final delay in [120, 500, 900]) {
          final h = await _smart(delay: delay);
          await h.hear(4500);
          for (final listen in [4500, 2500]) {
            await end(h);
            await h.records();
            expect(h.turns.value.problem, isNull, reason: '$delay ms, $listen ms');
            await readAgain(h, listen);
          }
          h.turns.stopReading();
          await h.records();
          expect(h.turns.value.problem, isNull, reason: '$delay ms, the button');
        }
      });

      test(
        'a pause within what they say does not let its rest in, however quiet they are',
        () async {
          for (final closure in [300, 450, 700]) {
            // As loud at the microphone as the echo: nothing tells the two apart.
            final h = await _smart(personGain: 0.02);
            await h.hear(3700);
            await h.hear(800, speaking: true);
            await end(h);
            await h.hear(closure, speaking: true);
            await h.hear(100);
            h.mic.say('delete the file');
            await h.hear(1500, speaking: true);
            await h.records();
            await h.clock.advance(5000);
            expect(h.transcribed, isEmpty, reason: '$closure ms');
            expect(h.sent, isEmpty, reason: '$closure ms');
            expect(h.turns.value.problem, VoiceTurnsProblem.transcribe, reason: '$closure ms');
          }
        },
      );

      test(
        'still speaking when the bound passes: recorded from their next pause, and asked again',
        () async {
          final h = await _smart();
          await h.hear(4500);
          h.mic.say('do not');
          await h.hear(600, speaking: true);
          await end(h);
          await h.hear(voiceTurnsSettleMostMs - 500, speaking: true);
          expect(h.turns.value.settling, isTrue);
          expect(h.turns.value.problem, isNull);
          await h.hear(1000, speaking: true);
          // The bound has passed, in the middle of what they say.
          expect(h.turns.value.settling, isTrue, reason: 'not recording yet');
          expect(h.mic.recording, 0);
          expect(h.turns.value.problem, VoiceTurnsProblem.transcribe, reason: 'what was said');
          await h.hear(4000, speaking: true);
          h.mic.say('delete them all');
          await h.hear(1500, speaking: true);
          expect(h.mic.recording, 0, reason: 'and not while they go on');
          await h.records();
          expect(h.turns.value.problem, VoiceTurnsProblem.transcribe, reason: 'the hint stays');
          await h.clock.advance(5000);
          expect(h.transcribed, isEmpty);
          expect(h.sent, isEmpty);
          await h.ask('do not delete them all');
          expect(h.sent, ['do not delete them all']);
        },
      );

      test(
        'a pause within what they say that straddles the bound does not let its rest in',
        () async {
          // The pause begins before the bound, or after it.
          for (final talked in [voiceTurnsSettleMostMs - 1200, voiceTurnsSettleMostMs + 600]) {
            final h = await _smart();
            await h.hear(4500);
            await end(h);
            h.mic.say('do not');
            await h.hear(talked, speaking: true);
            await h.hear(voiceTurnsAfreshMs - 600);
            h.mic.say('delete them all');
            await h.hear(900, speaking: true);
            await h.records();
            await h.clock.advance(5000);
            expect(h.transcribed, isEmpty, reason: '$talked ms');
            expect(h.sent, isEmpty, reason: '$talked ms');
            expect(h.turns.value.problem, VoiceTurnsProblem.transcribe, reason: '$talked ms');
          }
        },
      );

      test(
        'a sound with no voice in it, after what they said, holds nothing up past the bound',
        () async {
          final h = await _smart();
          await h.hear(4500);
          await end(h);
          await h.hear(voiceTurnsSettleMostMs - 500, speaking: true);
          await h.hear(1000, speaking: true);
          expect(h.mic.recording, 0, reason: 'a voice is under way');
          await h.hear(voiceTurnsAfreshMs + 100, speaking: true, tone: false);
          expect(h.turns.value.settling, isFalse);
          expect(h.mic.recording, greaterThan(0));
        },
      );

      for (final (switched, delay) in [(7240, 150), (7240, 900), (7240, 1200), (6600, 500)]) {
        test('a loudspeaker taken up at ${switched}ms, $delay ms late: the last words are not '
            'taken', () async {
          // Six seconds, a pause, and a few last words.
          final last = silence(7.9)
            ..setAll(0, speech(6, 11, -18))
            ..setAll((7.3 * echoRate).round(), speech(0.6, 12, -18));
          final h = await _smart(
            reading: last,
            echoGate: VoiceTurnsEchoGateOptions(
              decodeReference: (_) => (samples: last, sampleRate: echoRate),
            ),
          );
          h.echoGain = 0;
          for (var i = 0; i < 2; i++) {
            await h.hear(8000);
            await h.sound.end();
          }
          await h.hear(switched);
          // Nothing came back so far; from here a loudspeaker does, and no change is reported.
          h.echoGain = 1;
          h.delay = delay;
          await h.hear(7900 - switched);
          await end(h);
          await h.hear(6000);
          await h.clock.advance(5000);
          await settled();
          expect(h.transcribed, isEmpty);
          expect(h.sent, isEmpty);
          expect(h.turns.value.settling, isFalse);
        });
      }

      test('after a reading it never records sooner than with `off`, whatever was shown', () async {
        final h = await _smart(echoTailMs: 1000);
        h.echoGain = 0;
        for (var i = 0; i < 3; i++) {
          await h.hear(3500);
          if (i < 2) await h.sound.end();
        }
        await h.sound.end();
        expect(h.status, VoiceTurnsStatus.listening);
        await h.hear(900);
        expect(h.mic.recording, 0);
        expect(h.turns.value.settling, isTrue);
        await h.hear(200);
        expect(h.mic.recording, greaterThan(0), reason: '`off` would have been recording');
      });

      /// How long after the reading's end it records, from the moment the sound is over.
      Future<int> recordsAfter(_Smart h) async {
        var t = 0;
        for (; h.mic.recording == 0 && t < 10000; t += 20) {
          await h.hear(20);
        }
        return t;
      }

      Future<void> Function() taking(_Smart h, int ms) => () {
        final done = Completer<void>();
        h.clock.setTimer(done.complete, ms);
        return done.future;
      };

      test(
        'it never records sooner after a reading than `off`, however slow the microphone is',
        () async {
          // Headphones: the gate itself has nothing to wait for.
          for (final slow in [0, 100, 400]) {
            // What `off` does: it closes the microphone over the reading, waits out the tail, and
            // then opens it.
            final off = _Setup();
            off.mic.reopen = () {
              final done = Completer<void>();
              off.clock.setTimer(done.complete, slow);
              return done.future;
            };
            await off.start();
            await off.toReading();
            await off.listenOut();
            var offAfter = 0;
            for (; off.mic.recording == 0 && offAfter < 10000; offAfter += 20) {
              await off.clock.advance(20);
              off.mic.frame(const VoiceFrame(speech: false, ms: 20));
            }
            final h = await _smart(from: double.infinity);
            h.mic.reopen = taking(h, slow);
            // (Opened once more: how long it takes is measured each time.)
            h.turns.pause();
            h.turns.resume();
            await h.hear(1000);
            h.turns.read(h.chat.last.id);
            await h.hear(4500);
            await end(h);
            final auto = await recordsAfter(h);
            expect(auto, greaterThanOrEqualTo(offAfter), reason: '$slow ms to open');
            // (A microphone that gives silence while paused has `off` roll a recording before it is
            // open again.)
            if (!silent) {
              expect(auto, lessThanOrEqualTo(offAfter + 100), reason: '$slow ms to open');
            }
          }
        },
      );

      test(
        'an answer read aloud before the microphone was ever closed is no sooner either',
        () async {
          final h = await _smart(from: double.infinity);
          h.turns.stop();
          h.mic.reopen = taking(h, 300);
          h.chat.running = false;
          h.chat.list = [
            {'id': 'a1', 'role': 'assistant', 'content': _answer, 'pending': false},
          ];
          h.chat.poke();
          await h.turns.start();
          await h.hear(600);
          h.turns.read('a1');
          await h.hear(5000);
          expect(h.status, VoiceTurnsStatus.reading);
          await end(h);
          expect(await recordsAfter(h), greaterThanOrEqualTo(voiceTurnsEchoTailMs + 300));
        },
      );

      // ── a late loudspeaker ──

      for (final delay in [1200, 1500, 1800]) {
        test(
          'after a pause of the reading the delay is not trusted: a loudspeaker $delay ms late',
          () async {
            // Six seconds, a pause, and a few last words.
            final last = silence(7.9)
              ..setAll(0, speech(6, 11, -18))
              ..setAll((7.3 * echoRate).round(), speech(0.6, 12, -18));
            final h = await _smart(
              reading: last,
              delay: 150,
              echoGate: VoiceTurnsEchoGateOptions(
                decodeReference: (_) => (samples: last, sampleRate: echoRate),
              ),
            );
            for (var i = 0; i < 2; i++) {
              await h.hear(8000);
              await h.sound.end();
            }
            await h.hear(6600);
            // In the pause the sound goes to another loudspeaker, and no change is reported.
            h.delay = delay;
            h.since = h.steps;
            await h.hear(1300);
            expect(h.status, VoiceTurnsStatus.reading);
            await end(h);
            await h.hear(6000);
            await h.clock.advance(5000);
            await settled();
            expect(h.transcribed, isEmpty);
            expect(h.sent, isEmpty);
            expect(h.turns.value.settling, isFalse);
          },
        );
      }

      test('a very short answer’s own late echo is not taken for the person', () async {
        for (final delay in [500, 700, 900, 1200, 1500, 2000, 2400]) {
          for (final listen in [600, 900, 1300]) {
            final h = await _smart(delay: delay);
            await h.hear(listen - 200);
            await end(h);
            await h.records();
            expect(h.turns.value.problem, isNull, reason: '$delay ms, $listen ms read');
          }
        }
      });

      /// A reading heard out, over a loudspeaker.
      Future<_Smart> readOut() async {
        final h = await _smart();
        await h.hear(4500);
        await end(h);
        return h;
      }

      test('short sounds now and then after a reading do not keep it from listening', () async {
        final h = await readOut();
        for (var i = 0; i < 4; i++) {
          await h.hear(80, speaking: true);
          await h.hear(1420);
        }
        expect(h.turns.value.settling, isFalse);
        expect(h.mic.recording, greaterThan(0), reason: 'recording');
        expect(h.turns.value.problem, isNull, reason: 'nobody spoke');
        await h.ask('and what about December');
        expect(h.sent, ['and what about December']);
      });

      test('where the long quiet never comes, a phrase’s pause will do at twice the bound', () async {
        final h = await readOut();
        // A sound with a tone, often enough that no long quiet comes.
        Future<void> blips(int ms) async {
          for (var t = 0; t < ms; t += 1500) {
            await h.hear(260, speaking: true);
            await h.hear(1240);
          }
        }

        await blips(2 * voiceTurnsSettleMostMs - 1500);
        expect(h.turns.value.settling, isTrue);
        expect(h.mic.recording, 0);
        // Past twice the bound, with the same sounds going on: a pause that would end a phrase will
        // do.
        for (var t = 0; h.mic.recording == 0 && t < 3000; t += 20) {
          await h.hear(20, speaking: t % 1500 < 260);
        }
        expect(h.turns.value.settling, isFalse);
        expect(h.mic.recording, greaterThan(0), reason: 'recording: “Listening” is true');
        expect(h.turns.value.problem, VoiceTurnsProblem.transcribe, reason: 'not kept');
      });

      test(
        'noise with no voice in it that does not stop: recorded at the bound, no hint',
        () async {
          final h = await readOut();
          await h.hear(voiceTurnsSettleMostMs + 200, speaking: true, tone: false);
          expect(h.turns.value.settling, isFalse);
          expect(h.mic.recording, greaterThan(0));
          expect(h.turns.value.problem, isNull, reason: 'nobody spoke');
        },
      );

      test('knocks with no voice in them are not something they said', () async {
        final h = await _smart();
        await h.hear(3000);
        for (var i = 0; i < 4; i++) {
          await h.hear(120, speaking: true, tone: false);
          await h.hear(100);
        }
        await end(h);
        for (var i = 0; i < 3; i++) {
          await h.hear(300, speaking: true, tone: false);
          await h.hear(300);
        }
        await h.hear(3000);
        expect(h.turns.value.settling, isFalse);
        expect(h.turns.value.problem, isNull);
      });

      test('brief sounds far apart at the end of a reading do not add up', () async {
        final h = await _smart();
        await h.hear(2000);
        for (var i = 0; i < 4; i++) {
          await h.hear(80, speaking: true);
          await h.hear(900);
        }
        await h.hear(80, speaking: true);
        await end(h);
        await h.records();
        expect(h.turns.value.problem, isNull);
      });

      test('a yes right after a reading was cut for an approval is asked for again', () async {
        final h = await _smart();
        await h.hear(2500);
        h.chat.running = true;
        h.chat.poke();
        await h.hear(300);
        h.chat.ask('a1');
        await settled();
        expect(h.status, VoiceTurnsStatus.asking);
        await h.hear(100);
        await h.hear(300, speaking: true);
        h.mic.say('yes');
        await h.hear(100, speaking: true);
        await h.hear(4000);
        expect(h.chat.approved, isEmpty, reason: 'it could not be told from the reading');
        expect(h.turns.value.problem, VoiceTurnsProblem.transcribe, reason: 'say it again');
        await h.ask('yes');
        expect(h.chat.approved.map((a) => a.$1), ['a1']);
      });

      test('an opening let go of is not waited for: the next one hears the room again', () async {
        final h = await _smart();
        h.turns.pause();
        // Asked for and never given, then let go; the one after it is given.
        h.mic.opening = Completer<void>().future;
        h.turns.resume();
        await settled();
        h.turns.pause();
        h.mic.opening = null;
        h.turns.resume();
        await h.hear(3000);
        h.turns.read(h.chat.last.id);
        await settled();
        await h.hear(2500);
        expect(h.status, VoiceTurnsStatus.reading);
        await h.stopIt();
      });

      test('paused in a reading for longer than the bound, nothing said: no hint', () async {
        final h = await _smart();
        await h.hear(2500);
        h.turns.pause();
        await h.hear(voiceTurnsSettleMostMs + 2000);
        h.turns.resume();
        await h.hear(5000);
        expect(h.status, VoiceTurnsStatus.listening);
        expect(h.mic.recording, greaterThan(0));
        expect(h.turns.value.problem, isNull);
      });

      test('a task that cut a reading and worked long, nothing said: no hint', () async {
        final h = await _smart();
        await h.hear(2500);
        h.chat.running = true;
        h.chat.poke();
        await h.hear(voiceTurnsSettleMostMs + 2000);
        h.chat.running = false;
        h.chat.poke();
        await h.hear(5000);
        expect(h.status, VoiceTurnsStatus.listening);
        expect(h.mic.recording, greaterThan(0));
        expect(h.turns.value.problem, isNull);
      });

      test(
        'what a recognizer of the host’s makes of the reading is never shown as theirs',
        () async {
          final h = await _smart();
          await h.hear(2500);
          h.mic.partial('North sold');
          await end(h);
          await h.records();
          await h.hear(300, speaking: true);
          // It comes on, late.
          h.mic.partial('north sold the most');
          expect(h.turns.value.words, '');
          h.mic.partial('and what about');
          expect(h.turns.value.words, 'and what about');
          // Their own words may begin as the reading did, once others have come between.
          h.mic.partial('north sold less in June');
          expect(h.turns.value.words, 'north sold less in June');
        },
      );

      test('a player that is stuck shows nothing of the echo', () async {
        final h = await _smart(from: double.infinity, stuckFrom: 900);
        await h.hear(5000);
        await end(h);
        await h.hear(1500);
        expect(h.turns.value.settling, isTrue);
        await h.records();
      });
    });
  }

  group('a microphone that does not answer', () {
    for (final bargeIn in [VoiceTurnsBargeIn.confirmed, VoiceTurnsBargeIn.instant]) {
      test('${bargeIn.name}: an opening still waited for holds up no later reading', () async {
        final h = await _on(bargeIn: bargeIn);
        await h.toReading();
        h.turns.pause();
        // Resumed, the microphone is asked for and does not come: the answer is played again.
        h.mic.opening = Completer<void>().future;
        h.turns.resume();
        await settled();
        h.turns.read(h.chat.last.id);
        await settled();
        await h.feed(false, 200);
        expect(h.status, VoiceTurnsStatus.reading);
        expect(h.sound.playing, isTrue, reason: 'it sounds');
      });
    }

    test('an opening let go of holds up nothing that comes after it', () async {
      final h = await _on(bargeIn: VoiceTurnsBargeIn.confirmed);
      await h.toReading();
      h.turns.pause();
      h.mic.opening = Completer<void>().future;
      h.turns.resume();
      await settled();
      // Closed again, and the next opening answers.
      h.turns.pause();
      h.mic.opening = null;
      h.turns.resume();
      await settled();
      h.turns.read(h.chat.last.id);
      await settled();
      await h.feed(false, 200);
      expect(h.sound.playing, isTrue);
      expect(h.mic.paused, isFalse);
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

  group('where a voice cannot be heard over a reading', () {
    for (final bargeIn in [
      VoiceTurnsBargeIn.confirmed,
      VoiceTurnsBargeIn.instant,
      VoiceTurnsBargeIn.auto,
    ]) {
      test('${bargeIn.name}: the host says so - the microphone is closed over the reading, '
          'and it is said', () async {
        var blocked = true;
        final h = _Setup(bargeIn: bargeIn, bargeInBlocked: () => blocked);
        await h.start();
        await h.toReading();
        expect(h.mic.paused, isTrue, reason: 'closed over it');
        expect(h.turns.value.bargeInUnavailable, VoiceTurnsBargeInUnavailable.speaker);
        expect(h.turns.value.bargeIn, isNull);
        // What is heard all the same (a microphone that went on) stops nothing and is not sent.
        h.mic.paused = false;
        await h.say('stop, send this');
        expect(h.status, VoiceTurnsStatus.reading);
        await h.clock.advance(3000);
        expect(h.chat.runs, hasLength(1), reason: 'nothing of it was sent');
        h.mic.paused = true;
        // Asked as each reading begins: headphones on, and the next one hears the person again.
        await h.listenOut();
        expect(h.turns.value.settling, isFalse, reason: 'as with off: nothing is waited for');
        await h.clock.advance(1000);
        await h.feed(false, 200);
        blocked = false;
        h.turns.read(h.chat.last.id);
        await settled();
        expect(h.status, VoiceTurnsStatus.reading);
        expect(h.turns.value.bargeInUnavailable, isNot(VoiceTurnsBargeInUnavailable.speaker));
        if (bargeIn != VoiceTurnsBargeIn.auto) expect(h.turns.value.bargeIn, bargeIn);
      });
    }

    for (final bargeIn in [VoiceTurnsBargeIn.confirmed, VoiceTurnsBargeIn.instant]) {
      test(
        '${bargeIn.name}: blocked in the middle of a reading - the microphone is closed at once, '
        'and what was heard over it is not taken',
        () async {
          var blocked = false;
          final h = _Setup(bargeIn: bargeIn, bargeInBlocked: () => blocked);
          await h.start();
          await h.toReading();
          h.turns.reviewBargeIn();
          expect(h.turns.value.bargeIn, bargeIn, reason: 'nothing said against it');
          // Words still being written down when the host finds out.
          h.holds['send this'] = Completer<void>();
          await h.say('send this');
          blocked = true;
          h.turns.reviewBargeIn();
          // "instant" has stopped the reading by then; "confirmed" goes on, closed over from here.
          expect(h.mic.paused, bargeIn == VoiceTurnsBargeIn.confirmed);
          expect(h.turns.value.bargeInUnavailable, VoiceTurnsBargeInUnavailable.speaker);
          expect(h.turns.value.bargeIn, isNull);
          h.holds['send this']!.complete();
          await settled();
          await h.clock.advance(3000);
          expect(h.chat.runs, hasLength(1), reason: 'nothing of it was sent');
          if (bargeIn == VoiceTurnsBargeIn.confirmed) expect(h.status, VoiceTurnsStatus.reading);
        },
      );
    }

    test('auto with samples to compare: blocked, it is as with off - no gate, nothing waited '
        'for', () async {
      final h = await _smart(bargeInBlocked: () => true);
      expect(h.turns.value.bargeInUnavailable, VoiceTurnsBargeInUnavailable.speaker);
      await h.hear(2000);
      expect(h.status, VoiceTurnsStatus.reading);
      await h.sound.end();
      await settled();
      expect(h.turns.value.settling, isFalse);
    });

    test('off: the host’s word changes nothing, and nothing is said', () async {
      final h = _Setup(bargeInBlocked: () => true);
      await h.start();
      await h.toReading();
      expect(h.turns.value.bargeInUnavailable, isNull);
    });

    test('auto: an echo louder than the reference itself is learned, and a louder voice stops '
        'it', () async {
      final h = await _smart(echoGain: 30, personGain: 100);
      await h.hear(2000);
      expect(h.status, VoiceTurnsStatus.reading, reason: 'its own echo stops nothing');
      await h.stopIt();
    });
  });
}
