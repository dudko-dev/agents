// An attached PDF read as text (lib/files/pdf.dart, the app's `pdfMarkdown` / `pdfAttachment`):
// the message's text in the app's words, what is kept with it, every bound (`guard:`) with a fake
// engine, the real engine (pdfrx on PDFium) on PDFs written here, the search index reading the
// kept text, and PDFium's notices on the licence page.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_app/engines/pdf_engine.dart';
import 'package:dudko_agent_app/engines/pdf_licences.dart';
import 'package:dudko_agent_app/files/pdf.dart';
import 'package:dudko_agent_app/search/index.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pdfrx/pdfrx.dart' show pdfrxInitialize;

import 'helpers/mini_pdf.dart';

/// A fake engine: [pages] (and [pageCount]) as read, or [error] thrown, or never an answer.
class _Engine implements PdfTextEngine {
  _Engine({this.pages = const ['Hello'], this.pageCount, this.error, this.hang = false});
  final List<String> pages;
  final int? pageCount;
  final Object? error;
  final bool hang;
  int calls = 0;
  int? askedPages;

  @override
  Future<PdfPages> read(Uint8List bytes, {required int maxPages}) async {
    calls++;
    askedPages = maxPages;
    if (hang) return Completer<PdfPages>().future;
    if (error != null) throw error!;
    return (pageCount: pageCount ?? pages.length, pages: pages);
  }
}

final _pdf = Uint8List.fromList(utf8.encode('%PDF-1.7\n...'));

PickedFile _file(String name, Uint8List bytes) =>
    PickedFile(name: name, mediaType: 'application/pdf', bytes: bytes);

Future<String> _refusal(Future<Object?> f) async {
  try {
    await f;
  } on ConvertRefused catch (e) {
    return e.message;
  }
  fail('not refused');
}

