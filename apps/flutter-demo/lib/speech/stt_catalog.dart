// Speech to text ON THIS DEVICE (the app's `device-models/models.ts`, its speech-to-text rows): the
// models the demo offers - Whisper base (the default) and small, and Moonshine base - each the
// app's files at the app's pinned commit with their sizes and SHA-256, and what the app says and
// tells each about the language. Whisper large v3 turbo is the app's on the graphics chip only
// (WebGPU, never on WebAssembly): the demo has no runtime on a graphics chip, so it is not offered
// here, as the app does not offer it without one. The app's other models (Moonshine Streaming,
// NVIDIA's Parakeet and Canary - CC-BY-4.0 -, Nemotron, Cohere, Granite, Voxtral, Qwen3-ASR) run on
// code of their own there and are not here yet.

import '../search/device/catalog.dart';

/// How a model of speech to text is run (the app's `SttArch`).
enum SttArch { whisper, moonshine }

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
  });
  final SttArch arch;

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

/// The models "On this device" lists for speech to text, the default first (the app's
/// `DEVICE_STT_MODELS`, as far as the demo has them).
const deviceSpeechModels = [whisperBase, whisperSmall, moonshineBase];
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
/// `sttLanguage`): Whisper the app's language, Moonshine nothing (English only).
String? sttLanguage(DeviceSpeechModel m, String locale) =>
    m.arch == SttArch.whisper ? whisperLanguage(locale) : null;

/// What Settings says the model listens for (the app's `sttHears`): English only, or the
/// language it is given.
({bool english, String language}) sttHears(DeviceSpeechModel m, String locale) => m.englishOnly
    ? (english: true, language: 'en')
    : (english: false, language: sttLanguage(m, locale) ?? 'en');

/// The longest a transcription may run before its runtime is stopped (the app's
/// `transcribeBoundMs`): a bound against a run that never ends, not a measurement of speed - a
/// minute, plus three times the recording for base, eight for small, two for Moonshine.
Duration transcribeBound(DeviceSpeechModel m, double seconds) {
  final s = seconds < 0 ? 0 : seconds;
  final perSecond = switch (m.id) {
    'whisper-small' => 8000,
    'moonshine-base' => 2000,
    _ => 3000,
  };
  return Duration(milliseconds: 60000 + (s * perSecond).round());
}
