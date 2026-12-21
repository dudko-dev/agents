// The migration opens the old database for itself: not the instance sembast keeps per path for the
// whole process (`databaseFactoryIo`), which the app may have open for writing at the same moment.
// Sharing it would hand the migration the app's writable database (and its close), and the app,
// afterwards, a database that can only be read.

import 'dart:io';

import 'package:dudko_agent_flutter/migration.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_io.dart';

import 'helpers/legacy_db.dart';

void main() {
  late LegacyDb app;

  setUp(() async {
    // The app, with its database open for writing.
    app = await LegacyDb.create();
    addTearDown(app.dispose);
    await app.put('chats', 'c1', {'id': 'c1', 'messages': []});
  });

  test('the migration\'s instance is not the app\'s, though both are open at once', () async {
    final theirs = await openLegacyDatabase(app.path);
    addTearDown(theirs.close);
    expect(identical(theirs, app.db), isFalse);
    // And the app's, the one sembast's shared factory has for the path, is still that one.
    expect(identical(await databaseFactoryIo.openDatabase(app.path), app.db), isTrue);
  });

  test('closing the migration\'s instance leaves the app\'s writable', () async {
    final theirs = await openLegacyDatabase(app.path);
    await theirs.close();
    await app.put('chats', 'c2', {'id': 'c2', 'messages': []});
    final keys = await StoreRef<Object, Object?>('chats').findKeys(app.db);
    expect(keys, containsAll(['c1', 'c2']));
  });

  test('the app that opens its database while the migration has it gets a writable one', () async {
    // The app's own instance is closed (it is not running), the migration opens the file ...
    await app.closeWriter();
    final theirs = await openLegacyDatabase(app.path);
    addTearDown(theirs.close);
    // ... and the app opens it again (the shared factory: what `openAgentDatabase` does).
    final back = await databaseFactoryIo.openDatabase(app.path);
    addTearDown(back.close);
    expect(identical(back, theirs), isFalse);
    await StoreRef<Object, Object?>('chats').record('c3').put(back, {'id': 'c3'});
    // The migration's own cannot be written.
    await expectLater(
      StoreRef<Object, Object?>('chats').record('c4').put(theirs, {'id': 'c4'}),
      throwsA(anything),
    );
  });

  test('what the migration closes is its own: the app can close and open again', () async {
    final theirs = await openLegacyDatabase(app.path);
    await app.closeWriter();
    await theirs.close();
    final again = await databaseFactoryIo.openDatabase(app.path);
    addTearDown(again.close);
    expect(await StoreRef<Object, Object?>('chats').findKeys(again), ['c1']);
  });

  group('the old database, for a launch that runs on it', () {
    test('is opened for writing as the app always opened it, and what it writes is kept', () async {
      await app.closeWriter();
      final db = await openLegacyDatabaseForWriting(app.path);
      await StoreRef<Object, Object?>('chats').record('c2').put(db, {'id': 'c2', 'messages': []});
      await db.close();
      final read = await openLegacyDatabase(app.path);
      addTearDown(read.close);
      expect(await StoreRef<Object, Object?>('chats').findKeys(read), containsAll(['c1', 'c2']));
    });

    test('is never made: a path with no database is an error, and no file is left', () async {
      final absent = '${app.path}-absent';
      await expectLater(openLegacyDatabaseForWriting(absent), throwsA(anything));
      expect(File(absent).existsSync(), isFalse);
      expect(await legacyExists(absent), isFalse);
    });
  });

  group('the old database, deleted', () {
    test('is gone, and where it is not there is no error', () async {
      await app.closeWriter();
      expect(await legacyExists(app.path), isTrue);
      await deleteLegacyDatabase(app.path);
      expect(File(app.path).existsSync(), isFalse);
      expect(await legacyExists(app.path), isFalse);
      await deleteLegacyDatabase(app.path);
    });
  });
}
