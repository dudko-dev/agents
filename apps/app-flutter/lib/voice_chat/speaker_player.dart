// A conversation's reading on a phone, through the loudspeaker for samples that the live
// conversation plays by (`PcmPlayer`), which the system's echo cancellation takes out of the
// microphone: the audio session is not touched. What it cannot play (anything but WAV), a reading
// with the microphone closed, and every reading once it was heard to come through go to the player
// of before.

import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart';

import '../engines/live_audio/pcm_player.dart';
import '../engines/live_audio/wav.dart';
import 'speaker_check.dart';

/// How often it looks where the sound is.
const _tick = Duration(milliseconds: 40);

/// A loudspeaker that does not move for this long is asked to go on, and after this long is lost.
const _reviveMs = 1000;
const _lostMs = 5000;

class SpeakerPlayer extends PositionedAudioPlayer implements TimedSound, FadingSound {
  SpeakerPlayer({required this.check, required this.output, required this.fallback});

  final SpeakerCheck check;
  final PcmPlayer Function() output;
  final SpeechAudioPlayer Function() fallback;

  SpeechAudioPlayer? _other;

  /// [_other] has the piece that sounds.
  var _elsewhere = false;
  PcmPlayer? _pcm;
  Future<void>? _opening;
  Int16List? _sound;

  /// The sample the loudspeaker was last given from, and its own count then.
  int _from = 0;
  double _base = 0;
  double _at = 0;
  int _stillMs = 0;
  Timer? _watch;
  var _paused = false;
  var _stops = 0;
  void Function()? _ended;
  void Function(Object error)? _failed;

  @override
  Future<void> play(
    SpeechAudio audio, {
    required void Function() onEnded,
    required void Function(Object error) onError,
  }) async {
    _quiet();
    _sound = null;
    _paused = false;
    final stops = _stops;
    Int16List? sound;
    if (check.listening && !check.blocked) {
      try {
        sound = pcmOfWav(audio.bytes, rate: geminiLiveOutputRate);
      } on FormatException {
        check.unplayable();
      }
    }
    if (sound == null) {
      _elsewhere = true;
      check.elsewhere();
      return (_other ??= fallback()).play(audio, onEnded: onEnded, onError: onError);
    }
    _elsewhere = false;
    final pcm = _pcm ??= output();
    await (_opening ??= pcm.open());
    if (stops != _stops) return;
    _sound = sound;
    _from = 0;
    _ended = onEnded;
    _failed = onError;
    _start();
  }

  void _start() {
    final pcm = _pcm!;
    final sound = _sound!;
    _base = pcm.playedMs();
    pcm.play(Int16List.sublistView(sound, _from));
    check.playing(sound, () => _heardMs);
    _at = _base;
    _stillMs = 0;
    _watch = Timer.periodic(_tick, (_) => _look());
  }

  double get _heardMs => msOf(_from) + math.max(0, (_pcm?.playedMs() ?? _base) - _base);

  void _look() {
    final pcm = _pcm!;
    final at = pcm.playedMs();
    if (_heardMs >= msOf(_sound!.length) - 5) {
      _quiet();
      return _ended?.call();
    }
    if (at > _at) {
      _at = at;
      _stillMs = 0;
      return;
    }
    _stillMs += _tick.inMilliseconds;
    if (_stillMs >= _lostMs) {
      _quiet();
      _failed?.call(StateError('The loudspeaker was stopped by the system'));
    } else if (_stillMs % _reviveMs < _tick.inMilliseconds && _stillMs >= _reviveMs) {
      pcm.revive();
    }
  }

  /// Nothing more of it is looked after.
  void _quiet() {
    _watch?.cancel();
    _watch = null;
    check.stopped();
  }

  @override
  void pause() {
    if (_elsewhere) return _other?.pause();
    if (_sound == null || _watch == null) return;
    _from = math.min(_sound!.length, (_heardMs * geminiLiveOutputRate / 1000).floor());
    _quiet();
    _paused = true;
    _pcm!.silence();
  }

  @override
  Future<void> resume() async {
    if (_elsewhere) return _other?.resume();
    if (!_paused) return;
    _paused = false;
    _start();
  }

  @override
  Future<void> stop() async {
    _stops++;
    _quiet();
    _sound = null;
    _paused = false;
    final pcm = _pcm;
    _pcm = null;
    _opening = null;
    pcm
      ?..silence()
      ..close();
    await _other?.stop();
  }

  @override
  Future<void>? fadeOut(num ms) {
    if (_elsewhere) {
      final Object? other = _other;
      return other is FadingSound ? other.fadeOut(ms) : null;
    }
    final Object? pcm = _pcm;
    if (_watch == null || pcm is! FadingPcmPlayer || !(ms > 0)) return null;
    if (!pcm.fadeOut(ms.toDouble())) return null;
    // Still heard while it dies away: the microphone's silence goes on that long by itself.
    _watch?.cancel();
    _watch = null;
    return Future<void>.delayed(Duration(microseconds: (ms * 1000).round()), stop);
  }

  @override
  Duration? get position {
    if (_elsewhere) {
      final Object? other = _other;
      return other is TimedSound ? other.position : null;
    }
    return _sound == null ? null : Duration(microseconds: (_heardMs * 1000).round());
  }

  @override
  double? get part {
    if (_elsewhere) {
      final Object? other = _other;
      return other is PositionedAudioPlayer ? other.part : null;
    }
    final sound = _sound;
    return sound == null || sound.isEmpty ? null : math.min(1, _heardMs / msOf(sound.length));
  }
}