void main() {
  group('the message (the app\'s pdfMarkdown / pdfAttachment)', () {
    test('a short document whole, named <stem>.md', () {
      final a = pdfAttachment(const PdfText(pageCount: 2, pages: ['One', 'Two']), 'report.pdf');
      expect(a.text, 'One\n\nTwo');
      expect(a.name, 'report.md');
      expect(a.full, isNull);
    });

    test('pages with no text named at the top, at most 20 of them', () {
      final pages = ['Text', for (var i = 0; i < 22; i++) ''];
      final md = pdfMarkdown(PdfText(pageCount: 23, pages: pages));
      expect(
        md,
        startsWith(
          '[22 of the 23 pages of this PDF look scanned (page 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, '
          '13, 14, 15, 16, 17, 18, 19, 20, 21, …): what was only a picture on them is not in this '
          'text.]\n\nText',
        ),
      );
      expect(
        pdfMarkdown(const PdfText(pageCount: 3, pages: ['a', ' ', 'c'])),
        '[1 of the 3 pages of this PDF look scanned (page 2): what was only a picture on them is '
        'not in this text.]\n\na\n\nc',
      );
    });

    test('a long one: its beginning, the rest in the workspace (run_js)', () {
      final a = pdfAttachment(
        PdfText(pageCount: 1, pages: ['x' * 50]),
        'big.pdf',
        maxInlineChars: 10,
      );
      expect(
        a.text,
        '[This is the beginning of a long document: the first 10 of 50 characters of "big.pdf", '
        'converted to Markdown. The whole text is in the workspace file /attachments/big.md - read '
        "further with run_js (await fs.readFile('/attachments/big.md'), then slice or search it) "
        'only when the answer needs it.]\n\n${'x' * 10}',
      );
      expect(a.name, 'big.excerpt.md');
      expect(a.full!.path, '/attachments/big.md');
      expect(a.full!.text, 'x' * 50);
    });

    test('fs_read when run_js is off; nothing kept when files are off', () {
      const text = PdfText(pageCount: 1, pages: ['yyyyyyyyyyyyyyyyyyyy']);
      expect(
        pdfAttachment(text, 'a.pdf', maxInlineChars: 5, reader: 'fs_read').text,
        contains("read further with fs_read ('/attachments/a.md', a range of lines) only when"),
      );
      final none = pdfAttachment(text, 'a.pdf', maxInlineChars: 5, reader: 'none');
      expect(
        none.text,
        '[This is the beginning of a long document: the first 5 of 20 characters of "a.pdf", '
        "converted to Markdown. The rest is not kept: files are off in the user's settings. Say so "
        'when the answer needs more of it.]\n\nyyyyy',
      );
      expect(none.full, isNull);
    });

    test('the reader the settings give', () {
      expect(pdfReaderOf(workspace: false, runJs: true), 'none');
      expect(pdfReaderOf(workspace: true, runJs: true), 'run_js');
      expect(pdfReaderOf(workspace: true, runJs: false), 'fs_read');
    });

    test('a nameless PDF is a "document"', () {
      expect(pdfAttachment(const PdfText(pageCount: 1, pages: ['a']), '.pdf').name, 'document.md');
    });
  });

  group('what is kept with the message', () {
    test('the original with a short one; the whole text too with a long one', () async {
      final short = await convertPdf(_file('r.pdf', _pdf), _Engine());
      expect(short.name, 'r.md');
      expect(short.text, 'Hello');
      expect(
        [for (final c in short.companions) (c.name, c.mediaType)],
        [('r.pdf', 'application/pdf')],
      );
      final long = await convertPdf(_file('r.pdf', _pdf), _Engine(pages: ['z' * 45000]));
      expect(long.name, 'r.excerpt.md');
      expect([for (final c in long.companions) c.name], ['r.pdf', 'r.md']);
      expect(long.companions.last.content, 'z' * 45000);
    });

    test('guard: an original over what the workspace keeps is not kept (its text is)', () async {
      final big = Uint8List(PdfLimits.maxFileBytes + 1)..setAll(0, _pdf);
      final r = await convertPdf(_file('big.pdf', big), _Engine());
      expect(r.text, 'Hello');
      expect(r.companions, isEmpty);
    });

    test('guard: the kept whole text no larger than one file of the workspace', () async {
      final r = await convertPdf(
        _file('r.pdf', _pdf),
        _Engine(pages: ['z' * 45000]),
        maxFileBytes: 1000,
      );
      // The original (12 bytes) kept; the whole text cut to 1,000 bytes.
      expect([for (final c in r.companions) c.name], ['r.pdf', 'r.md']);
      final whole = r.companions.last.content as String;
      expect(utf8.encode(whole).length, lessThanOrEqualTo(1000));
      expect(whole, endsWith('keeps.]'));
    });

    test('files off: nothing kept', () async {
      final r = await convertPdf(
        _file('r.pdf', _pdf),
        _Engine(pages: ['z' * 45000]),
        reader: 'none',
      );
      expect(r.companions, isEmpty);
    });

    test('guard: the whole text cut to what one file of the workspace keeps', () {
      expect(fitBytes('short', 100), 'short');
      final cut = fitBytes('é' * 100, 120);
      expect(utf8.encode(cut).length, lessThanOrEqualTo(120));
      expect(
        cut,
        endsWith('[The text was cut here: the rest is over what one file of the workspace keeps.]'),
      );
      expect(cut, startsWith('é'));
    });

    test('a name made safe for the workspace', () async {
      final r = await convertPdf(_file('my report (final).PDF', _pdf), _Engine());
      expect(r.name, 'my_report_final_.md');
      expect(r.companions.single.name, 'my_report_final_.PDF');
    });
  });

  group('the bounds', () {
    test('guard: an original over 50 MB is refused before it is read', () async {
      final e = _Engine();
      final big = Uint8List(PdfLimits.maxSourceBytes + 1)..setAll(0, _pdf);
      expect(await _refusal(convertPdf(_file('b.pdf', big), e)), 'b.pdf: ${pdfTooLarge(50)}');
      expect(e.calls, 0);
    });

    test('guard: what does not start like a PDF is refused without opening it', () async {
      final e = _Engine();
      expect(
        await _refusal(
          convertPdf(_file('x.pdf', Uint8List.fromList(utf8.encode('PK\x03\x04'))), e),
        ),
        'x.pdf: $pdfFailed',
      );
      expect(e.calls, 0);
      // The header may come after some bytes, as readers allow.
      expect(looksLikePdf(Uint8List.fromList([...List.filled(100, 32), ..._pdf])), isTrue);
      expect(looksLikePdf(Uint8List.fromList([...List.filled(1100, 32), ..._pdf])), isFalse);
    });

    test('guard: a protected PDF says so', () async {
      expect(
        await _refusal(
          convertPdf(_file('p.pdf', _pdf), _Engine(error: const PdfReadError('protected'))),
        ),
        'p.pdf: $pdfProtected',
      );
    });

    test('guard: a damaged PDF, or anything the engine throws, is one sentence', () async {
      expect(
        await _refusal(
          convertPdf(_file('d.pdf', _pdf), _Engine(error: const PdfReadError('damaged'))),
        ),
        'd.pdf: $pdfFailed',
      );
      expect(
        await _refusal(convertPdf(_file('d.pdf', _pdf), _Engine(error: StateError('boom')))),
        'd.pdf: $pdfFailed',
      );
    });

    test('guard: a reading that takes too long is given up', () async {
      expect(
        await _refusal(
          convertPdf(
            _file('slow.pdf', _pdf),
            _Engine(hang: true),
            timeout: const Duration(milliseconds: 20),
          ),
        ),
        'slow.pdf: $pdfFailed',
      );
    });

    test('guard: at most 2,000 pages read, and the note says so', () async {
      final e = _Engine(pages: List.filled(2001, 'p'), pageCount: 5000);
      final r = await readPdfText(_pdf, e);
      expect(e.askedPages, PdfLimits.maxPages);
      expect(r.pages, hasLength(PdfLimits.maxPages));
      expect(
        pdfMarkdown(r),
        startsWith(
          '[Only the first 2000 of the 5000 pages of this PDF were read: the rest is not in this '
          'text.]\n\n',
        ),
      );
    });

    test('guard: a PDF with no pages is refused', () async {
      expect(await _refusal(readPdfText(_pdf, _Engine(pages: const [], pageCount: 0))), pdfFailed);
    });

    test('guard: a PDF that is all scan is refused in words', () async {
      expect(await _refusal(readPdfText(_pdf, _Engine(pages: const ['', '  ']))), pdfScan);
    });

    test('the engine reads a copy: the picked bytes are never taken over', () async {
      final bytes = Uint8List.fromList(_pdf);
      final e = _TakingEngine();
      await readPdfText(bytes, e);
      expect(bytes, _pdf);
    });
  });

  group('the real engine (pdfrx on PDFium)', () {
    late PdfrxTextEngine engine;
    setUpAll(() {
      engine = PdfrxTextEngine(
        initialize: () => pdfrxInitialize(tmpPath: Directory.systemTemp.path),
      );
    });

    test('each page\'s text, and a page with none named', () async {
      final r = await readPdfText(miniPdf(['Quarterly revenue grew', '', 'Hello world']), engine);
      expect(r.pageCount, 3);
      expect(r.pages[0], contains('Quarterly revenue grew'));
      expect(r.pages[1].trim(), isEmpty);
      expect(r.scannedPages, [2]);
    });

    test('the page bound reaches the engine', () async {
      final r = await readPdfText(miniPdf(['one', 'two', 'three']), engine, maxPages: 2);
      expect(r.pageCount, 3);
      expect(r.pages, hasLength(2));
    });

    test('a damaged PDF fails in words, never a crash', () async {
      final broken = Uint8List.fromList(utf8.encode('%PDF-1.4\n1 0 obj << /Type /Cat'));
      expect(await _refusal(readPdfText(broken, engine)), pdfFailed);
      final cut = miniPdf(['Hello']);
      expect(await _refusal(readPdfText(Uint8List.sublistView(cut, 0, 40), engine)), pdfFailed);
    });

    test('the kept text is what the search finds', () async {
      final vfs = VirtualFileSystem(store: MemoryVfsStore(), namespace: 't');
      // Eight pages of 60 lines of words: over 40,000 characters, so the whole text is kept.
      var n = 0;
      String line() => List.generate(10, (_) => 'filler${n++}').join(' ');
      String page() => List.generate(60, (_) => line()).join('\n');
      final converted = await convertPdf(
        _file('notes.pdf', miniPdf(['Zebra migration report', for (var i = 0; i < 8; i++) page()])),
        engine,
      );
      expect(converted.name, 'notes.excerpt.md');
      final item = ComposerAttachment(
        name: converted.name!,
        mediaType: 'text/markdown',
        kind: 'text',
        text: converted.text,
        converted: true,
        companions: converted.companions,
      );
      expect((await saveAttachments(vfs, [item])).failed, isEmpty);
      final index = LocalSearchIndex(
        SearchSources(
          listFiles: () async => [
            for (final f in await vfs.list())
              (path: f.path, size: f.size, updatedAt: f.updatedAt, sig: '${f.updatedAt}'),
          ],
          readFile: (path) async {
            final f = await vfs.read(path);
            return f == null
                ? null
                : (size: f.size, updatedAt: f.updatedAt, content: f.content, encoding: f.encoding);
          },
          listChats: () async => const [],
          chat: (_) async => null,
        ),
      );
      final hits = await index.searchFiles('filler4500');
      // The whole text's file, not the excerpt (which never had those words).
      expect(hits.map((h) => h.path), ['/attachments/notes.md']);
      expect(
        (await index.searchFiles('zebra')).map((h) => h.path),
        contains('/attachments/notes.md'),
      );
    });
  });

  group('PDFium\'s notices', () {
    testWidgets('every file of the archive on the licence page', (tester) async {
      final dir = Directory('assets/licences/pdfium');
      final files = {for (final f in dir.listSync()) f.uri.pathSegments.last};
      expect({for (final (_, f) in pdfiumNotices) f}, files);
      registerPdfLicences();
      final entries = await tester.runAsync(() => LicenseRegistry.licenses.toList());
      final names = {for (final e in entries!) ...e.packages};
      expect(names, containsAll(['PDFium', 'pdfium-binaries', 'FreeType (in PDFium)']));
      final pdfium = entries.firstWhere((e) => e.packages.contains('PDFium'));
      expect(pdfium.paragraphs.map((p) => p.text).join('\n'), contains('Redistribution'));
    });
  });
}

/// An engine that takes the buffer over (pdfrx may: `allowDataOwnershipTransfer`).
class _TakingEngine implements PdfTextEngine {
  @override
  Future<PdfPages> read(Uint8List bytes, {required int maxPages}) async {
    bytes.fillRange(0, bytes.length, 0);
    return (pageCount: 1, pages: ['ok']);
  }
}
