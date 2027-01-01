// What the agent says, sentence by sentence: a port of agent-web-ui's `voice/speech-queue.ts`. One
// plays while the next is being made, and it all stops when the person speaks over it (barge-in).
// Each sentence says afterwards how much of it was heard.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show AbortController;

import '../speak.dart';
import 'clock.dart';
import 'endpointer.dart';

enum SpeechItemStatus {
  waiting,
  playing,

  /// Said to its end.
  spoken,

  /// Stopped while it played.
  cut,

  /// Never started.
  dropped,

  /// Its audio could not be made or played.
  failed,
}

abstract interface class SpeechItem {
  String get text;
  SpeechItemStatus get status;

  /// The part of [text] that was said: all of it, nothing, or - when it was cut - up to the word
  /// the audio had reached. A player that does not tell its position ([PositionedAudioPlayer])
  /// gives '' for a cut sentence: never more than was heard.
  String get heard;

  /// Completes (never fails) when the item is over, whichever way.
  Future<void> get done;
}

/// A player that knows how far it is; with it a cut sentence is exact.
abstract class PositionedAudioPlayer extends SpeechAudioPlayer {
  /// How much of the audio was heard, 0 to 1; null while that is not known.
  double? get part;
}

const bargeInAfterMs = 300;
const bargeInAfterVoicedMs = 100;

/// A position that was read is a moment old: [SpeechQueue.sounding] dates it this much ahead.
const _positionAheadMs = 40;

/// So long a position may stand still before it is not known where the sound is: paused by the
/// system, stalled, or a player that has stopped telling.
const _stallMs = 250;

final _blank = RegExp(r'\s');
final _ideograph = RegExp(r'[\u3040-\u30ff\u3400-\u9fff]');

/// The text up to the word a playback at [part] (0-1) of it had reached.
String _heardOf(String text, double? part) {
  if (part == null || !(part > 0)) return '';
  if (part >= 1) return text;
  var end = (text.length * part).floor();
  // Back to the end of a whole word; a letter of a script without blanks is one.
  while (end > 0 && !_blank.hasMatch(text[end]) && !_ideograph.hasMatch(text[end - 1])) {
    end--;
  }
  return text.substring(0, end);
}

class _Item implements SpeechItem {
  _Item(this.text, this.speech, this.lang, this.urgent, this.interruptible, this.onStart);
  @override
  final String text;
  final String speech;
  final String? lang;
  final bool urgent;
  final bool interruptible;
  final void Function()? onStart;

  @override
  var status = SpeechItemStatus.waiting;
  @override
  var heard = '';
  final controller = AbortController();
  Future<SpeechAudio>? audio;
  SpeechAudio? bytes;
  var ready = false;

  /// Its sound has begun.
  var sounds = false;

  /// Its audio could not be made: told when its turn comes, not while another one plays.
  ({Object error})? failure;
  final _done = Completer<void>();
  @override
  Future<void> get done => _done.future;

  void settle(SpeechItemStatus status, String heard) {
    this.status = status;
    this.heard = heard;
    controller.abort();
    _done.complete();
  }
}

/// The queue (`createSpeechQueue`).
class SpeechQueue {
  /// [synthesize] makes the audio of a sentence (a provider's text-to-speech model), played by a
  /// player of [createPlayer], a new one for each; or [speak] reads with an engine that plays by
  /// itself (`createDeviceSpeaker`). [bargeInMs]: the person speaking this long over the agent
  /// stops it, and of that [bargeInVoicedMs] must sound like a voice where the detector tells
  /// (`VoiceFrame.voiced`), so that a breath does not; 0: loudness alone. The sentence spoken over
  /// dies away over [fadeOutMs] (0: cut at once), where its voice can ([FadingSound]: a player of
  /// [createPlayer] that has it; a device's own voice stops at once). [canStart] is asked before an
  /// item starts; call [kick] when the answer may have changed. [onBargeIn] comes after everything
  /// that may be stopped was; [onFailed] before the next item starts.
  SpeechQueue({
    this.synthesize,
    this.createPlayer,
    this.speak,
    this.bargeInMs = bargeInAfterMs,
    this.bargeInVoicedMs = bargeInAfterVoicedMs,
    this.fadeOutMs = voiceFadeOutMs,
    this.now = voiceNow,
    this.setTimer = voiceTimer,
    this.canStart,
    this.onSpeaking,
    this.onBargeIn,
    this.onFailed,
  }) {
    if (synthesize == null ? speak == null : createPlayer == null) {
      throw ArgumentError('SpeechQueue needs synthesize with createPlayer, or speak');
    }
  }

