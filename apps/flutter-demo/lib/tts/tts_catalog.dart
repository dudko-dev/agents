// Reading aloud ON THIS DEVICE (the app's `device-models/models.ts`, its text-to-speech rows): the
// voice models the demo offers - Supertonic 3 (31 languages), Kokoro-82M (English), Kitten TTS 2
// Mini (English) and Phonon 31M (English), each the app's files at the app's pinned commit with
// their sizes and SHA-256, its voices in the app's order and how the app names them. Kokoro,
// Kitten and Phonon are Apache-2.0, their voices too (each checked on its own card: Kokoro's
// English voices carry no other terms - its CC BY voices are Japanese and French, not offered;
// Kitten's voice packs and Phonon's gradium/phonon-voices are Apache-2.0). Supertonic 3 is
// OpenRAIL-M (Supertone), its ten preset voices in the same repository under the same licence: any
// lawful use, commercial too, but not the uses its Attachment A forbids - the consent names it,
// with a link, before a byte is fetched ([DeviceTtsModel.useRestrictions]).
//
// Kokoro and Kitten read PHONEMES: misaki's (`g2p/`), whose data the app serves from its own site
// and the demo reads from where misaki-js took it, each pinned like a model file - the lexicons
// from the dataset hexgrad/misaki (Apache-2.0) and the neural fallback from
// PeterReid/graphemes_to_phonemes_en_us / _gb (Apache-2.0) - downloaded with the model (Kokoro
// both accents, Kitten American only) after the same consent; the tokenizer's rules and the
// tagger are assets of the demo (`assets/g2p/`). Supertonic reads the text itself (its own
// tokenizer). No eSpeak NG anywhere (GPL).
//
// Not offered, as the app has them: Qwen3-TTS and VoxCPM2 (the graphics chip only: the demo has
// no runtime there), and the voice clones (Chatterbox).

import '../search/device/catalog.dart';

/// How a voice model is run (the app's `TtsArch`).
enum TtsArch { supertonic, kokoro, kitten, phonon }

class DeviceTtsModel extends DeviceModel {
  const DeviceTtsModel({
    required super.id,
    required super.label,
    required super.repo,
    required super.revision,
    required super.license,
    required super.licenseUrl,
    required super.licenseHolder,
    required super.files,
    required this.arch,
    required this.voices,
    this.languages = const ['en'],
    this.useRestrictions = false,
  });
  final TtsArch arch;

  /// Its licence limits USE (OpenRAIL-M's Attachment A): said in the consent before the yes.
  final bool useRestrictions;

  /// Its voices, the default first (the app's `voices`).
  final List<String> voices;

  /// The languages it reads (ISO 639-1), as the app lists them.
  final List<String> languages;

  /// The voice a setting names - one of its own, else its first.
  String voiceOf(String? name) => voices.contains(name) ? name! : voices.first;
}

// ── misaki's data (the phonemes of Kokoro and Kitten) ──

const misakiRepo = 'datasets/hexgrad/misaki';
const misakiRevision = 'b65a6b4398e053983b9c360f0682b720e362859d';
const bartUsRepo = 'PeterReid/graphemes_to_phonemes_en_us';
const bartUsRevision = 'a5631b285d18d59483c32c0c3379cb9fac924f4b';
const bartGbRepo = 'PeterReid/graphemes_to_phonemes_en_gb';
const bartGbRevision = 'd8357d5067fa26a5c34134d6bbcf4bbf000c0ac8';

/// American English's phoneme data: misaki's lexicons and the fallback's weights.
const g2pUsFiles = [
  DeviceModelFile(
    'us_gold.json',
    3000469,
    'dc414872a49a28ae6c141463d502fd945f3b2fde040484fdc47d00cc4612686f',
    repo: misakiRepo,
    revision: misakiRevision,
  ),
  DeviceModelFile(
    'us_silver.json',
    3099517,
    'de8f67be911bb6c659187b4a65fd966b6a30e56350e0f790d763210b053ac475',
    repo: misakiRepo,
    revision: misakiRevision,
  ),
  DeviceModelFile(
    'config.json',
    1257,
    '8deb3537fb29c63cd9f20d75515ae06e4c92f1b6db0703a2d45bca95b33a53a4',
    repo: bartUsRepo,
    revision: bartUsRevision,
  ),
  DeviceModelFile(
    'model.safetensors',
    3011692,
    'dc4a02e62d4fcb4bb4097ecf00db89b8e1a12a549a52ab6adfbba220b80a55c5',
    repo: bartUsRepo,
    revision: bartUsRevision,
  ),
];

