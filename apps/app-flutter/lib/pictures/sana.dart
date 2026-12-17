// Pictures ON THIS DEVICE at 1024 px off the web: SANA-Sprint 0.6B as the web app's own pipeline
// runs it (`apps/app/src/device-models/sana.ts`, ported line for line and held to it by
// `test/fixtures/sana_math.json`, `tool/gen_pictures.mjs`), on ONNX Runtime's CPU:
//
// 1. `encoder` - Gemma 2 2B (4-bit weights): its token embeddings are a table of its own (4-bit in
//    blocks of 32, a 16-bit scale each - only the prompt's rows are read); the prompt in lower case
//    after the pipeline's instruction; the first row and the rows from the instruction's last token
//    on are kept - at most 300 rows of 2304;
// 2. `transformer` - the 0.6B transformer: TrigFlow consistency sampling in two steps (timesteps
//    π/2, 1.3, 0), guidance 4.5 embedded (× 0.1);
// 3. `vae` - the DC-AE decoder (32 × 32 × 32 latents / 0.41407 → a 1024 × 1024 picture).
//
// Each stage runs in a runtime of its own, let go before the next starts (`stageOf`): the stages
// hold gigabytes each, never at once. Pure but for the sessions, the tokenizer, the table's rows
// and the random numbers handed in.

import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;

import '../ondevice/parts.dart';
import '../search/device/catalog.dart';
import '../speech/asr.dart';
import 'lcm.dart' show LcmPicture, toRgb;
import 'picture_catalog.dart';

/// The pipeline's numbers (the app's `SANA`).
abstract final class Sana {
  static const size = 1024;
  static const side = 32;
  static const channels = 32;
  static const embedWidth = 2304;
  static const vocab = 256000;
  static const bos = 2;
  static const block = 32;
  static const maxSequence = 300;
  static const sigmaData = 0.5;
  static const maxTimestep = 1.5708;
  static const intermediateTimestep = 1.3;
  static const guidance = 4.5;
  static const guidanceScale = 0.1;
  static const vaeScale = 0.41407;

  /// Bytes of one row of the 4-bit table, and of its scales.
  static const rowBytes = embedWidth ~/ 2;
  static const scaleBytes = (embedWidth ~/ block) * 2;
}

/// The pipeline's `complex_human_instruction`, joined by new lines, before the prompt.
const sanaInstruction =
    "Given a user prompt, generate an 'Enhanced prompt' that provides detailed visual "
    'descriptions suitable for image generation. Evaluate the level of detail in the user prompt:\n'
    '- If the prompt is simple, focus on adding specifics about colors, shapes, sizes, textures, '
    'and spatial relationships to create vivid and concrete scenes.\n'
    '- If the prompt is already detailed, refine and enhance the existing details slightly without '
    'overcomplicating.\n'
    'Here are examples of how to transform or refine prompts:\n'
    '- User Prompt: A cat sleeping -> Enhanced: A small, fluffy white cat curled up in a round '
    'shape, sleeping peacefully on a warm sunny windowsill, surrounded by pots of blooming red '
    'flowers.\n'
    '- User Prompt: A busy city street -> Enhanced: A bustling city street scene at dusk, '
    'featuring glowing street lamps, a diverse crowd of people in colorful clothing, and a '
    'double-decker bus passing by towering glass skyscrapers.\n'
    'Please generate only the enhanced description for the prompt below and avoid including any '
    'additional commentary or evaluations:\n'
    'User Prompt: ';

/// The texts the tokenizer is asked for: the instruction alone, and with the prompt (lower case,
/// trimmed) - the app's `sanaIds` tokenizes both.
List<String> sanaTexts(String prompt) => [
  sanaInstruction,
  sanaInstruction + prompt.toLowerCase().trim(),
];

/// The ids the encoder reads and which of its rows the caption keeps (the app's `sanaIds`), from
/// the tokens of [sanaTexts]: `<bos>`, the instruction and the prompt cut at the instruction's
/// length + 298; kept: the first row and every row from the instruction's last token on.
({List<int> ids, List<int> keep}) sanaIds(List<int> instruction, List<int> withPrompt) {
  final head = instruction.length + 1;
  final all = [Sana.bos, ...withPrompt];
  final ids = all.sublist(0, math.min(all.length, head + Sana.maxSequence - 2));
  final keep = [0, for (var i = head - 1; i < ids.length; i++) i];
  return (ids: ids, keep: keep);
}