  final SynthesizeSpeech? synthesize;
  final SpeechAudioPlayer Function()? createPlayer;
  final SpeakText? speak;
  final num bargeInMs;
  final num bargeInVoicedMs;
  final num fadeOutMs;

  /// A monotonic clock in ms and its timers (tests).
  final num Function() now;
  final void Function() Function(void Function() run, num ms) setTimer;
  final bool Function({required bool urgent})? canStart;
  final void Function(bool speaking)? onSpeaking;
  final void Function()? onBargeIn;
  final void Function(SpeechItem item, Object error)? onFailed;

  var _waiting = <_Item>[];
  _Item? _playing;
  SpeechPlayback? _playback;
  SpeechAudioPlayer? _player;

  /// A cut sentence still dying away: nothing starts, and the agent still sounds, until it has.
  SpeechPlayback? _dying;
  SpeechAudioPlayer? _fadingPlayer;

  /// The sentence that dies away.
  _Item? _fading;

  /// The volume the reading is at, and the one it is turned to.
  double _volume = 1;
  double _ducked = 1;
  void Function()? _endRamp;

  /// The player that was turned down, to be turned up again.
  DuckableSound? _turned;
  bool? _duckable;
  bool? _timed;

  /// The last position the player told of the sentence that sounds, and when it last moved.
  var _position = Duration.zero;
  num _movedAt = 0;

  /// Made inside the person's tap, for the first sentence.
  SpeechAudioPlayer? _unlocked;
  var _speaking = false;
  num _over = 0;
  num _voiced = 0;
  var _doubted = false;
  var _disposed = false;
  var _pumping = false;

  /// [speech]: what is read aloud for [text] (default: [text]). Blank: nothing is, the item passes.
  /// [urgent]: before everything that waits and is not; the sentence playing now is finished.
  /// Not [interruptible]: the person speaking does not stop it. [onStart]: it starts to play.
  SpeechItem enqueue(
    String text, {
    String? speech,
    String? lang,
    bool urgent = false,
    bool interruptible = true,
    void Function()? onStart,
  }) {
    final item = _Item(text, (speech ?? text).trim(), lang, urgent, interruptible, onStart);
    if (_disposed) {
      item.settle(SpeechItemStatus.dropped, '');
      return item;
    }
    final at = urgent ? _waiting.indexWhere((i) => !i.urgent) : -1;
    _waiting.insert(at < 0 ? _waiting.length : at, item);
    kick();
    return item;
  }

  /// The next frame of the person's microphone. True: it stopped the agent.
  bool hear(VoiceFrame frame) {
    _doubted = false;
    if (!interruptible || !(frame.ms > 0)) return false;
    // A frame of silence inside a word takes back its own length only. Never more than it takes
    // is kept: a long noise is not speech that waits for a voice.
    _over = frame.speech
        ? (_over + frame.ms).clamp(0, bargeInMs)
        : (_over - frame.ms).clamp(0, double.infinity);
    // What has no voice takes back: now and then a noise sounds like it for a moment.
    _voiced = frame.speech && (frame.voiced ?? false)
        ? _voiced + frame.ms
        : (_voiced - frame.ms).clamp(0, double.infinity);
    if (_over < bargeInMs) return false;
    if (frame.voiced != null && _voiced < bargeInVoicedMs) {
      _doubted = true;
      return false;
    }
    bargeIn();
    return true;
  }

  /// Sound long enough to stop the agent, but not of a voice: words alone could tell.
  bool get doubted => _doubted;

  /// Stop it as [hear] does: what was heard turned out to be words.
  void bargeIn() {
    if (!interruptible) return;
    interrupt(fade: true);
    onBargeIn?.call();
  }

  /// Stop the sentence playing and drop those that wait - all but the uninterruptible. [fade]: it
  /// dies away, as when spoken over.
  void interrupt({bool fade = false}) {
    final dropped = _waiting.where((i) => i.interruptible).toList();
    _waiting = _waiting.where((i) => !i.interruptible).toList();
    if (!fade) _hush();
    if (interruptible) _stopPlaying(fade);
    for (final item in dropped) {
      item.settle(SpeechItemStatus.dropped, '');
    }
    _over = 0;
    _voiced = 0;
    _doubted = false;
    kick();
  }

