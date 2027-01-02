// The transport over Google's Live API: one model hears, thinks and speaks - a port of
// agent-web-ui's `voice/gemini-live-transport.ts`. The app connects straight to Google with the
// host's credential.
//
// The model answers whatever it hears, at once, and cannot be told to wait. So what it says to an
// utterance is kept until the session gives that utterance to `respond`, and thrown away when it
// does not (the reply to a question for approval) - its function calls too. Only what it says on
// its own account, the result of a function, needs no `respond`.

import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortController, AbortSignal;

import '../speak.dart' show FadingSound, SynthesizeSpeech, voiceFadeOutMs;
import 'approvals.dart';
import 'clock.dart';
import 'cut_note.dart';
import 'gemini_live_audio.dart';
import 'gemini_live_connection.dart';
import 'gemini_live_reader.dart';
import 'gemini_live_socket.dart';
import 'opening.dart';
import 'transport.dart';

/// What the model does with a function's result when it comes.
enum GeminiLiveScheduling {
  /// Tells it once it has finished what it is saying (the default).
  whenIdle('WHEN_IDLE'),

  /// Stops and tells it at once.
  interrupt('INTERRUPT'),

  /// Keeps it for later and says nothing.
  silent('SILENT');

  const GeminiLiveScheduling(this.wire);
  final String wire;
}

enum GeminiLiveBehavior {
  /// The model goes on talking while the function runs.
  nonBlocking('NON_BLOCKING'),

  /// It waits for the result, and takes the call back when it is spoken over.
  blocking('BLOCKING');

  const GeminiLiveBehavior(this.wire);
  final String wire;
}

/// Above `minimal` functions never block and scheduling is not supported.
enum GeminiLiveThinking { minimal, low, medium, high }

class GeminiLiveFunction {
  const GeminiLiveFunction({
    required this.name,
    this.description,
    this.parameters,
    this.behavior = GeminiLiveBehavior.nonBlocking,
    this.scheduling = GeminiLiveScheduling.whenIdle,
    this.schedulingOf,
  });
  final String name;
  final String? description;

  /// The arguments as an OpenAPI schema of Google's (`{'type': 'OBJECT', 'properties': ...}`).
  final Map<String, Object?>? parameters;
  final GeminiLiveBehavior behavior;

  /// For a [GeminiLiveBehavior.nonBlocking] function.
  final GeminiLiveScheduling scheduling;

  /// Chooses the [scheduling] by the result.
  final GeminiLiveScheduling Function(Object? output)? schedulingOf;
}

enum GeminiLiveSensitivity { low, high }

/// Google's own turn detection; what is left out is the model's default.
class GeminiLiveTurnDetection {
  const GeminiLiveTurnDetection({
    this.startSensitivity,
    this.endSensitivity,
    this.silenceMs,
    this.prefixMs,
  });

  /// How easily a sound counts as speech.
  final GeminiLiveSensitivity? startSensitivity;

  /// How soon a pause ends the turn.
  final GeminiLiveSensitivity? endSensitivity;

  /// The pause that ends a turn.
  final int? silenceMs;

  /// How much sound from before the speech was noticed belongs to it (default 300).
  final int? prefixMs;
}

const geminiLiveModel = 'gemini-live-1';

/// Samples in a ms, of the microphone and of the model's voice.
const _in = geminiLiveInputRate ~/ 1000;
const _out = geminiLiveOutputRate ~/ 1000;
const _prefixMs = 300;

/// Samples a written character takes, about.
const _character = 70 * _out;

/// The words of an utterance come with its end; without them by then there are none.
const _wordsMs = 3000;

/// An answer that has not begun by then never will.
const _answerMs = 20000;

/// More words may come after the end of an utterance: Google promises no order. Waited for until
/// the model answers - and, while a question for approval is open, this long whatever it does.
const _tailMs = 300;
const _approvalTailMs = 800;

/// Words that come this soon after an utterance may still be its last ones.
const _lateMs = 1500;

/// The same for what was said since a question for approval began: a wrong "yes" is worse.
const _approvalLateMs = 5000;

/// For a model that tells when speech begins, words without that are the last utterance's.
const _restMs = 10000;

/// Google does not always tell that the model has finished: silent for this long, it has.
const _idleMs = 10000;

/// No sound for this long: the agent is not heard any more, though more may come.
const _drainedMs = 300;

/// Held up, the voice stops at its next pause within this.
const _pauseWithinMs = 2000;

/// Speech kept while the connection is made anew.
const _keepAudioMs = 15000;
const _reconnectMs = [0, 500, 1000, 2000, 4000];

/// A connection that held this long was a good one.
const _stableMs = 10000;

/// Before the announced end of the connection.
const _leaveEarlyMs = 5000;

/// Sound in the order it is said.
class _Clip {
  _Clip(this.onHeard);
  final pcm = <Int16List>[];
  var samples = 0;

  /// Heard before it was held up.
  var heard = 0;

  /// No more will come.
  var complete = false;
  void Function()? onStart;

  /// Heard to its end.
  final void Function() onHeard;
}

class _Playing {
  _Playing(this.clip) : base = clip.heard;
  final _Clip clip;

  /// How many samples into it the playback began.
  final int base;
  int? pauseFrom;
}

typedef _Call = ({String id, String name, Object? args});

/// What the model says between two silences of its own; the session's turn once [told].
class _Turn {
  _Turn(this.id);
  final String id;
  late final _Clip clip;

  /// Its words, each with the sample its sound begins at.
  final words = <({String text, int at})>[];
  final calls = <_Call>[];

  /// The session knows of it: it answers something the session gave to the agent.
  var told = false;

  /// The model speaks on its own account: nobody asked for it.
  var own = false;

  /// What it calls is refused: it may answer words that were not said to it.
  var noCalls = false;

  /// A call was refused before the words it answers were known.
  var refused = false;

  /// It may be of a function's result.
  var owed = false;

  /// The model has begun it.
  var begun = false;

  /// Google stopped it.
  var cut = false;
  var over = false;
  void Function()? stopWaiting;
}

class _Saying {
  _Saying(this.text);
  final String text;
  late final _Clip clip;
  late void Function(bool completed) settle;
}

class _Utterance {
  _Utterance({
    required this.id,
    required this.start,
    required this.doubtful,
    required this.approval,
    required this.late,
    required this.bounded,
  });
  final String id;
  var text = '';

  /// When it began, at the earliest.
  final num start;

  /// Its words may be older than its sound.
  final bool doubtful;

  /// Said while a question for approval was open.
  bool approval;

  /// Its words came after it had been given up.
  final bool late;
  var ended = false;

  /// Google tells when it ends.
  final bool bounded;
  void Function()? stopWaiting;
}

