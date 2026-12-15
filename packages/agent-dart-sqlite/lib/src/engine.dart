// One in-memory database and the three operations of the SQL tools: the browser app's
// `createSqlEngine` (apps/app/src/tools/sql/engine.ts), sentence for sentence, on the native
// SQLite of src/dudko_sqlite.c. Its bounds are the engine's own: the authorizer, the limits and
// the deadline are set in C when the database is opened (`dsq_open`), the text checks
// (`sqlRefusal`) come first, and every row is bounded as it arrives (`RowCollector`).

import 'dart:convert';
import 'dart:ffi';

import 'package:ffi/ffi.dart';

import 'cap.dart';
import 'guard.dart';
import 'limits.dart';
import 'load.dart';
import 'native.dart';

final _finalizer = NativeFinalizer(dsqFinalizer);

/// The number of databases of this library open in this process (all isolates): an engine
/// closes its own, and one whose isolate was killed is closed by a finalizer once its objects
/// are collected.
int liveSqlDatabases() => dsq_live();

/// The call ran out of its time: the deadline stopped the statement. The isolate answers it as
/// `timeout`, and the session ends the database with it, as the app's worker is terminated.
class SqlInterrupted implements Exception {
  const SqlInterrupted();
}

/// SQLite could not open a database.
class SqlOpenError implements Exception {
  const SqlOpenError();
  @override
  String toString() => 'SQLite could not open a database';
}

Pointer<Utf8> _utf8(String s, [Pointer<Int32>? len]) {
  final bytes = utf8.encode(s);
  final p = malloc<Uint8>(bytes.length + 1);
  final view = p.asTypedList(bytes.length + 1);
  view.setAll(0, bytes);
  view[bytes.length] = 0;
  len?.value = bytes.length;
  return p.cast();
}

class _Failure implements Exception {
  _Failure(this.text);
  final String text;
}

String _quoteName(String name) => '"${name.replaceAll('"', '""')}"';

/// SQLite's message, "not authorized" said as what it is (the app's `sqlErrorText`).
String sqlErrorText(String text, SqlLimits limits) {
  if (RegExp('not authorized', caseSensitive: false).hasMatch(text)) {
    return 'Not allowed here: this database refuses ATTACH/DETACH, temporary tables, load_extension and pragmas that change its settings or size.';
  }
  if (RegExp('out of memory', caseSensitive: false).hasMatch(text)) {
    return 'Out of memory: the task\'s SQLite may use ${(limits.maxHeapBytes / 1048576).round()} MB in all. Work on less data at once, or aggregate.';
  }
  return text;
}

const _maxSafe = 9007199254740991;

/// One in-memory database with its bounds, and `run`, `tables`, `load`.
class SqlEngine implements Finalizable {
  SqlEngine._(this._h, this.limits, this._textChecks) {
    _finalizer.attach(this, _h.cast(), detach: this);
  }

  /// Opens the database. [guards] and [textChecks] are the tests' switches: the engine the
  /// tools use has every guard on (the default); a test turns one layer off to see the next hold.
  factory SqlEngine.open([
    SqlLimits limits = SqlLimits.defaults,
    int guards = dsqAll,
    bool textChecks = true,
  ]) {
    final h = dsq_open(limits.maxDatabaseBytes, limits.maxValueBytes, limits.maxHeapBytes, guards);
    if (h == nullptr) throw const SqlOpenError();
    return SqlEngine._(h, limits, textChecks);
  }

  final Pointer<DsqHandle> _h;
  final SqlLimits limits;
  final bool _textChecks;
  final _stmtOut = calloc<Pointer<DsqStmt>>();
  final _len = calloc<Int32>();
  var _closed = false;

  void close() {
    if (_closed) return;
    _closed = true;
    _finalizer.detach(this);
    dsq_close(_h);
    calloc.free(_stmtOut);
    calloc.free(_len);
  }

  /// The call's time: statements past it are stopped by the engine itself.
  T timed<T>(T Function() fn) {
    dsq_arm(_h, limits.timeoutMs * 1000);
    try {
      return fn();
    } finally {
      dsq_disarm(_h);
    }
  }

  String _error() {
    if (dsq_interrupted(_h) != 0) throw const SqlInterrupted();
    return sqlErrorText(dsq_errmsg(_h).toDartString(), limits);
  }

  bool _complete(String text) {
    final p = _utf8(text);
    try {
      return dsq_complete(p) != 0;
    } finally {
      malloc.free(p);
    }
  }

  Pointer<DsqStmt> _prepare(String sql) {
    final p = _utf8(sql, _len);
    try {
      final rc = dsq_prepare(_h, p, _len.value, _stmtOut);
      if (rc != sqliteOk) throw _Failure(_error());
      return _stmtOut.value;
    } finally {
      malloc.free(p);
    }
  }

