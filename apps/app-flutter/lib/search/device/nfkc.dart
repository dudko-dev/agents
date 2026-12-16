// Unicode NFKC, which e5's tokenizer applies before anything else (the app's tokenizer calls the
// browser's `String.prototype.normalize('NFKC')`). Dart has none: the tables are Node's own,
// character by character (`nfkc.g.dart`, written by `tool/gen_e5.mjs`), and this is the standard
// algorithm over them - full compatibility decomposition (Hangul by its formula), the canonical
// order of the combining marks, then canonical composition.

import 'nfd.g.dart';
import 'nfkc.g.dart';

const _sBase = 0xac00, _lBase = 0x1100, _vBase = 0x1161, _tBase = 0x11a7;
const _lCount = 19, _vCount = 21, _tCount = 28;
const _nCount = _vCount * _tCount, _sCount = _lCount * _nCount;

int _rank(int cp) => combiningRank[cp] ?? 0;

/// [text] in Unicode Normalization Form KC.
String nfkc(String text) => _composed(text, nfkdTable);

/// [text] in Unicode Normalization Form C (what the CLIP tokenizer of pictures on this device
/// applies first: `String.prototype.normalize('NFC')`) - the canonical decompositions of
/// `nfd.g.dart` (`tool/gen_device_extras.mjs`), then the same composition.
String nfc(String text) => _composed(text, nfdTable);

String _composed(String text, Map<int, String> table) {
  // Nothing below U+0300 composes, and what decomposes there is in the table.
  var plain = true;
  for (final c in text.codeUnits) {
    if (c >= 0x300 || table.containsKey(c)) {
      plain = false;
      break;
    }
  }
  if (plain) return text;

  final d = _decomposed(text, table);

  // Compose.
  if (d.isEmpty) return '';
  final out = <int>[d.first];
  var starter = 0;
  var lastRank = _rank(d.first);
  if (lastRank != 0) lastRank = 256; // a string that starts with a mark: nothing composes into it
  for (var i = 1; i < d.length; i++) {
    final c = d[i];
    final r = _rank(c);
    final composite = _compose(out[starter], c);
    if (composite != null && (lastRank < r || lastRank == 0)) {
      out[starter] = composite;
      continue;
    }
    if (r == 0) starter = out.length;
    lastRank = r;
    out.add(c);
  }
  return String.fromCharCodes(out);
}

/// [text] in Unicode Normalization Form KD (what a `tokenizer.json`'s NFKD step applies).
String nfkd(String text) {
  for (final c in text.codeUnits) {
    if (c >= 0x300 || nfkdTable.containsKey(c)) {
      return String.fromCharCodes(_decomposed(text, nfkdTable));
    }
  }
  return text;
}

/// The full decomposition of [text] by [table] (compatibility or canonical), its marks in the
/// canonical order.
List<int> _decomposed(String text, Map<int, String> table) {
  final d = <int>[];
  for (final cp in text.runes) {
    final s = cp - _sBase;
    if (s >= 0 && s < _sCount) {
      d.add(_lBase + s ~/ _nCount);
      d.add(_vBase + (s % _nCount) ~/ _tCount);
      final t = s % _tCount;
      if (t != 0) d.add(_tBase + t);
      continue;
    }
    final m = table[cp];
    if (m == null) {
      d.add(cp);
    } else {
      d.addAll(m.runes);
    }
  }

  // The canonical order: each run of combining marks sorted by class, stably.
  for (var i = 1; i < d.length; i++) {
    final r = _rank(d[i]);
    if (r == 0) continue;
    var j = i;
    while (j > 0) {
      final p = _rank(d[j - 1]);
      if (p <= r) break;
      final x = d[j];
      d[j] = d[j - 1];
      d[j - 1] = x;
      j--;
    }
  }

  return d;
}

int? _compose(int a, int b) {
  final l = a - _lBase;
  if (l >= 0 && l < _lCount) {
    final v = b - _vBase;
    if (v >= 0 && v < _vCount) return _sBase + (l * _vCount + v) * _tCount;
    return null;
  }
  final s = a - _sBase;
  if (s >= 0 && s < _sCount && s % _tCount == 0) {
    final t = b - _tBase;
    if (t > 0 && t < _tCount) return a + t;
    return null;
  }
  return compositions[a * 0x110000 + b];
}