/// British English's.
const g2pGbFiles = [
  DeviceModelFile(
    'gb_gold.json',
    2838552,
    '29e62f4b60261c88f7f3c2c7811ca3825978948090b72d2b27d565b729282f71',
    repo: misakiRepo,
    revision: misakiRevision,
  ),
  DeviceModelFile(
    'gb_silver.json',
    3663898,
    '48131e2d92ccc41655f4543e87e0f938e71463eb5a54be7f0693bb712ebb6bce',
    repo: misakiRepo,
    revision: misakiRevision,
  ),
  DeviceModelFile(
    'config.json',
    1246,
    'e4f248e6af0cfb6cb54aea6ff0168d16b6f3cdabed438c487cde4ab0815d1bac',
    repo: bartGbRepo,
    revision: bartGbRevision,
  ),
  DeviceModelFile(
    'model.safetensors',
    3011692,
    '4994f474bb6f4584076a4e98189caaec11aa3f773a0d82d5bc263a03dd07e703',
    repo: bartGbRepo,
    revision: bartGbRevision,
  ),
];

/// An accent's phoneme data in [m]'s files, in the order the G2P reads them (gold, silver, the
/// fallback's config and weights) - null when [m] has none of it.
List<DeviceModelFile>? g2pFilesOf(DeviceModel m, String accent) {
  final want = accent == 'gb' ? g2pGbFiles : g2pUsFiles;
  final got = [
    for (final w in want) ?m.files.where((f) => f.repo == w.repo && f.path == w.path).firstOrNull,
  ];
  return got.length == want.length ? got : null;
}

// ── the models ──