/// IEEE half-precision bits → a number (the app's `fromHalfBits`).
double fromHalfBits(int h) {
  final sign = h & 0x8000 != 0 ? -1.0 : 1.0;
  final exp = (h >> 10) & 0x1f;
  final mant = h & 0x3ff;
  if (exp == 0) return sign * mant * math.pow(2, -24);
  if (exp == 0x1f) return mant != 0 ? double.nan : sign * double.infinity;
  return sign * (1 + mant / 1024) * math.pow(2, exp - 15);
}

/// A row of the 4-bit table and its scales.
typedef SanaRow = ({Uint8List q, Uint8List scales});

/// Reads a row of the table by token id.
typedef SanaRows = Future<SanaRow> Function(int id);

/// The rows of the table for [ids] (the app's `sanaEmbeddings`): each value `(nibble − 8) ×
/// scale`, the even column in the low nibble, a 16-bit scale per block of 32.
Future<Float32List> sanaEmbeddings(List<int> ids, SanaRows rowOf) async {
  const w = Sana.embedWidth;
  final out = Float32List(ids.length * w);
  for (var r = 0; r < ids.length; r++) {
    final id = ids[r];
    if (id < 0 || id >= Sana.vocab) throw const FormatException('not its token');
    final row = await rowOf(id);
    if (row.q.length != Sana.rowBytes || row.scales.length != Sana.scaleBytes) {
      throw const FormatException('not its table');
    }
    final sv = ByteData.sublistView(row.scales);
    for (var c = 0; c < w; c++) {
      final byte = row.q[c >> 1];
      final nibble = c & 1 != 0 ? byte >> 4 : byte & 15;
      final scale = fromHalfBits(sv.getUint16((c ~/ Sana.block) * 2, Endian.little));
      out[r * w + c] = (nibble - 8) * scale;
    }
  }
  return out;
}

/// Stage 1: the caption, `[rows × 2304]`.
Future<Float32List> sanaEncode(
  SttSessions s,
  ({List<int> ids, List<int> keep}) tokens,
  SanaRows rowOf,
) async {
  final (:ids, :keep) = tokens;
  const w = Sana.embedWidth;
  final embeds = await sanaEmbeddings(ids, rowOf);
  final out = await s.run(
    'encoder',
    {
      'embeds': FeedTensor(SttTensor('float32', [1, ids.length, w], embeds)),
    },
    fetch: const ['hidden'],
  );
  final hidden = out['hidden']?.floats;
  if (hidden == null || hidden.length != ids.length * w) {
    throw const FormatException('not its states');
  }
  final caption = Float32List(keep.length * w);
  for (var i = 0; i < keep.length; i++) {
    caption.setRange(i * w, (i + 1) * w, hidden, keep[i] * w);
  }
  return caption;
}

/// The timesteps of the two steps, then the end.
List<double> sanaTimesteps() => const [Sana.maxTimestep, Sana.intermediateTimestep, 0];

const _minValue = 5e-324;

/// A standard normal number (Box-Muller, the app's: one per two uniform numbers).
double _gaussian(double Function() random) {
  final u = math.max(random(), _minValue);
  return math.sqrt(-2 * math.log(u)) * math.cos(2 * math.pi * random());
}

