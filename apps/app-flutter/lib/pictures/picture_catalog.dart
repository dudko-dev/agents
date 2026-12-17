// Pictures ON THIS DEVICE: the app's four models of pictures (`DEVICE_MODELS` in
// `apps/app/src/device-models/models.ts`, `DEVICE_IMAGE_MODELS`), every file with its size and
// SHA-256 as the app pins them at the app's commits - and WHERE each one runs in this app:
//
// | model              | the web build                     | macOS / Linux / Windows | Android / iOS |
// | ------------------ | --------------------------------- | ----------------------- | ------------- |
// | Janus-Pro-1B       | WebGPU (transformers.js)          | web build only          | web build only|
// | LCM-Dreamshaper v7 | the processor (WebAssembly)       | the processor (ONNX RT) | the processor |
// | FLUX.2 klein 4B    | WebGPU with shader-f16            | web build only          | web build only|
// | SANA-Sprint 0.6B   | WebGPU with shader-f16            | the processor (ONNX RT) | computers only|
//
// On the web the three WebGPU models run on the SAME code the web app runs them with - its
// `flux.ts` / `sana.ts` and transformers.js on onnxruntime-web's WebGPU build - bundled into the
// app's picture worker (`tool/picture_worker.mjs`, `web/pictures/`), each stage in a worker of its
// own (`gpu_web.dart`). Off the web the app's ONNX Runtime is Microsoft's CPU build (Android's,
// Apple's and Windows' packages carry NNAPI / CoreML / DirectML only as separate builds or EPs
// this app does not enable yet): SANA-Sprint's graphs run on it (the web app ran them FOR REAL on
// onnxruntime-node's CPU), in three stages each in an isolate of its own (`sana.dart`), on a
// computer only - its stages hold several gigabytes, more than a phone gives one app. Janus-Pro's
// generation loop (576 image tokens, two rows a step for its guidance, a KV cache) is
// transformers.js' own and FLUX.2 klein's transformer alone is 4.1 GB of 8-bit weights with 16-bit
// math for the graphics chip: neither is offered off the web - the picker says so and why. Nothing
// is dropped silently: every model is listed everywhere, with where it runs.
//
// Downloaded only after its consent - its licence named and linked, what that licence forbids said
// first -, through THE guarded download (`../search/device/download.dart`).

import '../ondevice/parts.dart';
import '../search/device/catalog.dart';

/// How a model of pictures is run: the app's own loop (`lcm`, `sana`), or the web app's code in
/// the picture worker (`janus`, `flux`, and `sana` on the web).
enum Painter { lcm, janus, flux, sana }

/// Where a model may run off the web: nowhere (the web build only), on computers only, everywhere.
enum NativeReach { none, desktop, all }

/// What a model's licence forbids, said in the consent before the yes.
enum UseRestrictions {
  /// OpenRAIL-M's Attachment A (`od.imageLicenceRail`).
  rail,

  /// The DeepSeek Model License's Attachment A (`od.imageLicence`).
  deepseek,

  /// Gemma's Terms of Use and Prohibited Use Policy, for SANA's text encoder
  /// (`od.imageLicenceGemma`).
  gemma,
}

/// A model of pictures the app offers: its files, how it is run, and where.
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
    required this.painter,
    required this.size,
    required this.native,
    this.webgpu = false,
    this.f16 = false,
    this.parts = const {},
    this.externalData = const {},
    this.texts = const [],
    this.partData = const {},
    this.dtype = const {},
    this.sessions = const {},
    this.gpuMemory,
    this.memory,
    this.restrictions,
    this.alsoUnder,
  });

  final Painter painter;

  /// The side of the square picture it makes, in pixels.
  final int size;

  /// Where it runs off the web.
  final NativeReach native;

  /// On the web it runs on the graphics chip (WebGPU) - offered only where the browser gives an
  /// adapter; else on the processor (onnxruntime-web's WebAssembly).
  final bool webgpu;

  /// Its graph does 16-bit math: on the web only where the adapter has `shader-f16`.
  final bool f16;

  /// The ONNX parts by the name its loop runs them under (the app's `nemoParts`).
  @override
  final Map<String, String> parts;

  @override
  final Map<String, String> externalData;

  /// The app's own weights (no float16 set offered for an accelerator).
  @override
  String get weights => 'q8';

  /// The small files its loop reads (a tokenizer, a vocabulary).
  @override
  final List<String> texts;

  /// A part's external data in shards (FLUX.2 klein's, each under the 2 GiB an ArrayBuffer holds):
  /// the part → its shards, each one of [files].
  final Map<String, List<String>> partData;

  /// transformers.js' `dtype` per part (Janus-Pro's six sessions).
  final Map<String, String> dtype;

  /// Where each of its parts runs in the web build (`webgpu`, or `wasm`: a part run once).
  final Map<String, String> sessions;

  /// The graphics memory it needs on the web (an estimate: weights and a margin), in bytes.
  final int? gpuMemory;

  /// The memory it needs while it runs off the web (its largest stage, an estimate), in bytes.
  final int? memory;

  /// What its licence forbids, if it limits use.
  final UseRestrictions? restrictions;

  /// Another licence part of it comes under (SANA's text encoder: Gemma's terms), named and
  /// linked in its consent.
  final ({String name, String url})? alsoUnder;
}

