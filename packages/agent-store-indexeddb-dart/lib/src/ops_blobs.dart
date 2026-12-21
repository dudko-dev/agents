// blobs.*: bytes in parts, a part set that becomes readable only when committed whole and
// verified, and the collector.
//
// The rows (`blobs`, `blob_refs`) say what exists, the parts (`blob_parts`) are the bytes, one row
// each, in the same database: a part is written in a transaction of its own (`putPart`), and
// `commit` verifies the set and marks it complete in one more, together with the manifest of the
// lengths of its parts. Nobody sees a complete blob whose bytes are not there: the commit is one
// transaction. A set that is never finished (a tab closed in the middle of an upload) stays
// incomplete and invisible until the collector removes it, parts and row together, once nobody
// has touched it for the grace.
//
// A complete blob is judged by its manifest and its parts, not only by its row: `intact` says the
// row's `lens` (the lengths of the parts the commit saw) add up to the size the row declares, and
// `wholeBlob` (core.dart) that the part rows are as many as the manifest lists. A row without a
// manifest (a database a test loaded, a bug), or one that lost a part row, is never read as if it
// were whole: `get` answers `blob_missing`, `has` says no, a reference to it is refused, and a new
// `put` or `begin` of the same bytes heals it (`put`, which has the bytes, also compares the
// length of every part).
import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_store/ports.dart';

import 'core.dart';
import 'keys.dart';
import 'tables.dart';

final class BlobOps extends OpGroup {
  BlobOps(super.c);

  @override
  Map<String, Op> get ops => {
    'blobs.get': Op.read(['blobs', 'blob_parts'], _get),
    'blobs.has': Op.read(['blobs', 'blob_parts'], _has),
    'blobs.begin': Op.write(['blobs', 'blob_parts'], _begin),
    'blobs.putPart': Op.write(['blobs', 'blob_parts'], _putPart),
    'blobs.commit': Op.write(['blobs', 'blob_parts'], _commit),
    'blobs.put': Op.write(['blobs', 'blob_parts'], _put),
    'blobs.collect': Op.write(['blobs', 'blob_parts', 'blob_refs'], _collect),
  };

  static final TableDef _blobs = table('blobs');
  static final TableDef _parts = table('blob_parts');
  static final TableDef _refs = table('blob_refs');

  /// The lengths of the parts of a complete blob (the commit's manifest), or null if the row has
  /// none that can be read.
  static List<int>? lensOf(Row b) {
    final text = b['_lens'];
    if (text is! String) return null;
    try {
      final v = jsonDecode(text);
      if (v is! List) return null;
      return [for (final n in v) (n as num).toInt()];
    } on FormatException {
      return null;
    }
  }

  /// Whether the manifest of a complete blob is what its row says: the parts add up to the size.
  static bool intact(Row b) {
    final lens = lensOf(b);
    if (lens == null) return false;
    var total = 0;
    for (final n in lens) {
      total += n;
    }
    return total == b['size'];
  }

  Uint8List _bytes(String data, String what) {
    try {
      return base64Decode(data);
    } on FormatException {
      throw StorageError(StorageErrorCode.invalidArgument, '$what is not base64');
    }
  }

  Future<Row?> _row(Tx tx, String owner, String sha) => tx.get(_blobs, [owner, sha]);

  Future<int> _partCount(Tx tx, String owner, String sha) =>
      tx.count(_parts, lower: [owner, sha], upper: [owner, sha, top]);

  /// Whether the part rows are what the manifest [lens] lists, read one at a time (only lengths
  /// kept).
  Future<bool> _partsMatch(Tx tx, String owner, String sha, List<int> lens) async {
    var i = 0;
    var ok = true;
    await tx.forEach(
      _parts,
      lower: [owner, sha],
      upper: [owner, sha, top],
      visit: (r) {
        if (r['idx'] != i || (r['data']! as Uint8List).length != lens[i]) {
          ok = false;
          return false;
        }
        i++;
        return true;
      },
    );
    return ok && i == lens.length;
  }

  Row _blobRow(
    String owner,
    String sha, {
    required int size,
    required bool complete,
    required int createdAt,
    required int touched,
    List<int>? lens,
  }) => {
    'owner_id': owner,
    'sha256': sha,
    'size': size,
    'complete': complete ? 1 : 0,
    'created_at': createdAt,
    'last_touched': touched,
    '_lens': lens == null ? null : jsonEncode(lens),
  };

