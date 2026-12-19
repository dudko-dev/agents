// Several processes on one database (what a desktop app with two windows, or two apps, is): none of
// their writes is lost or doubled, the counter hands out each number once, the database is intact
// and the bytes are whole.
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_store_sqlite/conformance.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';
import 'package:sqlite3/sqlite3.dart';
import 'package:test/test.dart';

import 'support/contract.dart';

const _processes = ['a', 'b', 'c'];
const _iterations = 25;

void main() {
  late Directory dir;
  late String path;

  setUpAll(() {
    dir = scratch('two');
    path = '${dir.path}/s.db';
  });

  tearDownAll(() => dir.deleteSync(recursive: true));

  test('${_processes.length} processes write the same database at once', () async {
    // The build hook runs once, here, so the children do not race to make the library.
    SqliteStore.open('${dir.path}/warm.db').close();
    final startAt = DateTime.now().millisecondsSinceEpoch + 4000;
    final children = [
      for (final name in _processes)
        Process.start(Platform.resolvedExecutable, [
          'run',
          'test/support/hammer.dart',
          path,
          name,
          '$_iterations',
          '$startAt',
        ]),
    ];
    final started = await Future.wait(children);
    final outputs = await Future.wait([
      for (final p in started)
        Future.wait([
          p.stdout.transform(utf8.decoder).join(),
          p.stderr.transform(utf8.decoder).join(),
        ]),
    ]);
    final codes = await Future.wait([for (final p in started) p.exitCode]);
    for (var i = 0; i < codes.length; i++) {
      expect(codes[i], 0, reason: 'process ${_processes[i]}: ${outputs[i]}');
    }

    final raw = sqlite3.open(path);
    addTearDown(raw.close);
    expect(raw.select('PRAGMA integrity_check').single.columnAt(0), 'ok');
    expect(raw.select('PRAGMA journal_mode').single.columnAt(0), 'wal');

    final total = _processes.length * _iterations;
    // The journal and the session context number every entry once, with no gap.
    expect(
      [
        for (final r in raw.select("SELECT n FROM run_journal WHERE run_id = 'run' ORDER BY n"))
          r['n'],
      ],
      [for (var i = 1; i <= total; i++) i],
    );
    expect(
      [
        for (final r in raw.select(
          "SELECT seq FROM session_messages WHERE session_id = 'ses' ORDER BY seq",
        ))
          r['seq'],
      ],
      [for (var i = 1; i <= total; i++) i],
    );
    // Every message of the shared chat is there once.
    expect(
      raw
          .select(
            "SELECT COUNT(*) AS n FROM messages WHERE chat_id = 'shared' AND deleted_at IS NULL",
          )
          .single['n'],
      total,
    );
    // Each process's own rows.
    for (final name in _processes) {
      expect(
        raw.select("SELECT json FROM kv WHERE key = 'own-$name'").single['json'],
        '${_iterations - 1}',
      );
      expect(
        raw.select("SELECT COUNT(*) AS n FROM chats WHERE id LIKE 'own-$name-%'").single['n'],
        4,
      );
    }

    // The counter: each change number of an owner is given to one row only, none above it.
    final seqs = <int>[];
    for (final t in [
      'chats',
      'messages',
      'runs',
      'files',
      'skills',
      'lessons',
      'memory_facts',
      'kv',
    ]) {
      seqs.addAll([
        for (final r in raw.select('SELECT change_seq FROM $t')) r['change_seq']! as int,
      ]);
    }
    expect(seqs.toSet().length, seqs.length, reason: 'a change_seq was given twice');
    final top =
        raw
                .select("SELECT change_seq FROM owner_state WHERE owner_id = 'local'")
                .single['change_seq']!
            as int;
    expect(seqs.reduce((a, b) => a > b ? a : b), lessThanOrEqualTo(top));

    // The bytes: every file entry that is live has its blob complete and whole.
    final store = ConformanceStore.open(path);
    addTearDown(store.close);
    final dump =
        (store.call('conformance.dump', {}) as Map<String, Object?>)['tables']!
            as Map<String, Object?>;
    final parts = <String, List<Map<String, Object?>>>{};
    for (final p in (dump['blob_parts']! as List<Object?>).cast<Map<String, Object?>>()) {
      parts.putIfAbsent(p['sha256']! as String, () => []).add(p);
    }
    final live = [
      for (final f in (dump['files']! as List<Object?>).cast<Map<String, Object?>>())
        if (f['deletedAt'] == null) f,
    ];
    expect(live, isNotEmpty);
    for (final f in live) {
      final blob = (dump['blobs']! as List<Object?>).cast<Map<String, Object?>>().singleWhere(
        (b) => b['sha256'] == f['sha256'],
      );
      expect(blob['complete'], isTrue);
      final bytes = [
        for (final p
            in parts[f['sha256']]!..sort((a, b) => (a['idx']! as int).compareTo(b['idx']! as int)))
          ...base64Decode(p['data']! as String),
      ];
      expect(sha256.convert(bytes).toString(), f['sha256']);
    }
    for (final r in (dump['blob_refs']! as List<Object?>).cast<Map<String, Object?>>()) {
      expect(
        (dump['blobs']! as List<Object?>).cast<Map<String, Object?>>().any(
          (b) => b['sha256'] == r['sha256'] && b['complete'] == true,
        ),
        isTrue,
        reason: 'a reference to bytes that are not there',
      );
    }
  }, timeout: const Timeout(Duration(minutes: 5)));
}
