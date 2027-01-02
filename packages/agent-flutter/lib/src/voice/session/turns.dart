// Voice turn by turn, in the ordinary chat: a port of agent-web-ui's `voice/turns.ts`
// (`createVoiceTurns`). The microphone listens, a pause ends the phrase, after a short countdown
// what was said goes as the person's text message, the agent works with the microphone closed, and
// the answer is read aloud, with the microphone closed too unless `bargeIn` says that the person's
// voice may stop the reading. No model talks here: speech to text, the chat's own run, text to
// speech, in strict order.
//
// The listening, the recording, the echo guards and the sentence-by-sentence reading are those of
// the chained transport; this file decides only whose turn it is. No widgets.

import 'dart:async';
import 'dart:convert' show jsonEncode;
import 'dart:math' as math;

import 'package:dudko_agent/dudko_agent.dart'
    show AbortController, AbortSignal, ClosedQuestion, DecisionOption;
import 'package:flutter/foundation.dart';

import '../../controller/controller.dart';
import '../../state/types.dart';
import '../recognizer.dart' show TranscribeAudio;
import '../speak.dart';
import 'approvals.dart';
import 'autopilot.dart';
import 'chained_transport.dart';
import 'chat_words.dart';
import 'clock.dart';
import 'device_change.dart';
import 'echo_gate.dart';
import 'echo_reference.dart';
import 'endpointer.dart';
import 'opening.dart';
import 'own_words.dart';
import 'read_position.dart';
import 'reply_question.dart';
import 'speech_queue.dart' show bargeInAfterMs, bargeInAfterVoicedMs;
import 'transport.dart';
import 'wake_lock.dart';

/// The pause before what was said is sent.
const voiceTurnsCountdownMs = 2000;

/// A dictated message has pauses of its own: the phrase ends a little later than in a talk.
const _turnEndpointer = EndpointerOptions(silenceMs: 900, minSilenceMs: 600);
const _echoGuardMs = 250;

/// With [VoiceTurnsBargeIn.off]: the wait after a reading before the microphone is opened again.
const voiceTurnsEchoTailMs = 600;

/// With [VoiceTurnsBargeIn.auto], after the person's voice stopped a reading, or where something
/// they said was not taken: it records again only after this much quiet, so that the rest of
/// their sentence, after a pause, is not taken by itself.
const voiceTurnsAfreshMs = 2000;

/// With [VoiceTurnsBargeIn.auto]: this long after a reading, a sound with no voice in it holds the
/// recording off no longer. A voice does: what somebody is saying then is not taken, they are asked
/// to say it again, and it records from their next pause - one of [voiceTurnsAfreshMs], and after
/// twice this long one that ends a phrase.
const voiceTurnsSettleMostMs = 10000;

/// With [VoiceTurnsBargeIn.auto]: this much of what they said was not taken, and they are asked
/// again.
const _spokeMs = 200;

/// Until it is that long, a sound adds up only with what follows it this closely: knocks or a
/// ticking clock, one now and then, are not something said.
const _spokeGapMs = 500;
const _decideTimeoutMs = 4000;

enum VoiceTurnsStatus {
  off,
  opening,

  /// The microphone is open and it is the person's turn.
  listening,

  /// What was said is about to be sent.
  countdown,

  /// The agent's turn: the microphone is closed.
  working,

  /// A request for approval: the microphone is open for a yes or a no.
  asking,

  /// The answer is read aloud (`bargeIn`: what stops it).
  reading,

  /// The person writes in the message box: the microphone is closed until they send or go on.
  paused,
}

/// What the person's voice does to a reading.
enum VoiceTurnsBargeIn {
  /// Nothing: the microphone is closed while an answer is read, and `stopReading` ends it.
  off,

  /// A voice that is more than the reading's own echo stops it, and no more: the detector goes on
  /// and what is played is the reference ([EchoGate]). Such a voice turns the reading down and,
  /// where the microphone does not follow it down, stops it. Nothing said while a reading sounds,
  /// or before its echo is gone, is ever written down or sent: the person says their request once
  /// it listens ([voiceTurnsAfreshMs]). It needs the reading's samples, the microphone's speech
  /// bands and a player whose volume can be set and that tells where it is: with `speak` (the
  /// platform's own voices), audio that cannot be decoded
  /// ([VoiceTurnsEchoGateOptions.decodeReference]), a detector without [VoiceFrame.bands], or on
  /// iOS in a browser, it behaves exactly like [off].
  auto,

  /// Recognised words stop it. For headphones: sound alone stops nothing, and words of the
  /// sentences being read are taken for its echo and dropped.
  confirmed,

  /// Any speech stops it at once.
  instant,
}

/// `VoiceTurnsBargeIn.auto`: the echo gate's thresholds, and what the mode does with its
/// verdicts.
class VoiceTurnsEchoGateOptions extends EchoGateOptions {
  const VoiceTurnsEchoGateOptions({
    super.maxLagMs,
    super.longestDelayMs,
    super.lagWindowMs,
    super.lockCorrelation,
    super.lagStep,
    super.correlationMs,
    super.echoCorrelation,
    super.sureCorrelation,
    super.learnMs,
    super.jitterMs,
    super.tailDbPerS,
    super.minDb,
    super.noiseMarginDb,
    super.maxNoiseDb,
    super.marginDb,
    super.louderBands,
    super.sustainMs,
    super.voicedMs,
    super.holdMs,
    super.silentDb,
    super.steady,
    super.riseMs,
    this.strikes = echoGateStrikes,
    this.duckVolume = echoGateDuckVolume,
    this.decodeReference = wavSamples,
    this.onDeviceChange = platformDeviceChange,
  });

  /// How often a reading may be turned down for what then proves to be the reading itself before
  /// the microphone is closed over readings for the rest of the session.
  final int strikes;

  /// The volume of a reading while the gate looks whether the microphone follows; 1: it is not
  /// turned down.
  final double duckVolume;

  /// The samples of a reading's audio, mono: the gate's reference. Default: those of a WAV file;
  /// a host gives its own for other formats. Null or a failure: they cannot be had, and `auto` is
  /// `off`.
  final FutureOr<EchoReferenceSound?> Function(SpeechAudio audio) decodeReference;

  /// Calls `changed` when the sound may go out or come in by another way; returns how to stop.
  /// The gate then lets go of what it learned of the echo. Default: in a browser its `devicechange`
  /// of `navigator.mediaDevices`; off the web nothing tells of it (the package links no plugin for
  /// that), and a host gives its own.
  final void Function() Function(void Function() changed) onDeviceChange;
}

/// Why the person's voice is not to stop a reading here, though that was asked for.
enum VoiceTurnsBargeInUnavailable {
  /// The reading's volume cannot be turned down (Safari on iOS, or a player with none): the echo
  /// of a reading could not be told from a voice.
  volume,

  /// There is no reference: no samples of the reading, a player that does not tell where it is
  /// ([TimedSound]), or a detector without speech bands.
  reference,

  /// The host says the person cannot be heard over a reading here ([VoiceTurns.bargeInBlocked]).
  /// This one holds for [VoiceTurnsBargeIn.confirmed] and [VoiceTurnsBargeIn.instant] too.
  speaker,
}

/// The reference in the bands [ms] into a reading, at the volume it is played.
List<double>? _referenceAt(List<List<double>> frames, num ms, double volume) {
  final at = (ms / echoGateFrameMs).round() - 1;
  if (at < 0 || at >= frames.length) return null;
  return [for (final power in frames[at]) power * volume * volume];
}

enum VoiceTurnsCloseReason { stopped, silence, time, left, error }

/// What did not work last.
enum VoiceTurnsProblem { transcribe, speech }

/// What the agent waits for that only a card can answer.
enum VoiceTurnsWaiting { card, question }

/// How a request for approval may be answered.
enum VoiceTurnsApprovals {
  /// By a spoken yes or no (once), or by the card.
  voice,

