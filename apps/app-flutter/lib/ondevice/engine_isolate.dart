// An engine's isolate, and how it ends. Its ONNX Runtime sessions are objects on the library's own
// heap: the end of an isolate frees NOTHING of them, so an engine is not closed by killing its
// isolate. It is sent a close, releases what it holds (the sessions, then the environment) and
// ends. Used by every engine over `ort_ffi.dart`: the parts runtime (pictures, decisions), search
// by meaning, speech to text and reading aloud.
//
// When the close is heard, and what is freed:
// - idle: at once.
// - while the model loads (a session being made): after the load. A kill here would lose the
//   session being made - it lands as the library returns it, before anything can own it.
// - during a run: after that run returns. A session is released by the isolate that runs it, after
//   the run, so never under one.
// - during a loop of runs (speech, a voice): before the next run ([EngineInbox.heard]).
// - not within [engineCloseGrace]: the isolate is killed. The VM kills it only between calls into
//   the library (a run in progress returns first), and the finalizer of each session
//   (`ort_ffi.dart`) releases it as the isolate shuts down. The same finalizer covers an isolate
//   that died of an error.

import 'dart:async';
import 'dart:isolate';

import '../search/device/ort_ffi.dart';

/// How long a closed engine's isolate has to release and end before it is killed: longer than
/// any load or run of the models offered.
const engineCloseGrace = Duration(minutes: 2);

/// Thrown in an engine's isolate when the close is heard between two runs of a loop.
class EngineClosed implements Exception {
  const EngineClosed();
}

/// An engine's isolate as the UI holds it.
class EngineIsolate {
  /// The isolate's messages (its inbox apart) go to [onMessage], its end as `null`; nothing does
  /// after [close].
  EngineIsolate(this.onMessage, {this.grace = engineCloseGrace}) {
    _from.listen(_heard);
  }

  final void Function(Object? message) onMessage;
  final Duration grace;
  final _from = ReceivePort();
  final _ended = Completer<void>();
  Isolate? _isolate;
  SendPort? _inbox;
  Timer? _kill;
  var _closed = false;

  /// Completes when the isolate has ended.
  Future<void> get ended => _ended.future;

  /// Start [entry] - a function that runs [serveEngine] - on what [args] makes of the port the
  /// isolate answers to.
  Future<void> spawn<T>(void Function(T) entry, T Function(SendPort out) args) async {
    try {
      _isolate = await Isolate.spawn(
        entry,
        args(_from.sendPort),
        errorsAreFatal: true,
        onExit: _from.sendPort,
      );
    } catch (_) {
      _finish();
      rethrow;
    }
  }

  /// A job for the isolate (after it said it is ready).
  void send(Object job) => _inbox?.send(job);

  /// Ask the isolate to release its sessions and end; kill it when it has not within [grace].
  void close() {
    if (_closed) return;
    _closed = true;
    if (_ended.isCompleted) return;
    _inbox?.send(null);
    _kill = Timer(grace, () => _isolate?.kill(priority: Isolate.immediate));
  }

  void _heard(Object? message) {
    if (message == null) {
      _finish();
      if (!_closed) onMessage(null);
    } else if (_inbox == null && message is SendPort) {
      _inbox = message;
      // Closed before the inbox was here: said now.
      if (_closed) message.send(null);
    } else if (!_closed) {
      onMessage(message);
    }
  }

  void _finish() {
    _kill?.cancel();
    _from.close();
    if (!_ended.isCompleted) _ended.complete();
  }
}

/// The isolate's side: its inbox, made and sent before anything is loaded, so that a close sent
/// meanwhile waits its turn.
class EngineInbox {
  EngineInbox(SendPort out) {
    _port.listen((Object? message) {
      if (message == null) {
        closed = true;
        unawaited(_jobs.close());
        _port.close();
      } else if (!closed) {
        _jobs.add(message);
      }
    });
    out.send(_port.sendPort);
  }

  final _port = ReceivePort();
  final _jobs = StreamController<Object>();

  /// A close has been heard.
  var closed = false;

  /// The jobs, in order.
  Stream<Object> get jobs => _jobs.stream;

  /// Before a run of a loop: give the event loop a turn, so that a close that has arrived is
  /// heard, and end the loop when it was one.
  Future<void> heard() async {
    await Future<void>.delayed(Duration.zero);
    if (closed) throw const EngineClosed();
  }

  void dispose() => _port.close();
}

/// The body of an engine's isolate. [load] opens the model and says `ready` on [out], then gives
/// what answers a job - null when it could not (it has said why). Jobs are answered one at a time
/// until the close; then everything ONNX Runtime holds here is released - however it went - and
/// the isolate ends.
Future<void> serveEngine(
  SendPort out,
  Future<Future<void> Function(Map<Object?, Object?> job)?> Function(EngineInbox inbox) load,
) async {
  final inbox = EngineInbox(out);
  try {
    final answer = await load(inbox);
    if (answer == null) return;
    await for (final job in inbox.jobs) {
      if (inbox.closed) break;
      if (job is Map) await answer(job);
    }
  } on EngineClosed {
    // Heard in the middle of a job whose answer let it through.
  } finally {
    OrtLibrary.releaseAll();
    inbox.dispose();
  }
}