/// Supertonic 3 (Supertone, OpenRAIL-M), open-world-group's ONNX of the official graphs (the weights
/// unchanged), the text encoder and the vocoder at 32 bits and the denoiser at 8 - as the app runs
/// it on WebAssembly; 31 languages, ten preset voices, 44.1 kHz.
const supertonic3 = DeviceTtsModel(
  id: 'supertonic-3',
  label: 'Supertonic 3',
  repo: 'open-world-group/Supertonic-3-ONNX',
  revision: '0642207fc25f1a390cde0d7a4536de477d372b4a',
  license: 'OpenRAIL-M',
  licenseUrl: 'https://huggingface.co/supertone-oss-archive/supertonic-3/blob/main/LICENSE',
  licenseHolder: 'supertone-oss-archive/supertonic-3',
  arch: TtsArch.supertonic,
  useRestrictions: true,
  languages: [
    'en',
    'ko',
    'ja',
    'ar',
    'bg',
    'cs',
    'da',
    'de',
    'el',
    'es',
    'et',
    'fi',
    'fr',
    'hi',
    'hr',
    'hu',
    'id',
    'it',
    'lt',
    'lv',
    'nl',
    'pl',
    'pt',
    'ro',
    'ru',
    'sk',
    'sl',
    'sv',
    'tr',
    'uk',
    'vi',
  ],
  voices: ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'],
  files: [
    DeviceModelFile(
      'config.json',
      248,
      'c3a83525979fc6bd9364806c776dbe7b794d89f607a0583d2daaa82cf05e6f98',
    ),
    DeviceModelFile(
      'tokenizer.json',
      184532,
      'd79d9c9d2d6f20c7aa24c90ed813cacb4ec357f9c2f205937c09c2a1daf0924a',
    ),
    DeviceModelFile(
      'tokenizer_config.json',
      120,
      '3cc9ab497121c40a8e96de13b6e1182286e0718c9d7fb4741478843a25de3639',
    ),
    DeviceModelFile(
      'onnx/text_encoder.onnx',
      40268818,
      '033c428baf08080ca9182ef31ff8d7f573abd4a0a2e20ff1027cfcc0cfcdeeba',
    ),
    DeviceModelFile(
      'onnx/latent_denoiser_quantized.onnx',
      65477984,
      'bc483663f05719ec82f66f7b06e18e115267b182ac436d411336f2afca9f6c44',
    ),
    DeviceModelFile(
      'onnx/voice_decoder.onnx',
      101435767,
      '06b5f91037a6599f471b88ff458eb6db52acb0ca27caa6a6050338a7dd3c1d09',
    ),
    DeviceModelFile(
      'voices/F1.bin',
      51712,
      '019785697aca6281e17cfce81e5a2d84fd88d76a4c94b0aed68c78babeaf1583',
    ),
    DeviceModelFile(
      'voices/F2.bin',
      51712,
      '86e36ecdf30408950ef0dd1cc279cba59ba00dfc6dc7ecf1d32cddd5c507c8cb',
    ),
    DeviceModelFile(
      'voices/F3.bin',
      51712,
      'd903a7f68bf47074f2156923e5fdf8879db61e801c96541f4750b4bd6050a0e7',
    ),
    DeviceModelFile(
      'voices/F4.bin',
      51712,
      '61c6d9eb706739bd55e12547b53b1eaa9f9afda0ddc1f7b6d4f19c6ae6a5fcc8',
    ),
    DeviceModelFile(
      'voices/F5.bin',
      51712,
      'c2d044f0af29f6b6e8dc4982a93faeb395a9f8e8b86125d30a8dcafa886e2f05',
    ),
    DeviceModelFile(
      'voices/M1.bin',
      51712,
      '557ffde80ca66147001f1748fe28b22678ed32074ef418e5207fecfaebeb61b5',
    ),
    DeviceModelFile(
      'voices/M2.bin',
      51712,
      '49f01b6ac1194483ca75fefb046481f22e395c15fa0f8c3e3986d77369c1caeb',
    ),
    DeviceModelFile(
      'voices/M3.bin',
      51712,
      'aa9b632f93c1f41a0e93c1f98cd64a11a0f4f7ef895b4d6aa9e79bf7584a4172',
    ),
    DeviceModelFile(
      'voices/M4.bin',
      51712,
      '4fbb02d3723ed7934b3993025dada03485f463eef93828b8782b4f54c8efd1bf',
    ),
    DeviceModelFile(
      'voices/M5.bin',
      51712,
      'b0ace32c5912363283942a4a5b069512f54b184fdc8ea45a07bbb4e121acdaef',
    ),
  ],
);