  /// By the card only.
  card,
}

/// The answer being read: the offset it was begun at, and whether a phrase asked for it.
@immutable
class VoiceTurnsReading {
  const VoiceTurnsReading({required this.messageId, required this.from, required this.byVoice});
  final String messageId;
  final int from;
  final bool byVoice;

  @override
  bool operator ==(Object other) =>
      other is VoiceTurnsReading &&
      other.messageId == messageId &&
      other.from == from &&
      other.byVoice == byVoice;

  @override
  int get hashCode => Object.hash(messageId, from, byVoice);
}

@immutable
class VoiceTurnsSnapshot {
  const VoiceTurnsSnapshot({
    this.status = VoiceTurnsStatus.off,
    this.words = '',
    this.hearing = false,
    this.countdown,
    this.reading,
    this.bargeIn,
    this.bargeInFallback = false,
    this.settling = false,
    this.bargeInUnavailable,
    this.unfinished = false,
    this.waiting,
    this.approvalId,
    this.autopilot = false,
    this.seconds = 0,
    this.problem,
    this.closed,
  });
  final VoiceTurnsStatus status;

  /// The person's words so far that are not sent yet.
  final String words;

  /// Somebody is speaking.
  final bool hearing;

  /// With `countdown`: how long it runs, and the whole seconds left.
  final ({int ms, int secondsLeft})? countdown;

  /// With `reading`.
  final VoiceTurnsReading? reading;

  /// The person's voice can stop a reading ([VoiceTurns.bargeIn]); null: only `stopReading` does.
  final VoiceTurnsBargeIn? bargeIn;

  /// [VoiceTurnsBargeIn.auto] gave up for this session, and the microphone is closed over
  /// readings: [VoiceTurnsEchoGateOptions.strikes] times it turned one down for what proved to be
  /// the reading itself.
  final bool bargeInFallback;

  /// With [VoiceTurnsBargeIn.auto], just after a reading: nothing said is taken yet - the
  /// reading's echo is waited out, and a moment of quiet.
  final bool settling;

  /// A barge-in was asked for and behaves as [VoiceTurnsBargeIn.off] here.
  final VoiceTurnsBargeInUnavailable? bargeInUnavailable;

  /// The last answer's reading stopped before its end (`ChatMessageView.heardUpTo`).
  final bool unfinished;
  final VoiceTurnsWaiting? waiting;

  /// With `asking`: the request the voice may answer.
  final String? approvalId;
  final bool autopilot;

  /// Seconds since it was switched on.
  final int seconds;

  /// Gone at the next words. [VoiceTurnsProblem.transcribe]: what was said could not be made out
  /// - or, with [VoiceTurnsBargeIn.auto], was not taken, having begun before it listened.
  final VoiceTurnsProblem? problem;

  /// Why it was switched off.
  final ({VoiceTurnsCloseReason reason, Object? error})? closed;

  @override
  bool operator ==(Object other) =>
      other is VoiceTurnsSnapshot &&
      other.status == status &&
      other.words == words &&
      other.hearing == hearing &&
      other.countdown == countdown &&
      other.reading == reading &&
      other.bargeIn == bargeIn &&
      other.bargeInFallback == bargeInFallback &&
      other.settling == settling &&
      other.bargeInUnavailable == bargeInUnavailable &&
      other.unfinished == unfinished &&
      other.waiting == waiting &&
      other.approvalId == approvalId &&
      other.autopilot == autopilot &&
      other.seconds == seconds &&
      other.problem == problem &&
      other.closed == closed;

  @override
  int get hashCode => Object.hash(
    status,
    words,
    hearing,
    countdown,
    reading,
    bargeIn,
    bargeInFallback,
    settling,
    bargeInUnavailable,
    unfinished,
    waiting,
    approvalId,
    autopilot,
    seconds,
    problem,
    closed,
  );
}

/// Whether an utterance after or over a reading asks for the rest of it, only to stop, or more.
ClosedQuestion turnIntentQuestion(String words) => ClosedQuestion(
  question:
      'An assistant was reading its last answer aloud to the person, and was interrupted or stopped before its end. The person now said the words below. What do they want?',
  options: const [
    DecisionOption(
      id: 'finish',
      description: 'To hear the rest of that answer: go on, finish reading it.',
    ),
    DecisionOption(
      id: 'stop',
      description: 'Only that the reading stops: quiet, enough, wait. Nothing else.',
    ),
    DecisionOption(
      id: 'message',
      description:
          'Anything else: a question, a request or a remark for the assistant, also about that answer.',
    ),
  ],
  context: 'The words (JSON): ${jsonEncode(words)}',
);

/// Whether what was heard over a reading is that reading, come back through the microphone: four
/// words or more, nearly all of them found close together and in order in what was being read.
bool isOwnReading(String said, String read) {
  final heard = wordsOf(said);
  if (heard.length < 4) return false;
  final text = wordsOf(read);
  final span = (heard.length * 1.25).ceil();
  for (var start = 0; start < text.length; start++) {
    final end = math.min(text.length, start + span);
    var at = start;
    var found = 0;
    for (final w in heard) {
      var k = at;
      while (k < end && !isSameWord(text[k].word, w.word)) {
        k++;
      }
      if (k == end) continue;
      found++;
      at = k + 1;
    }
    if (found >= heard.length * 0.8) return true;
  }
  return false;
}

final _digit = RegExp(r'\p{N}', unicode: true);

/// The same word as an echo may give it back: another form, or a short one with an ending.
bool _isEchoWord(String a, String b) {
  if (isSameWord(a, b)) return true;
  if (_digit.hasMatch('$a$b')) return false;
  final (short, long) = a.length < b.length ? (a, b) : (b, a);
  return short.length == 3 && long.startsWith(short) && long.length - short.length < 3;
}

/// The tolerant test of [VoiceTurnsBargeIn.confirmed], against the sentences being read: a
/// recognizer gives an echo back with other endings and with words of its own, so half of the
/// words found there is enough. It takes half of all the words and half of the telling ones: the
/// little words any sentence has are not enough by themselves, and one telling word does not claim
/// a phrase.
bool isReadingEcho(String said, String read) {
  final heard = wordsOf(said);
  final text = wordsOf(read);
  bool half(List<VoiceWord> words) {
    final found = words.where((h) => text.any((t) => _isEchoWord(t.word, h.word))).length;
    return found > 0 && found * 2 >= words.length;
  }

  return half(heard) && half(heard.where((w) => w.telling).toList());
}

/// What was heard of the person's voice: how long, how long of it with a tone, and when last.
class _Spoken {
  num spoke = 0;
  num tone = 0;
  num at = double.negativeInfinity;

  /// One frame more of it. Once it is something said, it is kept over longer pauses.
  void hear(VoiceFrame frame, num when) {
    if (when - at > (spoke < _spokeMs ? _spokeGapMs : voiceTurnsAfreshMs)) spoke = tone = 0;
    spoke += frame.ms;
    // (A detector that does not tell of a tone: any sound may be a voice.)
    if (frame.voiced != false) tone += frame.ms;
    at = when;
  }
}

/// With `auto`, after a reading, while it does not record yet: when the reading [ended] and how
/// long after that what is heard may still be it ([echoed]), the [last] moment something like speech
/// was heard and the last one with the tone of a voice ([toned]), and what of the person's voice is
/// not taken ([said]).
class _Settle {
  _Settle({required this.ended, required this.echoed, required this.last, required this.said});
  final num ended;
  final num echoed;
  num last;
  num toned = double.negativeInfinity;
  final _Spoken said;
  void Function()? stop;
}

class _Segment {
  _Segment(this.text);
  final String text;

  /// Being decided: nothing is sent before it is.
  Future<void>? intent;
}

