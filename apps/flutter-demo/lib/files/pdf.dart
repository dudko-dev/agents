// A PDF attached in the chat, as the app's (`files/attach.ts`, `tools/docs/pdf.ts`): EVERY PDF is
// read as text (the composer's `convert: 'always'`), so the model reads text, whatever it is, and
// pays for text. A document of up to 40,000 characters goes in the message whole (`report.md`); a
// longer one is kept whole in the workspace (`/attachments/report.md`) and the message carries its
// beginning (`report.excerpt.md`) with that path. Pages with no text (a scan's) are named in a note
// at the top; a PDF that is all scan is refused in words (the app reads such pages as pictures for
// a model that reads pictures - not here yet). Nothing is written before the message is sent: the
// original and a long document's whole text go with it then (`ConvertedFile.companions`), and the
// search index reads the text from there.
//
// The engine is pdfrx on PDFium (`engines/pdf_engine.dart`, off the UI isolate). Its bounds, each
// a `guard:` test in `test/pdf_test.dart`: the size of the original before anything is read, a
// PDF that does not start like one refused without opening it, at most 2,000 pages read, one
// minute for the whole reading, the whole text cut to what the workspace keeps. A damaged or
// protected PDF, or one past a bound, is one sentence to the person - never a crash.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show AttachmentCompanion, ConvertRefused, ConvertedFile, PickedFile, attachmentFileName;

import '../engines/pdf_engine.dart';

/// The app's `FILE_LIMITS` that a PDF meets, and the demo's own page bound.
abstract final class PdfLimits {
  /// One file of the workspace (a PDF's original over it is not kept; its text is).
  static const maxFileBytes = 10 * 1024 * 1024;

  /// The original: past this it is not read at all.
  static const maxSourceBytes = 50 * 1024 * 1024;

  /// The text put into the message itself.
  static const maxInlineChars = 40000;

  /// One reading.
  static const timeout = Duration(seconds: 60);

  /// The pages read (the demo's: the app's converter has a time bound only).
  static const maxPages = 2000;
}

/// How the model reads the rest of a long document (Settings → App and data → Tools):
/// 'run_js' | 'fs_read' | 'none'.
typedef PdfReader = String;

/// The reader the settings give (the app's): Files off - nothing kept, 'none'; else `run_js`
/// when it is on, `fs_read` when it is not.
PdfReader pdfReaderOf({required bool workspace, required bool runJs}) =>
    !workspace ? 'none' : (runJs ? 'run_js' : 'fs_read');

const pdfFailed =
    'This PDF could not be read. It may be damaged, protected with a password, or too large.';
const pdfProtected =
    'This PDF is password-protected, so its text cannot be read here. A copy saved without '
    'protection (for example, printed to PDF) can be.';
const pdfScan =
    'This PDF is a scan: its pages are pictures with no text, and this demo does not read pages '
    'as pictures. A copy with text (for example, after OCR) can be read.';
String pdfTooLarge(int mb) => 'This PDF is larger than $mb MB, too large to read here.';

/// A PDF's text as read: its pages (the first [PdfLimits.maxPages]) and how many it has.
class PdfText {
  const PdfText({required this.pageCount, required this.pages});
  final int pageCount;
  final List<String> pages;

  /// Pages with no text (1-based) - only in a document that has text elsewhere; a document with
  /// none at all is a scan ([isScan]).
  List<int> get scannedPages => isScan
      ? const []
      : [
          for (var i = 0; i < pages.length; i++)
            if (pages[i].trim().isEmpty) i + 1,
        ];

  bool get isScan => pages.every((p) => p.trim().isEmpty);

  String get text => pages.map((p) => p.trim()).where((p) => p.isNotEmpty).join('\n\n');
}

String _pagesNote(PdfText r) {
  final pages = r.scannedPages;
  final notes = StringBuffer();
  if (pages.isNotEmpty) {
    final shown = pages.take(20).join(', ');
    notes.write(
      '[${pages.length} of the ${r.pageCount} pages of this PDF look scanned (page $shown'
      '${pages.length > 20 ? ', …' : ''}): what was only a picture on them is not in this text.]\n\n',
    );
  }
  if (r.pages.length < r.pageCount) {
    notes.write(
      '[Only the first ${r.pages.length} of the ${r.pageCount} pages of this PDF were read: '
      'the rest is not in this text.]\n\n',
    );
  }
  return notes.toString();
}

/// The document as the model reads it (the app's `pdfMarkdown`): its text, with a note of the
/// pages that had none (and of pages not read).
String pdfMarkdown(PdfText r) => _pagesNote(r) + r.text;

