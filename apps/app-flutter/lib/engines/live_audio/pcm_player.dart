// Raw sound to the loudspeaker as it arrives: 16-bit, mono, 24 kHz, stopped at once. `audioplayers`
// plays whole files, so each system's own player for samples is driven here.

import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart' show geminiLiveOutputRate;

/// One session's loudspeaker.
abstract class PcmPlayer {
  /// Make it ready. Nothing sounds yet.
  Future<void> open();

  /// Play right after what was given before. Throws when the system will not.
  void play(Int16List pcm);

  /// How much of what was given since the last [silence] has been heard, in ms.
  double playedMs();

  /// What was given is not being heard, for a second now: try to go on. A phone call stops the
  /// loudspeaker, and its end does not always start it again.
  void revive() {}

  /// Stop at once and forget the rest.
  void silence();

  /// Let everything go.
  void close();
}

/// A [PcmPlayer] whose sound can die away instead of stopping mid-syllable. Windows' and Linux's
/// cannot: there it stops at once.
abstract interface class FadingPcmPlayer {
  /// Turn what is heard down over [ms], as far as this player can; [PcmPlayer.silence] after that
  /// ends it. False: nothing was done.
  bool fadeOut(double ms);
}

double msOf(int samples) => samples * 1000 / geminiLiveOutputRate;

/// What was heard, told by a clock: for a player that does not tell its position. A piece begins
/// where the one before ends, or [leadMs] from now when nothing was playing.
class SoundClock {
  SoundClock(this.now, {required this.leadMs});

  /// A monotonic clock, in ms.
  final double Function() now;
  final double leadMs;

  final _pieces = <({double at, double ms})>[];
  double _past = 0;
  double _next = double.negativeInfinity;

  void add(double ms) {
    final at = math.max(_next, now() + (_next <= now() ? leadMs : 0));
    _pieces.add((at: at, ms: ms));
    _next = at + ms;
  }

  double playedMs() {
    final t = now();
    while (_pieces.isNotEmpty && _pieces.first.at + _pieces.first.ms <= t) {
      _past += _pieces.removeAt(0).ms;
    }
    return _past + (_pieces.isEmpty ? 0 : math.max(0, t - _pieces.first.at));
  }

  void reset() {
    _pieces.clear();
    _past = 0;
    _next = double.negativeInfinity;
  }
}
