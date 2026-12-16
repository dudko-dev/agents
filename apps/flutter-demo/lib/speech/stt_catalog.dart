// Speech to text ON THIS DEVICE (the app's `device-models/models.ts`, its speech-to-text rows): the
// models the demo offers - Whisper base (the default) and small, Moonshine base, and NVIDIA's
// models the app runs on WebAssembly (Parakeet CTC 0.6B, Parakeet TDT 0.6B v3, Canary 1B v2 -
// CC-BY-4.0 - and Nemotron 3.5 ASR - OpenMDW-1.1) - each the app's files at the app's pinned commit
// with their sizes and SHA-256, the ONNX parts the runtime opens, and what the app says and tells
// each about the language. Whisper large v3 turbo, Cohere Transcribe, Granite Speech and Voxtral
// are the app's on the graphics chip only (WebGPU, never on WebAssembly): the demo has no runtime
// on a graphics chip, so they are not offered here, as the app does not offer them without one.
// The app's other models on WebAssembly (Moonshine Streaming, Qwen3-ASR) are not here yet.

import '../search/device/catalog.dart';

/// How a model of speech to text is run (the app's `SttArch`).
enum SttArch { whisper, moonshine, parakeetCtc, parakeetTdt, canary, nemotron }

/// The ONNX parts of Whisper and Moonshine, and the small files their loop reads.
const _seq2seqParts = {'encoder': sttEncoderPath, 'decoder': sttDecoderPath};
const _seq2seqTexts = [sttConfigPath, sttGenerationPath, sttTokenizerPath];

class DeviceSpeechModel extends DeviceModel {
  const DeviceSpeechModel({
    required super.id,
    required super.label,
    required super.repo,
    required super.revision,
    required super.license,
    required super.licenseUrl,
    required super.licenseHolder,
    required super.files,
    required this.arch,
    this.languages,
    this.parts = _seq2seqParts,
    this.texts = _seq2seqTexts,
    this.externalData = const {},
  });
  final SttArch arch;

  /// The ONNX parts the runtime opens, by the name the model's loop runs them under (the app's
  /// `nemoParts`; Whisper's and Moonshine's `encoder` / `decoder`).
  final Map<String, String> parts;

  /// The small files the loop reads (its config, tokenizer, vocabulary), checked like every file.
  final List<String> texts;

  /// A part whose weights are a file apart: its path → that file's (the name the graph names it by
  /// is the file's last segment).
  final Map<String, String> externalData;

  /// The languages it understands (ISO 639-1; `['en']`: English only). Null: Whisper's (about 100).
  final List<String>? languages;

  bool get englishOnly => languages?.length == 1 && languages!.first == 'en';
}

/// The files every Whisper model reads besides its own: its preprocessor and tokenizer (the app's
/// `WHISPER_TOKENIZER`, the same bytes in base and small).
const _whisperTokenizer = [
  DeviceModelFile(
    'preprocessor_config.json',
    339,
    'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
  ),
  DeviceModelFile(
    'tokenizer.json',
    2480466,
    '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
  ),
];

/// Whisper base, multilingual, 8-bit weights (76 MB) - the default. Apache-2.0 (OpenAI).
const whisperBase = DeviceSpeechModel(
  id: 'whisper-base',
  label: 'Whisper base',
  repo: 'onnx-community/whisper-base',
  revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
  license: 'Apache-2.0',
  licenseUrl: 'https://huggingface.co/openai/whisper-base',
  licenseHolder: 'openai/whisper-base',
  arch: SttArch.whisper,
  files: [
    DeviceModelFile(
      'config.json',
      2243,
      'f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b',
    ),
    DeviceModelFile(
      'generation_config.json',
      3832,
      '61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0',
    ),
    ..._whisperTokenizer,
    DeviceModelFile(
      'tokenizer_config.json',
      282682,
      '2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573',
    ),
    DeviceModelFile(
      'onnx/encoder_model_quantized.onnx',
      23201314,
      '5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46',
    ),
    DeviceModelFile(
      'onnx/decoder_model_merged_quantized.onnx',
      53693315,
      'fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b',
    ),
  ],
);

