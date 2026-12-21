@TestOn('vm')
library;

import 'dart:io';

import 'package:dudko_agent_store_indexeddb/src/version.dart' show packageVersion;
import 'package:test/test.dart';

void main() {
  test('the version in the code is the one in pubspec.yaml and CHANGELOG.md', () {
    final pubspec = File('pubspec.yaml').readAsStringSync();
    final version = RegExp(r'^version: (\S+)', multiLine: true).firstMatch(pubspec)!.group(1);
    expect(packageVersion, version);
    expect(File('CHANGELOG.md').readAsStringSync(), contains('## $version'));
  });

  test('the archive on pub.dev carries the library and none of the monorepo\'s own files', () {
    final ignore = File('.pubignore').readAsStringSync();
    for (final held in ['test/', 'web/', 'tool/', 'project.json', 'CLAUDE.md', 'pubspec.lock']) {
      expect(ignore, contains(held));
    }
    // pubspec_overrides.yaml is never in an archive: pub leaves it out itself.
    expect(File('pubspec.yaml').readAsStringSync(), isNot(contains('path:')));
  });

  test('the ports are the shared package\'s, not a copy', () {
    final src = File('lib/ports.dart').readAsStringSync();
    expect(src, contains("export 'package:dudko_agent_store/ports.dart';"));
  });
}
