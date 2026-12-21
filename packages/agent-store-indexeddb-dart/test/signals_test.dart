@TestOn('browser')
@Timeout(Duration(minutes: 2))
library;

// What the store tells its host about the browser and the other tabs: that it cannot say whether a
// database is there, that an opening is held back by a tab that does not close, and that the
// database was taken from under an instance. Each is something a host puts on a screen ("close the
// other windows", "reload"), so each is a signal and not a failure found on the next save.
import 'dart:js_interop';

import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart';
import 'package:dudko_agent_store_indexeddb/src/core.dart' show StoreCore;
import 'package:test/test.dart';
import 'package:web/web.dart' as web;

import 'support/db.dart';

void main() {
  group('a browser that cannot list its databases', () {
    // Firefox before 126 (the ESR 115) has no `indexedDB.databases()`. "I cannot tell" must not
    // read as "there is none": a host that takes it for a fresh install makes a database over one
    // it could not see.
    test('exists says unknown, whether the database is there or not', () async {
      final name = freshName('nolist');
      await openStore(name);
      await withDatabasesList(() async {
        expect(await IndexedDbStorage.exists(name), Existence.unknown);
        expect(await IndexedDbStorage.exists(freshName('nolist-absent')), Existence.unknown);
      });
      expect(await IndexedDbStorage.exists(name), Existence.yes, reason: 'the method is back');
      expect(await IndexedDbStorage.exists(freshName('absent')), Existence.no);
    });

    test('a list that throws, or that is rejected, is no list either', () async {
      final name = freshName('brokenlist');
      await openStore(name);
      await withDatabasesList(source: 'throw new TypeError("no list")', () async {
        expect(await IndexedDbStorage.exists(name), Existence.unknown);
      });
      await withDatabasesList(source: 'return Promise.reject(new Error("no list"))', () async {
        expect(await IndexedDbStorage.exists(name), Existence.unknown);
      });
    });

    test('a store is opened and used as before, and one that is not there is made', () async {
      final name = freshName('nolist-open');
      await withDatabasesList(() async {
        final s = await openStore(name);
        await s.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
        expect((await s.call('kv.get', {'ns': 'n', 'key': 'k'}) as Map)['json'], 1);
      });
    });

    test(
      'a database of a newer schema is still refused, without the number it cannot find',
      () async {
        final name = freshName('nolist-newer');
        addTearDown(() => IndexedDbStorage.deleteDatabase(name));
        final raw = await rawOpen(
          name,
          7,
          upgrade: (db) =>
              db.createObjectStore('meta', web.IDBObjectStoreParameters(keyPath: '_pk'.toJS)),
        );
        raw.close();
        await withDatabasesList(() async {
          await expectLater(
            IndexedDbStorage.open(name),
            throwsA(storageError('schema_too_new', 'above this code')),
          );
        });
        // And with the list, the number is told as before.
        await expectLater(
          IndexedDbStorage.open(name),
          throwsA(storageError('schema_too_new', '7')),
        );
      },
    );
  });

  group('an opening that another tab holds back', () {
    // The next release raises the schema and the IndexedDB version with it. A tab of this one that
    // closes at `versionchange` lets it through at once; a tab of an older release that does not
    // (sembast_web does not) holds the request, and `blocked` is the browser's word for it.
    test('is told once, is not failed, and goes through when the tab lets go', () async {
      final name = freshName('blocked');
      final first = await openStore(name);
      await first.close();
      // A connection that never closes by itself: no `versionchange` handler.
      final stubborn = await rawOpen(name, 1);
      var told = 0;
      IndexedDbStorage? opened;
      final opening = IndexedDbStorage.open(name, idbVersion: 2, onBlocked: () => told++).then((s) {
        opened = s;
        addTearDown(() async {
          await s.close();
          await IndexedDbStorage.deleteDatabase(name);
        });
        return s;
      });
      await flush();
      await flush();
      expect(told, 1, reason: 'the opening is waiting for the connection that does not close');
      expect(opened, isNull, reason: 'it is neither failed nor given a time limit');
      stubborn.close();
      final s = await opening;
      expect(told, 1);
      await s.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
      expect((await s.call('kv.get', {'ns': 'n', 'key': 'k'}) as Map)['json'], 1);
    });

    test('an opening nobody holds back is not told it was', () async {
      final name = freshName('notblocked');
      final old = await openStore(name);
      var told = 0;
      final s = await openStore(name, idbVersion: 2, onBlocked: () => told++);
      expect(told, 0);
      // The old connection gave way, and says so.
      expect(old.detached?.reason, DetachReason.upgradedElsewhere);
      await s.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
    });

    test('without a callback the wait is the same', () async {
      final name = freshName('blocked-silent');
      final first = await openStore(name);
      await first.close();
      final stubborn = await rawOpen(name, 1);
      final opening = IndexedDbStorage.open(name, idbVersion: 2);
      await flush();
      stubborn.close();
      final s = await opening;
      addTearDown(() async {
        await s.close();
        await IndexedDbStorage.deleteDatabase(name);
      });
      await s.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
    });
  });

  group('the database taken from under an instance', () {
    test(
      'another tab upgrading it: told at once, with the code the next call fails with',
      () async {
        final name = freshName('detach-up');
        final s = await openStore(name);
        final heard = <StoreDetached>[];
        s.onDetached.listen(heard.add);
        expect(s.detached, isNull);
        final raw = await rawOpen(name, 2);
        raw.close();
        await flush();
        expect(heard, hasLength(1));
        expect(heard.single.reason, DetachReason.upgradedElsewhere);
        expect(heard.single.code, 'schema_too_new');
        expect(heard.single.message, contains('version 2'));
        expect(s.detached, same(heard.single));
        await expectLater(
          s.call('kv.get', {'ns': 'n', 'key': 'k'}),
          throwsA(storageError(heard.single.code)),
        );
      },
    );

    test('the database deleted: told at once', () async {
      final name = freshName('detach-del');
      final s = await openStore(name);
      final heard = <StoreDetached>[];
      s.onDetached.listen(heard.add);
      await IndexedDbStorage.deleteDatabase(name);
      await flush();
      expect(heard.map((d) => d.reason), [DetachReason.deleted]);
      expect(heard.single.code, 'store_unusable');
      await expectLater(
        s.call('kv.get', {'ns': 'n', 'key': 'k'}),
        throwsA(storageError(heard.single.code)),
      );
    });

    test('the browser closing the connection: told, and the cause is the browser\'s', () async {
      final name = freshName('detach-close');
      addTearDown(() => IndexedDbStorage.deleteDatabase(name));
      final core = await StoreCore.open(name);
      addTearDown(core.close);
      final heard = <StoreDetached>[];
      core.onDetached = heard.add;
      // What the browser does when the person clears the site's data: a `close` event, which no
      // test can ask the browser for, sent to the connection.
      core.rawDatabase!.dispatchEvent(web.Event('close'));
      expect(heard.map((d) => d.reason), [DetachReason.closedByBrowser]);
      expect(heard.single.code, 'store_unusable');
      await expectLater(
        core.call('kv.get', {'ns': 'n', 'key': 'k'}),
        throwsA(storageError('store_unusable', 'closed')),
      );
    });

    test('a write that finds a newer schema meanwhile: told', () async {
      final name = freshName('detach-stamp');
      final s = await openStore(name);
      final heard = <StoreDetached>[];
      s.onDetached.listen(heard.add);
      final raw = await rawOpen(name, 1);
      await rawRequest(
        raw
            .transaction('meta'.toJS, 'readwrite')
            .objectStore('meta')
            .put(
              {
                '_pk': ['schema_version'],
                'key': 'schema_version',
                'value': '2',
              }.jsify(),
            ),
      );
      raw.close();
      await expectLater(
        s.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1}),
        throwsA(storageError('schema_too_new')),
      );
      await flush();
      expect(heard.map((d) => d.reason), [DetachReason.newerSchema]);
      expect(heard.single.code, 'schema_too_new');
    });

    test('once: the first cause stands, however many follow', () async {
      final name = freshName('detach-once');
      addTearDown(() => IndexedDbStorage.deleteDatabase(name));
      final core = await StoreCore.open(name);
      addTearDown(core.close);
      final db = core.rawDatabase!;
      final heard = <StoreDetached>[];
      core.onDetached = heard.add;
      final raw = await rawOpen(name, 2);
      raw.close();
      db.dispatchEvent(web.Event('close'));
      expect(heard.map((d) => d.reason), [DetachReason.upgradedElsewhere]);
      expect(core.detached!.reason, DetachReason.upgradedElsewhere);
    });

    test('an instance that closes itself tells nobody', () async {
      final name = freshName('detach-own');
      final s = await IndexedDbStorage.open(name);
      final heard = <StoreDetached>[];
      final done = s.onDetached.toList().then(heard.addAll);
      await s.close();
      await IndexedDbStorage.deleteDatabase(name);
      await done;
      expect(heard, isEmpty);
      expect(s.detached, isNull);
    });

    test('opened again, the instance is attached again, and told again', () async {
      final name = freshName('detach-again');
      final s = await openStore(name);
      final heard = <StoreDetached>[];
      s.onDetached.listen(heard.add);
      await IndexedDbStorage.deleteDatabase(name);
      await flush();
      expect(heard, hasLength(1));
      // The database is made again by the opening, and the instance can be used again.
      await s.call('store.reopen', {});
      expect(s.detached, isNull);
      await s.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
      await IndexedDbStorage.deleteDatabase(name);
      await flush();
      expect(heard.map((d) => d.reason), [DetachReason.deleted, DetachReason.deleted]);
    });
  });
}
