// ENGINE ADAPTER (the demo's, not the package's): the microphone for a voice message and for
// dictation through a provider, by the plugin `record` (BSD-3-Clause, with its platform packages
// record_android / record_darwin / record_linux / record_windows / record_web, BSD-3-Clause too).
// `dudko_agent_flutter` depends on no recording plugin: a host gives the composer an
// `AudioCaptureLike`, and this is one.
//
// What records on each platform: Android's AudioRecord, Apple's AVAudioEngine (iOS, macOS),
// Windows' Media Foundation, Linux's PulseAudio through `parecord` (a separate program, as
// `spd-say` is for the voices), the browser's getUserMedia + an AudioWorklet on the web. Every
// platform records the same thing - 16-bit PCM, 16 kHz, mono, as a STREAM into memory - wrapped
// here in a WAV header (the core's `pcmToWav`): nothing is written to disk, no encoder is needed
// (Linux would need ffmpeg for a compressed file), and both providers that transcribe here
// (Google, OpenAI) take WAV. 32 KB a second: five minutes are about 9.6 MB, under the composer's
// 20 MB for a file.
//
// The permission: Android's RECORD_AUDIO (the plugin's manifest asks for nothing else), the
// microphone usage strings on iOS / macOS (already the app's, for dictation), macOS's
// `com.apple.security.device.audio-input` entitlement. Nothing is asked before the person taps:
// the plugin is made and asked in `start()`, never before.
//
// NOT VERIFIED ON A DEVICE: written against the plugin's API and tested against a scripted
// recorder (`test/recorder_test.dart`); no real microphone has been behind it yet.

import 'dart:async';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show pcmToWav;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart' show TargetPlatform, defaultTargetPlatform, kIsWeb;
import 'package:record/record.dart';

import 'live_audio/headphones.dart';

/// 16 kHz mono: what speech-to-text models take, at a third of a CD's rate.
const recordSampleRate = 16000;

/// The slice of `record`'s `AudioRecorder` this adapter drives (the tests hand in a fake).
abstract class PcmRecorder {
  Future<bool> hasPermission();
  Future<bool> isEncoderSupported(AudioEncoder encoder);
  Future<Stream<Uint8List>> startStream(RecordConfig config);
  Future<void> stop();
  Future<void> cancel();
  Future<void> dispose();
}

class _PluginRecorder implements PcmRecorder {
  final _r = AudioRecorder();
  @override
  Future<bool> hasPermission() => _r.hasPermission();
  @override
  Future<bool> isEncoderSupported(AudioEncoder encoder) => _r.isEncoderSupported(encoder);
  @override
  Future<Stream<Uint8List>> startStream(RecordConfig config) => _r.startStream(config);
  @override
  Future<void> stop() => _r.stop();
  @override
  Future<void> cancel() => _r.cancel();
  @override
  Future<void> dispose() => _r.dispose();
}

/// The microphone for the composer (`ComposerVoiceMessageOptions.capture`,
/// `createRecordingRecognizer(capture:)`): one per recording.
AudioCaptureLike pluginAudioCapture() => PluginAudioCapture(_PluginRecorder());

/// Whether a voice message is recorded by the microphone of a connected Bluetooth headset: not
/// before Android 12. There it takes MODIFY_AUDIO_SETTINGS, which the app has for a voice
/// conversation only (live_audio/microphone_record.dart), and puts the headset into a call.
Future<bool> recordsFromHeadset({TargetPlatform? platform}) async =>
    kIsWeb ||
    (platform ?? defaultTargetPlatform) != TargetPlatform.android ||
    (await androidApiLevel() ?? 31) >= 31;

/// One recording through [PcmRecorder]: the permission asked in [start], the PCM kept in memory
/// until [stop] hands it back as WAV, the recorder released whichever way it ends.
class PluginAudioCapture implements AudioCaptureLike {
  PluginAudioCapture(this._recorder, {Future<bool> Function()? headsetMicrophone})
    : _headset = headsetMicrophone ?? recordsFromHeadset;
  final PcmRecorder _recorder;
  final Future<bool> Function() _headset;
  final _chunks = BytesBuilder(copy: false);
  StreamSubscription<Uint8List>? _sub;
  Completer<void>? _drained;
  bool _released = false;

  @override
  Future<void> start() async {
    final bool allowed;
    try {
      allowed = await _recorder.hasPermission();
    } catch (err) {
      throw MicError('unsupported', '$err');
    }
    if (!allowed) throw MicError('not-allowed');
    if (!await _recorder.isEncoderSupported(AudioEncoder.pcm16bits)) {
      throw MicError('unsupported');
    }
    final headset = await _headset();
    final Stream<Uint8List> stream;
    try {
      stream = await _recorder.startStream(
        RecordConfig(
          encoder: AudioEncoder.pcm16bits,
          sampleRate: recordSampleRate,
          numChannels: 1,
          androidConfig: AndroidRecordConfig(manageBluetooth: headset),
        ),
      );
    } catch (err) {
      // No device, or one held by another app: the plugin says only that it could not start.
      throw MicError('busy', '$err');
    }
    final drained = _drained = Completer<void>();
    _sub = stream.listen(
      _chunks.add,
      onDone: () => drained.isCompleted ? null : drained.complete(),
      onError: (Object _) => drained.isCompleted ? null : drained.complete(),
      cancelOnError: true,
    );
  }

  Future<void> _release() async {
    if (_released) return;
    _released = true;
    try {
      await _recorder.dispose();
    } catch (_) {
      /* best-effort */
    }
  }

  @override
  Future<CapturedAudio> stop() async {
    try {
      await _recorder.stop();
      // The stream closes after the last bytes (the plugin's rule): wait for them, not forever.
      await _drained?.future.timeout(const Duration(seconds: 2), onTimeout: () {});
    } finally {
      await _sub?.cancel();
      await _release();
    }
    final pcm = _chunks.takeBytes();
    return CapturedAudio(
      bytes: pcm.isEmpty ? pcm : pcmToWav(pcm, sampleRate: recordSampleRate),
      mediaType: 'audio/wav',
    );
  }

  @override
  Future<void> cancel() async {
    try {
      await _recorder.cancel();
    } catch (_) {
      /* never started, or already gone */
    } finally {
      await _sub?.cancel();
      _chunks.clear();
      await _release();
    }
  }
}
