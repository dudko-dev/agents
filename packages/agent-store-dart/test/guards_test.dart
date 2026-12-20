// What makes this package safe to put under every host: it is pure Dart (no dart:io, no dart:ffi, no
// browser library) and its only dependency is `crypto`, so a web build, a server and a device take
// it alike, and no native library comes in with it.
import 'dart:io';

import 'package:test/test.dart';

List<File> _sources() => [
  for (final e in Directory('lib').listSync(recursive: true))
    if (e is File && e.path.endsWith('.dart')) e,
];

void main() {
  test('the library is found (a guard that scans nothing guards nothing)', () {
    expect(_sources().length, greaterThan(4));
  });

  test('no library of lib/ imports dart:io, dart:ffi or a browser library', () {
    final banned = RegExp(
      r'''^\s*(import|export)\s+['"]dart:(io|ffi|html|js|js_interop|js_util|isolate)\b''',
      multiLine: true,
    );
    final found = <String>[
      for (final f in _sources())
        if (banned.hasMatch(f.readAsStringSync())) f.path,
    ];
    expect(found, isEmpty, reason: 'the ports are pure Dart: $found');
  });

  test('the only dependency is crypto (no sqlite3, no Flutter, no native code)', () {
    final lines = File('pubspec.yaml').readAsLinesSync();
    final from = lines.indexWhere((l) => l.trim() == 'dependencies:');
    expect(from, isNonNegative);
    final names = <String>[];
    for (final l in lines.skip(from + 1)) {
      if (l.isNotEmpty && !l.startsWith(' ') && !l.startsWith('#')) break;
      final m = RegExp(r'^  ([a-z_0-9]+):').firstMatch(l);
      if (m != null) names.add(m.group(1)!);
    }
    expect(names, ['crypto']);
  });

  test('every library of lib/ is reachable from the package entry', () {
    final entry = File('lib/dudko_agent_store.dart').readAsStringSync();
    final missing = <String>[
      for (final f in _sources())
        if (!f.path.contains('/src/') &&
            !f.path.endsWith('dudko_agent_store.dart') &&
            !entry.contains("export '${f.uri.pathSegments.last}';"))
          f.path,
    ];
    expect(missing, isEmpty);
  });
}
