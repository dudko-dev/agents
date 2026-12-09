// Time limits that do not count the time a PERSON takes (`wait-clock.ts`). One clock per run: the
// executor's step limit (`chatTimeoutMs`) is a deadline of it, and whoever asks a person on the
// run's behalf (the consent gate, `ask_user`) pauses it for the wait. The step goes on with what
// it had left - never reset, never extended past the wait. Without a wait nothing changes.

import 'dart:async';

import 'abort.dart';

class _Entry {
  _Entry(this.left, this.onExpire);
  int left;
  final void Function() onExpire;
  Timer? handle;
  Stopwatch? ran;
  bool ended = false;
}

class WaitTimer {
  WaitTimer._(this._clock, this._entry);
  final WaitClock _clock;
  final _Entry _entry;

  void cancel() {
    _entry.handle?.cancel();
    _entry.handle = null;
    _entry.ended = true;
    _clock._entries.remove(_entry);
  }

  /// Milliseconds left on it.
  int get left {
    if (_entry.ended) return 0;
    final ran = _entry.handle == null ? 0 : (_entry.ran?.elapsedMilliseconds ?? 0);
    return (_entry.left - ran).clamp(0, _entry.left);
  }
}

class WaitClock {
  int _waits = 0;
  final Set<_Entry> _entries = {};

  bool get paused => _waits > 0;

  void _start(_Entry e) {
    if (e.ended || e.handle != null) return;
    e.ran = Stopwatch()..start();
    e.handle = Timer(Duration(milliseconds: e.left), () {
      e.handle = null;
      e.ended = true;
      e.left = 0;
      _entries.remove(e);
      e.onExpire();
    });
  }

  void _stop(_Entry e) {
    if (e.handle == null) return;
    e.handle!.cancel();
    e.handle = null;
    e.left = (e.left - (e.ran?.elapsedMilliseconds ?? 0)).clamp(0, e.left);
  }

  /// A person is being asked: every deadline stops until the returned function is called
  /// (once; later calls do nothing).
  void Function() pause() {
    var over = false;
    _waits += 1;
    if (_waits == 1) {
      for (final e in List.of(_entries)) {
        _stop(e);
      }
    }
    return () {
      if (over) return;
      over = true;
      _waits -= 1;
      if (_waits == 0) {
        for (final e in List.of(_entries)) {
          _start(e);
        }
      }
    };
  }

  /// A deadline of [ms] on this clock.
  WaitTimer timer(int ms, void Function() onExpire) {
    final e = _Entry(ms < 0 ? 0 : ms, onExpire);
    _entries.add(e);
    if (_waits == 0) _start(e);
    return WaitTimer._(this, e);
  }
}

/// [outer] with a time limit of [ms] on [clock] (`deadlineSignal`): `AbortSignal.any([outer,
/// timeout])`, except that the limit does not run while the clock is paused.
({AbortSignal? signal, void Function() done}) deadlineSignal(
  WaitClock? clock,
  AbortSignal? outer,
  int? ms,
) {
  if (ms == null || ms <= 0) return (signal: outer, done: () {});
  final controller = AbortController();
  if (outer?.aborted == true) {
    controller.abort(outer!.reason);
    return (signal: controller.signal, done: () {});
  }
  void Function()? removeOuter;
  final timer = (clock ?? WaitClock()).timer(ms, () {
    removeOuter?.call();
    controller.abort(TimeoutError('The operation timed out after $ms ms'));
  });
  removeOuter = outer?.addListener(() {
    timer.cancel();
    controller.abort(outer.reason);
  });
  return (
    signal: controller.signal,
    done: () {
      timer.cancel();
      removeOuter?.call();
    },
  );
}