const _gb = 1024 * 1024 * 1024;

const lcmVocabPath = 'tokenizer/vocab.json';
const lcmMergesPath = 'tokenizer/merges.txt';

/// DeepSeek's Janus-Pro-1B (onnx-community's ONNX for transformers.js): 384 × 384 pictures, on
/// the graphics chip of the web build - 1.5 GB.
const janusPro = DeviceImageModel(
  id: 'janus-pro-1b',
  label: 'Janus-Pro-1B',
  repo: 'onnx-community/Janus-Pro-1B-ONNX',
  revision: '04efdf2e36cb07a034b0d94f7322356b292f0418',
  license: 'DeepSeek Model License',
  licenseUrl: 'https://github.com/deepseek-ai/Janus/blob/main/LICENSE-MODEL',
  licenseHolder: 'deepseek-ai/Janus-Pro-1B',
  painter: Painter.janus,
  size: 384,
  native: NativeReach.none,
  webgpu: true,
  restrictions: UseRestrictions.deepseek,
  dtype: {
    'prepare_inputs_embeds': 'q8',
    'language_model': 'q4',
    'lm_head': 'q4',
    'gen_head': 'q4',
    'gen_img_embeds': 'q4',
    'image_decode': 'q4',
  },
  sessions: {
    'prepare_inputs_embeds': 'wasm',
    'language_model': 'webgpu',
    'lm_head': 'wasm',
    'gen_head': 'webgpu',
    'gen_img_embeds': 'webgpu',
    'image_decode': 'webgpu',
  },
  files: [
    DeviceModelFile(
      'config.json',
      1888,
      '211520b35aa61bbc07db2cbdc9584abceb2b19d26ae5219998ad50037d6a9d71',
    ),
    DeviceModelFile(
      'generation_config.json',
      167,
      '44328aebd31137f591cce9bf3c82a290785e18cb293e99f2410de52b78f04066',
    ),
    DeviceModelFile(
      'preprocessor_config.json',
      346,
      '4dae4dc1bda762bdc84b887b2d3339f21935a15ff716b3049490d96935f7f12a',
    ),
    DeviceModelFile(
      'processor_config.json',
      288,
      '0e9cc77ac444a91691215ac4e61d2c832b25c44ab006f1b7c85b91880478c5c4',
    ),
    DeviceModelFile(
      'special_tokens_map.json',
      344,
      '0db13daead5880bf635018dd15996e4dbe7b4333860794cee2b5d6559edaecae',
    ),
    DeviceModelFile(
      'tokenizer.json',
      4718995,
      'cd187abdb6927a04ff0214b2d3fa05f4131de66298c8b3b75fbc25ce5f7faff2',
    ),
    DeviceModelFile(
      'tokenizer_config.json',
      1355,
      'e72af0754f6460a71590afaae8e9666e709eabc35cd2a68fcd2a349f06bbd53e',
    ),
    DeviceModelFile(
      'onnx/prepare_inputs_embeds_quantized.onnx',
      523040991,
      '2975673222d1522f3a5a9847c3c35376c7e476d5000c419fccb8217f3bf7e92a',
    ),
    DeviceModelFile(
      'onnx/language_model_q4.onnx',
      779633963,
      'acdf40d04c8b0a42afbc1289332ac706b9ff2a9d7dd4bbd4806a5e5c9e388ca0',
    ),
    DeviceModelFile(
      'onnx/lm_head_q4.onnx',
      131072477,
      'b1436d760db25589d6f27528e3841500b3294b47e69c15318182baa1aa6470e4',
    ),
    DeviceModelFile(
      'onnx/gen_head_q4.onnx',
      23669258,
      'f447b2f77cdfa88c0675553423fce2401a3612ee87707cd258827fa315f4c657',
    ),
    DeviceModelFile(
      'onnx/gen_img_embeds_q4.onnx',
      3205586,
      '159725b8d897c65d83448fa098259096893410189866e78fd61750048ce0d29f',
    ),
    DeviceModelFile(
      'onnx/image_decode_q4.onnx',
      170460670,
      '850954e84b253682a8ad8c582ffe07f0b295fbed5ff3e69e02e33f64aafd358d',
    ),
  ],
);