/// Kokoro-82M (hexgrad, Apache-2.0), onnx-community's export, 8-bit, its 28 English voices -
/// American (`a*`) and British (`b*`); its phonemes misaki's in both accents.
const kokoro82m = DeviceTtsModel(
  id: 'kokoro-82m-en',
  label: 'Kokoro-82M (English)',
  repo: 'onnx-community/Kokoro-82M-v1.0-ONNX',
  revision: '1939ad2a8e416c0acfeecc08a694d14ef25f2231',
  license: 'Apache-2.0',
  licenseUrl: 'https://huggingface.co/hexgrad/Kokoro-82M',
  licenseHolder: 'hexgrad/Kokoro-82M',
  arch: TtsArch.kokoro,
  voices: [
    'af_heart',
    'af_alloy',
    'af_aoede',
    'af_bella',
    'af_jessica',
    'af_kore',
    'af_nicole',
    'af_nova',
    'af_river',
    'af_sarah',
    'af_sky',
    'am_adam',
    'am_echo',
    'am_eric',
    'am_fenrir',
    'am_liam',
    'am_michael',
    'am_onyx',
    'am_puck',
    'am_santa',
    'bf_alice',
    'bf_emma',
    'bf_isabella',
    'bf_lily',
    'bm_daniel',
    'bm_fable',
    'bm_george',
    'bm_lewis',
  ],
  files: [
    DeviceModelFile(
      'config.json',
      44,
      'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f',
    ),
    DeviceModelFile(
      'tokenizer.json',
      3497,
      '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
    ),
    DeviceModelFile(
      'tokenizer_config.json',
      113,
      'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20',
    ),
    DeviceModelFile(
      'onnx/model_quantized.onnx',
      92361116,
      'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478',
    ),
    DeviceModelFile(
      'voices/af_alloy.bin',
      522240,
      'c4a6b876047fd7fb472edf4ebd63cfac7c3b958a7cae7c106e8f038ca6308c45',
    ),
    DeviceModelFile(
      'voices/af_aoede.bin',
      522240,
      '4a004c33430762e2461eedb2013fad808ef4ab3121f5300f554476caf58d8361',
    ),
    DeviceModelFile(
      'voices/af_bella.bin',
      522240,
      'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b',
    ),
    DeviceModelFile(
      'voices/af_heart.bin',
      522240,
      'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b',
    ),
    DeviceModelFile(
      'voices/af_jessica.bin',
      522240,
      'a240a5e3c15b43563d6e923bdca8ef5613a23471d9b77653694012435df23bd8',
    ),
    DeviceModelFile(
      'voices/af_kore.bin',
      522240,
      '9be5221b6a941c04b561959b8ff0b06e809444dcc4ab7e75a7b23606f691819e',
    ),
    DeviceModelFile(
      'voices/af_nicole.bin',
      522240,
      'cd2191ab31b914ed7b318416b0e4440fdf392ddad9106a060819aa600a64f59a',
    ),
    DeviceModelFile(
      'voices/af_nova.bin',
      522240,
      '18778272caa0d0eebaea251c35fd635f038434f9eee5e691d02a174bd328414f',
    ),
    DeviceModelFile(
      'voices/af_river.bin',
      522240,
      '00a2bcf82b1d86e8f19902ede58c65ccf6c0e43b44b7d74fad54e5d8933c9c30',
    ),
    DeviceModelFile(
      'voices/af_sarah.bin',
      522240,
      '4409fbc125afabacc615d94db5398d847006a737b0247d6892b7a9a0007a2f0a',
    ),
    DeviceModelFile(
      'voices/af_sky.bin',
      522240,
      '4435255c9744f3f31659e0d714ab7689bf65d9e77ec1cce060f083912614f0b9',
    ),
    DeviceModelFile(
      'voices/am_adam.bin',
      522240,
      '162b035ed91cfc48b6046982184c645f72edcdd1b82843347f605d7bf7b15716',
    ),
    DeviceModelFile(
      'voices/am_echo.bin',
      522240,
      '3968b92c3c4cd1c4416dbded36c13eaa388a90d5788d02a13e4d781f5f8cf3c3',
    ),
    DeviceModelFile(
      'voices/am_eric.bin',
      522240,
      'e8b5be17edd1e3636901ce7598baafe2dc8dd8ff707a0c23bf9e461add7e2832',
    ),
    DeviceModelFile(
      'voices/am_fenrir.bin',
      522240,
      'c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43',
    ),
    DeviceModelFile(
      'voices/am_liam.bin',
      522240,
      '52403be32fd047c6a44517cb0bcd6b134f2a18baa73e70ef41651e0eab921ade',
    ),
    DeviceModelFile(
      'voices/am_michael.bin',
      522240,
      '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1',
    ),
    DeviceModelFile(
      'voices/am_onyx.bin',
      522240,
      'da5d135b424164916d75a68ffb4c2abce3d7d5ccc82dd1ee6cf447ce286145e6',
    ),
    DeviceModelFile(
      'voices/am_puck.bin',
      522240,
      'fcf73c989033e9233e0b98713eca600c8c74dcc1614b37009d5450ff4a2274a0',
    ),
    DeviceModelFile(
      'voices/am_santa.bin',
      522240,
      '61150cf726ab6c5ed7a99f90a304f91f5a72c00c592e89ec94e5df11c319227a',
    ),
    DeviceModelFile(
      'voices/bf_alice.bin',
      522240,
      '08afa6ba24da61ea5e8efa139e5aadc938d83f0a6da5a900adaf763ac1da5573',
    ),
    DeviceModelFile(
      'voices/bf_emma.bin',
      522240,
      '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73',
    ),
    DeviceModelFile(
      'voices/bf_isabella.bin',
      522240,
      '3754352c4aaa46d17f27654ab7518d65b62ad6163a0f55a5f4330c2da2c4e94f',
    ),
    DeviceModelFile(
      'voices/bf_lily.bin',
      522240,
      '5e0ee32ebe64a467124976b14e69590746f1c4ce41a12b587a50c862edfea335',
    ),
    DeviceModelFile(
      'voices/bm_daniel.bin',
      522240,
      '6b3194bbceffb746733cbc22c8f593dd44e401a71d53895a2dca891bc595a1e8',
    ),
    DeviceModelFile(
      'voices/bm_fable.bin',
      522240,
      'f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1',
    ),
    DeviceModelFile(
      'voices/bm_george.bin',
      522240,
      'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc',
    ),
    DeviceModelFile(
      'voices/bm_lewis.bin',
      522240,
      'b8f671cef828c30e66fdf0b0756a76bba58f6bb3398cbbf27058642acbcedb97',
    ),
    ...g2pUsFiles,
    ...g2pGbFiles,
  ],
);

