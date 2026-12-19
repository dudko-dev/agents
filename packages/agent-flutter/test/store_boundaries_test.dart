// Two lines this package's storage layer keeps, read from its source:
//
// - the library only ever imports the storage package's `ports.dart` (pure Dart): the package's
//   main library is `dart:ffi` and `dart:isolate`, and an import of it anywhere under `lib/` would
//   break every web build of an app that uses this package (a host opens `SqliteStorage` itself
//   and hands the `StorageBackend` in);
// - every class of the sembast layer is `@Deprecated`, naming what replaces it: they go with
//   sembast, three releases after the one that deprecates them.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('guard: lib/ imports only the storage package\'s ports.dart', () {
    final seen = <String>[];
    for (final f in Directory('lib').listSync(recursive: true).whereType<File>()) {
      if (!f.path.endsWith('.dart')) continue;
      for (final line in f.readAsLinesSync()) {
        final m = RegExp(
          r'''^(?:import|export)\s+'package:dudko_agent_store_sqlite/([^']+)''',
        ).firstMatch(line);
        if (m != null) seen.add('${f.path}: ${m[1]}');
      }
    }
    expect(seen, isNotEmpty, reason: 'the stores import the ports');
    expect(seen.where((s) => !s.endsWith(': ports.dart')), isEmpty);
  });

  test('guard: every class of the sembast layer is deprecated, naming its replacement', () {
    final lines = File('lib/src/store/chat_store.dart').readAsLinesSync();
    final classes = <String, String>{};
    for (var i = 0; i < lines.length; i++) {
      final m = RegExp(r'^class (\w+)').firstMatch(lines[i]);
      if (m == null) continue;
      // The annotation sits between the doc comment and the class.
      var j = i - 1;
      final annotation = StringBuffer();
      while (j >= 0 && !lines[j].startsWith('///') && lines[j].trim().isNotEmpty) {
        annotation.write('${lines[j]}\n');
        j--;
      }
      classes[m[1]!] = '$annotation';
    }
    expect(classes.keys, [
      'ChatStore',
      'SembastContextStore',
      'SembastSkillStore',
      'SembastRunStore',
      'SembastVfsStore',
    ]);
    const replacement = {
      'ChatStore': 'PortChatStore',
      'SembastContextStore': 'PortContextStore',
      'SembastSkillStore': 'PortSkillStore',
      'SembastRunStore': 'PortRunStore',
      'SembastVfsStore': 'PortVfsStore',
    };
    classes.forEach((name, annotation) {
      expect(annotation, contains('@Deprecated('), reason: name);
      expect(annotation, contains(replacement[name]!), reason: '$name names what replaces it');
      expect(annotation, contains('three releases'), reason: '$name says when it goes');
    });
  });
}
