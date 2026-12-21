@TestOn('browser')
@Timeout(Duration(minutes: 3))
library;

// A call is one transaction: whatever stops it - a crash at any row, an error half way, a closed
// connection - leaves the database exactly as it was; and a call that writes thousands of rows
// is still one transaction (it does not wait for anything but IndexedDB).
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent_store_indexeddb/ports.dart';
import 'package:test/test.dart';

import 'support/db.dart';

Map<String, Object?> asMap(Object? v) => (v! as Map).cast<String, Object?>();

Future<Map<String, Object?>> dump(Object store) async {
  final r = await (store as dynamic).call('conformance.dump', <String, Object?>{});
  return asMap(r);
}

void main() {
  test('a crash before any row of a chat save leaves everything as it was', () async {
    final s = await openConformance(freshName('crash'));
    await s.call('chats.put', {'id': 'c', 'title': 'one', 'createdAt': 1, 'contentAt': 10});
    for (var i = 1; i <= 3; i++) {
      await s.call('messages.put', {
        'chatId': 'c',
        'msgId': 'm$i',
        'ord': i,
        'json': {'id': 'm$i', 'role': 'user', 'content': 'text $i'},
        'contentAt': 10 + i,
      });
    }
    final before = await dump(s);
    // Every row a save writes is a place to die at.
    Map<String, Object?> save() => {
      'id': 'c',
      'title': 'two',
      'createdAt': 1,
      'contentAt': 99,
      'messages': [
        {
          'json': {'id': 'm1', 'role': 'user', 'content': 'changed'},
        },
        {
          'json': {'id': 'm3', 'role': 'user', 'content': 'changed too'},
        },
        {
          'json': {'id': 'm4', 'role': 'user', 'content': 'new'},
        },
      ],
    };
    var died = 0;
    for (var row = 0; row < 12; row++) {
      await s.call('conformance.crashAfter', {'rows': row});
      try {
        await s.call('messages.saveChat', save());
        // The save has fewer rows than this: it went through, and the crash was not used.
        break;
      } on StorageError catch (e) {
        expect(e.code, 'crashed');
        died++;
        expect(await dump(s), before, reason: 'a crash before row ${row + 1}');
      }
    }
    // The view is three messages this tab wrote, and the chat has three that are not in it: the
    // save appends the view's (three rows) and moves the header (one): four places to die at.
    expect(died, 4);
    final all = asMap(await s.call('messages.list', {'chatId': 'c'}));
    expect(
      [for (final m in all['items']! as List) asMap(asMap(m)['json'])['content']],
      ['text 1', 'text 2', 'text 3', 'changed', 'changed too', 'new'],
    );
  });

  test('a call that fails half way has written nothing', () async {
    final s = await openConformance(freshName('half'));
    await s.call('chats.put', {'id': 'c', 'title': 't', 'createdAt': 1, 'contentAt': 1});
    final before = await dump(s);
    // The first item is fine, the second is refused: the vectors model is another one.
    await s.call('vectors.setModel', {'model': 'm1'});
    final mid = await dump(s);
    await expectLater(
      s.call('vectors.put', {
        'model': 'm1',
        'items': [
          {'textHash': 'a', 'dim': 1, 'vec': 'AAAAAA=='},
          {'textHash': 'b', 'dim': 2, 'vec': 'AAAAAA=='}, // 4 bytes for 2 floats: refused
        ],
      }),
      throwsA(storageError('invalid_argument')),
    );
    expect(await dump(s), mid);
    expect(before, isNot(mid));
  });

  test('thousands of rows in one call are one transaction', () async {
    final s = await openConformance(freshName('many'));
    final items = [
      for (var i = 0; i < 4000; i++) {'text': 'chunk $i', 'terms': 't$i', 'textHash': 'h$i'},
    ];
    final watch = Stopwatch()..start();
    final r = await s.call('search.putDoc', {
      'key': 'doc',
      'kind': 'file',
      'stamp': 's',
      'chunks': items,
    });
    expect(asMap(r)['chunks'], 4000);
    final session = await s.call('session.append', {
      'sessionId': 'x',
      'items': [
        for (var i = 0; i < 4000; i++) {'n': i},
      ],
    });
    expect(asMap(session)['count'], 4000);
    watch.stop();
    // Not a benchmark: a transaction that is dropped half way shows as an error, not as slowness.
    expect(watch.elapsed, lessThan(const Duration(seconds: 60)));
    final page = asMap(await s.call('session.read', {'sessionId': 'x', 'limit': 500}));
    expect((page['items']! as List).length, 500);
    expect(page['next'], isNotNull);
  });

  test('bytes survive the trip: every byte value, in a vector and in a blob part', () async {
    final s = await openConformance(freshName('bytes'));
    final all = Uint8List.fromList([for (var i = 0; i < 256; i++) i]);
    final four = Uint8List.fromList([for (var i = 0; i < 256; i++) i])..length;
    await s.call('vectors.setModel', {'model': 'm'});
    await s.call('vectors.put', {
      'model': 'm',
      'items': [
        {'textHash': 'h', 'dim': 64, 'vec': base64Encode(four)},
      ],
    });
    final got = asMap(await s.call('vectors.list', {}));
    expect(base64Decode(asMap((got['items']! as List).single)['vec']! as String), four);
    final put = asMap(await s.call('blobs.put', {'data': base64Encode(all)}));
    final back = asMap(await s.call('blobs.get', {'sha256': put['sha256']}));
    expect(base64Decode(back['data']! as String), all);
  });
}