/// Kitten TTS 2 Mini (KittenML, Apache-2.0 - the model, its voice packs and its G2P files), 8-bit,
/// ENGLISH (its other languages need eSpeak, GPL, and are not offered): its 11 voices in one
/// file; its phonemes misaki's, American.
const kittenTts2Mini = DeviceTtsModel(
  id: 'kitten-tts-2-mini-en',
  label: 'Kitten TTS 2 Mini (English)',
  repo: 'KittenML/kitten-tts-2-mini',
  revision: '8e89ae2a718ee4bb893c67d67657e520e6112faf',
  license: 'Apache-2.0',
  licenseUrl: 'https://huggingface.co/KittenML/kitten-tts-2-mini',
  licenseHolder: 'KittenML/kitten-tts-2-mini',
  arch: TtsArch.kitten,
  voices: [
    'eleanor',
    'martha',
    'serena',
    'iris',
    'grace',
    'edith',
    'diana',
    'otis',
    'vincent',
    'max',
    'danny',
  ],
  files: [
    DeviceModelFile(
      'vocab.json',
      1324,
      'b007200ac2a7973ac25c509f8346815076b9d9f33758cb0bfe4de99e2f58f851',
    ),
    DeviceModelFile(
      'voices_en.npz',
      5747328,
      '5c18573d075f53f6f218c2056dfc84ad10e976e81e23d55e5a7a6adc6e9135a4',
    ),
    DeviceModelFile(
      'kitten_tts_2_mini.onnx',
      82711386,
      'fa821c1cdd8f7fbfdbd5d1cae0a767673871d62696b85af7db059a9bd26b42d2',
    ),
    ...g2pUsFiles,
  ],
);

