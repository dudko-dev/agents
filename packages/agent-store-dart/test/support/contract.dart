// Where the storage contract (packages/agent-protocol/storage) is, seen from a test: these tests
// run inside the monorepo and read the contract's own fixtures.
import 'dart:convert';
import 'dart:io';

final Directory contractDir = Directory('../agent-protocol/storage');

Object? readContractJson(String relative) =>
    jsonDecode(File('${contractDir.path}/$relative').readAsStringSync());

/// A fixture string written as `[text, repeat]` pieces.
String fromParts(Object? parts) {
  final out = StringBuffer();
  for (final piece in parts! as List<Object?>) {
    final p = piece! as List<Object?>;
    out.write((p[0]! as String) * (p[1]! as int));
  }
  return out.toString();
}

/// A scratch directory that goes away with [tearDown]'s caller.
Directory scratch(String name) => Directory.systemTemp.createTempSync('dudko_store_${name}_');
