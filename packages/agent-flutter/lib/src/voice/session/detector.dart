// Speech or not from loudness alone, with no model: a port of `createEnergyVad` of agent-web-ui's
// `voice/detector.ts`. It hears speech, not who speaks; where that is not enough, a host gives its
// own `VoiceActivityDetector`. The microphone is the host's: [EnergyVoiceDetector] is fed the PCM.

import 'dart:math' as math;
import 'dart:typed_data';

import 'echo_gate.dart';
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

/// For the voice's own tone (60 to 400 Hz) the sound is looked at at about this rate.
const _voicingRate = 8000;
const _voicingWindowMs = 40;

/// How alike the sound and itself one period before are: a breath or a hiss is far below.
const _voicingMin = 0.45;

/// And how much more alike than at a shorter distance: a low rumble only fades with it.
const _voicingRise = 0.2;

/// Whether what was heard last has the tone of a voice.
class _Voicing {
  _Voicing(int sampleRate) : _step = math.max(1, (sampleRate / _voicingRate).round()) {
    _rate = sampleRate / _step;
    _ring = Float64List((_rate * _voicingWindowMs / 1000).round());
  }
  final int _step;
  late final double _rate;
  late final Float64List _ring;
  double _part = 0;
  var _taken = 0;
  double _before = 0;
  var _next = 0;

  void add(double value) {
    _part += value;
    if (++_taken != _step) return;
    // The differences: a rumble or a hiss becomes noise with no tone, a voice keeps its own.
    final low = _part / _step;
    _ring[_next] = low - _before;
    _next = (_next + 1) % _ring.length;
    _before = low;
    _part = 0;
    _taken = 0;
  }

  /// It repeats after 1/400 to 1/60 of a second.
  bool get voiced {
    final size = _ring.length;
    final x = Float64List(size);
    for (var i = 0; i < size; i++) {
      x[i] = _ring[(_next + i) % size];
    }
    final longest = math.min(size - 1, (_rate / 60).ceil());
    final shortest = (_rate / 400).floor();
    var dip = 1.0;
    for (var lag = 1; lag <= longest; lag++) {
      var both = 0.0, one = 0.0, other = 0.0;
      for (var i = lag; i < size; i++) {
        both += x[i] * x[i - lag];
        one += x[i] * x[i];
        other += x[i - lag] * x[i - lag];
      }
      final product = one * other;
      final alike = both / math.sqrt(product == 0 ? 1 : product);
      if (lag >= shortest && alike > _voicingMin && alike - dip > _voicingRise) return true;
      dip = math.min(dip, alike);
    }
    return false;
  }
}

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
      _size = (sampleRate * 20 / 1000).round(),
      _voicing = _Voicing(sampleRate),
      _bands = BandMeter(sampleRate);
  final int sampleRate;
  final EnergyVad vad;
  final int _size;
  final _Voicing _voicing;
  final BandMeter _bands;
  double _sum = 0;
  var _at = 0;

  /// The frames [pcm] completes; what is left over begins the next one. [lagMs]: how long ago the
  /// last sample of [pcm] was heard.
  List<VoiceFrame> push(Int16List pcm, {num lagMs = 0}) {
    final frames = <VoiceFrame>[];
    for (var i = 0; i < pcm.length; i++) {
      final value = pcm[i] / 0x8000;
      _sum += value * value;
      _voicing.add(value);
      _bands.add(value);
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
          voiced: _voicing.voiced,
          bands: _bands.take(),
        ),
      );
    }
    return frames;
  }
}
