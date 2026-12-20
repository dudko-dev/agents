// The old database is never changed: it stays as it was for three releases (the app may go back
// to it, and a person may want what is in it). It is opened read-only (sembast's `readOnly` mode:
// nothing compacted on opening, every write refused), and the migration only reads it.

import 'dart:io';

import 'package:dudko_agent_flutter/migration.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_io.dart';

import 'helpers/legacy_db.dart';
import 'helpers/migration_fixture.dart';

/// Make the file one that needs compacting: every record line again, so that each record has
/// older lines (what an old store that was updated a lot would have left).
void _addObsoleteLines(String path) {
  final lines = File(path).readAsLinesSync();
  final out = [lines.first];
  for (var i = 0; i < 4; i++) {
    out.addAll(lines.skip(1));
  }
  File(path).writeAsStringSync('${out.join('\n')}\n');
}

void main() {
  test('the file is the same, byte for byte, after the move and after a second one', () async {
    // Lines the old store made obsolete: a normal opening would compact the file over them.
    final m = await Moved.make(seedApp, onFile: (l) => _addObsoleteLines(l.path));
    final before = m.legacy.fingerprint();
    final size = File(m.legacy.path).lengthSync();
    expectOk(await m.migrate());
    expect(m.legacy.fingerprint(), before);
    expectOk(await m.migrate());
    expect(File(m.legacy.path).lengthSync(), size);
    expect(m.legacy.fingerprint(), before);
  });

  test('the check is not empty: opened the usual way, that file is compacted (changed)', () async {
    final l = await LegacyDb.create();
    addTearDown(l.dispose);
    await seedApp(l);
    await l.closeWriter();
    _addObsoleteLines(l.path);
    final before = l.fingerprint();
    final usual = await databaseFactoryIo.openDatabase(l.path);
    await usual.close();
    expect(l.fingerprint(), isNot(before), reason: 'opening it for writing rewrites it');
  });

  test('a write to the database the migration reads is refused', () async {
    final m = await Moved.make(seedApp);
    await expectLater(
      m.legacy.store('chats').record('new').put(m.db, {'id': 'new'}),
      throwsA(anything),
    );
    await expectLater(m.legacy.store('chats').record('chat-1').delete(m.db), throwsA(anything));
    expect(await m.legacy.store('chats').count(m.db), 2);
  });

  test(
    'every record is as it was after the move, and nothing is beside the file but the lock',
    () async {
      final m = await Moved.make(seedApp);
      final before = await m.legacy.content(m.db);
      expectOk(await m.migrate());
      expect(await m.legacy.content(m.db), before);
      expect(
        [for (final f in m.legacy.dir.listSync()) f.path.split(Platform.pathSeparator).last]
          ..sort(),
        ['dudko-agent-demo.db', 'dudko-agent-demo.db.migrate.lock'],
      );
    },
  );

  test('a database that is not there is not made by trying to read it', () async {
    final dir = Directory.systemTemp.createTempSync('agent-flutter-none-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final path = '${dir.path}/missing.db';
    await expectLater(openLegacyDatabase(path), throwsA(anything));
    expect(File(path).existsSync(), isFalse);
  });
}
