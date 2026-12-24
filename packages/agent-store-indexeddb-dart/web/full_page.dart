// The page of one TAB in `tool/full.mjs`: the engine on a database the script names, one call at a
// time as a line of JSON, with the test knobs of a delete on a full store (the page dying between
// its two steps, a commit that fails).
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent_store_indexeddb/conformance.dart';
import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart';
import 'package:dudko_agent_store_indexeddb/src/core.dart' show StoreCore;

StoreCore? _store;

Future<String> _guard(Future<Object?> Function() body) async {
  try {
    return jsonEncode({'result': await body()});
  } on StorageError catch (e) {
    return jsonEncode({
      'error': {'code': e.code, 'message': e.message},
    });
  } catch (e) {
    return jsonEncode({
      'error': {'code': 'internal', 'message': '$e'},
    });
  }
}

JSPromise<JSString> _answer(Future<Object?> Function() body) =>
    _guard(body).then((s) => s.toJS).toJS;

void main() {
  final dart = JSObject();
  dart['open'] = ((JSString name) => _answer(() async {
    _store = await StoreCore.open(name.toDart);
    return null;
  })).toJS;
  dart['close'] = (() => _answer(() async {
    await _store?.close();
    _store = null;
    return null;
  })).toJS;
  dart['call'] = ((JSString op, JSString args) => _answer(
    () => _store!.call(op.toDart, jsonDecode(args.toDart) as Map<String, Object?>),
  )).toJS;
  // The page "dies" after a delete that only removed: its tombstones are not written.
  dart['die'] = ((JSBoolean on) {
    _store!.afterRemoveOnly = on.toDart ? () => throw StateError('the page dies here') : null;
  }).toJS;
  // The next transaction that writes is rolled back just before it would commit.
  dart['abort'] = (() {
    _store!.abortBeforeCommit = true;
  }).toJS;
  // The production store's scrub, as `open` runs it a while after the opening.
  dart['scrub'] = ((JSString name) => _answer(() async {
    final s = await IndexedDbStorage.open(name.toDart, scrubAfter: null);
    try {
      return await s.scrubTombstones();
    } finally {
      await s.close();
    }
  })).toJS;
  // Rows as an older build left them, loaded by the contract's test hook.
  dart['load'] = ((JSString name, JSString tables) => _answer(() async {
    final s = await ConformanceStore.open(name.toDart);
    await s.call('conformance.load', {'tables': jsonDecode(tables.toDart)});
    await s.close();
    return null;
  })).toJS;
  dart['openAndDelete'] = ((JSString name) => _answer(() async {
    final s = await IndexedDbStorage.open(name.toDart, scrubAfter: null);
    await s.close();
    await IndexedDbStorage.deleteDatabase(name.toDart);
    return null;
  })).toJS;
  globalContext['__dart'] = dart;
  globalContext['__ready'] = true.toJS;
}
