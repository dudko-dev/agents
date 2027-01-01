// The microphone of a conversation through speech-to-text (`VoiceChatChain`): ONE open microphone
// (`platformLiveAudio`, as the streamed way opens it), judged by the package's energy detector
// frame by frame and recorded from.
//
// Nothing is opened before `start`, which the transport calls inside the person's tap, and `stop`
// lets it go. Voice turn by turn lets it go too while the agent works (`pause`, `resume`). No
// sound is written to disk: a recording stays in memory until it is sent to be written down, or is
// thrown away.
//
// Off the web the answers are read by another player than the one the system's echo cancellation
// listens to, so while the agent is heard - and a moment after - what the microphone hears is
// silence: the agent does not stop itself. Headphones on Android need none of that.

import 'dart:async';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show pcmToWav;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart';

import '../engines/live_audio/headphones.dart';
import '../engines/live_audio/live_audio.dart';
import '../engines/live_audio/pausable.dart';

/// How long the room and the loudspeaker's buffer go on after the agent's last word.
const voiceEchoTailMs = 400;

/// So far back a piece of the microphone is compared with how promptly pieces came.
const _lagWindowMs = 5000;

/// How long ago each piece of the microphone was heard, from how late it came against the samples
/// before it: pieces handed over late (a busy app) are not a gap in the sound. The plugins tell no
/// time of their own, so the promptest piece of the last few seconds stands for "on time".
class DeliveryLag {
  var _samples = 0;

  /// Each piece's arrival, and its arrival less the sound before it: only those that may still be
  /// the least.
  final _offsets = <({int at, double offset})>[];

  /// A piece of [count] samples came at [now] (ms): how long after it could have, ms.
  double add(int count, int now) {
    _samples += count;
    final offset = now - _samples * 1000 / geminiLiveInputRate;
    _offsets
      ..removeWhere((o) => now - o.at > _lagWindowMs || o.offset >= offset)
      ..add((at: now, offset: offset));
    return offset - _offsets.first.offset;
  }

  /// The microphone was paused: what comes next is counted from its own time.
  void reset() {
    _samples = 0;
    _offsets.clear();
  }
}

/// Whether what the loudspeaker says stays out of the microphone here: the browser cancels it;
/// on Android, headphones keep it apart.
Future<bool> platformEchoStaysOut() async {
  if (kIsWeb) return true;
  if (defaultTargetPlatform != TargetPlatform.android) return false;
  return headphonesConnected();
}

class ChainMicrophone implements PausableVoiceDetector {
  ChainMicrophone({
    GeminiLiveAudio Function()? audio,
    bool Function()? agentSpeaks,
    Future<bool> Function()? echoStaysOut,
    int Function()? now,
  }) : _make = audio ?? platformLiveAudio,
       _agentSpeaks = agentSpeaks ?? (() => false),
       _echoStaysOut = echoStaysOut ?? platformEchoStaysOut,
       _now = now ?? (() => DateTime.now().millisecondsSinceEpoch);

  final GeminiLiveAudio Function() _make;
  final bool Function() _agentSpeaks;
  final Future<bool> Function() _echoStaysOut;
  final int Function() _now;

  _Open? _open;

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
  Future<void> _listen(_Open open) {
    final turn = ++open.turn;
    bool current() => !open.closed && open.turn == turn;
    // Until it is known that the agent's voice stays out, it is taken as coming in.
    var apart = false;
    var spokeAt = -voiceEchoTailMs;
    // Inside the tap: nothing is awaited before the microphone is asked for.
    final opening = open.audio.open(
      onAudio: (heard) {
        if (!current() || open.paused) return;
        var pcm = heard;
        final now = _now();
        final lagMs = open.lag.add(heard.length, now);
        if (!apart) {
          if (_agentSpeaks()) spokeAt = now;
          if (now - spokeAt < voiceEchoTailMs) pcm = Int16List(heard.length);
        }
        open.detector.push(pcm, lagMs: lagMs).forEach(open.onFrame);
        for (final tap in open.taps) {
          tap.add(pcm);
        }
      },
      onLost: (error) {
        if (current() && !open.paused) open.onError(error);
      },
    );
    unawaited(_echoStaysOut().then((out) => apart = out, onError: (Object _) => false));
    return opening;
  }

  @override
  void pause() {
    final open = _open;
    if (open == null || open.paused) return;
    open.paused = true;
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
    open.lag.reset();
    if (open.audio case final PausableLiveAudio audio) return audio.resumeMicrophone();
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
  final lag = DeliveryLag();
  var closed = false;
  var paused = false;
  var turn = 0;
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