/// Voice turn by turn over a chat. Its [value] is the snapshot; it changes only when something in
/// it does. It listens only between [start] and its end.
class VoiceTurns extends ChangeNotifier implements ValueListenable<VoiceTurnsSnapshot> {
  /// [input]: the microphone (its detector and `record`); a [PausableVoiceDetector] lets it go
  /// while the agent works. [transcribe] is the speech-to-text call, [lang] the person's language
  /// (BCP-47). [synthesize] with [createPlayer], or [speak], reads the answers.
  ///
  /// [bargeIn]: what the person's voice does to a reading (default: nothing - the microphone is
  /// closed while an answer is read, as while the agent works). [echoTailMs]: how long after a
  /// reading its tail (the loudspeaker's, the room's) may still be heard: with
  /// [VoiceTurnsBargeIn.off] the microphone opens after it; with [VoiceTurnsBargeIn.confirmed]
  /// what begins within it is judged as heard over the reading. [VoiceTurnsBargeIn.auto], where it
  /// can work, goes by the gate instead: it records again at a quiet moment once the echo can no
  /// longer come. [echoGate]: the options of [VoiceTurnsBargeIn.auto]. [bargeInMs] with
  /// [VoiceTurnsBargeIn.instant]: speech this long stops a reading, which dies away over
  /// [fadeOutMs] when the person's voice stops it.
  ///
  /// [countdownMs]: the wait before a phrase is sent. [autopilot]: the calls the agent asks about
  /// run without a question, as in a conversation (off by default). [approvals]:
  /// [VoiceTurnsApprovals.card] makes every request take a press. [words]: the phrases and how a
  /// call is described, in the person's language. [silenceTimeoutMs] switches it off after this
  /// long with nothing said while it listens, [maxDurationMs] after this long in all.
  ///
  /// [send]: send the words another way (the message box's, with what is attached to it) instead of
  /// `chat.run(words, byVoice: true)`; false, now or later, when they did not go - it then waits for
  /// the person. [wakeLock] keeps the screen on while the mode is and gives the release (default:
  /// the browser's on the web, none elsewhere). [now] and [setTimer]: a monotonic clock in ms and
  /// its timers (tests).
  VoiceTurns({
    required this.chat,
    required this.input,
    required this.transcribe,
    this.lang,
    this.langNow,
    this.endpointer,
    this.openingGuardMs = voiceOpeningGuardMs,
    this.countdownMs = voiceTurnsCountdownMs,
    bool autopilot = false,
    this.approvals = VoiceTurnsApprovals.voice,
    this.words = const VoiceChatWords(),
    this.silenceTimeoutMs,
    this.maxDurationMs,
    this.send,
    this.wakeLock = platformWakeLock,
    this.synthesize,
    this.createPlayer,
    this.speak,
    this.bargeInMs = bargeInAfterMs,
    this.bargeInVoicedMs = bargeInAfterVoicedMs,
    this.bargeIn = VoiceTurnsBargeIn.off,
    this.bargeInBlocked,
    this.echoGate = const VoiceTurnsEchoGateOptions(),
    this.echoTailMs = voiceTurnsEchoTailMs,
    this.fadeOutMs = voiceFadeOutMs,
    this.now = voiceNow,
    this.setTimer = voiceTimer,
  }) : _wantsAutopilot = autopilot;

  final AgentController chat;
  final VoiceInput input;
  final TranscribeAudio transcribe;
  final String? lang;

  /// The language of now, asked at each use; null from it: [lang]. Default: the chat's own
  /// (`AgentController.setChatLanguage`) where it has one.
  final String? Function()? langNow;
  String? _chatLanguage() {
    final own = chat.value.chatLanguage;
    return own == 'app' ? null : own;
  }

  /// Default: a phrase ends a little later than in a conversation.
  final EndpointerOptions? endpointer;
  final num openingGuardMs;
  final int countdownMs;
  final bool _wantsAutopilot;
  final VoiceTurnsApprovals approvals;
  final VoiceChatWords words;
  final num? silenceTimeoutMs;
  final num? maxDurationMs;
  final FutureOr<bool> Function(String words)? send;
  final Future<void Function()?> Function() wakeLock;
  final SynthesizeSpeech? synthesize;
  final SpeechAudioPlayer Function()? createPlayer;
  final SpeakText? speak;
  final num bargeInMs;
  final num bargeInVoicedMs;
  final VoiceTurnsBargeIn bargeIn;

  /// The host's word that the person cannot be heard over a reading here: its microphone is
  /// silenced then, or hears the loudspeaker with nothing to take it out. Asked as each reading
  /// begins: where it says so, that reading is as with [VoiceTurnsBargeIn.off], and the snapshot
  /// has [VoiceTurnsBargeInUnavailable.speaker]. A host that finds it out while a reading goes on
  /// says so by [VoiceTurns.reviewBargeIn].
  final bool Function()? bargeInBlocked;
  final VoiceTurnsEchoGateOptions echoGate;
  final num echoTailMs;
  final num fadeOutMs;
  final num Function() now;
  final VoiceSetTimer setTimer;

  final _meters = <void Function(double level)>{};

  var _status = VoiceTurnsStatus.off;
  var _segments = <_Segment>[];
  var _partial = '';
  final _talking = <String>{};

  /// Utterances that began over a reading, or in its tail: what of it was being read.
  final _overReading = <String, String>{};

  /// Each reading's audio in the speech bands.
  final _references = Expando<List<List<double>>>();
  EchoGate? _gate;

  /// The detector tells the speech bands.
  var _banded = false;

  /// The host says nobody can be heard over this reading ([bargeInBlocked]).
  var _blocked = false;

  /// Utterances begun over a reading that the host then called unheard ([reviewBargeIn]).
  final _unheard = <String>{};

  /// A reading's samples could not be had.
  var _unreadable = false;

  /// [VoiceTurnsBargeIn.auto] was given up for this session.
  var _fellBack = false;

  /// The detector told no speech bands.
  var _unbanded = false;
  var _strikes = 0;

  /// A strike was counted in the reading going on, and how many readings had none since.
  var _struck = false;
  var _clean = 0;

  /// The reading is turned down while the gate looks whether the microphone follows it.
  var _probing = false;

  /// What was heard over a reading that is more than echo and room explain.
  var _over = _Spoken();

  /// After a reading ([VoiceTurnsBargeIn.auto]): nothing is recorded until its echo is gone.
  _Settle? _settle;

  /// The microphone is closed, or not open again yet: what its detector gives is not the room.
  var _deaf = false;

  /// Counts [_mute] and [_unmute]: an opening that was overtaken opens nothing.
  var _ears = 0;
  Future<void> _opened = Future.value();

  /// The microphone is closed and not asked for since: the next [_unmute] opens it again.
  var _shut = false;

  /// Counts [_mute].
  var _mutes = 0;

  /// How long it last took to open again: what `off` waits after a reading's tail, besides.
  num? _reopenMs;
  void Function()? _stopDevices;

  ({int secondsLeft, void Function() clear})? _countdown;

  /// The countdown ran out while an intent was still being decided.
  var _due = false;
  VoiceTurnsReading? _reading;
  var _readingText = '';

  /// Completes once the last reading's place is marked.
  Future<void> _marked = Future.value();

  /// When the last reading's sound ended.
  num _soundEnded = double.negativeInfinity;

  /// The microphone waits out that sound's tail ([VoiceTurnsBargeIn.off]).
  void Function()? _opening;
  VoiceTurnsWaiting? _waiting;
  String? _asked;
  var _autopilot = false;
  num _startedAt = 0;
  var _seconds = 0;
  VoiceTurnsProblem? _problem;
  ({VoiceTurnsCloseReason reason, Object? error})? _closed;
  var _disposed = false;
  var _snapshot = const VoiceTurnsSnapshot();

  // What one switched-on period holds; a later one must not be touched by an earlier one.
  var _session = 0;
  ChainedTransport? _transport;
  VoiceApprovals? _approvals;
  var _decisions = AbortController();
  void Function()? _release;
  Future<void Function()?>? _lock;
  var _chatId = '';
  var _running = false;
  final _handled = <String>{};
  final _earlier = <String>{};

