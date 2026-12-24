// What the store does with tombstones written before a delete blanked them (or by an older build
// writing to the same file): the opening scrubs them a while later, and no live row is ever
// touched.
import 'dart:io';

import 'package:dudko_agent_store_sqlite/conformance.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';
import 'package:test/test.dart';

Map<String, Object?> _row(String id, int seq, {required bool dead}) => {
  'ownerId': 'local',
  'ns': 'n',
  'key': id,
  'json': dead ? 'deleted $id' : 'kept $id',
  'legacyKey': null,
  'changeSeq': seq,
  'updatedAt': dead ? 900 : 500,
  'deletedAt': dead ? 900 : null,
};

/// A database of [n] live settings and [n] deleted the old way, which keep what they held.
void _old(String path, int n) {
  final s = ConformanceStore.open(path);
  s.call('conformance.load', {
    'tables': {
      'kv': [
        for (var i = 0; i < n; i++) ...[
          _row('dead$i', 1 + 2 * i, dead: true),
          _row('live$i', 2 + 2 * i, dead: false),
        ],
      ],
      'owner_state': [
        {'ownerId': 'local', 'changeSeq': 2 * n, 'vectorsModel': null},
      ],
      'meta': [
        {'key': 'schema_version', 'value': '1'},
      ],
    },
  });
  s.close();
}

List<Map<String, Object?>> _dump(String path) {
  final s = ConformanceStore.open(path);
  final dump = s.call('conformance.dump', {})! as Map<String, Object?>;
  s.close();
  final tables = dump['tables']! as Map<String, Object?>;
  return [for (final r in tables['kv']! as List<Object?>) r! as Map<String, Object?>];
}

int _held(List<Map<String, Object?>> rows) =>
    rows.where((r) => r['deletedAt'] != null && r['json'] != null).length;

void main() {
  late Directory dir;
  setUp(() => dir = Directory.systemTemp.createTempSync('dudko_tombstones_'));
  tearDown(() => dir.deleteSync(recursive: true));

  test('the opening blanks old tombstones after its delay, and no live row', () async {
    final path = '${dir.path}/a.db';
    _old(path, 800);
    final before = _dump(path);
    final s = await SqliteStorage.open(path, scrubAfter: const Duration(milliseconds: 500));
    // The opening waits for nothing and has touched nothing.
    expect(_held(_dump(path)), 800);
    var after = _dump(path);
    for (var i = 0; i < 200 && _held(after) > 0; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 50));
      after = _dump(path);
    }
    await s.close();
    expect(_held(after), 0);
    for (var i = 0; i < before.length; i++) {
      final was = before[i];
      expect(after[i], was['deletedAt'] == null ? was : {...was, 'json': null});
    }
  });

  test('a null delay leaves them to scrubTombstones; writes beside it are kept', () async {
    final path = '${dir.path}/a.db';
    _old(path, 3000);
    final s = await SqliteStorage.open(path, scrubAfter: null);
    await Future<void>.delayed(const Duration(milliseconds: 100));
    expect(_held(_dump(path)), 3000);
    var done = false;
    final run = s.scrubTombstones().then((n) {
      done = true;
      return n;
    });
    // From the far end towards the scrub, among them writes of live rows.
    final written = <String>[];
    var during = 0;
    for (var i = 2999; i >= 0; i -= 17) {
      for (final id in ['dead$i', 'live$i']) {
        await s.call('kv.put', {'ns': 'n', 'key': id, 'json': 'new $id'});
        written.add(id);
      }
      if (!done) during++;
    }
    expect(await run, greaterThan(2500));
    expect(during, greaterThan(0));
    for (final r in _dump(path)) {
      final id = r['key']! as String;
      final expected = written.contains(id)
          ? 'new $id'
          : id.startsWith('live')
          ? 'kept $id'
          : null;
      expect(r['json'], expected, reason: id);
    }
    expect(await s.scrubTombstones(), 0);
    await s.close();
  });

  test('a store closed before the delay, and the synchronous store, scrub nothing', () async {
    final path = '${dir.path}/a.db';
    _old(path, 10);
    final s = await SqliteStorage.open(path, scrubAfter: const Duration(milliseconds: 50));
    await s.close();
    final sync = SqliteStore.open(path);
    await Future<void>.delayed(const Duration(milliseconds: 200));
    expect(_held(_dump(path)), 10);
    expect(sync.call('tombstones.scrub', {}), {'scrubbed': 10});
    sync.close();
    expect(_held(_dump(path)), 0);
  });
}
