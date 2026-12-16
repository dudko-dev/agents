// What runs a speech model on the device, on either side of the conditional import: an isolate
// over ONNX Runtime's native library off the web (`stt_engine_native.dart`), onnxruntime-web's
// WebAssembly in a worker on the web (`stt_engine_web.dart`). 16 kHz mono samples in, the text out.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;

import 'asr.dart';
import 'nemo_asr.dart';
import 'nemo_mel.dart';
import 'nemo_tokens.dart';
import 'stt_catalog.dart';
import 'stt_tokens.dart';

/// Why the engine could not transcribe: `missing` (a file is not here, or not its pinned self -
/// then it is deleted), `failed` (the runtime could not run it) or `timeout` (it ran past its
/// bound, [transcribeBound], and was stopped).
class SttEngineError implements Exception {
  const SttEngineError(this.kind);
  final String kind;
  @override
  String toString() => 'SttEngineError($kind)';
}

abstract class SttEngine {
  /// The text of [samples] (16 kHz mono). [language]: what `sttLanguage` gave, if anything.
  Future<String> transcribe(Float32List samples, {String? language, required AbortSignal signal});

  /// Let the runtime go (the model deleted, another chosen, the app leaving).
  void close();
}

/// A model's transcriber over [sessions], from its small files ([DeviceSpeechModel.texts], by path:
/// their bytes already checked against their pinned SHA-256).
typedef Transcribe =
    Future<String> Function(Float32List samples, {String? language, required AbortSignal signal});

Transcribe transcriberOf(
  DeviceSpeechModel model,
  SttSessions sessions,
  Map<String, Uint8List> texts,
) {
  Uint8List bytes(String path) => texts[path] ?? (throw ArgumentError('no $path'));
  Map<String, Object?> json(String path) =>
      jsonDecode(utf8.decode(bytes(path))) as Map<String, Object?>;
  List<String> vocab() => nemoVocab(utf8.decode(bytes('vocab.txt')));
  switch (model.arch) {
    case SttArch.whisper:
      final w = WhisperTranscriber(
        sessions,
        WhisperSettings.fromJson(json(sttConfigPath), json(sttGenerationPath)),
        WhisperTokens.fromJson(json(sttTokenizerPath)),
      );
      return w.transcribe;
    case SttArch.moonshine:
      final m = MoonshineTranscriber(
        sessions,
        MoonshineSettings.fromJson(json(sttConfigPath), json(sttGenerationPath)),
        MoonshineTokens.fromJson(json(sttTokenizerPath)),
      );
      return (samples, {language, required signal}) => m.transcribe(samples, signal: signal);
    case SttArch.parakeetCtc:
      final c = ParakeetCtcTranscriber(
        sessions,
        ParakeetFeatures.fromJson(json('preprocessor_config.json')),
        ParakeetTokens.fromJson(json('tokenizer.json')),
      );
      return (samples, {language, required signal}) => c.transcribe(samples, signal: signal);
    case SttArch.parakeetTdt:
      final t = ParakeetTdtTranscriber(sessions, vocab());
      return (samples, {language, required signal}) => t.transcribe(samples, signal: signal);
    case SttArch.canary:
      final c = CanaryTranscriber(sessions, vocab());
      return c.transcribe;
    case SttArch.nemotron:
      final n = NemotronTranscriber(sessions, vocab());
      return (samples, {language, required signal}) => n.transcribe(samples, signal: signal);
  }
}
