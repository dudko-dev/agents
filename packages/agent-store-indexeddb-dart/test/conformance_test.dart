@TestOn('vm')
@Timeout(Duration(minutes: 15))
library;

// The contract's shared scenarios (packages/agent-protocol/storage/scenarios) and the chat-merge
// fixtures, run by the contract's own runner (Node) against THIS package in a real browser: the
// runner starts `tool/browser_harness.mjs` once per scenario, which starts Chromium (Playwright)
// with a fresh IndexedDB and carries each call to the compiled page `web/storage_harness.dart`.
// Every answer is checked against the schemas, every failed call is checked to change nothing, and
// every final dump is checked against the model's invariants.
//
// The page is compiled once. CI installs the browser (`playwright install chromium`); set
// DUDKO_STORE_CHROME to use a Chrome you have. Without the monorepo's `pnpm install` the test is
// skipped on a machine of yours and FAILS when CI is set.
import 'dart:convert';
import 'dart:io';

import 'package:test/test.dart';

import 'support/contract.dart';

/// The optional operations of the contract this backend does not have: their scenarios are
/// skipped, and named as skipped.
const _notHere = {'messages.patchChat'};

void main() {
  late Directory scratch;
  late String page;
  final problem = contractProblem();

  setUpAll(() async {
    if (problem != null) {
      if (onCi) fail(problem);
      return;
    }
    scratch = Directory.systemTemp.createTempSync('dudko_idb_conformance_');
    page = await compileHarnessPage(scratch);
  });

  tearDownAll(() {
    if (problem == null) scratch.deleteSync(recursive: true);
  });

  Future<ProcessResult> node(List<String> args, {String? cwd}) => Process.run(
    'node',
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', ...args],
    workingDirectory: cwd,
    environment: {'DUDKO_STORE_PAGE': File(page).absolute.path},
  );

  test('every scenario of the contract passes in the browser', () async {
    if (problem != null) {
      markTestSkipped(problem);
      return;
    }
    final harness = File('tool/browser_harness.mjs').absolute.path;
    final r = await node(['storage/src/cli.ts', '--', 'node', harness], cwd: protocolDir.path);
    final out = '${r.stdout}${r.stderr}';
    expect(r.exitCode, 0, reason: out);
    final scenarios = Directory('${contractDir.path}/scenarios')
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
  });

  test('every chat-merge case of the contract passes in the browser', () async {
    if (problem != null) {
      markTestSkipped(problem);
      return;
    }
    final r = await node([File('tool/merge_cases.ts').absolute.path]);
    final out = '${r.stdout}${r.stderr}';
    expect(r.exitCode, 0, reason: out);
    expect(out, matches(RegExp(r'(\d+)/\1 merge cases passed')));
    expect(RegExp(r'^FAIL', multiLine: true).hasMatch(out), isFalse, reason: out);
  });
}
