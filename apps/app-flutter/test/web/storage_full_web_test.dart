// The notice that the storage is full, in a browser: what a refused write looks like where it
// reaches the app - on the new IndexedDB store (the store's own code), on the fallback's database
// (sembast_web over idb_shim, which carries the browser's exception as text), raw - and that each is
// told once, whoever dropped the error.
// ignore_for_file: deprecated_member_use

@TestOn('browser')
library;

import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/full.dart';
import 'package:dudko_agent_app/storage/full_watch.dart';
import 'package:dudko_agent_app/storage/quota.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show ChatStore, openAgentDatabase, StorageError;
import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart'
    show IdbErrorCode, IndexedDbStorage;
import 'package:flutter/foundation.dart' show FlutterError, FlutterErrorDetails;
import 'package:flutter_test/flutter_test.dart';

import 'patch.dart';

final _stamp = DateTime.now().microsecondsSinceEpoch;
var _count = 0;

/// The browser's own exception [name], as a thrown value would be.
JSAny? raw(String name) => globalContext.callMethod<JSAny?>(
  'eval'.toJS,
  "(() => { try { throw new DOMException('x', '$name'); } catch (e) { return e; } })()".toJS,
);

/// A write the browser gives up on without saying why (what idb_shim reports as an abort).
String abortsWrites(String database) =>
    '''
  const proto = IDBObjectStore.prototype; const put = proto.put; const add = proto.add;
  const guard = (original) => function (...args) {
    const request = original.apply(this, args);
    if (this.transaction.db.name === '$database') {
      const tx = this.transaction;
      queueMicrotask(() => { try { tx.abort(); } catch (_) {} });
    }
    return request;
  };
  proto.put = guard(put); proto.add = guard(add);
  return () => { proto.put = put; proto.add = add; };
''';

void main() {
  late String name;
  var told = 0;

  setUp(() {
    name = 'dudko-agent-full$_stamp-${_count++}.db';
    StorageFull.reset();
    told = 0;
    StorageFull.listen(() {
      told++;
      return true;
    });
  });
  tearDown(StorageFull.reset);

  test('the store\'s code is the one the app compares with', () {
    expect(quotaExceededCode, IdbErrorCode.quotaExceeded);
  });

  group('what is a quota failure in a browser', () {
    test('the store\'s code, and the browser\'s own exception as it came', () {
      expect(isQuotaFailure(StorageError(IdbErrorCode.quotaExceeded, 'x')), isTrue);
      expect(isQuotaFailure(StorageError(IdbErrorCode.internal, 'x')), isFalse);
      expect(isQuotaFailure(raw('QuotaExceededError')), isTrue);
      expect(isQuotaFailure(raw('AbortError')), isFalse);
      expect(isQuotaFailure(raw('NotFoundError')), isFalse);
    });

    test('nothing else: a string, a plain error, nothing', () {
      expect(isQuotaFailure('QuotaExceededError: x'), isFalse);
      expect(isQuotaFailure(StateError('QuotaExceededError')), isFalse);
      expect(isQuotaFailure(null), isFalse);
    });
  });

  group('the new store', () {
    late IndexedDbStorage store;
    late PortStorage storage;

    setUp(() async {
      store = await IndexedDbStorage.open(name, broadcast: false);
      storage = PortStorage(store, erase: () async {});
    });
    tearDown(() async {
      await store.close();
      await IndexedDbStorage.deleteDatabase(name);
    });

    test(
      'a write the browser refuses for want of room is told, and is the caller\'s all the same',
      () async {
        await withPatch(quotaExceeded(name, after: 0), () async {
          await expectLater(
            storage.settings.put('settings', {'a': 1}),
            throwsA(isA<StorageError>().having((e) => e.code, 'code', IdbErrorCode.quotaExceeded)),
          );
        });
        expect(told, 1);
        await storage.settings.put('settings', {'a': 2});
        expect(await storage.settings.get('settings'), {
          'a': 2,
        }, reason: 'the next save goes through');
      },
    );

    test('each writer of the app, once', () async {
      await withPatch(quotaExceeded(name, after: 0), () async {
        await expectLater(storage.settings.put('settings', {'a': 1}), throwsA(anything));
        await expectLater(storage.facts.put('f1', {'text': 'a'}), throwsA(anything));
        await expectLater(
          storage.chats.save('c1', [
            {'id': 'msg-0', 'role': 'user', 'content': 'mine'},
          ]),
          throwsA(anything),
        );
      });
      expect(told, 1);
    });

    test('a write the browser cut short without a reason is not told', () async {
      await withPatch(abortsWrites(name), () async {
        await expectLater(storage.settings.put('settings', {'a': 1}), throwsA(anything));
      });
      expect(told, 0);
    });
  });

  group('the fallback on the old database', () {
    test('a refused write of the records is told, and is the caller\'s', () async {
      final db = await openAgentDatabase(name: name);
      addTearDown(() async {
        await db.close();
      });
      final records = SembastRecords.main(db);
      Object? caught;
      await withPatch(quotaExceeded(name, after: 0), () async {
        try {
          await records.put('settings', {'a': 1});
        } catch (e) {
          caught = e;
        }
      });
      expect(caught, isNotNull);
      expect(isQuotaFailure(caught), isTrue, reason: 'idb_shim keeps the exception as its text');
      expect(told, 1);
      await records.put('settings', {'a': 2});
      expect(await records.get('settings'), {'a': 2});
    });

    test(
      'a write the browser cut short without a reason is not told: nothing says what it was',
      () async {
        final db = await openAgentDatabase(name: name);
        addTearDown(() async {
          await db.close();
        });
        final records = SembastRecords.main(db);
        Object? caught;
        await withPatch(abortsWrites(name), () async {
          try {
            await records.put('settings', {'a': 1});
          } catch (e) {
            caught = e;
          }
        });
        expect(caught, isNotNull);
        expect(isQuotaFailure(caught), isFalse);
        expect(told, 0);
      },
    );

    test('a chat that cannot be saved: its caller reports it, and the handler tells it', () async {
      final db = await openAgentDatabase(name: name);
      addTearDown(() async {
        await db.close();
      });
      final chats = ChatStore(db);
      final seen = <FlutterErrorDetails>[];
      final before = FlutterError.onError;
      FlutterError.onError = seen.add;
      final stop = watchStorageFull();
      try {
        await withPatch(quotaExceeded(name, after: 0), () async {
          try {
            await chats.save('c1', [
              {'id': 'msg-0', 'role': 'user', 'content': 'mine'},
            ]);
          } catch (e, st) {
            // As `AgentChat._save` does: the save is best effort, the error is reported.
            FlutterError.reportError(FlutterErrorDetails(exception: e, stack: st));
          }
        });
        expect(told, 1);
        expect(seen, hasLength(1), reason: 'and the report went on as it did');
      } finally {
        stop();
        FlutterError.onError = before;
      }
    });
  });
}
