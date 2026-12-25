// What the engine does for a program: the browser core's guest, behaviour for behaviour - the
// printer, the result, scripts and modules, top-level await, timers, workspace modules, `fs`,
// errors - and the whole `run_js` tool on top of it.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_quickjs/dudko_agent_quickjs.dart';
import 'package:test/test.dart';

import 'helpers.dart';

void main() {
  group('a program', () {
    test('prints and returns its last expression', () async {
      final r = await guest('console.log("hi", {a: [1, "x"]}, new Map([[1, 2]])); 1 + 2');
      expect(r['ok'], isTrue, reason: show(r));
      expect(r['stdout'], 'hi { a: [ 1, "x" ] } Map(1) { 1 => 2 }\n');
      expect(r['result'], 3);
      expect(r['truncated'], isFalse);
    });

    test('console levels, no result for undefined', () async {
      final r = await guest('console.warn("w"); console.error("e"); console.info("i"); undefined');
      expect(r['stdout'], '[warn] w\n[error] e\ni\n');
      expect(r.containsKey('result'), isFalse);
    });

    test('a result is plain data', () async {
      final r = await guest(
        '({ n: 1, s: "x", d: new Date(0), m: new Map([["k", 1]]), big: 2n, '
        'f() {}, nan: NaN, nested: [null, true] })',
      );
      expect(r['result'], {
        'n': 1,
        's': 'x',
        'd': '1970-01-01T00:00:00.000Z',
        'm': [
          ['k', 1],
        ],
        'big': '2n',
        'f': '[Function: f]',
        'nan': 'NaN',
        'nested': [null, true],
      });
    });

    test('a timer cleared before or after the host heard of it does not fire', () async {
      final r = await guest(
        'const a = setTimeout(() => console.log("a"), 5); clearTimeout(a); '
        'const late = setTimeout(() => console.log("late"), 60); '
        'setTimeout(() => clearTimeout(late), 5); '
        'let n = 0; const every = setInterval(() => { if (++n === 3) clearInterval(every) }, 5); '
        'const again = setInterval(() => { clearInterval(again); console.log("once") }, 5); '
        'await new Promise((done) => setTimeout(done, 120)); n',
      );
      expect(r['result'], 3, reason: show(r));
      expect(r['stdout'], 'once\n');
    });

    test('top-level await and timers', () async {
      final r = await guest(
        'let n = 0; const id = setInterval(() => n++, 5);'
        'await new Promise(r => setTimeout(r, 60)); clearInterval(id); n > 2',
      );
      expect(r['result'], isTrue, reason: show(r));
    });

    test('the run ends when nothing is left to run', () async {
      final r = await guest('setTimeout(() => console.log("later"), 20); "now"');
      expect(r['stdout'], 'later\n');
      expect(r['result'], 'now');
    });

    test('a module: its default export', () async {
      final r = await guest('const x = await Promise.resolve(40); export default x + 2');
      expect(r['result'], 42, reason: show(r));
    });

    test('a thrown error: its name, message and the program\'s frames only', () async {
      final r = await guest('function f() { throw new TypeError("bad") }\nf()');
      expect(r['ok'], isFalse);
      final e = errorOf(r);
      expect(e['name'], 'TypeError');
      expect(e['message'], 'bad');
      expect(e['stack'], contains('/main.js'));
      expect(e['stack'], isNot(contains('<sandbox>')));
    });

    test('a rejected promise, an uncaught error in a timer, a thrown non-error', () async {
      expect(
        errorOf(await guest('await Promise.reject(new RangeError("r"))'))['name'],
        'RangeError',
      );
      final t = await guest('setTimeout(() => { throw new Error("in a timer") }, 1); 1');
      expect(errorOf(t)['message'], 'in a timer');
      expect(errorOf(await guest('throw 42'))['message'], 'thrown: 42');
    });

    test('a promise that can never settle', () async {
      final r = await guest('await new Promise(() => {})');
      expect(errorOf(r)['message'], contains('can never settle'));
    });

    test('a syntax error', () async {
      final r = await guest('let = ;');
      expect(errorOf(r)['name'], 'SyntaxError');
    });

    test('onStart is called once, before the program', () async {
      var started = 0;
      final r = await guest('1', onStart: () => started++);
      expect(r['ok'], isTrue);
      expect(started, 1);
    });
  });

  group('workspace modules', () {
    final modules = {
      '/lib/math.js': 'export const twice = (x) => x * 2',
      '/lib/cjs.js':
          'module.exports = { name: __filename, dir: __dirname, up: require("../data.json").v }',
      '/data.json': '{"v": 7}',
      '/main.mjs': 'import { twice } from "./lib/math.js"; export default twice(21)',
    };

    test('import (static and dynamic), require, JSON', () async {
      final r = await guest(
        'import { twice } from "./lib/math.js"; import data from "./data.json";'
        'const cjs = require("./lib/cjs.js"); const m = await import("./main.mjs");'
        'export default [twice(2), data.v, cjs, m.default]',
        modules: modules,
      );
      expect(r['result'], [
        4,
        7,
        {'name': '/lib/cjs.js', 'dir': '/lib', 'up': 7},
        42,
      ], reason: show(r));
    });

    test('a module that is not in the workspace', () async {
      final r = await guest('require("./nope.js")', modules: modules);
      expect(errorOf(r)['message'], contains('no such file in the workspace'));
    });
  });

  group('fs', () {
    test('the host serves the calls it allows', () async {
      final calls = <String>[];
      final r = await guest(
        'const t = await fs.readFile("/a.txt"); await fs.writeFile("/b.txt", t + "!");'
        'export default [t, typeof fs.readdir]',
        hostOps: ['readFile', 'writeFile'],
        hostCall: (op, args) async {
          calls.add('$op $args');
          return op == 'readFile' ? 'text' : null;
        },
      );
      expect(r['result'], ['text', 'undefined'], reason: show(r));
      expect(calls, ['readFile [/a.txt]', 'writeFile [/b.txt, text!]']);
    });

    test('a refused call rejects in the guest with the host\'s sentence', () async {
      final r = await guest(
        'try { await fs.readFile("/x") } catch (e) { console.log(e.message) }',
        hostOps: ['readFile'],
        hostCall: (op, args) async => throw StateError('the person said no'),
      );
      expect(r['stdout'], 'the person said no\n');
    });
  });

  group('the run_js tool', () {
    test('runs a workspace entry in an isolate, with modules and fs', () async {
      final vfs = VirtualFileSystem();
      await vfs.write('/lib.js', 'export const greet = (n) => "hello " + n');
      await vfs.write('/in.txt', 'world');
      await vfs.write(
        '/main.js',
        'import { greet } from "./lib.js"; const n = await fs.readFile("/in.txt");'
            'await fs.writeFile("/out.txt", greet(n)); export default greet(n)',
      );
      final sb = createSandbox(SandboxConfig(worker: quickJsSandboxWorker()), createFileTools(vfs));
      final events = <AgentEvent>[];
      final out =
          await sb.tools[runJsTool]!.execute!(
                {'entry': '/main.js'},
                ToolCallOptions(
                  toolCallId: 'c1',
                  agentRun: ToolRunContext(
                    emit: events.add,
                    addUsage: (_, [_]) {},
                    approve: (name, input, readOnly, [_]) async {},
                  ),
                ),
              )
              as Map;
      expect(out['ok'], isTrue, reason: '$out');
      expect(out['result'], 'hello world');
      expect((await vfs.read('/out.txt'))!.content, 'hello world');
      expect(events.whereType<FileWrittenEvent>().single.path, '/out.txt');
    });

    test('an isolate per run; nothing is left behind', () async {
      final runs = await Future.wait([
        for (var i = 0; i < 4; i++) inWorker('globalThis.x = $i; x'),
      ]);
      expect(runs.map((r) => r.result), [0, 1, 2, 3]);
      expect(liveQuickJsRuntimes(), 0);
    });
  });
}
