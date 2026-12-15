// The rows of a SELECT bounded for the model: the browser app's `cap.ts`
// (apps/app/src/tools/sql/cap.ts), sentence for sentence.

import 'dart:convert';
import 'dart:typed_data';

import 'limits.dart';

const _maxSafe = 9007199254740991;

/// A cell as JSON the model can read: big integers as numbers when exact, else text; blobs
/// described; long text cut.
Object? cellOf(Object? value, [int maxChars = 2048]) {
  if (value is int) return value <= _maxSafe && value >= -_maxSafe ? value : value.toString();
  if (value is Uint8List) return '<blob, ${value.lengthInBytes} bytes>';
  if (value is String && value.length > maxChars) {
    return '${value.substring(0, maxChars)}… [${value.length - maxChars} more characters]';
  }
  return value;
}

/// Rows as a statement produces them, bounded as each one arrives: every cell is cut to
/// `maxCellChars` at once, and once `maxRows` rows or `maxOutputChars` of JSON are kept, further
/// rows are only counted - so a SELECT of huge cells never holds more than about one answer.
class RowCollector {
  RowCollector([this.limits = SqlLimits.defaults]);
  final SqlLimits limits;
  final rows = <List<Object?>>[];
  var _bytes = 0;
  var _cut = false;

  bool get cut => _cut;

  /// True once no more rows are kept: a row past it is only counted, never read.
  bool get full => rows.length >= limits.maxRows || _bytes > limits.maxOutputChars;

  void add(List<Object?> row) {
    if (full) {
      _cut = true;
      return;
    }
    final kept = [
      for (final cell in row)
        () {
          final out = cellOf(cell, limits.maxCellChars);
          if (!identical(out, cell) && cell is String) _cut = true;
          return out;
        }(),
    ];
    _bytes += jsonEncode(kept).length + 1;
    rows.add(kept);
  }
}

/// The rows of a SELECT, bounded for the model: at most `maxRows`, each cell at most
/// `maxCellChars`, the whole at most `maxOutputChars` of JSON (rows are dropped from the end until
/// it fits). `truncated` and `note` say so, and suggest aggregating instead. As in the app, rows
/// from a [RowCollector] are cut a second time here, so a cell cut once reads "… [23 more
/// characters]" (the first cut's suffix counted as missing text): kept as the app has it, so that
/// the web (the app's own worker) and native answer the same.
Map<String, Object?> capRows(
  List<String> columns,
  List<List<Object?>> rows,
  int rowCount, [
  SqlLimits limits = SqlLimits.defaults,
  bool alreadyCut = false,
]) {
  var cut = alreadyCut || rows.length > limits.maxRows || rowCount > rows.length;
  var kept = [
    for (final row in rows.take(limits.maxRows))
      [
        for (final cell in row)
          () {
            final out = cellOf(cell, limits.maxCellChars);
            if (!identical(out, cell) && cell is String) cut = true;
            return out;
          }(),
      ],
  ];
  int sizeOf(int n) => jsonEncode({'columns': columns, 'rows': kept.sublist(0, n)}).length;
  if (sizeOf(kept.length) > limits.maxOutputChars) {
    cut = true;
    // Halve, then step back up row by row: the largest prefix that fits.
    var lo = 0;
    var hi = kept.length;
    while (lo < hi) {
      final mid = (lo + hi + 1) ~/ 2;
      if (sizeOf(mid) <= limits.maxOutputChars) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    kept = kept.sublist(0, lo);
  }
  return {
    'columns': columns,
    'rows': kept,
    'rowCount': rowCount,
    'truncated': cut,
    if (cut)
      'note':
          'Showing ${kept.length} of $rowCount rows. Aggregate in SQL (COUNT, SUM, GROUP BY, LIMIT) rather than reading many rows.',
  };
}
