// The stdio harness the contract's shared runner drives (packages/agent-protocol/storage): one
// line of JSON in per call, one out. A fresh store in a temporary directory per process, removed
// when stdin closes.
//
//   node --experimental-strip-types storage/src/cli.ts -- dart run bin/storage_harness.dart
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_store_sqlite/conformance.dart';
import 'package:dudko_agent_store_sqlite/ports.dart';

// JSON leaves U+2028 and U+2029 unescaped, and some line readers end a line there: both are
// written as escapes, so a line holds one JSON value whatever reads it.
String _line(Object? value) =>
    '${jsonEncode(value).replaceAll('\u2028', r'\u2028').replaceAll('\u2029', r'\u2029')}\n';

Future<void> main() async {
  final dir = Directory.systemTemp.createTempSync('dudko_store_');
  final store = ConformanceStore.open('${dir.path}/store.db');
  stdout.write(
    _line({
      'harness': {'backend': 'dudko_agent_store_sqlite', 'version': packageVersion},
    }),
  );
  await stdout.flush();
  final pending = StringBuffer();
  await for (final chunk in stdin.transform(utf8.decoder)) {
    pending.write(chunk);
    var text = pending.toString();
    var at = text.indexOf('\n');
    while (at >= 0) {
      final line = text.substring(0, at);
      text = text.substring(at + 1);
      if (line.trim().isNotEmpty) stdout.write(_line(_answer(store, line)));
      at = text.indexOf('\n');
    }
    pending
      ..clear()
      ..write(text);
    await stdout.flush();
  }
  store.close();
  dir.deleteSync(recursive: true);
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