/// An utterance that is over: words that come late may be its.
class _Past {
  _Past({required this.start, required this.endedAt, required this.words, required this.approval});
  final num start;
  num endedAt;
  bool words;
  final bool approval;

  /// The model's answer to a wordless one is being said.
  var answered = false;
}

/// What the model begins to say now, unasked, answers - whenever it comes, in however many parts.
enum _Answers {
  /// An utterance the session did not give it, or a question that was called off. It is dropped.
  kept,

  /// A function's result, after such an utterance. It is said, but it may still act on what it
  /// overheard: its calls are refused.
  result,

  /// What it was given.
  free,
}

final _space = RegExp(r'\s');
final _ideograph = RegExp(r'[\u3040-\u30ff\u3400-\u9fff]');
final _notFound = RegExp('not found', caseSensitive: false);
final _leadingNumber = RegExp(r'^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?');

/// "1.5s" in ms; NaN for what begins with no number.
double _millisecondsOf(String? seconds) =>
    (double.tryParse(_leadingNumber.stringMatch(seconds ?? '')?.trim() ?? '') ?? double.nan) * 1000;

/// [text] up to the last whole word before [part] (0-1) of it.
String _wordsUpTo(String text, num part) {
  if (part >= 1) return text;
  var end = (text.length * math.max(0, part)).floor();
  while (end > 0 && !_space.hasMatch(text[end]) && !_ideograph.hasMatch(text[end - 1])) {
    end--;
  }
  return text.substring(0, end);
}

/// The sample of the first pause in the voice after [from], or of the latest moment to stop;
/// infinity while the sound that has come shows neither.
num _pauseAfter(_Clip clip, int from) {
  const window = 80 * _out;
  final last = from + _pauseWithinMs * _out;
  var at = 0;
  var quiet = 0;
  for (final pcm in clip.pcm) {
    if (at + pcm.length > from) {
      for (var i = math.max(0, from - at); i < pcm.length; i++) {
        quiet = pcm[i].abs() < 400 ? quiet + 1 : 0;
        if (quiet >= window || at + i >= last) return at + i;
      }
    }
    at += pcm.length;
  }
  return double.infinity;
}

/// Google's Live API (`createGeminiLiveTransport`). One microphone, one model: hearing, thinking
/// and speaking.
class GeminiLiveTransport extends VoiceTransport implements VoiceAnnouncer, VoiceLanguageAware {
  GeminiLiveTransport({
    required this.credentials,
    required this.lang,
    this.langNow,
    required this.createAudio,
    this.model = geminiLiveModel,
    this.voice,
    this.instructions,
    List<GeminiLiveFunction> functions = const [],
    this.thinkingLevel,
    this.turnDetection = const GeminiLiveTurnDetection(),
    this.source = VoiceSource.owner,
    this.synthesize,
    this.openingGuardMs = voiceOpeningGuardMs,
    this.fadeOutMs = voiceFadeOutMs,
    this.connect = openGeminiLiveSocket,
    this.now = voiceNow,
    this.setTimer = voiceTimer,
  }) : _functions = {for (final f in functions) f.name: f},
       _prefix = math.max(0, turnDetection.prefixMs ?? _prefixMs);

  /// Your key or a token, asked for every connection (the first, each time the connection is made
  /// anew, each text said by [say] or a question for approval) and kept no longer than it takes to
  /// open it. A token must be a new one or have uses left.
  final Future<GeminiLiveCredential> Function() credentials;

  /// The conversation's language, BCP-47 with a region ("ru-RU").
  final String lang;

  /// The language of now where it may change while the conversation goes (a chat's own): asked at
  /// each connection and at [languageChanged]; null: [lang].
  final String? Function()? langNow;
  String get _lang => langNow?.call() ?? lang;

  /// The microphone and the loudspeaker: a new one for every session.
  final GeminiLiveAudio Function() createAudio;
  final String model;

  /// One of Google's prebuilt voices ("Kore"); default: the model's.
  final String? voice;

  /// The system instruction.
  final String? instructions;

  /// Default: the model's, `minimal`.
  final GeminiLiveThinking? thinkingLevel;
  final GeminiLiveTurnDetection turnDetection;

  /// Whose voice the microphone carries. [VoiceSource.other] for a sound several people speak in:
  /// then no spoken word approves anything.
  final VoiceSource source;

  /// Make the audio of [say] and of questions for approval with a text-to-speech model of yours.
  /// Without it Gemini reads them, and a question it reads otherwise than written is refused.
  final SynthesizeSpeech? synthesize;

  /// The first this many ms the assistant is heard in a conversation, its own sound cannot interrupt
  /// it: the echo canceller has not settled yet. Silence is sent in place of the microphone's sound
  /// meanwhile. 0: none.
  final num openingGuardMs;

  /// What the person speaks over dies away over this long instead of stopping mid-syllable, where
  /// the audio can ([FadingSound]); 0: at once. [VoiceTransport.interrupt] stops at once.
  final num fadeOutMs;

  /// Default: the platform's WebSocket.
  final GeminiLiveConnect connect;

  /// A monotonic clock in ms and its timers (tests).
  final num Function() now;
  final VoiceSetTimer setTimer;

  final Map<String, GeminiLiveFunction> _functions;
  final int _prefix;

  /// Speech is noticed late whatever Google is asked to look back.
  int get _datedBack => math.max(_prefixMs, _prefix);

  bool get _thinks => (thinkingLevel ?? GeminiLiveThinking.minimal) != GeminiLiveThinking.minimal;

  /// The model says nothing until it has the result.
  bool _blocks(String name) =>
      !_thinks && _functions[name]?.behavior == GeminiLiveBehavior.blocking;

  /// What the conversation and a reading of a text have in common.
  Map<String, Object?> _voiceSetup([Map<String, Object?> generation = const {}]) => {
    'model': 'models/$model',
    'generationConfig': {
      'responseModalities': ['AUDIO'],
      'speechConfig': {
        'languageCode': _lang,
        if (voice case final voice? when voice.isNotEmpty)
          'voiceConfig': {
            'prebuiltVoiceConfig': {'voiceName': voice},
          },
      },
      ...generation,
    },
    'outputAudioTranscription': const <String, Object?>{},
  };

