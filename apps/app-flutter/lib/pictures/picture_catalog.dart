// Pictures ON THIS DEVICE (the app's `DEVICE_MODELS['lcm-dreamshaper-v7']`): the one model the app
// offers that runs on ONNX Runtime's CPU - LCM-Dreamshaper v7 (CreativeML OpenRAIL-M), the 8-bit
// ONNX export the app pins, at its commit, every file with its size and SHA-256 as the app pins
// them (checked against the files at that commit). The app's others (Janus, FLUX, SANA) need
// WebGPU, which this app has on no platform. Downloaded only after its consent - which names the
// licence's use restrictions -, through THE guarded download (`../search/device/download.dart`).

import '../ondevice/parts.dart';
import '../search/device/catalog.dart';

/// A model of pictures the app's loop runs: its ONNX parts and the files it reads.
class DeviceImageModel extends DeviceModel implements OrtPartsModel {
  const DeviceImageModel({
    required super.id,
    required super.label,
    required super.repo,
    required super.revision,
    required super.license,
    required super.licenseUrl,
    required super.licenseHolder,
    required super.files,
    required this.parts,
    required this.externalData,
    required this.texts,
    required this.size,
  });

  @override
  final Map<String, String> parts;

  @override
  final Map<String, String> externalData;

  @override
  final List<String> texts;

  /// The side of the square picture it makes, in pixels.
  final int size;
}

const lcmVocabPath = 'tokenizer/vocab.json';
const lcmMergesPath = 'tokenizer/merges.txt';

/// LCM-Dreamshaper v7: 512 × 512 pictures in four steps, 1.55 GB.
const lcmDreamshaper = DeviceImageModel(
  id: 'lcm-dreamshaper-v7',
  label: 'LCM-Dreamshaper v7',
  repo: 'davidb727/lcm-dreamshaper-v7-int8',
  revision: 'd3bc0838ec4708d292d867b51484dfb0c351c7e7',
  license: 'OpenRAIL-M',
  licenseUrl:
      'https://huggingface.co/davidb727/lcm-dreamshaper-v7-int8/blob/d3bc0838ec4708d292d867b51484dfb0c351c7e7/LICENSE',
  licenseHolder: 'SimianLuo/LCM_Dreamshaper_v7',
  size: 512,
  parts: {
    'text': 'text_encoder/model.onnx',
    'unet': 'unet/model.onnx',
    'vae': 'vae_decoder/model.onnx',
  },
  externalData: {'unet/model.onnx': 'unet/model.onnx.data'},
  texts: [lcmVocabPath, lcmMergesPath],
  files: [
    DeviceModelFile(
      'tokenizer/vocab.json',
      1059962,
      'e089ad92ba36837a0d31433e555c8f45fe601ab5c221d4f607ded32d9f7a4349',
    ),
    DeviceModelFile(
      'tokenizer/merges.txt',
      524619,
      '9fd691f7c8039210e0fced15865466c65820d09b63988b0174bfe25de299051a',
    ),
    DeviceModelFile(
      'text_encoder/model.onnx',
      492588002,
      '767d3fad6f9d5c0067f420f7227cb2b9816b6237216d35dcad006bcad9a1f65c',
    ),
    DeviceModelFile(
      'unet/model.onnx',
      3054356,
      '487cddff25f4e2fdf4e8f09f23e54fe4a2aa68afe710645c5441401091773745',
    ),
    DeviceModelFile(
      'unet/model.onnx.data',
      860934400,
      '5e254ceb35b79da4ec472c282456110073e7af31a8224691af870b8f0134e4c1',
    ),
    DeviceModelFile(
      'vae_decoder/model.onnx',
      198093688,
      '0ea3df9f76ff9de5cea29106f246bf9b71297d418b013404f91dae5a0ddba98e',
    ),
  ],
);

/// The models of pictures "On this device" lists (one: the app's only one on the processor).
const deviceImageModels = [lcmDreamshaper];