/// What an attached PDF becomes in the message (the app's `pdfAttachment`).
({String text, String name, ({String path, String text})? full}) pdfAttachment(
  PdfText r,
  String pdfName, {
  int maxInlineChars = PdfLimits.maxInlineChars,
  PdfReader reader = 'run_js',
}) {
  final stem = pdfName.replaceFirst(RegExp(r'\.pdf$', caseSensitive: false), '');
  final base = stem.isEmpty ? 'document' : stem;
  final markdown = pdfMarkdown(r);
  if (markdown.length <= maxInlineChars) return (text: markdown, name: '$base.md', full: null);
  final begin =
      '[This is the beginning of a long document: the first $maxInlineChars of '
      '${markdown.length} characters of "$pdfName", converted to Markdown.';
  if (reader == 'none') {
    return (
      text:
          "$begin The rest is not kept: files are off in the user's settings. Say so when the "
          'answer needs more of it.]\n\n${markdown.substring(0, maxInlineChars)}',
      name: '$base.excerpt.md',
      full: null,
    );
  }
  final path = '/attachments/$base.md';
  final how = reader == 'fs_read'
      ? "with fs_read ('$path', a range of lines)"
      : "with run_js (await fs.readFile('$path'), then slice or search it)";
  return (
    text:
        '$begin The whole text is in the workspace file $path - read further $how only when the '
        'answer needs it.]\n\n${markdown.substring(0, maxInlineChars)}',
    name: '$base.excerpt.md',
    full: (path: path, text: markdown),
  );
}

/// [text] cut to at most [maxBytes] of UTF-8, with a note when it was.
String fitBytes(String text, int maxBytes) {
  if (utf8.encode(text).length <= maxBytes) return text;
  const note =
      '\n\n[The text was cut here: the rest is over what one file of the workspace keeps.]';
  final room = maxBytes - utf8.encode(note).length;
  var used = 0;
  final out = StringBuffer();
  for (final r in text.runes) {
    final n = r < 0x80 ? 1 : (r < 0x800 ? 2 : (r < 0x10000 ? 3 : 4));
    if (used + n > room) break;
    used += n;
    out.writeCharCode(r);
  }
  return '$out$note';
}

final _pdfMagic = ascii.encode('%PDF-');

/// Whether [bytes] start like a PDF (its header within the first 1,024 bytes, as readers allow).
bool looksLikePdf(Uint8List bytes) {
  final end = bytes.length < 1024 ? bytes.length : 1024;
  outer:
  for (var i = 0; i + _pdfMagic.length <= end; i++) {
    for (var j = 0; j < _pdfMagic.length; j++) {
      if (bytes[i + j] != _pdfMagic[j]) continue outer;
    }
    return true;
  }
  return false;
}

/// The text of [bytes], within the bounds - or [ConvertRefused] with the sentence to say.
Future<PdfText> readPdfText(
  Uint8List bytes,
  PdfTextEngine engine, {
  Duration timeout = PdfLimits.timeout,
  int maxPages = PdfLimits.maxPages,
  int maxSourceBytes = PdfLimits.maxSourceBytes,
}) async {
  if (bytes.length > maxSourceBytes) {
    throw ConvertRefused(pdfTooLarge(maxSourceBytes ~/ (1024 * 1024)));
  }
  if (!looksLikePdf(bytes)) throw const ConvertRefused(pdfFailed);
  final PdfPages read;
  try {
    // The engine may take the buffer over: it reads a copy.
    read = await engine.read(Uint8List.fromList(bytes), maxPages: maxPages).timeout(timeout);
  } on PdfReadError catch (e) {
    throw ConvertRefused(e.kind == 'protected' ? pdfProtected : pdfFailed);
  } catch (_) {
    // Too long (the timeout), or anything the engine did not expect.
    throw const ConvertRefused(pdfFailed);
  }
  final pages = read.pages.length > maxPages ? read.pages.sublist(0, maxPages) : read.pages;
  if (read.pageCount <= 0) throw const ConvertRefused(pdfFailed);
  final text = PdfText(pageCount: read.pageCount, pages: pages);
  if (text.isScan) throw const ConvertRefused(pdfScan);
  return text;
}

/// The composer's `convertFile` for a PDF: its text as the message's attachment, the original
/// and a long document's whole text kept with it when the message is sent.
Future<ConvertedFile> convertPdf(
  PickedFile file,
  PdfTextEngine engine, {
  PdfReader reader = 'run_js',
  Duration timeout = PdfLimits.timeout,
  int maxFileBytes = PdfLimits.maxFileBytes,
}) async {
  final PdfText text;
  try {
    text = await readPdfText(file.bytes, engine, timeout: timeout);
  } on ConvertRefused catch (e) {
    // The app's notice: the file's name, then why.
    throw ConvertRefused('${file.name}: ${e.message}');
  }
  final name = attachmentFileName(
    file.name.toLowerCase().endsWith('.pdf') ? file.name : '${file.name}.pdf',
  );
  final a = pdfAttachment(text, name, reader: reader);
  final companions = <AttachmentCompanion>[
    // The original, unless the workspace could not keep it (or files are off).
    if (reader != 'none' && file.bytes.length <= maxFileBytes)
      (name: name, content: file.bytes, mediaType: 'application/pdf'),
    if (a.full case final full?)
      (
        name: full.path.substring('/attachments/'.length),
        content: fitBytes(full.text, maxFileBytes),
        mediaType: 'text/markdown',
      ),
  ];
  return ConvertedFile(text: a.text, name: a.name, companions: companions);
}
