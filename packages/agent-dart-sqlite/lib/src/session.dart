// One task's database behind a worker: the browser app's `SqlSession` / `SqlSessions`
// (apps/app/src/tools/sql/client.ts), sentence for sentence. Platform-neutral: the worker is a
// seam ([SqlWorkerPort]) - an isolate on the VM (`sqliteIsolateWorker`), a Web Worker running
// the app's own SQL worker on the web (the demo's). Both speak the app's protocol
// (apps/app/src/tools/sql/protocol.ts): `{id, op: 'run' | 'tables' | 'load', ...}` in,
// `{id: 0, op: 'ready'}`, `{id, op, result | tables}` or `{id, op: 'error', error}` out - and on
// the VM `{id, op: 'timeout'}` when the engine's own deadline stopped the call.

import 'dart:async';

import 'limits.dart';

/// The worker of one task's database: messages in and out, and a way to end it at once.
abstract interface class SqlWorkerPort {
  /// Sends a request (a JSON-shaped map).
  void post(Map<String, Object?> message);

  /// [onMessage] gets every answer; [onError] once if the worker fails (its script, its isolate).
  void listen(void Function(Map<Object?, Object?> message) onMessage, void Function() onError);

  /// Ends the worker and its database now (an isolate's kill, a Web Worker's terminate).
  void terminate();
}

/// Said to the model when a call ran out of time: the worker was stopped, and the tables with it.
String sqlTimeoutError([SqlLimits limits = SqlLimits.defaults]) =>
    'The SQL ran longer than ${_seconds(limits.timeoutMs)} s, so it was stopped, and this task\'s database was lost with it: create the tables again before the next query, and make the query cheaper (filter, aggregate, add an index).';

String _seconds(int ms) => ms % 1000 == 0 ? '${ms ~/ 1000}' : '${ms / 1000}';

const sqlCrashError =
    "SQLite stopped (it ran out of memory or failed to start), and this task's database was lost with it.";

class _Pending {
  _Pending(this.resolve, this.timer);
  final void Function(Map<Object?, Object?> response) resolve;
  final Timer timer;
}

/// One task's database: a worker made on first use. A call that does not answer in `timeoutMs`
/// terminates the worker - a query cannot be interrupted any other way on the web, and on the VM
/// the engine's own deadline answers first - and the next call starts an empty database.
class SqlSession {
  SqlSession(this._makeWorker, [this.limits = SqlLimits.defaults]);

  final SqlWorkerPort Function() _makeWorker;
  final SqlLimits limits;
  SqlWorkerPort? _worker;
  Future<void>? _ready;
  final _pending = <int, _Pending>{};
  var _nextId = 1;

  Future<void> _start() {
    final started = _ready;
    if (started != null) return started;
    final worker = _makeWorker();
    _worker = worker;
    final ready = Completer<void>();
    final timer = Timer(Duration(milliseconds: limits.startTimeoutMs), () {
      stop();
      if (!ready.isCompleted) ready.completeError(StateError(sqlCrashError));
    });
    worker.listen(
      (msg) {
        if (!identical(_worker, worker)) return;
        if (msg['id'] == 0) {
          timer.cancel();
          if (msg['op'] == 'ready') {
            if (!ready.isCompleted) ready.complete();
          } else {
            stop();
            if (!ready.isCompleted) ready.completeError(StateError(sqlCrashError));
          }
          return;
        }
        final id = msg['id'];
        final p = id is int ? _pending.remove(id) : null;
        if (p == null) return;
        p.timer.cancel();
        if (msg['op'] == 'timeout') {
          // The engine's own deadline stopped the call: the database goes with it, as the app's.
          stop();
          p.resolve({'id': id, 'op': 'error', 'error': sqlTimeoutError(limits)});
          return;
        }
        p.resolve(msg);
      },
      () {
        if (!identical(_worker, worker)) return;
        timer.cancel();
        stop(sqlCrashError);
        if (!ready.isCompleted) ready.completeError(StateError(sqlCrashError));
      },
    );
    return _ready = ready.future;
  }

  Future<Map<Object?, Object?>> _call(Map<String, Object?> req) async {
    await _start();
    final id = _nextId++;
    final done = Completer<Map<Object?, Object?>>();
    final timer = Timer(Duration(milliseconds: limits.timeoutMs), () {
      _pending.remove(id);
      stop();
      if (!done.isCompleted) {
        done.complete({'id': id, 'op': 'error', 'error': sqlTimeoutError(limits)});
      }
    });
    _pending[id] = _Pending((r) {
      if (!done.isCompleted) done.complete(r);
    }, timer);
    _worker!.post({...req, 'id': id});
    return done.future;
  }

  static String _errorOf(Object e) => e is StateError ? e.message : '$e';

  static String _unexpected(Map<Object?, Object?> res) =>
      res['op'] == 'error' ? '${res['error']}' : 'unexpected answer';

  /// `run_sql`: the result as the engine gives it, or `{ok: false, error}`.
  Future<Map<String, Object?>> run(String sql, [Object? params]) async {
    try {
      final res = await _call({'op': 'run', 'sql': sql, 'params': ?params});
      final result = res['result'];
      return res['op'] == 'run' && result is Map
          ? result.cast<String, Object?>()
          : {'ok': false, 'error': _unexpected(res)};
    } catch (e) {
      return {'ok': false, 'error': _errorOf(e)};
    }
  }

  /// `sql_tables`: the tables, or `{error}`.
  Future<Object> tables() async {
    try {
      final res = await _call({'op': 'tables'});
      final tables = res['tables'];
      return res['op'] == 'tables' && tables is List ? tables : {'error': _unexpected(res)};
    } catch (e) {
      return {'error': _errorOf(e)};
    }
  }

  /// `sql_load_file`: the table made, or `{ok: false, error}`.
  Future<Map<String, Object?>> load({
    required String table,
    required String format,
    required String text,
    required bool replace,
  }) async {
    try {
      final res = await _call({
        'op': 'load',
        'table': table,
        'format': format,
        'text': text,
        'replace': replace,
      });
      final result = res['result'];
      return res['op'] == 'load' && result is Map
          ? result.cast<String, Object?>()
          : {'ok': false, 'error': _unexpected(res)};
    } catch (e) {
      return {'ok': false, 'error': _errorOf(e)};
    }
  }

  /// Ends the database: the worker is terminated, every waiting call answered with [reason].
  void stop([String reason = sqlCrashError]) {
    _worker?.terminate();
    _worker = null;
    _ready = null;
    for (final e in _pending.entries) {
      e.value.timer.cancel();
      e.value.resolve({'id': e.key, 'op': 'error', 'error': reason});
    }
    _pending.clear();
  }
}

/// The databases of the runs going on: one per run id, ended when the run ends ([close]).
class SqlSessions {
  SqlSessions(this._makeWorker, [this.limits = SqlLimits.defaults]);
  final SqlWorkerPort Function() _makeWorker;
  final SqlLimits limits;
  final _sessions = <String, SqlSession>{};

  SqlSession of(String runId) =>
      _sessions.putIfAbsent(runId, () => SqlSession(_makeWorker, limits));

  /// Ends the database of one run; the others stay.
  void close(String runId) => _sessions.remove(runId)?.stop('The task ended.');

  void closeAll() {
    for (final runId in [..._sessions.keys]) {
      close(runId);
    }
  }

  int get size => _sessions.length;
}
