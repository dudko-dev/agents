// Search by meaning's model on this device, in the app's licence page (`LicenseRegistry`): ONNX
<<<<<<< HEAD
// Runtime (MIT, Microsoft) and the notices of what is built into it - the native library of
// release 1.31.1 (Linux, Windows: Microsoft's GitHub archives; iOS, macOS: the NuGet package
// `Microsoft.ML.OnnxRuntime`; the app's build downloads them, pinned by SHA-256), the AAR
// `com.microsoft.onnxruntime:onnxruntime-android` (Android) and onnxruntime-web's WebAssembly (the
// web, served by the site) - copied from that NuGet package (its LICENSE and ThirdPartyNotices.txt,
// as UTF-8 with Unix line ends) into `assets/licences/onnxruntime/`; and the model itself,
// multilingual-e5-small (MIT), which is downloaded only on the person's request, never bundled.
=======
// Runtime (MIT, Microsoft) and the notices of what is built into it - the native library of the
// NuGet package `Microsoft.ML.OnnxRuntime` 1.31.1 (Linux, Windows; the app's build downloads it,
// pinned by SHA-256), the AAR `com.microsoft.onnxruntime:onnxruntime-android` (Android) and
// onnxruntime-web's WebAssembly (the web, served by the site) - copied from that NuGet package
// (its LICENSE and ThirdPartyNotices.txt, as UTF-8 with Unix line ends) into
// `assets/licences/onnxruntime/`; and the model itself, multilingual-e5-small (MIT), which is
// downloaded only on the person's request, never bundled.
>>>>>>> origin/main

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show AssetBundle, rootBundle;

import 'catalog.dart';

/// Each notice: the names shown on the licence page, and its file under `assets/licences/onnxruntime/`.
const onnxRuntimeNotices = <(List<String>, String)>[
  (['ONNX Runtime', 'onnxruntime-web'], 'LICENSE.txt'),
  (['ONNX Runtime (third-party notices)'], 'ThirdPartyNotices.txt'),
];

const onnxRuntimeNoticeDir = 'assets/licences/onnxruntime/';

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
    for (final m in deviceEmbeddingModels) {
      yield LicenseEntryWithLineBreaks(
        ['${m.label} (downloaded on request)'],
        '${m.label}: ${m.license} License (${m.licenseHolder}, ${m.licenseUrl}). Its files are '
        'downloaded from Hugging Face (huggingface.co/${m.repo}, revision ${m.revision}) only '
        'when you ask for them; the app does not include them.',
      );
    }
  });
}
