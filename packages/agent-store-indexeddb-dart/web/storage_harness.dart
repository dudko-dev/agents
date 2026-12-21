// The page the contract's runner drives in a browser (`tool/browser_harness.mjs` loads it and
// carries the runner's JSON lines to `__call`): a fresh `ConformanceStore` in the page's own
// IndexedDB database, one call at a time, the answer as a line of JSON.
import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent_store_indexeddb/conformance.dart';
import 'package:dudko_agent_store_indexeddb/ports.dart';

Future<void> main() async {
  final store = await ConformanceStore.open('conformance');
  Future<String> answer(String op, String argsJson) async {
    try {
      final args = jsonDecode(argsJson) as Map<String, Object?>;
      return jsonEncode({'result': await store.call(op, args)});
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

  globalContext['__call'] = ((JSString op, JSString args) => answer(
    op.toDart,
    args.toDart,
  ).then((text) => text.toJS).toJS).toJS;
  globalContext['__version'] = packageVersion.toJS;
  globalContext['__ready'] = true.toJS;
}