/// Whisper small, 8-bit (240.2 MB, three times base's download and its work; about half base's
/// mistakes in Russian). Apache-2.0 (OpenAI).
const whisperSmall = DeviceSpeechModel(
  id: 'whisper-small',
  label: 'Whisper small',
  repo: 'onnx-community/whisper-small',
  revision: '36050c46d777d46dc4b5f43f6d90574fc38f8732',
  license: 'Apache-2.0',
  licenseUrl: 'https://huggingface.co/openai/whisper-small',
  licenseHolder: 'openai/whisper-small',
  arch: SttArch.whisper,
  files: [
    DeviceModelFile(
      'config.json',
      2227,
      '457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18',
    ),
    DeviceModelFile(
      'generation_config.json',
      3893,
      'f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0',
    ),
    ..._whisperTokenizer,
    DeviceModelFile(
      'tokenizer_config.json',
      282683,
      '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce',
    ),
    DeviceModelFile(
      'onnx/encoder_model_quantized.onnx',
      92326160,
      'a43a83f3c5361cd591cfa7c36f14b43cf7cb22f47a415cc14a8d557be800fa92',
    ),
    DeviceModelFile(
      'onnx/decoder_model_merged_quantized.onnx',
      156750845,
      'ec07c3cbb64172c39791e26ee870a65ac22b458c36722bfe2776b3dbf741e0c9',
    ),
  ],
);

/// Useful Sensors' Moonshine base (MIT), 8-bit (63.8 MB): small and quick, ENGLISH only, made for
/// short pieces of speech (given the recording in 30-second pieces).
const moonshineBase = DeviceSpeechModel(
  id: 'moonshine-base',
  label: 'Moonshine base',
  repo: 'onnx-community/moonshine-base-ONNX',
  revision: 'b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad',
  license: 'MIT',
  licenseUrl: 'https://huggingface.co/UsefulSensors/moonshine-base',
  licenseHolder: 'UsefulSensors/moonshine-base',
  arch: SttArch.moonshine,
  languages: ['en'],
  files: [
    DeviceModelFile(
      'config.json',
      922,
      'fab7241d1e9fc6c2370c4c6dfb5da79bb54d67ed9ab6b507ac51d29d2abe01d1',
    ),
    DeviceModelFile(
      'generation_config.json',
      147,
      'f9b3f711b57be7def2e50a8942f64f36ee0a55fad5b84ff93a687b6c5bcc1d44',
    ),
    DeviceModelFile(
      'preprocessor_config.json',
      128,
      'fa43a7017ef85cd1d0fba0d9aae77c8adb16990ae6f11115631f41ec5d8aa679',
    ),
    DeviceModelFile(
      'special_tokens_map.json',
      3,
      'ca3d163bab055381827226140568f3bef7eaac187cebd76878e0b63e9e442356',
    ),
    DeviceModelFile(
      'tokenizer.json',
      3761754,
      '7b913404bdd039af4756783218af4440bc07fb7d6d8258d677e34f95b3ec416f',
    ),
    DeviceModelFile(
      'tokenizer_config.json',
      135735,
      'edaee394565d428ea98a663ae7209cdcfeefc5585c42d7a570ff7c986df2cd15',
    ),
    DeviceModelFile(
      'onnx/encoder_model_quantized.onnx',
      20513063,
      '1dd9ab0a7f987113d30affcba5a068d11c8f90fa0223caa3e491ade431ad9751',
    ),
    DeviceModelFile(
      'onnx/decoder_model_merged_quantized.onnx',
      42498870,
      'cc9f3cd6698a369c6008b41aa60aa3fb3322e7f03c9bdf19d8e6b7200afca4f3',
    ),
  ],
);

