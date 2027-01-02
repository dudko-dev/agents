// The transport made of separate calls: a port of agent-web-ui's `voice/chained-transport.ts`. The
// recording of an utterance -> `transcribe` -> `respond` -> its sentences -> `synthesize` (or a
// voice of the device, `speak`). Works with any provider of each; the answer starts after its first
// sentence, not after its last.

import 'dart:async';
import 'dart:math' as math;

import 'package:dudko_agent/dudko_agent.dart' show AbortController, AbortSignal;

import '../recognizer.dart' show TranscribeAudio;
import '../record.dart';
import '../speak.dart';
import 'approvals.dart';
import 'clock.dart';
import 'endpointer.dart';
import 'sentences.dart';
import 'opening.dart';
import 'speech_queue.dart';
import 'transport.dart';

/// One microphone (or a call's sound) the transport listens to.
class VoiceInput {
  const VoiceInput({required this.detector, required this.record, this.source, this.partials});

  /// Whose voice comes through it. Only the owner stops the agent and answers a request for
  /// approval. The owner's when it is the only input; with several, each must say.
  final VoiceSource? source;
  final VoiceActivityDetector detector;

  /// Start recording it. It is recorded while the session listens; only an utterance's recording
  /// goes to `transcribe`, with a few seconds of quiet before it at most, the rest is thrown away.
  /// Called every two seconds, and two run side by side for a moment: record from ONE open
  /// microphone, and let it go in the detector's `stop`.
  final Future<Recording> Function() record;

  /// Words recognized while they are spoken, for the screen alone: they reach `onPartial` while an
  /// utterance is open, and `transcribe` gives the words that count. Called once, as the transport
  /// opens; what is told between utterances or after the end is ignored.
  final void Function(void Function(String text) onWords)? partials;
}

/// The answer to an utterance, as it is written. A stream with nothing stays silent (somebody else
/// in a call was speaking). `signal` is aborted when the answer is stopped.
typedef VoiceRespond =
    Stream<String> Function(
      String text, {
      required VoiceSource source,
      required AbortSignal signal,
    });

/// What stops what is being said when somebody speaks over it ([ChainedTransport.stopOn]).
enum VoiceStopOn {
  /// Their sound, once it is long enough.
  sound,

  /// Nothing by itself: every utterance over it is written down, and the host stops it
  /// ([ChainedTransport.interrupt]) when the words say so - an echo that the recognizer makes
  /// nothing of stops nothing. For a host that reads texts (`say`).
  words,
}

/// After the microphone was opened again ([ChainedTransport.mute]) the echo canceller settles anew.
const _reopenGuardMs = 800;

/// With [VoiceStopOn.words]: a sentence that ended this long before an utterance began is "just
/// before".
const _justBeforeMs = 1500;

/// In quiet a new recording is started this often: how much of it an utterance can bring along.
const _renewMs = 2000;

/// A recording has the beginning of an utterance only when it ran this long before the utterance
/// was noticed; with less, words may be missing. A detector may be 300 ms late without saying so
/// (`lagMs`), and a recorder captures a moment after it says that it runs.
const _onsetMs = 300 + 50;

class _Take {
  _Take(this.recording, this.asked);
  final Future<Recording> recording;

  /// When it was asked for: it holds nothing older.
  final num asked;

  /// When it ran.
  num? from;

  /// It has whatever begins [at] or later.
  bool has(num at) => from != null && from! <= at - _onsetMs;
}

class _Turn {
  _Turn(this.id);
  final String id;
  var text = '';
  final items = <SpeechItem>[];
  final controller = AbortController();
  var over = false;
}

final _letters = RegExp(r'[\p{L}\p{N}]', unicode: true);

class _Utterance {
  _Utterance({
    required this.id,
    required this.at,
    required this.take,
    required this.over,
    required this.turn,
  });
  final String id;
  final num at;
  final _Take? take;

  /// Said under the agent's voice, and under which answer.
  final bool over;
  final _Turn? turn;
  var bargedIn = false;

  /// It was long enough to stop the agent, and had no voice in it.
  var doubted = false;

  /// With [VoiceStopOn.words]: the sentences that sounded while it was heard, or just before.
  final under = <String>{};
}

