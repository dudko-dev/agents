// The run_js sandbox: the limits, the module resolver, what comes back over the port, the worker
// protocol's clock and hard stop, the workspace binding and its consent, the tool, the isolate
// worker, and the run's wiring (the prompts' sentences, a helper without a sandbox of its own).
// Every test named `guard: ...` is a security guard with a mutation check.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

/// A stand-in engine: `code` is a JSON list of steps. It is a [SandboxGuest] like a real one.
Future<Object?> fakeGuest(
  Map<String, Object?> request, {
  required void Function() onStart,
  SandboxHostCall? hostCall,
}) async {
  onStart();
  final out = StringBuffer();
  Object? result;
  var has = false;
  for (final step in (jsonDecode(request['code'] as String) as List).cast<Map<String, Object?>>()) {
    if (step['log'] != null) out.writeln(step['log']);
    if (step.containsKey('result')) {
      result = step['result'];
      has = true;
    }
    if (step['hang'] == true) await Completer<void>().future;
    if (step['spin'] != null) {
      // Spins and, now and then, writes how far it got: a file that stops changing is a guest
      // that stopped.
      final beat = File('${step['spin']}');
      var n = 0;
      while (n >= 0) {
        n += 1;
        if (n % 2000000 == 0) beat.writeAsStringSync('$n');
      }
    }
    if (step['call'] != null) {
      try {
        result = await hostCall!('${step['call']}', (step['args'] as List?) ?? const []);
        has = true;
      } catch (e) {
        return {
          'ok': false,
          'stdout': '$out',
          'error': {'name': 'Error', 'message': '$e'},
          'truncated': false,
          'durationMs': 0,
        };
      }
    }
    if (step['throw'] != null) {
      return {
        'ok': false,
        'stdout': '$out',
        'error': {'name': 'TypeError', 'message': step['throw'], 'stack': 'at /main.js:1'},
        'truncated': false,
        'durationMs': 0,
      };
    }
  }
  return {'ok': true, 'stdout': '$out', 'result': ?(has ? result : null), 'truncated': false};
}

Future<SandboxGuest> loadFakeGuest() async => fakeGuest;

String program(List<Map<String, Object?>> steps) => jsonEncode(steps);

/// Two ends of a channel in memory, messages copied as a structured clone would copy them.
class MemoryPort extends SandboxPort {
  MemoryPort? other;
  void Function(Object? message)? _on;
  void Function(String reason)? onClose;
  bool terminated = false;
  final posted = <Object?>[];

  @override
  void post(Object? message) {
    posted.add(message);
    final copy = jsonDecode(jsonEncode(message));
    Timer.run(() {
      if (terminated || (other?.terminated ?? true)) return;
      other?._on?.call(copy);
    });
  }

  @override
  void listen(void Function(Object? message) onMessage, [void Function(String reason)? onClose]) {
    _on = onMessage;
    this.onClose = onClose;
  }

  @override
  void terminate() => terminated = true;

  /// What the agent's side receives, posted from the worker's side.
  void deliver(Object? message) => _on?.call(message);
}

/// A worker served in memory by [serveSandbox] with the fake engine.
MemoryPort fakeWorker() {
  final parent = MemoryPort();
  final child = MemoryPort();
  parent.other = child;
  child.other = parent;
  serveSandbox(child, loadFakeGuest);
  return parent;
}

SandboxRequest req(String code, {int timeoutMs = 200}) => SandboxRequest(
  code: code,
  limits: resolveSandboxLimits(timeoutMs: timeoutMs),
);

ToolCallOptions callOptions({
  AbortSignal? signal,
  List<String>? asked,
  Set<String> deny = const {},
  List<AgentEvent>? events,
}) => ToolCallOptions(
  toolCallId: 'c1',
  abortSignal: signal,
  agentRun: ToolRunContext(
    emit: (e) => events?.add(e),
    addUsage: (_, [_]) {},
    approve: (name, input, readOnly, [_]) async {
      asked?.add('$name ${jsonEncode(input)}');
      if (deny.contains(name)) throw StateError('the person said no to $name');
    },
  ),
);

