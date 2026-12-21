@TestOn('browser')
@Timeout(Duration(minutes: 2))
library;

// The engine in a real browser: what the contract's scenarios cannot say, because they drive one
// store - several instances on one database, the order of keys, what a newer release or another
// tab does to the database, and what is told to whom.
import 'dart:async';
import 'dart:js_interop';

import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart';
import 'package:dudko_agent_store_indexeddb/src/core.dart' show StoreCore, StoreOptions;
import 'package:dudko_agent_store_indexeddb/src/idb.dart' show idbError;
import 'package:test/test.dart';
import 'package:web/web.dart' as web;

import 'support/db.dart';

Map<String, Object?> asMap(Object? v) => (v! as Map).cast<String, Object?>();

void main() {
  group('keys', () {
    test('ids are listed in code-point order, not UTF-16 order', () async {
      // By UTF-16 code unit U+1F600 (D83D DE00) sorts BELOW U+E000 and U+FF21; by code point above.
      final ids = ['a', 'b', '\u{E000}', '\u{FF21}', '\u{1F600}', '\u{10FFFF}', 'Z', '\u{D7FF}'];
      final s = await openStore(freshName('order'));
      for (final id in ids) {
        await s.call('kv.put', {'ns': 'n', 'key': id, 'json': 1});
        await s.call('files.put', {'ns': 'n', 'path': id, 'inline': ''});
        await s.call('skills.put', {'id': id, 'json': 1});
      }
      final want = [...ids]..sort(compareCodePoints);
      expect(want.first, 'Z');
      expect(want.last, '\u{10FFFF}');
      final kv = asMap(await s.call('kv.list', {'ns': 'n'}));
      expect([for (final i in kv['items']! as List) asMap(i)['key']], want);
      final files = asMap(await s.call('files.list', {'ns': 'n'}));
      expect([for (final i in files['items']! as List) asMap(i)['path']], want);
      final skills = asMap(await s.call('skills.list', {}));
      expect([for (final i in skills['items']! as List) asMap(i)['id']], want);
    });

    test(
      'a prefix is a range of code points, and its end is above every id that starts with it',
      () async {
        final s = await openStore(freshName('prefix'));
        final paths = [
          'dir/a',
          'dir/\u{1F600}',
          'dir/\u{FFFF}',
          'dir\u{10FFFF}',
          'dir%x',
          'dir_x',
          'dis',
          'di',
        ];
        for (final p in paths) {
          await s.call('files.put', {'ns': 'w', 'path': p, 'inline': ''});
        }
        Future<List<Object?>> list(String prefix) async {
          final r = asMap(await s.call('files.list', {'ns': 'w', 'prefix': prefix}));
          return [for (final i in r['items']! as List) asMap(i)['path']];
        }

        expect(await list('dir/'), ['dir/a', 'dir/\u{FFFF}', 'dir/\u{1F600}']);
        expect(await list('dir%'), ['dir%x']);
        expect(await list('dir_'), ['dir_x']);
        expect(await list('dir\u{10FFFF}'), ['dir\u{10FFFF}']);
        expect((await list('di')).length, paths.length);
      },
    );

    test('a lone surrogate is a key like any other', () async {
      final s = await openStore(freshName('lone'));
      await s.call('kv.put', {'ns': 'n', 'key': 'x\uD83D', 'json': 1});
      final got = await s.call('kv.get', {'ns': 'n', 'key': 'x\uD83D'});
      expect(asMap(got)['json'], 1);
    });
  });

  group('writers', () {
    test(
      'two instances writing at once get a number each: the counter has no gap and no repeat',
      () async {
        final name = freshName('seq');
        final a = await openStore(name);
        final b = await openStore(name, cleanup: false);
        addTearDown(b.close);
        final calls = <Future<Object?>>[];
        for (var i = 0; i < 40; i++) {
          calls.add(a.call('kv.put', {'ns': 'a', 'key': 'k$i', 'json': i}));
          calls.add(b.call('kv.put', {'ns': 'b', 'key': 'k$i', 'json': i}));
        }
        final seqs = [for (final r in await Future.wait(calls)) asMap(r)['changeSeq']! as int];
        seqs.sort();
        expect(seqs, [for (var i = 1; i <= 80; i++) i]);
      },
    );

    test('a failed call changes nothing, whichever instance sees it next', () async {
      final name = freshName('fail');
      final a = await openStore(name);
      final b = await openStore(name, cleanup: false);
      addTearDown(b.close);
      await a.call('chats.put', {'id': 'c', 'title': 't', 'createdAt': 1, 'contentAt': 1});
      await expectLater(
        a.call('messages.put', {
          'chatId': 'c',
          'msgId': 'm',
          'ord': 1,
          'json': {},
          'contentAt': 2,
          'blobRefs': ['b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9'],
        }),
        throwsA(storageError('blob_missing')),
      );
      expect(await b.call('messages.get', {'chatId': 'c', 'msgId': 'm'}), isNull);
      // The counter did not move: the next write is number 2 (the chat took 1).
      final r = await b.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
      expect(asMap(r)['changeSeq'], 2);
    });

    test('owners do not see each other, and each has a counter', () async {
      final s = await openStore(freshName('owners'));
      await s.call('kv.put', {'owner': 'alice', 'ns': 'n', 'key': 'k', 'json': 'a'});
      final r = await s.call('kv.put', {'owner': 'bob', 'ns': 'n', 'key': 'k', 'json': 'b'});
      expect(asMap(r)['changeSeq'], 1);
      expect(asMap(await s.call('kv.get', {'owner': 'alice', 'ns': 'n', 'key': 'k'}))['json'], 'a');
      expect(await s.call('kv.get', {'ns': 'n', 'key': 'k'}), isNull);
    });
  });

  group('notices', () {
    test('an instance tells its own commits, once per call that wrote', () async {
      final s = await openStore(freshName('own'));
      final heard = <StorageNotice>[];
      s.notices.listen(heard.add);
      await s.call('chats.put', {'id': 'c', 'title': 't', 'createdAt': 1, 'contentAt': 1});
      await s.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
      // Refused, and a no-op: nothing told.
      await expectLater(s.call('chats.rename', {'id': 'nope', 'title': 'x'}), throwsA(anything));
      await s.call('kv.delete', {'ns': 'n', 'key': 'absent'});
      expect(heard, [
        const StorageNotice('chats', 'put', key: 'c'),
        const StorageNotice('kv', 'put', key: 'k', namespace: 'n'),
      ]);
    });

    test('other instances of the database hear it on the channel, never a value', () async {
      final name = freshName('remote');
      final a = await openStore(name);
      final b = await openStore(name, cleanup: false);
      addTearDown(b.close);
      final heardByB = <RemoteNotice>[];
      final heardByA = <RemoteNotice>[];
      b.remoteNotices.listen(heardByB.add);
      a.remoteNotices.listen(heardByA.add);
      await a.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 'a secret'});
      await flush();
      expect(heardByB, hasLength(1));
      expect(heardByB.single.from, a.instanceId);
      expect(heardByB.single.notice, const StorageNotice('kv', 'put', key: 'k', namespace: 'n'));
      expect(heardByB.single.notice.toString(), isNot(contains('secret')));
      expect(heardByA, isEmpty, reason: 'an instance does not hear itself');
    });

    test('a failed call tells nobody', () async {
      final name = freshName('quiet');
      final a = await openStore(name);
      final b = await openStore(name, cleanup: false);
      addTearDown(b.close);
      final heard = <RemoteNotice>[];
      b.remoteNotices.listen(heard.add);
      await expectLater(
        a.call('messages.put', {
          'chatId': 'nope',
          'msgId': 'm',
          'ord': 1,
          'json': {},
          'contentAt': 1,
        }),
        throwsA(storageError('not_found')),
      );
      await flush();
      expect(heard, isEmpty);
    });

    test(
      'a call whose commit fails is rolled back, told to nobody, and the store carries on',
      () async {
        final name = freshName('commit');
        final core = await StoreCore.open(name, StoreOptions(recordNotices: true));
        addTearDown(() async {
          await core.close();
          await IndexedDbStorage.deleteDatabase(name);
        });
        final told = <StorageNotice>[];
        core.onNotices = told.addAll;

        // The browser says the transaction failed at its commit (the quota does): the body ran, every
        // row was queued, and the call must look as if it never was.
        core.abortBeforeCommit = true;
        await expectLater(
          core.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1}),
          throwsA(storageError('internal')),
        );
        expect(told, isEmpty, reason: 'nobody is told of a call that did not commit');
        expect(core.notices, isEmpty);
        expect(await core.call('kv.get', {'ns': 'n', 'key': 'k'}), isNull);

        // The next call is an ordinary one: the counter did not move, the notice is its own.
        final r = asMap(await core.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 2}));
        expect(r['changeSeq'], 1);
        expect(told, [const StorageNotice('kv', 'put', key: 'k', namespace: 'n')]);
      },
    );

    test(
      'instances that share an id are one to the channel: they do not hear each other',
      () async {
        final name = freshName('sameid');
        final a = await IndexedDbStorage.open(name, instanceId: 'tab-1');
        final b = await IndexedDbStorage.open(name, instanceId: 'tab-1');
        addTearDown(() async {
          await a.close();
          await b.close();
          await IndexedDbStorage.deleteDatabase(name);
        });
        final heard = <RemoteNotice>[];
        b.remoteNotices.listen(heard.add);
        await a.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
        await flush();
        expect(heard, isEmpty);
      },
    );

    test('an instance without the channel tells and hears no other', () async {
      final name = freshName('nochannel');
      final a = await openStore(name, broadcast: false);
      final b = await openStore(name, cleanup: false);
      addTearDown(b.close);
      final heard = <RemoteNotice>[];
      b.remoteNotices.listen(heard.add);
      await a.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
      await flush();
      expect(heard, isEmpty);
    });
  });

  group('arguments', () {
    test('a call is checked against the contract before anything runs', () async {
      final s = await openStore(freshName('args'));
      // A required argument missing, one of the wrong type, one more than the port has, and an
      // operation nobody defined: each is `invalid_argument`, and none writes anything.
      await expectLater(
        s.call('chats.put', {'title': 't', 'createdAt': 1, 'contentAt': 1}),
        throwsA(storageError('invalid_argument')),
      );
      await expectLater(
        s.call('chats.put', {'id': 5, 'title': 't', 'createdAt': 1, 'contentAt': 1}),
        throwsA(storageError('invalid_argument')),
      );
      await expectLater(
        s.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1, 'surprise': true}),
        throwsA(storageError('invalid_argument')),
      );
      await expectLater(s.call('nothing.here', {}), throwsA(storageError('invalid_argument')));
      final page = asMap(await s.call('chats.list', {}));
      expect(page['items'], isEmpty);
      expect(await s.call('kv.get', {'ns': 'n', 'key': 'k'}), isNull);
    });
  });

  group('the schema', () {
    test('a database of a newer schema is refused and left as it was', () async {
      final name = freshName('newer');
      addTearDown(() => IndexedDbStorage.deleteDatabase(name));
      final raw = await rawOpen(
        name,
        7,
        upgrade: (db) {
          db.createObjectStore('meta', web.IDBObjectStoreParameters(keyPath: '_pk'.toJS));
        },
      );
      raw.close();
      await expectLater(IndexedDbStorage.open(name), throwsA(storageError('schema_too_new', '7')));
      // Still version 7, still no store of ours.
      final again = await rawOpen(name, 7);
      expect(again.objectStoreNames.length, 1);
      again.close();
    });

    test(
      'a connection gets out of the way of an upgrade in another tab, and is refused after',
      () async {
        final name = freshName('upgrade');
        final s = await openStore(name);
        await s.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
        var blocked = false;
        // The newer release's opening is not blocked: this connection closes at `versionchange`.
        final raw = await rawOpen(name, 2, blocked: () => blocked = true);
        raw.close();
        expect(blocked, isFalse);
        await expectLater(
          s.call('kv.get', {'ns': 'n', 'key': 'k'}),
          throwsA(storageError('schema_too_new', 'version 2')),
        );
        // And a fresh opening of this code is refused, with the version.
        await expectLater(
          IndexedDbStorage.open(name),
          throwsA(storageError('schema_too_new', '2')),
        );
      },
    );

    test('a database deleted under an instance refuses it, and a new one can be made', () async {
      final name = freshName('deleted');
      final s = await openStore(name);
      await s.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
      await IndexedDbStorage.deleteDatabase(name);
      await expectLater(
        s.call('kv.get', {'ns': 'n', 'key': 'k'}),
        throwsA(storageError('store_unusable', 'deleted')),
      );
      final fresh = await openStore(name);
      expect(await fresh.call('kv.get', {'ns': 'n', 'key': 'k'}), isNull);
    });

    test('exists tells a database from none', () async {
      final name = freshName('exists');
      expect(await IndexedDbStorage.exists(name), Existence.no);
      await openStore(name);
      expect(await IndexedDbStorage.exists(name), Existence.yes);
    });

    test('a write finds out that the store was stamped with a newer schema meanwhile', () async {
      final name = freshName('stamped');
      final s = await openStore(name);
      await s.call('kv.put', {'ns': 'n', 'key': 'before', 'json': 1});
      // Something we cannot hear as an upgrade (no new IndexedDB version) moved the store's schema
      // on: the next write must not write into a store it does not understand any more.
      final raw = await rawOpen(name, 1);
      final tx = raw.transaction('meta'.toJS, 'readwrite');
      await rawRequest(
        tx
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
        s.call('kv.put', {'ns': 'n', 'key': 'after', 'json': 2}),
        throwsA(storageError('schema_too_new', '2')),
      );
      // Refused from then on, reads too, until the store is opened again.
      await expectLater(
        s.call('kv.get', {'ns': 'n', 'key': 'before'}),
        throwsA(storageError('schema_too_new')),
      );
      final check = await rawOpen(name, 1);
      final read = check.transaction('kv'.toJS, 'readonly');
      final rows = await rawRequest(read.objectStore('kv').count());
      check.close();
      expect(rows.dartify(), 1, reason: 'the refused write wrote nothing');
    });

    test('data with no schema version is not stamped as version 1', () async {
      final name = freshName('noversion');
      final s = await IndexedDbStorage.open(name);
      await s.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
      await s.close();
      addTearDown(() => IndexedDbStorage.deleteDatabase(name));
      final raw = await rawOpen(name, 1);
      final tx = raw.transaction('meta'.toJS, 'readwrite');
      await rawRequest(tx.objectStore('meta').clear());
      raw.close();
      await expectLater(IndexedDbStorage.open(name), throwsA(storageError('store_unusable')));
    });

    test('the contract\'s test hooks are not operations of a production store', () async {
      final s = await openStore(freshName('hooks'));
      for (final op in ['clock.set', 'conformance.dump', 'conformance.crashAfter']) {
        await expectLater(
          s.call(op, {'now': 1, 'rows': 1}),
          throwsA(storageError('invalid_argument')),
        );
      }
    });

    test('store.info says the schema version; store.reopen opens the database again', () async {
      final s = await openStore(freshName('info'));
      expect(asMap(await s.call('store.info', {}))['schemaVersion'], 1);
      await s.call('store.reopen', {});
      await s.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
      expect(asMap(await s.call('kv.get', {'ns': 'n', 'key': 'k'}))['json'], 1);
    });
  });

  group('errors', () {
    test('a failure of the browser is an error of the store, with the right code', () {
      final quota = idbError(web.DOMException('no room', 'QuotaExceededError'));
      expect(quota.code, IdbErrorCode.quotaExceeded);
      expect(quota.message, contains('no room'));
      final other = idbError(web.DOMException('gone', 'NotFoundError'));
      expect(other.code, IdbErrorCode.internal);
      expect(other.message, contains('NotFoundError'));
      final plain = idbError(StateError('x'));
      expect(plain.code, IdbErrorCode.internal);
    });

    test('a call on a closed instance fails', () async {
      final s = await IndexedDbStorage.open(freshName('closed'));
      await s.close();
      await IndexedDbStorage.deleteDatabase(s.databaseName);
      await expectLater(s.call('kv.get', {'ns': 'n', 'key': 'k'}), throwsA(isA<StateError>()));
    });
  });
}