  /// Answers that are not to be read again by themselves.
  final _seen = <String>{};
  void Function()? _silence;
  void Function()? _ending;
  void Function()? _ticking;

  @override
  VoiceTurnsSnapshot get value => _snapshot;

  /// Ask [bargeInBlocked] again while a reading goes on: the host has found that nobody can be
  /// heard over it after all. The snapshot says so at once, and what began over the reading is not
  /// taken. The microphone is the host's to silence.
  void reviewBargeIn() {
    if (!_on || _blocked || !(bargeInBlocked?.call() ?? false)) return;
    _blocked = true;
    _unheard.addAll(_overReading.keys);
    _closeOverReading();
  }

  /// How loud the microphone is, 0 to 1, frame by frame. Returns what stops it.
  VoidCallback subscribeLevel(void Function(double level) listener) {
    _meters.add(listener);
    return () => _meters.remove(listener);
  }

  bool get _on => _status != VoiceTurnsStatus.off;

  /// `auto`: nothing of it without a voice whose samples can be had.
  bool get _decodes => bargeIn == VoiceTurnsBargeIn.auto && synthesize != null;

  /// `auto` can work here: there are samples of the reading and of the microphone to compare, and
  /// it can be turned down to tell its echo from a voice.
  bool get _gated =>
      bargeIn == VoiceTurnsBargeIn.auto &&
      !_blocked &&
      !_fellBack &&
      _decodes &&
      _banded &&
      !_unreadable &&
      _transport?.duckable == true &&
      _transport?.timed == true;

  /// What the person's voice does to a reading now.
  VoiceTurnsBargeIn get _mode {
    if (_blocked) return VoiceTurnsBargeIn.off;
    if (bargeIn != VoiceTurnsBargeIn.auto) return bargeIn;
    return _gated ? VoiceTurnsBargeIn.auto : VoiceTurnsBargeIn.off;
  }

  /// Why the person's voice is not to stop a reading here, though that was asked for.
  VoiceTurnsBargeInUnavailable? get _unavailable {
    if (bargeIn == VoiceTurnsBargeIn.off) return null;
    if (_blocked) return VoiceTurnsBargeInUnavailable.speaker;
    if (bargeIn != VoiceTurnsBargeIn.auto) return null;
    if (!_decodes || _unreadable || _unbanded || _transport?.timed == false) {
      return VoiceTurnsBargeInUnavailable.reference;
    }
    return _transport?.duckable == false ? VoiceTurnsBargeInUnavailable.volume : null;
  }

  String _wordsNow() => [
    for (final s in _segments) s.text,
    _partial,
  ].where((s) => s.isNotEmpty).join(' ').replaceAll(RegExp(r'\s+'), ' ').trim();

  void _publish() {
    if (_disposed) return;
    final countdown = _countdown;
    final next = VoiceTurnsSnapshot(
      status: _status,
      words: _wordsNow(),
      hearing: _talking.isNotEmpty,
      autopilot: _autopilot,
      seconds: _seconds,
      countdown: countdown == null ? null : (ms: countdownMs, secondsLeft: countdown.secondsLeft),
      reading: _reading,
      bargeIn: _on && _mode != VoiceTurnsBargeIn.off ? _mode : null,
      bargeInFallback: _on && _fellBack,
      settling: _status == VoiceTurnsStatus.listening && _settle != null,
      bargeInUnavailable: _on ? _unavailable : null,
      unfinished: _on && _lastAnswer()?.heardUpTo != null,
      waiting: _waiting,
      approvalId: _asked,
      problem: _problem,
      closed: _closed,
    );
    if (next == _snapshot) return;
    _snapshot = next;
    notifyListeners();
  }

  void _to(VoiceTurnsStatus next) {
    _status = next;
    _watchSilence();
    _publish();
  }

  void _watchSilence() {
    _silence?.call();
    _silence = null;
    final ms = silenceTimeoutMs;
    if (ms == null ||
        ms <= 0 ||
        _status != VoiceTurnsStatus.listening ||
        _talking.isNotEmpty ||
        _segments.isNotEmpty) {
      return;
    }
    _silence = setTimer(() => _end(VoiceTurnsCloseReason.silence), ms);
  }

  void _tick() {
    _ticking?.call();
    _ticking = setTimer(() {
      _seconds = ((now() - _startedAt) / 1000).floor();
      _publish();
      _tick();
    }, 1000);
  }

  // ── the microphone ──

  void _stopOpening() {
    _opening?.call();
    _opening = null;
  }

  void _mute() {
    _stopOpening();
    _deaf = true;
    _ears++;
    _shut = true;
    _mutes++;
    // (An opening asked for before this opens nothing, and is not waited for.)
    _opened = Future.value();
    _transport?.mute(true).ignore();
    for (final meter in [..._meters]) {
      meter(0);
    }
    // What had not ended is dropped.
    _talking.clear();
    // (`_overReading` stays: a recognition still going is judged when it comes.)
    _partial = '';
  }

  /// Nothing said is taken from here on; the detector goes on, for the gate.
  void _standBy() {
    _transport?.standBy(true);
    _talking.clear();
    _partial = '';
  }

  Future<void> _unmute() async {
    _stopOpening();
    // With nothing heard over a reading, its tail is not heard either: the microphone waits. Where
    // the gate says when the echo is gone, the microphone opens for it at once, and stands by.
    // (`auto` given up waits as `off` does.)
    final wait = _mode == VoiceTurnsBargeIn.off ? _soundEnded + echoTailMs - now() : 0;
    if (wait > 0) {
      _opening = setTimer(() {
        _opening = null;
        unawaited(_unmute());
      }, wait);
      return;
    }
    final mine = _session;
    final turn = ++_ears;
    final reopens = _shut;
    final since = _mutes;
    final from = now();
    _shut = false;
    try {
      final asked = _transport?.mute(false) ?? Future<void>.value();
      // One asked for while another opens it: what the microphone gives is the room once both have.
      final all = _opened = Future.wait([_opened, asked]);
      // Open, and not closed since. (Whoever asked goes on with its own answer: a microphone that
      // never answers an earlier one holds up no reading.)
      all.then((_) {
        if (turn == _ears) _deaf = false;
      }, onError: (_) {}).ignore();
      await asked;
      if (reopens && since == _mutes && mine == _session) _reopenMs = now() - from;
    } catch (err) {
      _opened = Future.value();
      if (mine == _session) _end(VoiceTurnsCloseReason.error, err);
    }
  }

  // ── what is sent ──

  void _stopCountdown() {
    _countdown?.clear();
    _countdown = null;
    _due = false;
  }

  void _startCountdown() {
    _stopCountdown();
    if (_segments.isEmpty || _talking.isNotEmpty) return _to(VoiceTurnsStatus.listening);
    void Function() clear = () {};
    void second(int left) {
      _countdown = (secondsLeft: left, clear: () => clear());
      clear = setTimer(() {
        if (left > 1) {
          second(left - 1);
          _publish();
        } else {
          _sendNow();
        }
      }, left > 1 ? 1000 : countdownMs - ((countdownMs / 1000).ceil() - 1) * 1000);
    }

    second(math.max(1, (countdownMs / 1000).ceil()));
    _to(VoiceTurnsStatus.countdown);
  }

