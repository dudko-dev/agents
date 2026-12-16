// Search by meaning's model on this device, in the app's licence page (`LicenseRegistry`): ONNX
// Runtime (MIT, Microsoft) and the notices of what is built into it - the native library of
// release 1.31.1 (Linux, Windows: Microsoft's GitHub archives; iOS, macOS: the NuGet package
// `Microsoft.ML.OnnxRuntime`; the app's build downloads them, pinned by SHA-256), the AAR
// `com.microsoft.onnxruntime:onnxruntime-android` (Android) and onnxruntime-web's WebAssembly (the
// web, served by the site) - copied from that NuGet package (its LICENSE and ThirdPartyNotices.txt,
// as UTF-8 with Unix line ends) into `assets/licences/onnxruntime/`; and the model itself,
// multilingual-e5-small (MIT), which is downloaded only on the person's request, never bundled -
// and so are speech to text's models (`speech/stt_catalog.dart`: Whisper base and small,
// Apache-2.0, OpenAI's weights in onnx-community's ONNX conversion; Moonshine base, MIT, Useful
// Sensors). Reading aloud's models (`tts/tts_catalog.dart`) are downloaded on request too and are
// not part of the build, so they get no block here: each one's consent names its licence, with a
// link, before the download. The phonemes'
// code is a port of misaki-js (Apache-2.0, Crealika; itself a port of misaki, hexgrad) with its
// tagger and spaCy's tokenizer rules (MIT, ExplosionAI) as assets: their LICENSE, NOTICE and
// spaCy's licence are copied from the npm package misaki-js 0.2.0 into `assets/licences/misaki-js/`.

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show AssetBundle, rootBundle;

import '../../speech/stt_catalog.dart';
import 'catalog.dart';

/// Each notice: the names shown on the licence page, and its file under `assets/licences/onnxruntime/`.
const onnxRuntimeNotices = <(List<String>, String)>[
  (['ONNX Runtime', 'onnxruntime-web'], 'LICENSE.txt'),
  (['ONNX Runtime (third-party notices)'], 'ThirdPartyNotices.txt'),
];

const onnxRuntimeNoticeDir = 'assets/licences/onnxruntime/';

/// The phonemes' port and data: the names shown, and the file under `assets/licences/misaki-js/`.
const misakiNotices = <(List<String>, String)>[
  (['misaki-js (English phonemes, ported to Dart in this app)'], 'NOTICE.txt'),
  (['misaki-js (English phonemes, ported to Dart in this app)'], 'LICENSE.txt'),
  (['spaCy (English tokenizer rules, via misaki-js)'], 'spacy.txt'),
];

const misakiNoticeDir = 'assets/licences/misaki-js/';

var _registered = false;

/// Adds ONNX Runtime's notices and the model's licence to the app's licences, once.
void registerDeviceModelLicences({AssetBundle? bundle}) {
  if (_registered) return;
  _registered = true;
  final b = bundle ?? rootBundle;
  LicenseRegistry.addLicense(() async* {
    for (final (packages, file) in onnxRuntimeNotices) {
      yield LicenseEntryWithLineBreaks(packages, await b.loadString('$onnxRuntimeNoticeDir$file'));
    }
    for (final (packages, file) in misakiNotices) {
      yield LicenseEntryWithLineBreaks(packages, await b.loadString('$misakiNoticeDir$file'));
    }
    for (final DeviceModel m in [...deviceEmbeddingModels, ...deviceSpeechModels]) {
      yield LicenseEntryWithLineBreaks(
        ['${m.label} (downloaded on request)'],
        '${m.label}: ${m.license} License (${m.licenseHolder}, ${m.licenseUrl}). Its files are '
        'downloaded from Hugging Face (huggingface.co/${m.repo}, revision ${m.revision}) only '
        'when you ask for them; the app does not include them.',
      );
    }
  });
}
