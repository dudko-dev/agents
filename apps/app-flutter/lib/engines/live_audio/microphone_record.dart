// The microphone by the plugin `record` (Android, iOS, macOS, Windows): a stream of 16-bit PCM with
// the system's echo cancellation where the plugin has it - Android's voice communication source and
// AcousticEchoCanceler, Apple's voice processing. On Windows it has none.

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show MicError;
import 'package:dudko_agent_flutter/voice_session.dart' show geminiLiveInputRate;
import 'package:flutter/foundation.dart';
import 'package:record/record.dart';

import 'device_audio.dart';

/// The slice of `AudioRecorder` it drives (the tests hand in a fake).
abstract class LiveRecorder {
  Future<bool> hasPermission();
  Future<List<InputDevice>> listInputDevices();
  Future<Stream<Uint8List>> startStream(RecordConfig config);
  Future<void> dispose();
}

class _PluginRecorder implements LiveRecorder {
  final _r = AudioRecorder();
  @override
  Future<bool> hasPermission() => _r.hasPermission();
  @override
  Future<List<InputDevice>> listInputDevices() => _r.listInputDevices();
  @override
  Future<Stream<Uint8List>> startStream(RecordConfig config) => _r.startStream(config);
  @override
  Future<void> dispose() => _r.dispose();
}

class RecordMicrophone implements LiveMicrophone {
  RecordMicrophone({TargetPlatform? platform, LiveRecorder Function()? recorder})
    : _platform = platform ?? defaultTargetPlatform,
      _make = recorder ?? _PluginRecorder.new;

  final TargetPlatform _platform;
  final LiveRecorder Function() _make;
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
    if (_closed || recorder == null) throw _gone();
    final loud = _platform == TargetPlatform.android && !await _headset(recorder);
    if (_closed) throw _gone();
    try {
      return await recorder.startStream(liveRecordConfig(speakerphone: loud));
    } catch (err) {
      throw MicError('busy', '$err');
    }
  }

  /// A headset is there: then the sound stays in it.
  Future<bool> _headset(LiveRecorder recorder) async {
    try {
      return (await recorder.listInputDevices()).any((d) => _headsets.contains(d.type));
    } catch (_) {
      return false;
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

const _headsets = {
  InputDeviceType.wiredHeadset,
  InputDeviceType.bluetoothSco,
  InputDeviceType.bluetoothLe,
  InputDeviceType.usb,
};

RecordConfig liveRecordConfig({required bool speakerphone}) => RecordConfig(
  encoder: AudioEncoder.pcm16bits,
  sampleRate: geminiLiveInputRate,
  numChannels: 1,
  echoCancel: true,
  noiseSuppress: true,
  autoGain: true,
  // A phone call stops it and its end starts it again; one that lasts ends the session.
  audioInterruption: AudioInterruptionMode.pauseResume,
  audioRouteChange: AudioRouteChangeMode.follow,
  androidConfig: AndroidRecordConfig(
    // What a call uses: the systems cancel echo for it. The speaker by hand, or such a sound goes to
    // the earpiece.
    audioSource: AndroidAudioSource.voiceCommunication,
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
