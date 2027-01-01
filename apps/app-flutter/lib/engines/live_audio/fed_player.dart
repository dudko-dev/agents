// A loudspeaker that is a stream with a small buffer, fed by a timer (Android's AAudio): the sound
// comes faster than it is heard, and what waits is kept here, so that it can go on on another
// device. Pure Dart: the stream itself is `SampleStream`.
//
// The end of an answer is followed by silence. Android begins to play only once the buffer is
// full, and after a gap again: "Yes." alone would never be heard, and the last word of an answer
// that came with a delay neither.

import 'dart:async';
import 'dart:collection';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart' show geminiLiveOutputRate;

import 'pcm_player.dart';

/// The device it played on is gone; a new stream plays on the one of now.
class StreamLost implements Exception {
  const StreamLost();
}

/// 16-bit samples, mono, 24 kHz. Playing from the start.
abstract class SampleStream {
  /// Take as many as fit, without waiting. Throws [StreamLost], or what else is wrong.
  int write(Int16List pcm);

  /// Samples the system has taken out of the buffer.
  int get taken;

  /// Samples that have been heard.
  int get heard;

  /// Silent at once.
  void close();
}

/// How often it is fed.
const _tick = Duration(milliseconds: 20);

/// Silence is added when less than this is left of the sound: two ticks.
const _low = geminiLiveOutputRate * 40 ~/ 1000;

/// As much as any buffer asked for.
final _silence = Int16List(geminiLiveOutputRate ~/ 2);

class FedPlayer implements PcmPlayer, FadingPcmPlayer {
  FedPlayer(this.openStream);
  final SampleStream Function() openStream;

  SampleStream? _stream;
  Timer? _timer;
  bool _closed = false;
  bool _ran = false;

  /// What was given and not yet heard to its end; it begins at sample [_from].
  final _sound = Queue<Int16List>();
  int _from = 0;
  int _given = 0;

  /// How much of it the stream has.
  int _sent = 0;
  int _heard = 0;

  /// What the stream was written, in order, and not yet heard: the sound and the silence.
  final _written = Queue<({int samples, bool sound})>();
  int _writtenAll = 0;

  /// The stream's count at the beginning of [_written].
  int _writtenFrom = 0;
  int _taken = 0;
  int _still = 0;

  @override
  Future<void> open() async => _stream = openStream();

  @override
  void play(Int16List pcm) {
    if (_closed || pcm.isEmpty) return;
    // The caller may use its list again.
    _sound.add(Int16List.fromList(pcm));
    _given += pcm.length;
    try {
      _feed();
      _ran = true;
    } catch (_) {
      // Between two devices, say: the timer tries again.
      if (!_ran) rethrow;
    }
    _timer ??= Timer.periodic(_tick, (_) {
      try {
        _feed();
      } catch (_) {
        // Tried again. A loudspeaker that stays silent is noticed by `DeviceLiveAudio`.
      }
    });
  }

  void _feed() {
    try {
      _write(_stream ??= openStream());
    } on StreamLost {
      _listen();
      _forget();
      _sent = _heard;
      _write(_stream = openStream());
    }
  }

  void _write(SampleStream stream) {
    _listen();
    var at = _from;
    for (final pcm in _sound) {
      final end = at + pcm.length;
      if (_sent < end) {
        final rest = _sent == at ? pcm : Int16List.sublistView(pcm, _sent - at);
        final n = _put(stream, rest, sound: true);
        _sent += n;
        if (n < rest.length) return;
      }
      at = end;
    }
    if (_heard == _given) return _stopFeeding();
    final taken = stream.taken;
    _still = taken == _taken ? _still + 1 : 0;
    _taken = taken;
    final missing = _still >= 3 ? _silence.length : _low - (_writtenAll - taken);
    if (missing > 0) _put(stream, Int16List.sublistView(_silence, 0, missing), sound: false);
  }

  int _put(SampleStream stream, Int16List pcm, {required bool sound}) {
    final n = stream.write(pcm);
    if (n > 0) _written.add((samples: n, sound: sound));
    _writtenAll += n;
    return n;
  }

  /// Take in what the stream says was heard.
  void _listen() {
    final at = _stream?.heard ?? 0;
    while (_written.isNotEmpty && at > _writtenFrom) {
      final (:samples, :sound) = _written.removeFirst();
      final n = math.min(samples, at - _writtenFrom);
      _writtenFrom += n;
      if (sound) _heard += n;
      if (n < samples) _written.addFirst((samples: samples - n, sound: sound));
    }
    while (_sound.isNotEmpty && _from + _sound.first.length <= _heard) {
      _from += _sound.removeFirst().length;
    }
  }

  void _stopFeeding() {
    _timer?.cancel();
    _timer = null;
  }

  void _forget() {
    final stream = _stream;
    _stream = null;
    _written.clear();
    _writtenAll = _writtenFrom = _taken = _still = 0;
    stream?.close();
  }

  @override
  double playedMs() {
    _listen();
    return msOf(_heard);
  }

  /// What the stream has already (a tenth of a second) is heard as it was; what follows is turned
  /// down to nothing over [ms], and the rest is dropped.
  @override
  bool fadeOut(double ms) {
    if (_closed || _stream == null) return false;
    _listen();
    final length = math.min(_given - _sent, (ms * geminiLiveOutputRate / 1000).round());
    if (length <= 0) return false;
    final tail = Int16List(length);
    final sent = <Int16List>[];
    var at = _from;
    var n = 0;
    for (final pcm in _sound) {
      final split = (_sent - at).clamp(0, pcm.length);
      if (split > 0) sent.add(Int16List.sublistView(pcm, 0, split));
      for (var i = split; i < pcm.length && n < length; i++, n++) {
        tail[n] = pcm[i] * (length - n) ~/ length;
      }
      at += pcm.length;
    }
    _sound
      ..clear()
      ..addAll(sent)
      ..add(tail);
    _given = _sent + length;
    return true;
  }

  /// It goes on by its timer.
  @override
  void revive() {}

  @override
  void silence() {
    _stopFeeding();
    if (_given == 0) return;
    _sound.clear();
    _from = _given = _sent = _heard = 0;
    // Closed: silent at once. The next sound opens one again.
    _forget();
  }

  @override
  void close() {
    _closed = true;
    silence();
    _forget();
  }
}
