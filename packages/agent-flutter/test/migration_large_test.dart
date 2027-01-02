@Timeout(Duration(minutes: 10))
library;

// A device that has used the app for a long time has a large database, and sembast holds all of it
// in memory once it is open: the migration must add to that what one record costs, never what the
// whole database does. Here a database of ~50 MB (and, to see what grows, one with twice the
// records) is made and moved in processes of their own - so that what a move holds can be read off
// a heap with nothing else in it - and a process killed in the middle of it is started again.

import 'dart:convert';
import 'dart:io';
import 'dart:math' show max;

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show Json, PortVfsStore;
import 'package:dudko_agent_flutter/src/store/port_util.dart' show readAllPages;
import 'package:flutter_test/flutter_test.dart';

import 'helpers/compiled.dart';
import 'helpers/sqlite_backend.dart';

const _mib = 1024 * 1024;

Future<Json> _run(String script, List<String> args) async {
  final r = await Process.run(dartExecutable, [...await compiledRun(script), ...args]);
  if (r.exitCode != 0) throw StateError('$script ended with ${r.exitCode}: ${r.stderr}');
  final lines = (r.stdout as String).trim().split('\n');
  return jsonDecode(lines.last) as Json;
}

class _Old {
  _Old(this.dir, this.info);
  final Directory dir;
  final Json info;
  String get path => info['path'] as String;
  int get bytes => info['bytes'] as int;
  Map<String, Object?> get counts => (info['counts'] as Map).cast();
  Map<String, Object?> get hashes => (info['hashes'] as Map).cast();
}

class _Moved {
  _Moved(this.dir, this.result);
  final Directory dir;
  final Json result;
  Json get report => result['report'] as Json;
  List<Json> get stores => [for (final s in report['stores'] as List) (s as Map).cast()];
  Json store(String name) => stores.firstWhere((s) => s['store'] == name);
  int get calls => result['calls'] as int;

  /// The live heap the move held, above the opened old database, at fixed points of it.
  List<(String point, String store, int bytes)> get held => [
    for (final p in result['held'] as List) ((p as List)[0] as String, p[1] as String, p[2] as int),
  ];
}

final _dirs = <Directory>[];

Directory _temp(String what) {
  final d = Directory.systemTemp.createTempSync('agent-flutter-large-$what-');
  _dirs.add(d);
  return d;
}

Future<_Old> _make(int scale) async {
  final dir = _temp('old$scale');
  return _Old(dir, await _run('test/support/make_large.dart', ['${dir.path}/db', '$scale']));
}

Future<_Moved> _move(_Old old, {Directory? into, int? dieAt, bool measured = false}) async {
  final dir = into ?? _temp('new');
  final result = File('${dir.path}.result.json');
  if (result.existsSync()) result.deleteSync();
  final r = await Process.run(dartExecutable, [
    ...await compiledRun('test/support/large_child.dart'),
    old.path,
    dir.path,
    result.path,
    ?(dieAt == null ? null : '$dieAt'),
    if (measured) '--held',
  ]);
  if (dieAt != null) {
    expect(r.exitCode, 137, reason: 'it was killed at call $dieAt: ${r.stderr}');
    expect(result.existsSync(), isFalse);
    return _Moved(dir, const {});
  }
  if (r.exitCode != 0) throw StateError('the move ended with ${r.exitCode}: ${r.stderr}');
  addTearDown(() => result.deleteSync());
  return _Moved(dir, jsonDecode(result.readAsStringSync()) as Json);
}

// Each is made and moved once, when a test first asks: the tests share them.
final _small = _Cached(() async {
  final old = await _make(1);
  return (old, await _move(old, measured: true));
});
final _big = _Cached(() async {
  final old = await _make(2);
  return (old, await _move(old, measured: true));
});

class _Cached<T> {
  _Cached(this._make);
  final Future<T> Function() _make;
  Future<T>? _value;
  Future<T> get value => _value ??= _make();
}