  void _exec(String sql) {
    final p = _utf8(sql);
    try {
      if (dsq_exec(_h, p) != sqliteOk) throw _Failure(_error());
    } finally {
      malloc.free(p);
    }
  }

  /// One step: true for a row, false when done; a failure throws its sentence.
  bool _step(Pointer<DsqStmt> s) {
    final rc = dsq_step(s);
    if (rc == sqliteRow) return true;
    if (rc == sqliteDone) return false;
    throw _Failure(_error());
  }

  Object? _cell(Pointer<DsqStmt> s, int i) => switch (dsq_column_type(s, i)) {
    sqliteInteger => () {
      final v = dsq_column_int64(s, i);
      return v <= _maxSafe && v >= -_maxSafe ? v : v.toString();
    }(),
    sqliteFloat => dsq_column_double(s, i),
    sqliteText => () {
      final p = dsq_column_text(s, i);
      final n = dsq_column_bytes(s, i);
      return n == 0 ? '' : utf8.decode(p.asTypedList(n), allowMalformed: true);
    }(),
    // A blob is described, never read: its size is all the model gets.
    sqliteBlob => '<blob, ${dsq_column_bytes(s, i)} bytes>',
    _ => null,
  };

  List<Object?> _row(Pointer<DsqStmt> s, int columns) => [
    for (var i = 0; i < columns; i++) _cell(s, i),
  ];

  void _bindOne(Pointer<DsqStmt> s, int index, Object? v) {
    int rc;
    if (v == null) {
      rc = dsq_bind_null(s, index);
    } else if (v is bool) {
      rc = dsq_bind_int64(s, index, v ? 1 : 0);
    } else if (v is int) {
      rc = dsq_bind_int64(s, index, v);
    } else if (v is double) {
      // A whole number is an integer, as JavaScript's `Number.isInteger` binds it.
      rc = v.isFinite && v == v.truncateToDouble() && v.abs() <= 9.2e18
          ? dsq_bind_int64(s, index, v.toInt())
          : dsq_bind_double(s, index, v);
    } else if (v is String) {
      final p = _utf8(v, _len);
      try {
        rc = dsq_bind_text(s, index, p, _len.value);
      } finally {
        malloc.free(p);
      }
    } else {
      throw _Failure('Unsupported bind() argument type: ${v.runtimeType}');
    }
    if (rc != sqliteOk) throw _Failure(_error());
  }

  /// Parameters as sqlite-wasm's `Stmt.bind` takes them: a list by position, a map by name (the
  /// `:` prefix added to a bare name, as the app's `bindable`).
  void _bind(Pointer<DsqStmt> s, Object params) {
    final count = dsq_bind_parameter_count(s);
    if (params is List) {
      for (var i = 0; i < params.length; i++) {
        if (i + 1 > count) throw _Failure('Bind index ${i + 1} is out of range.');
        _bindOne(s, i + 1, params[i]);
      }
    } else if (params is Map) {
      for (final e in params.entries) {
        final key = '${e.key}';
        final name = RegExp(r'^[:@$]').hasMatch(key) ? key : ':$key';
        final p = _utf8(name);
        final int index;
        try {
          index = dsq_bind_parameter_index(s, p);
        } finally {
          malloc.free(p);
        }
        if (index == 0) throw _Failure('Invalid bind() parameter name: $name');
        _bindOne(s, index, e.value);
      }
    }
  }

  /// Runs one or more statements; returns the last SELECT's rows (bounded) and the writes'
  /// changes, or `{ok: false, error, statement?}`. Throws [SqlInterrupted] past the deadline.
  Map<String, Object?> run(String sql, [Object? params]) {
    if (_textChecks) {
      final refused = sqlRefusal(sql, limits);
      if (refused != null) return {'ok': false, 'error': refused};
    }
    final statements = splitStatements(sql, _complete);
    if (statements.isEmpty) return {'ok': false, 'error': 'There is no SQL statement to run.'};
    var changes = 0;
    var bound = params == null;
    Map<String, Object?>? last;
    for (var n = 0; n < statements.length; n++) {
      Pointer<DsqStmt> stmt = nullptr;
      try {
        stmt = _prepare(statements[n]);
        if (stmt == nullptr) continue;
        // Parameters go to the first statement that has any, as in SQLite's own exec().
        if (!bound && dsq_bind_parameter_count(stmt) > 0) {
          _bind(stmt, params!);
          bound = true;
        }
        final columnCount = dsq_column_count(stmt);
        if (columnCount > 0) {
          final columns = [
            for (var i = 0; i < columnCount; i++) dsq_column_name(stmt, i).toDartString(),
          ];
          // Bounded as each row arrives: cells cut, rows past the budget only counted.
          final rows = RowCollector(limits);
          var count = 0;
          while (count < limits.maxCountedRows && _step(stmt)) {
            // A row past the budget is counted without being read.
            rows.add(rows.full ? const [] : _row(stmt, columnCount));
            count++;
          }
          last = capRows(columns, rows.rows, count, limits, rows.cut);
        } else {
          while (_step(stmt)) {
            // a write: run it to the end
          }
          changes += dsq_changes(_h);
        }
      } on _Failure catch (e) {
        return {'ok': false, 'error': e.text, if (statements.length > 1) 'statement': n + 1};
      } finally {
        if (stmt != nullptr) dsq_finalize_stmt(stmt);
      }
    }
    return {'ok': true, 'statements': statements.length, 'changes': changes, ...?last};
  }

