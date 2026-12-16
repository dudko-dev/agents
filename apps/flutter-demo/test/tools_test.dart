// Settings → App and data → Tools, Files (the app's `features.ts`' `workspace`): which tools Files
// off takes away, and the instruction's line about data files only while the files are there.

import 'package:dudko_agent_demo/app/tools_ui.dart';
import 'package:dudko_agent_demo/settings/demo_settings.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('Files is on unless switched off', () {
    expect(DemoSettings().workspace, isTrue);
    expect(DemoSettings({'workspace': false}).workspace, isFalse);
    expect(DemoSettings({'workspace': 'no'}).workspace, isTrue);
  });

  test('Files off takes the fs_* tools and every tool on a workspace file, nothing else', () {
    final tools = {
      for (final n in [
        'fs_list',
        'fs_read',
        'fs_write',
        'fs_delete',
        ...workspaceTools,
        'run_sql',
        'sql_tables',
        'run_js',
        'search_chats',
        'read_chat_excerpt',
        'remember_fact',
        'generate_image',
      ])
        n: n,
    };
    expect(identical(withWorkspace(tools, on: true), tools), isTrue);
    expect(withWorkspace(tools, on: false).keys, [
      'run_sql',
      'sql_tables',
      'run_js',
      'search_chats',
      'read_chat_excerpt',
      'remember_fact',
      'generate_image',
    ]);
    expect(workspaceTools, [
      'sql_load_file',
      'pdf_to_markdown',
      'vectorize_image',
      'search_files',
      'transcribe_audio',
      'make_voice',
    ]);
    expect(workspaceExcluded, ['transcribe_audio']);
  });

  test('the line about a CSV or JSON file only with Files on', () {
    for (final (js, sql) in [(true, true), (true, false), (false, true)]) {
      final on = computeInstruction(runJs: js, runSql: sql);
      final off = computeInstruction(runJs: js, runSql: sql, files: false);
      expect(on, contains('For data in a CSV or JSON file'));
      expect(off, isNot(contains('CSV or JSON file')));
      expect(off, isNot(contains('sql_load_file')));
      expect(off, isNot(contains('fs.readFile')));
      expect(off, contains('How you compute:'));
      expect(on, startsWith(off));
    }
    expect(computeInstruction(runJs: false, runSql: false, files: false), isEmpty);
  });
}
