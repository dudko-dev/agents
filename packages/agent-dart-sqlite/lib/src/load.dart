// A workspace file's rows for `sql_load_file`: the browser app's `load.ts`
// (apps/app/src/tools/sql/load.ts), sentence for sentence. The file is DATA: its header becomes
// checked column names, its cells are bound as parameters - none of it is ever SQL text.
//
// One difference: the app normalizes a header to NFC before it makes a name of it; Dart's core
// library has no Unicode normalization, so a header in another normal form gives another (still
// checked) name here.

import 'dart:convert';

import 'limits.dart';

/// The formats a file is read in.
const loadFormats = ['csv', 'tsv', 'json', 'jsonl'];

class LoadError implements Exception {
  LoadError(this.message);
  final String message;
  @override
  String toString() => message;
}

/// A file's rows, ready to become a table: checked names, one type per column, bounded.
class LoadedRows {
  LoadedRows(this.columns, this.rows, this.skipped);

  /// `{name, type}`, the type INTEGER, REAL or TEXT.
  final List<({String name, String type})> columns;
  final List<List<Object?>> rows;

  /// Rows the file has beyond `maxLoadRows` (not loaded).
  final int skipped;
}

/// The format a workspace path names by its extension.
String? formatOfPath(String path) {
  final ext = RegExp(r'\.([a-z0-9]+)$', caseSensitive: false).firstMatch(path)?[1]?.toLowerCase();
  return switch (ext) {
    'csv' => 'csv',
    'tsv' || 'tab' => 'tsv',
    'json' => 'json',
    'jsonl' || 'ndjson' => 'jsonl',
    _ => null,
  };
}

final _tableName = RegExp(r'^[A-Za-z_][A-Za-z0-9_]{0,62}$');

/// A table name the model gave: a plain identifier, and not one of SQLite's own (`sqlite_…`).
/// Refused otherwise - the name is quoted where it is used, this keeps it readable in later SQL.
String tableNameOf(Object? input) {
  if (input is! String || !_tableName.hasMatch(input)) {
    throw LoadError(
      'The table name must be a plain identifier: letters, digits and _, starting with a letter.',
    );
  }
  if (input.toLowerCase().startsWith('sqlite_')) {
    throw LoadError('Table names starting with sqlite_ are reserved.');
  }
  return input;
}

final _notName = RegExp(r'[^\p{L}\p{N}_]+', unicode: true);
final _edgeUnderscores = RegExp(r'^_+|_+$');
final _startsWithDigit = RegExp(r'^\p{N}', unicode: true);

/// Column names from a file's header: the file is data, so a header never reaches SQL as it is.
/// Each becomes an identifier of letters, digits and `_` (anything else is `_`), never empty,
/// never starting with a digit, bounded, and unique within the table.
List<String> columnNamesOf(List<Object?> headers) {
  final used = <String>{};
  return [
    for (var i = 0; i < headers.length; i++)
      () {
        var name = '${headers[i] ?? ''}'
            .trim()
            .replaceAll(_notName, '_')
            .replaceAll(_edgeUnderscores, '');
        // At most 60 UTF-16 units, as the app's `.slice(0, 60)`.
        if (name.length > 60) name = name.substring(0, 60);
        if (name.isEmpty) name = 'column_${i + 1}';
        if (_startsWithDigit.hasMatch(name)) name = 'c_$name';
        var unique = name;
        for (var n = 2; used.contains(unique.toLowerCase()); n++) {
          unique = '${name}_$n';
        }
        used.add(unique.toLowerCase());
        return unique;
      }(),
  ];
}

/// The delimiter of a CSV, from its header row: what separates the fields OUTSIDE quotes.
String _sniffDelimiter(String text) {
  final count = {',': 0, ';': 0, '\t': 0};
  var quoted = false;
  for (var i = 0; i < text.length; i++) {
    final ch = text[i];
    if (ch == '"') {
      quoted = !quoted;
    } else if (!quoted && (ch == '\n' || ch == '\r')) {
      break;
    } else if (!quoted && count.containsKey(ch)) {
      count[ch] = count[ch]! + 1;
    }
  }
  return count['\t']! > count[',']! && count['\t']! >= count[';']!
      ? '\t'
      : count[';']! > count[',']!
      ? ';'
      : ',';
}

/// RFC 4180 rows: quoted fields, doubled quotes, line breaks inside quotes; stops at `maxRows`.
({List<List<String>> rows, int more}) parseDelimited(String text, String delimiter, int maxRows) {
  final rows = <List<String>>[];
  var more = 0;
  var row = <String>[];
  final field = StringBuffer();
  var quoted = false;
  var touched = false;
  void endRow() {
    row.add(field.toString());
    field.clear();
    if (touched || row.length > 1) {
      if (rows.length < maxRows) {
        rows.add(row);
      } else {
        more++;
      }
    }
    row = <String>[];
    touched = false;
  }

  final src = text.isNotEmpty && text.codeUnitAt(0) == 0xfeff ? text.substring(1) : text;
  for (var i = 0; i < src.length; i++) {
    final ch = src[i];
    if (quoted) {
      if (ch == '"') {
        if (i + 1 < src.length && src[i + 1] == '"') {
          field.write('"');
          i++;
        } else {
          quoted = false;
        }
      } else {
        field.write(ch);
      }
      continue;
    }
    if (ch == '"' && field.isEmpty) {
      quoted = true;
      touched = true;
    } else if (ch == delimiter) {
      row.add(field.toString());
      field.clear();
      touched = true;
    } else if (ch == '\n') {
      endRow();
    } else if (ch == '\r') {
      if (i + 1 >= src.length || src[i + 1] != '\n') endRow();
    } else {
      field.write(ch);
      touched = true;
    }
  }
  if (touched || field.isNotEmpty || row.isNotEmpty) endRow();
  return (rows: rows, more: more);
}