  void _sendNow() {
    if (!_on ||
        _status == VoiceTurnsStatus.working ||
        _status == VoiceTurnsStatus.asking ||
        _status == VoiceTurnsStatus.paused) {
      return;
    }
    if (_segments.any((s) => s.intent != null)) {
      _due = true;
      return;
    }
    final text = _segments.map((s) => s.text).join(' ').trim();
    _stopCountdown();
    _segments = [];
    if (text.isEmpty) return _to(VoiceTurnsStatus.listening);
    _mute();
    _reading = null;
    _to(VoiceTurnsStatus.working);
    final mine = _session;
    // Refused: the chat says why and has the words; the person has to act.
    void refused() {
      if (mine == _session &&
          _status == VoiceTurnsStatus.working &&
          !chat.value.isRunning &&
          !_running) {
        _to(VoiceTurnsStatus.paused);
      }
    }

    final send = this.send;
    if (send == null) {
      unawaited(chat.run(text, byVoice: true).then<void>((_) {}, onError: (Object _) {}));
      return refused();
    }
    final sent = send(text);
    if (sent is Future<bool>) {
      unawaited(
        sent.then<void>((went) {
          if (!went) refused();
        }, onError: (Object _) => refused()),
      );
    } else if (!sent) {
      refused();
    }
  }

  // ── reading aloud ──

  ChatMessageView? _messageOf(String id) =>
      chat.value.messages.where((m) => m.id == id).firstOrNull;

  ChatMessageView? _lastAnswer() =>
      chat.value.messages.reversed.where((m) => m.role == 'assistant').firstOrNull;

  void _clearSettle() {
    _settle?.stop?.call();
    _settle = null;
  }

  /// What they said and was not recorded is not taken: they are asked to say it again. Nothing is
  /// asked where no voice of theirs was heard.
  void _askAgain(_Spoken said) {
    final listens =
        _status == VoiceTurnsStatus.listening ||
        _status == VoiceTurnsStatus.countdown ||
        _status == VoiceTurnsStatus.asking;
    if (listens && said.spoke >= _spokeMs && said.tone >= echoGateVoicedMs) {
      _problem = VoiceTurnsProblem.transcribe;
    }
  }

  void _recordAgain() {
    final said = _settle!.said;
    _clearSettle();
    _transport?.standBy(false);
    _askAgain(said);
    _publish();
  }

  /// The quiet it waits for, at [at], before it records again after a reading.
  num _quietFor(_Settle settle, num at) => math.max(
    (endpointer ?? _turnEndpointer).silenceMs,
    // Something of theirs was not taken: the long quiet, until it has been waited for too long.
    settle.said.spoke >= _spokeMs && at < settle.ended + 2 * voiceTurnsSettleMostMs
        ? voiceTurnsAfreshMs
        : 0,
  );

  /// [voiceTurnsSettleMostMs] after a reading: it records all the same, but never from the middle of
  /// what somebody is saying. That is not taken, and it records from their next pause.
  void _settledLong() {
    final settle = _settle!;
    if (now() - settle.toned >= _quietFor(settle, now())) return _recordAgain();
    _askAgain(settle.said);
    _publish();
  }

  /// A reading's sound is over, or dies away for [fadeMs]: what follows is its echo first.
  void _readingOver(num fadeMs) {
    _probing = false;
    _clearSettle();
    if (!_gated) {
      _transport?.standBy(false);
      return;
    }
    // (It stands by already, except where `auto` became possible while the reading sounded: each
    // sentence has a player of its own, and the one made at the tap may not be like them.)
    _standBy();
    // Heard over the reading just before it ended (their voice that stopped it, or over the end of
    // one that ran out): where what they say began is not recorded.
    final said = now() - _over.at < voiceTurnsAfreshMs ? _over : _Spoken();
    final mine = _Settle(
      ended: now() + fadeMs,
      // By what this reading showed of its echo: a microphone closed after it forgets that.
      echoed: _gate!.echoedMs,
      last: _over.at,
      said: said,
    );
    mine.stop = setTimer(_settledLong, fadeMs + voiceTurnsSettleMostMs);
    _settle = mine;
  }

  /// [fade]: the person's words or voice stop it, so it dies away ([fadeOutMs]).
  void _stopSound([bool fade = false]) {
    if (_reading == null) return;
    _reading = null;
    _soundEnded = now();
    _transport?.interrupt(fade: fade);
    _readingOver(fade ? fadeOutMs : 0);
  }

  Future<void> _read(String messageId, int from, bool byVoice) async {
    final message = _messageOf(messageId);
    final content = message?.content ?? '';
    final text = from < content.length ? content.substring(from) : '';
    final over = _transport;
    // Nothing to say: a reading that goes on is left as it is, and its microphone with it.
    if (over == null || message == null || speakableText(text).trim().isEmpty) {
      if (_reading == null) _listen();
      return;
    }
    _stopSound();
    _stopCountdown();
    final mine = VoiceTurnsReading(messageId: messageId, from: from, byVoice: byVoice);
    final sessionId = chat.value.sessionId;
    _reading = mine;
    _readingText = speakableText(text);
    _seen.add(messageId);
    // Another reading: that nothing of it comes back is to be shown anew, and a strike of long ago
    // is forgotten.
    _gate?.newReading();
    _clearSettle();
    _probing = false;
    _over = _Spoken();
    if (_strikes > 0) {
      _clean = _struck ? 0 : _clean + 1;
      if (_clean >= echoGateStrikeReadings) _strikes = _clean = 0;
    }
    _struck = false;
    _blocked = bargeInBlocked?.call() ?? false;
    final closedOver = _mode == VoiceTurnsBargeIn.off;
    // `auto`: nothing said while it sounds is ever taken, whether the microphone is open or not.
    if (_gated) {
      _standBy();
    } else {
      over.standBy(false);
    }
    // `auto` records after it no sooner than `off` would, which closes the microphone here and
    // opens it after: how long that takes is to be known, so the first time it does the same.
    if (closedOver || (_gated && _reopenMs == null)) _mute();
    _to(VoiceTurnsStatus.reading);
    if (!closedOver) {
      await _unmute();
      if (!identical(_reading, mine)) return;
    }
    chat.markHeard(messageId, null);
    final marked = _marked = over.say(text, lang: message.lang).then((result) {
      // Where it stopped is kept, whatever stopped it.
      if (!result.completed) {
        chat.markHeard(
          messageId,
          resumeOffset(content, from + result.spoken.length),
          sessionId: sessionId,
        );
      }
    });
    await marked;
    if (!identical(_reading, mine)) return;
    _reading = null;
    _soundEnded = now();
    _readingOver(0);
    _listen();
  }

  /// The person's turn.
  void _listen() {
    if (!_on || _status == VoiceTurnsStatus.paused) return;
    if (_running) return _work();
    _waiting = null;
    _asked = null;
    unawaited(_unmute());
    if (_segments.isNotEmpty) {
      _startCountdown();
    } else {
      _to(VoiceTurnsStatus.listening);
    }
  }

  // ── the reading as the reference (`auto`) ──

  /// `auto` is `off` from now on: the microphone is closed over a reading that goes on.
  void _closeOverReading() {
    if (_status == VoiceTurnsStatus.reading) {
      _probing = false;
      _transport?.duck(1);
      _mute();
    }
    _publish();
  }

  /// A reading was turned down for what the gate then found to be the reading itself.
  void _strike() {
    _struck = true;
    if (_fellBack || ++_strikes < echoGate.strikes) return;
    _fellBack = true;
    _closeOverReading();
  }

  /// Over a reading, all the gate may do is stop it: where it takes what is heard for the person
  /// the reading is turned down, and stopped where the microphone does not follow it down.
  void _watch(EchoGateVerdict verdict) {
    final gate = _gate!;
    if (!_probing) {
      if (verdict != EchoGateVerdict.voice) return;
      _probing = true;
      gate.probe(fadeOutMs);
      _transport?.duck(echoGate.duckVolume);
      return;
    }
    final told = gate.probed;
    if (told == null && gate.probing) return;
    _probing = false;
    // Each verdict is acted on once. One that could not tell leaves it to what is heard now.
    if (told == EchoGateProbe.person || (told == null && verdict == EchoGateVerdict.voice)) {
      _stopSound(true);
      return _listen();
    }
    _transport?.duck(1);
    // The microphone followed: it was the reading.
    if (told == EchoGateProbe.echo) _strike();
  }