/// LCM-Dreamshaper v7: 512 × 512 pictures in four steps on the processor, everywhere - 1.55 GB.
const lcmDreamshaper = DeviceImageModel(
  id: 'lcm-dreamshaper-v7',
  label: 'LCM-Dreamshaper v7',
  repo: 'davidb727/lcm-dreamshaper-v7-int8',
  revision: 'd3bc0838ec4708d292d867b51484dfb0c351c7e7',
  license: 'OpenRAIL-M',
  licenseUrl:
      'https://huggingface.co/davidb727/lcm-dreamshaper-v7-int8/blob/d3bc0838ec4708d292d867b51484dfb0c351c7e7/LICENSE',
  licenseHolder: 'SimianLuo/LCM_Dreamshaper_v7',
  painter: Painter.lcm,
  size: 512,
  native: NativeReach.all,
  restrictions: UseRestrictions.rail,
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

/// Black Forest Labs' FLUX.2 [klein] 4B (cgb's export for onnxruntime-web's WebGPU backend): 512 ×
/// 512 pictures in four steps, 16-bit math - the web build only, 6.1 GB.
const flux2Klein = DeviceImageModel(
  id: 'flux2-klein-4b',
  label: 'FLUX.2 klein 4B',
  repo: 'cgb/flux2-klein-4b-onnx-webgpu',
  revision: '1be6b745c3fab83f318a449a88dd4895ab17ef0c',
  license: 'Apache-2.0',
  licenseUrl: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-4B',
  licenseHolder: 'black-forest-labs/FLUX.2-klein-4B',
  painter: Painter.flux,
  size: 512,
  native: NativeReach.none,
  webgpu: true,
  f16: true,
  gpuMemory: 4 * _gb + _gb ~/ 2,
  parts: {
    'tokenizer': 'tokenizer/tokenizer.json',
    'encoder': 'text_encoder_q4.onnx',
    'transformer': 'transformer_q8_v2.onnx',
    'vae': 'vae_decoder.onnx',
  },
  partData: {
    'encoder': ['text_encoder_q4-00000.data', 'text_encoder_q4-00001.data'],
    'transformer': [
      'transformer_q8-00000.data',
      'transformer_q8-00001.data',
      'transformer_q8-00002.data',
    ],
    'vae': ['vae_decoder.onnx.data'],
  },
  files: [
    DeviceModelFile(
      'tokenizer/tokenizer.json',
      11422654,
      'aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4',
    ),
    DeviceModelFile(
      'text_encoder_q4.onnx',
      5341471,
      'e1670f1d203cf2e5cadecce4b2c13d436eefa228a66b7bc6bc629074e9dc0a1b',
    ),
    DeviceModelFile(
      'text_encoder_q4-00000.data',
      1599733760,
      'ed37b81331f4eda3bc150448f2d360b4e42951c57dcb9874ec8d0c7c78fa6f6d',
    ),
    DeviceModelFile(
      'text_encoder_q4-00001.data',
      594170880,
      '89040c34be052e09698afad17bfea3e1158306369612ae347655dfbd4cfa0f3f',
    ),
    DeviceModelFile(
      'transformer_q8_v2.onnx',
      4918638,
      'a25aa3bdc8e5732f4838f5ea3071f4d43f915f6adddf4678567a1de65e0fafcc',
    ),
    DeviceModelFile(
      'transformer_q8-00000.data',
      1585446912,
      '80aa4b75cdab0395f4374c51eecb59e005a6f81b3e573dddd9826a865bcd11be',
    ),
    DeviceModelFile(
      'transformer_q8-00001.data',
      1566572544,
      '32576185e1f0ab3937141b0c57acad1f37f298c5e7951b3367096c129e5eca28',
    ),
    DeviceModelFile(
      'transformer_q8-00002.data',
      981258240,
      '5062b615c62206a2dad22ce01fec6f674b0421336179cadec93fec77d1b2b455',
    ),
    DeviceModelFile(
      'vae_decoder.onnx',
      760826,
      '05f3f6de75b760d5f3b6cbd6efa40ddc8bb7bc4dad58c1dabc85e96383871a7d',
    ),
    DeviceModelFile(
      'vae_decoder.onnx.data',
      198508544,
      '357f7da253bfb9e3d5762a4f64fd126eae53b8b79466b7da2da2784d5fce89ae',
    ),
  ],
);

const sanaTokenizerPath = 'tokenizer/tokenizer.json';
const sanaTablePath = 'text_encoder/embed_tokens_q4.bin';
const sanaScalesPath = 'text_encoder/embed_tokens_q4_scales.bin';

/// NVlabs' SANA-Sprint 0.6B 1024px (UtopiaIA's export for onnxruntime-web's WebGPU backend, the
/// Gemma tokenizer from the original repository): 1024 × 1024 pictures in two steps - WebGPU with
/// shader-f16 on the web, the processor on a computer, 3 GB.
const sanaSprint = DeviceImageModel(
  id: 'sana-sprint-0.6b',
  label: 'SANA-Sprint 0.6B',
  repo: 'UtopiaIA/sana-sprint-0.6b-1024px-onnx-web',
  revision: '131c0f31f7607f8e92e7209dfeb968e8b7f44374',
  license: 'Apache-2.0',
  licenseUrl: 'https://huggingface.co/Efficient-Large-Model/Sana_Sprint_0.6B_1024px_diffusers',
  licenseHolder: 'Efficient-Large-Model/Sana_Sprint_0.6B_1024px',
  painter: Painter.sana,
  size: 1024,
  native: NativeReach.desktop,
  webgpu: true,
  f16: true,
  gpuMemory: 2 * _gb,
  memory: 6 * _gb,
  restrictions: UseRestrictions.gemma,
  alsoUnder: (name: 'Gemma Terms of Use', url: 'https://ai.google.dev/gemma/terms'),
  parts: {
    'encoder': 'text_encoder/model_q4.onnx',
    'transformer': 'transformer/model_fp16.onnx',
    'vae': 'vae_decoder/model_fp16.onnx',
  },
  texts: [sanaTokenizerPath],
  files: [
    DeviceModelFile(
      sanaTokenizerPath,
      34362873,
      '5f7eee611703c5ce5d1eee32d9cdcfe465647b8aff0c1dfb3bed7ad7dbb05060',
      repo: 'Efficient-Large-Model/Sana_Sprint_0.6B_1024px_diffusers',
      revision: 'aa76e7f4f4928f378716b6716a2130fba3caf5b1',
    ),
    DeviceModelFile(
      sanaTablePath,
      294912000,
      'd35527833b24b6f06b81f7823cdd6c820ccd329b270e021e6d0862b6621eb6a2',
    ),
    DeviceModelFile(
      sanaScalesPath,
      36864000,
      '383dbe086c9e40c573ac7289939889b95c43134f53e47776511203a6747faaf6',
    ),
    DeviceModelFile(
      'text_encoder/model_q4.onnx',
      1298421504,
      '3f39b9db293dbaa0c504811fb4164956eddc4cb8eee09a1a22496fca6ceea90e',
    ),
    DeviceModelFile(
      'transformer/model_fp16.onnx',
      1189024647,
      'bfc4993efd67fd5164a8cfb981284c340a74a6b5e36deb23baea986cf0085d83',
    ),
    DeviceModelFile(
      'vae_decoder/model_fp16.onnx',
      318818869,
      'a1c88900bbbdc80f876ca8f7dc2735829fe16615d7acccafc4ba8eff3e6b0591',
    ),
  ],
);

/// Every model of pictures the app has, in the app's order (`DEVICE_IMAGE_MODELS`): listed on
/// every platform, each with where it runs ([pictureFit]).
const deviceImageModels = [janusPro, lcmDreamshaper, flux2Klein, sanaSprint];

/// The model of pictures chosen before there was a choice: LCM-Dreamshaper, the one that runs
/// everywhere.
const defaultDeviceImageModel = lcmDreamshaper;

DeviceImageModel? deviceImageModelOf(String? id) =>
    deviceImageModels.where((m) => m.id == id).firstOrNull;

/// What this platform offers the models of pictures.
class PicturePlatform {
  const PicturePlatform({
    required this.web,
    this.desktop = false,
    this.webgpu = false,
    this.f16 = false,
  });

  /// The web build (in a browser).
  final bool web;

  /// Off the web: a computer (macOS, Linux, Windows), not a phone or tablet.
  final bool desktop;

  /// On the web: WebGPU gives an adapter, and it has `shader-f16`.
  final bool webgpu;
  final bool f16;
}

/// Why a model of pictures is not offered here, as one word (null: it is): `noWebgpu`, `noF16`
/// (the web build's graphics chip), `webOnly` (the web build only), `desktopOnly` (computers
/// only). The app's `deviceFit`, with this app's platforms.
String? pictureFit(DeviceImageModel m, PicturePlatform p) {
  if (p.web) {
    if (!m.webgpu) return null;
    if (!p.webgpu) return 'noWebgpu';
    if (m.f16 && !p.f16) return 'noF16';
    return null;
  }
  return switch (m.native) {
    NativeReach.all => null,
    NativeReach.desktop => p.desktop ? null : 'desktopOnly',
    NativeReach.none => 'webOnly',
  };
}

/// The models of pictures that run here.
List<DeviceImageModel> picturesHere(PicturePlatform p) => [
  for (final m in deviceImageModels)
    if (pictureFit(m, p) == null) m,
];