/// NVIDIA's Parakeet CTC 0.6B (FastConformer, CTC: one pass, no decoding loop), ENGLISH only -
/// onnx-community's ONNX, its 8-bit weights in a file apart (584.3 MB). CC-BY-4.0. Its features are
/// transformers.js's `ParakeetFeatureExtractor`'s (`nemo_mel.dart`), its text the most likely token
/// of each frame through its tokenizer, as the app's pipeline does it, in 30-second pieces.
const parakeetCtc = DeviceSpeechModel(
  id: 'parakeet-ctc-0.6b',
  label: 'Parakeet CTC 0.6B',
  repo: 'onnx-community/parakeet-ctc-0.6b-ONNX',
  revision: '7df2cab7aed886b8b7f80d68a8214007e4847601',
  license: 'CC-BY-4.0',
  licenseUrl: 'https://huggingface.co/nvidia/parakeet-ctc-0.6b',
  licenseHolder: 'nvidia/parakeet-ctc-0.6b',
  arch: SttArch.parakeetCtc,
  parts: {'model': 'onnx/model_quantized.onnx'},
  texts: ['preprocessor_config.json', 'tokenizer.json'],
  externalData: {'onnx/model_quantized.onnx': 'onnx/model_quantized.onnx_data'},
  files: [
    DeviceModelFile(
      'config.json',
      1033,
      'ca081bf2d5eb6c769dccf3c9594ac7cb35f0457a7d836cf63bb49cd36851e399',
    ),
    DeviceModelFile(
      'preprocessor_config.json',
      314,
      '7f26808482a58d8dd187c4b87364810292b91ed7721e099bdbb05ca50da37a98',
    ),
    DeviceModelFile(
      'special_tokens_map.json',
      279,
      'af8c98917af6cb493513e5f1f8a35efdc28fa82cac15b2bb5f065d64f8bc904d',
    ),
    DeviceModelFile(
      'tokenizer.json',
      412363,
      'f3f1dd45c3889ed2b5bf67180caf05f51d7d7e4948c20e5f24d8c24df9cc47aa',
    ),
    DeviceModelFile(
      'tokenizer_config.json',
      634,
      '47bf2c494c913e35cad22b0fc1474721219b643a45a5f61c1456646f94699037',
    ),
    DeviceModelFile(
      'onnx/model_quantized.onnx',
      1307464,
      'd307e112e6f34cf61f585cb88600599e07d680471fd8c760e1f59b682fe4bd75',
    ),
    DeviceModelFile(
      'onnx/model_quantized.onnx_data',
      610974468,
      '6d58ef59467e9a97768d1bf642a4f9db7d78e487cff67f52bf55058892adc5ff',
    ),
  ],
  languages: ['en'],
);

/// NVIDIA's Parakeet TDT 0.6B v3 (FastConformer with a Token-and-Duration Transducer; punctuation
/// and capitals), 25 European languages, found by itself - istupakov's ONNX for onnx-asr: its own
/// log-mel features (`nemo128.onnx`), the 8-bit encoder and the joint network (639.6 MB).
/// CC-BY-4.0. Greedy TDT as the app's `nemo.ts` (`nemo_asr.dart`), in 30-second pieces.
const parakeetTdt = DeviceSpeechModel(
  id: 'parakeet-tdt-0.6b-v3',
  label: 'Parakeet TDT 0.6B v3',
  repo: 'istupakov/parakeet-tdt-0.6b-v3-onnx',
  revision: '8f23f0c03c8761650bdb5b40aaf3e40d2c15f1ce',
  license: 'CC-BY-4.0',
  licenseUrl: 'https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3',
  licenseHolder: 'nvidia/parakeet-tdt-0.6b-v3',
  arch: SttArch.parakeetTdt,
  parts: {
    'preprocessor': 'nemo128.onnx',
    'encoder': 'encoder-model.int8.onnx',
    'decoder_joint': 'decoder_joint-model.int8.onnx',
  },
  texts: ['vocab.txt'],
  files: [
    DeviceModelFile(
      'config.json',
      97,
      '666903c76b9798caf2c210afd4f6cd60b08a8dbf9800ec8d7a3bc0d2148ac466',
    ),
    DeviceModelFile(
      'vocab.txt',
      93939,
      'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d',
    ),
    DeviceModelFile(
      'nemo128.onnx',
      139764,
      'a9fde1486ebfcc08f328d75ad4610c67835fea58c73ba57e3209a6f6cf019e9f',
    ),
    DeviceModelFile(
      'encoder-model.int8.onnx',
      652183999,
      '6139d2fa7e1b086097b277c7149725edbab89cc7c7ae64b23c741be4055aff09',
    ),
    DeviceModelFile(
      'decoder_joint-model.int8.onnx',
      18202004,
      'eea7483ee3d1a30375daedc8ed83e3960c91b098812127a0d99d1c8977667a70',
    ),
  ],
  languages: [
    'bg', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'de', 'el', 'hu', 'it', 'lv', 'lt', //
    'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'es', 'sv', 'ru', 'uk',
  ],
);