  Map<String, Object?> _setupOf(String? handle) {
    final GeminiLiveTurnDetection(:startSensitivity, :endSensitivity, :silenceMs) = turnDetection;
    return {
      ..._voiceSetup({
        if (thinkingLevel case final level?)
          'thinkingConfig': {'thinkingLevel': level.name.toUpperCase()},
      }),
      if (instructions case final text? when text.isNotEmpty)
        'systemInstruction': {
          'parts': [
            {'text': text},
          ],
        },
      if (_functions.isNotEmpty)
        'tools': [
          {
            'functionDeclarations': [
              for (final f in _functions.values)
                {
                  'name': f.name,
                  if (f.description case final text? when text.isNotEmpty) 'description': text,
                  'parameters': ?f.parameters,
                  'behavior': (_thinks ? GeminiLiveBehavior.nonBlocking : f.behavior).wire,
                },
            ],
          },
        ],
      'inputAudioTranscription': {
        'languageCodes': [_lang],
      },
      'realtimeInputConfig': {
        'automaticActivityDetection': {
          'prefixPaddingMs': _prefix,
          if (startSensitivity != null)
            'startOfSpeechSensitivity': 'START_SENSITIVITY_${startSensitivity.name.toUpperCase()}',
          if (endSensitivity != null)
            'endOfSpeechSensitivity': 'END_SENSITIVITY_${endSensitivity.name.toUpperCase()}',
          if (silenceMs != null && silenceMs != 0) 'silenceDurationMs': silenceMs,
        },
      },
      // Without it a session ends after 15 minutes; with a handle one goes on over connections.
      // https://aistudio.google.com/docs/live-api/session-management
      'contextWindowCompression': {'slidingWindow': const <String, Object?>{}},
      'sessionResumption': {'handle': ?handle},
    };
  }

  _Listening? _session;
  _Listening get _running => _session ?? (throw StateError('The voice transport is not open'));

  @override
  Future<void> open(VoiceTransportHandlers handlers, {num? echoGuardMs}) async {
    if (_session != null) throw StateError('The voice transport is already open');
    final mine = _session = _Listening(this, handlers);
    try {
      await mine.open();
    } catch (_) {
      mine.close();
      if (_session == mine) _session = null;
      rethrow;
    }
  }

  @override
  void close() {
    final old = _session;
    _session = null;
    old?.close();
  }

  @override
  void respond({String? id, required String text, required VoiceSource source}) =>
      _running.respond(id, text);

  @override
  Future<SpokenText> say(String text) => _running.sayText(text, question: false);

  @override
  String? announce(String note) => _session?.announce(note);

  @override
  void note(String text) => _session?.note(text);

  @override
  Future<SpokenText> ask(
    String text, {
    required AbortSignal signal,
    required void Function() onStart,
  }) => _running.sayText(text, question: true, signal: signal, onStart: onStart);

  @override
  void hold(bool on) => _session?.hold(on);

  @override
  void interrupt() => _session?.interrupt();

  @override
  void languageChanged() => _session?.languageChanged();

  @override
  void sendFunctionResult(String id, Object? output) => _session?.sendFunctionResult(id, output);
}

/// One session of the transport (`listen`).
class _Listening {
  _Listening(this.o, this.handlers)
    : audio = o.createAudio(),
      recent = [
        _Past(start: o.now(), endedAt: double.negativeInfinity, words: true, approval: false),
      ];

  final GeminiLiveTransport o;
  final VoiceTransportHandlers handlers;
  final GeminiLiveAudio audio;
  late final deps = LiveConnectionDeps(
    credentials: o.credentials,
    connect: o.connect,
    setTimer: timer,
  );
  num now() => o.now();
  var closed = false;
  var ids = 0;
  final timers = <void Function()>{};

  /// A timer that [close] takes with it.
  void Function() timer(void Function() run, num ms) {
    late final void Function() stop;
    late final void Function() cancel;
    cancel = () {
      timers.remove(cancel);
      stop();
    };
    stop = o.setTimer(() {
      timers.remove(cancel);
      run();
    }, ms);
    timers.add(cancel);
    return cancel;
  }

  // ── the sound ──

  /// The clip being played.
  _Playing? playing;
  var speaking = false;
  void Function()? stopTick;
  var held = false;

  /// The session's turns, in the order they are said.
  var turns = <_Turn>[];
  var sayings = <_Saying>[];
  var questions = <_Saying>[];

  /// What plays now is a question for approval: nobody speaks over it.
  bool get asking => questions.any((q) => q.clip == playing?.clip);

  void setSpeaking(bool on) {
    if (speaking == on) return;
    speaking = on;
    handlers.onAgentSpeech(on);
  }

  int heardOf(_Clip clip) {
    final p = playing;
    return p != null && p.clip == clip
        ? math.min(clip.samples, p.base + (audio.playedMs() * _out).round())
        : clip.heard;
  }

  /// Something of the assistant's comes out of the loudspeaker now.
  bool get sounding {
    final p = playing;
    return p != null && heardOf(p.clip) < p.clip.samples;
  }

  /// Something that may be spoken over is being heard right now.
  bool get audible => sounding && !asking;
  late final openingGuard = OpeningGuard(o.openingGuardMs);

  /// What was halted still dies away: this ends its count.
  void Function()? fading;

  /// Stop what plays, to go on from there or not at all. With [fadeMs] what sounds dies away over
  /// that long, where the audio can do it.
  void halt([num fadeMs = 0]) {
    final p = playing;
    if (p == null) return;
    stopTick?.call();
    p.clip.heard = heardOf(p.clip);
    playing = null;
    final Object sound = audio;
    if (!(fadeMs > 0 && p.clip.heard < p.clip.samples && sound is FadingSound)) {
      return audio.silence();
    }
    if (sound.fadeOut(fadeMs) == null) return audio.silence();
    fading?.call();
    final cancel = timer(() => fading = null, fadeMs);
    fading = () {
      cancel();
      fading = null;
    };
  }

  void start(_Clip clip) {
    playing = _Playing(clip);
    setSpeaking(true);
    final begin = clip.onStart;
    clip.onStart = null;
    begin?.call();
    // A listener may have stopped it.
    if (playing?.clip != clip) return;
    var at = 0;
    for (final pcm in clip.pcm) {
      if (at + pcm.length > clip.heard) {
        audio.play(Int16List.sublistView(pcm, math.max(0, clip.heard - at)));
      }
      at += pcm.length;
    }
    tick();
  }

  /// Look at the clip that plays again when something is due.
  void tick() {
    stopTick?.call();
    stopTick = null;
    final p = playing;
    if (p == null) return;
    final clip = p.clip;
    final pauseFrom = p.pauseFrom;
    final heard = heardOf(clip);
    final pauseAt = pauseFrom == null ? double.infinity : _pauseAfter(clip, pauseFrom);
    if (heard >= pauseAt || (pauseFrom != null && heard >= clip.samples && !clip.complete)) {
      halt();
      return pump();
    }
    final left = (math.min(clip.samples, pauseAt) - heard) / _out;
    if (left > 0) {
      stopTick = timer(tick, math.max(5, left.ceil()));
    } else if (clip.complete) {
      halt();
      clip.onHeard();
      pump();
    } else {
      stopTick = timer(() => setSpeaking(false), _drainedMs);
    }
  }

  void push(_Clip clip, Int16List pcm) {
    clip.pcm.add(pcm);
    clip.samples += pcm.length;
    if (playing?.clip != clip) return pump();
    audio.play(pcm);
    setSpeaking(true);
    tick();
  }

