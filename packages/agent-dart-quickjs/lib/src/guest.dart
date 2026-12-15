// One run of the guest in a fresh QuickJS runtime: the port of `runGuest` in the browser core's
// packages/agent-web/src/sandbox/engine.ts - the same bootstrap, the same clock (time spent in
// the guest, and wall time while no file call is waiting), the same timers, results and errors.
//
// The difference is where the host functions live: in C (src/dudko_quickjs.c), never as a call
// back into Dart, because the isolate this runs in may be killed while QuickJS runs, and a Dart
// callback entered after that aborts the process. What the guest asked for while it ran (timers,
// file calls) is read here after each native call has returned.
//
// Security boundary. The limits: QuickJS's memory limit and stack limit, the interrupt handler's
// deadline (set before every entry from the time left), no blocking Atomics.wait, no std / os
// module, the output cap in C. Each has a test in test/guards_test.dart and a mutation check.

import 'dart:async';
import 'dart:convert';
import 'dart:ffi';
import 'dart:math' as math;

import 'package:dudko_agent/dudko_agent.dart';
import 'package:ffi/ffi.dart';

import 'bootstrap.dart';
import 'native.dart';

/// The guest's native stack (the browser core's `GUEST_STACK_BYTES`).
const guestStackBytes = 256 * 1024;
const _maxTimers = 1000;
const _errorNameChars = 200;
const _errorTextChars = 4000;
const _bootstrapFile = '<sandbox>';

// QuickJS's JS_EVAL_* flags.
const _evalGlobal = 0;
const _evalModule = 1;
const _evalAsync = 1 << 7;

final _finalizer = NativeFinalizer(qjsfFinalizer);

String _clip(String text, int max) => text.length > max ? text.substring(0, max) : text;

// Static import / export declarations make the program an ES module (its result is then the
// default export); everything else is a script whose result is its last expression.
final _looksLikeModule = RegExp(r'''(^|[\n;])\s*(import\s*[\w$*{'"]|export\s+[\w$*{])''');

bool looksLikeModule(String code) => _looksLikeModule.hasMatch(code);

/// The number of QuickJS runtimes alive in this process (all isolates): a run frees its own when
/// it ends, and a runtime whose isolate was killed is freed by a finalizer once its objects are
/// collected.
int liveQuickJsRuntimes() => qjsf_live();

Pointer<Utf8> _utf8(String s, [Pointer<Int64>? len]) {
  final bytes = utf8.encode(s);
  final p = malloc<Uint8>(bytes.length + 1);
  final view = p.asTypedList(bytes.length + 1);
  view.setAll(0, bytes);
  view[bytes.length] = 0;
  len?.value = bytes.length;
  return p.cast();
}

String _fromNative(Pointer<Utf8> p, int len) =>
    len == 0 ? '' : utf8.decode(p.cast<Uint8>().asTypedList(len), allowMalformed: true);

/// The runtime of one run: the native handle and the calls on it.
class _Native implements Finalizable {
  _Native(this.h) {
    _finalizer.attach(this, h.cast(), detach: this);
  }
  final Pointer<QjsHandle> h;
  final _out = calloc<Int32>(2);
  final _len = calloc<Int64>();
  final _argv = calloc<Int32>(8);
  final _num = calloc<Double>(2);
  final _ptr = calloc<Pointer<Utf8>>(2);
  bool freed = false;

  void free() {
    if (freed) return;
    freed = true;
    _finalizer.detach(this);
    qjsf_free(h);
    calloc.free(_out);
    calloc.free(_len);
    calloc.free(_argv);
    calloc.free(_num);
    calloc.free(_ptr);
  }

  (bool, int, int) eval(String code, String filename, int flags) {
    final c = _utf8(code, _len);
    final f = _utf8(filename);
    try {
      _out[1] = -1;
      final r = qjsf_eval(h, c, _len.value, f, flags, _out, _out + 1);
      return (r == 0, _out[0], _out[1]);
    } finally {
      malloc.free(c);
      malloc.free(f);
    }
  }

