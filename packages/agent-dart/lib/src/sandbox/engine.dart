// The JavaScript sandbox behind `config.sandbox` / the `run_js` tool: the part of the TypeScript
// cores' `sandbox/engine.ts` that lives on the AGENT's side of the boundary - the limits, the
// prompt sentences, the module resolver, what is allowed back across the boundary and the worker
// protocol (`runInWorker`, `serveSandbox`), message for message.
//
// The guest itself never runs here: it runs in an engine on the other side of a [SandboxPort] -
// on the web the browser core's own sandbox worker (QuickJS compiled to WebAssembly in a Web
// Worker, `@dudko.dev/agent-web/sandbox-worker`), on the VM an engine the host serves in an
// isolate (`sandbox_isolate.dart`). The engine is the host's, as a model on the device is: this
// package carries no JavaScript engine and no native code.
//
// Security boundary. Everything that comes back over the port is untrusted (the port is the
// guest's side): [sanitizeSandboxResult] bounds it, the run is killed at `timeoutMs` + a grace
// whatever the guest does, the clock stops only while the agent's side serves a file call. Every
// guard has a test (`test/sandbox_test.dart`) and a mutation check.

import 'dart:async';
import 'dart:convert';

import '../abort.dart';

const runJsTool = 'run_js';
const sandboxPackage = 'quickjs-emscripten';

/// The limits of one run (`ISandboxLimits`).
class SandboxLimits {
  const SandboxLimits({
    required this.timeoutMs,
    required this.memoryLimitBytes,
    required this.maxOutputChars,
    required this.maxCodeChars,
  });
  final int timeoutMs;
  final int memoryLimitBytes;
  final int maxOutputChars;
  final int maxCodeChars;

  Map<String, Object?> toJson() => {
    'timeoutMs': timeoutMs,
    'memoryLimitBytes': memoryLimitBytes,
    'maxOutputChars': maxOutputChars,
    'maxCodeChars': maxCodeChars,
  };

  static SandboxLimits fromJson(Map<Object?, Object?> m) => SandboxLimits(
    timeoutMs: (m['timeoutMs'] as num).toInt(),
    memoryLimitBytes: (m['memoryLimitBytes'] as num).toInt(),
    maxOutputChars: (m['maxOutputChars'] as num).toInt(),
    maxCodeChars: (m['maxCodeChars'] as num).toInt(),
  );
}

const _mib = 1024 * 1024;

const sandboxDefaults = SandboxLimits(
  timeoutMs: 5000,
  memoryLimitBytes: 32 * _mib,
  maxOutputChars: 8000,
  maxCodeChars: 100000,
);

/// A host cannot configure past these: the tool is for checking a piece of code, not for hosting
/// one.
const sandboxCaps = SandboxLimits(
  timeoutMs: 60000,
  memoryLimitBytes: 256 * _mib,
  maxOutputChars: 100000,
  maxCodeChars: 1000000,
);

const _sandboxFloors = SandboxLimits(
  timeoutMs: 50,
  memoryLimitBytes: 16 * _mib,
  maxOutputChars: 200,
  maxCodeChars: 100,
);

/// One module the guest may load, and all of them together (characters).
const sandboxMaxModules = 64;
const sandboxMaxModuleCharsTotal = 2000000;

/// A file the guest reads or writes through `fs` (characters), and the calls of one run.
const sandboxMaxFileChars = 1000000;
const sandboxMaxHostCalls = 500;
const sandboxModuleExtensions = ['.js', '.mjs', '.json'];

const _errorNameChars = 200;
const _errorTextChars = 4000;

int _bounded(Object? value, int Function(SandboxLimits) key) {
  final n = value is num && value.isFinite ? value.floor() : null;
  if (n == null || n <= 0) return key(sandboxDefaults);
  final floor = key(_sandboxFloors);
  final cap = key(sandboxCaps);
  return n < floor ? floor : (n > cap ? cap : n);
}

/// The limits of `config.sandbox`, defaulted and held between the floors and the caps.
SandboxLimits resolveSandboxLimits({
  Object? timeoutMs,
  Object? memoryLimitBytes,
  Object? maxOutputChars,
  Object? maxCodeChars,
}) => SandboxLimits(
  timeoutMs: _bounded(timeoutMs, (l) => l.timeoutMs),
  memoryLimitBytes: _bounded(memoryLimitBytes, (l) => l.memoryLimitBytes),
  maxOutputChars: _bounded(maxOutputChars, (l) => l.maxOutputChars),
  maxCodeChars: _bounded(maxCodeChars, (l) => l.maxCodeChars),
);

