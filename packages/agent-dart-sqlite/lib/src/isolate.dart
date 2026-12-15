// The VM's worker: an isolate that holds one task's database (the app's `sql.worker.ts`, on the
// native engine). It opens the database, says `ready`, and answers each request in turn. The
// session kills it at its time limit; before that the engine's own deadline (a progress handler
// in C) has stopped the statement, and the isolate says `timeout`. Nothing calls into Dart from
// native code, so the kill is safe at any moment.

import 'dart:async';
import 'dart:isolate';

import 'engine.dart';
import 'limits.dart';
import 'session.dart';

/// `createSqlTools(worker: sqliteIsolateWorker())` on the VM: a fresh isolate per task.
SqlWorkerPort Function() sqliteIsolateWorker([SqlLimits limits = SqlLimits.defaults]) =>
    () => _IsolatePort(limits);

class _IsolatePort implements SqlWorkerPort {
  _IsolatePort(SqlLimits limits) {
    _spawn = Isolate.spawn(
      _serve,
      (_inbox.sendPort, limits.toJson()),
      errorsAreFatal: true,
      onExit: _exit.sendPort,
      onError: _errors.sendPort,
      debugName: 'sqlite',
    );
    _spawn.then((isolate) {
      if (_terminated) isolate.kill(priority: Isolate.immediate);
      _isolate = isolate;
    }, onError: (Object _) => _fail());
    _inbox.listen((Object? msg) {
      if (msg is SendPort) {
        _send = msg;
        for (final m in _queue) {
          msg.send(m);
        }
        _queue.clear();
      } else if (msg is Map) {
        _onMessage?.call(msg);
      }
    });
    _exit.listen((_) => _fail());
    _errors.listen((_) => _fail());
  }

  late final Future<Isolate> _spawn;
  final _inbox = ReceivePort();
  final _exit = ReceivePort();
  final _errors = ReceivePort();
  Isolate? _isolate;
  SendPort? _send;
  final _queue = <Map<String, Object?>>[];
  var _terminated = false;
  void Function(Map<Object?, Object?>)? _onMessage;
  void Function()? _onError;

  void _fail() {
    if (_terminated) return;
    final onError = _onError;
    _close();
    onError?.call();
  }

  void _close() {
    _terminated = true;
    _inbox.close();
    _exit.close();
    _errors.close();
  }

  @override
  void post(Map<String, Object?> message) {
    if (_terminated) return;
    final send = _send;
    if (send == null) {
      _queue.add(message);
    } else {
      send.send(message);
    }
  }

  @override
  void listen(void Function(Map<Object?, Object?>) onMessage, void Function() onError) {
    _onMessage = onMessage;
    _onError = onError;
  }

  @override
  void terminate() {
    if (_terminated) return;
    _close();
    _isolate?.kill(priority: Isolate.immediate);
  }
}

/// The isolate's side.
void _serve((SendPort, Map<String, int>) args) {
  final (out, limitsJson) = args;
  final inbox = ReceivePort();
  out.send(inbox.sendPort);
  final limits = SqlLimits.fromJson(limitsJson);
  final SqlEngine engine;
  try {
    engine = SqlEngine.open(limits);
  } catch (e) {
    out.send({'id': 0, 'op': 'error', 'error': '$e'});
    return;
  }
  out.send({'id': 0, 'op': 'ready'});
  inbox.listen((Object? raw) {
    if (raw is! Map) return;
    final id = raw['id'];
    try {
      final Map<String, Object?> answer = engine.timed(() {
        switch (raw['op']) {
          case 'run':
            final sql = raw['sql'];
            return {
              'id': id,
              'op': 'run',
              'result': engine.run(sql is String ? sql : '', raw['params']),
            };
          case 'load':
            return {
              'id': id,
              'op': 'load',
              'result': engine.load(
                table: '${raw['table']}',
                format: '${raw['format']}',
                text: '${raw['text']}',
                replace: raw['replace'] == true,
              ),
            };
          default:
            return {'id': id, 'op': 'tables', 'tables': engine.tables()};
        }
      });
      out.send(answer);
    } on SqlInterrupted {
      out.send({'id': id, 'op': 'timeout'});
    } catch (e) {
      out.send({'id': id, 'op': 'error', 'error': e is StateError ? e.message : '$e'});
    }
  });
}