// A number as a person writes one in data: no leading zeros (a postcode stays text), bounded.
final _integer = RegExp(r'^-?(0|[1-9]\d{0,14})$');
final _real = RegExp(
  r'^-?(0|[1-9]\d{0,14})?\.\d{1,15}([eE][-+]?\d{1,3})?$|^-?[1-9]\d{0,14}[eE][-+]?\d{1,3}$',
);

bool _isWhole(num v) => v is int || (v.isFinite && v == v.truncateToDouble());

LoadedRows _typed(List<String> names, List<List<Object?>> cells, int skipped) {
  final types = [
    for (var c = 0; c < names.length; c++)
      () {
        String? type;
        for (final row in cells) {
          final v = c < row.length ? row[c] : null;
          if (v == null || v == '') continue;
          final kind = v is num
              ? (_isWhole(v) ? 'INTEGER' : 'REAL')
              : v is bool
              ? 'INTEGER'
              : _integer.hasMatch('$v')
              ? 'INTEGER'
              : _real.hasMatch('$v')
              ? 'REAL'
              : 'TEXT';
          if (kind == 'TEXT') return 'TEXT';
          type = type == 'REAL' || kind == 'REAL' ? 'REAL' : 'INTEGER';
        }
        return type ?? 'TEXT';
      }(),
  ];
  final rows = [
    for (final row in cells)
      [
        for (var c = 0; c < names.length; c++)
          () {
            final v = c < row.length ? row[c] : null;
            if (v == null || v == '') return null;
            if (v is bool) return v ? 1 : 0;
            if (types[c] == 'TEXT') return v is String ? v : _jsText(v);
            return v is num ? v : num.parse('$v');
          }(),
      ],
  ];
  return LoadedRows(
    [for (var c = 0; c < names.length; c++) (name: names[c], type: types[c])],
    rows,
    skipped,
  );
}

/// A number as JavaScript's `String(v)` writes it (3.0 is "3").
String _jsText(Object v) => v is double && _isWhole(v) && v.abs() < 1e21 ? '${v.toInt()}' : '$v';

Object? _cellOfJson(Object? v) =>
    v == null ? null : (v is String || v is num || v is bool ? v : jsonEncode(v));

/// The rows of a CSV / TSV / JSON / JSON Lines text, bounded: at most `maxLoadRows` rows and
/// `maxLoadColumns` columns (a wider file is refused). JSON is an array of objects (or an object
/// with one array of objects in it); nested values are kept as JSON text.
LoadedRows parseRows(String text, String format, [SqlLimits limits = SqlLimits.defaults]) {
  if (text.length > limits.maxLoadChars) {
    throw LoadError(
      'The file is ${text.length} characters; at most ${limits.maxLoadChars} can be loaded. Cut it down with run_js first.',
    );
  }
  if (format == 'csv' || format == 'tsv') {
    final delimiter = format == 'tsv' ? '\t' : _sniffDelimiter(text);
    final parsed = parseDelimited(text, delimiter, limits.maxLoadRows + 1);
    if (parsed.rows.isEmpty) throw LoadError('The file has no rows.');
    final header = parsed.rows.first;
    final body = parsed.rows.sublist(1);
    if (header.length > limits.maxLoadColumns) {
      throw LoadError(
        'The file has ${header.length} columns; the limit is ${limits.maxLoadColumns}.',
      );
    }
    return _typed(columnNamesOf(header), body, parsed.more);
  }
  List<Object?> items;
  if (format == 'jsonl') {
    items = [];
    for (final line in text.split(RegExp(r'\r?\n'))) {
      if (line.trim().isEmpty) continue;
      try {
        items.add(jsonDecode(line));
      } catch (_) {
        throw LoadError('Line ${items.length + 1} is not JSON.');
      }
    }
  } else {
    Object? parsed;
    try {
      parsed = jsonDecode(text);
    } catch (_) {
      throw LoadError('The file is not valid JSON.');
    }
    if (parsed is Map) {
      final arrays = parsed.values.whereType<List<Object?>>().toList();
      if (arrays.length == 1) parsed = arrays.first;
    }
    if (parsed is! List) {
      throw LoadError('The JSON must be an array of objects (one object per row).');
    }
    items = parsed;
  }
  final objects = items.whereType<Map<Object?, Object?>>().toList();
  if (objects.isEmpty) throw LoadError('The file has no rows (objects).');
  final kept = objects.take(limits.maxLoadRows).toList();
  final keys = <String>[];
  final seen = <String>{};
  for (final o in kept) {
    for (final k in o.keys) {
      final key = '$k';
      if (seen.add(key)) {
        keys.add(key);
        if (keys.length > limits.maxLoadColumns) {
          throw LoadError('The rows have more than ${limits.maxLoadColumns} different keys.');
        }
      }
    }
  }
  return _typed(columnNamesOf(keys), [
    for (final o in kept) [for (final k in keys) _cellOfJson(o[k])],
  ], objects.length - kept.length);
}
