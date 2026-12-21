@TestOn('vm')
@Timeout(Duration(minutes: 10))
library;

// Two tabs of a browser saving one chat at once (see `tool/two_tabs.mjs`): the script opens two
// (and three) pages of one Chromium context on one database, each running a production
// `IndexedDbStorage`, and checks that no run of either is lost, in lockstep and free running. Like
// the contract's runner it needs the monorepo's `pnpm install` and a Chromium, and it FAILS when
// CI is set and they are missing.
import 'dart:io';

import 'package:test/test.dart';

import 'support/contract.dart';

void main() {
  late Directory scratch;
  late String page;
  final problem = contractProblem();

  setUpAll(() async {
    if (problem != null) {
      if (onCi) fail(problem);
      return;
    }
    scratch = Directory.systemTemp.createTempSync('dudko_idb_tabs_');
    page = await compilePage(scratch, 'tab_page');
  });

  tearDownAll(() {
    if (problem == null) scratch.deleteSync(recursive: true);
  });

  test('two tabs saving one chat at once lose no run', () async {
    if (problem != null) {
      markTestSkipped(problem);
      return;
    }
    final r = await Process.run(
      'node',
      [File('tool/two_tabs.mjs').absolute.path],
      environment: {'DUDKO_STORE_TAB_PAGE': File(page).absolute.path},
    );
    final out = '${r.stdout}${r.stderr}';
    expect(r.exitCode, 0, reason: out);
    expect(out, contains('5/5 two-tab scenarios passed'));
    expect(RegExp(r'^FAIL', multiLine: true).hasMatch(out), isFalse, reason: out);
  });
}