  /// Take items out: cut when one plays, dropped when it waits.
  void remove(Iterable<SpeechItem> items) {
    final gone = items.toSet();
    final dropped = _waiting.where(gone.contains).toList();
    _waiting = _waiting.where((i) => !gone.contains(i)).toList();
    if (gone.contains(_playing)) _stopPlaying();
    for (final item in dropped) {
      item.settle(SpeechItemStatus.dropped, '');
    }
    kick();
  }

  /// Call inside the person's tap: a browser lets a sound play later only then.
  void unlock() {
    if (synthesize == null || _disposed || _playing != null || _dying != null) return;
    if (_unlocked != null) return;
    _unlocked = _makePlayer()..unlock();
  }

  SpeechAudioPlayer _makePlayer() {
    final player = createPlayer!();
    _duckable = player is DuckableSound && (player as DuckableSound).volumeSettable;
    _timed = player is TimedSound;
    return player;
  }

  /// Whether a reading's volume can be turned down; null until a player was made.
  bool? get duckable => _duckable;

  /// Whether the player tells where it is ([TimedSound]); null until one was made.
  bool? get timed => _timed;

  /// With [synthesize]: turn what is said down to this part of its volume over [fadeOutMs] (1:
  /// back up). It lasts until the agent is silent; nothing where the player has no volume
  /// ([DuckableSound]).
  void duck(double to) {
    final target = to.clamp(0.0, 1.0);
    // What dies away is the fade's to turn.
    if (_disposed || _dying != null || target == _ducked) return;
    if (_duckable != true && target < 1) return;
    _stopRamp();
    _ducked = target;
    var over = false;
    final end = rampVolume(
      from: _volume,
      to: target,
      ms: fadeOutMs,
      setVolume: (volume) {
        _volume = volume;
        if (_player case final DuckableSound player) {
          _turned = player..setVolume(volume);
        }
      },
      done: () => over = true,
      setTimer: setTimer,
    );
    if (!over) _endRamp = end;
  }

  void _stopRamp() {
    _endRamp?.call();
    _endRamp = null;
  }

  /// The reading's volume is its own again, at once: also of a player that is used again.
  void _unduck() {
    _stopRamp();
    _volume = _ducked = 1;
    _turned?.setVolume(1);
    _turned = null;
  }

  /// With [synthesize]: the audio heard now, how far into it the sound is (ms; null: that cannot
  /// be told) and the volume it plays at. Null: nothing sounds.
  ({SpeechAudio audio, num? ms, double volume})? get sounding {
    final item = _playing ?? _fading;
    final audio = item?.bytes;
    if (audio == null || !item!.sounds) return null;
    final player = _playing != null ? _player : _fadingPlayer;
    if (player is! TimedSound) return (audio: audio, ms: null, volume: _volume);
    final told = (player as TimedSound).position;
    if (told != null && told != _position) {
      _position = told;
      _movedAt = now();
    }
    final ms = now() - _movedAt > _stallMs
        ? null
        : _position.inMicroseconds / 1000 + _positionAheadMs;
    return (audio: audio, ms: ms, volume: _volume);
  }

  bool get speaking => _speaking;

  /// The item playing now.
  SpeechItem? get current => _playing;

  /// The item playing now may be spoken over.
  bool get interruptible => _playing?.interruptible ?? false;

  /// Something that may be spoken over plays or waits.
  bool get pending => interruptible || _waiting.any((i) => i.interruptible);