  Future<Object?> _begin(Tx tx, Map<String, Object?> a, String owner) async {
    final sha = a['sha256']! as String;
    final size = (a['size']! as num).toInt();
    final have = await _row(tx, owner, sha);
    if (have != null) {
      if (have.size != size) {
        throw StorageError(
          StorageErrorCode.invalidArgument,
          '$sha was begun with size ${have.size}',
        );
      }
      final complete = have['complete'] == 1;
      if (complete && !await c.wholeBlob(tx, have)) {
        // Complete on paper, and the parts are not what the row says (the manifest does not add
        // up, or a part row is gone): the set starts again, from nothing (what is left of it is
        // not a part of the new upload).
        tx.tick(await _partCount(tx, owner, sha) + 1);
        final at = c.now();
        have['complete'] = 0;
        have['_lens'] = null;
        if (at > (have['last_touched']! as int)) have['last_touched'] = at;
        await tx.put(_blobs, have);
        await tx.delPrefix(_parts, [owner, sha]);
        return {'state': 'new', 'parts': 0};
      }
      await c.touchBlob(tx, owner, sha);
      return {
        'state': complete ? 'complete' : 'incomplete',
        'parts': await _partCount(tx, owner, sha),
      };
    }
    tx.tick();
    final at = c.now();
    await tx.put(
      _blobs,
      _blobRow(owner, sha, size: size, complete: false, createdAt: at, touched: at),
    );
    // Parts left under this name by something that is gone are not this set's.
    await tx.delPrefix(_parts, [owner, sha]);
    return {'state': 'new', 'parts': 0};
  }

  Future<Object?> _putPart(Tx tx, Map<String, Object?> a, String owner) async {
    final sha = a['sha256']! as String;
    final index = (a['index']! as num).toInt();
    final have = await _row(tx, owner, sha);
    if (have == null) {
      throw StorageError(StorageErrorCode.notFound, 'blob $sha was not begun');
    }
    if (have['complete'] == 1) {
      throw StorageError(StorageErrorCode.invalidArgument, 'blob $sha is complete');
    }
    final bytes = _bytes(a['data']! as String, 'data');
    // The part, then the touch: the reference's two rows.
    tx.tick();
    await tx.put(_parts, {'owner_id': owner, 'sha256': sha, 'idx': index, 'data': bytes});
    await c.touchBlob(tx, owner, sha);
    return {'parts': await _partCount(tx, owner, sha)};
  }

  Future<Object?> _commit(Tx tx, Map<String, Object?> a, String owner) async {
    final sha = a['sha256']! as String;
    final have = await _row(tx, owner, sha);
    if (have == null) {
      throw StorageError(StorageErrorCode.notFound, 'blob $sha was not begun');
    }
    if (have['complete'] == 1) return {'size': have.size};
    // A refused commit leaves the parts where they were (the set can be finished or rewritten).
    // One pass over the parts, in order: no gap, the lengths, the hash - checked in that order,
    // each on its own - holding one part at a time.
    final out = _DigestSink();
    final hash = sha256.startChunkedConversion(out);
    final lens = <int>[];
    var gap = false;
    await tx.forEach(
      _parts,
      lower: [owner, sha],
      upper: [owner, sha, top],
      visit: (r) {
        if (r['idx'] != lens.length) {
          gap = true;
          return false;
        }
        final data = r['data']! as Uint8List;
        lens.add(data.length);
        hash.add(data);
        return true;
      },
    );
    if (gap) {
      throw StorageError(StorageErrorCode.blobMismatch, 'the parts of $sha have a gap');
    }
    var size = 0;
    for (final n in lens) {
      size += n;
    }
    if (size != have.size) {
      throw StorageError(StorageErrorCode.blobMismatch, '$sha: $size bytes, declared ${have.size}');
    }
    hash.close();
    if (out.digest.toString() != sha) {
      throw StorageError(StorageErrorCode.blobMismatch, 'the parts do not hash to $sha');
    }
    tx.tick();
    final at = c.now();
    have['complete'] = 1;
    have['_lens'] = jsonEncode(lens);
    if (at > (have['last_touched']! as int)) have['last_touched'] = at;
    await tx.put(_blobs, have);
    return {'size': have.size};
  }

