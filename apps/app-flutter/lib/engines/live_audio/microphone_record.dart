// The microphone by the plugin `record` (Android, iOS, macOS, Windows): a stream of 16-bit PCM with
// the system's echo cancellation where the plugin has it - Android's voice communication source and
// AcousticEchoCanceler, Apple's voice processing. On Windows it has none. A
// system that refuses to cancel (a Mac's combined device, an Android phone without the effect) does
// so without a word: the plugin logs it and records all the same.

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show MicError;
import 'package:dudko_agent_flutter/voice_session.dart' show geminiLiveInputRate;
import 'package:flutter/foundation.dart';
import 'package:record/record.dart';

import 'device_audio.dart';
import 'headphones.dart';

/// The slice of `AudioRecorder` it drives (the tests hand in a fake).
abstract class LiveRecorder {
  Future<bool> hasPermission();
  Future<Stream<Uint8List>> startStream(RecordConfig config);
  Future<void> dispose();
}

class _PluginRecorder implements LiveRecorder {
  final _r = AudioRecorder();
  @override
  Future<bool> hasPermission() => _r.hasPermission();
  @override
  Future<Stream<Uint8List>> startStream(RecordConfig config) => _r.startStream(config);
  @override
  Future<void> dispose() => _r.dispose();
}

class RecordMicrophone implements LiveMicrophone {
  RecordMicrophone({
    TargetPlatform? platform,
    LiveRecorder Function()? recorder,
    Future<bool> Function()? headphones,
    this.processing = true,
  }) : _platform = platform ?? defaultTargetPlatform,
       _make = recorder ?? _PluginRecorder.new,
       _headphones = headphones ?? headphonesConnected;

  final TargetPlatform _platform;
  final LiveRecorder Function() _make;
  final Future<bool> Function() _headphones;

  /// False only for the sound check's comparison: nothing is cancelled then.
  final bool processing;
  LiveRecorder? _recorder;
  bool _closed = false;

  @override
  bool get cancelsEcho => _platform != TargetPlatform.windows;

  @override
  Future<void> prepare() async {
    if (_closed) throw _gone();
    final recorder = _recorder = _make();
    final bool allowed;
    try {
      allowed = await recorder.hasPermission();
    } catch (err) {
      throw MicError('unsupported', '$err');
    }
    if (!allowed) throw MicError('not-allowed');
  }

  @override
  Future<Stream<Uint8List>> start() async {
    final recorder = _recorder;
    if (recorder == null) throw _gone();
    final loud = _platform == TargetPlatform.android && !await _headphones();
    if (_closed) throw _gone();
    try {
      return await recorder.startStream(
        liveRecordConfig(speakerphone: loud, processing: processing),
      );
    } catch (err) {
      throw MicError('busy', '$err');
    }
  }

  @override
  void close() {
    _closed = true;
    final recorder = _recorder;
    _recorder = null;
    // The plugin does one thing after another: this follows whatever is pending.
    unawaited(recorder?.dispose().catchError((Object _) {}));
  }

  static StateError _gone() => StateError('The microphone was closed');
}

RecordConfig liveRecordConfig({required bool speakerphone, bool processing = true}) => RecordConfig(
  encoder: AudioEncoder.pcm16bits,
  sampleRate: geminiLiveInputRate,
  numChannels: 1,
  echoCancel: processing,
  noiseSuppress: processing,
  autoGain: processing,
  // A phone call stops it and its end starts it again; one that lasts ends the session.
  audioInterruption: AudioInterruptionMode.pauseResume,
  audioRouteChange: AudioRouteChangeMode.follow,
  androidConfig: AndroidRecordConfig(
    // What a call uses: the systems cancel echo for it. The speaker by hand, or such a sound goes to
    // the earpiece.
    // Without processing, the plain source: the call's one cancels by itself on many phones.
    audioSource: processing ? AndroidAudioSource.voiceCommunication : AndroidAudioSource.mic,
    audioManagerMode: AudioManagerMode.modeInCommunication,
    speakerphone: speakerphone,
  ),
  // No A2DP: a headset that plays by it has no microphone.
  iosConfig: const IosRecordConfig(
    categoryOptions: [
      IosAudioCategoryOption.defaultToSpeaker,
      IosAudioCategoryOption.allowBluetooth,
    ],
  ),
);