  void complete(_Clip clip) {
    if (clip.complete) return;
    clip.complete = true;
    if (playing?.clip == clip) {
      tick();
    } else {
      pump();
    }
  }

  /// Say what may be said next.
  void pump() {
    if (closed || playing != null) return;
    // Never over the person.
    if (utterance?.ended ?? true) {
      final _Clip? next;
      if (questions.isNotEmpty) {
        next = questions.first.clip;
      } else if (held) {
        next = null;
      } else if (turns.isNotEmpty) {
        next = turns.first.clip;
      } else {
        next = sayings.firstOrNull?.clip;
      }
      if (next != null && next.samples > next.heard) return start(next);
    }
    setSpeaking(false);
  }

  // ── answers ──

  /// What the model is saying now.
  _Turn? current;
  var answers = _Answers.free;

  /// A result was sent that the model has not spoken of.
  var owed = false;
  num owedAt = 0;

  /// The model heard a reply to a question for approval, and nothing was said to it since.
  var overheard = false;

  /// The connection was lost with a question whose words had not come. Google has heard it: it
  /// answers once resumed, without a transcript of the question and at times of the answer.
  var lostQuestion = false;

  /// Finished answers to an utterance whose words have not come: kept in case they do.
  var parked = <_Turn>[];
  void Function()? stopIdle;

  _Turn newTurn() {
    final turn = _Turn('turn-${++ids}');
    turn.clip = _Clip(() {
      endTurn(turn, turn.cut);
      leaveIfQuiet();
    });
    return turn;
  }

  /// The words of a turn the session knows of, as far as they have come.
  void showWords(_Turn turn) {
    if (!turn.told || turn.over || turn.words.isEmpty) return;
    handlers.onTurnText(turn.id, turn.words.map((w) => w.text).join());
  }

  /// From here on it is the session's.
  void tell(_Turn turn) {
    turn.told = true;
    turns.add(turn);
    handlers.onTurnStart(turn.id);
    showWords(turn);
    if (turn.noCalls) refuseHeld(turn);
    for (final call in _take(turn.calls)) {
      if (!turn.over) callFunction(call);
    }
    if (turn.clip.complete && turn.clip.samples == 0) endTurn(turn, turn.cut);
  }

  /// What the model says on its own account is a turn once it has words or calls something: sound
  /// without either (seen after a resumption) is nothing anybody could be told of.
  void tellOwn(_Turn turn) {
    if (!turn.own || turn.told || turn.over) return;
    tell(turn);
    pump();
  }

  String spokenOf(_Turn turn) {
    final _Turn(:words, :clip) = turn;
    final heard = heardOf(clip);
    if (clip.complete && heard >= clip.samples) return words.map((w) => w.text).join();
    final spoken = StringBuffer();
    for (final (i, (:text, :at)) in words.indexed) {
      // The sound of the last words has not all come: as long as words like these take.
      final end = i + 1 < words.length
          ? words[i + 1].at
          : clip.complete
          ? clip.samples
          : math.max(clip.samples, at + text.length * _character);
      if (heard < end) return '$spoken${_wordsUpTo(text, (heard - at) / (end - at))}';
      spoken.write(text);
    }
    return '$spoken';
  }

  /// What of these the person did not hear, as the model is told it when they stop them.
  String? unsaidOf(Iterable<_Turn> stopped) {
    // An answer that never began to sound was not stopped: the words take its place.
    if (!stopped.any((turn) => heardOf(turn.clip) > 0)) return null;
    final spoken = StringBuffer();
    final rest = <String>[];
    for (final turn in stopped) {
      if (!turn.told || turn.over) continue;
      final heard = spokenOf(turn);
      spoken.write(heard);
      rest.add(turn.words.map((w) => w.text).join().substring(heard.length));
    }
    return cutNote('$spoken', rest.join(' '));
  }

  void endTurn(_Turn turn, bool interrupted, [Object? error]) {
    if (turn.over) return;
    turn.over = true;
    turn.stopWaiting?.call();
    // Its answer may still come: it is nobody's.
    if (turn.told && !turn.begun) answers = _Answers.kept;
    refuseHeld(turn);
    if (!turn.told) return;
    final spoken = spokenOf(turn);
    turns = [...turns.where((t) => t != turn)];
    if (playing?.clip == turn.clip) halt();
    handlers.onTurnEnd(
      VoiceTurn(
        id: turn.id,
        text: turn.words.map((w) => w.text).join(),
        spoken: spoken,
        interrupted: interrupted,
        error: error,
      ),
    );
  }

  void endSaying(_Saying saying, bool completed) {
    sayings = [...sayings.where((s) => s != saying)];
    questions = [...questions.where((s) => s != saying)];
    if (playing?.clip == saying.clip) halt();
    saying.settle(completed);
  }

  void dropParked() {
    for (final turn in _take(parked)) {
      endTurn(turn, true);
    }
  }

  /// Everything that may be spoken over: over.
  void drop() {
    dropParked();
    // The rest of it may still come.
    if (current != null || lostQuestion) answers = _Answers.kept;
    lostQuestion = false;
    for (final turn in List.of(turns)) {
      endTurn(turn, true);
    }
    for (final saying in List.of(sayings)) {
      endSaying(saying, false);
    }
    if (current case final turn? when !turn.told) endTurn(turn, true);
  }

  /// What the model says now, begun with its first sign.
  _Turn speech() {
    if (current case final turn?) return turn;
    final asked = turns.where((t) => !t.begun).firstOrNull;
    final turn = current = asked ?? newTurn();
    if (asked == null) {
      turn.own = utterance == null && answers != _Answers.kept;
      turn.noCalls = answers == _Answers.result;
      turn.owed = owed;
      // An answer before the words it answers: they are not a new request when they come.
      if (turn.own && !owed && !bounds) lastSaid.endedAt = now();
    }
    owed = false;
    turn.begun = true;
    turn.stopWaiting?.call();
    if (lostQuestion && turn.own) tell(turn);
    lostQuestion = false;
    final u = utterance;
    // A model that does not tell when they stopped has begun to answer: they have.
    if (u != null && (!u.bounded || (u.ended && u.text.trim().isNotEmpty && !held))) {
      finishUtterance();
    }
    return turn;
  }

  void finishSpeech(bool cut) {
    final turn = current;
    if (turn == null) return;
    current = null;
    stopIdle?.call();
    turn.cut = turn.cut || cut;
    if (!turn.told) {
      // Nobody asked for it.
      if (!cut && !turn.over && !turn.own && (utterance != null || wasNoise)) {
        turn.clip.complete = true;
        parked.add(turn);
      } else {
        endTurn(turn, true);
      }
    } else if (!turn.over) {
      if (turn.clip.samples == 0) {
        endTurn(turn, turn.cut);
      } else {
        complete(turn.clip);
      }
    }
    sendNotes();
    leaveIfQuiet();
  }