void main() {
  tearDownAll(() {
    deleteCompiled();
    for (final d in _dirs) {
      if (d.existsSync()) d.deleteSync(recursive: true);
      final r = File('${d.path}.result.json');
      if (r.existsSync()) r.deleteSync();
    }
  });

  test('every store of a large database is moved, and reads back equal', () async {
    final (old, moved) = await _small.value;
    expect(old.bytes, greaterThan(40 * _mib));
    expect(moved.report['ok'], isTrue);
    for (final s in moved.stores) {
      final name = s['store'] as String;
      expect(s['records'], old.counts[name == '_main' ? '_main' : name], reason: name);
      expect(s['sourceCount'], s['targetCount'], reason: name);
      expect(s['sourceHash'], s['targetHash'], reason: name);
    }
    // What the ports do not model is carried, whole.
    expect(moved.store('extra')['carried'], 1000);
    expect(moved.store('search_vectors')['migrated'], old.counts['search_vectors']);
  });

  test(
    'no call is bigger than a part of a file: the big ones go in parts, a record at a time',
    () async {
      final (_, moved) = await _small.value;
      // Four files of 4 MiB and one of 3 MiB: a call of the new store never holds a whole one.
      expect(moved.result['largestCall'] as int, lessThan((1.5 * _mib).round()));
      expect((moved.result['ops'] as Map)['blobs.putPart'] as int, greaterThanOrEqualTo(20));
      // The vectors go 200 to a call, not one by one and not all at once.
      expect((moved.result['ops'] as Map)['vectors.put'] as int, lessThan(12001 ~/ 200 + 450));
    },
  );

  // What the move keeps of a record is the id of its row and, while the vectors are checked, a
  // digest of each one read back: about 400 B a vector, let go with the store. A move that kept
  // what it made of every record would keep more than 1 KiB a record. (This used to read the
  // resident set, which is mostly what the collector had not got to yet: 17 to 105 MiB for the
  // same code, and the floors of the two databases 23 MiB apart.)
  test('the move holds little of what it read: under 1 KiB a record more, and next to nothing once '
      'a store is done', () async {
    final (smallOld, small) = await _small.value;
    final (bigOld, big) = await _big.value;
    expect(bigOld.bytes, greaterThan(smallOld.bytes + 15 * _mib));
    expect(big.report['ok'], isTrue);
    int records(_Old old) => old.counts.values.fold(0, (n, c) => n + (c! as int));
    final extra = records(bigOld) - records(smallOld);
    expect(extra, greaterThan(13000));

    int most(_Moved m) => m.held.map((p) => p.$3).reduce(max);
    String mib(int bytes) => (bytes / _mib).toStringAsFixed(1);
    expect(
      (most(big) - most(small)) / extra,
      lessThan(1024),
      reason:
          'at most ${mib(most(small))} MiB held, and ${mib(most(big))} MiB with $extra more '
          'records',
    );
    // Once a store is done, what was held for it is let go: with twice the records, no more.
    Map<String, int> after(_Moved m) => {
      for (final (point, store, bytes) in m.held)
        if (point == 'after') store: bytes,
    };
    final (smallAfter, bigAfter) = (after(small), after(big));
    expect(bigAfter.keys, containsAll(['chats', 'files', 'search_vectors', 'extra']));
    for (final MapEntry(key: store, value: bytes) in bigAfter.entries) {
      expect(
        bytes - smallAfter[store]!,
        lessThan(3 * _mib),
        reason: 'after "$store": ${mib(smallAfter[store]!)} and ${mib(bytes)} MiB held',
      );
    }
  });

  test('what is in the new store is what was in the old one', () async {
    final (old, moved) = await _small.value;
    final b = SqliteBackend.open(dir: moved.dir)..keepLog = false;
    addTearDown(b.close);
    expect((await readAllPages(b, 'messages.list', {'chatId': 'chat-17'})).length, 40);
    expect((await readAllPages(b, 'messages.list', {'chatId': 'chat-giant'})).length, 3000);
    final session = await readAllPages(b, 'session.read', {'sessionId': 'big-session'});
    expect(session.length, 20);
    expect(
      session.fold<int>(0, (n, m) => n + ((m['json'] as Map)['content'] as String).length),
      old.info['bigSession'],
    );
    final files = PortVfsStore(b);
    for (final e in old.hashes.entries) {
      final f = await files.get('workspace:${e.key}');
      expect(f, isNotNull, reason: e.key);
      expect(sha256.convert(f!.bytes).toString(), e.value, reason: e.key);
    }
    expect(
      (await readAllPages(b, 'vectors.list')).length,
      (old.counts['search_vectors']! as int) - 1,
    );
  });

  test(
    'killed in the middle of a large database, started again: it goes on, and ends equal',
    () async {
      final (old, whole) = await _small.value;
      final dir = _temp('crash');
      await _move(old, into: dir, dieAt: 9000);
      final again = await _move(old, into: dir);
      expect(again.report['ok'], isTrue);
      // It did not begin again: what was moved before is not moved twice.
      expect(again.calls, lessThan(whole.calls - 5000));
      for (final s in again.stores) {
        final name = s['store'] as String;
        expect(s['sourceHash'], whole.store(name)['sourceHash'], reason: name);
        expect(s['targetHash'], whole.store(name)['targetHash'], reason: name);
      }
    },
  );
}