  (bool, int) call(int fn, List<int> args) {
    for (var i = 0; i < args.length; i++) {
      _argv[i] = args[i];
    }
    final r = qjsf_call(h, fn, args.length, _argv, _out);
    return (r == 0, _out[0]);
  }

  (bool, int) get(int obj, String name) {
    final n = _utf8(name);
    try {
      final r = qjsf_get(h, obj, n, _out);
      return (r == 0, _out[0]);
    } finally {
      malloc.free(n);
    }
  }

  int string(String s) {
    final p = _utf8(s, _len);
    try {
      return qjsf_string(h, p, _len.value);
    } finally {
      malloc.free(p);
    }
  }

  int number(num n) => qjsf_number(h, n.toDouble());

  /// String(value), or null when that threw.
  String? text(int id) {
    final p = qjsf_to_string(h, id, _len);
    if (p == nullptr) return null;
    return _fromNative(p, _len.value);
  }

  void release(int id) => qjsf_release(h, id);

  (bool, int) runJobs() {
    final r = qjsf_run_jobs(h, _out);
    return (r == 0, _out[0]);
  }

  String stdout() {
    final p = qjsf_stdout(h, _len);
    return _fromNative(p, _len.value);
  }

  /// The next timer event: (kind, id, ms); kind 0 = none, 1 = set, 2 = clear.
  (int, double, double) nextTimer() {
    final kind = qjsf_next_timer(h, _num, _num + 1);
    return (kind, _num[0], _num[1]);
  }

  /// The next file call: (id, op, args JSON); id 0 = none.
  (int, String, String) nextCall() {
    final id = qjsf_next_call(h, _ptr, _ptr + 1, _len);
    if (id == 0) return (0, '', '');
    final op = _ptr[0].toDartString();
    final args = _fromNative(_ptr[1], _len.value);
    return (id, op, args);
  }

  void settleCall(int id, bool ok, String text) {
    final p = _utf8(text, _len);
    try {
      qjsf_settle_call(h, id, ok ? 1 : 0, p, _len.value);
    } finally {
      malloc.free(p);
    }
  }
}