  /// The model gave a sign: another is due, unless it waits for a result.
  void awaitMore() {
    stopIdle?.call();
    if (current == null) return;
    stopIdle = timer(() {
      if (called.values.any(o._blocks)) return awaitMore();
      finishSpeech(false);
      pump();
    }, _idleMs);
  }

  /// Google stopped what it was saying.
  void cutSpeech() {
    final byResult = resultInterrupts;
    resultInterrupts = false;
    final turn = current;
    final heard = !held && turn != null && playing?.clip == turn.clip && audible;
    // A function's result stops it without anybody speaking: nothing to be gentle with.
    if (heard && !byResult) halt(o.fadeOutMs);
    final about = heard && !byResult ? unsaidOf([turn]) : null;
    // What has come of a held answer is still to be said.
    if (heard) endTurn(turn, true);
    finishSpeech(true);
    if (about != null) note(about);
    pump();
    if (heard && !byResult && !closed) handlers.onBargeIn();
  }

  // ── functions ──

  final called = <String, String>{};

  /// A result was sent that stops what the model says: that is no barge-in.
  var resultInterrupts = false;

  void callFunction(_Call call) {
    called[call.id] = call.name;
    handlers.onFunctionCall(id: call.id, name: call.name, arguments: call.args);
  }

  void respondTo(String id, String name, Object? response, GeminiLiveScheduling scheduling) {
    send({
      'toolResponse': {
        'functionResponses': [
          {
            'id': id,
            'name': name,
            // It must be an object:
            // https://ai.google.dev/api/generate-content#FunctionResponse
            'response': response is Map ? response : {'result': response},
            if (!o._thinks && !o._blocks(name)) 'scheduling': scheduling.wire,
          },
        ],
      },
    });
  }

  void refuse(String id, String name) => respondTo(id, name, {
    'error': 'Not run: this was not said to the assistant.',
  }, GeminiLiveScheduling.silent);

  /// At once: a model whose function blocks says nothing until then.
  void refuseHeld(_Turn turn) {
    if (turn.calls.isNotEmpty) turn.refused = true;
    for (final call in _take(turn.calls)) {
      refuse(call.id, call.name);
    }
  }

  // ── the person ──

  _Utterance? utterance;

  /// The last thing they said: the model has heard it, [respond] need not send it.
  _Utterance? said;

  /// The utterances before, the last one last: words that come late may be theirs.
  List<_Past> recent;
  _Past get lastSaid => recent.last;

  /// The last thing heard was a sound without words, and no reply to a question for approval.
  bool get wasNoise => !lastSaid.words && !lastSaid.approval;

  /// The model tells when speech begins.
  var bounds = false;

  /// Words that came after their utterance was given to the model, and end what waits for more.
  ({String text, void Function() stopWaiting})? rest;
  String? restId;

  /// When the question for approval that is open began to be heard.
  num? askedAt;

  /// When an utterance began whose sound was heard at [at]. Transcripts come in no promised order,
  /// and nothing says whose they are: words without an utterance, and those of one that follows
  /// others too soon or one that has no words yet, may be as old as the utterances BEFORE.
  ({num start, bool doubtful}) datedAt(num? at) {
    final last = lastSaid;
    final asked = askedAt;
    final older = recent.where(
      (u) =>
          (u == last && (at == null || !u.words)) ||
          (at ?? now()) - u.endedAt <
              (asked != null && u.endedAt > asked ? _approvalLateMs : _lateMs),
    );
    if (at != null && older.isEmpty) {
      // Dated to before the question, noticed after it began: the session takes it for a request,
      // and it may be a hasty reply.
      return (start: at, doubtful: asked != null && at < asked && at + o._datedBack >= asked);
    }
    final start = older.map((u) => u.start).fold<num>(at ?? double.infinity, math.min);
    // Heard after the question began, it is no request to the model either: dated to the
    // question's start it approves nothing, a "no" counts, and a "yes" has it asked again.
    return (
      start: asked != null && (at ?? now()) >= asked ? math.max(start, asked) : start,
      doubtful: true,
    );
  }

  void beginUtterance(num? at, bool bounded) {
    if (utterance != null) finishUtterance();
    sayRest();
    lostQuestion = false;
    final late = at == null && wasNoise;
    if (!late) dropParked();
    final id = 'utterance-${++ids}';
    final (:start, :doubtful) = datedAt(at);
    utterance = _Utterance(
      id: id,
      start: start,
      doubtful: doubtful,
      approval: held || (at == null && lastSaid.approval),
      late: late,
      bounded: bounded,
    );
    final agoMs = math.max(0, now() - start);
    if (current case final turn? when bounded && !turn.told) endTurn(turn, true);
    if (held) {
      // What they asked before is answered together with this, if at all.
      for (final turn in [...turns.where((t) => !t.begun)]) {
        endTurn(turn, true);
      }
      // The answer waits; so does its sound, while they speak.
      if (playing != null && !asking) halt(o.fadeOutMs);
      if (playing == null) setSpeaking(false);
      // What the model says from here on answers this, whether Google tells of the end or not.
      if (bounded || !bounds) finishSpeech(true);
      return handlers.onUtteranceStart(id: id, source: o.source, agoMs: agoMs);
    }
    final stopped = audible;
    handlers.onUtteranceStart(id: id, source: o.source, agoMs: agoMs);
    // Words of an utterance that is over: nobody speaks now.
    if (late) return;
    if (closed) return;
    if (stopped) {
      halt(o.fadeOutMs);
      final about = unsaidOf(turns);
      drop();
      if (about != null) note(about);
      pump();
      if (!closed) handlers.onBargeIn();
    } else {
      // All that came of it was heard, and only the model's silence after it was left.
      if (turns.firstOrNull case final turn?
          when turn.begun && turn.clip.samples > 0 && heardOf(turn.clip) >= turn.clip.samples) {
        endTurn(turn, false);
      }
      pump();
    }
    if (!bounded || closed) return;
    if (current case final turn?) endTurn(turn, true);
    finishSpeech(true);
  }

  void waitForWords(_Utterance u) {
    u.stopWaiting?.call();
    final ms = u.text.trim().isEmpty
        ? _wordsMs
        : held
        ? _approvalTailMs
        : current != null
        ? 0
        : _tailMs;
    if (ms > 0) {
      u.stopWaiting = timer(finishUtterance, ms);
    } else {
      finishUtterance();
    }
  }

  void endUtterance() {
    final u = utterance;
    if (u == null || u.ended) return;
    u.ended = true;
    handlers.onUtteranceEnd(u.id);
    if (utterance != u) return;
    waitForWords(u);
    pump();
  }

