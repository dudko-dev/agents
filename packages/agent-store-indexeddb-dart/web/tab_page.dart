// The page of one TAB in `tool/two_tabs.mjs`: a production `IndexedDbStorage` on a database the
// script names (several pages of one browser context open the same one), one call at a time as a
// line of JSON, and what other tabs told this one on the channel.
import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart';

IndexedDbStorage? _store;
final List<Map<String, Object?>> _remote = [];
final List<Map<String, Object?>> _own = [];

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

void main() {
  final tab = JSObject();
  tab['open'] = ((JSString name, JSString id) => _guard(() async {
    final s = await IndexedDbStorage.open(name.toDart, instanceId: id.toDart);
    s.notices.listen((n) => _own.add(n.toJson()));
    s.remoteNotices.listen((r) => _remote.add({'from': r.from, ...r.notice.toJson()}));
    _store = s;
    return <String, Object?>{};
  }).then((t) => t.toJS).toJS).toJS;
  tab['call'] = ((JSString op, JSString args) => _guard(
    () => _store!.call(op.toDart, jsonDecode(args.toDart) as Map<String, Object?>),
  ).then((t) => t.toJS).toJS).toJS;
  tab['remote'] = (() => jsonEncode(_remote).toJS).toJS;
  tab['own'] = (() => jsonEncode(_own).toJS).toJS;
  tab['close'] = (() => _guard(() async {
    await _store?.close();
    return <String, Object?>{};
  }).then((t) => t.toJS).toJS).toJS;
  globalContext['__tab'] = tab;
  globalContext['__ready'] = true.toJS;
}
