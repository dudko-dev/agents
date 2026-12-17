// "Search by meaning" ON THIS DEVICE (the app's `device-models/models.ts`): the one embedding model
// this app offers - multilingual-e5-small, the app's pinned files at the app's pinned commit, each
// with its size and SHA-256 - and how its input and output are shaped as the app's are (the
// `query: ` / `passage: ` prefixes, a text in pieces that fit the model's 512 tokens whole, mean
// pooling of the last hidden state over the attention mask, unit length).

import 'dart:math' as math;
import 'dart:typed_data';

import '../../app/i18n.dart' show appLanguage, trn;
import '../embed.dart' show embeddingTokens;

/// Where every model file comes from (the app's `MODEL_HOST`).
const modelHost = 'https://huggingface.co';

class DeviceModelFile {
  const DeviceModelFile(this.path, this.bytes, this.sha256, {this.repo, this.revision});

  /// The file's path in the repository at the revision.
  final String path;
  final int bytes;

  /// Its SHA-256, lower-case hex.
  final String sha256;

  /// Another Hugging Face repository the file is read from, at its own pinned commit (a voice
  /// model's phoneme data: `datasets/hexgrad/misaki`, the G2P models) - null: the model's own.
  final String? repo;
  final String? revision;
}

/// A model the demo downloads to the device: its pinned files and its licence (search by meaning's
/// e5, speech to text's Whisper and Moonshine - `../../speech/stt_catalog.dart`).
class DeviceModel {
  const DeviceModel({
    required this.id,
    required this.label,
    required this.repo,
    required this.revision,
    required this.license,
    required this.licenseUrl,
    required this.licenseHolder,
    required this.files,
    this.replaces = const [],
  });

  /// The app's model id (part of the vectors' key).
  final String id;
  final String label;

  /// The Hugging Face repository and the 40-digit commit its files are read at.
  final String repo;
  final String revision;
  final String license;
  final String licenseUrl;

  /// Whose model it is (the licence's holder, as its model card says).
  final String licenseHolder;
  final List<DeviceModelFile> files;

  /// Files of the model's own repository at its revision that these weights take the place of (the
  /// same model's other weights, kept from before): deleted when these are downloaded, so the two
  /// are never both kept.
  final List<String> replaces;

  /// Every file's bytes: what the consent says and what it must hold.
  int get bytes => files.fold(0, (n, f) => n + f.bytes);

  DeviceModelFile file(String path) => files.firstWhere((f) => f.path == path);

  /// The licence's own text (its row and consent link the licence's name here), else its card.
  String get licenseTextUrl => licenceTexts[license] ?? licenseUrl;
}

/// Where each licence a downloadable model is under is written out: a model downloaded on request
/// is no part of the build (no notice of it in the app's licences), so its row and its consent
/// name the licence and link its text. A model of a licence not here links its card instead -
/// `test/device_licence_test.dart` holds every offered model to one of these.
const licenceTexts = {
  'MIT': 'https://opensource.org/license/mit',
  'Apache-2.0': 'https://www.apache.org/licenses/LICENSE-2.0',
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'OpenMDW-1.1': 'https://openmdw.ai/license/1-1/',
};

/// An embedding model of search by meaning.
class DeviceEmbeddingModel extends DeviceModel {
  const DeviceEmbeddingModel({
    required super.id,
    required super.label,
    required super.repo,
    required super.revision,
    required super.license,
    required super.licenseUrl,
    required super.licenseHolder,
    required super.files,
    super.replaces,
    required this.dimensions,
    this.onnxPath = e5OnnxPath,
    this.weights = 'q8',
  });
  final int dimensions;

  /// The graph the runtime opens.
  final String onnxPath;

  /// Its weights: `q8` (8-bit, the app's) or `fp16` (for an accelerator, `deviceEmbeddingModelFor`).
  final String weights;
}

/// multilingual-e5-small (MIT, by intfloat), the app's ONNX export of it (Xenova's), its 8-bit
/// weights - the app's `DEVICE_MODELS['multilingual-e5-small']`, sizes and hashes as the app pins
/// them (checked against the files at that commit).
const e5Small = DeviceEmbeddingModel(
  id: 'multilingual-e5-small',
  label: 'multilingual-e5-small',
  repo: 'Xenova/multilingual-e5-small',
  revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
  license: 'MIT',
  licenseUrl: 'https://huggingface.co/intfloat/multilingual-e5-small',
  licenseHolder: 'intfloat/multilingual-e5-small',
  dimensions: 384,
  files: [
    DeviceModelFile(
      'config.json',
      658,
      'cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1',
    ),
    DeviceModelFile(
      'tokenizer_config.json',
      443,
      'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b',
    ),
    DeviceModelFile(
      'tokenizer.json',
      17082730,
      '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
    ),
    DeviceModelFile(
      'onnx/model_quantized.onnx',
      118308185,
      'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193',
    ),
  ],
);