/// Phonon 31M (Gradium, Apache-2.0; built on Kyutai's Pocket TTS and Mimi), onnx-community's
/// export at the commit its card's snippet describes, 32-bit, 25 of its voices
/// (gradium/phonon-voices, Apache-2.0: the card's English (US) and (UK) ones). No phonemes: a
/// Unigram tokenizer of its own. Gradium's 40M models are CC BY-NC and not offered.
const phonon31m = DeviceTtsModel(
  id: 'phonon-31m-en',
  label: 'Phonon 31M (English)',
  repo: 'onnx-community/phonon-31m-en-ONNX',
  revision: '4f0cda7c60dddb4862d0e68ff9ff60c32ffdc9f4',
  license: 'Apache-2.0',
  licenseUrl: 'https://huggingface.co/gradium/phonon-31m-en',
  licenseHolder: 'gradium/phonon-31m-en',
  arch: TtsArch.phonon,
  voices: [
    'Zoey',
    'Juniper',
    'Everly',
    'Harper',
    'Hadley',
    'Delia',
    'Easton',
    'Micah',
    'Trevor',
    'Russell',
    'Preston',
    'Miles',
    'Maeve',
    'Freya',
    'Pippa',
    'Elodie_Rose',
    'Imogen',
    'Lottie',
    'Alfie',
    'Hugh',
    'Edwin',
    'Spencer',
    'Toby',
    'Teddy',
    'Bryony',
  ],
  files: [
    DeviceModelFile(
      'tokenizer.json',
      303009,
      '401de2690406fccc33f139921ba2d4fc22784b5c32f52c7b6db33ff0f635bf4a',
    ),
    DeviceModelFile(
      'onnx/flow_lm.onnx',
      120089751,
      '27f933db151b81d30606b27f9a490dc9d73d93a4ee302c4f5ac29401fa858974',
    ),
    DeviceModelFile(
      'onnx/mimi_decoder.onnx',
      41267821,
      '842ba85dc849f9ed19d2a34dfaed2985fde729de75c7647f6033707454ec1d3d',
    ),
    DeviceModelFile(
      'voices/NbpkqMVS3CJeq2j8.bin',
      256000,
      '2023c0fddede488a609b911803345ebc333b406fbfb39d3444fae5c7459000db',
    ),
    DeviceModelFile(
      'voices/NIWIOv5vTi5eRMj8.bin',
      256000,
      '762de2a472be583d3e358ad1c1e3fca0e16e7d0be7c96c70ff5116ce7437e633',
    ),
    DeviceModelFile(
      'voices/vjFyp2BcCyTlUmYb.bin',
      256000,
      'a2bbd50a8587c0236c0d84ed81e10d91bce89ff92bb6604f830c4dcc0fc294e2',
    ),
    DeviceModelFile(
      'voices/4SZHfMpw-p46Ywgs.bin',
      256000,
      '331b969dbe31746edfdff9937fa8c27029d21c1fb3f41a6aa3dee6def0d17ce2',
    ),
    DeviceModelFile(
      'voices/bXwrkHhURL1VFJdG.bin',
      256000,
      '6c0812d2a2da1659202b46b8e08c68708a6ba30cf684ffc05737a1e7eda01383',
    ),
    DeviceModelFile(
      'voices/nGzMHMPAWGaJFHOo.bin',
      256000,
      'a5e6eadb0436a229373833fe0cb790d3317e04ab227d4c8fbd2e3e68411dd329',
    ),
    DeviceModelFile(
      'voices/LMDIYE0Oa377Qh6Z.bin',
      256000,
      '6467e69cb22525b9a2784f661a543c0b018cba655ccc30be2e153ed2ac0f30ef',
    ),
    DeviceModelFile(
      'voices/40QrMVgAxFiUnP9f.bin',
      256000,
      '186b193668d0e53f7570d24aa0f68609b6111208740eede15c15d52861c0457a',
    ),
    DeviceModelFile(
      'voices/0zLApsZfVLLNaEGl.bin',
      256000,
      'fc996d45cca76d38aa33f9cbedf5ac9c70bd692029287c8d4c49bc2a06b90206',
    ),
    DeviceModelFile(
      'voices/_6Aslh2DxfmnRLmP.bin',
      256000,
      'c1d99829cddde28781e82aa81f020fb33a529b79c980406e0e03fb57f3dc1e08',
    ),
    DeviceModelFile(
      'voices/qIxlZ7Ei8KvWlyQH.bin',
      256000,
      '1b81d1228569972a7abeb81a854d34f18f37c1f6f7243a02b31c184308ebbae7',
    ),
    DeviceModelFile(
      'voices/d9XCyhjo4JhkHF1d.bin',
      256000,
      'ab542932f553e16be04d530ea2cddf1fbfc655d13074343d416bb76efaee86ae',
    ),
    DeviceModelFile(
      'voices/6PWnV0Nq4wu7RVBT.bin',
      256000,
      'f00756d86bcd873c0ab3c240a52a7470ac7f02e8cb12718e86d7563ecd9fa932',
    ),
    DeviceModelFile(
      'voices/GgfEkEJtxZR7gnpy.bin',
      256000,
      'ad1c36dc0e9a601ee13c75a418314263b7555ab44ee4428490c27c36d9b0ffa6',
    ),
    DeviceModelFile(
      'voices/uem82D50GRv2Dwma.bin',
      256000,
      'd6f8b84bd21462f3adf3b9a1b867ed01cfb57f7bc07ec000e7745d792f6be6d3',
    ),
    DeviceModelFile(
      'voices/y9bQqIDnyxwqK01t.bin',
      256000,
      '67398bd736ee16da7c4311f7810b5e4c31f7470780e36538f1a9ad5574f857ea',
    ),
    DeviceModelFile(
      'voices/gDT1nz7Ie36ZhL-C.bin',
      256000,
      '3158772a170e412789815f86182f953c8b55abf1d657817b7d0c4fa80498a06c',
    ),
    DeviceModelFile(
      'voices/m9MxpY6IUGXtWp76.bin',
      256000,
      '4a5e5aa843c7f0435301924a168b02578a532b4bd9e174af8036738214383625',
    ),
    DeviceModelFile(
      'voices/X6NceqF285Gr04gb.bin',
      256000,
      '58792454eab6b4f10235bec6f37c50794965ad60e24af349acaf784cdae3539b',
    ),
    DeviceModelFile(
      'voices/YyKcxPG7iIgS3jsK.bin',
      256000,
      'f73e14157996adc0b4269acbe3d5b6d7d069e814452edd811686aaa913090af4',
    ),
    DeviceModelFile(
      'voices/zUCxzrOrugTSis03.bin',
      256000,
      '4c24cb5301e5a0412d4db3161f76b710f6674b25226c9ea6851c900873c7c0fb',
    ),
    DeviceModelFile(
      'voices/JOW0vchyswkQUMDS.bin',
      256000,
      '40de871900a04e3ba8ca5c4cb2cbff899d2c1f0e763584758fb775f0a641c99d',
    ),
    DeviceModelFile(
      'voices/dME3IWyZBvmh1n1q.bin',
      256000,
      '235d93042993b414466b634d85a819525962f4eabd49f6b72bc04dcc452b493b',
    ),
    DeviceModelFile(
      'voices/Zn7g6NxLqXlJb7Qi.bin',
      256000,
      'b9e3ac95e09b85eea9bf92b79ac498bea93ab8c3c6e1402e14af5968bdcc0f14',
    ),
    DeviceModelFile(
      'voices/gfP44RlHwr2kEwk7.bin',
      256000,
      '03e842cf581b6ca3071706e8314c5536dc9b0b649aef602477100e6c22406bd2',
    ),
  ],
);

