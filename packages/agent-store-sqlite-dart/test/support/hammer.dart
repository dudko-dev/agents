// One of the processes of two_process_test.dart: opens the database it is given and writes to it
// as hard as it can, next to the others, through every kind of write (rows, the counter, a
// journal, a session, bytes in parts, the collector), then exits 0.
//
//   dart run test/support/hammer.dart <database> <name> <iterations> <start at, epoch ms>
import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';

String _b64(List<int> b) => base64Encode(b);

void main(List<String> args) {
  final path = args[0];
  final name = args[1];
  final n = int.parse(args[2]);
  final startAt = int.parse(args[3]);
  final store = SqliteStore.open(path, busyTimeoutMs: 120000);
  // They all begin together.
  while (DateTime.now().millisecondsSinceEpoch < startAt) {}
  for (var i = 0; i < n; i++) {
    store.call('chats.put', {
      'id': 'own-$name-${i % 4}',
      'title': 'chat $name $i',
      'createdAt': 1,
      'contentAt': 1000 + i,
    });
    store.call('chats.put', {'id': 'shared', 'title': 'shared', 'createdAt': 1, 'contentAt': 1});
    store.call('messages.put', {
      'chatId': 'shared',
      'msgId': '$name-$i',
      'ord': i + 1,
      'json': {'by': name, 'i': i},
      'contentAt': 2000 + i,
    });
    store.call('kv.put', {'ns': 'n', 'key': 'own-$name', 'json': i});
    store.call('kv.put', {'ns': 'n', 'key': 'shared', 'json': '$name $i'});
    store.call('runs.journalAppend', {
      'runId': 'run',
      'entryId': '$name-$i',
      'json': {'by': name},
    });
    store.call('session.append', {
      'sessionId': 'ses',
      'items': [
        {'by': name, 'i': i},
      ],
    });
    // Bytes in parts, referenced by a file.
    final whole = utf8.encode('blob of $name number $i ' * 40);
    final sha = sha256.convert(whole).toString();
    store.call('blobs.begin', {'sha256': sha, 'size': whole.length});
    final cut = whole.length ~/ 3;
    store.call('blobs.putPart', {
      'sha256': sha,
      'index': 1,
      'data': _b64(whole.sublist(cut, 2 * cut)),
    });
    store.call('blobs.putPart', {'sha256': sha, 'index': 0, 'data': _b64(whole.sublist(0, cut))});
    store.call('blobs.putPart', {'sha256': sha, 'index': 2, 'data': _b64(whole.sublist(2 * cut))});
    store.call('blobs.commit', {'sha256': sha});
    store.call('files.put', {'ns': 'w', 'path': '$name/$i', 'sha256': sha});
    if (i % 5 == 4) store.call('files.delete', {'ns': 'w', 'path': '$name/${i - 2}'});
    // The collector runs among the writers: the grace keeps what they are still writing.
    if (i % 6 == 5) store.call('blobs.collect', {});
  }
  store.close();
}
