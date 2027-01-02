// `config.sandbox`: the `run_js` tool (the port of `sandbox/index.ts`) - the model's code runs in
// an engine on the other side of a [SandboxPort], never in the agent's own isolate or thread.
//
// Where the guest runs is the host's [SandboxConfig.worker]: one fresh worker per run, terminated
// when the run is over or over time (the hard stop):
// - Flutter web / dart2js / dart2wasm: `sandboxWebWorker(url)` - the browser core's own sandbox
//   worker (`@dudko.dev/agent-web/sandbox-worker`: QuickJS compiled to WebAssembly in a Web
//   Worker), served by the host page, the same messages as the browser core.
// - The VM (Flutter on Android, iOS, macOS, Linux, Windows; the Dart CLI):
//   `sandboxIsolateWorker(engine)` - an isolate that serves the same messages with an engine the
//   host supplies, killed at the limit.
// Without a worker `run_js` is still mounted and says that no engine is installed - as the browser
// core does without its optional peer.

import '../agent/task_undo_shared.dart';
import '../events.dart';
import '../tools/tool.dart';
import '../tools/wrap.dart';
import '../files/vfs.dart';
import 'engine.dart';
import 'files.dart';

/// `config.sandbox` (`SandboxConfig`): the limits, the workspace binding and the worker.
class SandboxConfig {
  const SandboxConfig({
    this.timeoutMs,
    this.memoryLimitBytes,
    this.maxOutputChars,
    this.maxCodeChars,
    this.files,
    this.worker,
  });

  /// Time one run may take, in ms (default 5000, at most 60000), counted from the program's first
  /// instruction: starting the worker and the engine does not count, and neither does waiting for
  /// a file operation - a consent prompt included.
  final int? timeoutMs;

  /// The guest's memory, in bytes (default 32 MiB, at least 16 MiB, at most 256 MiB): passed to
  /// the engine, which holds it.
  final int? memoryLimitBytes;

  /// What a run returns to the model, stdout and result together, in characters (default 8000).
  final int? maxOutputChars;

  /// The longest program accepted, in characters (default 100000).
  final int? maxCodeChars;

  /// Let the guest import / require workspace files and use `fs` (default true where the agent
  /// has a workspace; without one there is nothing to bind and this is ignored).
  final bool? files;

  /// Builds a fresh worker for one run: `sandboxWebWorker(url)` on the web,
  /// `sandboxIsolateWorker(engine)` on the VM, or any [SandboxPort] that speaks the protocol.
  final SandboxPort Function()? worker;
}

/// What `createSandbox` made (`Sandbox`).
class Sandbox {
  Sandbox({required this.tools, required this.notes, required this.files, required this.thread});
  final ToolSet tools;

  /// The run-stable sentences the stage prompts carry while `run_js` is mounted.
  final SandboxNotes notes;

  /// Whether the guest is bound to the workspace (import / require / fs).
  final bool files;

  /// Where the guest runs: 'worker', or 'none' without a worker (every call refused).
  final String thread;
}

/// The sandbox's prompt sentences, per stage.
typedef SandboxNotes = ({String planner, String executor, String synthesizer});

const _maxConcurrentRuns = 4;

String _describeTool(SandboxLimits limits, bool files) =>
    'Run JavaScript in an isolated sandbox and get back what it printed (console.log) and the value of its last expression. '
    'Use it to actually execute code you wrote - a function on test data, a calculation, a parser on a sample - instead of predicting its output. '
    'Plain JavaScript on QuickJS (ES2023, top-level await, setTimeout): no Node or browser APIs, no network, no packages${files ? '' : ', no files'}. '
    '${files ? 'Workspace files: import or require them by relative path (.js, .mjs, .json), or use the async fs.readFile(path), fs.writeFile(path, text), fs.readdir(path). ' : ''}'
    'Limits: ${limits.timeoutMs} ms, ${(limits.memoryLimitBytes / (1024 * 1024)).round()} MiB. '
    'A failing program returns { ok: false, error } with its stack: read it and fix the code.';

final _entryExt = RegExp(r'\.(js|mjs)$', caseSensitive: false);