/// NVIDIA's Canary 1B v2 (FastConformer encoder, Transformer decoder; punctuation and capitals),
/// 25 European languages, TOLD the app's language when it is one of them (else English) -
/// istupakov's ONNX, the 8-bit encoder and decoder (981.6 MB). CC-BY-4.0. Its repository ships no
/// preprocessor: the features are NeMo's, made here (`nemo_mel.dart`, the app's `nemoFeatures`).
const canary = DeviceSpeechModel(
  id: 'canary-1b-v2',
  label: 'Canary 1B v2',
  repo: 'istupakov/canary-1b-v2-onnx',
  revision: '5ebc1520cef7b6b318b3526ad17adbfe00bc1bfc',
  license: 'CC-BY-4.0',
  licenseUrl: 'https://huggingface.co/nvidia/canary-1b-v2',
  licenseHolder: 'nvidia/canary-1b-v2',
  arch: SttArch.canary,
  parts: {'encoder': 'encoder-model.int8.onnx', 'decoder': 'decoder-model.int8.onnx'},
  texts: ['vocab.txt'],
  files: [
    DeviceModelFile(
      'config.json',
      68,
      'f90ace8e35326dcd47c7330b230644fa0835083ed1e89e2f59aa08ba10d74f54',
    ),
    DeviceModelFile(
      'vocab.txt',
      208022,
      '2c9efe6104fd29522ea27ce0e3aef5d37c690af4e5a4232e643e23ca403ffea3',
    ),
    DeviceModelFile(
      'encoder-model.int8.onnx',
      859078138,
      '6d96e9945898e5ace48f4efecd459ca1df81859730be27b8af6b197639403ee1',
    ),
    DeviceModelFile(
      'decoder-model.int8.onnx',
      170040374,
      '52d83aa7aad41fbbe4f9dfcd341d784735a6eb4c6eb0d3290fc27a0d8ac39abf',
    ),
  ],
  languages: [
    'bg', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'de', 'el', 'hu', 'it', 'lv', 'lt', //
    'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'es', 'sv', 'ru', 'uk',
  ],
);