  /// [cut]: the connection was lost, and what it had still to bring.
  void finishUtterance({bool cut = false}) {
    final u = utterance;
    if (u == null) return;
    u.stopWaiting?.call();
    if (!u.ended) {
      u.ended = true;
      handlers.onUtteranceEnd(u.id);
    }
    if (utterance != u) return;
    utterance = null;
    final text = u.text = u.text.trim();
    recent = [
      ...recent.where((r) => now() - r.endedAt < _approvalLateMs),
      _Past(start: u.start, endedAt: now(), words: text.isNotEmpty, approval: u.approval),
    ];
    said = u;
    // Until `respond` says otherwise.
    answers = _Answers.kept;
    // Speech without words may have had some.
    handlers.onTranscript(u.id, text, incomplete: cut || text.isEmpty);
    if (closed) return;
    if (answers == _Answers.kept) {
      if (wasNoise) {
        passNoise();
      } else {
        overheard = true;
        if (current case final turn? when !turn.told) refuseHeld(turn);
        dropParked();
      }
    }
    pump();
    leaveIfQuiet();
  }

  /// The answers the session does not know of.
  List<_Turn> get untold => [...parked, if (current case final turn? when !turn.told) turn];

  /// A noise takes nothing back from what the model was given before it.
  void passNoise() {
    if (owed) answers = overheard ? _Answers.result : _Answers.free;
    for (final turn in untold) {
      if (!turn.over && (turn.owed || (turn.calls.isNotEmpty && !overheard))) {
        goOn(turn);
      } else {
        refuseHeld(turn);
      }
    }
  }

  /// The model goes on with what it was given, though a noise came between.
  void goOn(_Turn turn) {
    parked = [...parked.where((t) => t != turn)];
    turn.own = true;
    turn.noCalls = overheard;
    lastSaid.answered = true;
    tellOwn(turn);
  }

  /// Whether words without an utterance end the last one, which the model has answered or was
  /// given: then they change nothing of the answer.
  bool get isRest {
    final last = lastSaid;
    return !held &&
        (last.words || last.answered) &&
        now() - last.endedAt < (bounds ? _restMs : _lateMs);
  }

  void sayRest() {
    final r = rest;
    if (r == null) return;
    rest = null;
    r.stopWaiting();
    final last = lastSaid;
    last.endedAt = now();
    last.words = true;
    final text = r.text.trim();
    if (text.isEmpty) return;
    final id = restId = 'utterance-${++ids}';
    handlers.onUtteranceStart(id: id, source: o.source, agoMs: math.max(0, now() - last.start));
    if (!closed) handlers.onUtteranceEnd(id);
    if (!closed) handlers.onTranscript(id, text);
  }

  void hearWords(String text) {
    if (utterance == null && isRest) {
      rest?.stopWaiting();
      rest = (text: '${rest?.text ?? ''}$text', stopWaiting: timer(sayRest, _tailMs));
      return;
    }
    if (utterance == null) beginUtterance(null, false);
    final u = utterance;
    if (u == null) return;
    u.text += text;
    handlers.onPartialTranscript(u.id, u.text.trim());
    // Its sound is long over.
    if (u.late) u.ended = true;
    if (u.ended) {
      waitForWords(u);
    } else if (!u.bounded) {
      u.stopWaiting?.call();
      u.stopWaiting = timer(finishUtterance, _wordsMs);
    }
  }

  // ── the connection ──

  LiveConnection? connection;
  var live = false;

  /// There has been a connection.
  var opened = false;
  String? handle;
  var failures = 0;
  num liveSince = 0;

  /// The connection ends soon: leave it in the next quiet moment.
  var leaving = false;
  void Function()? stopLeaving;

  /// The language changed: leave it once quiet and no call of the model waits.
  var relanguage = false;

  /// The language the connection was last set up with.
  String? configured;

  /// What waits for a connection, and notes for the model that wait for its silence.
  final outbox = <Map<String, Object?>>[];
  final notes = <String>[];
  final kept = <({Int16List pcm, num at})>[];

  /// When the sound sent on this connection was heard: `endMs` of it at `at`.
  final sent = <({num endMs, num at})>[];

  /// How much was sent on the connections before it.
  num sentBefore = 0;
  Completer<void>? opening;

  void send(Map<String, Object?> message) {
    if (closed) return;
    if (live) {
      connection?.send(message);
    } else {
      outbox.add(message);
    }
  }

  void sendAudio(Int16List pcm, num at) {
    final endMs = (sent.lastOrNull?.endMs ?? 0) + pcm.length / _in;
    sent.add((endMs: endMs, at: at));
    // Two minutes of pieces of 40 ms.
    if (sent.length > 4000) sent.removeRange(0, 1000);
    connection?.send({
      'realtimeInput': {
        'audio': {'data': encodePcm(pcm), 'mimeType': 'audio/pcm;rate=$geminiLiveInputRate'},
      },
    });
  }

  void hearMicrophone(Int16List pcm) {
    if (closed) return;
    // The first words come back before the echo canceller has settled: silence goes instead.
    if (openingGuard.covers(pcm.length * 1000 / geminiLiveInputRate, sounding || fading != null)) {
      pcm = Int16List(pcm.length);
    }
    if (live) return sendAudio(pcm, now());
    // Nobody was told yet that it listens.
    if (!opened) return;
    kept.add((pcm: pcm, at: now()));
    while (kept.isNotEmpty && now() - kept.first.at > _keepAudioMs) {
      kept.removeAt(0);
    }
  }

  /// When the speech Google noticed at [offset] ("1.5s" of the sound it was sent) began, at the
  /// earliest: it notices late, and the transcript has the sound before it too.
  num? heardWhen(String? offset) {
    var ms = _millisecondsOf(offset);
    // A resumed session counts on from the connections before. What was lost with them makes this
    // too early, never too late.
    if (ms >= sentBefore) ms -= sentBefore;
    ms -= o._datedBack;
    final piece = sent.where((s) => s.endMs >= ms).firstOrNull;
    return piece == null ? null : piece.at - math.max(0, piece.endMs - ms);
  }

  /// What the app said itself: the model knows of it, and does not answer.
  void note(String text) {
    notes.add(text);
    sendNotes();
  }

  void sendNotes() {
    // It may stop the model (https://ai.google.dev/api/live#BidiGenerateContentClientContent).
    if (closed || current != null || turns.any((t) => !t.begun)) return;
    for (final text in _take(notes)) {
      send({
        'clientContent': {
          'turns': [
            {
              'role': 'user',
              'parts': [
                {'text': text},
              ],
            },
          ],
          'turnComplete': false,
        },
      });
    }
  }

