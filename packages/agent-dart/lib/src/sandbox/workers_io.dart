// The VM's worker: an isolate per run that serves the sandbox protocol (`serveSandbox`) with an
// engine the host supplies, and is killed at the run's limit - the hard stop the browser core
// gets from `Worker.terminate()`. The engine is the host's (this package has none): any
// [SandboxGuest] - an FFI binding of QuickJS, a JavaScript interpreter in Dart - built by
// [loadEngine] INSIDE the isolate. An engine that blocks in native code cannot be killed by
// `Isolate.kill` until it returns to Dart: such an engine must stop itself (QuickJS's interrupt
// handler), as the browser core's does.

import 'dart:async';
import 'dart:isolate';

import 'engine.dart';

SandboxPort Function() sandboxWebWorker(String url, {bool module = true}) =>
    throw UnsupportedError('sandboxWebWorker: Web Workers exist only on the web');

/// A fresh isolate per run, serving the sandbox protocol with the engine [loadEngine] builds.
/// [loadEngine] crosses into the isolate: a top-level or static function, or a closure over
/// sendable values only.
SandboxPort Function() sandboxIsolateWorker(Future<SandboxGuest> Function() loadEngine) =>
    () => _IsolatePort(loadEngine);

void _serve((SendPort, Future<SandboxGuest> Function()) a) {
  final inbox = ReceivePort();
  a.$1.send(inbox.sendPort);
  serveSandbox(_ChildPort(a.$1, inbox), a.$2);
}

class _ChildPort extends SandboxPort {
  _ChildPort(this._to, this._inbox);
  final SendPort _to;
  final ReceivePort _inbox;
  @override
  void post(Object? message) => _to.send(message);
  @override
  void listen(void Function(Object? message) onMessage, [void Function(String reason)? onClose]) =>
      _inbox.listen(onMessage);
}

class _IsolatePort extends SandboxPort {
  _IsolatePort(Future<SandboxGuest> Function() loadEngine) {
    Isolate.spawn(
      _serve,
      (_inbox.sendPort, loadEngine),
      onExit: _exit.sendPort,
      onError: _errors.sendPort,
      debugName: 'run_js',
    ).then((isolate) {
      _isolate = isolate;
      if (_dead) isolate.kill(priority: Isolate.immediate);
    }, onError: (Object err) => _closed('the isolate could not start: $err'));
  }

  final _inbox = ReceivePort();
  final _exit = ReceivePort();
  final _errors = ReceivePort();
  final _queue = <Object?>[];
  Isolate? _isolate;
  SendPort? _to;
  bool _dead = false;
  void Function(Object? message)? _onMessage;
  void Function(String reason)? _onClose;

  void _closed(String reason) {
    if (_dead) return;
    final onClose = _onClose;
    terminate();
    onClose?.call(reason);
  }

  @override
  void post(Object? message) {
    if (_dead) return;
    final to = _to;
    if (to == null) {
      _queue.add(message);
    } else {
      to.send(message);
    }
  }

  @override
  void listen(void Function(Object? message) onMessage, [void Function(String reason)? onClose]) {
    _onMessage = onMessage;
    _onClose = onClose;
    _inbox.listen((m) {
      if (_dead) return;
      if (m is SendPort) {
        _to = m;
        for (final q in _queue) {
          m.send(q);
        }
        _queue.clear();
      } else {
        _onMessage?.call(m);
      }
    });
    _exit.listen((_) => _closed('the isolate exited'));
    _errors.listen((e) => _closed(e is List && e.isNotEmpty ? '${e.first}' : 'the isolate failed'));
  }

  @override
  void terminate() {
    if (_dead) return;
    _dead = true;
    _isolate?.kill(priority: Isolate.immediate);
    _inbox.close();
    _exit.close();
    _errors.close();
  }
}
