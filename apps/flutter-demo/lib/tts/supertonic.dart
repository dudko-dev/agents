// Supertonic 3 (Supertone, OpenRAIL-M) as the APP runs it: transformers.js 4.3.2's
// `TextToAudioPipeline` over `SupertonicForConditionalGeneration` (`tts.ts`'s adapter), one step for
// one step, over any runtime that runs its three ONNX parts ([SttSessions]).
//
// 1. The text wrapped in its language's tag (`<en>…</en>`; `na` for a language it does not have),
//    tags of the text's own taken out ([supertonicText]).
// 2. Its tokenizer ([SupertonicTokenizer]): the file's normalizer (NFKD and its replacements), a
//    UTF-16 code unit a token, the vocabulary's id (else its unknown token's), the first 1000.
// 3. `text_encoder` on the ids, a mask of ones and the voice's style (its `.bin`: rows of 128) →
//    the encoding and the speech's duration in seconds; the duration at speed 1.05 in samples.
// 4. Noise (a standard normal a value, Box-Muller over a uniform source, as the library draws it)
//    in `latent_dim × chunk_compress_factor` channels, a column per `base_chunk_size ×
//    chunk_compress_factor` samples, denoised by `latent_denoiser` in 5 steps.
// 5. `voice_decoder` → 44.1 kHz audio, cut at the duration.

import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import '../speech/asr.dart';
import 'phonon_tokenizer.dart' show NormalizerStep, applySteps, normalizerSteps;
import 'sayers.dart';

/// Its card's settings: 5 denoising steps, a little faster than 1.
const supertonicSteps = 5;
const supertonicSpeed = 1.05;

/// Its tag for a language it has, else `na` ("unknown", its card).
String supertonicTag(List<String> languages, String? language) =>
    language != null && languages.contains(language) ? language : 'na';

final _ownTags = RegExp('</?[a-z]{2}>', caseSensitive: false);

/// The text as it reads it: in its language's tag, tags of the text's own taken out.
String supertonicText(String text, String tag) =>
    '<$tag>${text.replaceAll(_ownTags, ' ').trim()}</$tag>';

/// Its tokenizer (`tokenizer.json`, `tokenizer_config.json`) as the library reads it.
class SupertonicTokenizer {
  SupertonicTokenizer._(this._steps, this._vocab, this._unk, this._max);

  factory SupertonicTokenizer.fromBytes(Uint8List tokenizer, Uint8List config) {
    final json = jsonDecode(utf8.decode(tokenizer)) as Map<String, Object?>;
    final model = json['model'];
    if (model is! Map || model['type'] != 'WordLevel' || model['vocab'] is! Map) {
      throw const FormatException('not a WordLevel tokenizer');
    }
    final pre = json['pre_tokenizer'];
    if (pre is! Map || pre['type'] != 'FixedLength' || pre['length'] != 1) {
      throw const FormatException('not its pre-tokenizer');
    }
    final vocab = <String, int>{
      for (final e in (model['vocab'] as Map).entries) e.key as String: e.value as int,
    };
    final unk = vocab[model['unk_token']] ?? (throw const FormatException('no unknown token'));
    final max = (jsonDecode(utf8.decode(config)) as Map)['model_max_length'];
    if (max is! int || max <= 0) throw const FormatException('no model_max_length');
    return SupertonicTokenizer._(normalizerSteps(json['normalizer']), vocab, unk, max);
  }

  final List<NormalizerStep> _steps;
  final Map<String, int> _vocab;
  final int _unk;
  final int _max;

  /// The text after the normalizer.
  String normalized(String text) => applySteps(_steps, text);

  /// [text]'s ids: a code unit each (the library's `FixedLength` splits by UTF-16), the first
  /// `model_max_length`.
  List<int> encode(String text) {
    final t = normalized(text);
    final n = math.min(t.length, _max);
    return [for (var i = 0; i < n; i++) _vocab[t[i]] ?? _unk];
  }
}

/// Its `config.json`: what the loop needs.
class SupertonicConfig {
  SupertonicConfig.fromBytes(Uint8List bytes)
    : this._(jsonDecode(utf8.decode(bytes)) as Map<String, dynamic>);
  SupertonicConfig._(Map<String, dynamic> c)
    : rate = c['sampling_rate'] as int,
      chunkCompress = c['chunk_compress_factor'] as int,
      baseChunk = c['base_chunk_size'] as int,
      latentDim = c['latent_dim'] as int,
      styleDim = c['style_dim'] as int;
  final int rate, chunkCompress, baseChunk, latentDim, styleDim;
}

