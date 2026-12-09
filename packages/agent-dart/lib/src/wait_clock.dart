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
  final Set<void Function(bool waiting)> _watchers = {};

  void _tell(bool waiting) {
    for (final w in List.of(_watchers)) {
      try {
        w(waiting);
      } catch (_) {
        // A listener's failure is not the clock's.
      }
    }
  }

  /// Be told when the clock stops (true) and when it runs again (false). Returns what ends the
  /// subscription.
  void Function() watch(void Function(bool waiting) listener) {
    _watchers.add(listener);
    return () => _watchers.remove(listener);
  }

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
      _tell(true);
    }
    return () {
      if (over) return;
      over = true;
      _waits -= 1;
      if (_waits == 0) {
        for (final e in List.of(_entries)) {
          _start(e);
        }
        _tell(false);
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

/// Keep [follower] stopped for as long as [leader] is (`followClock`): a host tool a subagent
/// calls runs in the calling run, so the child's clock follows that run's waits while the call
/// is in flight. Returns what ends the following (and starts [follower] again if it held it).
void Function() followClock(WaitClock follower, WaitClock leader) {
  void Function()? resume = leader.paused ? follower.pause() : null;
  final unwatch = leader.watch((waiting) {
    if (waiting) {
      resume ??= follower.pause();
      return;
    }
    final r = resume;
    resume = null;
    r?.call();
  });
  return () {
    unwatch();
    final r = resume;
    resume = null;
    r?.call();
  };
}

const _maxNesting = 64;

/// Whether an event of a run (or of a subagent of it, at any depth) says that a person started
/// or stopped being asked (`humanWaitOf`): a tool approval, an MCP elicitation or an `ask_user`
/// question. `key` pairs the two events of one question - the ids of the subagents the event
/// passed through are part of it. Reads the event's JSON (`toJson()`).
({String key, bool waiting})? humanWaitOf(Object? event) {
  var current = event is Map ? event : null;
  var path = '';
  for (var depth = 0; depth < _maxNesting && current?['type'] == 'subagent.event'; depth += 1) {
    path += '${current!['id']}/';
    final inner = current['event'];
    current = inner is Map ? inner : null;
  }
  final id = current?['id'];
  if (current == null || id is! String) return null;
  return switch (current['type']) {
    'tool.approval-requested' => (key: '${path}approval:$id', waiting: true),
    'tool.approval-resolved' => (key: '${path}approval:$id', waiting: false),
    'mcp.elicitation-requested' => (key: '${path}elicitation:$id', waiting: true),
    'mcp.elicitation-answered' => (key: '${path}elicitation:$id', waiting: false),
    'user.question-asked' => (key: '${path}question:$id', waiting: true),
    'user.question-answered' => (key: '${path}question:$id', waiting: false),
    _ => null,
  };
}

/// What [followHumanWaits] returns.
class HumanWaitFollower {
  HumanWaitFollower._(this.see, this.end);

  /// Give it every event of the subagent (its JSON), as it arrives.
  final void Function(Object? event) see;

  /// The subagent is over: any wait still counted ends here.
  final void Function() end;
}

/// Keep [clock] stopped for as long as a subagent waits for a person, going by its events
/// (`followHumanWaits`): a question that was put stops it until that same question is closed.
HumanWaitFollower followHumanWaits(WaitClock clock) {
  final open = <String, void Function()>{};
  return HumanWaitFollower._(
    (event) {
      final wait = humanWaitOf(event);
      if (wait == null) return;
      if (wait.waiting) {
        open.putIfAbsent(wait.key, clock.pause);
        return;
      }
      open.remove(wait.key)?.call();
    },
    () {
      for (final resume in open.values) {
        resume();
      }
      open.clear();
    },
  );
}