  Future<Object?> _put(Tx tx, Map<String, Object?> a, String owner) async {
    final bytes = _bytes(a['data']! as String, 'data');
    final sha = sha256.convert(bytes).toString();
    final have = await _row(tx, owner, sha);
    // The bytes are in hand, so the parts that are there are checked against the manifest down to
    // their lengths (a begin, which has no bytes, takes the cheaper word of the part count).
    if (have != null &&
        have['complete'] == 1 &&
        await c.wholeBlob(tx, have) &&
        await _partsMatch(tx, owner, sha, lensOf(have)!)) {
      await c.touchBlob(tx, owner, sha);
      return {'sha256': sha, 'size': bytes.length};
    }
    // A set that is not complete, whose manifest is not there, or whose parts are not what it
    // lists is made whole from these bytes: its parts are replaced by one.
    tx.tick(await _partCount(tx, owner, sha));
    tx.tick();
    final at = c.now();
    await tx.delPrefix(_parts, [owner, sha]);
    await tx.put(
      _blobs,
      _blobRow(
        owner,
        sha,
        size: bytes.length,
        complete: true,
        createdAt: (have?['created_at'] as int?) ?? at,
        touched: at,
        lens: [bytes.length],
      ),
    );
    tx.tick();
    await tx.put(_parts, {'owner_id': owner, 'sha256': sha, 'idx': 0, 'data': bytes});
    return {'sha256': sha, 'size': bytes.length};
  }

  StorageError _gone(String sha) => StorageError(
    StorageErrorCode.blobMissing,
    'the bytes of blob $sha are not all there: its parts are gone or cut short',
  );

  Future<Object?> _get(Tx tx, Map<String, Object?> a, String owner) async {
    final sha = a['sha256']! as String;
    final have = await _row(tx, owner, sha);
    if (have == null || have['complete'] != 1) return null;
    final size = have['size']! as int;
    if (!await c.wholeBlob(tx, have)) throw _gone(sha);
    final lens = lensOf(have)!;
    final offset = (a['offset'] as num?)?.toInt() ?? 0;
    final from = offset < size ? offset : size;
    final length = (a['length'] as num?)?.toInt();
    final to = length == null ? size : (from + length < size ? from + length : size);
    final out = BytesBuilder(copy: false);
    if (from < to) {
      // Only the parts that overlap [from, to) are read, each checked against the manifest.
      var at = 0;
      var first = 0;
      while (first < lens.length && at + lens[first] <= from) {
        at += lens[first];
        first++;
      }
      var last = first;
      var end = at;
      while (last < lens.length && end < to) {
        end += lens[last];
        last++;
      }
      var i = first;
      var partAt = at;
      var broken = false;
      await tx.forEach(
        _parts,
        lower: [owner, sha, first],
        upper: [owner, sha, last - 1],
        upperOpen: false,
        visit: (r) {
          final data = r['data']! as Uint8List;
          if (r['idx'] != i || data.length != lens[i]) {
            broken = true;
            return false;
          }
          final lo = from > partAt ? from : partAt;
          final hi = to < partAt + data.length ? to : partAt + data.length;
          if (lo < hi) out.add(Uint8List.sublistView(data, lo - partAt, hi - partAt));
          partAt += data.length;
          i++;
          return true;
        },
      );
      if (broken || i != last) throw _gone(sha);
    }
    final bytes = out.takeBytes();
    if (bytes.length != to - from) throw _gone(sha);
    return {'data': base64Encode(bytes), 'size': size};
  }

  Future<Object?> _has(Tx tx, Map<String, Object?> a, String owner) async => {
    'exists': await c.completeBlob(tx, owner, a['sha256']! as String),
  };

  Future<Object?> _collect(Tx tx, Map<String, Object?> a, String owner) async {
    final now = c.now();
    // Nothing references them, and the last time they were used is more than the grace ago
    // (exactly the grace is kept): `last_touched < now - grace`.
    final old = await tx.scan(
      _blobs,
      index: 'touched',
      lower: [owner],
      upper: [owner, now - blobGraceMs],
    );
    final due = <String>[];
    for (final b in old) {
      final sha = b['sha256']! as String;
      final held = await tx.count(_refs, lower: [owner, sha], upper: [owner, sha, top]);
      if (held == 0) due.add(sha);
    }
    due.sort(compareCodePoints);
    for (final sha in due) {
      tx.tick(await _partCount(tx, owner, sha) + 1);
      await tx.delPrefix(_parts, [owner, sha]);
      await tx.del(_blobs, [owner, sha]);
    }
    return {'removed': due};
  }
}

extension on Row {
  int get size => this['size']! as int;
}

final class _DigestSink implements Sink<Digest> {
  late Digest digest;

  @override
  void add(Digest data) => digest = data;

  @override
  void close() {}
}
