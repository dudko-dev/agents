// A host types its calls against the ports and takes the backend as an argument: what follows runs
// over an in-memory stand-in, and over `SqliteStorage` (package:dudko_agent_store_sqlite) just the
// same.
//
//   dart run example/example.dart

import 'dart:async';
import 'dart:io';

import 'package:dudko_agent_store/dudko_agent_store.dart';

/// A backend that holds one kind of record in a map - enough to show the key rule. A real one
/// implements 68 of the 69 operations of the contract and passes its scenarios.
final class MemoryLessons implements StorageBackend {
  final _rows = <String, Map<String, Object?>>{};
  final _notices = StreamController<StorageNotice>.broadcast();

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    switch (op) {
      case 'lessons.put':
        _rows[args['id']! as String] = {...args};
        return {'ok': true};
      case 'lessons.get':
        return _rows[args['id']! as String];
      default:
        throw StorageError(StorageErrorCode.invalidArgument, 'not in this example: $op');
    }
  }

  @override
  Stream<StorageNotice> get notices => _notices.stream;

  @override
  Future<void> close() => _notices.close();
}

Future<void> main() async {
  final StorageBackend backend = MemoryLessons();
  // A key an older store held: it has a `%`, so it is not an id as it is.
  const key = '50%.txt';
  final k = keyOf(key);
  stdout.writeln('id: ${k.id}, legacyKey: ${k.legacyKey}'); // id: 50%25.txt, legacyKey: 50%.txt

  // Write under the id, and keep the key. Read back by the same rule.
  await backend.call('lessons.put', {'id': k.id, 'legacyKey': ?k.legacyKey, 'text': 'Be brief.'});
  final row = await backend.call('lessons.get', {'id': keyOf(key).id}) as Map<String, Object?>;
  stdout.writeln('read back: ${keyBack(row['id']! as String, row['legacyKey'])}'); // 50%.txt

  // What a listing of keys that start with `50` asks the backend for.
  stdout.writeln('prefix: ${legacyPrefix('50')}');
  await backend.close();
}
