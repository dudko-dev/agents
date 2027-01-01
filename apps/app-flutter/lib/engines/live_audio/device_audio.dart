// The sound of a voice conversation off the web: the microphone (`LiveMicrophone`) cut into the
// pieces the Live API takes, the loudspeaker (`PcmPlayer`), and what keeps the promise that an open
// microphone hears: no sound from it for five seconds is a lost microphone.
//
// Where the system cancels no echo the microphone would hear the agent and stop it. There what it
// hears while the agent is heard, and a moment after, is replaced by silence: the person cannot
// speak over the agent (`bargeIn` is false; the Stop button works), and it does not interrupt
// itself.

import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart';

import 'pcm_player.dart';
import 'wav.dart';

/// A microphone as a stream: 16-bit PCM, mono, at `geminiLiveInputRate`.
abstract class LiveMicrophone {
  /// Ask for permission. Throws a `MicError` when it is refused.
  Future<void> prepare();

  /// Open it. The stream ends or fails when the microphone is lost.
  Future<Stream<Uint8List>> start();

  /// The system takes the agent's voice out of what it hears. Known once [start] has completed.
  bool get cancelsEcho;

  /// Let it go, whatever it is doing: also while [prepare] or [start] is pending.
  void close();
}

/// The pieces [GeminiLiveAudio.open] hands on: 40 ms.
const _piece = geminiLiveInputRate * 40 ~/ 1000;

/// Without a sound from the microphone for this long it is lost: a phone call, another program.
const _stuckMs = 5000;

/// A loudspeaker that says nothing of what it was given for this long is lost.
const _mutedMs = 5000;

/// Less than this is nothing: a position is rounded, or a sample short.
const _nothingMs = 5;

/// How long the room and the loudspeaker's own buffer go on after the last sound.
const _tailMs = 400;

class DeviceLiveAudio extends GeminiLiveAudio implements FadingSound {
  DeviceLiveAudio({required this.microphone, required this.player, double Function()? now})
    : _now = now ?? _monotonic;

  final LiveMicrophone microphone;
  final PcmPlayer player;
  final double Function() _now;

  final _buffer = Int16List(_piece);
  int _filled = 0;

  /// The first byte of a sample the stream cut in two.
  int? _half;

  StreamSubscription<Uint8List>? _sub;
  Timer? _watch;
  void Function(Object error)? _onLost;
  double _heardAt = 0;
  int _given = 0;
  double _playedMs = 0;
  double _movedAt = 0;
  double _soundAt = double.negativeInfinity;
  bool _closed = false;

  /// What was let die away: ends when it has.
  ({Timer timer, Completer<void> done})? _fading;

  /// The person can speak over the agent.
  bool get bargeIn => microphone.cancelsEcho;

  @override
  Future<void> open({
    required void Function(Int16List pcm) onAudio,
    required void Function(Object error) onLost,
  }) async {
    try {
      await microphone.prepare();
      if (_closed) return;
      await player.open();
      if (_closed) return;
      final sound = await microphone.start();
      if (_closed) return;
      _onLost = onLost;
      _heardAt = _now();
      _sub = sound.listen(
        (bytes) => _hear(bytes, onAudio),
        onError: _lose,
        onDone: () => _lose(StateError('The microphone was lost')),
      );
      _watch = Timer.periodic(const Duration(seconds: 1), (_) {
        if (_now() - _heardAt >= _stuckMs) {
          return _lose(StateError('The microphone was stopped by the system'));
        }
        _watchPlayer();
      });
    } catch (_) {
      // Closed meanwhile: what failed was that.
      if (_closed) return;
      close();
      rethrow;
    } finally {
      // Closed while it was opening: whatever that opened goes too.
      if (_closed) _release();
    }
  }

  void _watchPlayer() {
    final muted = _left > 0 ? _now() - _movedAt : 0;
    if (muted >= _mutedMs) {
      _lose(StateError('The loudspeaker was stopped by the system'));
    } else if (muted >= 1000) {
      player.revive();
    }
  }

  void _lose(Object error) {
    final tell = _onLost;
    _onLost = null;
    if (!_closed) tell?.call(error);
  }

  void _hear(Uint8List bytes, void Function(Int16List pcm) onAudio) {
    if (_closed) return;
    if (bytes.isNotEmpty) _heardAt = _now();
    final deaf = !microphone.cancelsEcho && _sounding();
    for (final byte in bytes) {
      final low = _half;
      if (low == null) {
        _half = byte;
        continue;
      }
      _half = null;
      _buffer[_filled++] = deaf ? 0 : (byte << 8 | low).toSigned(16);
      if (_filled < _piece) continue;
      _filled = 0;
      onAudio(Int16List.fromList(_buffer));
      // It may have closed this.
      if (_closed) return;
    }
  }

  bool _sounding() {
    if (_left > 0) _soundAt = _now();
    return _now() - _soundAt < _tailMs;
  }

  /// What was given and has not been heard, in ms.
  double get _left {
    final given = msOf(_given);
    final played = math.min(given, player.playedMs());
    if (played > _playedMs) {
      _playedMs = played;
      _movedAt = _now();
    }
    return given - _playedMs < _nothingMs ? 0 : given - _playedMs;
  }

  /// Where the player can turn its sound down ([FadingPcmPlayer]). None of it is counted any
  /// more; it is still heard while it dies away, and what is played meanwhile cuts it short.
  @override
  Future<void>? fadeOut(num ms) {
    final Object sound = player;
    if (_closed || !(ms > 0) || _left == 0 || sound is! FadingPcmPlayer) return null;
    _endFade();
    if (!sound.fadeOut(ms.toDouble())) return null;
    // Still heard: what the microphone hears of it is not the person's.
    _soundAt = _now() + ms;
    _given = 0;
    _playedMs = 0;
    final done = Completer<void>();
    _fading = (timer: Timer(Duration(microseconds: (ms * 1000).round()), _endFade), done: done);
    return done.future;
  }

  void _endFade() {
    final fading = _fading;
    if (fading == null) return;
    _fading = null;
    fading.timer.cancel();
    if (!_closed) player.silence();
    fading.done.complete();
  }

  @override
  void play(Int16List pcm) {
    if (_closed || pcm.isEmpty) return;
    _endFade();
    try {
      if (_left == 0) _movedAt = _now();
      player.play(pcm);
      _given += pcm.length;
      _soundAt = _now();
    } catch (err) {
      // Not from inside the transport's call.
      scheduleMicrotask(() => _lose(err));
    }
  }

  @override
  num playedMs() => _closed ? 0 : msOf(_given) - _left;

  @override
  void silence() {
    if (_closed) return;
    _endFade();
    if (_left > 0) _soundAt = _now();
    _given = 0;
    _playedMs = 0;
    player.silence();
  }

  /// WAV only: ask the text-to-speech for that.
  @override
  Future<Int16List> decode(SpeechAudio audio) async =>
      pcmOfWav(audio.bytes, rate: geminiLiveOutputRate);

  @override
  void close() {
    if (_closed) return;
    _closed = true;
    _onLost = null;
    _endFade();
    _release();
  }

  void _release() {
    _watch?.cancel();
    unawaited(_sub?.cancel());
    _sub = null;
    microphone.close();
    player.close();
  }
}

final _watchClock = Stopwatch()..start();
double _monotonic() => _watchClock.elapsedMicroseconds / 1000;

/// A monotonic clock, in ms.
double monotonicMs() => _monotonic();
