// Lines this package's storage layer keeps, read from its source and its pubspec:
//
// - the library only ever imports the storage package's `ports.dart` (pure Dart, no native code):
//   the SQLite backend's own library is `dart:ffi` and `dart:isolate`, and an import of it anywhere
//   under `lib/` would break every web build of an app that uses this package (a host opens
//   `SqliteStorage` itself and hands the `StorageBackend` in);
// - SQLite is not a dependency of this package: no app that uses it is made to carry `sqlite3`
//   (the backend is a dev dependency, for the tests, and the app picks its own);
// - every class of the sembast layer is `@Deprecated`, naming what replaces it: they go with
//   sembast, three releases after the one that deprecates them.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// The names under `dependencies:` of the pubspec (not `dev_dependencies:`).
List<String> dependencies() {
  final lines = File('pubspec.yaml').readAsLinesSync();
  final from = lines.indexWhere((l) => l.trim() == 'dependencies:');
  final names = <String>[];
  for (final l in lines.skip(from + 1)) {
    if (l.isNotEmpty && !l.startsWith(' ') && !l.startsWith('#')) break;
    final m = RegExp(r'^  ([a-z_0-9]+):').firstMatch(l);
    if (m != null) names.add(m.group(1)!);
  }
  return names;
}

void main() {
  test("guard: lib/ imports only the storage package's ports.dart", () {
    final seen = <String>[];
    for (final f in Directory('lib').listSync(recursive: true).whereType<File>()) {
      if (!f.path.endsWith('.dart')) continue;
      for (final line in f.readAsLinesSync()) {
        final m = RegExp(
          r'''^(?:import|export)\s+'package:(dudko_agent_store(?:_sqlite)?)/([^']+)''',
        ).firstMatch(line);
        if (m != null) seen.add('${f.path}: ${m[1]}/${m[2]}');
      }
    }
    expect(seen, isNotEmpty, reason: 'the stores import the ports');
    expect(
      seen.where((s) => !s.endsWith(': dudko_agent_store/ports.dart')),
      isEmpty,
      reason: 'nothing of the SQLite backend, and nothing of the storage package but its ports',
    );
  });

  test('guard: SQLite is no dependency of this package: a host that wants it adds it', () {
    final deps = dependencies();
    expect(deps, contains('dudko_agent_store'));
    expect(deps, isNot(contains('dudko_agent_store_sqlite')));
    expect(deps, isNot(contains('sqlite3')));
    expect(deps, isNot(contains('sqlite3_flutter_libs')));
    final pubspec = File('pubspec.yaml').readAsStringSync();
    // The backend is for this package's tests only.
    final dev = pubspec.substring(pubspec.indexOf('dev_dependencies:'));
    expect(dev, contains('dudko_agent_store_sqlite'));
    // The choice of where SQLite is built from is the app's (the `hooks:` section of ITS
    // pubspec), not this package's: nothing here says it.
    expect(pubspec, isNot(matches(RegExp(r'^hooks:', multiLine: true))));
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
