// Makes a large old database, as an app that has been used for a long time has one
// (`dart run test/support/make_large.dart <directory> [<scale>]`), in a process of its own so the
// test that moves it starts from a process that has never held it. Pure Dart: no Flutter.
//
// It prints one line of JSON: the size of the file and what is in it (record counts per store, the
// SHA-256 of every big file, the length of the big session), to check the move against.

import 'dart:convert';
import 'dart:io';

import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:sembast/sembast_io.dart';

import '../helpers/legacy_db.dart';

String _words(int seed, int length) {
  const w = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india'];
  final b = StringBuffer();
  var i = seed;
  while (b.length < length) {
    b.write(w[(i * 7 + i ~/ 3) % w.length]);
    b.write(' ');
    i++;
  }
  return b.toString().substring(0, length);
}

List<int> _bytes(int n, int seed) => [for (var i = 0; i < n; i++) (i * 31 + seed) & 255];

Map<String, Object?> _chat(int n, int messages, int length) => {
  'id': 'chat-$n',
  'title': 'Chat $n',
  'createdAt': 1000 + n,
  'updatedAt': 5000 + n,
  'totalUsage': {'inputTokens': n, 'outputTokens': n * 2},
  'messages': [
    for (var i = 0; i < messages; i++)
      {
        'id': 'm$i',
        'role': i.isEven ? 'user' : 'assistant',
        'content': _words(n + i, length),
        'startedAt': 1000 + i,
      },
  ],
};

Future<void> main(List<String> a) async {
  final dir = Directory(a[0])..createSync(recursive: true);
  final scale = a.length > 1 ? int.parse(a[1]) : 1;
  final l = await LegacyDb.create(dir: dir);
  final counts = <String, int>{};
  final hashes = <String, String>{};

  Future<void> fill(String store, int n, Map<String, Object?> Function(int i) make) async {
    for (var from = 0; from < n; from += 100) {
      await l.db.transaction((txn) async {
        for (var i = from; i < from + 100 && i < n; i++) {
          final r = make(i);
          await l.store(store).record(r['@key'] as String).put(txn, r['@value']);
        }
      });
    }
    counts[store] = (counts[store] ?? 0) + n;
  }

  Map<String, Object?> rec(String key, Object? value) => {'@key': key, '@value': value};

  await fill('chats', 300 * scale, (i) => rec('chat-$i', _chat(i, 40, 600)));
  await fill('chats', 1, (i) => rec('chat-giant', _chat(100000, 3000, 300)));
  await fill(
    'memory',
    300 * scale,
    (i) => rec('chat-$i', {
      'messages': [
        for (var j = 0; j < 20; j++)
          {'role': j.isEven ? 'user' : 'assistant', 'content': _words(i + j, 300), 'ts': j},
      ],
    }),
  );
  var bigSession = 0;
  await fill('memory', 1, (i) {
    final messages = [
      for (var j = 0; j < 20; j++) {'role': 'user', 'content': _words(j, 150 * 1024), 'ts': j},
    ];
    bigSession = messages.fold(0, (n, m) => n + (m['content'] as String).length);
    return rec('big-session', {'messages': messages});
  });
  await fill('skills', 100, (i) => rec('note-$i', {'name': 'note-$i', 'content': _words(i, 400)}));
  await fill(
    'runs',
    300 * scale,
    (i) => rec('run-$i', {
      'runId': 'run-$i',
      'startedAt': i,
      'status': i % 3 == 0 ? 'complete' : 'executing',
      'goal': _words(i, 120),
      'sessionId': 'chat-$i',
      'remaining': i % 3 == 0
          ? []
          : [
              {'id': 's1', 'description': _words(i, 80)},
            ],
    }),
  );
  await fill(
    'files',
    400 * scale,
    (i) => rec('workspace:/docs/file-$i.txt', {
      'path': '/docs/file-$i.txt',
      'content': _words(i, 2048),
      'encoding': 'utf8',
      'mimeType': 'text/plain',
      'size': 2048,
      'updatedAt': 100 + i,
    }),
  );
  for (var i = 0; i < 4; i++) {
    final bytes = _bytes(4 * 1024 * 1024 + i, i + 1);
    hashes['/big-$i.bin'] = sha256.convert(bytes).toString();
    await fill(
      'files',
      1,
      (_) => rec('workspace:/big-$i.bin', {
        'path': '/big-$i.bin',
        'content': base64Encode(bytes),
        'encoding': 'base64',
        'mimeType': 'application/octet-stream',
        'size': bytes.length,
        'updatedAt': 900 + i,
      }),
    );
  }
  final text = _words(7, 3 * 1024 * 1024);
  hashes['/long.txt'] = sha256.convert(utf8.encode(text)).toString();
  await fill(
    'files',
    1,
    (_) => rec('workspace:/long.txt', {
      'path': '/long.txt',
      'content': text,
      'encoding': 'utf8',
      'mimeType': 'text/plain',
      'size': text.length,
      'updatedAt': 950,
    }),
  );
  await fill(
    'user_skills',
    50,
    (i) => rec('skill-$i', {'name': 'skill-$i', 'description': 'd', 'content': _words(i, 500)}),
  );
  await fill(
    'memory_facts',
    500 * scale,
    (i) => rec('fact-$i', {'id': 'fact-$i', 'text': _words(i, 100), 'at': i, 'by': 'user'}),
  );
  await fill(
    'model_listings',
    20,
    (i) =>
        rec('provider-$i', {'provider': 'p$i', 'at': i, 'models': List.generate(40, (k) => 'm$k')}),
  );
  await l.put('search_vectors', 'model', 'embed-1');
  await fill('search_vectors', 12000 * scale, (i) {
    final floats = [for (var d = 0; d < 96; d++) ((i * 31 + d) % 251) / 251.0];
    final data = Float32List.fromList(floats).buffer.asUint8List();
    return rec('v:${sha256.convert(utf8.encode('t$i'))}', base64Encode(data));
  });
  counts['search_vectors'] = counts['search_vectors']! + 1;
  await l.put('_main', 'settings', {'theme': 'dark'});
  await l.put('_main', 'consent', {'at': 9, 'version': 1});
  counts['_main'] = 2;
  await fill('extra', 1000, (i) => rec('k$i', {'i': i, 'text': _words(i, 200)}));
  await l.closeWriter();
  stdout.writeln(
    jsonEncode({
      'path': l.path,
      'bytes': File(l.path).lengthSync(),
      'counts': counts,
      'hashes': hashes,
      'bigSession': bigSession,
    }),
  );
}