/// What the guest threw (`ISandboxError`): guest frames only.
class SandboxError {
  const SandboxError({required this.name, required this.message, this.stack});
  final String name;
  final String message;
  final String? stack;
  Map<String, Object?> toJson() => {'name': name, 'message': message, 'stack': ?stack};
}

/// What `run_js` returns to the model (`ISandboxResult`).
class SandboxResult {
  SandboxResult({
    required this.ok,
    required this.stdout,
    this.hasResult = false,
    this.result,
    this.error,
    required this.truncated,
    required this.durationMs,
  });
  bool ok;

  /// console.log / info / warn / error, in the order they were called.
  final String stdout;

  /// Whether [result] is set (a run whose last expression is `undefined` has none).
  final bool hasResult;

  /// The value of the last expression (a module's default export), as JSON-like data.
  final Object? result;
  SandboxError? error;

  /// stdout or result was cut to fit `maxOutputChars`.
  bool truncated;
  int durationMs;

  SandboxResult withDuration(int ms) => SandboxResult(
    ok: ok,
    stdout: stdout,
    hasResult: hasResult,
    result: result,
    error: error,
    truncated: truncated,
    durationMs: ms,
  );

  Map<String, Object?> toJson() => {
    'ok': ok,
    'stdout': stdout,
    if (hasResult) 'result': result,
    if (error != null) 'error': error!.toJson(),
    'truncated': truncated,
    'durationMs': durationMs,
  };
}

/// The `fs` operations a host may serve.
const sandboxHostOpNames = ['readFile', 'writeFile', 'readdir'];

/// One run, as it is posted to the engine (`ISandboxRequest`). JSON-like.
class SandboxRequest {
  SandboxRequest({
    required this.code,
    this.filename,
    required this.limits,
    this.modules,
    this.hostOps,
  });
  final String code;

  /// The path the code is evaluated as (stack traces, the base of relative imports).
  final String? filename;
  final SandboxLimits limits;

  /// Workspace files the guest may `import` / `require`, by absolute path. Null = no loader.
  Map<String, String>? modules;

  /// The `fs` functions the host serves. Null or empty = no `fs`.
  List<String>? hostOps;

  Map<String, Object?> toJson() => {
    'code': code,
    'filename': ?filename,
    'limits': limits.toJson(),
    'modules': ?modules,
    'hostOps': ?hostOps,
  };
}

/// Serves one `fs` call of the guest. Arguments and the answer are JSON-like data.
typedef SandboxHostCall = Future<Object?> Function(String op, List<Object?> args);

/// The sandbox itself is unavailable: no engine, the worker never started, the engine failed.
class SandboxUnavailableError implements Exception {
  SandboxUnavailableError(this.message);
  final String message;
  String get name => 'SandboxUnavailableError';
  @override
  String toString() => message;
}

SandboxUnavailableError sandboxPeerMissing([String? detail]) => SandboxUnavailableError(
  'The sandbox ($runJsTool) needs the optional package "$sandboxPackage", which is not installed. '
  'Add it to your app: npm install $sandboxPackage${detail != null && detail.isNotEmpty ? ' ($detail)' : ''}',
);

/// The run-stable sentences the stage prompts carry when the sandbox is on (both TypeScript cores
/// say the same).
String sandboxPromptNote(bool files) =>
    '$runJsTool runs JavaScript you wrote in an isolated sandbox and returns what it printed (console.log) and the value of its last expression. '
    'It is plain JavaScript on QuickJS (ES2023, top-level await), not Node and not a browser: no network, no npm packages, no process${files ? '; workspace files are reachable by relative path (import / require of .js, .mjs, .json) and through the async fs.readFile / fs.writeFile / fs.readdir' : ', no files'}. '
    'Never say that code was run, tested or printed something unless $runJsTool was called and returned it: quote its real output, and if it was not run, say so.';

