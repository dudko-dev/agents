// The PDF engine: a PDF's text, page by page, through pdfrx (MIT) on PDFium (BSD-3-Clause /
// Apache-2.0, its libraries' notices in `pdf_licences.dart`) - ONE code path on every platform.
// PDFium runs off the UI isolate: on Android / iOS / macOS / Linux / Windows in pdfrx's own
// background isolate (`BackgroundWorker`), on the web in a Web Worker on pdfrx's `pdfium.wasm`
// (bundled with the app as an asset of the pdfrx package, served from the app's own origin).
//
// What is downloaded to build it (none of it at run time): PDFium chromium/8125 from
// github.com/bblanchon/pdfium-binaries by pdfium_dart's build hook (checked against the hashes it
// pins) on Android / Linux / Windows; PDFium's XCFramework from
// github.com/espresso3389/pdfium-xcframework by pdfium_flutter's pod on iOS / macOS; the wasm with
// the pdfrx package from pub.dev. The bounds and what a failure says are `files/pdf.dart`'s.

import 'dart:typed_data';

import 'package:pdfrx/pdfrx.dart';

/// A PDF's text: the pages read (at most the `maxPages` asked) and how many it has.
typedef PdfPages = ({int pageCount, List<String> pages});

/// Why a PDF could not be read: 'protected' (a password), 'damaged' (anything else).
class PdfReadError implements Exception {
  const PdfReadError(this.kind);
  final String kind;
  @override
  String toString() => 'PdfReadError($kind)';
}

/// What reads a PDF's text (pdfrx here; a fake in the tests).
abstract class PdfTextEngine {
  /// The text of the first [maxPages] pages of [bytes] (the bytes may be taken over).
  Future<PdfPages> read(Uint8List bytes, {required int maxPages});
}

/// pdfrx on PDFium.
class PdfrxTextEngine implements PdfTextEngine {
  /// [initialize]: pdfrx's start-up (Flutter's by default; the tests' pure-Dart one).
  PdfrxTextEngine({Future<void> Function()? initialize})
    : _initialize = initialize ?? pdfrxFlutterInitialize;
  final Future<void> Function() _initialize;
  bool _ready = false;

  @override
  Future<PdfPages> read(Uint8List bytes, {required int maxPages}) async {
    if (!_ready) {
      await _initialize();
      _ready = true;
    }
    final PdfDocument doc;
    try {
      // No password is ever tried but the empty one: a protected PDF is said to be protected.
      doc = await PdfDocument.openData(bytes, allowDataOwnershipTransfer: true);
    } on PdfPasswordException {
      throw const PdfReadError('protected');
    } catch (_) {
      throw const PdfReadError('damaged');
    }
    try {
      final pages = <String>[];
      for (final page in doc.pages.take(maxPages)) {
        pages.add(await page.loadSearchText(ensureLoaded: true) ?? '');
      }
      return (pageCount: doc.pages.length, pages: pages);
    } catch (_) {
      throw const PdfReadError('damaged');
    } finally {
      await doc.dispose();
    }
  }
}
