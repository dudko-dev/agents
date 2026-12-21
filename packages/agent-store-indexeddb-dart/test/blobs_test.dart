@TestOn('browser')
@Timeout(Duration(minutes: 2))
library;

// Bytes in parts: the set is written one part per transaction and becomes readable only when one
// more transaction has verified it; a set nobody finishes goes with the collector.
import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart';
import 'package:test/test.dart';

import 'support/db.dart';

Map<String, Object?> asMap(Object? v) => (v! as Map).cast<String, Object?>();

Uint8List bytesOf(int n, [int seed = 7]) {
  final r = Random(seed);
  return Uint8List.fromList([for (var i = 0; i < n; i++) r.nextInt(256)]);
}

String shaOf(List<int> b) => sha256.convert(b).toString();

Future<void> upload(IndexedDbStorage s, Uint8List data, int partSize) async {
  final sha = shaOf(data);
  await s.call('blobs.begin', {'sha256': sha, 'size': data.length});
  var index = 0;
  for (var at = 0; at < data.length; at += partSize) {
    final end = min(at + partSize, data.length);
    await s.call('blobs.putPart', {
      'sha256': sha,
      'index': index++,
      'data': base64Encode(data.sublist(at, end)),
    });
  }
}

Future<Uint8List> download(IndexedDbStorage s, String sha, {int? offset, int? length}) async {
  final r = asMap(await s.call('blobs.get', {'sha256': sha, 'offset': ?offset, 'length': ?length}));
  return base64Decode(r['data']! as String);
}

