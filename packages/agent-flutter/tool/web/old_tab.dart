// A tab of the PREVIOUS release: sembast_web opened as `openAgentDatabase` opens it
// (`databaseFactoryWeb.openDatabase(name)`), writing chats. Compiled by `tool/web_migration_tabs.mjs`.
import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:sembast_web/sembast_web.dart';

JSPromise<JSString> _promise(Future<Object?> Function() body) => (() async {
  try {
    return jsonEncode({'ok': await body()}).toJS;
  } catch (e) {
    return jsonEncode({'error': '${e.runtimeType}: $e'}).toJS;
  }
})().toJS;

Database? _db;
final _chats = StoreRef<String, Map<String, Object?>>('chats');

Map<String, Object?> _chat(String id, int n) => {
  'id': id,
  'title': 'Chat $id',
  'createdAt': 1000 + n,
  'updatedAt': 2000 + n,
  'messages': [
    {'id': 'msg-0', 'role': 'user', 'content': 'hello $id', 'startedAt': 1000 + n},
    {'id': 'msg-1', 'role': 'assistant', 'content': 'hi $id', 'startedAt': 1001 + n},
  ],
};

void main() {
  final tab = JSObject();
  tab['open'] = ((JSString name) => _promise(() async {
    _db = await databaseFactoryWeb.openDatabase(name.toDart);
    return 'open';
  })).toJS;
  // Writes chats `<prefix>-<i>` for i in [from, to).
  tab['write'] = ((JSString prefix, JSNumber from, JSNumber to) => _promise(() async {
    for (var i = from.toDartInt; i < to.toDartInt; i++) {
      await _chats.record('${prefix.toDart}-$i').put(_db!, _chat('${prefix.toDart}-$i', i));
    }
    return await _chats.count(_db!);
  })).toJS;
  tab['count'] = (() => _promise(() async => await _chats.count(_db!))).toJS;
  tab['close'] = (() => _promise(() async {
    await _db!.close();
    return 'closed';
  })).toJS;
  globalContext['__oldTab'] = tab;
}