const sandboxPlannerNote =
    'When the request needs code to be run, tested or checked on data, or a calculation that is easier to compute than to reason about, plan a step that calls $runJsTool for it.';

const sandboxSynthesizerNote =
    'Report the output of running code only when a $runJsTool call returned it; if the code was written but not run, say it was not run.';

String _clip(String text, int max) => text.length > max ? text.substring(0, max) : text;

String _errorText(Object? err) {
  if (err is SandboxUnavailableError) return '${err.name}: ${err.message}';
  if (err is AbortError) return 'AbortError: ${err.message}';
  if (err is String) return err;
  if (err is Error || err is Exception) return 'Error: $err';
  return 'unknown error';
}

String _dirname(String path) {
  final i = path.lastIndexOf('/');
  return i <= 0 ? '/' : path.substring(0, i);
}

final _relativeOrAbsolute = RegExp(r'^(\.{1,2}/|/)');
final _badChars = RegExp(r'[\\\x00]');

/// Resolve what the guest asked to load against the file that asked. Throws (with a message for
/// the model) on anything that is not a workspace file by path: a package, a Node built-in, a
/// path that climbs out of the root, an extension outside the allowed three.
String resolveModulePath(String base, String specifier) {
  final spec = specifier;
  if (!_relativeOrAbsolute.hasMatch(spec) || _badChars.hasMatch(spec)) {
    throw FormatException(
      'Cannot load "${_clip(spec, 200)}": the sandbox has no packages and no Node or browser modules - only workspace files by path ("./lib.js")',
    );
  }
  final parts = spec.startsWith('/')
      ? <String>[]
      : _dirname(base).split('/').where((s) => s.isNotEmpty).toList();
  for (final seg in spec.split('/')) {
    if (seg.isEmpty || seg == '.') continue;
    if (seg == '..') {
      if (parts.isEmpty) {
        throw FormatException('Cannot load "${_clip(spec, 200)}": the path leaves the workspace');
      }
      parts.removeLast();
      continue;
    }
    parts.add(seg);
  }
  final path = '/${parts.join('/')}';
  if (!sandboxModuleExtensions.any((ext) => path.toLowerCase().endsWith(ext))) {
    throw FormatException(
      'Cannot load "${_clip(path, 200)}": only ${sandboxModuleExtensions.join(', ')} files can be imported',
    );
  }
  return path;
}

final _specifierPatterns = [
  RegExp(r'''\bimport\s*(?:[\w$*{}\s,]*?\bfrom\s*)?(['"])([^'"\n]+)\1'''),
  RegExp(r'''\bexport\s*[\w$*{}\s,]*?\bfrom\s*(['"])([^'"\n]+)\1'''),
  RegExp(r'''\b(?:import|require)\s*\(\s*(['"])([^'"\n]+)\1\s*\)'''),
];

/// The literal specifiers a source names (import / export-from / import() / require). A regex,
/// not a parser: a match inside a string or a comment only costs one more read of a real
/// workspace file.
List<String> moduleSpecifiersOf(String source) {
  final found = <String>{};
  for (final re in _specifierPatterns) {
    for (final m in re.allMatches(source)) {
      found.add(m.group(2)!);
    }
  }
  return [...found];
}

// ── What comes back ──────────────────────────────────────────────────────────────────────────

({Object? value, bool cut, bool present}) _jsonSafe(Object? value, int max) {
  String text;
  try {
    text = jsonEncode(value);
  } catch (_) {
    return (value: '[unserializable]', cut: true, present: true);
  }
  if (text.length > max) return (value: text.substring(0, max), cut: true, present: true);
  // Re-parsed: what leaves is plain data, whatever was handed in.
  return (value: jsonDecode(text), cut: false, present: true);
}

