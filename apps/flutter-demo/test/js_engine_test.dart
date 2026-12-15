// run_js on this platform's engine, as the demo mounts it: the core's sandbox with the app's
// limits, its guest in an isolate of its own (QuickJS compiled by dudko_agent_quickjs' build
// hook), bound to the workspace through the demo's file tools. The engine's own guards are
// dudko_agent_quickjs' tests; these check the demo's wiring end to end.
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_demo/app/tools_ui.dart';
import 'package:dudko_agent_demo/engines/js.dart';
import 'package:flutter_test/flutter_test.dart';

SandboxConfig _config() => SandboxConfig(
  worker: jsWorker(),
  timeoutMs: sandboxTimeoutMs,
  memoryLimitBytes: sandboxMemoryLimitBytes,
  maxOutputChars: sandboxMaxOutputChars,
  maxCodeChars: sandboxMaxCodeChars,
);

var _n = 0;

Future<Object?> _run(Sandbox sandbox, String code) async =>
    await sandbox.tools[runJsTool]!.execute!({
      'code': code,
    }, ToolCallOptions(toolCallId: 'js${_n++}'));

String _text(Object? result) => '$result';

void main() {
  test('runs a program: what it printed and its last expression', () async {
    final sandbox = createSandbox(_config());
    expect(sandbox.thread, 'worker');
    final out = _text(
      await _run(sandbox, 'console.log("sum", [1, 2, 3].reduce((a, b) => a + b)); 6 * 7'),
    );
    expect(out, contains('sum 6'));
    expect(out, contains('42'));
  });

  test('reads and writes the workspace through the file tools', () async {
    final files = VirtualFileSystem();
    await files.write('/data/prices.json', '[3, 4.5, 10]');
    final sandbox = createSandbox(_config(), createFileTools(files));
    expect(sandbox.files, isTrue);
    final out = _text(
      await _run(
        sandbox,
        'const p = JSON.parse(await fs.readFile("/data/prices.json"));\n'
        'await fs.writeFile("/data/total.txt", String(p.reduce((a, b) => a + b)));\n'
        'p.length',
      ),
    );
    expect(out, contains('3'));
    expect((await files.read('/data/total.txt'))?.content, '17.5');
  });

  test('a program past the time limit is stopped', () async {
    final sandbox = createSandbox(_config());
    final out = _text(await _run(sandbox, 'while (true) {}'));
    expect(out, contains('TimeoutError'));
  }, timeout: const Timeout(Duration(seconds: 60)));

  test('no network, no host: fetch and require of a package are not there', () async {
    final sandbox = createSandbox(_config());
    expect(_text(await _run(sandbox, 'typeof fetch')), contains('undefined'));
    expect(_text(await _run(sandbox, 'require("fs")')), contains('the sandbox has no packages'));
  });
}
