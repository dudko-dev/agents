// What runs a voice model on the device, on either side of the conditional import: an isolate
// over ONNX Runtime's native library off the web (`tts_engine_native.dart`), onnxruntime-web's
// WebAssembly in a worker on the web (`tts_engine_web.dart`). A piece of text and a voice in, the
// samples out.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;

import '../search/device/catalog.dart';
import '../speech/asr.dart';
import 'g2p/english.dart';
import 'phonon_tokenizer.dart';
import 'sayers.dart';
import 'supertonic.dart';
import 'tts_catalog.dart';

/// Why the engine could not read: `missing` (a file is not here, or not its pinned self - then it
/// is deleted), `failed` (the runtime could not run it) or `timeout` (it ran past its bound,
/// [sayBound], and was stopped).
class TtsEngineError implements Exception {
  const TtsEngineError(this.kind);
  final String kind;
  @override
  String toString() => 'TtsEngineError($kind)';
}

abstract class TtsEngine {
  /// [text] (one piece, at most [sayMaxChars]) in [voice], one of the model's own.
  Future<SaidAudio> say(String text, String voice, {String? language, required AbortSignal signal});

  /// Let the runtime go (the model deleted, another chosen, the app leaving).
  void close();
}

/// The bytes of the demo's two G2P assets (gzip): spaCy's tokenizer rules and the tagger.
typedef G2pAssets = ({Uint8List rules, Uint8List tagger});

/// A file of [m] by its own path (not one of the phonemes' files of other repositories).
DeviceModelFile ownFile(DeviceModel m, String path) =>
    m.files.firstWhere((f) => f.repo == null && f.path == path);

/// A file's key among a model's files: its path, and its repository for another's.
String fileKey(DeviceModelFile f) => f.repo == null ? f.path : '${f.repo}/${f.path}';

/// The ONNX parts of [m] by the name its loop runs them under.
Map<String, DeviceModelFile> ttsParts(DeviceTtsModel m) => switch (m.arch) {
  TtsArch.supertonic => {
    'text_encoder': ownFile(m, 'onnx/text_encoder.onnx'),
    'latent_denoiser': ownFile(m, 'onnx/latent_denoiser_quantized.onnx'),
    'voice_decoder': ownFile(m, 'onnx/voice_decoder.onnx'),
  },
  TtsArch.kokoro => {'model': ownFile(m, 'onnx/model_quantized.onnx')},
  TtsArch.kitten => {'model': ownFile(m, 'kitten_tts_2_mini.onnx')},
  TtsArch.phonon => {
    'flow': ownFile(m, 'onnx/flow_lm.onnx'),
    'mimi': ownFile(m, 'onnx/mimi_decoder.onnx'),
  },
};

/// [m]'s sayer over [sessions], its small files read through [bytes] (already checked against
/// their pinned SHA-256), the phonemes' shared part from [assets].
Future<Sayer> sayerOf(
  DeviceTtsModel m,
  SttSessions sessions, {
  required Future<Uint8List> Function(DeviceModelFile f) bytes,
  required Future<G2pAssets> Function() assets,
  double Function()? random,
}) async {
  Future<Float32List> voice(String name) async {
    final path = voiceFilePath(m, name);
    if (path == null) throw ArgumentError('not its voice');
    return floatsOf(await bytes(ownFile(m, path)));
  }

  EnglishShared? shared;
  final accents = <String, Future<String Function(String)>>{};
  Future<String Function(String)> phonemes(String accent) => accents[accent] ??= () async {
    final files = g2pFilesOf(m, accent) ?? (throw ArgumentError('no phonemes for $accent'));
    if (shared == null) {
      final a = await assets();
      shared = EnglishShared.fromGzip(a.rules, a.tagger);
    }
    final g2p = EnglishG2p.load(
      shared!,
      british: accent == 'gb',
      gold: await bytes(files[0]),
      silver: await bytes(files[1]),
      bartConfig: await bytes(files[2]),
      bartWeights: await bytes(files[3]),
    );
    return g2p.call;
  }();

  switch (m.arch) {
    case TtsArch.supertonic:
      return SupertonicSayer(
        sessions,
        SupertonicTokenizer.fromBytes(
          await bytes(ownFile(m, 'tokenizer.json')),
          await bytes(ownFile(m, 'tokenizer_config.json')),
        ),
        SupertonicConfig.fromBytes(await bytes(ownFile(m, 'config.json'))),
        voiceFile: voice,
        languages: m.languages,
        random: random,
      );
    case TtsArch.kokoro:
      return KokoroSayer(
        sessions,
        KokoroTokens.fromBytes(await bytes(ownFile(m, 'tokenizer.json'))),
        voiceFile: voice,
        phonemes: phonemes,
      );
    case TtsArch.kitten:
      final vocab = jsonDecode(utf8.decode(await bytes(ownFile(m, 'vocab.json')))) as Map;
      return KittenSayer(
        sessions,
        {for (final e in vocab.entries) e.key as String: e.value as int},
        readVoicePacks(await bytes(ownFile(m, 'voices_en.npz'))),
        phonemes: phonemes,
      );
    case TtsArch.phonon:
      return PhononSayer(
        sessions,
        PhononTokenizer.fromBytes(await bytes(ownFile(m, 'tokenizer.json'))),
        voiceFile: voice,
        random: random,
      );
  }
}