  /// After a reading: the microphone records again at a quiet moment once its echo can no longer
  /// come, and no sooner than `off` would: [echoTailMs], and what the microphone takes to open.
  /// Anything like speech before that starts the quiet anew, whether it is the echo or not: what
  /// began then is not taken. Where something they said was not taken, or their voice stopped the
  /// reading, the quiet is longer and they are asked to say it again: a sentence with a pause in it
  /// is not taken from the pause on. After [voiceTurnsSettleMostMs] only a voice holds it off
  /// ([_settledLong]).
  void _settling(VoiceFrame frame, num at, EchoGateVerdict? verdict) {
    final settle = _settle!;
    final gate = _gate!;
    final long = at >= settle.ended + voiceTurnsSettleMostMs;
    if (frame.speech) {
      settle.last = at;
      if (frame.voiced != false) settle.toned = at;
      // What the reading's echo cannot be was said by them, and is not taken.
      if (verdict == EchoGateVerdict.voice || gate.louder || at >= settle.ended + settle.echoed) {
        settle.said.hear(frame, at);
      }
      if (!long) return;
    }
    if (at < settle.ended + math.max(echoTailMs + (_reopenMs ?? 0), gate.tailMs)) return;
    if (at - (long ? settle.toned : settle.last) >= _quietFor(settle, at)) _recordAgain();
  }

  /// A reading's audio as the gate takes it: had before it sounds, or `auto` is given up.
  Future<void> _keepReference(SpeechAudio audio) async {
    final mine = _session;
    try {
      final sound = await echoGate.decodeReference(audio);
      if (sound == null) throw const FormatException('No samples');
      _references[audio] = bandFrames(sound.samples, sound.sampleRate);
    } catch (_) {
      if (mine != _session || _unreadable) return;
      _unreadable = true;
      _closeOverReading();
    }
  }

  /// [synthesize], with each reading's audio kept as the reference.
  SynthesizeSpeech? _referenced() {
    final make = synthesize;
    if (make == null || !_decodes) return make;
    return (text, {lang, required signal}) async {
      final audio = await make(text, lang: lang, signal: signal);
      if (!_unreadable && !_fellBack) await _keepReference(audio);
      return audio;
    };
  }

  /// A frame of the microphone through the echo gate.
  VoiceFrame _judge(VoiceFrame frame) {
    final gate = _gate;
    if (gate == null || _deaf) return frame;
    final lag = lagOf(frame);
    final at = now() - lag;
    final bands = frame.bands;
    EchoGateVerdict? verdict;
    if (bands != null) {
      final sounding = _transport?.sounding;
      final played = sounding == null ? null : _references[sounding.audio];
      final ms = sounding?.ms;
      verdict = gate.push(
        EchoGateFrame(
          ms: frame.ms,
          at: at,
          mic: bands,
          ref: played == null || ms == null
              ? null
              : _referenceAt(played, ms - lag, sounding!.volume),
          // Something sounds, and the player does not say where it is.
          unknown: sounding != null && ms == null,
          voiced: frame.voiced,
        ),
      );
      if (!_banded) {
        _banded = true;
        _publish();
      }
    } else if (!_unbanded && !_banded) {
      _unbanded = true;
      _publish();
    }
    if (verdict != null && _reading != null && _mode == VoiceTurnsBargeIn.auto) {
      if (verdict == EchoGateVerdict.voice || gate.louder) _over.hear(frame, at);
      _watch(verdict);
    }
    if (_settle != null) _settling(frame, at, verdict);
    return frame;
  }

  // ── the agent's turn ──

  void _work() {
    if (_status != VoiceTurnsStatus.working && _status != VoiceTurnsStatus.asking) {
      _stopSound();
      _stopCountdown();
      _mute();
      _to(VoiceTurnsStatus.working);
    }
    _approvalsStep(chat.value);
  }

  bool _byVoiceAllowed(ApprovalView request) =>
      approvals != VoiceTurnsApprovals.card &&
      request.skill == null &&
      request.app == null &&
      request.change == null;

  void _approvalsStep(AgentSnapshot s) {
    if (!_on || _status == VoiceTurnsStatus.paused) return;
    final pending = s.pendingApprovals;
    if (_asked case final gone? when !pending.any((a) => a.id == gone)) {
      _asked = null;
      _approvals?.cancel(gone);
    }
    // Another card came while one is asked about: a yes would no longer say which, so the asking ends.
    if (_asked case final gone? when pending.any((a) => a.id != gone && !_handled.contains(a.id))) {
      _asked = null;
      _handled.remove(gone);
      _approvals?.cancel(gone);
    }
    for (final request in pending) {
      if (_handled.contains(request.id)) continue;
      final step = voiceAutopilotStep(
        request,
        autopilot: _autopilot,
        mode: s.approvalMode,
        undoable: voiceUndoableTools.contains(request.name),
        earlier: _earlier.contains(request.id),
      );
      if (step != VoiceAutopilotStep.run) continue;
      _handled.add(request.id);
      final mine = _session;
      // Not from inside the chat's own notification.
      scheduleMicrotask(() {
        if (mine != _session) return;
        if (chat.value.pendingApprovals.any((a) => a.id == request.id)) chat.approve(request.id);
      });
    }
    // A spoken yes answers the one card on the screen. With several the person cannot say which,
    // so each waits for its buttons.
    final open = pending.where((a) => !_handled.contains(a.id)).toList();
    final next = open.length == 1 && _byVoiceAllowed(open.single) ? open.single : null;
    if (_asked == null && next != null) unawaited(_ask(next));
    _waiting = s.pendingQuestions.isNotEmpty
        ? VoiceTurnsWaiting.question
        : _asked == null && pending.any((a) => !_handled.contains(a.id) || !_byVoiceAllowed(a))
        ? VoiceTurnsWaiting.card
        : null;
    if (_asked != null) {
      _to(VoiceTurnsStatus.asking);
    } else if (_status == VoiceTurnsStatus.asking) {
      _mute();
      _to(VoiceTurnsStatus.working);
    } else {
      _publish();
    }
  }

  Future<void> _ask(ApprovalView request) async {
    final mine = _session;
    _asked = request.id;
    _handled.add(request.id);
    _to(VoiceTurnsStatus.asking);
    await _unmute();
    final approvals = _approvals;
    if (mine != _session || _asked != request.id || approvals == null) return;
    final result = await approvals.request(
      VoiceApprovalRequest(
        id: request.id,
        // Never said aloud: the card shows it, the mode only listens for the answer.
        question: words.mayI(words.describe(request), null),
      ),
    );
    if (mine != _session) return;
    if (result.reason == VoiceApprovalReason.spoken) {
      if (result.decision == VoiceApprovalDecision.allow) {
        // Once: a spoken yes never remembers.
        chat.approve(request.id);
      } else {
        chat.deny(request.id, 'denied by voice');
      }
    }
  }

  Future<VoiceApprovalVerdict> _readReply({
    required String question,
    required String reply,
    required AbortSignal signal,
  }) async {
    final verdict = await chat.decide(
      approvalReplyQuestion(question: question, reply: reply),
      signal: signal,
    );
    switch (verdict) {
      case 'allow':
        return VoiceApprovalVerdict.allow;
      case 'deny':
        return VoiceApprovalVerdict.deny;
      case 'none':
        return VoiceApprovalVerdict.none;
      case null:
        // No model to ask: a plain yes, a plain no or a stop, and nothing else.
        if (isMadeOfVoicePhrases(reply, words.allowPhrases)) return VoiceApprovalVerdict.allow;
        return isMadeOfVoicePhrases(reply, [...words.denyPhrases, ...words.stopPhrases])
            ? VoiceApprovalVerdict.deny
            : VoiceApprovalVerdict.unclear;
      default:
        return VoiceApprovalVerdict.unclear;
    }
  }

  // ── what was heard ──

