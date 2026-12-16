// Pictures ON THIS DEVICE: LCM-Dreamshaper v7 (a Latent Consistency Model of Stable Diffusion 1.5)
// as the app's own pipeline runs it (`apps/app/src/device-models/lcm.ts`, ported line for line and
// held to it by `test/fixtures/lcm_math.json` and `lcm_clip.json`, `tool/gen_device_extras.mjs`):
//
// - the CLIP tokenizer (`vocab.json`, `merges.txt`): byte-level BPE with `</w>` word ends, lower
//   case, 77 ids - `<|startoftext|>`, at most 75 of the prompt, `<|endoftext|>`, padded with it;
// - `text`: CLIP ViT-L/14's text encoder → the prompt's 77 × 768 hidden states;
// - `unet`: the UNet, fed the latents, the timestep, the prompt and the guidance embedding (LCM
//   distils classifier-free guidance into it: ONE pass a step);
// - `vae`: the VAE's decoder - the latents / 0.18215 → the picture in [-1, 1].
//
// Four steps of LCM's scheduler (999, 759, 499, 259), guidance 8.5, 512 × 512. Pure but for the
// sessions ([SttSessions]: ONNX Runtime in an isolate, onnxruntime-web in a worker, fakes in the
// tests) and the random numbers handed in.

import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;

import '../search/device/nfkc.dart' show nfc;
import '../speech/asr.dart';

/// The pipeline's numbers (the app's `LCM`).
abstract final class Lcm {
  static const size = 512;
  static const latent = 64;
  static const channels = 4;
  static const steps = 4;
  static const originalSteps = 50;
  static const trainSteps = 1000;
  static const betaStart = 0.00085;
  static const betaEnd = 0.012;
  static const guidance = 8.5;
  static const embedding = 256;
  static const timestepScaling = 10;
  static const sigmaData = 0.5;
  static const vaeScale = 0.18215;
  static const tokens = 77;
  static const bos = 49406;
  static const eos = 49407;
}

/// The timesteps of [steps] LCM steps (diffusers' `LCMScheduler.set_timesteps`, strength 1).
List<int> lcmTimesteps([int steps = Lcm.steps]) {
  const k = Lcm.trainSteps ~/ Lcm.originalSteps;
  final origin = [for (var i = Lcm.originalSteps; i >= 1; i--) i * k - 1];
  return [for (var i = 0; i < steps; i++) origin[(i * origin.length) ~/ steps]];
}

/// ᾱ_t for every training step: "scaled_linear" betas (their square roots evenly spaced).
Float64List alphasCumprod() {
  final out = Float64List(Lcm.trainSteps);
  final a = math.sqrt(Lcm.betaStart);
  final b = math.sqrt(Lcm.betaEnd);
  var prod = 1.0;
  for (var i = 0; i < Lcm.trainSteps; i++) {
    final root = a + ((b - a) * i) / (Lcm.trainSteps - 1);
    prod *= 1 - root * root;
    out[i] = prod;
  }
  return out;
}

/// The guidance scale as the UNet's `timestep_cond`: sin / cos of (w - 1) × 1000 (256 numbers).
Float32List guidanceEmbedding([double guidance = Lcm.guidance]) {
  const half = Lcm.embedding ~/ 2;
  final w = (guidance - 1) * 1000;
  final scale = math.log(10000) / (half - 1);
  final out = Float32List(Lcm.embedding);
  for (var i = 0; i < half; i++) {
    final x = w * math.exp(-scale * i);
    out[i] = math.sin(x);
    out[half + i] = math.cos(x);
  }
  return out;
}

/// LCM's boundary condition at a timestep: how much of the sample, how much of the prediction.
({double skip, double out}) lcmScalings(int t) {
  final s = (t * Lcm.timestepScaling).toDouble();
  const d2 = Lcm.sigmaData * Lcm.sigmaData;
  return (skip: d2 / (s * s + d2), out: s / math.sqrt(s * s + d2));
}

/// One LCM step (pure): the noise the UNet predicted at [t] → the denoised sample, and - unless it
/// is the last step ([next] null) - the next sample (the denoised one noised again to [next]).
({Float32List denoised, Float32List sample}) lcmStep(
  Float32List sample,
  Float32List eps,
  int t,
  int? next,
  Float64List alphas,
  double Function() noise,
) {
  final a = alphas[t];
  final sc = lcmScalings(t);
  final denoised = Float32List(sample.length);
  final ra = math.sqrt(a), rb = math.sqrt(1 - a);
  for (var i = 0; i < sample.length; i++) {
    final x0 = (sample[i] - rb * eps[i]) / ra;
    denoised[i] = sc.out * x0 + sc.skip * sample[i];
  }
  if (next == null) return (denoised: denoised, sample: denoised);
  final p = alphas[next];
  final rp = math.sqrt(p), rq = math.sqrt(1 - p);
  final noised = Float32List(sample.length);
  for (var i = 0; i < sample.length; i++) {
    noised[i] = rp * denoised[i] + rq * noise();
  }
  return (denoised: denoised, sample: noised);
}

