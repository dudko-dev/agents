// Speech or not from loudness alone, with no model: a port of `createEnergyVad` of agent-web-ui's
// `voice/detector.ts`. It hears speech, not who speaks; where that is not enough, a host gives its
// own `VoiceActivityDetector`. The microphone is the host's: [EnergyVoiceDetector] is fed the PCM.

import 'dart:math' as math;
import 'dart:typed_data';

import 'endpointer.dart';
import 'level.dart';

/// The noise is the quietest sound of the last [_windows] windows: speech has pauses in it.
const _windowMs = 500;
const _windows = 8;

/// A room is never taken to be louder: somebody speaking from the first moment is heard.
const _maxNoiseDb = -30;

/// Digital silence (nothing captured yet) says nothing of the room.
const _noSoundDb = -100;

/// Once speech, it stays speech down to this much below what started it.
const _holdDb = 4;

/// Speech or not, frame by frame: louder than the noise floor by [thresholdDb], and never below
/// [minDb] (dBFS), however quiet the room. The floor is the minimum of the last four seconds, so it
/// falls at once and rises to a new steady noise (a fan).
class EnergyVad {
  EnergyVad({this.thresholdDb = 10, this.minDb = -55});
  final num thresholdDb;
  final num minDb;

  final _floors = <double>[];
  var _quietest = double.infinity;
  num _elapsed = 0;
  var _speaking = false;

  /// The next frame: its loudness in dBFS and its length.
  bool push(double db, num ms) {
    if (db > _noSoundDb) _quietest = math.min(_quietest, db);
    final floor = _floors.fold(_quietest, math.min);
    _elapsed += ms;
    if (_elapsed >= _windowMs) {
      if (_quietest != double.infinity) _floors.add(_quietest);
      if (_floors.length > _windows) _floors.removeAt(0);
      _quietest = double.infinity;
      _elapsed = 0;
    }
    final start = math.max(math.min(floor, _maxNoiseDb) + thresholdDb, minDb);
    return _speaking = db >= (_speaking ? start - _holdDb : start);
  }
}

/// 16-bit mono PCM as [VoiceFrame]s of 20 ms, judged by an [EnergyVad]: what a host's
/// `VoiceActivityDetector` hands on from its microphone.
class EnergyVoiceDetector {
  EnergyVoiceDetector({required this.sampleRate, EnergyVad? vad})
    : vad = vad ?? EnergyVad(),
      _size = (sampleRate * 20 / 1000).round();
  final int sampleRate;
  final EnergyVad vad;
  final int _size;
  double _sum = 0;
  var _at = 0;

  /// The frames [pcm] completes; what is left over begins the next one. [lagMs]: how long ago the
  /// last sample of [pcm] was heard.
  List<VoiceFrame> push(Int16List pcm, {num lagMs = 0}) {
    final frames = <VoiceFrame>[];
    for (var i = 0; i < pcm.length; i++) {
      final value = pcm[i] / 0x8000;
      _sum += value * value;
      if (++_at < _size) continue;
      final db = dbOfRms(math.sqrt(_sum / _at));
      final ms = _at * 1000 / sampleRate;
      _sum = 0;
      _at = 0;
      frames.add(
        VoiceFrame(
          speech: vad.push(db, ms),
          ms: ms,
          lagMs: lagMs + (pcm.length - 1 - i) * 1000 / sampleRate,
          level: levelOfDb(db),
        ),
      );
    }
    return frames;
  }
}
