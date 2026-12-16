// The PDF engine's notices for the app's licence page (`LicenseRegistry`). pdfrx and its Dart
// packages (pdfrx_engine, pdfium_dart, pdfium_flutter: MIT) are in it already, as every package
// is; PDFium itself and the libraries built into it are not - the binaries carry their notices in
// an archive the app never sees. Copied from the archive pdfium_dart's build hook pins
// (bblanchon/pdfium-binaries, chromium/8125: its LICENSE and `licenses/`) into
// `assets/licences/pdfium/` (as UTF-8: FreeType's was Latin-1); read them again when pdfrx is bumped. The web's pdfium.wasm is
// PDFium with the same libraries (and Emscripten's runtime, MIT), built by pdfrx.

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show AssetBundle, rootBundle;

/// Each notice: the names shown on the licence page, and its file under `assets/licences/pdfium/`.
const pdfiumNotices = <(List<String>, String)>[
  (['PDFium'], 'pdfium.txt'),
  (['pdfium-binaries'], 'pdfium-binaries.txt'),
  (['Abseil (in PDFium)'], 'abseil.txt'),
  (['Anti-Grain Geometry (in PDFium)'], 'agg23.txt'),
  (['Dragonbox (in PDFium)'], 'dragonbox-Apache2-LLVM.txt'),
  (['Dragonbox (in PDFium)'], 'dragonbox-Boost.txt'),
  (['fast_float (in PDFium)'], 'fast_float.txt'),
  (['FreeType (in PDFium)'], 'freetype.txt'),
  (['HarfBuzz (in PDFium)'], 'harfbuzz.txt'),
  (['Highway (in PDFium)'], 'highway.txt'),
  (['ICU (in PDFium)'], 'icu.txt'),
  (['Little CMS (in PDFium)'], 'lcms.txt'),
  (['libjpeg-turbo (in PDFium)'], 'libjpeg_turbo.ijg'),
  (['libjpeg-turbo (in PDFium)'], 'libjpeg_turbo.md'),
  (['OpenJPEG (in PDFium)'], 'libopenjpeg.txt'),
  (['libpng (in PDFium)'], 'libpng.txt'),
  (['LLVM libc (in PDFium)'], 'llvm-libc.txt'),
  (['simdutf (in PDFium)'], 'simdutf.txt'),
  (['zlib (in PDFium)'], 'zlib.txt'),
];

const pdfiumNoticeDir = 'assets/licences/pdfium/';

var _registered = false;

/// Adds PDFium's notices to the app's licences, once.
void registerPdfLicences({AssetBundle? bundle}) {
  if (_registered) return;
  _registered = true;
  final b = bundle ?? rootBundle;
  LicenseRegistry.addLicense(() async* {
    for (final (packages, file) in pdfiumNotices) {
      yield LicenseEntryWithLineBreaks(packages, await b.loadString('$pdfiumNoticeDir$file'));
    }
  });
}