/// NVIDIA's Nemotron 3.5 ASR streaming 0.6B (cache-aware FastConformer, RNN-T), 35 languages,
/// found by itself - jeffpeng3's ONNX: the 4-bit encoder with a dynamic chunk, the prediction
/// network and the joint, each with its weights apart (823.7 MB). OpenMDW-1.1 (NVIDIA's card).
/// Fed chunk by chunk with its caches, as the app's `loadNemotron`.
const nemotron = DeviceSpeechModel(
  id: 'nemotron-3.5-asr',
  label: 'Nemotron 3.5 ASR',
  repo: 'jeffpeng3/nemotron-3.5-asr-streaming-0.6b-onnx-int4-dynamic',
  revision: '7382e961eed43484294a5479e6e341d6ae8ce386',
  license: 'OpenMDW-1.1',
  licenseUrl: 'https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b',
  licenseHolder: 'nvidia/nemotron-3.5-asr-streaming-0.6b',
  arch: SttArch.nemotron,
  parts: {'encoder': 'encoder.onnx', 'decoder': 'decoder.onnx', 'joint': 'joint.onnx'},
  texts: ['vocab.txt'],
  externalData: {
    'encoder.onnx': 'encoder.onnx.data',
    'decoder.onnx': 'decoder.onnx.data',
    'joint.onnx': 'joint.onnx.data',
  },
  files: [
    DeviceModelFile(
      'genai_config.json',
      1745,
      'c0446b05504381b3284e71eaeafe2aefdd7392018e2c24a8441b9e74a917394e',
    ),
    DeviceModelFile(
      'vocab.txt',
      64024,
      'ca88922ac5a92c911b79985b69634d7a4c2ef604d61b71bbe2982210dd77cd43',
    ),
    DeviceModelFile(
      'encoder.onnx',
      459975,
      'b41f0ac425656bc9510d0e61af0bbe0587b402cb9c8ccb7a3bbb879e66657bcf',
    ),
    DeviceModelFile(
      'encoder.onnx.data',
      765621248,
      '4ef0a6a1b4143058f5139390cb5b31e93e512bb0111a10520894e614998bcfb3',
    ),
    DeviceModelFile(
      'decoder.onnx',
      4398,
      '656353e1ace4b2bea6ba0eca70b8c91bd6a93349346c2dc96b0a73a0a5475b8c',
    ),
    DeviceModelFile(
      'decoder.onnx.data',
      59760640,
      '4f2ced2289e1a62f7576ae9b42a97b972bdbc001eca8b41c4cc4c2421c0982eb',
    ),
    DeviceModelFile(
      'joint.onnx',
      1893,
      '841c642d80036ba9ac22253b401d750f63478919930cb4e24d028834a08ced17',
    ),
    DeviceModelFile(
      'joint.onnx.data',
      37822592,
      '5e96c9d54ee68a924f58fd734cd64ddf6fa0dd0f81c981ceb1a5bac5e860d74c',
    ),
  ],
  languages: [
    'en', 'es', 'de', 'fr', 'it', 'ar', 'ja', 'ko', 'pt', 'ru', 'hi', 'zh', 'vi', 'he', 'nl', //
    'cs', 'da', 'pl', 'no', 'sv', 'th', 'tr', 'bg', 'el', 'et', 'fi', 'hr', 'hu', 'lt', 'lv', 'ro',
    'sk', 'uk', 'mt', 'sl',
  ],
);

/// The models "On this device" lists for speech to text, the default first, in the app's order
/// (`DEVICE_STT_MODELS`, as far as the demo has them).
const deviceSpeechModels = [
  whisperBase,
  whisperSmall,
  moonshineBase,
  parakeetCtc,
  parakeetTdt,
  canary,
  nemotron,
];
const defaultDeviceSpeechModel = whisperBase;

/// The device's speech model a setting names - one of the list, else the default.
DeviceSpeechModel deviceSpeechModelOf(String? id) =>
    deviceSpeechModels.where((m) => m.id == id).firstOrNull ?? defaultDeviceSpeechModel;

/// The files each kind of model reads.
const sttEncoderPath = 'onnx/encoder_model_quantized.onnx';
const sttDecoderPath = 'onnx/decoder_model_merged_quantized.onnx';
const sttTokenizerPath = 'tokenizer.json';
const sttConfigPath = 'config.json';
const sttGenerationPath = 'generation_config.json';