  /// The tables and views: columns (name, type, primary key, not null) and their row counts.
  List<Map<String, Object?>> tables() {
    final list = <(String, String)>[];
    final stmt = _prepare(
      "SELECT name, type FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
    );
    try {
      while (_step(stmt) && list.length < limits.maxTables) {
        final row = _row(stmt, 2);
        list.add(('${row[0]}', '${row[1]}'));
      }
    } on _Failure catch (e) {
      throw StateError(e.text);
    } finally {
      dsq_finalize_stmt(stmt);
    }
    return [
      for (final (name, type) in list)
        () {
          final columns = <Map<String, Object?>>[];
          final info = _prepare('PRAGMA table_info(${_quoteName(name)})');
          try {
            while (_step(info)) {
              final r = _row(info, 6);
              final colType = '${r[2] ?? ''}';
              columns.add({
                'name': '${r[1]}',
                'type': colType.isEmpty ? 'ANY' : colType,
                'primaryKey': (r[5] as int? ?? 0) > 0,
                'notNull': r[3] == 1,
              });
            }
          } on _Failure catch (e) {
            throw StateError(e.text);
          } finally {
            dsq_finalize_stmt(info);
          }
          var rows = 0;
          final count = _prepare('SELECT count(*) FROM ${_quoteName(name)}');
          try {
            if (_step(count)) rows = dsq_column_int64(count, 0);
          } on _Failure catch (e) {
            throw StateError(e.text);
          } finally {
            dsq_finalize_stmt(count);
          }
          return {'name': name, 'type': type, 'columns': columns, 'rows': rows};
        }(),
    ];
  }

  /// A table from a file's text (CSV / TSV / JSON / JSON Lines). All or nothing: a failure (the
  /// size cap, a name taken) leaves no half-made table.
  Map<String, Object?> load({
    required String table,
    required String format,
    required String text,
    bool replace = false,
  }) {
    String name;
    LoadedRows data;
    try {
      name = tableNameOf(table);
      data = parseRows(text, format, limits);
    } on LoadError catch (e) {
      return {'ok': false, 'error': e.message};
    }
    final columns = data.columns.map((c) => '${_quoteName(c.name)} ${c.type}').join(', ');
    Pointer<DsqStmt> stmt = nullptr;
    try {
      _exec('BEGIN');
      if (replace) _exec('DROP TABLE IF EXISTS ${_quoteName(name)}');
      _exec('CREATE TABLE ${_quoteName(name)} ($columns)');
      stmt = _prepare(
        'INSERT INTO ${_quoteName(name)} VALUES (${data.columns.map((_) => '?').join(', ')})',
      );
      for (final row in data.rows) {
        for (var i = 0; i < row.length; i++) {
          _bindOne(stmt, i + 1, row[i]);
        }
        _step(stmt);
        dsq_reset(stmt);
      }
      dsq_finalize_stmt(stmt);
      stmt = nullptr;
      _exec('COMMIT');
    } on _Failure catch (e) {
      if (stmt != nullptr) dsq_finalize_stmt(stmt);
      try {
        _exec('ROLLBACK');
      } on _Failure {
        // no transaction left to roll back
      }
      final text = e.text;
      return {
        'ok': false,
        'error': RegExp('already exists', caseSensitive: false).hasMatch(text)
            ? 'The table $name exists already: pass replace: true to load over it, or pick another name.'
            : RegExp('full', caseSensitive: false).hasMatch(text)
            ? 'The file does not fit: the task\'s database is capped at ${(limits.maxDatabaseBytes / 1048576).round()} MB. Nothing was loaded.'
            : text,
      };
    }
    return {
      'ok': true,
      'table': name,
      'columns': [
        for (final c in data.columns) {'name': c.name, 'type': c.type},
      ],
      'rows': data.rows.length,
      if (data.skipped > 0) 'skippedRows': data.skipped,
    };
  }
}
