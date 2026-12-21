// How large the old database is, as the web start measures it before a move (`old_size.dart`): a
// number to hold against the browser's free quota, so it must grow with what is in the database,
// count each store, and never throw at a value JSON has no word for.

import 'dart:typed_data';

import 'package:dudko_agent_app/storage/old_size.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/blob.dart';
import 'package:sembast/sembast_memory.dart';
import 'package:sembast/timestamp.dart';

var _count = 0;

Future<Database> open() => newDatabaseFactoryMemory().openDatabase('old-size-${_count++}');

void main() {
  test('an empty database is nothing', () async {
    final db = await open();
    expect(await oldDatabaseSize(db), 0);
    await db.close();
  });

  test('a record counts as what it holds: a text of a thousand characters is a thousand and a '
      'little', () async {
    final db = await open();
    await StoreRef<String, Object?>('chats').record('c1').put(db, {'text': 'x' * 1000});
    final size = await oldDatabaseSize(db);
    expect(size, inInclusiveRange(1000, 1100));
    await db.close();
  });

  test('every store is counted, and the main one too', () async {
    final db = await open();
    await StoreRef<String, Object?>('chats').record('a').put(db, {'text': 'x' * 500});
    final one = await oldDatabaseSize(db);
    await StoreRef<String, Object?>('files').record('b').put(db, {'text': 'y' * 500});
    final two = await oldDatabaseSize(db);
    expect(two, greaterThan(one + 490));
    await StoreRef<String, Object?>.main().record('settings').put(db, {'k': 'z' * 500});
    expect(await oldDatabaseSize(db), greaterThan(two + 490));
    await db.close();
  });

  test('what is deleted is not counted', () async {
    final db = await open();
    final store = StoreRef<String, Object?>('chats');
    await store.record('a').put(db, {'text': 'x' * 2000});
    await store.record('b').put(db, {'text': 'y' * 10});
    final before = await oldDatabaseSize(db);
    await store.record('a').delete(db);
    expect(await oldDatabaseSize(db), lessThan(before - 1900));
    await db.close();
  });

  test('a blob is counted by its bytes, a time and a number are counted too, and nothing JSON '
      'has no word for makes it throw', () async {
    final db = await open();
    final store = StoreRef<String, Object?>('mixed');
    await store.record('blob').put(db, Blob(Uint8List(4000)));
    expect(await oldDatabaseSize(db), greaterThanOrEqualTo(4000));
    await store.record('time').put(db, Timestamp.now());
    await store.record('number').put(db, 3.5);
    await store.record('list').put(db, [1, 2, 3, 'four', null, true]);
    expect(await oldDatabaseSize(db), greaterThan(4000));
    await db.close();
  });
}