/// The smallest positive double (JavaScript's `Number.MIN_VALUE`).
const _minValue = 5e-324;

/// Standard normal numbers from uniform ones (Box-Muller, the second of each pair kept).
double Function() gaussian(double Function() random) {
  double? spare;
  return () {
    final s = spare;
    if (s != null) {
      spare = null;
      return s;
    }
    final u = math.max(random(), _minValue);
    final v = random();
    final r = math.sqrt(-2 * math.log(u));
    spare = r * math.sin(2 * math.pi * v);
    return r * math.cos(2 * math.pi * v);
  };
}

/// GPT-2's byte → printable character map, which CLIP's BPE vocabulary is written in.
final List<String> _byteChars = () {
  final keep = <int>{
    for (var b = 33; b <= 126; b++) b,
    for (var b = 161; b <= 172; b++) b,
    for (var b = 174; b <= 255; b++) b,
  };
  var n = 0;
  return [for (var b = 0; b < 256; b++) String.fromCharCode(keep.contains(b) ? b : 256 + n++)];
}();

/// CLIP's words: its special tokens, the English contractions, letters, single digits, the rest.
final _clipWords = RegExp(
  r"<\|startoftext\|>|<\|endoftext\|>|'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+",
  unicode: true,
  caseSensitive: false,
);

/// JavaScript's `\s` (its WhiteSpace and LineTerminator).
final _jsSpaces = RegExp('[\t\n\u000B\f\r    -     　﻿]+');

/// What `trim()` takes once every JavaScript space is one ' '.
final _ends = RegExp(r'^ +| +$');

/// CLIP's tokenizer (OpenAI's `SimpleTokenizer`, Hugging Face's `CLIPTokenizer`): the text NFC,
/// its whitespace collapsed, trimmed, in lower case, cut into words, each word's UTF-8 bytes merged
/// by the BPE ranks with `</w>` on its last piece. → [tokens] ids: `<|startoftext|>`, at most
/// `tokens - 2` of the text (the rest cut), `<|endoftext|>`, then `<|endoftext|>` as padding.
class ClipTokenizer {
  ClipTokenizer(this.vocab, String merges, {this.tokens = Lcm.tokens}) {
    var i = 0;
    for (final l in merges.split('\n')) {
      if (l.isEmpty || l.startsWith('#version')) continue;
      _ranks[l] = i++;
    }
  }

  /// From the model's `vocab.json` and `merges.txt`, as read.
  factory ClipTokenizer.fromFiles(Uint8List vocabJson, Uint8List merges) {
    final v = jsonDecode(utf8.decode(vocabJson));
    if (v is! Map) throw const FormatException('not a vocabulary');
    return ClipTokenizer({
      for (final MapEntry(:key, :value) in v.entries)
        if (key is String && value is int) key: value,
    }, utf8.decode(merges));
  }

  final Map<String, int> vocab;
  final int tokens;
  final _ranks = <String, int>{};
  final _cache = <String, List<String>>{};

  List<String> _bpe(String word) {
    final had = _cache[word];
    if (had != null) return had;
    // By code point, as JavaScript's spread of a string.
    var parts = [for (final r in word.runes) String.fromCharCode(r)];
    parts[parts.length - 1] += '</w>';
    for (;;) {
      var best = -1;
      var rank = 1 << 62;
      for (var i = 0; i < parts.length - 1; i++) {
        final r = _ranks['${parts[i]} ${parts[i + 1]}'];
        if (r != null && r < rank) {
          rank = r;
          best = i;
        }
      }
      if (best < 0) break;
      final pair = '${parts[best]} ${parts[best + 1]}';
      final merged = <String>[];
      for (var i = 0; i < parts.length; i++) {
        if (i < parts.length - 1 && '${parts[i]} ${parts[i + 1]}' == pair) {
          merged.add(parts[i] + parts[i + 1]);
          i++;
        } else {
          merged.add(parts[i]);
        }
      }
      parts = merged;
    }
    _cache[word] = parts;
    return parts;
  }

