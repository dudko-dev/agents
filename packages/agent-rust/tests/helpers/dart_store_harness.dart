// The Dart package's store (packages/agent-store-sqlite-dart) under the contract's stdio
// protocol, on the database file it is given: the other half of the test that one file opens in
// both (tests/storage_sqlite.rs, which makes a package around this file in a temporary directory
// and builds it). The package's own harness makes a file of its own, so it cannot be shared.
//
//   dart_store_harness <database>
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_store_sqlite/conformance.dart';
import 'package:dudko_agent_store_sqlite/ports.dart';

// JSON leaves U+2028 and U+2029 unescaped, and some line readers end a line there.
String _line(Object? value) =>
    '${jsonEncode(value).replaceAll('\u2028', r'\u2028').replaceAll('\u2029', r'\u2029')}\n';

Future<void> main(List<String> args) async {
  final store = ConformanceStore.open(args.single);
  stdout.write(
    _line({
      'harness': {'backend': 'dudko_agent_store_sqlite', 'version': packageVersion},
    }),
  );
  await stdout.flush();
  await for (final line in stdin.transform(utf8.decoder).transform(const LineSplitter())) {
    if (line.trim().isEmpty) continue;
    stdout.write(_line(_answer(store, line)));
    await stdout.flush();
  }
  store.close();
}

Map<String, Object?> _answer(ConformanceStore store, String line) {
  Object? id;
  try {
    final req = jsonDecode(line) as Map<String, Object?>;
    id = req['id'];
    final result = store.call(
      req['op']! as String,
      (req['args'] ?? <String, Object?>{}) as Map<String, Object?>,
    );
    return {'id': id, 'result': result};
  } on StorageError catch (e) {
    return {
      'id': id,
      'error': {'code': e.code, 'message': e.message},
    };
  } catch (e) {
    return {
      'id': id,
      'error': {'code': 'internal', 'message': '$e'},
    };
  }
}
