// The Dart backend of the storage contract (packages/agent-store-sqlite-dart) on a database the
// test names, one line of JSON in per call and one out. store-sqlite-dart.test.ts builds it in a
// temporary project and puts it beside the Node backend on one file.
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';

void _say(Object? value) => stdout.write(
  '${jsonEncode(value).replaceAll('\u2028', r'\u2028').replaceAll('\u2029', r'\u2029')}\n',
);

Future<void> main(List<String> args) async {
  final store = SqliteStore.open(args.single);
  _say({'ready': true});
  await for (final line in stdin.transform(utf8.decoder).transform(const LineSplitter())) {
    final req = jsonDecode(line) as Map<String, Object?>;
    final id = req['id'];
    try {
      final result = store.call(req['op']! as String, req['args']! as Map<String, Object?>);
      _say({'id': id, 'result': result});
    } on StorageError catch (e) {
      _say({
        'id': id,
        'error': {'code': e.code, 'message': e.message},
      });
    }
    await stdout.flush();
  }
  store.close();
}
