// When the person has finished speaking: a port of agent-web-ui's `voice/endpointer.ts`. A voice
// activity detector says "speech" or "not speech" for each short frame of audio, and the
// endpointer turns the frames into utterances. Pure: its only clock is the length of the frames.

import 'dart:async';
import 'dart:math' as math;

/// One frame of audio, as a voice activity detector heard it.
class VoiceFrame {
  const VoiceFrame({
    required this.speech,
    required this.ms,
    this.lagMs,
    this.level,
    this.voiced,
    this.bands,
  });
  final bool speech;

  /// How long the frame is. Frames follow one another: none left out, none twice.
  final num ms;

  /// How long ago the frame ENDED when it is handed over (default 0). A detector that works in
  /// batches, looks back or runs behind must say so: when an utterance began is counted from here,
  /// and a reply dated too late would count as an answer to a question it was said before.
  final num? lagMs;

  /// How loud it was, 0 to 1: only for a level meter.
  final num? level;

  /// It has the tone of a voice, which a breath, a hiss or a knock has not. It decides only what
  /// stops the agent at once (`bargeInVoicedMs`); null: the detector does not tell.
  final bool? voiced;

  /// Its mean square in each speech band (`echoGateBandsHz`, [BandMeter]): what
  /// `VoiceTurnsBargeIn.auto` tells a voice from an echo by. Null: the detector does not tell, and
  /// `auto` behaves like `off`.
  final List<double>? bands;
}

/// The seam of a voice activity detector (a model, an energy meter, a provider's own). No model is
/// bundled here. It hands over every frame as soon as it is judged, or says how late it is
/// ([VoiceFrame.lagMs]): approvals by voice depend on it. It owns its audio stream: [stop] must let
/// the microphone go.
abstract class VoiceActivityDetector {
  /// Start listening. Completes once frames flow; fails when the microphone cannot be had.
  FutureOr<void> start(
    void Function(VoiceFrame frame) onFrame,
    void Function(Object error) onError,
  );

  /// Stop listening and let the microphone go. Called once, also while [start] is pending.
  void stop();
}

/// A detector that lets the device's microphone go and keeps the rest ready, for while it is not
/// listened to (`ChainedTransport.mute`: the agent's turn in voice turn by turn). Without it the
/// microphone stays open then, and what it hears is thrown away.
abstract interface class PausableVoiceDetector implements VoiceActivityDetector {
  /// Let the microphone go. No frames until [resume].
  void pause();

  /// Take the microphone again after [pause]. Fails when it cannot be had. It may be asked for
  /// again, or stopped, before this completes.
  Future<void> resume();
}

class EndpointerOptions {
  const EndpointerOptions({
    this.minSpeechMs = 150,
    this.silenceMs = 700,
    this.minSilenceMs = 350,
    this.shortenOverMs = 5000,
    this.maxUtteranceMs = 60000,
  });

  /// Speech shorter than this is a click or a cough, not an utterance.
  final num minSpeechMs;

  /// The pause that ends a SHORT utterance: "yes" may go on with "but not now".
  final num silenceMs;

  /// The pause that ends a long one: the threshold falls to it as the person talks.
  final num minSilenceMs;

  /// The length of an utterance at which the pause is down to [minSilenceMs].
  final num shortenOverMs;

  /// The longest utterance: cut there, what follows is the next one.
  final num maxUtteranceMs;
}

sealed class EndpointerEvent {
  const EndpointerEvent();
}

/// An utterance began [agoMs] ago (it is known to be one only after `minSpeechMs` of speech).
class EndpointerStart extends EndpointerEvent {
  const EndpointerStart(this.agoMs);
  final num agoMs;
}

/// It ended. [durationMs] is from its first speech to its last.
class EndpointerEnd extends EndpointerEvent {
  const EndpointerEnd({required this.cut, required this.durationMs});

  /// At its longest (`max-length`), not by a pause (`silence`).
  final bool cut;
  final num durationMs;
}

/// What was heard was too short to be an utterance.
class EndpointerDiscard extends EndpointerEvent {
  const EndpointerDiscard();
}

/// `quiet`, something heard that may become an utterance (`maybe`), or an utterance (`speech`).
enum EndpointerState { quiet, maybe, speech }

/// The pause that ends an utterance of [durationMs].
num silenceThreshold(num durationMs, [EndpointerOptions o = const EndpointerOptions()]) {
  final floor = math.min(o.minSilenceMs, o.silenceMs);
  final part = o.shortenOverMs > 0 ? math.min(1, math.max(0, durationMs) / o.shortenOverMs) : 1;
  return o.silenceMs - (o.silenceMs - floor) * part;
}

/// How late a frame is; nothing for a nonsense value.
num lagOf(VoiceFrame frame) {
  final lag = frame.lagMs;
  return lag != null && lag > 0 && lag.isFinite ? lag : 0;
}

/// The frames of a detector as utterances (`createEndpointer`).
class Endpointer {
  Endpointer([this._o = const EndpointerOptions()]);
  final EndpointerOptions _o;
  var _state = EndpointerState.quiet;

  /// Since the first speech frame, this one included.
  num _elapsed = 0;
  num _speech = 0;
  num _silence = 0;

  EndpointerState get state => _state;

  /// Forget what was heard.
  void reset() {
    _state = EndpointerState.quiet;
    _elapsed = _speech = _silence = 0;
  }

  /// Take the next frame; what it changed, if anything.
  EndpointerEvent? push(VoiceFrame frame) {
    final ms = frame.ms;
    if (!(ms > 0) || !ms.isFinite) return null;
    if (_state == EndpointerState.quiet) {
      if (!frame.speech) return null;
      _state = EndpointerState.maybe;
    }
    _elapsed += ms;
    if (frame.speech) {
      _speech += ms;
      _silence = 0;
    } else {
      _silence += ms;
    }
    final durationMs = _elapsed - _silence;
    if (_state == EndpointerState.maybe) {
      if (_speech >= _o.minSpeechMs) {
        _state = EndpointerState.speech;
        return EndpointerStart(_elapsed + lagOf(frame));
      }
      if (_silence < silenceThreshold(durationMs, _o)) return null;
      reset();
      return const EndpointerDiscard();
    }
    final paused = _silence >= silenceThreshold(durationMs, _o);
    if (!paused && _elapsed < _o.maxUtteranceMs) return null;
    reset();
    return EndpointerEnd(cut: !paused, durationMs: durationMs);
  }
}