/// The authoritative shape and size of a run's result. The engine already bounds what it
/// produces; this runs on the agent's side of the boundary and trusts none of it (a worker is
/// the guest's side).
SandboxResult sanitizeSandboxResult(Object? raw, SandboxLimits limits) {
  final r = raw is Map ? raw : const <Object?, Object?>{};
  var truncated = r['truncated'] == true;
  var stdout = r['stdout'] is String ? r['stdout'] as String : '';
  if (stdout.length > limits.maxOutputChars) {
    stdout = stdout.substring(0, limits.maxOutputChars);
    truncated = true;
  }
  var ok = r['ok'] == true;
  var hasResult = false;
  Object? result;
  // A result of `null` is the guest's JSON null; a run without a result has no key at all.
  if (r.containsKey('result')) {
    final max = limits.maxOutputChars - stdout.length;
    final safe = _jsonSafe(r['result'], max < 200 ? 200 : max);
    hasResult = true;
    result = safe.value;
    truncated = truncated || safe.cut;
  }
  SandboxError? error;
  final e = r['error'];
  if (e is Map) {
    final stack = e['stack'];
    error = SandboxError(
      name: _clip(e['name'] is String ? e['name'] as String : 'Error', _errorNameChars),
      message: _clip(e['message'] is String ? e['message'] as String : '', _errorTextChars),
      stack: stack is String && stack.isNotEmpty ? _clip(stack, _errorTextChars) : null,
    );
    ok = false;
  } else if (!ok) {
    error = const SandboxError(name: 'Error', message: 'the run failed');
  }
  final d = r['durationMs'];
  return SandboxResult(
    ok: ok,
    stdout: stdout,
    hasResult: hasResult,
    result: result,
    error: error,
    truncated: truncated,
    durationMs: d is num && d.isFinite && d >= 0 ? d.round() : 0,
  );
}

// ── The worker protocol ──────────────────────────────────────────────────────────────────────
// The guest does not run on the agent's thread. One worker serves one run and is thrown away.
// Messages (JSON-like maps), as `engine.ts` has them:
//   to the worker:   { type: 'run', request } | { type: 'host-result', id, ok, value?, error? }
//   from the worker: { type: 'started' } | { type: 'host-call', id, op, args }
//                    | { type: 'done', result } | { type: 'failed', code, message }

/// A message channel as the sandbox needs it (`ISandboxPort`); each host adapts its own worker
/// (a Web Worker, an isolate) to it.
abstract class SandboxPort {
  void post(Object? message);

  /// [onClose] fires when the other side is gone (a worker that exited or crashed).
  void listen(void Function(Object? message) onMessage, [void Function(String reason)? onClose]);

  /// The parent's side only: kill the worker.
  void terminate() {}
}

/// The guest side of a run, as an engine serves it (`runGuest`): never throws for anything the
/// GUEST did - a throw, a timeout, running out of memory are results; throws only when the
/// engine itself cannot be created. [onStart] is called right before the program is evaluated.
typedef SandboxGuest =
    Future<Object?> Function(
      Map<String, Object?> request, {
      required void Function() onStart,
      SandboxHostCall? hostCall,
    });

/// The worker's side (`serveSandbox`): load the engine, run what is posted, answer.
void serveSandbox(SandboxPort port, Future<SandboxGuest> Function() loadEngine) {
  final waiting = <int, Completer<Object?>>{};
  var seq = 0;
  var busy = false;
  Future<void> run(Map<String, Object?> request) async {
    SandboxGuest guest;
    try {
      guest = await loadEngine();
    } catch (err) {
      port.post({'type': 'failed', 'code': 'peer-missing', 'message': _errorText(err)});
      return;
    }
    try {
      final result = await guest(
        request,
        onStart: () => port.post({'type': 'started'}),
        hostCall: (op, args) {
          final id = seq += 1;
          final c = Completer<Object?>();
          waiting[id] = c;
          port.post({'type': 'host-call', 'id': id, 'op': op, 'args': args});
          return c.future;
        },
      );
      port.post({'type': 'done', 'result': result});
    } catch (err) {
      port.post({'type': 'failed', 'code': 'engine', 'message': _errorText(err)});
    }
  }

  port.listen((message) {
    if (message is! Map) return;
    if (message['type'] == 'run' && !busy && message['request'] is Map) {
      busy = true;
      unawaited(run(Map<String, Object?>.from(message['request'] as Map)));
    } else if (message['type'] == 'host-result') {
      final w = waiting.remove(message['id']);
      if (w == null) return;
      if (message['ok'] == true) {
        w.complete(message['value']);
      } else {
        final e = message['error'];
        w.completeError(StateError(e is String ? e : 'the file operation failed'));
      }
    }
  });
}

String _messageOf(Object? err) {
  if (err is StateError) return err.message;
  if (err is FormatException) return err.message;
  if (err is ArgumentError) return '${err.message}';
  if (err is SandboxUnavailableError) return err.message;
  return '$err';
}