  /// Stop and drop everything; nothing plays any more.
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    if (_unlocked case final player?) Future.sync(player.stop).ignore();
    _unlocked = null;
    final dropped = _waiting;
    _waiting = [];
    _hush();
    _stopPlaying();
    _unduck();
    for (final item in dropped) {
      item.settle(SpeechItemStatus.dropped, '');
    }
    _setSpeaking(false);
  }

  /// Look again whether the next item may start; have the audio of the one after it made.
  void kick() {
    if (_pumping || _disposed) return;
    _pumping = true;
    try {
      while (_playing == null && _dying == null) {
        final next = _waiting.firstOrNull;
        if (next == null || !(canStart?.call(urgent: next.urgent) ?? true)) break;
        if (next.speech.isEmpty) {
          _waiting.remove(next);
          next.settle(SpeechItemStatus.spoken, next.text);
          continue;
        }
        _prepare(next);
        if (next.failure case (:final error)?) {
          _waiting.remove(next);
          _fail(next, error);
          continue;
        }
        if (synthesize != null && !next.ready) break;
        _play(next);
      }
    } finally {
      _pumping = false;
    }
    if (_waiting.where((i) => i.speech.isNotEmpty).firstOrNull case final next?) _prepare(next);
    if (_playing == null && _dying == null) {
      _unduck();
      _setSpeaking(false);
    }
  }

  void _setSpeaking(bool now) {
    if (_speaking == now) return;
    _speaking = now;
    onSpeaking?.call(now);
  }

  void _fail(_Item item, Object error) {
    item.settle(SpeechItemStatus.failed, '');
    onFailed?.call(item, error);
  }

  /// Have the item's audio made (once).
  void _prepare(_Item item) {
    final make = synthesize;
    if (make == null || item.audio != null || item.speech.isEmpty) return;
    final audio = item.audio = Future.sync(
      () => make(item.speech, lang: item.lang, signal: item.controller.signal),
    );
    audio.then(
      (bytes) {
        item.bytes = bytes;
        item.ready = true;
        kick();
      },
      onError: (Object error) {
        item.failure = (error: error);
        kick();
      },
    );
  }

  void _play(_Item item) {
    _waiting.remove(item);
    _playing = item;
    item.status = SpeechItemStatus.playing;
    if (!_speaking) _over = 0;
    _setSpeaking(true);
    item.onStart?.call();
    // A listener may have stopped it already.
    if (_playing != item) return;
    SpeechPlayback playback;
    try {
      final audio = item.audio;
      final SpeakText say;
      if (audio == null) {
        say = speak!;
      } else {
        final player = _player = _unlocked ?? _makePlayer();
        _unlocked = null;
        // Turned down when the sentence before it ended: so is this one.
        if (_volume < 1) {
          if (player case final DuckableSound quiet) _turned = quiet..setVolume(_volume);
        }
        say = createAudioSpeaker(
          synthesize: (_, {lang, required signal}) => audio,
          player: () => player,
          maxChars: 1 << 31,
        );
      }
      playback = say(
        item.speech,
        lang: item.lang,
        onState: (state) {
          if (state != ReadAloudState.playing || item.sounds) return;
          item.sounds = true;
          _position = Duration.zero;
          _movedAt = now();
        },
      );
    } catch (error) {
      return _finish(item, () => _fail(item, error));
    }
    _playback = playback;
    playback.done.then(
      (_) => _finish(item, () => item.settle(SpeechItemStatus.spoken, item.text)),
      onError: (Object error) => _finish(item, () => _fail(item, error)),
    );
  }

  void _finish(_Item item, void Function() end) {
    if (_playing != item) return;
    _playing = null;
    _playback = null;
    _player = null;
    end();
    kick();
  }

  void _stopPlaying([bool fade = false]) {
    final item = _playing;
    if (item == null) return;
    final player = _player;
    final part = player is PositionedAudioPlayer ? player.part : null;
    final playback = _playback;
    _playing = null;
    _playback = null;
    _player = null;
    item.settle(SpeechItemStatus.cut, _heardOf(item.text, part));
    if (playback == null) return;
    // The fade starts from where the volume is now.
    _stopRamp();
    try {
      final silent = fade && fadeOutMs > 0 && playback is FadingSound
          ? (playback as FadingSound).fadeOut(fadeOutMs)
          : null;
      // `stop` of one that faded at once does nothing.
      if (silent == null) return playback.stop();
      _dying = playback;
      _fading = item;
      _fadingPlayer = player;
      void over() {
        if (_dying != playback) return;
        _dying = null;
        _fading = null;
        _fadingPlayer = null;
        kick();
      }

      silent.then((_) => over(), onError: (Object _) => over());
    } catch (_) {
      // A host's voice that cannot be stopped: what waits is dropped all the same.
    }
  }

  /// What still dies away is silent now.
  void _hush() {
    final playback = _dying;
    _dying = null;
    _fading = null;
    _fadingPlayer = null;
    try {
      playback?.stop();
    } catch (_) {
      // As above.
    }
  }
}
