// The Decisions role's model ON THIS DEVICE (the app's `DEVICE_MODELS['mdeberta-v3-xnli']`): the
// one classifier the app offers - mDeBERTa-v3 XNLI (MIT, by MoritzLaurer), the app's ONNX export of
// it (Xenova's) at the app's pinned commit, its 8-bit weights, every file with its size and
// SHA-256 as the app pins them (checked against the files at that commit). Downloaded only after
// its consent, through THE guarded download (`../search/device/download.dart`).

import '../ondevice/parts.dart';
import '../search/device/catalog.dart';

/// A classifier the app's loop runs: its one ONNX part and the files it reads.
class DeviceClassifierModel extends DeviceModel implements OrtPartsModel {
  const DeviceClassifierModel({
    required super.id,
    required super.label,
    required super.repo,
    required super.revision,
    required super.license,
    required super.licenseUrl,
    required super.licenseHolder,
    required super.files,
    required this.parts,
    required this.texts,
  });

  @override
  final Map<String, String> parts;

  @override
  Map<String, String> get externalData => const {};

  @override
  final List<String> texts;
}

/// The classifier's tokenizer and config, as the loop reads them.
const classifierTokenizerPath = 'tokenizer.json';
const classifierConfigPath = 'config.json';

/// mDeBERTa-v3 XNLI: multilingual natural-language inference (entailment / neutral /
/// contradiction), 339 MB.
const mdebertaXnli = DeviceClassifierModel(
  id: 'mdeberta-v3-xnli',
  label: 'mDeBERTa-v3 XNLI',
  repo: 'Xenova/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7',
  revision: '0864ced79bf1ef851bfaf9dd9de0aa54d735d9d0',
  license: 'MIT',
  licenseUrl: 'https://huggingface.co/MoritzLaurer/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7',
  licenseHolder: 'MoritzLaurer/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7',
  parts: {'model': 'onnx/model_quantized.onnx'},
  texts: [classifierTokenizerPath, classifierConfigPath],
  files: [
    DeviceModelFile(
      'config.json',
      1061,
      '6fa26b4513097fd276f824ee3eedb695eff1f96b992d2df5fcff85b6a33990a0',
    ),
    DeviceModelFile(
      'tokenizer_config.json',
      492,
      '64c74bfe22b045501100885982d45e3280d33fd17e8ea576cdca4988e10a6ad9',
    ),
    DeviceModelFile(
      'special_tokens_map.json',
      173,
      '311de3f4eed9d76a43bf0d71f10e62e086ca65ccce9f15d5da0d2098bf519ecc',
    ),
    DeviceModelFile(
      'added_tokens.json',
      23,
      'fb697283833d25e2c711f1bc37730ecd8b20f4bd5f015db1d84aefe0adc9155a',
    ),
    DeviceModelFile(
      'tokenizer.json',
      16316151,
      'e23095eb61ba944c7be3a5d3e8ec19e37ce7ced0daa03550bde03e83c21b3f8a',
    ),
    DeviceModelFile(
      'onnx/model_quantized.onnx',
      338679132,
      'ccb655bf617edf1d3b0ccdc5b4576a4322e28cee5ce9ab8cd21af4b1f13e6836',
    ),
  ],
);

/// The classifiers "On this device" lists for the Decisions role (one, as the app).
const deviceDecisionModels = [mdebertaXnli];