/// Whisper's languages (the codes its tokenizer has, `<|xx|>`; the app's `WHISPER_LANGUAGES`).
const whisperLanguages = {
  'en', 'zh', 'de', 'es', 'ru', 'ko', 'fr', 'ja', 'pt', 'tr', 'pl', 'ca', 'nl', 'ar', 'sv', //
  'it', 'id', 'hi', 'fi', 'vi', 'he', 'uk', 'el', 'ms', 'cs', 'ro', 'da', 'hu', 'ta', 'no', 'th',
  'ur', 'hr', 'bg', 'lt', 'la', 'mi', 'ml', 'cy', 'sk', 'te', 'fa', 'lv', 'bn', 'sr', 'az', 'sl',
  'kn', 'et', 'mk', 'br', 'eu', 'is', 'hy', 'ne', 'mn', 'bs', 'kk', 'sq', 'sw', 'gl', 'mr', 'pa',
  'si', 'km', 'sn', 'yo', 'so', 'af', 'oc', 'ka', 'be', 'tg', 'sd', 'gu', 'am', 'yi', 'lo', 'uz',
  'fo', 'ht', 'ps', 'tk', 'nn', 'mt', 'sa', 'lb', 'my', 'bo', 'tl', 'mg', 'as', 'tt', 'haw', 'ln',
  'ha', 'ba', 'jw', 'su', 'yue',
};

/// The language for Whisper from the app's locale (`ru`, `pt-BR` → `pt`, `nb` → `no`), or null
/// (then English: transformers.js has no language detection, and neither has the demo).
String? whisperLanguage(String locale) {
  final code = locale.toLowerCase().split(RegExp('[-_]')).first;
  if (code == 'nb') return 'no';
  return whisperLanguages.contains(code) ? code : null;
}

/// What the model is told the recording's language is, if it is told one at all (the app's
/// `sttLanguage`): Whisper the app's language, Canary the app's when it is one of its own (else
/// English), the others nothing (English only, or found by the model).
String? sttLanguage(DeviceSpeechModel m, String locale) {
  if (m.arch == SttArch.whisper) return whisperLanguage(locale);
  // Canary is given the language and has no detection: the app's, when it is one of its own.
  if (m.arch == SttArch.canary) {
    final code = locale.toLowerCase().split(RegExp('[-_]')).first;
    return m.languages?.contains(code) ?? false ? code : 'en';
  }
  return null;
}

/// What Settings says the model listens for (the app's `sttHears`): English only (`english`), the
/// language it is given (`given`, with [language]), or one it finds by itself among its own
/// (`auto`).
({String kind, String language}) sttHears(DeviceSpeechModel m, String locale) {
  if (m.englishOnly) return (kind: 'english', language: 'en');
  if (m.arch == SttArch.parakeetTdt || m.arch == SttArch.nemotron) {
    return (kind: 'auto', language: '');
  }
  return (kind: 'given', language: sttLanguage(m, locale) ?? 'en');
}

/// The longest a transcription may run before its runtime is stopped (the app's
/// `transcribeBoundMs`): a bound against a run that never ends, not a measurement of speed - a
/// minute, plus three times the recording for base, eight for small, two for Moonshine; NVIDIA's
/// 0.6B and 1B models on one CPU thread more (the app's `TRANSCRIBE_BOUNDS`).
Duration transcribeBound(DeviceSpeechModel m, double seconds) {
  final s = seconds < 0 ? 0 : seconds;
  final (base, perSecond) = switch (m.id) {
    'whisper-small' => (60000, 8000),
    'moonshine-base' => (60000, 2000),
    // 0.6B on one CPU thread: one pass, but a big one.
    'parakeet-ctc-0.6b' => (90000, 10000),
    // The same size of encoder, then a loop of small steps.
    'parakeet-tdt-0.6b-v3' => (90000, 10000),
    // A bigger encoder, then the decoder token by token.
    'canary-1b-v2' => (120000, 15000),
    // The encoder chunk by chunk, then a loop of small steps.
    'nemotron-3.5-asr' => (120000, 12000),
    _ => (60000, 3000),
  };
  return Duration(milliseconds: base + (s * perSecond).round());
}