/// `createChainedTransport`. [transcribe] is the speech-to-text call, [lang] the person's language
/// (BCP-47): a hint for recognition, and the voice for texts in its script. [synthesize] with
/// [createPlayer], or [speak]: see [SpeechQueue].
class ChainedTransport extends VoiceTransport {
  ChainedTransport({
    required this.inputs,
    required this.transcribe,
    required this.respondTo,
    this.synthesize,
    this.createPlayer,
    this.speak,
    this.bargeInMs = bargeInAfterMs,
    this.bargeInVoicedMs = bargeInAfterVoicedMs,
    this.fadeOutMs = voiceFadeOutMs,
    this.stopOn = VoiceStopOn.sound,
    this.lang,
    this.langNow,
    this.endpointer = const EndpointerOptions(),
    this.openingGuardMs = voiceOpeningGuardMs,
    this.now = voiceNow,
    this.setTimer = voiceTimer,
  }) {
    if (inputs.isEmpty) throw ArgumentError('ChainedTransport needs an input');
    // Nobody is taken for the owner by an omission.
    if (inputs.length > 1 && inputs.any((i) => i.source == null)) {
      throw ArgumentError('ChainedTransport: with several inputs each needs its source');
    }
  }

  final List<VoiceInput> inputs;
  final TranscribeAudio transcribe;
  final VoiceRespond respondTo;
  final SynthesizeSpeech? synthesize;
  final SpeechAudioPlayer Function()? createPlayer;
  final SpeakText? speak;
  final num bargeInMs;
  final num bargeInVoicedMs;

  /// The sentence the person speaks over dies away over this long instead of stopping
  /// mid-syllable (0: at once): see [SpeechQueue].
  final num fadeOutMs;
  final VoiceStopOn stopOn;

  final String? lang;

  /// The language of now where it may change while the conversation goes (a chat's own): asked at
  /// each use; null from it: [lang].
  final String? Function()? langNow;
  String? get _lang => langNow?.call() ?? lang;

  /// When an utterance ends.
  final EndpointerOptions endpointer;

  /// The first this many ms the assistant is heard in a conversation, its own sound cannot interrupt
  /// it: the echo canceller has not settled yet. What the owner's microphone hears meanwhile is not
  /// taken for speech. 0: none.
  final num openingGuardMs;

  /// A monotonic clock in ms (tests).
  final num Function() now;

  /// Its timers, where the queue turns a volume down step by step (tests).
  final void Function() Function(void Function() run, num ms) setTimer;

  _Listening? _session;
  _Listening get _running => _session ?? (throw StateError('The voice transport is not open'));