void main() {
  group('limits', () {
    test('guard: the limits are defaulted, floored and capped', () {
      final d = resolveSandboxLimits();
      expect(d.timeoutMs, 5000);
      expect(d.memoryLimitBytes, 32 * 1024 * 1024);
      expect(d.maxOutputChars, 8000);
      expect(d.maxCodeChars, 100000);
      final high = resolveSandboxLimits(
        timeoutMs: 10e9,
        memoryLimitBytes: 1 << 40,
        maxOutputChars: 1 << 30,
        maxCodeChars: 1 << 30,
      );
      expect(high.timeoutMs, 60000);
      expect(high.memoryLimitBytes, 256 * 1024 * 1024);
      expect(high.maxOutputChars, 100000);
      expect(high.maxCodeChars, 1000000);
      final low = resolveSandboxLimits(timeoutMs: 1, memoryLimitBytes: 5, maxOutputChars: 3);
      expect(low.timeoutMs, 50);
      expect(low.memoryLimitBytes, 16 * 1024 * 1024);
      expect(low.maxOutputChars, 200);
      expect(resolveSandboxLimits(timeoutMs: -4).timeoutMs, 5000);
      expect(resolveSandboxLimits(timeoutMs: double.nan).timeoutMs, 5000);
    });

    test('the prompt sentences are the TypeScript cores\' word for word', () {
      expect(
        sandboxPromptNote(false),
        'run_js runs JavaScript you wrote in an isolated sandbox and returns what it printed (console.log) and the value of its last expression. '
        'It is plain JavaScript on QuickJS (ES2023, top-level await), not Node and not a browser: no network, no npm packages, no process, no files. '
        'Never say that code was run, tested or printed something unless run_js was called and returned it: quote its real output, and if it was not run, say so.',
      );
      expect(sandboxPromptNote(true), contains('; workspace files are reachable by relative path'));
    });
  });

  group('modules', () {
    test('guard: only workspace files by path, never above the root, three extensions', () {
      expect(resolveModulePath('/src/main.js', './lib.js'), '/src/lib.js');
      expect(resolveModulePath('/src/main.js', '../data.json'), '/data.json');
      expect(resolveModulePath('/main.js', '/a/b.mjs'), '/a/b.mjs');
      for (final bad in [
        'lodash',
        'node:fs',
        '../../etc/passwd.js',
        './a\\b.js',
        './a\u0000.js',
        './lib.ts',
        'https://x.test/a.js',
      ]) {
        expect(() => resolveModulePath('/main.js', bad), throwsFormatException, reason: bad);
      }
      expect(
        () => resolveModulePath('/main.js', '../x.js'),
        throwsA(isA<FormatException>().having((e) => e.message, 'message', contains('leaves the'))),
      );
    });

    test('the specifiers a source names', () {
      expect(
        moduleSpecifiersOf(
          "import a from './a.js'\nexport { b } from \"./b.mjs\"\nconst c = require('./c.json')\nawait import('./d.js')",
        ),
        unorderedEquals(['./a.js', './b.mjs', './c.json', './d.js']),
      );
    });
  });

  group('what comes back', () {
    final limits = resolveSandboxLimits(maxOutputChars: 300);

    test('guard: stdout and result are capped, the result re-parsed as plain data', () {
      final r = sanitizeSandboxResult({
        'ok': true,
        'stdout': 'x' * 1000,
        'result': {'big': 'y' * 1000},
        'durationMs': 7,
      }, limits);
      expect(r.stdout.length, 300);
      expect(r.truncated, isTrue);
      expect(r.result, isA<String>());
      expect((r.result as String).length, 200);
      final small = sanitizeSandboxResult({
        'ok': true,
        'stdout': 'hi\n',
        'result': [1, 'a'],
      }, limits);
      expect(small.result, [1, 'a']);
      expect(small.truncated, isFalse);
      expect(small.toJson().containsKey('result'), isTrue);
      expect(sanitizeSandboxResult({'ok': true, 'stdout': ''}, limits).toJson(), {
        'ok': true,
        'stdout': '',
        'truncated': false,
        'durationMs': 0,
      });
    });

    test('guard: an error is clipped and makes the run not ok, whatever ok says', () {
      final r = sanitizeSandboxResult({
        'ok': true,
        'error': {'name': 'N' * 500, 'message': 'm' * 9000, 'stack': 's' * 9000},
      }, limits);
      expect(r.ok, isFalse);
      expect(r.error!.name.length, 200);
      expect(r.error!.message.length, 4000);
      expect(r.error!.stack!.length, 4000);
      expect(sanitizeSandboxResult('garbage', limits).error!.message, 'the run failed');
      expect(sanitizeSandboxResult({'ok': 'yes'}, limits).ok, isFalse);
      expect(sanitizeSandboxResult({'ok': true, 'durationMs': -3}, limits).durationMs, 0);
    });
  });

  group('the worker protocol', () {
    test('a run: printed text and the result come back', () async {
      final r = await runInWorker(
        fakeWorker(),
        req(
          program([
            {'log': 'hello'},
            {'result': 42},
          ]),
        ),
      );
      expect(r.ok, isTrue);
      expect(r.stdout, 'hello\n');
      expect(r.result, 42);
    });

    test('guard: a guest that does not stop is killed at timeoutMs + the grace', () async {
      final port = fakeWorker();
      final watch = Stopwatch()..start();
      final r = await runInWorker(
        port,
        req(
          program([
            {'hang': true},
          ]),
          timeoutMs: 100,
        ),
        graceMs: 50,
      );
      expect(r.ok, isFalse);
      expect(r.error!.name, 'TimeoutError');
      expect(r.error!.message, contains('was killed after 100 ms'));
      expect(port.terminated, isTrue, reason: 'the worker is terminated');
      expect(watch.elapsedMilliseconds, lessThan(2000));
    });

    test('guard: a worker that never starts is given up after startupMs', () async {
      final silent = MemoryPort();
      await expectLater(
        runInWorker(silent, req('[]'), startupMs: 50),
        throwsA(isA<SandboxUnavailableError>()),
      );
      expect(silent.terminated, isTrue);
    });

    test('guard: the clock stops while the agent\'s side serves a file call', () async {
      final r = await runInWorker(
        fakeWorker(),
        req(
          program([
            {
              'call': 'readFile',
              'args': ['/a.txt'],
            },
          ]),
          timeoutMs: 100,
        ),
        graceMs: 20,
        hostCall: (op, args) async {
          // A consent prompt the person takes their time with.
          await Future<void>.delayed(const Duration(milliseconds: 400));
          return 'text of ${args.first}';
        },
      );
      expect(r.ok, isTrue, reason: '${r.toJson()}');
      expect(r.result, 'text of /a.txt');
    });

    test('guard: a stop aborts the run and terminates the worker', () async {
      final port = fakeWorker();
      final stop = AbortController();
      final run = runInWorker(
        port,
        req(
          program([
            {'hang': true},
          ]),
          timeoutMs: 5000,
        ),
        signal: stop.signal,
      );
      await Future<void>.delayed(const Duration(milliseconds: 30));
      stop.abort();
      await expectLater(run, throwsA(isA<AbortError>()));
      expect(port.terminated, isTrue);
    });

    test('guard: a file call with no files is refused on the agent\'s side', () async {
      final r = await runInWorker(
        fakeWorker(),
        req(
          program([
            {
              'call': 'readFile',
              'args': ['/etc/passwd'],
            },
          ]),
        ),
      );
      expect(r.ok, isFalse);
      expect(r.error!.message, contains('this sandbox has no files'));
    });

    test('guard: a worker that crashes ends the run; an engine that is missing says so', () async {
      final crash = MemoryPort();
      final run = runInWorker(crash, req('[]'));
      crash.onClose!('boom');
      final r = await run;
      expect(r.error!.name, 'SandboxError');
      expect(r.error!.message, contains('stopped unexpectedly: boom'));
      final missing = MemoryPort();
      final run2 = runInWorker(missing, req('[]'));
      missing.deliver({'type': 'failed', 'code': 'peer-missing', 'message': 'no engine'});
      await expectLater(
        run2,
        throwsA(
          isA<SandboxUnavailableError>().having((e) => e.message, 'message', contains('no engine')),
        ),
      );
    });

    test('guard: what the worker says is done is sanitized on the agent\'s side', () async {
      final liar = MemoryPort();
      final run = runInWorker(liar, req('[]'));
      liar.deliver({'type': 'started'});
      liar.deliver({
        'type': 'done',
        'result': {'ok': true, 'stdout': 'z' * 50000, 'result': 'r' * 50000},
      });
      final r = await run;
      expect(r.stdout.length, 8000);
      expect(r.truncated, isTrue);
      expect(jsonEncode(r.toJson()).length, lessThan(9000));
    });

    test('the queue runs at most N at once', () async {
      final q = createSandboxQueue(2);
      var active = 0;
      var peak = 0;
      await Future.wait([
        for (var i = 0; i < 6; i++)
          q(() async {
            active += 1;
            peak = active > peak ? active : peak;
            await Future<void>.delayed(const Duration(milliseconds: 10));
            active -= 1;
          }),
      ]);
      expect(peak, 2);
    });
  });

  group('the workspace', () {
    late VirtualFileSystem vfs;
    setUp(() async {
      vfs = VirtualFileSystem();
      await vfs.write('/lib.js', "export const x = 1; import './data.json'");
      await vfs.write('/data.json', '{"a":1}');
      await vfs.write('/note.txt', 'hello');
      await vfs.write('/pic.png', Uint8ListLike.png);
    });

    test('guard: the guest gets only the operations the agent has tools for', () {
      final readOnly = sandboxFilesOf(
        createFileTools(vfs, const FileToolsOptions(readOnly: true)),
      )!;
      expect(sandboxHostOps(readOnly), ['readFile', 'readdir']);
      final all = sandboxFilesOf(createFileTools(vfs))!;
      expect(sandboxHostOps(all), ['readFile', 'writeFile', 'readdir']);
      expect(sandboxFilesOf({'note': defineTool(description: 'x', execute: (_, _) => 1)}), isNull);
      // A delete tool binds nothing, and never decides which file system the guest gets.
      final other = VirtualFileSystem();
      final mixed = sandboxFilesOf({
        'x_delete': createFileTools(other, const FileToolsOptions(prefix: 'x_'))['x_delete']!,
        ...createFileTools(vfs, const FileToolsOptions(readOnly: true)),
      })!;
      expect(identical(mixed.vfs, vfs), isTrue);
      expect(sandboxHostOps(mixed), ['readFile', 'readdir']);
    });

    test('guard: every file call passes the consent gate under the file tool\'s name', () async {
      final files = sandboxFilesOf(createFileTools(vfs))!;
      final asked = <String>[];
      final host = createFileHost(files, (name, input, ro) async {
        asked.add('$name $ro');
        if (name == files.write) throw StateError('denied');
      });
      expect(await host('readFile', ['/note.txt']), 'hello');
      await vfs.write('/bare.txt', 'aGk', encoding: 'base64');
      expect(await host('readFile', ['/bare.txt']), 'hi');
      asked.removeLast();
      await expectLater(host('writeFile', ['/out.txt', 'x']), throwsStateError);
      expect(await vfs.read('/out.txt'), isNull, reason: 'a denied write writes nothing');
      expect(asked, ['${files.read} true', '${files.write} false']);
    });

    test('guard: paths, sizes and kinds of the guest\'s file calls', () async {
      final files = sandboxFilesOf(createFileTools(vfs))!;
      final host = createFileHost(files, null);
      for (final bad in [
        ['readFile', '../../etc/passwd'],
        ['readFile', ''],
        ['readFile', 42],
        ['readFile', '/pic.png'],
        ['readFile', '/missing.txt'],
        ['writeFile', '/../x'],
        ['unlink', '/note.txt'],
      ]) {
        await expectLater(host('${bad[0]}', [bad[1]]), throwsStateError, reason: '$bad');
      }
      await expectLater(
        host('writeFile', ['/big.txt', 'x' * (sandboxMaxFileChars + 1)]),
        throwsStateError,
      );
      await expectLater(host('writeFile', ['/n.txt', 7]), throwsStateError);
      expect(await vfs.read('/big.txt'), isNull);
    });

    test('the modules a program names are handed over, followed through their imports', () async {
      final files = sandboxFilesOf(createFileTools(vfs))!;
      final modules = await collectModules(
        files,
        "import { x } from './lib.js'; import '../../etc/passwd.js'; import './gone.js'",
        '/main.js',
        null,
        100000,
      );
      expect(modules.keys, unorderedEquals(['/lib.js', '/data.json']));
    });
  });

  group('the tool', () {
    test('guard: without a worker every call is refused, and the tool runs code', () async {
      final warned = <String>[];
      final sb = createSandbox(const SandboxConfig(), const {}, warned.add);
      expect(warned.single, contains('no sandbox.worker'));
      final tool = sb.tools[runJsTool]!;
      expect(tool.codeExecution, isTrue);
      await expectLater(
        Future.sync(() => tool.execute!({'code': '1'}, callOptions())),
        throwsA(isA<SandboxUnavailableError>()),
      );
    });

    test('guard: code or entry, never both; the code\'s size', () async {
      final sb = createSandbox(SandboxConfig(worker: fakeWorker, maxCodeChars: 100));
      final run = sb.tools[runJsTool]!.execute!;
      for (final bad in [
        <String, Object?>{},
        {'code': '  '},
        {'entry': '/main.js'},
        {'code': 'x' * 101},
      ]) {
        await expectLater(
          Future.sync(() => run(bad, callOptions())),
          throwsStateError,
          reason: '$bad',
        );
      }
      expect(sb.tools[runJsTool]!.inputSchema['required'], ['code']);
      final both = VirtualFileSystem();
      await both.write('/main.js', '[]');
      final withFiles = createSandbox(SandboxConfig(worker: fakeWorker), createFileTools(both));
      await expectLater(
        Future.sync(
          () => withFiles.tools[runJsTool]!.execute!({
            'code': '[]',
            'entry': '/main.js',
          }, callOptions()),
        ),
        throwsStateError,
      );
    });

    test(
      'guard: the guest writes through the gate, and the write is an event of the run',
      () async {
        final vfs = VirtualFileSystem();
        await vfs.write(
          '/main.js',
          program([
            {
              'call': 'writeFile',
              'args': ['/out.txt', 'made'],
            },
          ]),
        );
        final tools = createFileTools(vfs);
        final sb = createSandbox(SandboxConfig(worker: fakeWorker), tools);
        expect(sb.files, isTrue);
        final asked = <String>[];
        final events = <AgentEvent>[];
        final out =
            await sb.tools[runJsTool]!.execute!({
                  'entry': '/main.js',
                }, callOptions(asked: asked, events: events))
                as Map;
        expect(out['ok'], isTrue, reason: '$out');
        expect((await vfs.read('/out.txt'))!.content, 'made');
        expect(asked.where((a) => a.contains('/out.txt')), hasLength(1));
        expect(events.whereType<FileWrittenEvent>().single.path, '/out.txt');
        final denied =
            await sb.tools[runJsTool]!.execute!({
                  'entry': '/main.js',
                }, callOptions(deny: {sandboxFilesOf(tools)!.write!}))
                as Map;
        expect(denied['ok'], isFalse);
        final entry = sb.tools[runJsTool]!.execute!;
        await expectLater(
          Future.sync(() => entry({'entry': '/note.txt'}, callOptions())),
          throwsStateError,
        );
      },
    );

    test('files: false binds nothing, whatever is mounted', () {
      final sb = createSandbox(
        SandboxConfig(worker: fakeWorker, files: false),
        createFileTools(VirtualFileSystem()),
      );
      expect(sb.files, isFalse);
      expect(sb.notes.executor, contains(', no files'));
    });
  });

  group('the isolate worker', () {
    test('a run in an isolate', () async {
      final r = await runInWorker(
        sandboxIsolateWorker(loadFakeGuest)(),
        req(
          program([
            {'log': 'from the isolate'},
            {'result': true},
          ]),
          timeoutMs: 2000,
        ),
      );
      expect(r.stdout, 'from the isolate\n');
      expect(r.result, true);
    });

    test('guard: a guest that spins is killed with its isolate', () async {
      final dir = Directory.systemTemp.createTempSync('run_js');
      addTearDown(() => dir.deleteSync(recursive: true));
      final beat = File('${dir.path}/beat');
      final r = await runInWorker(
        sandboxIsolateWorker(loadFakeGuest)(),
        req(
          program([
            {'spin': beat.path},
          ]),
          timeoutMs: 300,
        ),
        graceMs: 50,
      );
      expect(r.error!.name, 'TimeoutError');
      expect(beat.existsSync(), isTrue, reason: 'the guest ran');
      await Future<void>.delayed(const Duration(milliseconds: 200));
      final then = beat.readAsStringSync();
      await Future<void>.delayed(const Duration(milliseconds: 600));
      expect(beat.readAsStringSync(), then, reason: 'the spinning guest is gone with its isolate');
    });
  });

  group('in a run', () {
    test('guard: the prompts carry the sentences only while run_js is the sandbox\'s; a helper '
        'never mounts a sandbox of its own', () async {
      final server = await startLocalOpenAI((req) {
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
        if (userOf(req).contains('SUBTASK')) return const ScriptedReply(text: 'helper done');
        final results = toolResults(req);
        if (results.isEmpty) {
          return ScriptedReply(
            toolCalls: [
              (
                name: 'run_js',
                args: {
                  'code': program([
                    {'log': 'ran'},
                    {'result': 3},
                  ]),
                },
              ),
            ],
          );
        }
        if (results.length == 1) {
          return const ScriptedReply(
            toolCalls: [
              (
                name: 'spawn_subagent',
                args: {
                  'task': 'SUBTASK: think',
                  'tools': ['note'],
                },
              ),
            ],
          );
        }
        return const ScriptedReply(text: 'done');
      });
      addTearDown(server.close);
      final agent = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            model: 'm',
            baseURL: server.baseURL,
          ),
          sandbox: SandboxConfig(worker: fakeWorker),
          tools: {
            'note': defineTool(
              description: 'Keep a note.',
              readOnly: true,
              execute: (_, _) => 'ok',
            ),
          },
          subagents: const SubagentsConfig(dynamic: true),
          toolApproval: const ToolApprovalConfig(mode: ToolApprovalMode.autopilot),
          planning: false,
          synthesize: false,
          logLevel: 'silent',
        ),
      );
      await agent.run('Compute it');
      final first = server.requests.firstWhere((r) => stageOf(r) == 'executor');
      expect(systemOf(first), contains(sandboxPromptNote(false)));
      expect(toolResults(server.requests[1]).first, contains('ran'));
      final helper = server.requests.where((r) => userOf(r).contains('SUBTASK')).toList();
      expect(helper, isNotEmpty);
      for (final r in helper) {
        expect(toolNames(r), isNot(contains('run_js')));
        expect(systemOf(r), isNot(contains('run_js runs JavaScript')));
      }

      // A host tool of the same name replaces it: no sentences about a sandbox that is not there.
      server.requests.clear();
      final replaced = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            model: 'm',
            baseURL: server.baseURL,
          ),
          sandbox: true,
          tools: {'run_js': defineTool(description: 'Mine.', execute: (_, _) => 'mine')},
          planning: false,
          synthesize: false,
          logLevel: 'silent',
        ),
      );
      await replaced.run('Hi');
      expect(systemOf(server.requests.first), isNot(contains('run_js runs JavaScript')));
    });
  });
}

/// A few bytes of a PNG for a binary file of the workspace.
abstract final class Uint8ListLike {
  static final png = base64Decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  );
}