  void connect() {
    // Set up with the language of now.
    relanguage = false;
    configured = o._lang;
    connection = LiveConnection(
      deps,
      o._setupOf(handle),
      ready: () {
        final resumed = opened;
        live = opened = true;
        liveSince = now();
        sentBefore += sent.lastOrNull?.endMs ?? 0;
        sent.clear();
        _take(outbox).forEach(connection!.send);
        if (resumed) {
          handlers.onReconnecting(false);
          for (final (:pcm, :at) in _take(kept)) {
            if (!closed) sendAudio(pcm, at);
          }
        }
        opening?.complete();
        opening = null;
      },
      message: receive,
      closed: (error, {required ready}) {
        final o = opening;
        if (o == null) return lost(error, ready);
        opening = null;
        o.completeError(error);
      },
    );
  }

  /// The connection is gone. The session lives on at Google, which goes on from where it was: an
  /// answer not begun is still waited for, the rest of one cut short is a turn of its own.
  void lost(Object error, bool wasLive) {
    if (closed) return;
    live = false;
    leaving = false;
    stopLeaving?.call();
    if (wasLive && now() - liveSince >= _stableMs) failures = 0;
    final gone =
        error is GeminiLiveError && (error.code == 1007 || _notFound.hasMatch(error.message));
    final wait = failures < _reconnectMs.length ? _reconnectMs[failures] : null;
    failures++;
    if (handle == null || wait == null || (!wasLive && gone)) {
      return handlers.onError(error, fatal: true);
    }
    if (wasLive) handlers.onReconnecting(true);
    if (closed) return;
    sayRest();
    if (utterance != null) {
      finishUtterance(cut: true);
      // Never what may be a reply to a question for approval.
      if (wasNoise && !overheard) {
        lostQuestion = true;
        answers = _Answers.free;
      }
    }
    finishSpeech(true);
    if (closed) return;
    pump();
    timer(connect, wait);
  }

  /// Change over to a new connection.
  void leave() {
    if (closed || !live || !(leaving || relanguage) || handle == null) return;
    connection?.close();
    failures = 0;
    lost(const GeminiLiveError('The connection to Gemini Live ends'), true);
  }

  void leaveIfQuiet() {
    if (utterance != null || current != null || turns.isNotEmpty) return;
    // A resumed session may not know a call that is not answered yet.
    if (leaving || (relanguage && called.isEmpty)) leave();
  }

  /// A connection is told its language once: as at `goAway`, another is made once nobody speaks,
  /// and the conversation goes on from the handle.
  void languageChanged() {
    if (closed) return;
    relanguage = o._lang != configured;
    leaveIfQuiet();
  }

  void receive(LiveJson message) {
    final content = message.object('serverContent');
    final activity = message.object('voiceActivity');
    final activityType = activity?.text('type');
    // The handle of a moment that can be gone back to; at another the last one stays good.
    if (message.object('sessionResumptionUpdate') case final update?
        when update.isTrue('resumable')) {
      handle = update.text('newHandle') ?? handle;
    }
    // Before what it interrupts: the barge-in is the person's.
    if (activity != null) bounds = true;
    if (activityType == 'ACTIVITY_START') {
      beginUtterance(heardWhen(activity?.text('audioOffset')), true);
    }
    if (closed) return;
    if (content?.isTrue('interrupted') ?? false) {
      // Somebody spoke: the next words are theirs.
      if (!bounds) lastSaid.endedAt = double.negativeInfinity;
      cutSpeech();
    }
    if (content?.object('inputTranscription')?.text('text') case final words?) hearWords(words);
    if (closed) return;
    if (activityType == 'ACTIVITY_END') endUtterance();
    if (closed) return;
    // Words before the sound that comes with them.
    if (content?.object('outputTranscription')?.text('text') case final words?) {
      final turn = speech();
      turn.words.add((text: words, at: turn.clip.samples));
      turn.told ? showWords(turn) : tellOwn(turn);
    }
    for (final part in content?.object('modelTurn')?.objects('parts') ?? const <LiveJson>[]) {
      final data = part.object('inlineData')?.text('data');
      if (data == null || closed) continue;
      final turn = speech();
      final pcm = decodePcm(data);
      if (!turn.over && pcm.isNotEmpty) push(turn.clip, pcm);
    }
    final toolCall = message.object('toolCall');
    for (final call in toolCall?.objects('functionCalls') ?? const <LiveJson>[]) {
      final id = call.text('id');
      final name = call.text('name');
      if (id == null || name == null || closed) continue;
      final turn = speech();
      // A noise, not a reply to a question: the model goes on with what it was given.
      if (!turn.told && !turn.over && !turn.own && utterance == null && wasNoise && !overheard) {
        goOn(turn);
      }
      if (!turn.noCalls) tellOwn(turn);
      final args = call.raw('args') ?? const <String, Object?>{};
      // Held only while the session may still give the model what it answers.
      if (turn.over || turn.noCalls || (!turn.told && utterance == null)) {
        turn.refused = true;
        refuse(id, name);
      } else if (turn.told) {
        callFunction((id: id, name: name, args: args));
      } else {
        turn.calls.add((id: id, name: name, args: args));
      }
    }
    for (final id in message.object('toolCallCancellation')?.texts('ids') ?? const <String>[]) {
      current?.calls.removeWhere((c) => c.id == id);
      if (called.remove(id) != null && !closed) handlers.onFunctionCallCancelled(id);
    }
    if (closed) return;
    if (content != null &&
        (content.isTrue('generationComplete') || content.isTrue('turnComplete'))) {
      finishSpeech(false);
    } else if (content != null || toolCall != null) {
      awaitMore();
    }
    if (message.object('goAway') case final goAway?) {
      leaving = true;
      final left = _millisecondsOf(goAway.text('timeLeft'));
      stopLeaving?.call();
      stopLeaving = timer(leave, left.isNaN ? 0 : math.max(0, left - _leaveEarlyMs));
      leaveIfQuiet();
    }
  }

  // ── the host's own words ──

  /// Have [saying] spoken into its clip; gives what stops the making.
  void Function() voice(_Saying saying, void Function(Object? error) failed) {
    final _Saying(:text, :clip) = saying;
    if (o.synthesize case final synthesize?) {
      final controller = AbortController();
      Future<void> make() async {
        try {
          final file = await synthesize(text, lang: o._lang, signal: controller.signal);
          final pcm = await audio.decode(file);
          if (controller.signal.aborted) return;
          if (pcm.isEmpty) throw StateError('synthesize gave no sound');
          push(clip, pcm);
          complete(clip);
        } catch (err) {
          if (!controller.signal.aborted) failed(err);
        }
      }

      unawaited(make());
      return controller.abort;
    }
    return readWithGeminiLive(
      deps,
      o._voiceSetup(),
      text,
      push: (pcm) => push(clip, pcm),
      end: (exact, [error]) => exact ? complete(clip) : failed(error),
    );
  }