/// The same model, the same files at the same commit, with its float16 weights (Xenova's
/// `onnx/model_fp16.onnx`, its inputs and output float32 / int64 as the 8-bit one's) in place of
/// the 8-bit ones - for the platforms where an execution provider computes it on the GPU
/// ([deviceEmbeddingModelFor]: CoreML on iOS and macOS), which no provider does with the 8-bit
/// graph (MatMulInteger). Its vectors are the app's within a cosine of 0.995 (measured against
/// `test/fixtures/e5_vectors.json`; its own fixture `e5_vectors_fp16.json` is the app's pipeline
/// on these weights), its key another ([deviceEmbeddingKey]): the vectors of the other weights are
/// made again, never mixed. Downloading it deletes the 8-bit weights kept from before.
const e5SmallFp16 = DeviceEmbeddingModel(
  id: 'multilingual-e5-small',
  label: 'multilingual-e5-small',
  repo: 'Xenova/multilingual-e5-small',
  revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
  license: 'MIT',
  licenseUrl: 'https://huggingface.co/intfloat/multilingual-e5-small',
  licenseHolder: 'intfloat/multilingual-e5-small',
  dimensions: 384,
  onnxPath: e5Fp16OnnxPath,
  weights: 'fp16',
  replaces: [e5OnnxPath],
  files: [
    DeviceModelFile(
      'config.json',
      658,
      'cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1',
    ),
    DeviceModelFile(
      'tokenizer_config.json',
      443,
      'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b',
    ),
    DeviceModelFile(
      'tokenizer.json',
      17082730,
      '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
    ),
    DeviceModelFile(
      e5Fp16OnnxPath,
      235336732,
      '0e0fe349c99ea21c6f3aa273af21f7fb753c1e1174ef1647032029c2be3251c3',
    ),
  ],
);

/// The systems whose execution provider computes e5's float16 weights on the GPU (CoreML,
/// `lib/ondevice/accelerator.dart`). Everywhere else - Android (XNNPACK computes on the CPU),
/// Linux, Windows and the web - the CPU runs the 8-bit weights, a smaller download and faster
/// there: nobody downloads the larger file to run it on the CPU.
const fp16WeightsOn = {'ios', 'macos'};

/// The weights of search by meaning's model on the system [os] (`Platform.operatingSystem`; the
/// web build: `web`).
DeviceEmbeddingModel deviceEmbeddingModelFor(String os) =>
    fp16WeightsOn.contains(os) ? e5SmallFp16 : e5Small;

/// The models "On this device" lists for search by meaning, one per system's weights (the app
/// also lists EmbeddingGemma 2, which the demo does not offer yet).
const deviceEmbeddingModels = [e5Small, e5SmallFp16];

DeviceEmbeddingModel? deviceEmbeddingModelOf(String? id) =>
    deviceEmbeddingModels.where((m) => m.id == id).firstOrNull;

/// The tokenizer and the weights, as the runtime reads them.
const e5TokenizerPath = 'tokenizer.json';
const e5OnnxPath = 'onnx/model_quantized.onnx';
const e5Fp16OnnxPath = 'onnx/model_fp16.onnx';

/// A file's address: `https://huggingface.co/<repo>/resolve/<commit>/<path>` (the app's
/// `modelFileUrl`) - a file of the model's own repository.
String modelFileUrl(DeviceModel model, String path) =>
    '$modelHost/${model.repo}/resolve/${model.revision}/$path';

/// [file]'s address: in its own repository at its own commit when it names one, else the model's.
String fileUrl(DeviceModel model, DeviceModelFile file) =>
    '$modelHost/${file.repo ?? model.repo}/resolve/${file.revision ?? model.revision}/${file.path}';

/// The repositories a model's files come from, each at its pinned commit (its own first).
List<({String repo, String revision})> sourcesOf(DeviceModel model) {
  final out = <({String repo, String revision})>[(repo: model.repo, revision: model.revision)];
  for (final f in model.files) {
    final s = (repo: f.repo ?? model.repo, revision: f.revision ?? model.revision);
    if (!out.contains(s)) out.add(s);
  }
  return out;
}

/// What the vectors of a model on this device are stored under (the app's `DEVICE_EMBEDDING_KEY`):
/// another revision is another key, so its vectors are made again - and other weights than the
/// app's 8-bit ones too (`@<commit>+fp16`).
String deviceEmbeddingKey(DeviceEmbeddingModel model) =>
    'device|${model.id}@${model.revision}${model.weights == 'q8' ? '' : '+${model.weights}'}'
    '|${model.dimensions}';

/// A size as the app writes it (`formatBytes`, English): 658 bytes, 17 kB, 129.1 MB, 1.2 GB.
String formatModelSize(int bytes) {
  String one(double v) {
    final r = (v * 10).round() / 10;
    final s = r == r.roundToDouble() ? '${r.round()}' : '$r';
    return s.replaceAllMapped(RegExp(r'^(\d+)(\d{3})'), (m) => '${m[1]},${m[2]}');
  }

  if (bytes < 1024) {
    return appLanguage == 'en'
        ? (bytes == 1 ? '1 byte' : '$bytes bytes')
        : trn('fl.bk.byte', bytes);
  }
  if (bytes < 1024 * 1024) return '${(bytes / 1024).round()} kB';
  if (bytes < 1024 * 1024 * 1024) return '${one(bytes / (1024 * 1024))} MB';
  return '${one(bytes / (1024 * 1024 * 1024))} GB';
}

