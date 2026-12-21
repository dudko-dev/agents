// A tab of the NEW release, as the app's start-up uses the move (`apps/app-flutter/lib/storage`):
// `startMove` (the lock, then the look, then the old database, which waits for the tabs of the
// previous release), then the move under the lock it holds. Compiled by `tool/web_migration_tabs.mjs`, which drives it from outside.
import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart';
import 'package:web/web.dart' as web;

JSPromise<JSString> _promise(Future<Object?> Function() body) => (() async {
  try {
    return jsonEncode({'ok': await body()}).toJS;
  } catch (e) {
    return jsonEncode({'error': '${e.runtimeType}: $e'}).toJS;
  }
})().toJS;

final _events = <String>[];
void _say(String what) => _events.add(what);

Future<Object?> _move(String oldName, String newName, {int checkpoint = 25}) async {
  final store = await IndexedDbStorage.open(newName, broadcast: false);
  try {
    _say('lock?');
    // The lock, then the look, then the open: the one way the app starts a move.
    final start = await startMove(
      oldName,
      onFound: () => _say('lock held'),
      onBlocked: () => _say('waiting for the other windows'),
    );
    try {
      final legacy = start.database;
      if (legacy == null) {
        _say('lock held');
        _say('no old database');
        await markMigrationComplete(store);
        return {'moved': false, 'none': true};
      }
      _say('old database open');
      final report = await migrateFromSembast(
        legacy: legacy,
        backend: store,
        options: MigrationOptions(
          lock: MigrationLock.inIsolate('held:$oldName'),
          checkpointRecords: checkpoint,
        ),
      );
      _say('moved');
      return {
        'moved': report.stores.any((s) => s.outcome == StoreOutcome.migrated),
        'ok': report.ok,
        'chats': report['chats']?.records,
      };
    } finally {
      await start.release();
      _say('lock released');
    }
  } finally {
    await store.close();
  }
}

void main() {
  final tab = JSObject();
  tab['move'] = ((JSString oldName, JSString newName) => _promise(
    () => _move(oldName.toDart, newName.toDart),
  )).toJS;
  tab['events'] = (() => jsonEncode(_events).toJS).toJS;
  tab['chats'] = ((JSString newName) => _promise(() async {
    final store = await IndexedDbStorage.open(newName.toDart, broadcast: false);
    try {
      final list = await store.call('chats.list', {}) as Map;
      final ids = [for (final c in list['items'] as List) (c as Map)['id']];
      final messages = <String, int>{};
      for (final id in ids) {
        final m = await store.call('messages.list', {'chatId': id}) as Map;
        messages['$id'] = (m['items'] as List).length;
      }
      return {
        'chats': ids.length,
        'messages': messages,
        'complete': await isMigrationComplete(store),
      };
    } finally {
      await store.close();
    }
  })).toJS;
  tab['databases'] = (() => _promise(() async {
    final l = await web.window.indexedDB.databases().toDart;
    return [for (final d in l.toDart) '${d.name}@${d.version}'];
  })).toJS;
  globalContext['__newTab'] = tab;
}
