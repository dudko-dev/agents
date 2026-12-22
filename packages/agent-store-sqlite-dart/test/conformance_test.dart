// The contract's shared scenarios (packages/agent-protocol/storage/scenarios), run by the
// contract's own runner (Node) against this package's stdio harness: every scenario on a fresh
// store, every answer checked against the schemas, every failed call checked to change nothing,
// every final dump checked against the model's invariants.
//
// The harness is built once (`dart build cli`: a native bundle with the SQLite library, which
// starts in milliseconds - the runner starts it once per scenario). CI builds it itself and names
// it in DUDKO_STORE_HARNESS.
import 'dart:convert';
import 'dart:io';

import 'package:test/test.dart';

import 'support/contract.dart';

/// The optional operations of the contract this backend does not have: their scenarios are
/// skipped, and named as skipped.
const _notHere = {'messages.patchChat'};

final bool _ci = Platform.environment['CI'] != null;

Future<String> _harness(Directory scratchDir) async {
  final given = Platform.environment['DUDKO_STORE_HARNESS'];
  if (given != null && given.isNotEmpty) return File(given).absolute.path;
  final out = '${scratchDir.path}/harness';
  final r = await Process.run(Platform.resolvedExecutable, [
    'build',
    'cli',
    '-t',
    'bin/storage_harness.dart',
    '-o',
    out,
  ]);
  expect(r.exitCode, 0, reason: '${r.stdout}\n${r.stderr}');
  return '$out/bundle/bin/storage_harness${Platform.isWindows ? '.exe' : ''}';
}

void main() {
  final protocol = Directory('../agent-protocol');
  final problem = !File('${protocol.path}/storage/src/cli.ts').existsSync()
      ? 'the contract is not beside this package'
      : !Directory('${protocol.path}/node_modules/ajv').existsSync()
      ? 'the contract\'s dependencies are not installed (pnpm install)'
      : null;

  test('every scenario of the contract passes', () async {
    if (problem != null) {
      if (_ci) fail(problem);
      markTestSkipped(problem);
      return;
    }
    final dir = scratch('conformance');
    addTearDown(() => dir.deleteSync(recursive: true));
    final harness = await _harness(dir);
    final r = await Process.run('node', [
      '--experimental-strip-types',
      '--disable-warning=ExperimentalWarning',
      'storage/src/cli.ts',
      '--',
      harness,
    ], workingDirectory: protocol.path);
    final out = '${r.stdout}${r.stderr}';
    expect(r.exitCode, 0, reason: out);
    final scenarios = Directory('${protocol.path}/storage/scenarios')
        .listSync()
        .whereType<File>()
        .where((f) => f.path.endsWith('.json'))
        .toList();
    expect(scenarios.length, greaterThanOrEqualTo(26));
    var ran = 0;
    final skipped = <String>[];
    for (final file in scenarios..sort((a, b) => a.path.compareTo(b.path))) {
      final scenario = jsonDecode(file.readAsStringSync()) as Map<String, Object?>;
      if (!_notHere.contains(scenario['optional'])) {
        ran += 1;
        continue;
      }
      skipped.add(scenario['name']! as String);
      expect(
        out,
        contains('skip ${scenario['name']} (${scenario['optional']} is not implemented)'),
      );
    }
    final rest = skipped.isEmpty ? '' : ', ${skipped.length} skipped: ${skipped.join(', ')}';
    expect(out, contains('$ran/$ran scenarios passed$rest'));
    expect(RegExp(r'^FAIL', multiLine: true).hasMatch(out), isFalse, reason: out);
  }, timeout: const Timeout(Duration(minutes: 10)));
}
