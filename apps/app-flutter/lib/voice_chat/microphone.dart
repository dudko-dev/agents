// The microphone of a conversation through speech-to-text (`VoiceChatChain`): ONE open microphone
// (`platformLiveAudio`, as the streamed way opens it), judged by the package's energy detector
// frame by frame and recorded from.
//
// Nothing is opened before `start`, which the transport calls inside the person's tap, and `stop`
// lets it go. Voice turn by turn lets it go too while the agent works (`pause`, `resume`). No
// sound is written to disk: a recording stays in memory until it is sent to be written down, or is
// thrown away.
//
// Off the web, while the agent is heard - and a moment after - what the microphone hears is
// silence: the agent does not stop itself. Headphones on a phone need none of that; neither does a
// reading that a phone's echo cancellation was seen to take out (`SpeakerCheck`).

import 'dart:async';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show pcmToWav;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart';

import '../engines/live_audio/headphones.dart';
import '../engines/live_audio/live_audio.dart';
import '../engines/live_audio/pausable.dart';
import 'speaker_check.dart';

/// How long the room and the loudspeaker's buffer go on after the agent's last word.
const voiceEchoTailMs = 400;

/// Whether what the loudspeaker says stays out of the microphone here: the browser cancels it;
/// on a phone, headphones keep it apart.
Future<bool> platformEchoStaysOut() async {
  if (kIsWeb) return true;
  return switch (defaultTargetPlatform) {
    TargetPlatform.android || TargetPlatform.iOS => headphonesConnected(),
    _ => false,
  };
}

class ChainMicrophone implements PausableVoiceDetector {
  ChainMicrophone({
    GeminiLiveAudio Function()? audio,
    bool Function()? agentSpeaks,
    Future<bool> Function()? echoStaysOut,
    int Function()? now,
    this.speaker,
  }) : _make = audio ?? platformLiveAudio,
       _agentSpeaks = agentSpeaks ?? (() => false),
       _echoStaysOut = echoStaysOut ?? platformEchoStaysOut,
       _now = now ?? (() => DateTime.now().millisecondsSinceEpoch);

  final GeminiLiveAudio Function() _make;
  final bool Function() _agentSpeaks;
  final Future<bool> Function() _echoStaysOut;
  final int Function() _now;

  /// What is read and heard meanwhile, where the readings are checked for their echo.
  final SpeakerCheck? speaker;

  _Open? _open;

  /// Whether what the loudspeaker says was found to stay out of this microphone, when it was last
  /// asked (at each opening); false until it is known.
  bool get echoStaysOut => _open?.apart ?? false;

  void _route(_Open open) {
    void apart(bool out) {
      open.apart = out;
      if (!open.closed) speaker?.apart = out;
    }

    unawaited(_echoStaysOut().then(apart, onError: (Object _) => apart(false)));
  }

  @override
  Future<void> start(
    void Function(VoiceFrame frame) onFrame,
    void Function(Object error) onError,
  ) async {
    if (_open != null) throw StateError('The microphone is already open');
    final open = _Open(_make(), onFrame, onError);
    _open = open;
    try {
      await _listen(open);
    } catch (_) {
      _close(open);
      if (identical(_open, open)) _open = null;
      rethrow;
    }
  }

  /// Open [_Open.audio] and judge what it hears.
  Future<void> _listen(_Open open) async {
    final turn = ++open.turn;
    bool current() => !open.closed && open.turn == turn;
    // Until it is known that the agent's voice stays out, it is taken as coming in.
    open.apart = false;
    var spokeAt = -voiceEchoTailMs;
    // Inside the tap: nothing is awaited before the microphone is asked for.
    final opening = open.audio.open(
      onAudio: (heard) {
        if (!current() || open.paused) return;
        var pcm = heard;
        if (!open.apart) {
          final now = _now();
          if (_agentSpeaks()) spokeAt = now;
          speaker?.heard(heard);
          if (now - spokeAt < voiceEchoTailMs && !(speaker?.passes ?? false)) {
            pcm = Int16List(heard.length);
          }
        }
        open.detector.push(pcm).forEach(open.onFrame);
        for (final tap in open.taps) {
          tap.add(pcm);
        }
      },
      onLost: (error) {
        if (current() && !open.paused) open.onError(error);
      },
    );
    _route(open);
    await opening;
    if (current() && !open.paused) speaker?.listening = true;
  }

  @override
  void pause() {
    final open = _open;
    if (open == null || open.paused) return;
    open.paused = true;
    speaker?.listening = false;
    if (open.audio case final PausableLiveAudio audio) {
      audio.pauseMicrophone();
    } else {
      open.audio.close();
    }
  }

  @override
  Future<void> resume() async {
    final open = _open;
    if (open == null || !open.paused) return;
    open.paused = false;
    if (open.audio case final PausableLiveAudio audio) {
      // Headphones may have come or gone while it was paused.
      _route(open);
      await audio.resumeMicrophone();
      if (identical(_open, open) && !open.paused) speaker?.listening = true;
      return;
    }
    // A closed one does not open again: another, as `start` makes it.
    open.audio = _make();
    try {
      await _listen(open);
    } catch (_) {
      open.audio.close();
      rethrow;
    }
  }

  @override
  void stop() {
    final open = _open;
    _open = null;
    speaker?.listening = false;
    if (open != null) _close(open);
  }

  static void _close(_Open open) {
    open.closed = true;
    open.taps.clear();
    open.audio.close();
  }

  /// A recording of the same microphone, from now on.
  Future<Recording> record() => startRecording(
    capture: () {
      final open = _open;
      if (open == null) throw MicError('failed', 'The microphone is not open');
      return _Tap(open);
    },
  );
}

class _Open {
  _Open(this.audio, this.onFrame, this.onError);
  GeminiLiveAudio audio;
  final void Function(VoiceFrame frame) onFrame;
  final void Function(Object error) onError;

  /// One for the whole run: what it learned of the room stays through a pause.
  final detector = EnergyVoiceDetector(sampleRate: geminiLiveInputRate);
  final taps = <_Tap>{};
  var closed = false;
  var paused = false;
  var turn = 0;

  /// What the loudspeaker says stays out of it ([ChainMicrophone.echoStaysOut]).
  var apart = false;
}

/// One recording: what the open microphone hears between `start` and `stop`.
class _Tap implements AudioCaptureLike {
  _Tap(this._open);
  final _Open _open;
  final _bytes = BytesBuilder();

  void add(Int16List pcm) =>
      _bytes.add(pcm.buffer.asUint8List(pcm.offsetInBytes, pcm.lengthInBytes));

  @override
  Future<void> start() async => _open.taps.add(this);

  @override
  Future<CapturedAudio> stop() async {
    _open.taps.remove(this);
    if (_open.closed) throw MicError('failed', 'The microphone is not open');
    final pcm = _bytes.takeBytes();
    return CapturedAudio(
      bytes: pcm.isEmpty ? pcm : pcmToWav(pcm, sampleRate: geminiLiveInputRate),
      mediaType: 'audio/wav',
    );
  }

  @override
  Future<void> cancel() async {
    _open.taps.remove(this);
    _bytes.clear();
  }
}
