// The ports live in `dudko_agent_store` (pure Dart, no backend); this package implements them and
// re-exports them, so its API is what it was before they moved.

import 'dart:io';

import 'package:dudko_agent_store/dudko_agent_store.dart' as store;
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart' as sqlite;
import 'package:dudko_agent_store_sqlite/ports.dart' as ports;
import 'package:test/test.dart';

void main() {
  test('the ports are the ones of dudko_agent_store, not a copy', () {
    final error = ports.StorageError(ports.StorageErrorCode.notFound, 'no');
    expect(error, isA<store.StorageError>());
    expect(sqlite.StorageError, same(ports.StorageError));
    expect(ports.legacyId('50%.txt'), store.legacyId('50%.txt'));
    expect(ports.keyOf('50%.txt'), store.keyOf('50%.txt'));
    expect(ports.StorageBackend, same(store.StorageBackend));
  });

  test('lib/ports.dart is only the re-export: no code of its own', () {
    final text = File('lib/ports.dart').readAsStringSync();
    final code = [
      for (final line in text.split('\n'))
        if (line.trim().isNotEmpty && !line.trim().startsWith('//')) line.trim(),
    ];
    expect(code, ['library;', "export 'package:dudko_agent_store/ports.dart';"]);
  });

  test('the package depends on the ports package, which depends on no backend', () {
    final mine = File('pubspec.yaml').readAsStringSync();
    expect(mine, matches(RegExp(r'^  dudko_agent_store: \^', multiLine: true)));
    final theirs = File('../agent-store-dart/pubspec.yaml').readAsStringSync();
    expect(theirs, isNot(contains('sqlite')));
  });
}
