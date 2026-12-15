// The text checks before SQL reaches the engine and the split into statements: the browser app's
// `guard.ts` (apps/app/src/tools/sql/guard.ts), sentence for sentence.

import 'limits.dart';

/// The SQL with every string literal, quoted identifier and comment blanked out: what is left is
/// keywords, names and numbers, so a check cannot be fooled by `'attach'` in a string, nor
/// dodged by a comment. One pass over the text, the way SQLite's tokenizer reads it.
String sqlCode(String sql) {
  final out = StringBuffer();
  var i = 0;
  while (i < sql.length) {
    final c = sql[i];
    final next = i + 1 < sql.length ? sql[i + 1] : '';
    if (c == '-' && next == '-') {
      final end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
      out.write(' ');
    } else if (c == '/' && next == '*') {
      final end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
      out.write(' ');
    } else if (c == "'" || c == '"' || c == '`' || c == '[') {
      final close = c == '[' ? ']' : c;
      var j = i + 1;
      for (; j < sql.length; j++) {
        if (sql[j] == close) {
          // A doubled quote is a quote inside the literal ('it''s'), not its end.
          if (close != ']' && j + 1 < sql.length && sql[j + 1] == close) {
            j++;
          } else {
            break;
          }
        }
      }
      i = j + 1;
      out.write(' ');
    } else {
      out.write(c);
      i++;
    }
  }
  return out.toString();
}

final _attach = RegExp(r'\b(ATTACH|DETACH)\b');
final _loadExtension = RegExp(r'\bLOAD_EXTENSION\s*\(');
final _sizePragmaCode = RegExp(r'\bPRAGMA\s+(?:\w+\s*\.\s*)?(MAX_PAGE_COUNT|PAGE_SIZE)\s*(=|\()');
const _quoted = r'''["'`\[]?''';
const _unquoted = r'''["'`\]]?''';
final _sizePragmaRaw = RegExp(
  '\\bPRAGMA\\s+(?:$_quoted\\w+$_unquoted\\s*\\.\\s*)?$_quoted(MAX_PAGE_COUNT|PAGE_SIZE)$_unquoted\\s*(=|\\()',
  caseSensitive: false,
);
final _vacuumInto = RegExp(r'\bVACUUM\b[^;]*\bINTO\b');

/// Why the SQL is refused before it reaches the engine, or null. Cheap text checks with a reason
/// the model can act on; the engine's own bounds (`max_page_count`, the length limit, the time
/// limit) hold whatever passes.
String? sqlRefusal(String sql, [SqlLimits limits = SqlLimits.defaults]) {
  if (sql.length > limits.maxSqlChars) {
    return 'The SQL is longer than ${limits.maxSqlChars} characters. Insert the data in several smaller calls.';
  }
  final code = sqlCode(sql).toUpperCase();
  if (_attach.hasMatch(code)) {
    return 'ATTACH and DETACH are not available: each task has one in-memory database, with a size cap.';
  }
  if (_loadExtension.hasMatch(code)) {
    return 'load_extension is not available: this SQLite has no extensions.';
  }
  // On the raw text too: a quoted name ("max_page_count", [page_size]) is blanked in `code`.
  // The engine's authorizer refuses every such write whatever its spelling; this is the reason.
  if (_sizePragmaCode.hasMatch(code) || _sizePragmaRaw.hasMatch(sql)) {
    return 'This PRAGMA would change the size cap of the database, which is fixed.';
  }
  if (_vacuumInto.hasMatch(code)) {
    return 'VACUUM INTO writes another database file, which is not available.';
  }
  return null;
}

/// Split SQL into statements: a `;` ends one only where SQLite says the text so far is complete
/// (`sqlite3_complete`, which knows strings, comments and trigger bodies). Blank pieces are
/// dropped.
List<String> splitStatements(String sql, bool Function(String text) isComplete) {
  final out = <String>[];
  var start = 0;
  for (var i = sql.indexOf(';'); i >= 0; i = sql.indexOf(';', i + 1)) {
    final piece = sql.substring(start, i + 1);
    if (isComplete(piece)) {
      if (sqlCode(piece).replaceAll(';', '').trim().isNotEmpty) out.add(piece.trim());
      start = i + 1;
    }
  }
  final tail = sql.substring(start);
  if (sqlCode(tail).trim().isNotEmpty) out.add(tail.trim());
  return out;
}