  /// [interrupting]: these words stop the reading going on ([VoiceTurnsBargeIn.confirmed]).
  void _heard(String text, bool interrupting) {
    // The answer whose reading these words stop, or the last one where its reading stopped.
    final answer = _lastAnswer();
    final unfinished = interrupting
        ? _reading?.messageId
        : answer?.heardUpTo != null
        ? answer!.id
        : null;
    if (isVoicePhrase(text, words.stopPhrases)) {
      _stopSound(true);
      _stopCountdown();
      _segments = [];
      return _listen();
    }
    final segment = _Segment(text);
    _segments.add(segment);
    if (unfinished != null) {
      final mine = _session;
      segment.intent = chat
          .decide(turnIntentQuestion(text), signal: _decisions.signal, timeoutMs: _decideTimeoutMs)
          .then<String?>((v) => v, onError: (Object _) => null)
          .then((intent) async {
            // The place of the reading these words stopped.
            await _marked;
            segment.intent = null;
            if (mine != _session || !_segments.contains(segment)) return;
            if (intent == 'finish' || intent == 'stop') {
              _segments.remove(segment);
              if (_segments.isEmpty) {
                _stopCountdown();
                if (intent == 'finish') return _finish(unfinished, true);
                return _listen();
              }
            }
            if (_due) {
              _sendNow();
            } else {
              _publish();
            }
          });
    }
    if (_status == VoiceTurnsStatus.listening ||
        _status == VoiceTurnsStatus.countdown ||
        _status == VoiceTurnsStatus.reading) {
      // Said over the reading, or heard just before it was to sound: it does not sound over what
      // is to be sent. A reading stopped so leaves the microphone open: the countdown is held by
      // speaking.
      final stopped = _reading != null;
      _stopSound(true);
      _startCountdown();
      if (stopped) unawaited(_unmute());
    } else {
      _publish();
    }
  }

  void _finish(String? messageId, bool byVoice) {
    if (!_on || _status == VoiceTurnsStatus.working || _status == VoiceTurnsStatus.asking) return;
    final message = messageId != null ? _messageOf(messageId) : _lastAnswer();
    final from = message?.heardUpTo;
    if (message == null || from == null) return;
    if (_status == VoiceTurnsStatus.paused) _status = VoiceTurnsStatus.listening;
    unawaited(_read(message.id, from, byVoice));
  }

  /// Whether what was heard over a reading ([near]: its sentences then) is the reading.
  bool _isOwn(String said, String read, String? near) {
    if (bargeIn != VoiceTurnsBargeIn.confirmed || near == null) {
      return isOwnReading(said, read);
    }
    // "Stop" must stop: it is the reading's only where the very word is being read.
    if (isVoicePhrase(said, words.stopPhrases)) {
      final text = {for (final w in wordsOf(near)) w.word};
      return wordsOf(said).every((w) => text.contains(w.word));
    }
    return isOwnReading(said, read) || isReadingEcho(said, near);
  }

  // ── the chat ──

  void _onChat() {
    if (!_on) return;
    if (chat.disposed || chat.value.sessionId != _chatId) {
      _end(VoiceTurnsCloseReason.left);
      return;
    }
    final s = chat.value;
    final was = _running;
    _running = s.isRunning;
    // (Looked at again once the microphone is open.)
    if (_status == VoiceTurnsStatus.opening || _status == VoiceTurnsStatus.paused) return;
    if (_running) return _work();
    if (!was) return _publish();
    // The agent's turn is over: its answer is read, unless it was stopped or failed.
    final answer = _lastAnswer();
    final fresh = answer != null && !_seen.contains(answer.id);
    for (final message in s.messages) {
      if (!message.pending) _seen.add(message.id);
    }
    _waiting = null;
    if (_asked case final asked?) {
      _approvals?.cancel(asked);
      _asked = null;
    }
    _status = VoiceTurnsStatus.listening;
    if (fresh &&
        !answer.pending &&
        !answer.error &&
        !answer.stopped &&
        answer.content.trim().isNotEmpty) {
      unawaited(_read(answer.id, 0, false));
    } else {
      _listen();
    }
  }

  // ── on and off ──

  void _hold() {
    _lock = wakeLock().then<void Function()?>((v) => v, onError: (Object _) => null);
  }

  void _letGo() {
    _lock?.then((release) => release?.call()).ignore();
    _lock = null;
  }

  String _end(VoiceTurnsCloseReason reason, [Object? error]) {
    if (!_on) return '';
    final left = _wordsNow();
    _session++;
    _status = VoiceTurnsStatus.off;
    _closed = (reason: reason, error: error);
    _stopCountdown();
    _stopOpening();
    _silence?.call();
    _ending?.call();
    _ticking?.call();
    _segments = [];
    _partial = '';
    _talking.clear();
    _overReading.clear();
    _clearSettle();
    _stopDevices?.call();
    _stopDevices = null;
    _gate = null;
    _reading = null;
    _waiting = null;
    _asked = null;
    _autopilot = false;
    _decisions.abort();
    _approvals?.close();
    _approvals = null;
    // Stops the reading first, which tells where it stopped.
    final transport = _transport;
    _transport = null;
    try {
      transport?.close();
    } catch (_) {
      // What the host's own parts throw: it is off all the same.
    }
    chat.removeListener(_onChat);
    _release?.call();
    _release = null;
    _letGo();
    _publish();
    return left;
  }

  /// Switch on: call it inside the person's tap. Fails when it cannot listen.
  Future<void> start() async {
    if (_disposed) throw StateError('The voice mode is disposed');
    if (_on) return;
    final mine = ++_session;
    final s = chat.value;
    _chatId = s.sessionId;
    _running = s.isRunning;
    _segments = [];
    _closed = null;
    _problem = null;
    _seconds = 0;
    _soundEnded = double.negativeInfinity;
    _gate = _decodes ? EchoGate(echoGate) : null;
    _stopDevices?.call();
    _stopDevices = _gate != null ? echoGate.onDeviceChange(() => _gate?.newRoute()) : null;
    _deaf = false;
    _opened = Future.value();
    _shut = false;
    _reopenMs = null;
    _banded = _unbanded = _unreadable = _fellBack = _blocked = false;
    _unheard.clear();
    _strikes = _clean = 0;
    _struck = _probing = false;
    _over = _Spoken();
    _clearSettle();
    _startedAt = now();
    _decisions = AbortController();
    _handled.clear();
    _earlier.clear();
    for (final a in s.pendingApprovals) {
      _earlier.add(a.id);
    }
    _seen.clear();
    for (final message in s.messages) {
      if (!message.pending) _seen.add(message.id);
    }
    final writes = chat.askAboutWrites();
    _release = writes;
    _autopilot = _wantsAutopilot && writes != null;
    _approvals = VoiceApprovals(
      // The card waits as long as it likes; an unclear reply is no answer.
      VoiceApprovalOptions(
        read: _readReply,
        timeoutMs: double.infinity,
        maxAsks: 1 << 30,
        echoGuardMs: _echoGuardMs,
      ),
      ask: (_, {required signal, required onStart}) {
        onStart();
        return Future.value(true);
      },
      now: now,
      setTimer: (run, ms) => ms.isFinite ? setTimer(run, ms) : () {},
    );
    final mic = ChainedTransport(
      inputs: [
        VoiceInput(
          detector: _metered(input.detector),
          record: input.record,
          source: input.source,
          partials: input.partials,
        ),
      ],
      transcribe: transcribe,
      respondTo: (_, {required source, required signal}) => const Stream.empty(),
      synthesize: _referenced(),
      createPlayer: createPlayer,
      speak: speak,
      bargeInMs: bargeInMs,
      bargeInVoicedMs: bargeInVoicedMs,
      stopOn: bargeIn == VoiceTurnsBargeIn.confirmed || _decodes
          ? VoiceStopOn.words
          : VoiceStopOn.sound,
      setTimer: setTimer,
      fadeOutMs: fadeOutMs,
      lang: lang,
      langNow: langNow ?? _chatLanguage,
      endpointer: endpointer ?? _turnEndpointer,
      openingGuardMs: openingGuardMs,
      now: now,
    );
    _transport = mic;
    _status = VoiceTurnsStatus.opening;
    _publish();
    _hold();
    chat.addListener(_onChat);
    if (maxDurationMs case final ms? when ms > 0) {
      _ending = setTimer(() => _end(VoiceTurnsCloseReason.time), ms);
    }
    _tick();
    try {
      // Inside the tap: nothing was awaited before this.
      await mic.open(_Handlers(this), echoGuardMs: _echoGuardMs);
    } catch (err) {
      if (mine == _session) _end(VoiceTurnsCloseReason.error, err);
      rethrow;
    }
    if (mine != _session || _status != VoiceTurnsStatus.opening) return;
    _status = VoiceTurnsStatus.listening;
    if (_running) {
      _work();
    } else {
      _to(VoiceTurnsStatus.listening);
    }
  }