/// The engine for `sandboxIsolateWorker`: what one run of `run_js` evaluates in. A [SandboxGuest].
Future<Object?> runQuickJsGuest(
  Map<String, Object?> request, {
  required void Function() onStart,
  SandboxHostCall? hostCall,
}) {
  final limits = SandboxLimits.fromJson(request['limits'] as Map<Object?, Object?>);
  final code = request['code'] is String ? request['code'] as String : '';
  final filename = request['filename'] is String ? request['filename'] as String : '/main.js';
  final rawModules = request['modules'];
  final modules = rawModules is Map
      ? {
          for (final e in rawModules.entries)
            if (e.key is String && e.value is String) e.key as String: e.value as String,
        }
      : null;
  final rawOps = request['hostOps'];
  final hostOps = hostCall != null && rawOps is List ? [...rawOps.whereType<String>()] : <String>[];

  Pointer<QjsHandle> h;
  try {
    h = qjsf_new(
      limits.memoryLimitBytes,
      guestStackBytes,
      limits.maxOutputChars,
      _maxTimers,
      sandboxMaxHostCalls,
    );
  } on ArgumentError catch (err) {
    // The native library is not there: the build hook did not run for this platform.
    throw SandboxUnavailableError('the QuickJS library is not available: ${err.message}');
  }
  if (h == nullptr) {
    throw SandboxUnavailableError('QuickJS could not create a runtime');
  }
  final q = _Native(h);
  for (final op in hostOps) {
    final p = _utf8(op);
    qjsf_add_op(h, p);
    malloc.free(p);
  }
  if (modules != null) {
    qjsf_enable_modules(h);
    final sl = calloc<Int64>();
    final el = calloc<Int64>();
    for (final e in modules.entries) {
      final es = e.key.toLowerCase().endsWith('.json')
          ? 'export default JSON.parse(${jsonEncode(e.value)})'
          : e.value;
      final path = _utf8(e.key);
      final src = _utf8(e.value, sl);
      final esp = _utf8(es, el);
      qjsf_add_module(h, path, src, sl.value, esp, el.value);
      malloc.free(path);
      malloc.free(src);
      malloc.free(esp);
    }
    calloc.free(sl);
    calloc.free(el);
  }

  final completer = Completer<Object?>();
  final clock = Stopwatch()..start();
  final timeoutUs = limits.timeoutMs * 1000;
  int now() => clock.elapsedMicroseconds;

  int? programAt;
  var finished = false;
  var interrupted = false;
  var cpuUs = 0;
  int? entryAt;
  var waitUs = 0;
  int? waitingSince;
  var pendingCalls = 0;
  var truncated = false;
  Timer? watchdog;
  final hostTimers = <double, Timer>{};
  var fire = -1, serialize = -1, describeFn = -1;
  var main = -1;
  var moduleNs = -1;
  // 'script' = the async-script wrapper ({ value }), 'module' = its evaluation (then the
  // namespace's default), 'value' = the result itself.
  var mainKind = 'value';

  int cpuUsed() => cpuUs + (entryAt != null ? now() - entryAt! : 0);
  int wallUsed() => programAt == null
      ? 0
      : now() - programAt - waitUs - (waitingSince != null ? now() - waitingSince! : 0);
  bool overTime() => cpuUsed() > timeoutUs || (pendingCalls == 0 && wallUsed() > timeoutUs);

  // The deadline of the next stretch in the guest: what is left of the time in the guest, and of
  // the wall clock while no file call waits.
  void armDeadline() {
    var budget = timeoutUs - cpuUs;
    if (pendingCalls == 0) budget = math.min(budget, timeoutUs - wallUsed());
    qjsf_arm(h, math.max(0, budget) + 1);
  }

  bool sawInterrupt() {
    if (!q.freed && qjsf_interrupted(h) != 0) interrupted = true;
    return interrupted;
  }

  void finish([Map<String, Object?>? error, ({Object? value})? result]) {
    if (finished) return;
    finished = true;
    watchdog?.cancel();
    watchdog = null;
    for (final t in hostTimers.values) {
      t.cancel();
    }
    hostTimers.clear();
    qjsf_stop(h);
    final stdout = q.stdout();
    truncated = truncated || qjsf_truncated(h) != 0;
    q.free();
    completer.complete({
      'ok': error == null,
      'stdout': stdout,
      if (result != null) 'result': result.value,
      'error': ?error,
      'truncated': truncated,
      'durationMs': clock.elapsedMilliseconds,
    });
  }

  Map<String, Object?> timedOut() => {
    'name': 'TimeoutError',
    'message': 'the run was stopped after ${limits.timeoutMs} ms (timeoutMs)',
  };

  // Read a guest error. Runs guest code (getters) under the current deadline.
  Map<String, Object?> outOfMemory() => {
    'name': 'InternalError',
    'message':
        'out of memory: the run reached its memory limit (memoryLimitBytes: ${limits.memoryLimitBytes})',
  };

  Map<String, Object?> describe(int handle) {
    if (sawInterrupt()) return timedOut();
    // The allocator refused a block: a null the guest let through is the limit's (QuickJS throws
    // null when the error object itself did not fit).
    if (qjsf_oom(h) != 0) {
      final t = q.text(handle);
      if (t == null || t == 'null') return outOfMemory();
    }
    try {
      List<Object?>? raw;
      final (ok, r) = q.call(describeFn, [handle]);
      if (ok) {
        final t = q.text(r);
        if (t != null) raw = jsonDecode(t) as List<Object?>;
      }
      q.release(r);
      if (sawInterrupt()) return timedOut();
      raw ??= ['Error', q.text(handle) ?? '', ''];
      final name = '${raw[0] ?? 'Error'}';
      final message = '${raw[1] ?? ''}';
      // QuickJS's own refusal of an allocation (its limit, or the allocator's).
      if (name == 'InternalError' && message == 'out of memory') return outOfMemory();
      final frames = '${raw.length > 2 ? raw[2] ?? '' : ''}'
          .split('\n')
          .where((line) => line.trim().isNotEmpty && !line.contains(_bootstrapFile))
          .join('\n');
      return {
        'name': _clip(name.isEmpty ? 'Error' : name, _errorNameChars),
        'message': _clip(message, _errorTextChars),
        if (frames.isNotEmpty) 'stack': _clip(frames, _errorTextChars),
      };
    } catch (_) {
      return sawInterrupt()
          ? timedOut()
          : {'name': 'Error', 'message': 'the program threw an error that could not be read'};
    }
  }

  late void Function() armWatchdog;
  late void Function(void Function()) enter;

  armWatchdog = () {
    watchdog?.cancel();
    watchdog = null;
    if (finished || pendingCalls > 0) return;
    watchdog = Timer(Duration(microseconds: math.max(1000, timeoutUs - wallUsed() + 1000)), () {
      watchdog = null;
      if (finished) return;
      if (overTime()) {
        interrupted = true;
        finish(timedOut());
      } else {
        armWatchdog();
      }
    });
  };

  // A guest timer runs its callback at the time it asked for (`due`), never before; woken early
  // it looks at the deadline and nothing else (the browser core's rule and its reasons).
  void schedule(double id, int due) {
    hostTimers[id] = Timer(
      Duration(microseconds: math.max(0, math.min(due - now(), timeoutUs + 1000))),
      () {
        if (finished) return;
        if (now() < due) {
          if (overTime()) {
            interrupted = true;
            finish(timedOut());
          } else {
            schedule(id, due);
          }
          return;
        }
        hostTimers.remove(id);
        enter(() {
          qjsf_timer_fired(h, id);
          final n = q.number(id);
          final (ok, r) = q.call(fire, [n]);
          q.release(n);
          // An exception nobody caught in a timer callback ends the run, as it would a process.
          if (!ok) {
            finish(describe(r));
          } else {
            q.release(r);
          }
        });
      },
    );
  }

  // What the guest asked for while it ran: timers, and file calls.
  void drain() {
    for (;;) {
      final (kind, id, ms) = q.nextTimer();
      if (kind == 0) break;
      hostTimers.remove(id)?.cancel();
      if (kind == 1) schedule(id, now() + (math.max(0, ms) * 1000).round());
    }
    for (;;) {
      final (id, op, argsText) = q.nextCall();
      if (id == 0) break;
      List<Object?> args;
      try {
        final decoded = jsonDecode(argsText);
        args = decoded is List ? List<Object?>.of(decoded) : const [];
      } catch (_) {
        args = const [];
      }
      if (pendingCalls == 0) {
        waitingSince = now();
        watchdog?.cancel();
        watchdog = null;
      }
      pendingCalls += 1;
      void done(void Function() settleGuest) {
        pendingCalls -= 1;
        if (pendingCalls == 0) {
          waitUs += now() - waitingSince!;
          waitingSince = null;
        }
        if (finished) return;
        armWatchdog();
        enter(settleGuest);
      }

      final call = hostCall != null
          ? hostCall(op, args)
          : Future<Object?>.error(StateError('fs.$op is not available in this sandbox'));
      call.then(
        (value) => done(() => q.settleCall(id, true, value == null ? '' : jsonEncode(value))),
        onError: (Object err) => done(
          () => q.settleCall(
            id,
            false,
            _clip(
              err is StateError
                  ? err.message
                  : err is SandboxUnavailableError
                  ? err.message
                  : '$err',
              _errorTextChars,
            ),
          ),
        ),
      );
    }
  }

  // Look at the program's promise: done, failed, or still waiting on a timer / a file call.
  void settle() {
    while (!finished) {
      if (sawInterrupt()) {
        finish(timedOut());
        return;
      }
      final state = qjsf_promise_state(h, main);
      if (state == 2) {
        final err = qjsf_promise_result(h, main);
        finish(describe(err));
        return;
      }
      if (state == 0) {
        if (hostTimers.isEmpty && pendingCalls == 0) {
          finish({
            'name': 'Error',
            'message':
                'the program awaits a promise that can never settle (nothing is left to run)',
          });
        }
        return;
      }
      if (mainKind != 'value') {
        final (ok, next) = mainKind == 'script'
            ? q.get(qjsf_promise_result(h, main), 'value')
            : q.get(moduleNs, 'default');
        mainKind = 'value';
        if (!ok) {
          finish(describe(next));
          return;
        }
        main = next;
        continue;
      }
      if (state == 1) {
        main = qjsf_promise_result(h, main);
        continue;
      }
      // Like Node, the run ends when nothing is left to run - not when the last line is reached.
      if (hostTimers.isNotEmpty || pendingCalls > 0) return;
      final max = math.max(200, limits.maxOutputChars - qjsf_stdout_chars(h));
      final m = q.number(max);
      final (ok, r) = q.call(serialize, [main, m]);
      if (!ok) {
        finish(describe(r));
        return;
      }
      if (sawInterrupt()) {
        finish(timedOut());
        return;
      }
      final text = q.text(r) ?? '';
      if (text.isEmpty) {
        finish();
      } else if (text[0] == 'T') {
        truncated = true;
        finish(null, (value: _clip(text.substring(1), max)));
      } else {
        truncated = truncated || text[0] == 'C';
        Object? value;
        try {
          value = jsonDecode(text.substring(1));
        } catch (_) {
          value = '[unserializable]';
        }
        finish(null, (value: value));
      }
      return;
    }
  }

  // Every entry into the guest goes through here: judged, timed, drained, then judged again.
  enter = (fn) {
    if (finished) return;
    // A guest whose time is spent is not entered again - for a timer, or a file call's answer.
    if (overTime()) {
      interrupted = true;
      finish(timedOut());
      return;
    }
    armDeadline();
    entryAt = now();
    fn();
    if (!finished && !sawInterrupt()) {
      final (ok, err) = q.runJobs();
      if (!ok) {
        final error = describe(err);
        cpuUs += now() - entryAt!;
        entryAt = null;
        finish(error);
        return;
      }
    }
    cpuUs += now() - entryAt!;
    entryAt = null;
    if (finished) return;
    drain();
    settle();
  };

  // The engine's own start: the host functions, the bootstrap. Not on the guest's clock.
  try {
    final host = qjsf_host_object(h);
    final (bootOk, boot, _) = q.eval(bootstrapSource, _bootstrapFile, _evalGlobal);
    final (cfgOk, cfg, _) = q.eval(
      '(${jsonEncode({'max': limits.maxOutputChars, 'nameMax': _errorNameChars, 'textMax': _errorTextChars, 'maxTimers': _maxTimers, 'maxCall': sandboxMaxFileChars + 2000, 'ops': hostOps, 'filename': filename})})',
      _bootstrapFile,
      _evalGlobal,
    );
    final (madeOk, made) = bootOk && cfgOk ? q.call(boot, [host, cfg]) : (false, -1);
    if (!madeOk) {
      finish({'name': 'SandboxError', 'message': 'the sandbox runtime failed to start'});
      return completer.future;
    }
    fire = q.get(made, 'fire').$2;
    serialize = q.get(made, 'serialize').$2;
    describeFn = q.get(made, 'describe').$2;
  } catch (err) {
    finish({'name': 'SandboxError', 'message': _clip('$err', _errorTextChars)});
    return completer.future;
  }

  programAt = now();
  onStart();
  armWatchdog();
  enter(() {
    var (ok, v, _) = q.eval(code, filename, _evalGlobal | _evalAsync);
    mainKind = 'script';
    // A script that does not compile has run nothing: when it is written as a module, run it as
    // one.
    if (!ok && !sawInterrupt() && looksLikeModule(code)) {
      q.release(v);
      final (mOk, mv, ns) = q.eval(code, filename, _evalModule);
      ok = mOk;
      v = mv;
      moduleNs = ns;
      mainKind = 'module';
    }
    if (!ok) {
      finish(describe(v));
      return;
    }
    main = v;
  });
  return completer.future;
}
