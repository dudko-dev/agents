// Speech to text on this device as the demo uses it (the app's `useDeviceModel` for its
// transcription rows, and its `deviceTranscriptionModel`): each offered model's files - their
// state, the ONE download (only with the consent's yes), Stop, Delete - and its runtime, started
// on the first recording; a recording (16 kHz mono WAV, or any PCM / float WAV of the person's
// own) to text, the model told the app's language when it takes one. Nothing is sent anywhere.

import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal, Transcription, TranscriptionModel;

import '../search/device/download.dart';
import '../search/device/model.dart';
import 'stt_catalog.dart';
import 'stt_engine.dart';
import 'wav.dart';

/// Why a transcription on this device failed, in the app's words (`od.stt*`).
const odSttMissing = 'the model is not on this device (download it in Settings → Voice)';
const odSttFailed = 'the model on this device could not run (the browser may be short of memory)';
const odSttTimeout = 'the model on this device took too long and was stopped';

/// The demo's own: a recording in a format the demo cannot decode (it has no decoder of
/// compressed audio, the app has the browser's).
const odSttFormat = 'the recording is not a WAV file, which the model on this device needs';

/// A failure of a transcription on this device: [reason] in the app's words.
class DeviceSttError implements Exception {
  const DeviceSttError(this.reason);
  final String reason;
  @override
  String toString() => 'Speech to text did not work: $reason';
}

/// One speech model on the device: its files and its runtime.
class DeviceSpeechController extends DeviceFilesController {
  DeviceSpeechController({
    required this.model,
    required super.store,
    required super.fetch,
    required this.engineOf,
  });

  @override
  final DeviceSpeechModel model;
  final SttEngine Function(DeviceSpeechModel model, ModelFileStore store) engineOf;
  SttEngine? _engine;

  @override
  void closeEngine() {
    _engine?.close();
    _engine = null;
  }

  /// [audio] (a WAV file) to text, the model told [locale]'s language when it takes one. A file
  /// missing or broken reads the state again (the model then needs a download).
  Future<String> transcribe(
    Uint8List audio, {
    required String locale,
    required AbortSignal signal,
  }) async {
    // Chosen and gone: said at once, never a provider instead.
    if (status.phase == 'missing') throw const DeviceSttError(odSttMissing);
    final Float32List samples;
    try {
      samples = decodeWav(audio);
    } on UnsupportedAudio {
      throw const DeviceSttError(odSttFormat);
    }
    final engine = _engine ??= engineOf(model, await theStore());
    try {
      return (await engine.transcribe(
        samples,
        language: sttLanguage(model, locale),
        signal: signal,
      )).trim();
    } on SttEngineError catch (e) {
      if (signal.aborted) rethrow;
      if (e.kind == 'missing') {
        _engine = null;
        lost();
        throw const DeviceSttError(odSttMissing);
      }
      throw DeviceSttError(e.kind == 'timeout' ? odSttTimeout : odSttFailed);
    }
  }

  /// The transcription model of the core's voice messages (`media.transcriptionModel`).
  TranscriptionModel transcriptionModel(String Function() locale) =>
      _DeviceTranscription(this, locale);
}

class _DeviceTranscription implements TranscriptionModel {
  _DeviceTranscription(this.device, this.locale);
  final DeviceSpeechController device;
  final String Function() locale;

  @override
  String get provider => 'device';

  @override
  String get modelId => device.model.id;

  @override
  Future<Transcription> transcribe(Uint8List audio, AbortSignal signal) async => Transcription(
    text: await device.transcribe(audio, locale: locale(), signal: signal),
  );
}

/// The offered speech models on this device, one controller each.
class DeviceSpeech {
  DeviceSpeech(this.controllers);

  DeviceSpeech.of({
    required Future<ModelFileStore> Function() store,
    required ModelFetch fetch,
    required SttEngine Function(DeviceSpeechModel model, ModelFileStore store) engineOf,
  }) : controllers = {
         for (final m in deviceSpeechModels)
           m.id: DeviceSpeechController(model: m, store: store, fetch: fetch, engineOf: engineOf),
       };

  final Map<String, DeviceSpeechController> controllers;

  /// The controller of [id], else the default model's.
  DeviceSpeechController of(String id) =>
      controllers[id] ?? controllers[defaultDeviceSpeechModel.id]!;

  void dispose() {
    for (final c in controllers.values) {
      c.dispose();
    }
  }
}
