// Where the storage contract (packages/agent-protocol/storage) and the monorepo's Playwright are,
// seen from a test: these tests run inside the monorepo and read the contract's own scenarios.
import 'dart:io';

final Directory protocolDir = Directory('../agent-protocol');
final Directory contractDir = Directory('../agent-protocol/storage');

final bool onCi = Platform.environment['CI'] != null;

/// Why the contract cannot be run from here, or null if it can.
String? contractProblem() {
  if (!File('${contractDir.path}/src/cli.ts').existsSync()) {
    return 'the contract is not beside this package';
  }
  if (!Directory('${protocolDir.path}/node_modules/ajv').existsSync()) {
    return "the contract's dependencies are not installed (pnpm install)";
  }
  if (!Directory('../agent-web-react/node_modules/@playwright/test').existsSync()) {
    return 'Playwright is not installed (pnpm install): the runner needs a browser';
  }
  return null;
}

/// Compiles a page the Node scripts load (`web/<name>.dart`), into [dir]; returns the script's path.
Future<String> compilePage(Directory dir, String name) async {
  final out = '${dir.path}/$name.js';
  final r = await Process.run(Platform.resolvedExecutable, [
    'compile',
    'js',
    'web/$name.dart',
    '-o',
    out,
    '-O1',
  ]);
  if (r.exitCode != 0) throw StateError('dart compile js failed:\n${r.stdout}\n${r.stderr}');
  return out;
}

/// The page the contract's runner drives (`tool/browser_harness.mjs`).
Future<String> compileHarnessPage(Directory dir) => compilePage(dir, 'storage_harness');
