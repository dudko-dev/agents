@TestOn('browser')
@Timeout(Duration(minutes: 2))
library;

// What the store does with tombstones written before a delete blanked them (or by an older build
// in another tab): the opening scrubs them a while later, and no live row is ever touched.
import 'package:dudko_agent_store_indexeddb/conformance.dart';
import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart';
import 'package:test/test.dart';

import 'support/db.dart';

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
Future<void> _old(String name, int n) async {
  final s = await ConformanceStore.open(name);
  await s.call('conformance.load', {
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
  await s.close();
}

Future<List<Map<String, Object?>>> _dump(String name) async {
  final s = await ConformanceStore.open(name, fresh: false);
  final dump = (await s.call('conformance.dump', {})) as Map<String, Object?>;
  await s.close();
  final tables = dump['tables']! as Map<String, Object?>;
  return [for (final r in tables['kv']! as List<Object?>) r! as Map<String, Object?>];
}

int _held(List<Map<String, Object?>> rows) =>
    rows.where((r) => r['deletedAt'] != null && r['json'] != null).length;

void main() {
  String name(String hint) {
    final n = freshName(hint);
    addTearDown(() => IndexedDbStorage.deleteDatabase(n));
    return n;
  }

  test('the opening blanks old tombstones after its delay, and no live row', () async {
    final db = name('scrub-later');
    await _old(db, 300);
    final before = await _dump(db);
    final s = await IndexedDbStorage.open(
      db,
      broadcast: false,
      scrubAfter: const Duration(milliseconds: 300),
    );
    // The opening waits for nothing and has touched nothing.
    expect(_held(await _dump(db)), 300);
    var after = await _dump(db);
    for (var i = 0; i < 200 && _held(after) > 0; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 50));
      after = await _dump(db);
    }
    await s.close();
    expect(_held(after), 0);
    for (var i = 0; i < before.length; i++) {
      final was = before[i];
      expect(after[i], was['deletedAt'] == null ? was : {...was, 'json': null});
    }
  });

  test('a null delay leaves them to scrubTombstones; writes beside it are kept', () async {
    final db = name('scrub-asked');
    await _old(db, 600);
    final s = await IndexedDbStorage.open(db, broadcast: false, scrubAfter: null);
    await Future<void>.delayed(const Duration(milliseconds: 100));
    expect(_held(await _dump(db)), 600);
    var done = false;
    final run = s.scrubTombstones().then((n) {
      done = true;
      return n;
    });
    // From the far end towards the scrub, among them writes of live rows.
    final written = <String>[];
    var during = 0;
    for (var i = 599; i >= 0; i -= 11) {
      for (final id in ['dead$i', 'live$i']) {
        await s.call('kv.put', {'ns': 'n', 'key': id, 'json': 'new $id'});
        written.add(id);
      }
      if (!done) during++;
    }
    expect(await run, greaterThan(500));
    expect(during, greaterThan(0));
    final after = await _dump(db);
    for (final r in after) {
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
}
