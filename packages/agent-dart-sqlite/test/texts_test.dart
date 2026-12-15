// Every sentence the model or the person reads is the browser app's, word for word: each one is
// looked up among the string literals of apps/app/src/tools/sql/*.ts, with the app's limit
// expressions (`${SQL_LIMITS.maxRows}`, …) replaced by their default values.
@TestOn('vm')
library;

import 'dart:io';

import 'package:dudko_agent_sqlite/dudko_agent_sqlite.dart';
import 'package:dudko_agent_sqlite/src/engine.dart' show sqlErrorText;
import 'package:dudko_agent_sqlite/src/guard.dart' show sqlRefusal;
import 'package:test/test.dart';

/// The app's limit expressions, as the app's defaults evaluate them.
const _values = {
  'maxRows': '200',
  'maxOutputChars / 1000': '32',
  'timeoutMs / 1000': '10',
  'maxDatabaseBytes / 1024 / 1024': '64',
  "maxLoadRows.toLocaleString('en-US')": '200,000',
  'maxLoadColumns': '200',
  'maxLoadChars / 1_000_000': '8',
  'maxLoadChars': '8000000',
  'maxSqlChars': '200000',
  'Math.round(SQL_LIMITS.maxHeapBytes / 1048576)': '256',
  'Math.round(limits.maxDatabaseBytes / 1048576)': '64',
};

/// The string literals of the app's SQL tool, the limits filled in.
Set<String> appTexts() {
  final dir = Directory('../../apps/app/src/tools/sql');
  final out = <String>{};
  for (final f in dir.listSync().whereType<File>().where((f) => f.path.endsWith('.ts'))) {
    // Comments out first: their backticks (`name`) would pair with a literal's.
    final src = f
        .readAsStringSync()
        .replaceAll(RegExp(r'/\*[\s\S]*?\*/'), '')
        .replaceAll(RegExp(r'^\s*//.*$', multiLine: true), '');
    // One pass, left to right, so that a quote inside another literal ('`') is not a start.
    final literal = RegExp(
      r'`((?:[^`\\]|\\.)*)`'
      r"|'((?:[^'\\\n]|\\.)*)'"
      r'|"((?:[^"\\\n]|\\.)*)"',
    );
    for (final m in literal.allMatches(src)) {
      if (m.group(1) != null) {
        out.add(
          m.group(1)!.replaceAllMapped(RegExp(r'\$\{([^}]*)\}'), (e) {
            var expr = e.group(1)!.trim();
            if (_values.containsKey(expr)) return _values[expr]!;
            expr = expr.replaceFirst(RegExp(r'^(SQL_LIMITS|limits)\.'), '');
            return _values[expr] ?? e.group(0)!;
          }),
        );
      } else {
        out.add((m.group(2) ?? m.group(3))!.replaceAll(r"\'", "'"));
      }
    }
  }
  return out;
}

void main() {
  final app = appTexts();

  test('the app\'s sources were read', () {
    expect(app.length, greaterThan(50));
  });

  final ours = <String, String>{
    'run_sql': runSqlDescription(),
    'sql_tables': sqlTablesDescription,
    'sql_load_file': sqlLoadFileDescription(),
    'timeout': sqlTimeoutError(),
    'crash': sqlCrashError,
    'not authorized': sqlErrorText('not authorized', SqlLimits.defaults),
    'out of memory': sqlErrorText('out of memory', SqlLimits.defaults),
    'too long': sqlRefusal('x' * 200001)!,
    'attach': sqlRefusal("ATTACH 'a' AS b")!,
    'size pragma': sqlRefusal('PRAGMA max_page_count = 1')!,
    'vacuum into': sqlRefusal("VACUUM INTO 'x'")!,
  };
  for (final MapEntry(:key, :value) in ours.entries) {
    test('the $key text is the app\'s', () {
      expect(app, contains(value));
    });
  }

  test('the engine\'s own sentences are the app\'s', () {
    final e = SqlEngine.open();
    try {
      expect(app, contains(e.run('  ;  ')['error']));
    } finally {
      e.close();
    }
  });
}
