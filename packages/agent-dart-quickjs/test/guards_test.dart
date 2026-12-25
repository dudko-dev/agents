// The engine's guards. A security boundary: every test here is named `guard: ...`, and each guard
// was mutation-checked (the guard broken, the test seen failing, the guard restored) - the
// package's CLAUDE.md lists the mutations.
//
// Run with --concurrency=1: the count of live runtimes is the process's.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_quickjs/dudko_agent_quickjs.dart';
import 'package:test/test.dart';

import 'helpers.dart';

/// Waits until every runtime is freed (a killed run's by its finalizer, after a collection).
Future<int> settledRuntimes({Duration within = const Duration(seconds: 10)}) async {
  final until = DateTime.now().add(within);
  var junk = <List<int>>[];
  while (liveQuickJsRuntimes() > 0 && DateTime.now().isBefore(until)) {
    // Garbage, so that the isolate group's heap is collected and finalizers run.
    junk = [for (var i = 0; i < 2000; i++) List<int>.filled(1000, i)];
    await Future<void>.delayed(const Duration(milliseconds: 50));
  }
  junk.clear();
  return liveQuickJsRuntimes();
}

void main() {
  group('time', () {
    test('guard: a loop is stopped at timeoutMs by the engine itself, not by the kill', () async {
      final clock = Stopwatch()..start();
      // A grace far longer than the limit: only the engine's own stop can end the run in time.
      final r = await inWorker('while (true) {}', timeoutMs: 300, graceMs: 20000);
      expect(r.error?.name, 'TimeoutError', reason: '${r.toJson()}');
      expect(r.error?.message, 'the run was stopped after 300 ms (timeoutMs)');
      expect(clock.elapsedMilliseconds, lessThan(5000));
    });

    test('guard: a loop in a timer callback or a promise job is stopped too', () async {
      for (final code in [
        'setTimeout(() => { while (true) {} }, 10)',
        'await Promise.resolve(); for (;;) {}',
        'new Promise((r) => r()).then(() => { for (;;) {} })',
      ]) {
        final r = await inWorker(code, timeoutMs: 300, graceMs: 2000);
        expect(r.error?.message, 'the run was stopped after 300 ms (timeoutMs)', reason: code);
      }
    });

    test('guard: waiting on timers counts against the wall clock', () async {
      final r = await guest('setTimeout(() => console.log("too late"), 5000); "x"', timeoutMs: 300);
      expect(errorOf(r)['name'], 'TimeoutError', reason: show(r));
      expect(r['stdout'], '');
    });

    test('guard: the clock stops while a file call waits', () async {
      final r = await guest(
        'const t = await fs.readFile("/slow"); t',
        timeoutMs: 200,
        hostOps: ['readFile'],
        hostCall: (op, args) => Future.delayed(const Duration(milliseconds: 600), () => 'done'),
      );
      expect(r['ok'], isTrue, reason: show(r));
      expect(r['result'], 'done');
    });
  });

  group('memory', () {
    test('guard: the memory limit holds, and says so', () async {
      for (final code in [
        'let a = []; while (true) a.push("x".repeat(1000))',
        'new ArrayBuffer(64 * 1024 * 1024)',
        '"x".repeat(1 << 20).repeat(64)',
      ]) {
        final r = await guest(code, memoryLimitBytes: 16 << 20);
        expect(r['ok'], isFalse, reason: code);
        expect(errorOf(r)['message'], contains('memoryLimitBytes: 16777216'), reason: show(r));
      }
      // Under the limit, the same program runs.
      final fits = await guest(
        'new ArrayBuffer(4 * 1024 * 1024).byteLength',
        memoryLimitBytes: 16 << 20,
      );
      expect(fits['result'], 4 * 1024 * 1024);
    });

    test('guard: a timer cleared before the host heard of it is not queued', () async {
      // Between two entries into the guest nothing drains the queue for the host: it has to stay
      // bounded by itself. What is not queued never becomes a timer of the host.
      final asked = <Duration>[];
      final r = await runZoned(
        () => guest(
          'for (let i = 0; i < 100; i++) clearTimeout(setTimeout(() => {}, 12345)); "done"',
          timeoutMs: 20000,
        ),
        zoneSpecification: ZoneSpecification(
          createTimer: (self, parent, zone, duration, callback) {
            asked.add(duration);
            return parent.createTimer(zone, duration, callback);
          },
        ),
      );
      expect(r['result'], 'done', reason: show(r));
      expect(asked.where((d) => d.inMilliseconds > 12000 && d.inMilliseconds <= 12345), isEmpty);
    });

    test('guard: file calls that wait count against the memory limit', () async {
      Future<Map<Object?, Object?>> writes(String code) => guest(
        'const big = "x".repeat(900000); $code',
        memoryLimitBytes: 16 << 20,
        hostOps: ['writeFile'],
        hostCall: (op, args) async => null,
      );
      // Queued and never waited for: what is held for them is the run's memory.
      final queued = await writes(
        'const all = []; for (let i = 0; i < 100; i++) all.push(fs.writeFile("/f", big)); '
        'await Promise.all(all); "done"',
      );
      expect(queued['ok'], isFalse, reason: show(queued));
      expect(errorOf(queued)['message'], contains('memoryLimitBytes: 16777216'));
      // Waited for one at a time, each is given back when it is settled.
      final inTurn = await writes(
        'for (let i = 0; i < 100; i++) await fs.writeFile("/f", big); "done"',
      );
      expect(inTurn['result'], 'done', reason: show(inTurn));
    });

    test('guard: a module path is resolved only within the memory left', () async {
      final r = await guest(
        'require("./" + "a/".repeat(1 << 20) + "x.js")',
        memoryLimitBytes: 16 << 20,
        modules: {'/x.js': ''},
      );
      expect(errorOf(r)['message'], contains('memoryLimitBytes: 16777216'), reason: show(r));
    });
  });

  group('stack', () {
    test('guard: deep recursion is the guest\'s RangeError, and the process goes on', () async {
      final r = await guest('function f(n) { return f(n + 1) + 1 } f(0)');
      expect(errorOf(r)['name'], 'RangeError');
      expect(errorOf(r)['message'], 'Maximum call stack size exceeded');
      // Deep nesting in the parser and in JSON is bounded by the same limit.
      final p = await guest('eval("[".repeat(200000))');
      expect(p['ok'], isFalse, reason: show(p));
      final j = await guest('JSON.parse("[".repeat(200000))');
      expect(j['ok'], isFalse, reason: show(j));
      expect((await guest('1 + 1'))['result'], 2);
    });
  });

  group('no host access', () {
    test('guard: no std / os / Node / browser globals', () async {
      final r = await guest(
        '["std", "os", "process", "require", "fetch", "XMLHttpRequest", "WebSocket", "Deno", '
        '"Bun", "scriptArgs", "print", "bjson", "Worker"].map(n => n + ":" + typeof globalThis[n])',
      );
      expect(r['result'], [
        'std:undefined',
        'os:undefined',
        'process:undefined',
        // The bootstrap's own: workspace modules by path, nothing else.
        'require:function',
        'fetch:undefined',
        'XMLHttpRequest:undefined',
        'WebSocket:undefined',
        'Deno:undefined',
        'Bun:undefined',
        'scriptArgs:undefined',
        'print:undefined',
        'bjson:undefined',
        'Worker:undefined',
      ], reason: show(r));
    });

    test('guard: modules only by workspace path, never above the root, three extensions', () async {
      const files = {'/lib/a.js': 'export default 1'};
      Future<String> refusal(String code) async {
        final r = await guest(code, modules: files, filename: '/lib/main.js');
        expect(r['ok'], isFalse, reason: '$code: ${show(r)}');
        return '${errorOf(r)['message']}';
      }

      for (final spec in ['std', 'os', 'node:fs', 'fs', 'qjs:std', 'https://x.example/a.js']) {
        expect(await refusal('await import("$spec")'), contains('the sandbox has no packages'));
        expect(await refusal('require("$spec")'), contains('the sandbox has no packages'));
      }
      expect(
        await refusal('await import("../../x.js")'),
        contains('the path leaves the workspace'),
      );
      expect(await refusal('require("./a.sh")'), contains('only .js, .mjs, .json files'));
      expect(await refusal('require("/etc/passwd.js")'), contains('no such file in the workspace'));
      expect(await refusal('import x from "std"; x'), contains('the sandbox has no packages'));
      final none = await guest('await import("./a.js")');
      expect(errorOf(none)['message'], contains('this sandbox has no files'));
      final ok = await guest(
        '(await import("./a.js")).default',
        modules: files,
        filename: '/lib/main.js',
      );
      expect(ok['result'], 1, reason: show(ok));
    });

    test('guard: Atomics.wait never blocks the isolate', () async {
      final r = await guest('Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000)');
      expect(r['ok'], isFalse, reason: show(r));
      expect(errorOf(r)['name'], 'TypeError');
    });

    test('guard: fs only for the operations the host serves, at most 500 calls a run', () async {
      final none = await guest('typeof fs');
      expect(none['result'], 'undefined');
      final calls = <String>[];
      final r = await guest(
        'let n = 0, err; try { for (;;) { await fs.readFile("/a"); n++ } } catch (e) { err = e.message }'
        '[n, err, typeof fs.writeFile]',
        hostOps: ['readFile'],
        hostCall: (op, args) async {
          calls.add(op);
          return 'x';
        },
      );
      expect(r['result'], [
        500,
        'too many file operations in one run (limit 500)',
        'undefined',
      ], reason: show(r));
      expect(calls, hasLength(500));
      // Ops the request names but no host serves are not there either.
      final unserved = await guest('typeof fs', hostOps: ['readFile']);
      expect(unserved['result'], 'undefined');
    });
  });

  group('output', () {
    test('guard: what the guest prints is capped, and said to be', () async {
      final r = await guest(
        'for (let i = 0; i < 1e5; i++) console.log("line " + i)',
        maxOutputChars: 500,
      );
      expect((r['stdout']! as String).length, lessThanOrEqualTo(500));
      expect(r['truncated'], isTrue);
      final wide = await guest(
        'for (let i = 0; i < 1e4; i++) console.log("ж😀".repeat(50))',
        maxOutputChars: 300,
      );
      expect((wide['stdout']! as String).runes.length, lessThanOrEqualTo(300));
      expect(wide['truncated'], isTrue);
    });

    test('guard: the result is capped, and said to be', () async {
      final r = await guest('"y".repeat(100000)', maxOutputChars: 1000);
      expect((r['result']! as String).length, lessThanOrEqualTo(1000));
      expect(r['truncated'], isTrue);
      // Many small values: the serialized whole is what is capped (then it is text).
      final many = await guest(
        'Array.from({ length: 5000 }, (_, i) => "item " + i)',
        maxOutputChars: 1000,
      );
      expect(many['result'], isA<String>(), reason: show(many));
      expect((many['result']! as String).length, lessThanOrEqualTo(1000));
      expect(many['truncated'], isTrue);
    });
  });

  group('the isolate', () {
    test('guard: a run frees its runtime when it ends', () async {
      for (final code in ['1', 'throw 1', 'while (true) {}', '"x".repeat(1 << 30)']) {
        await guest(code, timeoutMs: 100);
        expect(liveQuickJsRuntimes(), 0, reason: code);
      }
    });

    test('guard: a stop kills the isolate at once, nothing calls back into it, and its runtime '
        'is freed', () async {
      final stop = AbortController();
      final clock = Stopwatch()..start();
      Timer(const Duration(milliseconds: 300), stop.abort);
      // The guest prints all the time: were the console a call into Dart, a call made after the
      // kill would abort the process.
      await expectLater(
        inWorker('let i = 0; for (;;) console.log(i++)', timeoutMs: 1500, signal: stop.signal),
        throwsA(isA<AbortError>()),
      );
      expect(clock.elapsedMilliseconds, lessThan(1200));
      expect(liveQuickJsRuntimes(), greaterThan(0), reason: 'the guest is still in its loop');
      // The guest stops itself at its own limit; the isolate then dies, and its runtime is freed.
      expect(await settledRuntimes(), 0);
      // And the process is fine.
      expect((await inWorker('6 * 7')).result, 42);
    });
  });
}
