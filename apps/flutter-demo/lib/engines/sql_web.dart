// On the web: the browser app's own SQL worker (apps/app/src/tools/sql/sql.worker.ts: its engine,
// guards and limits on @sqlite.org/sqlite-wasm), bundled into web/sqlite/ by tool/sql_worker.mjs
// and started as a module Web Worker. A query that runs too long is stopped by terminating it.
// `dart:js_interop` only.
import 'dart:js_interop';

import 'package:dudko_agent_sqlite/sql_tools.dart';

import 'sql_licences.dart';

/// Where the build puts the worker, relative to the page (the base href).
const sqlWorkerUrl = 'sqlite/sql-worker.js';

/// A worker per run's database.
SqlWorkerPort Function() sqlWorker() =>
    () => WebSqlWorker(sqlWorkerUrl);

/// SQLite's notice and sqlite-wasm's licence in the app's licences.
void registerSqlEngineLicences() =>
    registerSqlLicences(wasmLicenceUrl: 'sqlite/sqlite-wasm-LICENSE.md');

@JS('Worker')
extension type _Worker._(JSObject _) implements JSObject {
  external factory _Worker(JSString url, JSObject options);
  external void postMessage(JSAny? message);
  external void terminate();
  external void addEventListener(JSString type, JSFunction listener);
}

extension type _MessageEvent._(JSObject _) implements JSObject {
  external JSAny? get data;
}

@JS('Object')
extension type _Options._(JSObject _) implements JSObject {
  external factory _Options();
  external set type(JSString value);
}

/// A JS number that is a whole number within 2^53 is an `int` (dart2wasm reads every JS number as
/// a double): `42`, not `42.0`, as the app's JSON says it.
Object? _ints(Object? v) => switch (v) {
  final double d when d.isFinite && d == d.truncateToDouble() && d.abs() <= 9007199254740991 =>
    d.toInt(),
  final Map<Object?, Object?> m => {for (final e in m.entries) e.key: _ints(e.value)},
  final List<Object?> l => [for (final x in l) _ints(x)],
  _ => v,
};

/// The app's SQL worker as a [SqlWorkerPort].
class WebSqlWorker implements SqlWorkerPort {
  WebSqlWorker(String url) : _worker = _Worker(url.toJS, _Options()..type = 'module'.toJS);
  final _Worker _worker;
  var _done = false;

  @override
  void post(Map<String, Object?> message) {
    if (!_done) _worker.postMessage(message.jsify());
  }

  @override
  void listen(void Function(Map<Object?, Object?> message) onMessage, void Function() onError) {
    _worker.addEventListener(
      'message'.toJS,
      ((JSObject event) {
        final data = _ints((event as _MessageEvent).data.dartify());
        if (data is Map<Object?, Object?>) onMessage(data);
      }).toJS,
    );
    void failed(JSObject _) {
      if (!_done) onError();
    }

    _worker.addEventListener('error'.toJS, failed.toJS);
    _worker.addEventListener('messageerror'.toJS, failed.toJS);
  }

  @override
  void terminate() {
    _done = true;
    _worker.terminate();
  }
}