/// Phonon's voices by name: its file and accent (the app's `PHONON_VOICES`).
const phononVoices = {
  'Zoey': (file: 'NbpkqMVS3CJeq2j8', accent: 'us'),
  'Juniper': (file: 'NIWIOv5vTi5eRMj8', accent: 'us'),
  'Everly': (file: 'vjFyp2BcCyTlUmYb', accent: 'us'),
  'Harper': (file: '4SZHfMpw-p46Ywgs', accent: 'us'),
  'Hadley': (file: 'bXwrkHhURL1VFJdG', accent: 'us'),
  'Delia': (file: 'nGzMHMPAWGaJFHOo', accent: 'us'),
  'Easton': (file: 'LMDIYE0Oa377Qh6Z', accent: 'us'),
  'Micah': (file: '40QrMVgAxFiUnP9f', accent: 'us'),
  'Trevor': (file: '0zLApsZfVLLNaEGl', accent: 'us'),
  'Russell': (file: '_6Aslh2DxfmnRLmP', accent: 'us'),
  'Preston': (file: 'qIxlZ7Ei8KvWlyQH', accent: 'us'),
  'Miles': (file: 'd9XCyhjo4JhkHF1d', accent: 'us'),
  'Maeve': (file: '6PWnV0Nq4wu7RVBT', accent: 'gb'),
  'Freya': (file: 'GgfEkEJtxZR7gnpy', accent: 'gb'),
  'Pippa': (file: 'uem82D50GRv2Dwma', accent: 'gb'),
  'Elodie_Rose': (file: 'y9bQqIDnyxwqK01t', accent: 'gb'),
  'Imogen': (file: 'gDT1nz7Ie36ZhL-C', accent: 'gb'),
  'Lottie': (file: 'm9MxpY6IUGXtWp76', accent: 'gb'),
  'Alfie': (file: 'X6NceqF285Gr04gb', accent: 'gb'),
  'Hugh': (file: 'YyKcxPG7iIgS3jsK', accent: 'gb'),
  'Edwin': (file: 'zUCxzrOrugTSis03', accent: 'gb'),
  'Spencer': (file: 'JOW0vchyswkQUMDS', accent: 'gb'),
  'Toby': (file: 'dME3IWyZBvmh1n1q', accent: 'gb'),
  'Teddy': (file: 'Zn7g6NxLqXlJb7Qi', accent: 'gb'),
  'Bryony': (file: 'gfP44RlHwr2kEwk7', accent: 'gb'),
};

