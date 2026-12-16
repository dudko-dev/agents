// What runs a speech model on the device, on either side of the conditional import: an isolate
// over ONNX Runtime's native library off the web (`stt_engine_native.dart`), onnxruntime-web's
// WebAssembly in a worker on the web (`stt_engine_web.dart`). 16 kHz mono samples in, the text out.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;

import 'asr.dart';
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

/// A model's transcriber over [sessions], from its own config, generation config and tokenizer
/// (their bytes already checked against their pinned SHA-256).
typedef Transcribe =
    Future<String> Function(Float32List samples, {String? language, required AbortSignal signal});

Transcribe transcriberOf(
  DeviceSpeechModel model,
  SttSessions sessions, {
  required Uint8List config,
  required Uint8List generation,
  required Uint8List tokenizer,
}) {
  Map<String, Object?> json(Uint8List b) => jsonDecode(utf8.decode(b)) as Map<String, Object?>;
  final c = json(config);
  final g = json(generation);
  final t = json(tokenizer);
  switch (model.arch) {
    case SttArch.whisper:
      final w = WhisperTranscriber(
        sessions,
        WhisperSettings.fromJson(c, g),
        WhisperTokens.fromJson(t),
      );
      return w.transcribe;
    case SttArch.moonshine:
      final m = MoonshineTranscriber(
        sessions,
        MoonshineSettings.fromJson(c, g),
        MoonshineTokens.fromJson(t),
      );
      return (samples, {language, required signal}) => m.transcribe(samples, signal: signal);
  }
}
