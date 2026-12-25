// `putBlob` with a second writer of the same bytes (two windows), over the contract's REAL SQLite
// backend.

import 'dart:async';
import 'dart:typed_data';

import 'package:dudko_agent_flutter/src/store/port_util.dart';
import 'package:dudko_agent_store/ports.dart' show StorageError, StorageErrorCode;
import 'package:flutter_test/flutter_test.dart';

import 'helpers/sqlite_backend.dart';
import 'helpers/tap_backend.dart';

void main() {
  late SqliteBackend backend;
  setUp(() => backend = SqliteBackend.open());
  tearDown(() => backend.dispose());

  final bytes = Uint8List(blobPartBytes + 1)..fillRange(0, blobPartBytes + 1, 7);

  for (final (moment, part) in [('before its first part', 0), ('between two parts', 1)]) {
    test('the set was completed by another writer $moment: stored, not an error', () async {
      final there = Completer<void>(), other = Completer<void>();
      final slower = TapBackend(
        backend,
        hook: (op, args, run, _) async {
          if (op == 'blobs.putPart' && args['index'] == part) {
            there.complete();
            await other.future;
          }
          return run();
        },
      );
      final first = putBlob(slower, bytes);
      await there.future;
      final sha = await putBlob(backend, bytes);
      other.complete();

      expect(await first, sha);
      expect(await backend.call('blobs.has', {'sha256': sha}), {'exists': true});
    });
  }

  test('a refused part of a set that is not complete stays an error', () async {
    final refusing = TapBackend(
      backend,
      hook: (op, args, run, _) async {
        if (op == 'blobs.putPart') {
          throw StorageError(StorageErrorCode.invalidArgument, 'refused');
        }
        return run();
      },
    );
    await expectLater(
      putBlob(refusing, bytes),
      throwsA(isA<StorageError>().having((e) => e.message, 'message', 'refused')),
    );
  });
}