/// The voice models "On this device" lists for reading aloud (the app's `DEVICE_TTS_MODELS`, as
/// far as the demo has them), in the app's order.
const deviceTtsModels = [supertonic3, kokoro82m, kittenTts2Mini, phonon31m];

/// The voice model a setting names, or null.
DeviceTtsModel? deviceTtsModelOf(String? id) =>
    deviceTtsModels.where((m) => m.id == id).firstOrNull;

/// A voice's file in its model's repository (Kitten's voices are packs in one file: null).
String? voiceFilePath(DeviceTtsModel m, String voice) => switch (m.arch) {
  TtsArch.kokoro || TtsArch.supertonic => m.voices.contains(voice) ? 'voices/$voice.bin' : null,
  TtsArch.phonon => phononVoices[voice] == null ? null : 'voices/${phononVoices[voice]!.file}.bin',
  TtsArch.kitten => null,
};

/// The accent of a Kokoro voice: American for `a*`, British for `b*` (the app's `kokoroAccent`).
String? kokoroAccent(String voice) => voice.startsWith('a')
    ? 'us'
    : voice.startsWith('b')
    ? 'gb'
    : null;

/// A voice as Settings names it (the app's `presetVoiceLabel`, English): "Heart · American
/// English", "Eleanor · American English", "Elodie-Rose · British English".
String presetVoiceLabel(DeviceTtsModel m, String voice) {
  String cap(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);
  switch (m.arch) {
    case TtsArch.supertonic:
      return voice;
    case TtsArch.kitten:
      return '${cap(voice)} · American English';
    case TtsArch.phonon:
      final gb = phononVoices[voice]?.accent == 'gb';
      return '${voice.replaceFirst('_', '-')} · ${gb ? 'British' : 'American'} English';
    case TtsArch.kokoro:
      final name = voice.replaceFirst(RegExp('^[a-z]+_'), '');
      return '${cap(name)} · ${voice.startsWith('b') ? 'British' : 'American'} English';
  }
}

/// Whether [m] reads [language] (the app's `ttsSpeaks`).
bool ttsSpeaks(DeviceTtsModel m, String language) =>
    m.languages.contains(language.toLowerCase().split(RegExp('[-_]')).first);

/// The most characters one piece takes (the app's `SAY_MAX_CHARS`).
const sayMaxChars = 300;

/// In Korean or Japanese (the app's `synthesizeWithModel`, Supertonic's card).
const sayMaxCharsCjk = 120;

/// The longest one piece may take before its runtime is stopped (the app's `sayBoundMs`): a
/// bound, not a measurement - a minute and a half, and a second a character.
Duration sayBound(int chars) => Duration(milliseconds: 90000 + (chars < 0 ? 0 : chars) * 1000);
