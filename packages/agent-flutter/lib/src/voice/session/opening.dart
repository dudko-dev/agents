// The beginning of the assistant's sound: a port of agent-web-ui's `voice/opening.ts`. The echo
// canceller needs a moment to learn the loudspeaker, so the first words come back through the
// microphone and would be taken for the person speaking over them. And a phone's network brings the
// pieces of a streamed voice unevenly: the first ones, and those after the sound ran out, are given
// out a little later.

import 'dart:math' as math;

/// How much of the first sound the assistant makes in a conversation cannot be spoken over, in ms.
const voiceOpeningGuardMs = 2500;

class OpeningGuard {
  OpeningGuard([this._left = voiceOpeningGuardMs]);
  num _left;

  /// [ms] of the microphone's sound were heard, while the assistant was ([sounding]) heard too.
  /// True: they are not to be taken for the person.
  bool covers(num ms, bool sounding) {
    if (!sounding || _left <= 0) return false;
    _left -= ms;
    return true;
  }

  /// How much of it is left.
  num get left => math.max(0, _left);
}

/// Sound starts this much after it is given, in seconds, so that the next piece arrives in time.
const voiceLeadSeconds = 0.2;

/// And at most this much, while the sound keeps running out.
const voiceMaxLeadSeconds = 0.4;

/// A piece that comes this long after the sound ran out begins something new.
const _drySeconds = 2;

/// When a piece of a streamed sound starts: for the player of a host
/// (`GeminiLiveAudio.play`), one for each.
class VoiceLead {
  double _lead = voiceLeadSeconds;

  /// In seconds of the output's clock: right after the piece before it ([next]; 0 at the start and after a `silence`), or,
  /// with nothing left to play, a moment after [now].
  double startOf(double next, double now) {
    if (next >= now) return next;
    // Ran out in the middle of an answer: it is given more time.
    _lead = next != 0 && now - next < _drySeconds
        ? math.min(voiceMaxLeadSeconds, _lead + 0.1)
        : voiceLeadSeconds;
    return now + _lead;
  }
}