void main() {
  late IndexedDbStorage s;
  late Clock clock;
  late String dbName;

  setUp(() async {
    clock = Clock();
    dbName = freshName('blobs');
    s = await openStore(dbName, clock: clock);
  });

  test('a big blob in many parts is readable whole, and in ranges that cross the parts', () async {
    final data = bytesOf(1000000);
    await upload(s, data, 150000);
    final sha = shaOf(data);
    expect(await s.call('blobs.commit', {'sha256': sha}), {'size': data.length});
    expect(await download(s, sha), data);
    // Ranges: inside a part, across two, across five, the last bytes, past the end.
    for (final (offset, length) in [
      (10, 100),
      (149990, 20),
      (100000, 600000),
      (999990, 100),
      (1200000, 5),
      (0, 0),
    ]) {
      final from = min(offset, data.length);
      final to = min(from + length, data.length);
      expect(await download(s, sha, offset: offset, length: length), data.sublist(from, to));
    }
  });

  test('a set that is not committed is invisible, and the same bytes can finish it', () async {
    final data = bytesOf(5000);
    final sha = shaOf(data);
    await upload(s, data, 2000);
    expect(await s.call('blobs.has', {'sha256': sha}), {'exists': false});
    expect(await s.call('blobs.get', {'sha256': sha}), isNull);
    await expectLater(
      s.call('files.put', {'ns': 'w', 'path': 'f', 'sha256': sha}),
      throwsA(storageError('blob_missing')),
    );
    // Another window resumes: it is told how far the upload got.
    expect(await s.call('blobs.begin', {'sha256': sha, 'size': 5000}), {
      'state': 'incomplete',
      'parts': 3,
    });
    await s.call('blobs.commit', {'sha256': sha});
    expect(await s.call('blobs.has', {'sha256': sha}), {'exists': true});
    expect(await s.call('blobs.begin', {'sha256': sha, 'size': 5000}), {
      'state': 'complete',
      'parts': 3,
    });
  });

  test('a commit that does not add up is refused and leaves the parts', () async {
    final data = bytesOf(3000);
    final sha = shaOf(data);
    // A gap: parts 0 and 2.
    await s.call('blobs.begin', {'sha256': sha, 'size': 3000});
    await s.call('blobs.putPart', {
      'sha256': sha,
      'index': 0,
      'data': base64Encode(data.sublist(0, 1000)),
    });
    await s.call('blobs.putPart', {
      'sha256': sha,
      'index': 2,
      'data': base64Encode(data.sublist(2000)),
    });
    await expectLater(
      s.call('blobs.commit', {'sha256': sha}),
      throwsA(storageError('blob_mismatch', 'gap')),
    );
    await s.call('blobs.putPart', {
      'sha256': sha,
      'index': 1,
      'data': base64Encode(data.sublist(1000, 2000)),
    });
    // Parts 0..2 are there now. Make part 1 wrong in its bytes.
    final wrong = Uint8List.fromList(data.sublist(1000, 2000))..[5] ^= 1;
    await s.call('blobs.putPart', {'sha256': sha, 'index': 1, 'data': base64Encode(wrong)});
    await expectLater(
      s.call('blobs.commit', {'sha256': sha}),
      throwsA(storageError('blob_mismatch', 'hash')),
    );
    // The parts stayed: the right bytes of part 1 finish the set.
    await s.call('blobs.putPart', {
      'sha256': sha,
      'index': 1,
      'data': base64Encode(data.sublist(1000, 2000)),
    });
    await s.call('blobs.commit', {'sha256': sha});
    expect(await download(s, sha), data);
    // The wrong size is its own refusal.
    final other = bytesOf(10, 3);
    final otherSha = shaOf(other);
    await s.call('blobs.begin', {'sha256': otherSha, 'size': 11});
    await s.call('blobs.putPart', {'sha256': otherSha, 'index': 0, 'data': base64Encode(other)});
    await expectLater(
      s.call('blobs.commit', {'sha256': otherSha}),
      throwsA(storageError('blob_mismatch', '10 bytes')),
    );
  });

  test(
    'the collector keeps an unfinished upload for the grace after its last part, no less',
    () async {
      final data = bytesOf(4000);
      final sha = shaOf(data);
      await upload(s, data, 1000);
      clock.now += blobGraceMs; // exactly the grace: kept
      expect(await s.call('blobs.collect', {}), {'removed': <Object?>[]});
      // A part written now renews it.
      await s.call('blobs.putPart', {
        'sha256': sha,
        'index': 3,
        'data': base64Encode(data.sublist(3000)),
      });
      clock.now += blobGraceMs;
      expect(await s.call('blobs.collect', {}), {'removed': <Object?>[]});
      clock.now += 1; // more than the grace since the last touch: gone, parts and row together
      expect(await s.call('blobs.collect', {}), {
        'removed': [sha],
      });
      expect(await rowsIn(dbName, 'blobs'), 0);
      expect(await rowsIn(dbName, 'blob_parts'), 0, reason: 'no part is left without its blob');
      expect(await s.call('blobs.begin', {'sha256': sha, 'size': 4000}), {
        'state': 'new',
        'parts': 0,
      });
    },
  );

  test(
    'the collector lists what it removed in code-point order, not in the order it found it',
    () async {
      // Uploaded one after the other, newest last, with the hashes in DEscending order: the order the
      // collector meets them in (by last use) is the reverse of the order it must answer in.
      final blobs = [for (var i = 0; i < 6; i++) bytesOf(20 + i, 40 + i)];
      final byHashDescending = [...blobs]..sort((a, b) => shaOf(b).compareTo(shaOf(a)));
      for (final b in byHashDescending) {
        await s.call('blobs.put', {'data': base64Encode(b)});
        clock.now += 1000;
      }
      clock.now += blobGraceMs;
      final removed = (asMap(await s.call('blobs.collect', {}))['removed']! as List).cast<String>();
      expect(removed, hasLength(6));
      expect(removed, [for (final b in blobs) shaOf(b)]..sort());
    },
  );

  test(
    'bytes a record holds are not collected; the release of the last reference renews them',
    () async {
      final data = bytesOf(100);
      final sha = shaOf(data);
      await s.call('blobs.put', {'data': base64Encode(data)});
      await s.call('files.put', {'ns': 'w', 'path': 'f', 'sha256': sha});
      clock.now += 10 * blobGraceMs;
      expect(await s.call('blobs.collect', {}), {'removed': <Object?>[]});
      await s.call('files.delete', {'ns': 'w', 'path': 'f'});
      // Released just now: the grace starts from the release, not from the upload.
      expect(await s.call('blobs.collect', {}), {'removed': <Object?>[]});
      clock.now += blobGraceMs + 1;
      expect(await s.call('blobs.collect', {}), {
        'removed': [sha],
      });
    },
  );

  test('last touched never goes back', () async {
    final data = bytesOf(50);
    await s.call('blobs.put', {'data': base64Encode(data)});
    clock.now += 2 * blobGraceMs; // the clock went forward, the blob was used then
    await s.call('blobs.put', {'data': base64Encode(data)});
    clock.now -= 2 * blobGraceMs - 1000; // and a window whose clock is behind uses it again
    await s.call('blobs.put', {'data': base64Encode(data)});
    // Had it gone back, the collector would find it old at the real time (+1 grace +1).
    clock.now += 2 * blobGraceMs - 1000;
    expect(await s.call('blobs.collect', {}), {'removed': <Object?>[]});
  });

  test('two instances each upload one blob at once', () async {
    final other = await openStore(s.databaseName, cleanup: false, clock: clock);
    addTearDown(other.close);
    final a = bytesOf(300000, 1);
    final b = bytesOf(300000, 2);
    await Future.wait([upload(s, a, 50000), upload(other, b, 70000)]);
    await Future.wait([
      s.call('blobs.commit', {'sha256': shaOf(a)}),
      other.call('blobs.commit', {'sha256': shaOf(b)}),
    ]);
    expect(await download(other, shaOf(a)), a);
    expect(await download(s, shaOf(b)), b);
  });

  test('a complete blob whose parts are short is missing, never short, and a put heals it', () async {
    // A store written by something that lost bytes (a part cut, a part gone): the row says 7 bytes,
    // the parts hold 3.
    const png = 'PNGDATA';
    final sha = shaOf(utf8.encode(png));
    final c = await openConformance(freshName('damaged'));
    await c.call('conformance.load', {
      'tables': {
        'blobs': [
          {
            'ownerId': 'local',
            'sha256': sha,
            'size': 7,
            'complete': true,
            'createdAt': 1,
            'lastTouched': 1,
          },
        ],
        'blob_parts': [
          {'ownerId': 'local', 'sha256': sha, 'idx': 0, 'data': base64Encode(utf8.encode('abc'))},
        ],
      },
    });
    expect(asMap(await c.call('blobs.has', {'sha256': sha}))['exists'], isFalse);
    await expectLater(c.call('blobs.get', {'sha256': sha}), throwsA(storageError('blob_missing')));

    await c.call('blobs.put', {'data': base64Encode(utf8.encode(png))});
    expect(asMap(await c.call('blobs.has', {'sha256': sha}))['exists'], isTrue);
    final got = asMap(await c.call('blobs.get', {'sha256': sha}));
    expect(utf8.decode(base64Decode(got['data']! as String)), png);
  });

  test(
    'a complete blob that lost a part row is never read as whole, and putting the bytes again heals it',
    () async {
      // Another window's cleanup, a bug, a browser that lost a record: the middle part is gone, the
      // manifest still adds up to the size.
      final data = bytesOf(3000, 11);
      final sha = shaOf(data);
      await upload(s, data, 1000);
      await s.call('blobs.commit', {'sha256': sha});
      await rawDeleteRow(dbName, 'blob_parts', ['local', sha, 1]);

      await expectLater(
        s.call('blobs.get', {'sha256': sha}),
        throwsA(storageError('blob_missing')),
      );
      // The first part is still there, but the set is judged as a whole, not part by part.
      await expectLater(
        s.call('blobs.get', {'sha256': sha, 'offset': 0, 'length': 10}),
        throwsA(storageError('blob_missing')),
      );
      await expectLater(
        s.call('blobs.get', {'sha256': sha, 'offset': 1001, 'length': 10}),
        throwsA(storageError('blob_missing')),
      );
      expect(asMap(await s.call('blobs.has', {'sha256': sha}))['exists'], isFalse);
      // Nothing may hold a reference to bytes that are not there.
      await expectLater(
        s.call('files.put', {'ns': 'f', 'path': 'other', 'sha256': sha}),
        throwsA(storageError('blob_missing')),
      );
      await s.call('chats.put', {'id': 'c', 'title': 't', 'createdAt': 1, 'contentAt': 1});
      await expectLater(
        s.call('messages.put', {
          'chatId': 'c',
          'msgId': 'm',
          'ord': 1,
          'json': {'role': 'user'},
          'contentAt': 1,
          'blobRefs': [sha],
        }),
        throwsA(storageError('blob_missing')),
      );

      // Begin again: the set starts from nothing; putting the same bytes heals it.
      expect(await s.call('blobs.begin', {'sha256': sha, 'size': data.length}), {
        'state': 'new',
        'parts': 0,
      });
      expect(asMap(await s.call('blobs.has', {'sha256': sha}))['exists'], isFalse);
      await s.call('blobs.put', {'data': base64Encode(data)});
      expect(await download(s, sha), data);
    },
  );

  test('a complete blob with a part row more than its manifest lists is not whole either', () async {
    final data = bytesOf(3000, 12);
    final sha = shaOf(data);
    await upload(s, data, 1000);
    await s.call('blobs.commit', {'sha256': sha});
    expect(await download(s, sha), data);
    // A part of an older, longer set under the same name: the rows are not what the manifest says.
    await rawWritePart(dbName, sha, 3, Uint8List.fromList([1, 2, 3]));

    expect(asMap(await s.call('blobs.has', {'sha256': sha}))['exists'], isFalse);
    await expectLater(s.call('blobs.get', {'sha256': sha}), throwsA(storageError('blob_missing')));
    await s.call('blobs.put', {'data': base64Encode(data)});
    expect(await download(s, sha), data);
    expect(await rowsIn(dbName, 'blob_parts'), 1, reason: 'the healed set is one part');
  });

  test('a part cut short after the commit is never read as bytes, and a put heals it', () async {
    final data = bytesOf(300000, 5);
    final sha = shaOf(data);
    await s.call('blobs.put', {'data': base64Encode(data)});
    await rawWritePart(dbName, sha, 0, Uint8List.sublistView(data, 0, data.length - 1));

    await expectLater(s.call('blobs.get', {'sha256': sha}), throwsA(storageError('blob_missing')));
    await expectLater(
      s.call('blobs.get', {'sha256': sha, 'offset': 0, 'length': 10}),
      throwsA(storageError('blob_missing')),
    );
    await s.call('blobs.put', {'data': base64Encode(data)});
    expect(await download(s, sha), data);
  });

  test('an empty blob is a blob', () async {
    final sha = shaOf(const <int>[]);
    await s.call('blobs.begin', {'sha256': sha, 'size': 0});
    expect(await s.call('blobs.commit', {'sha256': sha}), {'size': 0});
    expect(asMap(await s.call('blobs.get', {'sha256': sha}))['data'], '');
    final put = await s.call('blobs.put', {'data': ''});
    expect(asMap(put)['sha256'], sha);
  });
}
