// The VM's worker for a subagent: an isolate per task that serves `serveSubagentWorker` - the
// child's agent, its model calls and its own tools off the parent's isolate; the parent's host
// tools proxied back over the port and run there, behind the parent's consent gate. Killed when
// the task ends (it is single-use) - a stop, a timeout, the answer.

import 'dart:isolate';

import '../tools/tool.dart';
import 'protocol.dart';
import 'worker.dart';

/// A fresh isolate per task. [resolveModel] and [tools] cross into the isolate: top-level or
/// static functions, or closures over sendable values only.
SubagentWorkerPort Function() subagentIsolateWorker({
  SubagentModelResolver? resolveModel,
  ToolSet? tools,
}) =>
    () => _IsolatePort(resolveModel, tools);

void _serve((SendPort, SubagentModelResolver?, ToolSet?) a) {
  final inbox = ReceivePort();
  a.$1.send(inbox.sendPort);
  serveSubagentWorker(_ChildPort(a.$1, inbox), resolveModel: a.$2, tools: a.$3);
}

class _ChildPort extends SubagentWorkerPort {
  _ChildPort(this._to, this._inbox);
  final SendPort _to;
  final ReceivePort _inbox;
  @override
  void post(Object? message) => _to.send(message);
  @override
  void listen(void Function(Object? message) onMessage, [void Function(String reason)? onClose]) =>
      _inbox.listen(onMessage);
}

class _IsolatePort extends SubagentWorkerPort {
  _IsolatePort(SubagentModelResolver? resolveModel, ToolSet? tools) {
    Isolate.spawn(
      _serve,
      (_inbox.sendPort, resolveModel, tools),
      onExit: _exit.sendPort,
      onError: _errors.sendPort,
      debugName: 'subagent',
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
        onMessage(m);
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