  /// [text]'s [tokens] ids.
  Int32List encode(String text) {
    final clean = nfc(text).replaceAll(_jsSpaces, ' ').replaceAll(_ends, '').toLowerCase();
    final ids = <int>[];
    for (final m in _clipWords.allMatches(clean)) {
      final chars = [for (final b in utf8.encode(m[0]!)) _byteChars[b]].join();
      for (final piece in _bpe(chars)) {
        final id = vocab[piece];
        if (id != null) ids.add(id);
      }
    }
    final out = Int32List(tokens)..fillRange(0, tokens, Lcm.eos);
    out[0] = Lcm.bos;
    final body = ids.length > tokens - 2 ? ids.sublist(0, tokens - 2) : ids;
    out.setRange(1, 1 + body.length, body);
    out[body.length + 1] = Lcm.eos;
    return out;
  }
}

/// A picture: RGB bytes, row by row.
class LcmPicture {
  const LcmPicture(this.rgb, this.width, this.height);
  final Uint8List rgb;
  final int width;
  final int height;
}

/// The decoder's picture (channels first, in [-1, 1]) as RGB bytes.
LcmPicture toRgb(Float32List data, List<int> dims) {
  if (dims.length != 4 || dims[1] != 3) throw const FormatException('not a picture');
  final height = dims[2], width = dims[3];
  final plane = width * height;
  if (data.length < plane * 3) throw const FormatException('not a picture');
  final rgb = Uint8List(plane * 3);
  for (var p = 0; p < plane; p++) {
    for (var c = 0; c < 3; c++) {
      final x = ((data[c * plane + p] + 1) / 2) * 255;
      // `Math.round` into a Uint8ClampedArray: half up, clamped, NaN 0.
      rgb[p * 3 + c] = x.isNaN ? 0 : (x + 0.5).floor().clamp(0, 255);
    }
  }
  return LcmPicture(rgb, width, height);
}

/// The painter over the model's sessions (`text`, `unet`, `vae`): a prompt → a 512 × 512
/// picture. [onStep] after each UNet step and after the decoder (`total` = steps + 1); [signal]
/// is read between the parts.
Future<LcmPicture> paintLcm(
  SttSessions s,
  ClipTokenizer tokenizer,
  String prompt, {
  double Function()? random,
  void Function(int done, int total)? onStep,
  AbortSignal? signal,
}) async {
  final alphas = alphasCumprod();
  final ids = tokenizer.encode(prompt);
  final text = await s.run(
    'text',
    {
      'input_ids': FeedTensor(SttTensor('int32', [1, ids.length], ids)),
    },
    fetch: const ['last_hidden_state'],
  );
  signal?.throwIfAborted();
  final hidden = text['last_hidden_state']!;
  final noise = gaussian(random ?? math.Random().nextDouble);
  const n = Lcm.channels * Lcm.latent * Lcm.latent;
  var sample = Float32List(n);
  for (var i = 0; i < n; i++) {
    sample[i] = noise();
  }
  final times = lcmTimesteps();
  final cond = SttTensor('float32', const [1, Lcm.embedding], guidanceEmbedding());
  const shape = [1, Lcm.channels, Lcm.latent, Lcm.latent];
  final prompted = SttTensor('float32', hidden.shape, hidden.floats);
  var denoised = sample;
  for (var i = 0; i < times.length; i++) {
    final t = times[i];
    final out = await s.run(
      'unet',
      {
        'sample': FeedTensor(SttTensor('float32', shape, sample)),
        'timestep': FeedTensor(SttTensor('int64', const [1], Int32List.fromList([t]))),
        'encoder_hidden_states': FeedTensor(prompted),
        'timestep_cond': FeedTensor(cond),
      },
      fetch: const ['out_sample'],
    );
    signal?.throwIfAborted();
    final step = lcmStep(
      sample,
      out['out_sample']!.floats,
      t,
      i + 1 < times.length ? times[i + 1] : null,
      alphas,
      noise,
    );
    denoised = step.denoised;
    sample = step.sample;
    onStep?.call(i + 1, times.length + 1);
  }
  final latents = Float32List(n);
  for (var i = 0; i < n; i++) {
    latents[i] = denoised[i] / Lcm.vaeScale;
  }
  final image = await s.run(
    'vae',
    {'latent_sample': FeedTensor(SttTensor('float32', shape, latents))},
    fetch: const ['sample'],
  );
  signal?.throwIfAborted();
  onStep?.call(times.length + 1, times.length + 1);
  final picture = image['sample']!;
  return toRgb(picture.floats, picture.shape);
}