  VoiceActivityDetector _metered(VoiceActivityDetector inner) {
    void level(num value) {
      for (final meter in [..._meters]) {
        meter(value.toDouble());
      }
    }

    return inner is PausableVoiceDetector
        ? _PausableMetered(inner, level, _judge)
        : _Metered(inner, level, _judge);
  }

  /// Switch off; gives back the words not sent.
  String stop() => _end(VoiceTurnsCloseReason.stopped);

  /// The countdown: drop what was said.
  void cancel() {
    if (_status != VoiceTurnsStatus.countdown) return;
    _stopCountdown();
    _segments = [];
    _to(VoiceTurnsStatus.listening);
  }

  /// The countdown: send at once.
  void sendNow() {
    if (_status == VoiceTurnsStatus.countdown || _status == VoiceTurnsStatus.listening) _sendNow();
  }

  /// The person taps the message box; gives back the words not sent, to put there.
  String pause() {
    if (!_on || _status == VoiceTurnsStatus.paused) return '';
    final left = _wordsNow();
    _stopCountdown();
    _segments = [];
    _status = VoiceTurnsStatus.paused;
    _stopSound();
    if (_asked case final gone?) {
      _asked = null;
      _handled.remove(gone);
      _approvals?.cancel(gone);
    }
    _waiting = null;
    _mute();
    _to(VoiceTurnsStatus.paused);
    return left;
  }

  /// They sent what they wrote, or go on.
  void resume() {
    if (_status != VoiceTurnsStatus.paused) return;
    _running = chat.value.isRunning;
    _status = VoiceTurnsStatus.listening;
    _listen();
  }

  /// Stop the reading; where it stopped is kept. The microphone then listens.
  void stopReading() {
    if (_status != VoiceTurnsStatus.reading) return;
    _stopSound();
    _listen();
  }

  /// From here on the calls the agent asks about wait for the person.
  void autopilotOff() {
    if (!_autopilot) return;
    _autopilot = false;
    _publish();
  }

  /// Read an answer aloud, from its start.
  void read(String messageId) {
    if (!_on ||
        _status == VoiceTurnsStatus.working ||
        _status == VoiceTurnsStatus.asking ||
        _status == VoiceTurnsStatus.opening) {
      return;
    }
    if (_status == VoiceTurnsStatus.paused) _status = VoiceTurnsStatus.listening;
    _segments = [];
    unawaited(_read(messageId, 0, false));
  }

  /// Read on from where the reading stopped (`ChatMessageView.heardUpTo`).
  void finishReading([String? messageId]) => _finish(messageId, false);

  /// Stop, and take nothing more.
  @override
  void dispose() {
    if (_disposed) return;
    _end(VoiceTurnsCloseReason.stopped);
    _disposed = true;
    _meters.clear();
    super.dispose();
  }
}

/// Hands the microphone's level on beside its frames, each through the echo gate.
class _Metered extends VoiceActivityDetector {
  _Metered(this.inner, this.onLevel, this.judge);
  final VoiceActivityDetector inner;
  final void Function(num level) onLevel;
  final VoiceFrame Function(VoiceFrame frame) judge;

  @override
  FutureOr<void> start(
    void Function(VoiceFrame frame) onFrame,
    void Function(Object error) onError,
  ) => inner.start((frame) {
    onLevel(frame.level ?? 0);
    onFrame(judge(frame));
  }, onError);

  @override
  void stop() => inner.stop();
}

class _PausableMetered extends _Metered implements PausableVoiceDetector {
  _PausableMetered(PausableVoiceDetector super.inner, super.onLevel, super.judge);

  @override
  void pause() => (inner as PausableVoiceDetector).pause();

  @override
  Future<void> resume() => (inner as PausableVoiceDetector).resume();
}

class _Handlers extends VoiceTransportHandlers {
  _Handlers(this.t);
  final VoiceTurns t;

  @override
  void onUtteranceStart({required String id, required VoiceSource source, required num agoMs}) {
    t._talking.add(id);
    final tail =
        t._mode == VoiceTurnsBargeIn.confirmed && t.now() - agoMs < t._soundEnded + t.echoTailMs;
    if (t._reading != null || tail) t._overReading[id] = t._readingText;
    t._problem = null;
    t._approvals?.utteranceStarted(id: id, source: source, at: t.now() - agoMs);
    if (t._status == VoiceTurnsStatus.countdown) {
      t._stopCountdown();
      t._status = VoiceTurnsStatus.listening;
    }
    t._watchSilence();
    t._publish();
  }

  @override
  void onUtteranceEnd(String id) {}

  @override
  void onPartialTranscript(String id, String text) {
    t._partial = text;
    t._publish();
  }

  @override
  void onTranscript(String id, String raw, {bool incomplete = false, String? over}) {
    t._talking.remove(id);
    t._partial = '';
    final began = t._overReading.remove(id);
    // Its own voice through the loudspeaker is nobody's message.
    final unheard = t._unheard.remove(id);
    final own = unheard || (began != null && t._isOwn(raw, began, over));
    final text = own ? '' : raw.trim();
    // A yes or a no belongs to the request; nothing said meanwhile becomes a message.
    if (t._status == VoiceTurnsStatus.asking) {
      t._approvals?.utteranceEnded(id, text, incomplete: incomplete);
      return t._publish();
    }
    t._approvals?.utteranceEnded(id, '');
    final interrupting =
        t._status == VoiceTurnsStatus.reading &&
        began != null &&
        t._mode == VoiceTurnsBargeIn.confirmed;
    if (text.isNotEmpty && t._status != VoiceTurnsStatus.paused) {
      t._heard(text, interrupting);
    } else if (t._status == VoiceTurnsStatus.listening && t._segments.isNotEmpty) {
      t._startCountdown();
    } else {
      t._watchSilence();
      t._publish();
    }
  }

  @override
  void onAgentSpeech(bool speaking) => t._approvals?.agentSpeaking(speaking);

  // The reading ends by itself then: `say` returns what was said, and `_read` takes the turn back.
  @override
  void onBargeIn() {}
  @override
  void onTurnStart(String id) {}
  @override
  void onTurnEnd(VoiceTurn turn) {}
  @override
  void onFunctionCall({required String id, required String name, required Object? arguments}) {}
  @override
  void onFunctionCallCancelled(String id) {}
  @override
  void onReconnecting(bool reconnecting) {}

  @override
  void onError(Object error, {required bool fatal, String? utterance}) {
    if (fatal) {
      t._end(VoiceTurnsCloseReason.error, error);
      return;
    }
    // A recognition that failed says nothing of a reading: it goes on.
    final speech = utterance == null && t._reading != null;
    t._problem = speech ? VoiceTurnsProblem.speech : VoiceTurnsProblem.transcribe;
    if (speech) t._transport?.interrupt();
    t._publish();
  }
}