  Future<SpokenText> sayText(
    String text, {
    required bool question,
    AbortSignal? signal,
    void Function()? onStart,
  }) {
    final empty = text.trim().isEmpty;
    if (closed || (signal?.aborted ?? false) || empty) {
      return Future.value(SpokenText(completed: empty && !question, spoken: ''));
    }
    final result = Completer<SpokenText>();
    final saying = _Saying(text);
    void Function()? stopMaking;
    void Function()? stopWatching;
    saying.clip = _Clip(() => endSaying(saying, true));
    saying.settle = (completed) {
      saying.settle = (_) {};
      stopMaking?.call();
      stopWatching?.call();
      final _Clip(:heard, :samples) = saying.clip;
      if (completed) {
        note(
          question
              ? '[The app asked the person aloud: "$text". The app itself hears their reply; do not '
                    'act on it.]'
              : '[The app said to the person aloud: "$text"]',
        );
      }
      result.complete(
        SpokenText(
          completed: completed,
          spoken: completed ? text : _wordsUpTo(text, samples > 0 ? heard / samples * 0.99 : 0),
        ),
      );
    };
    saying.clip.onStart = () {
      if (question) askedAt = now();
      onStart?.call();
    };
    (question ? questions : sayings).add(saying);
    stopWatching = signal?.addListener(() {
      endSaying(saying, false);
      pump();
    });
    stopMaking = voice(saying, (error) {
      endSaying(saying, false);
      if (closed) return;
      if (error != null) handlers.onError(error, fatal: false);
      pump();
    });
    return result.future;
  }

  // ── what the session calls ──

  Future<void> open() async {
    // The microphone first, in the tap's own task; Google only once it may listen.
    await audio.open(
      onAudio: hearMicrophone,
      onLost: (error) {
        if (!closed) handlers.onError(error, fatal: true);
      },
    );
    if (closed) return;
    final made = opening = Completer<void>();
    connect();
    await made.future;
  }

  void close() {
    if (closed) return;
    // The microphone and the connection first, whatever a listener does.
    closed = true;
    connection?.close();
    for (final cancel in List.of(timers)) {
      cancel();
    }
    final turnsLeft = List.of(turns);
    final sayingsLeft = [...sayings, ...questions];
    try {
      for (final clip in [...turnsLeft.map((t) => t.clip), ...sayingsLeft.map((s) => s.clip)]) {
        clip.heard = heardOf(clip);
      }
    } finally {
      playing = null;
      audio.close();
    }
    for (final turn in turnsLeft) {
      endTurn(turn, true);
    }
    for (final saying in sayingsLeft) {
      endSaying(saying, false);
    }
    setSpeaking(false);
    opening?.completeError(StateError('The voice transport was closed'));
    opening = null;
  }

  void respond(String? id, String text) {
    if (closed) return;
    // The end of what it is answering already.
    if (id != null && id == restId) return;
    final last = said;
    final mine = last != null && (id == null ? last.text == text : last.id == id);
    // While a question is open, words of uncertain age may be the reply to it.
    final noCalls = mine && last.doubtful && (held || (last.late && last.approval));
    final answering = [...untold.where((turn) => !turn.over)];
    // Late words may find their answer given up: then it is asked for again.
    final heard =
        mine && !(last.late && (answering.isEmpty || answering.any((turn) => turn.refused)));
    said = null;
    final about = unsaidOf(turns);
    for (final turn in List.of(turns)) {
      endTurn(turn, true);
    }
    if (closed) return;
    if (about != null) note(about);
    answers = noCalls ? _Answers.result : _Answers.free;
    overheard = noCalls;
    if (heard && answering.isNotEmpty) {
      parked = [];
      for (final turn in answering) {
        turn.noCalls = noCalls;
        if (!closed) tell(turn);
      }
    } else {
      dropParked();
      // Text the model has not heard stops what it says (`interrupted` follows).
      if (!heard) {
        send({
          'realtimeInput': {'text': text},
        });
      }
      final asked = newTurn();
      asked.noCalls = noCalls;
      tell(asked);
      asked.stopWaiting = timer(() {
        endTurn(asked, true, const GeminiLiveError('Gemini Live gave no answer'));
        sendNotes();
        pump();
      }, _answerMs);
    }
    pump();
  }

  String? announce(String text) {
    if (closed || !live) return null;
    // Never over the person, nor into an answer that goes or is still to come.
    if (utterance != null || current != null || held || playing != null || turns.isNotEmpty) {
      return null;
    }
    if (sayings.isNotEmpty || questions.isNotEmpty || (owed && now() - owedAt < _answerMs)) {
      return null;
    }
    answers = _Answers.free;
    overheard = false;
    send({
      'realtimeInput': {'text': text},
    });
    final asked = newTurn();
    // It tells: whatever the note quotes, it starts and stops nothing.
    asked.noCalls = true;
    tell(asked);
    asked.stopWaiting = timer(() {
      endTurn(asked, true, const GeminiLiveError('Gemini Live gave no answer'));
      sendNotes();
      pump();
    }, _answerMs);
    pump();
    return asked.id;
  }

  void hold(bool on) {
    if (on && !held) {
      sayRest();
      if (utterance case final u?) {
        u.approval = true;
      } else {
        dropParked();
      }
    }
    held = on;
    if (!on) askedAt = null;
    if (playing case final p? when on && !asking) {
      p.pauseFrom ??= heardOf(p.clip);
      tick();
    } else if (playing case final p? when !on) {
      p.pauseFrom = null;
      tick();
    }
    pump();
  }

  void interrupt() {
    // Only more words were waited for: this is the answer that is not wanted.
    if (utterance case final u? when u.ended && u.text.trim().isNotEmpty && !held) {
      finishUtterance();
    }
    final about = unsaidOf(turns);
    drop();
    if (about != null) note(about);
    pump();
  }

  void sendFunctionResult(String id, Object? output) {
    final name = called[id];
    if (closed || name == null) return;
    // What is no JSON fails here, at the host's call, and the call stays open.
    final json = jsonDecode(jsonEncode(output)) as Object?;
    final function = o._functions[name];
    final how =
        function?.schedulingOf?.call(output) ??
        function?.scheduling ??
        GeminiLiveScheduling.whenIdle;
    called.remove(id);
    if (how != GeminiLiveScheduling.silent) {
      owed = true;
      owedAt = now();
      if (answers == _Answers.kept) answers = overheard ? _Answers.result : _Answers.free;
    }
    resultInterrupts = how == GeminiLiveScheduling.interrupt && current != null;
    respondTo(id, name, json, how);
  }
}

/// What [list] holds, and the list empty: a listener may add to it meanwhile.
List<T> _take<T>(List<T> list) {
  final all = List.of(list);
  list.clear();
  return all;
}
