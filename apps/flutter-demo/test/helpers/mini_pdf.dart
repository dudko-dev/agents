// A minimal PDF written by hand: one page per text given, a line per line of it (an empty text, a page with nothing on it
// - what a scanned page reads as), Helvetica, no compression.

import 'dart:convert';
import 'dart:typed_data';

Uint8List miniPdf(List<String> pages) {
  final objs = <String>[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [${[for (var i = 0; i < pages.length; i++) '${3 + 2 * i} 0 R'].join(' ')}] '
        '/Count ${pages.length} >>',
  ];
  final font = 3 + 2 * pages.length;
  for (var i = 0; i < pages.length; i++) {
    // Each line of a page's text a line of the page.
    final lines = [for (final l in pages[i].split('\n')) '($l) Tj'].join(' T* ');
    final stream = pages[i].isEmpty ? '' : 'BT /F1 10 Tf 12 TL 36 760 Td $lines ET';
    objs
      ..add(
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + 2 * i} 0 R '
        '/Resources << /Font << /F1 $font 0 R >> >> >>',
      )
      ..add('<< /Length ${stream.length} >>\nstream\n$stream\nendstream');
  }
  objs.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  final out = StringBuffer('%PDF-1.4\n');
  final offsets = <int>[];
  for (var n = 0; n < objs.length; n++) {
    offsets.add(out.length);
    out.write('${n + 1} 0 obj\n${objs[n]}\nendobj\n');
  }
  final xref = out.length;
  out
    ..write('xref\n0 ${objs.length + 1}\n0000000000 65535 f \n')
    ..writeAll([for (final o in offsets) '${o.toString().padLeft(10, '0')} 00000 n \n'])
    ..write('trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n$xref\n%%EOF\n');
  return Uint8List.fromList(latin1.encode(out.toString()));
}
