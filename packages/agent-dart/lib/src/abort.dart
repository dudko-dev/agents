import 'dart:async';

/// The Dart counterpart of the Web's `AbortController` / `AbortSignal`, which the TypeScript
/// core passes through every call: a stop of the run, a step's time limit, a question's bound.
/// Dart has none built in, so the port carries its own - the same semantics: once aborted a
/// signal stays aborted, its [reason] is fixed, and listeners added afterwards run at once.
class AbortController {
  final AbortSignal signal = AbortSignal._();

  /// Abort with [reason] (default: an [AbortError]). A second call does nothing.
  void abort([Object? reason]) => signal._abort(reason ?? AbortError());
}

class AbortSignal {
  AbortSignal._();

  /// A signal that never aborts.
  factory AbortSignal.never() => AbortSignal._();

  /// A signal that is already aborted.
  factory AbortSignal.aborted([Object? reason]) => AbortSignal._().._abort(reason ?? AbortError());

  /// Aborts after [ms] milliseconds with a [TimeoutError]. The timer is pending until then:
  /// [dispose] the signal when the work it bounds is over.
  factory AbortSignal.timeout(int ms) {
    final s = AbortSignal._();
    s._timer = Timer(Duration(milliseconds: ms), () {
      s._abort(TimeoutError('The operation timed out after $ms ms'));
    });
    return s;
  }

  /// Aborts when any of [signals] does, with its reason.
  factory AbortSignal.any(Iterable<AbortSignal?> signals) {
    final s = AbortSignal._();
    for (final other in signals) {
      if (other == null) continue;
      if (other.aborted) {
        s._abort(other.reason ?? AbortError());
        break;
      }
      s._held.add(other.addListener(() => s._abort(other.reason ?? AbortError())));
    }
    return s;
  }

  bool _aborted = false;
  Object? _reason;
  Timer? _timer;
  final List<void Function()> _listeners = [];
  // What lets go of the places on the signals this one follows.
  final List<void Function()> _held = [];
  Completer<void>? _done;

  bool get aborted => _aborted;
  Object? get reason => _reason;

  /// Completes when the signal aborts (never, otherwise).
  Future<void> get whenAborted {
    if (_aborted) return Future.value();
    return (_done ??= Completer<void>()).future;
  }

  /// Runs [listener] once when the signal aborts (at once when it already did). Returns what
  /// removes it.
  void Function() addListener(void Function() listener) {
    if (_aborted) {
      listener();
      return () {};
    }
    _listeners.add(listener);
    return () => _listeners.remove(listener);
  }

  /// Let go of the timer and of the places on the signals this one follows, once the work it
  /// bounded is over: a signal that has not fired by then never does on its own. Without it a
  /// timer keeps the process alive until it runs out, and a long-lived signal keeps a listener
  /// for every signal made from it.
  void dispose() {
    _timer?.cancel();
    _timer = null;
    final held = List.of(_held);
    _held.clear();
    for (final release in held) {
      release();
    }
  }

  /// Throws [reason] when aborted.
  void throwIfAborted() {
    if (_aborted) throw _reason ?? AbortError();
  }

  void _abort(Object reason) {
    if (_aborted) return;
    _aborted = true;
    _reason = reason;
    dispose();
    final listeners = List.of(_listeners);
    _listeners.clear();
    for (final l in listeners) {
      try {
        l();
      } catch (_) {
        // A listener's failure is not the signal's.
      }
    }
    _done?.complete();
  }
}

/// A stop (`AbortError` in the Web's terms).
class AbortError implements Exception {
  AbortError([this.message = 'This operation was aborted']);
  final String message;
  String get name => 'AbortError';
  @override
  String toString() => message;
}

/// A time limit (`TimeoutError` in the Web's terms).
class TimeoutError implements Exception {
  TimeoutError([this.message = 'The operation timed out']);
  final String message;
  String get name => 'TimeoutError';
  @override
  String toString() => message;
}

/// Combine a caller's signal with a timeout so a hung call cannot freeze a run (`timeoutSignal`).
/// What it returns for a positive [ms] is new: [AbortSignal.dispose] it after the call.
AbortSignal? timeoutSignal(AbortSignal? signal, int? ms) {
  if (ms == null || ms <= 0) return signal;
  final timeout = AbortSignal.timeout(ms);
  if (signal == null) return timeout;
  final both = AbortSignal.any([signal, timeout]);
  if (both.aborted) {
    timeout.dispose();
  } else {
    both._held.add(timeout.dispose);
  }
  return both;
}

/// Wait for [future], or throw the signal's reason when it aborts first.
Future<T> raceAbort<T>(Future<T> future, AbortSignal? signal) {
  if (signal == null) return future;
  if (signal.aborted) {
    // The future may still fail later: nobody listens to it any more.
    future.ignore();
    return Future.error(signal.reason ?? AbortError());
  }
  final c = Completer<T>();
  final remove = signal.addListener(() {
    if (!c.isCompleted) c.completeError(signal.reason ?? AbortError());
  });
  future.then(
    (v) {
      remove();
      if (!c.isCompleted) c.complete(v);
    },
    onError: (Object e, StackTrace st) {
      remove();
      if (!c.isCompleted) c.completeError(e, st);
    },
  );
  return c.future;
}

/// The message of an error as the TypeScript core reads `err.message` (`errMessage`).
String errorMessage(Object? err) {
  if (err == null) return 'null';
  if (err is AbortError) return err.message;
  if (err is TimeoutError) return err.message;
  final s = err.toString();
  // Dart's own `Exception: ...` / `Bad state: ...` prefixes are not part of the message.
  for (final prefix in const ['Exception: ', 'Bad state: ', 'Invalid argument(s): ']) {
    if (s.startsWith(prefix)) return s.substring(prefix.length);
  }
  return s;
}

/// The error's name, as `err.name` reads in TypeScript.
String? errorName(Object? err) {
  if (err is AbortError) return 'AbortError';
  if (err is TimeoutError) return 'TimeoutError';
  if (err is NamedError) return err.name;
  return null;
}

/// An error with a name, for the core's own named errors (`ToolDeniedError`, ...).
abstract class NamedError implements Exception {
  String get name;
  String get message;
  @override
  String toString() => message;
}