// ── the input and the output, as the app's ──

/// e5 needs a prefix on every text (the app's `e5Input`): `query: ` for what is searched for,
/// `passage: ` for what is searched in.
String e5Input(String purpose, String text) => '${purpose == 'query' ? 'query' : 'passage'}: $text';

/// How much text one e5 input may carry so that nothing of it is cut (the app's `E5_WINDOW`,
/// measured there): 1,000 characters and 480 tokens by the core's estimate.
const e5WindowChars = 1000;
const e5WindowTokens = 480;

/// Texts one call carries to the model (the app's `DEVICE_EMBED_BATCH`): small, so the work yields
/// between batches.
const deviceEmbedBatch = 8;

/// A text in pieces that each fit the window, cut at a space where there is one (the app's
/// `splitForWindow`): together they are the whole text. A text that fits is one piece.
List<String> splitForWindow(
  String text, {
  int maxChars = e5WindowChars,
  int maxTokens = e5WindowTokens,
}) {
  bool fits(String s) => s.length <= maxChars && embeddingTokens(s) <= maxTokens;
  if (fits(text)) return [text];
  final pieces = <String>[];
  var rest = text;
  while (rest.isNotEmpty) {
    if (fits(rest)) {
      pieces.add(rest);
      break;
    }
    var lo = 1;
    var hi = math.min(rest.length, maxChars);
    while (lo < hi) {
      final mid = (lo + hi + 1) ~/ 2;
      if (fits(rest.substring(0, mid))) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    final space = lo - 1 < 0 ? -1 : rest.lastIndexOf(' ', lo - 1);
    final cut = space > lo / 2 ? space + 1 : lo;
    pieces.add(rest.substring(0, cut));
    rest = rest.substring(cut);
  }
  return pieces;
}

/// The mean of unit vectors, of unit length again (the app's `meanVector`: a text's vector from
/// its pieces').
List<double> meanVector(List<List<double>> vectors) {
  if (vectors.length == 1) return vectors.first;
  final out = List<double>.filled(vectors.isEmpty ? 0 : vectors.first.length, 0);
  for (final v in vectors) {
    for (var i = 0; i < out.length; i++) {
      out[i] += i < v.length ? v[i] : 0;
    }
  }
  var norm = 0.0;
  for (final x in out) {
    norm += x * x;
  }
  norm = math.sqrt(norm);
  if (norm == 0) norm = 1;
  return [for (final x in out) x / norm];
}

/// A batch of id lists as the model takes it: padded with [padId] to the longest, the attention
/// mask 1 over the ids and 0 over the padding (the pipeline's `padding: true`). Int32 (the ids fit;
/// the web's JavaScript has no Int64List): the native runtime widens them to the model's int64.
({Int32List ids, Int32List mask, int rows, int columns}) padBatch(
  List<List<int>> batch, {
  required int padId,
}) {
  final columns = batch.fold(0, (n, ids) => ids.length > n ? ids.length : n);
  final ids = Int32List(batch.length * columns);
  final mask = Int32List(batch.length * columns);
  for (var r = 0; r < batch.length; r++) {
    for (var c = 0; c < columns; c++) {
      final at = r * columns + c;
      if (c < batch[r].length) {
        ids[at] = batch[r][c];
        mask[at] = 1;
      } else {
        ids[at] = padId;
      }
    }
  }
  return (ids: ids, mask: mask, rows: batch.length, columns: columns);
}

/// The last hidden state (`rows × columns × dims`) averaged over each row's mask, then of unit
/// length (the pipeline's `pooling: 'mean', normalize: true`).
List<List<double>> meanPool(
  Float32List hidden,
  Int32List mask, {
  required int rows,
  required int columns,
  required int dims,
}) {
  if (hidden.length != rows * columns * dims || mask.length != rows * columns) {
    throw ArgumentError('the model answered another shape');
  }
  final out = <List<double>>[];
  for (var r = 0; r < rows; r++) {
    final sum = List<double>.filled(dims, 0);
    var count = 0;
    for (var c = 0; c < columns; c++) {
      if (mask[r * columns + c] == 0) continue;
      count++;
      final base = (r * columns + c) * dims;
      for (var d = 0; d < dims; d++) {
        sum[d] += hidden[base + d];
      }
    }
    var norm = 0.0;
    for (var d = 0; d < dims; d++) {
      sum[d] /= count == 0 ? 1 : count;
      norm += sum[d] * sum[d];
    }
    norm = math.sqrt(norm);
    // The pipeline divides by the norm, at least 1e-12 (`normalize`'s eps).
    final by = norm < 1e-12 ? 1e-12 : norm;
    out.add([for (final x in sum) x / by]);
  }
  return out;
}