/// Stage 2: noise (× σ_data) brought to latents (the app's `sanaDenoise`). Returns the latents
/// `[32 × 32 × 32]`, divided by σ_data.
Future<Float32List> sanaDenoise(
  SttSessions s,
  Float32List caption, {
  required double Function() random,
  void Function(int done, int total)? onStep,
  AbortSignal? signal,
}) async {
  const w = Sana.embedWidth;
  final rows = caption.length ~/ w;
  if (rows * w != caption.length || rows < 1 || rows > Sana.maxSequence) {
    throw const FormatException('not its caption');
  }
  const n = Sana.channels * Sana.side * Sana.side;
  const dims = [1, Sana.channels, Sana.side, Sana.side];
  var x = Float32List(n);
  for (var i = 0; i < n; i++) {
    x[i] = _gaussian(random) * Sana.sigmaData;
  }
  final text = SttTensor('float32', [1, rows, w], caption);
  final guidance = SttTensor('float32', const [
    1,
  ], Float32List.fromList([Sana.guidance * Sana.guidanceScale]));
  final times = sanaTimesteps();
  var x0 = x;
  for (var k = 0; k < times.length - 1; k++) {
    final st = times[k];
    final t = times[k + 1];
    final c = math.sin(st) / (math.sin(st) + math.cos(st));
    final norm = math.sqrt(c * c + (1 - c) * (1 - c));
    final input = Float32List(n);
    for (var i = 0; i < n; i++) {
      input[i] = (x[i] / Sana.sigmaData) * norm;
    }
    final out = await s.run(
      'transformer',
      {
        'latents': FeedTensor(SttTensor('float32', dims, input)),
        'caption': FeedTensor(text),
        'timestep': FeedTensor(SttTensor('float32', const [1], Float32List.fromList([c]))),
        'guidance': FeedTensor(guidance),
      },
      fetch: const ['velocity'],
    );
    signal?.throwIfAborted();
    final v = out['velocity']?.floats;
    if (v == null || v.length != n) throw const FormatException('not its prediction');
    x0 = Float32List(n);
    for (var i = 0; i < n; i++) {
      final flow =
          (((1 - 2 * c) * input[i] + (1 - 2 * c + 2 * c * c) * v[i]) / norm) * Sana.sigmaData;
      x0[i] = math.cos(st) * x[i] - math.sin(st) * flow;
    }
    if (t > 0) {
      final next = Float32List(n);
      for (var i = 0; i < n; i++) {
        next[i] = math.cos(t) * x0[i] + math.sin(t) * _gaussian(random) * Sana.sigmaData;
      }
      x = next;
    }
    onStep?.call(k + 1, times.length - 1);
  }
  final out = Float32List(n);
  for (var i = 0; i < n; i++) {
    out[i] = x0[i] / Sana.sigmaData;
  }
  return out;
}

/// Stage 3: the latents → the picture (the decoder's −1..1 mapped to 0..255).
Future<LcmPicture> sanaDecode(SttSessions s, Float32List latents) async {
  const n = Sana.channels * Sana.side * Sana.side;
  if (latents.length != n) throw const FormatException('not its latents');
  final scaled = Float32List(n);
  for (var i = 0; i < n; i++) {
    scaled[i] = latents[i] / Sana.vaeScale;
  }
  final out = await s.run(
    'vae',
    {
      'latents': FeedTensor(
        SttTensor('float32', const [1, Sana.channels, Sana.side, Sana.side], scaled),
      ),
    },
    fetch: const ['image'],
  );
  final image = out['image'];
  if (image == null ||
      image.shape.length != 4 ||
      image.shape[2] != Sana.size ||
      image.shape[3] != Sana.size) {
    throw const FormatException('not its picture');
  }
  return toRgb(image.floats, image.shape);
}

/// One stage of a model of stages: only that part's files (checked when its runtime starts) and,
/// for the encoder, the tokenizer read with it and the table's files checked with it.
class StageModel extends DeviceModel implements OrtPartsModel {
  StageModel._(DeviceImageModel m, this.part, List<String> paths, this.texts)
    : parts = {part: m.parts[part]!},
      super(
        id: m.id,
        label: m.label,
        repo: m.repo,
        revision: m.revision,
        license: m.license,
        licenseUrl: m.licenseUrl,
        licenseHolder: m.licenseHolder,
        files: [for (final p in paths) m.file(p)],
      );

  final String part;

  @override
  final Map<String, String> parts;

  @override
  Map<String, String> get externalData => const {};

  @override
  final List<String> texts;

  @override
  String get weights => 'q8';
}

/// SANA-Sprint's stage [part] (`encoder`, `transformer`, `vae`).
StageModel sanaStage(DeviceImageModel m, String part) => switch (part) {
  'encoder' => StageModel._(
    m,
    part,
    [sanaTokenizerPath, sanaTablePath, sanaScalesPath, m.parts['encoder']!],
    const [sanaTokenizerPath],
  ),
  _ => StageModel._(m, part, [m.parts[part]!], const []),
};