/// Standard normal values as the library's `random.gauss()` draws them: Box-Muller over [uniform]
/// (in [0, 1)), the second value of a pair kept for the next.
class Gauss {
  Gauss(this.uniform);
  final double Function() uniform;
  double? _next;

  double call() {
    final kept = _next;
    _next = null;
    if (kept != null) return kept;
    final x2pi = uniform() * 2 * math.pi;
    final g2rad = math.sqrt(-2 * math.log(1 - uniform()));
    _next = math.sin(x2pi) * g2rad;
    return math.cos(x2pi) * g2rad;
  }
}

class SupertonicSayer implements Sayer {
  SupertonicSayer(
    this.sessions,
    this.tokenizer,
    this.config, {
    required this.voiceFile,
    required this.languages,
    double Function()? random,
  }) : _random = random ?? math.Random().nextDouble;

  final SttSessions sessions;
  final SupertonicTokenizer tokenizer;
  final SupertonicConfig config;
  final VoiceFile voiceFile;
  final List<String> languages;
  final double Function() _random;

  @override
  Future<SaidAudio> say(String text, String voice, {String? language}) async {
    final ids = tokenizer.encode(supertonicText(text, supertonicTag(languages, language)));
    if (ids.isEmpty) return SaidAudio(Float32List(0), config.rate);
    final style = await voiceFile(voice);
    final rows = style.length ~/ config.styleDim;
    if (rows == 0 || rows * config.styleDim != style.length) throw ArgumentError('not a voice');
    final styleT = SttTensor('float32', [1, rows, config.styleDim], style);
    final mask = SttTensor('int64', [
      1,
      ids.length,
    ], Int32List(ids.length)..fillRange(0, ids.length, 1));
    try {
      final enc = await sessions.run(
        'text_encoder',
        {
          'input_ids': FeedTensor(SttTensor('int64', [1, ids.length], Int32List.fromList(ids))),
          'attention_mask': FeedTensor(mask),
          'style': FeedTensor(styleT),
        },
        fetch: ['durations'],
        keep: {'last_hidden_state': 'encoder'},
      );
      // The library's float32 steps: `durations.div(speed).mul_(sampling_rate)`.
      final f32 = Float32List(1);
      f32[0] = enc['durations']!.floats[0] / supertonicSpeed;
      f32[0] = f32[0] * config.rate;
      final samples = f32[0];
      final latent = config.baseChunk * config.chunkCompress;
      final length = math.max((samples / latent).ceil(), 1);
      final channels = config.latentDim * config.chunkCompress;
      final noise = Float32List(channels * length);
      final gauss = Gauss(_random);
      for (var i = 0; i < noise.length; i++) {
        noise[i] = gauss();
      }
      final latentMask = SttTensor('int64', [
        1,
        length,
      ], Int32List(length)..fillRange(0, length, 1));
      SttFeed latents = FeedTensor(SttTensor('float32', [1, channels, length], noise));
      for (var step = 0; step < supertonicSteps; step++) {
        final keepAs = 'latents${step % 2}';
        await sessions.run(
          'latent_denoiser',
          {
            'style': FeedTensor(styleT),
            'noisy_latents': latents,
            'latent_mask': FeedTensor(latentMask),
            'encoder_outputs': const FeedKept('encoder'),
            'attention_mask': FeedTensor(mask),
            'timestep': FeedTensor(
              SttTensor('float32', [1], Float32List(1)..[0] = step.toDouble()),
            ),
            'num_inference_steps': FeedTensor(
              SttTensor('float32', [1], Float32List(1)..[0] = supertonicSteps.toDouble()),
            ),
          },
          keep: {'denoised_latents': keepAs},
        );
        latents = FeedKept(keepAs);
      }
      final out = await sessions.run('voice_decoder', {'latents': latents}, fetch: ['waveform']);
      final wave = out['waveform']!.floats;
      final n = math.min(samples.ceil(), wave.length);
      return SaidAudio(Float32List.fromList(wave.sublist(0, math.max(n, 0))), config.rate);
    } finally {
      await sessions.clear();
    }
  }
}
