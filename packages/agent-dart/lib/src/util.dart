import 'dart:async';
import 'dart:math';

import 'abort.dart';

/// Truncate to [max] characters, ellipsising the overflow (`clip`).
String clip(String s, int max) => s.length > max ? '${s.substring(0, max - 1)}…' : s;

/// `clip` for a log a model reads: the cut says it is this log's (`clipForLog`).
String clipForLog(String s, int max) => s.length > max
    ? '${s.substring(0, max)}… [${s.length - max} more characters not shown in this log - not missing from the result itself]'
    : s;

final _random = Random.secure();

/// A random UUID v4 (`crypto.randomUUID()` in the TypeScript core).
String randomUuid() {
  final b = List<int>.generate(16, (_) => _random.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-'
      '${h.substring(16, 20)}-${h.substring(20)}';
}

/// [timeoutSignal] for one piece of work: [done] lets its timer and its listener go afterwards.
({AbortSignal? signal, void Function() done}) scopedTimeout(AbortSignal? signal, int? ms) {
  if (ms == null || ms <= 0) return (signal: signal, done: () {});
  final bounded = timeoutSignal(signal, ms)!;
  return (signal: bounded, done: bounded.dispose);
}

/// How long a tool that was told to stop has to wind down before it is no longer waited for.
const toolWindDown = Duration(milliseconds: 500);

/// [work]'s result, or the signal's reason when the work is still going [toolWindDown] after the
/// signal fired: a tool that does not watch its signal cannot hold a stopped run, and one that
/// does (or has finished) still answers for itself. What comes later is dropped. Nothing is
/// started on a signal that already fired.
Future<T> unlessAborted<T>(FutureOr<T> Function() work, AbortSignal? signal) async {
  signal?.throwIfAborted();
  final out = work();
  if (out is! Future<T> || signal == null) return out;
  final done = Completer<T>();
  Timer? grace;
  void letGo() {
    grace = Timer(toolWindDown, () {
      if (!done.isCompleted) done.completeError(signal.reason ?? AbortError());
    });
  }

  void Function()? unlisten;
  if (signal.aborted) {
    letGo();
  } else {
    unlisten = signal.addListener(letGo);
  }
  void settled() {
    unlisten?.call();
    grace?.cancel();
  }

  unawaited(
    out.then<void>(
      (value) {
        settled();
        if (!done.isCompleted) done.complete(value);
      },
      onError: (Object error, StackTrace stack) {
        settled();
        if (!done.isCompleted) done.completeError(error, stack);
      },
    ),
  );
  return done.future;
}
