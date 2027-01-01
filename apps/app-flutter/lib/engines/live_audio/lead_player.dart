// A streamed voice arrives unevenly: the first pieces, and those after the sound ran out, are given
// to the loudspeaker a little later (the ui library's `VoiceLead`: 0.2 s, more while the sound
// keeps running out, 0.4 s at most). Over any loudspeaker of the system's.

import 'dart:async';
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart' show VoiceLead;

import 'device_audio.dart' show monotonicMs;
import 'pcm_player.dart';

class LeadPlayer implements PcmPlayer, FadingPcmPlayer {
  LeadPlayer(this.inner, {this.now = monotonicMs});

  final PcmPlayer inner;

  /// A monotonic clock, in ms.
  final double Function() now;

  final _lead = VoiceLead();
  final _held = <Int16List>[];
  Timer? _wait;

  /// When what was given will have been heard, in ms of [now]; 0: nothing since the start or a
  /// [silence].
  double _ends = 0;

  /// Why the loudspeaker would not take what was held: told at the next piece.
  Object? _failed;

  @override
  Future<void> open() => inner.open();

  @override
  void play(Int16List pcm) {
    if (_failed case final err?) throw err;
    final t = now();
    final dry = _ends == 0 || _ends < t;
    final start = _lead.startOf(_ends / 1000, t / 1000) * 1000;
    _ends = start + msOf(pcm.length);
    if (!dry && _wait == null) return inner.play(pcm);
    _held.add(pcm);
    _wait ??= Timer(Duration(microseconds: ((start - t) * 1000).round()), _give);
  }

  void _give() {
    _wait = null;
    try {
      _held.forEach(inner.play);
    } catch (err) {
      _failed = err;
    }
    _held.clear();
  }

  /// What is still held has not been heard.
  @override
  double playedMs() => inner.playedMs();

  @override
  void revive() => inner.revive();

  @override
  bool fadeOut(double ms) {
    final Object player = inner;
    if (player is! FadingPcmPlayer) return false;
    // What is still held was not heard: it goes.
    _drop();
    return player.fadeOut(ms);
  }

  @override
  void silence() {
    _drop();
    inner.silence();
  }

  @override
  void close() {
    _drop();
    inner.close();
  }

  void _drop() {
    _wait?.cancel();
    _wait = null;
    _held.clear();
    _ends = 0;
    _failed = null;
  }
}