/// Build the sandbox for one agent. [mounted] are the agent's tools before its allow / exclude
/// filters: file tools among them (from `createFileTools`) are what binds the guest to the
/// workspace, unless `files: false`.
Sandbox createSandbox(
  SandboxConfig config, [
  ToolSet mounted = const {},
  void Function(String message)? warn,
]) {
  final limits = resolveSandboxLimits(
    timeoutMs: config.timeoutMs,
    memoryLimitBytes: config.memoryLimitBytes,
    maxOutputChars: config.maxOutputChars,
    maxCodeChars: config.maxCodeChars,
  );
  final files = config.files == false ? null : sandboxFilesOf(mounted);
  final queue = createSandboxQueue(_maxConcurrentRuns);
  if (config.worker == null) {
    warn?.call(
      '[sandbox] no sandbox.worker: run_js has no engine to run in and refuses every call. Pass sandboxWebWorker(url) on the web or sandboxIsolateWorker(engine) on the VM.',
    );
  }

  Future<Object?> execute(Object? raw, ToolCallOptions options) async {
    final input = raw is Map ? raw : const <Object?, Object?>{};
    final agentRun = toolRunContextOf(options);
    final SandboxApprove? approve = agentRun == null
        ? null
        : (name, input, readOnly) => agentRun.approve(name, input, readOnly);
    final signal = options.abortSignal;
    final code0 = input['code'];
    final entry0 = input['entry'];
    final hasCode = code0 is String && code0.trim().isNotEmpty;
    final hasEntry = entry0 is String && entry0.trim().isNotEmpty;
    if (hasEntry && files?.read == null) {
      throw StateError('$runJsTool: "entry" needs workspace files; pass the program as "code"');
    }
    if (hasCode == hasEntry) {
      throw StateError(
        '$runJsTool: pass ${files?.read != null ? 'either "code" or "entry" (a workspace file)' : '"code"'}',
      );
    }
    var code = hasCode ? code0 : '';
    var filename = '/main.js';
    if (hasEntry && files != null) {
      try {
        filename = normalizePath(entry0);
      } on ArgumentError catch (e) {
        throw StateError('$runJsTool: ${e.message}');
      }
      if (!_entryExt.hasMatch(filename)) {
        throw StateError('$runJsTool: "entry" must be a .js or .mjs file, got "$filename"');
      }
      code = await readWorkspaceText(files, filename, approve, limits.maxCodeChars);
    }
    if (code.length > limits.maxCodeChars) {
      throw StateError(
        '$runJsTool: the code is ${code.length} characters; the limit is ${limits.maxCodeChars}',
      );
    }
    final request = SandboxRequest(code: code, filename: filename, limits: limits);
    if (files != null) {
      request.modules = await collectModules(files, code, filename, approve, limits.maxCodeChars);
      request.hostOps = sandboxHostOps(files);
    }
    // Its writes are recorded by the file host, so one may be called undoable.
    final SandboxApprove? recorded = agentRun?.approveRecorded;
    final hostCall = files == null
        ? null
        : createFileHost(
            files,
            recorded ?? approve,
            (file) => agentRun?.emit(
              FileWrittenEvent(
                path: file.path,
                mediaType: file.mimeType,
                bytes: file.size,
                step: agentRun.step,
              ),
            ),
            agentRun?.undo,
            signal,
          );
    final result = await queue(() async {
      final make = config.worker;
      if (make == null) {
        throw sandboxPeerMissing(
          'the Dart port runs it in a worker: pass sandbox.worker - sandboxWebWorker(url) on the web, sandboxIsolateWorker(engine) on the VM',
        );
      }
      SandboxPort port;
      try {
        port = make();
      } catch (err) {
        throw SandboxUnavailableError('sandbox.worker failed: $err');
      }
      return runInWorker(port, request, hostCall: hostCall, signal: signal);
    });
    return result.toJson();
  }

  final withFiles = files?.read != null;
  final runJs = AgentTool(
    description: _describeTool(limits, files != null),
    inputSchema: {
      'type': 'object',
      'properties': {
        'code': {
          'type': 'string',
          'description':
              'The program. Print with console.log; the value of the last expression is returned as "result".',
        },
        if (withFiles)
          'entry': {
            'type': 'string',
            'description':
                'Instead of "code": the path of a workspace .js / .mjs file to run, e.g. "/main.js".',
          },
      },
      if (!withFiles) 'required': ['code'],
      'additionalProperties': false,
    },
    execute: execute,
    // It runs code: asked whenever the run acts on an MCP server's skill (tools/approval.dart).
    codeExecution: true,
  );
  // What it does to the workspace it records itself, and it can do nothing else; as a whole it is
  // never said to be one that can be undone, for what it will write is not known.
  withUndo(runJs, (_, _) => false);
  return Sandbox(
    tools: {runJsTool: runJs},
    notes: (
      planner: sandboxPlannerNote,
      executor: sandboxPromptNote(files != null),
      synthesizer: sandboxSynthesizerNote,
    ),
    files: files != null,
    thread: config.worker != null ? 'worker' : 'none',
  );
}