/// The agent's side (`runInWorker`): post one run to a fresh worker and wait for it - or kill
/// it. The engine's own interrupt handler is the soft stop; `terminate()` here is the hard one,
/// and it does not depend on anything the guest does. Throws only when the sandbox itself is
/// unavailable (no engine, the worker never started) or the run was aborted.
Future<SandboxResult> runInWorker(
  SandboxPort port,
  SandboxRequest request, {
  SandboxHostCall? hostCall,
  AbortSignal? signal,
  int startupMs = 20000,
  int graceMs = 1000,
}) {
  final completer = Completer<SandboxResult>();
  final limits = request.limits;
  final started = DateTime.now().millisecondsSinceEpoch;
  var over = false;
  var serving = 0;
  Timer? timer;
  void Function()? removeAbort;
  void stop() {
    over = true;
    timer?.cancel();
    removeAbort?.call();
    try {
      port.terminate();
    } catch (_) {
      // already gone
    }
  }

  void end(SandboxResult result) {
    if (over) return;
    stop();
    completer.complete(result.withDuration(DateTime.now().millisecondsSinceEpoch - started));
  }

  void fail(Object err) {
    if (over) return;
    stop();
    completer.completeError(err);
  }

  SandboxResult failed(String name, String message) => SandboxResult(
    ok: false,
    stdout: '',
    error: SandboxError(name: name, message: message),
    truncated: false,
    durationMs: 0,
  );

  void arm(int ms, void Function() onFire) {
    timer?.cancel();
    timer = Timer(Duration(milliseconds: ms), onFire);
  }

  void armKill() => arm(
    limits.timeoutMs + graceMs,
    () => end(
      failed(
        'TimeoutError',
        'the run was killed after ${limits.timeoutMs} ms (timeoutMs): it did not stop by itself',
      ),
    ),
  );

  if (signal != null && signal.aborted) {
    return Future.error(AbortError('The run was aborted'));
  }
  removeAbort = signal?.addListener(() => fail(AbortError('The run was aborted')));
  arm(startupMs, () => fail(SandboxUnavailableError('the sandbox worker did not start in time')));
  port.listen(
    (message) {
      if (over || message is! Map) return;
      switch (message['type']) {
        case 'started':
          armKill();
        case 'host-call':
          final id = message['id'];
          serving += 1;
          // The clock does not run while the agent's side serves a call (it may be asking the
          // user).
          timer?.cancel();
          timer = null;
          void answer(Map<String, Object?> reply) {
            serving -= 1;
            if (over) return;
            if (serving == 0) armKill();
            port.post(reply);
          }

          final args = message['args'];
          final call = hostCall != null
              ? hostCall('${message['op']}', args is List ? List<Object?>.of(args) : const [])
              : Future<Object?>.error(StateError('this sandbox has no files'));
          call.then(
            (value) => answer({'type': 'host-result', 'id': id, 'ok': true, 'value': value}),
            onError: (Object err) => answer({
              'type': 'host-result',
              'id': id,
              'ok': false,
              'error': _clip(_messageOf(err), _errorTextChars),
            }),
          );
        case 'done':
          end(sanitizeSandboxResult(message['result'], limits));
        case 'failed':
          final text = _clip('${message['message']}', 300);
          fail(
            message['code'] == 'peer-missing'
                ? sandboxPeerMissing(text)
                : SandboxUnavailableError('the sandbox engine failed: $text'),
          );
      }
    },
    (reason) =>
        end(failed('SandboxError', 'the sandbox stopped unexpectedly: ${_clip(reason, 300)}')),
  );
  port.post({'type': 'run', 'request': request.toJson()});
  return completer.future;
}

/// At most [size] runs at once; the rest wait their turn (each run is a worker and a heap).
Future<T> Function<T>(Future<T> Function() task) createSandboxQueue(int size) {
  var active = 0;
  final waiting = <Completer<void>>[];
  return <T>(Future<T> Function() task) async {
    if (active >= size) {
      final go = Completer<void>();
      waiting.add(go);
      await go.future;
    }
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      if (waiting.isNotEmpty) waiting.removeAt(0).complete();
    }
  };
}
