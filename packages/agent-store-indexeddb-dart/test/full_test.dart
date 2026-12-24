@TestOn('vm')
@Timeout(Duration(minutes: 10))
library;

// Deletes on a full store (see `tool/full.mjs`): the script fills a Chromium origin to its quota
// and checks that every delete goes through, that nothing is lost or left half done where the page
// dies between the two steps, and that a mark never touches a live row. Like the contract's runner
// it needs the monorepo's `pnpm install` and a Chromium, and it FAILS when CI is set and they are
// missing.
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
    scratch = Directory.systemTemp.createTempSync('dudko_idb_full_page_');
    page = await compilePage(scratch, 'full_page');
  });

  tearDownAll(() {
    if (problem == null) scratch.deleteSync(recursive: true);
  });

  test('a delete goes through on a full store', () async {
    if (problem != null) {
      markTestSkipped(problem);
      return;
    }
    final r = await Process.run(
      'node',
      [File('tool/full.mjs').absolute.path],
      environment: {'DUDKO_STORE_FULL_PAGE': File(page).absolute.path},
    );
    final out = '${r.stdout}${r.stderr}';
    expect(r.exitCode, 0, reason: out);
    expect(out, contains('11/11 full-store scenarios passed'));
    expect(RegExp(r'^FAIL', multiLine: true).hasMatch(out), isFalse, reason: out);
  });
}