  @override
  Future<void> open(VoiceTransportHandlers handlers, {required num echoGuardMs}) async {
    if (_session != null) throw StateError('The voice transport is already open');
    final mine = _session = _Listening(this, handlers, echoGuardMs);
    try {
      await mine.open();
    } catch (_) {
      if (_session == mine) _session = null;
      try {
        mine.close();
      } catch (_) {
        // The failure to open is what is told.
      }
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
      _running.respond(text, source);

  @override
  Future<SpokenText> say(String text, {String? lang}) => _running.say(text, lang);

  @override
  Future<SpokenText> ask(
    String text, {
    required AbortSignal signal,
    required void Function() onStart,
  }) => _running.ask(text, signal, onStart);

  @override
  void hold(bool on) => _session?.hold(on);

  /// [fade]: what is being said dies away ([fadeOutMs]), as when somebody speaks over it.
  @override
  void interrupt({bool fade = false}) => _session?.interrupt(fade);

  /// Close the microphone, or open it again: while closed nothing is heard, recorded or kept, and
  /// what was heard of an utterance that had not ended is dropped. Of an open session. A detector
  /// that is a [PausableVoiceDetector] lets the device's microphone go meanwhile. Fails when it
  /// cannot be had again.
  Future<void> mute(bool on) => _running.mute(on);

  /// Stand by, or stop standing by: the detector goes on, and nothing of what it hears is taken for
  /// an utterance, recorded or kept. An utterance under way is dropped; what was recorded is thrown
  /// away. Afterwards the recording is a new one, with nothing from before in it.
  void standBy(bool on) => _session?.standBy(on);

  /// [SpeechQueue.duck]: turn what is said down to this part of its volume (1: back up).
  void duck(double to) => _session?.queue.duck(to);

  /// [SpeechQueue.sounding]: the audio heard now, how far into it, and at what volume.
  ({SpeechAudio audio, num? ms, double volume})? get sounding => _session?.queue.sounding;

  /// [SpeechQueue.duckable]: whether it can be turned down.
  bool? get duckable => _session?.queue.duckable;

  /// [SpeechQueue.timed]: whether its player tells where it is.
  bool? get timed => _session?.queue.timed;
}

class _Listening {
  _Listening(this.o, this.handlers, this.echoGuardMs);
  final ChainedTransport o;
  final VoiceTransportHandlers handlers;
  final num echoGuardMs;

  final closing = AbortController();
  bool get closed => closing.signal.aborted;

  /// Utterances under way, of anybody.
  final talking = <String>{};
  var ids = 0;
  var held = false;
  var muted = false;
  var standing = false;
  _Turn? turn;
  late var openingGuard = OpeningGuard(o.openingGuardMs);

  /// Utterances of others waiting for their answer.
  final waiting = <({String text, VoiceSource source})>[];

  bool get byWords => o.stopOn == VoiceStopOn.words;

  /// With [byWords]: the last sentences that sounded, and when each was last heard.
  var sounded = <({String text, num at})>[];

  /// What the agent is heard to say now.
  void noteSounding() {
    final text = queue.speaking ? queue.current?.text : null;
    if (text == null) return;
    final last = sounded.lastOrNull;
    sounded = [
      ...(last?.text == text ? sounded.take(sounded.length - 1) : sounded),
      (text: text, at: o.now()),
    ];
    if (sounded.length > 3) sounded = sounded.sublist(sounded.length - 3);
    for (final channel in channels) {
      channel.utterance?.under.add(text);
    }
  }

  late final channels = [for (final input in o.inputs) _Channel(this, input)];
  late final queue = SpeechQueue(
    synthesize: o.synthesize,
    createPlayer: o.createPlayer,
    speak: o.speak,
    bargeInMs: o.bargeInMs,
    bargeInVoicedMs: o.bargeInVoicedMs,
    fadeOutMs: o.fadeOutMs,
    now: o.now,
    setTimer: o.setTimer,
    canStart: ({required urgent}) => !closed && talking.isEmpty && (urgent || !held),
    onSpeaking: (speaking) {
      handlers.onAgentSpeech(speaking);
      // What the microphones hear of it must not be in the recording of a later utterance.
      if (!speaking) {
        for (final channel in channels) {
          channel.forget(o.now() + echoGuardMs);
        }
      }
    },
    onBargeIn: () {
      for (final channel in channels) {
        channel.utterance?.bargedIn = true;
      }
      stopTurn();
      handlers.onBargeIn();
    },
    onFailed: (item, error) {
      if (turn?.items.contains(item) ?? false) {
        stopTurn(error);
      } else {
        handlers.onError(error, fatal: false);
      }
    },
  );

  Future<void> open() async {
    // At once, while the tap still counts.
    queue.unlock();
    await Future.wait([for (final channel in channels) channel.open()], eagerError: true);
  }

  void close() {
    if (closed) return;
    (Object, StackTrace)? failure;
    void step(void Function() run) {
      try {
        run();
      } catch (error, stack) {
        failure ??= (error, stack);
      }
    }

    // Every microphone is let go of, whatever the host's own parts do.
    step(closing.abort);
    for (final channel in channels) {
      step(channel.stopRecording);
      step(channel.input.detector.stop);
    }
    step(() {
      if (turn case final t?) endTurn(t, interrupted: true);
    });
    step(queue.dispose);
    if (failure case (final error, final stack)?) Error.throwWithStackTrace(error, stack);
  }

  // ── answers ──

  void endTurn(_Turn t, {required bool interrupted, Object? error}) {
    if (t.over) return;
    t.over = true;
    if (turn == t) turn = null;
    t.controller.abort();
    queue.remove(t.items);
    final spoken = StringBuffer();
    for (final item in t.items) {
      spoken.write(item.heard);
      if (item.status != SpeechItemStatus.spoken) break;
    }
    handlers.onTurnEnd(
      VoiceTurn(id: t.id, text: t.text, spoken: '$spoken', interrupted: interrupted, error: error),
    );
  }

  void stopTurn([Object? error]) {
    final t = turn;
    if (t == null) return;
    endTurn(t, interrupted: true, error: error);
    nextTurn();
  }

  void nextTurn() {
    if (turn != null || closed || waiting.isEmpty) return;
    final (:text, :source) = waiting.removeAt(0);
    unawaited(runTurn(text, source));
  }

  Future<void> runTurn(String text, VoiceSource source) async {
    final t = turn = _Turn('turn-${++ids}');
    handlers.onTurnStart(t.id);
    final segmenter = SentenceSegmenter();
    void say(List<String> sentences) {
      for (final s in sentences) {
        if (!t.over) t.items.add(enqueue(s));
      }
    }

    final signal = t.controller.signal;
    final stopped = signal.whenAborted;
    try {
      final answer = StreamIterator(o.respondTo(text, source: source, signal: signal));
      // An answer that does not hear its signal is told, not waited for.
      unawaited(stopped.then((_) => answer.cancel().ignore()));
      while (!t.over && await answer.moveNext()) {
        if (t.over) return;
        t.text += answer.current;
        handlers.onTurnText(t.id, t.text);
        say(segmenter.push(answer.current));
      }
      say(segmenter.flush());
    } catch (error) {
      endTurn(t, interrupted: true, error: error);
      return nextTurn();
    }
    if (t.over) return;
    await Future.any([
      Future.wait([for (final item in t.items) item.done]),
      stopped,
    ]);
    endTurn(t, interrupted: false);
    nextTurn();
  }

  /// [written]: the language the text was produced in, where it differs from now's.
  SpeechItem enqueue(String text, [String? written]) => queue.enqueue(
    text,
    speech: speakableText(text),
    lang: languageOfText(text, [written, o._lang]),
  );

  SpokenText spokenOf(List<SpeechItem> items) => SpokenText(
    completed: items.isNotEmpty && items.every((i) => i.status == SpeechItemStatus.spoken),
    spoken: [for (final item in items) item.heard].join(),
  );

  void respond(String text, VoiceSource source) {
    if (closed) return;
    final utterance = (text: text, source: source);
    if (source == VoiceSource.owner) {
      if (turn case final t?) endTurn(t, interrupted: true);
      waiting.insert(0, utterance);
    } else {
      waiting.add(utterance);
    }
    nextTurn();
  }

  Future<SpokenText> say(String text, [String? written]) async {
    final segmenter = SentenceSegmenter();
    final items = [
      for (final s in [...segmenter.push(text), ...segmenter.flush()]) enqueue(s, written),
    ];
    await Future.wait([for (final item in items) item.done]);
    return spokenOf(items);
  }

  Future<SpokenText> ask(String text, AbortSignal signal, void Function() onStart) async {
    // The text as it is, not `speakableText`: a question must not lose a word of its action.
    final item = queue.enqueue(
      text,
      lang: languageOfText(text, [o._lang]),
      urgent: true,
      interruptible: false,
      onStart: onStart,
    );
    final off = signal.addListener(() => queue.remove([item]));
    await item.done;
    off();
    return spokenOf([item]);
  }

  void hold(bool on) {
    held = on;
    queue.kick();
  }

  Future<void> mute(bool on) async {
    if (closed || on == muted) return;
    muted = on;
    if (on) {
      for (final channel in channels) {
        channel.mute();
      }
      return;
    }
    openingGuard = OpeningGuard(
      math.max(openingGuard.left, math.min(o.openingGuardMs, _reopenGuardMs)),
    );
    await Future.wait([for (final channel in channels) channel.unmute()], eagerError: true);
  }

  void standBy(bool on) {
    if (closed || on == standing) return;
    standing = on;
    for (final channel in channels) {
      channel.standBy(on);
    }
    if (on) queue.kick();
  }

  void interrupt(bool fade) {
    waiting.clear();
    stopTurn();
    queue.interrupt(fade: fade);
  }
}

/// How a recognizer's interim text begins: the same while it is the same phrase.
String _firstWords(String text) =>
    text.toLowerCase().trim().split(RegExp(r'\s+')).take(2).join(' ');

/// One input, listened to.
class _Channel {
  _Channel(this.l, this.input)
    : source = input.source ?? VoiceSource.owner,
      endpointer = Endpointer(l.o.endpointer);
  final _Listening l;
  final VoiceInput input;

  /// The only input may leave it out: then it is the owner's.
  final VoiceSource source;
  Endpointer endpointer;
  num now() => l.o.now();

  /// What runs now, the oldest first: in quiet two for a moment, so that none begins too late.
  var takes = <_Take>[];

  /// The recordings of utterances that ended, until they have stopped: [close] lets them go.
  final stopping = <_Take>{};
  var opened = false;

  /// The first words of what [VoiceInput.partials] made while it stood by: the reading's.
  String? stale;

  /// Whether it ever stood by (`auto`).
  var stood = false;

  /// When the speech heard now began, as far as is known.
  num began = 0;

  /// Sound before this must not be read with an utterance that began after it.
  num clean = double.negativeInfinity;
  _Utterance? utterance;

  /// Recognition in order: the second utterance never answers before the first.
  Future<void> reading = Future.value();

  void drop(Iterable<_Take?> gone) {
    final dropped = gone.nonNulls.toSet();
    takes = takes.where((t) => !dropped.contains(t)).toList();
    for (final take in dropped) {
      take.recording.then((r) => r.cancel(), onError: (_) {});
    }
  }

  void start() {
    final take = _Take(Future.sync(input.record), now());
    takes.add(take);
    take.recording.then<void>(
      (_) => take.from = now(),
      onError: (Object error) {
        // While it opens, [open] fails with it. A take that was let go may fail.
        if (opened && !l.closed && takes.contains(take)) l.handlers.onError(error, fatal: true);
      },
    );
  }

  /// In quiet: keep a recording that has whatever begins [at] or later, and little before.
  void roll(num at) {
    final last = takes.lastOrNull;
    final time = now();
    if (last == null || time - last.asked >= _renewMs || (time >= clean && last.asked < clean)) {
      start();
    }
    final enough = takes.lastIndexWhere((t) => t.has(at));
    if (enough > 0) drop(takes.sublist(0, enough));
  }

  /// The recording for an utterance that began at [at].
  _Take? takeFor(num at) {
    // One that began after `clean` gets a recording with nothing older - or none.
    // (A millisecond more: the session reads its clock a moment after this one.)
    final allowed = at + 1 >= clean ? takes.where((t) => t.asked >= clean).toList() : takes;
    return allowed.reversed.where((t) => t.has(at)).firstOrNull ?? allowed.firstOrNull;
  }

  /// [confirm]: it has not stopped the agent; words in it do.
  Future<void> read(
    String id,
    Future<RecordedAudio>? audio, {
    required bool clipped,
    required bool confirm,
    required String under,
  }) async {
    var text = '';
    var incomplete = clipped || audio == null;
    try {
      final recorded = await audio;
      if (recorded != null && !l.closed && recorded.bytes.isNotEmpty) {
        text = (await l.o.transcribe(
          recorded,
          lang: l.o._lang ?? '',
          signal: l.closing.signal,
        )).trim();
      }
    } catch (error) {
      if (!l.closed) l.handlers.onError(error, fatal: false, utterance: id);
      text = '';
      incomplete = true;
    }
    if (l.closed) return;
    if (confirm && _letters.hasMatch(text)) l.queue.bargeIn();
    l.handlers.onTranscript(id, text, incomplete: incomplete, over: under.isEmpty ? null : under);
  }

  void begin(num agoMs) {
    final at = math.min(began, now() - agoMs);
    final take = takeFor(at);
    drop(takes.where((t) => t != take).toList());
    final u = utterance = _Utterance(
      id: 'utterance-${++l.ids}',
      at: at,
      take: take,
      // Others in a call are not the agent's echo: they are always heard.
      over: source == VoiceSource.owner && l.queue.interruptible,
      turn: l.turn,
    );
    u.under.addAll([
      for (final s in l.sounded)
        if (s.at >= at - _justBeforeMs) s.text,
    ]);
    l.talking.add(u.id);
    l.handlers.onUtteranceStart(id: u.id, source: source, agoMs: now() - at);
  }

  void finish(num durationMs) {
    final u = utterance!;
    final take = u.take;
    // Said under the agent's voice and too short to stop it - its echo, an "uh-huh": not a
    // question, also when the sentence it was said under has ended since. Not so when it did stop
    // the agent, went on for long, or the answer is over.
    final goesOn = u.turn != null ? l.turn == u.turn : l.queue.pending;
    // Long enough, but no voice in it (a breath, or a whisper): the recognizer says which.
    final confirm = u.over && !u.bargedIn && goesOn && u.doubted;
    // By words, what may be spoken over is written down too: only a click or an "uh" is not.
    final ignored =
        !confirm &&
        u.over &&
        !u.bargedIn &&
        goesOn &&
        ((l.queue.interruptible && !l.byWords) || durationMs < l.o.bargeInMs);
    // The recording began after the words did, or too close to tell.
    final clipped = !(take?.has(u.at) ?? false);
    final heardOver = u.under.join(' ');
    utterance = null;
    l.talking.remove(u.id);
    start();
    Future<RecordedAudio>? audio;
    if (ignored || take == null) {
      drop([take]);
    } else {
      // Stopped now, not when its turn to be recognized comes: it must not hear the next one.
      audio = take.recording.then((r) {
        if (!l.closed) return r.stop();
        r.cancel();
        throw MicError('failed', 'cancelled');
      });
      takes.remove(take);
      stopping.add(take);
      audio.then((_) => stopping.remove(take), onError: (_) => stopping.remove(take));
    }
    l.handlers.onUtteranceEnd(u.id);
    if (ignored) {
      l.handlers.onTranscript(u.id, '');
    } else {
      final sound = audio;
      reading = reading.then(
        (_) => read(u.id, sound, clipped: clipped, confirm: confirm, under: heardOver),
      );
    }
    l.queue.kick();
  }

  void push(VoiceFrame frame) {
    if (l.closed || l.muted || l.standing) return;
    // The first words come back before the echo canceller has settled: not speech.
    if (source == VoiceSource.owner && l.openingGuard.covers(frame.ms, l.queue.speaking)) {
      frame = VoiceFrame(
        speech: false,
        ms: frame.ms,
        lagMs: frame.lagMs,
        level: frame.level,
        voiced: frame.voiced,
        bands: frame.bands,
      );
    }
    if (l.byWords) {
      l.noteSounding();
    } else if (source == VoiceSource.owner) {
      l.queue.hear(frame);
      if (l.queue.doubted) utterance?.doubted = true;
    }
    // When the frame was heard, not when it came.
    final end = now() - lagOf(frame);
    if (endpointer.state == EndpointerState.quiet) began = end - (frame.ms > 0 ? frame.ms : 0);
    switch (endpointer.push(frame)) {
      case EndpointerStart(:final agoMs):
        begin(agoMs);
      case EndpointerEnd(:final durationMs):
        finish(durationMs);
      case final event:
        // Too short to be an utterance; it must not be read with the next one.
        if (event is EndpointerDiscard) clean = math.max(clean, end);
        if (endpointer.state == EndpointerState.quiet) roll(end);
    }
  }

  /// Nothing heard before [until] may be read with an utterance that begins after it.
  void forget(num until) => clean = math.max(clean, until);

  /// Drop the utterance under way and every recording.
  void _clear() {
    if (utterance case final u?) l.talking.remove(u.id);
    utterance = null;
    endpointer = Endpointer(l.o.endpointer);
    drop([...takes]);
  }

  void mute() {
    _clear();
    if (input.detector case final PausableVoiceDetector detector) detector.pause();
  }

  Future<void> unmute() async {
    if (input.detector case final PausableVoiceDetector detector) await detector.resume();
    // Closed again, or for good, while the microphone was asked for; or it stands by.
    if (l.muted || l.closed || l.standing || takes.isNotEmpty) return;
    clean = now();
    start();
    await takes.last.recording;
  }

  void standBy(bool on) {
    if (on) {
      stood = true;
      return _clear();
    }
    endpointer = Endpointer(l.o.endpointer);
    // Closed: [unmute] starts the recording.
    if (l.muted || takes.isNotEmpty || !opened) return;
    clean = now();
    start();
  }

  Future<void> open() async {
    input.partials?.call((text) {
      // What a recognizer begins to make while nothing is taken is the reading. It goes on coming
      // afterwards, and is not what the person says then.
      if (l.standing || (l.muted && stood)) {
        stale = _firstWords(text);
        return;
      }
      if (stale != null) {
        if (_firstWords(text) == stale) return;
        stale = null;
      }
      if (utterance case final u? when !l.closed) l.handlers.onPartialTranscript(u.id, text);
    });
    // The detector first: a `record` of its own stream needs it running.
    final listening = Future<void>.value(
      input.detector.start(push, (error) {
        if (!l.closed) l.handlers.onError(error, fatal: true);
      }),
    );
    start();
    await Future.wait([takes.first.recording, listening], eagerError: true);
    opened = true;
  }

  void stopRecording() => drop([...takes, ...stopping]);
}
