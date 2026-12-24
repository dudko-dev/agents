// blobs.*: bytes in parts, a part set that becomes readable only when committed whole and
// verified, and the collector.
//
// The rows (`blobs`, `blob_refs`) say what exists; the bytes are files (blob_files.dart). A part
// is written after its rows, inside the lock of the writing transaction and before its commit, so
// nobody sees a row whose bytes are not there. The collector removes rows first and files after,
// and a file no row names is an orphan it removes too.
//
// The files can still be lost behind the rows' back (a power loss, another process's collection
// finishing between a reader's snapshot and its file reads). A complete blob whose files are not
// what its row says is never read as if it were whole: `get` answers `blob_missing`, `has` says
// no, and a new `put` (or `begin`) of the same bytes heals it.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_store/ports.dart';

import 'core.dart';

final class BlobOps extends OpGroup {
  BlobOps(super.c);

  @override
  Map<String, ReadOp> get reads => {'blobs.get': _get, 'blobs.has': _has};

  @override
  Map<String, WriteOp> get writes => {
    'blobs.begin': _begin,
    'blobs.putPart': _putPart,
    'blobs.commit': _commit,
    'blobs.put': _put,
    'blobs.collect': _collect,
  };

  Uint8List _bytes(String data, String what) {
    try {
      return base64Decode(data);
    } on FormatException {
      throw StorageError(StorageErrorCode.invalidArgument, '$what is not base64');
    }
  }

  _BlobRow? _row(String owner, String sha) {
    final r = c.one(
      'SELECT size, complete, created_at, last_touched FROM blobs WHERE owner_id = ? AND sha256 = ?',
      [owner, sha],
    );
    return r == null
        ? null
        : _BlobRow(r['size']! as int, r['complete'] == 1, r['created_at']! as int);
  }

  Object? _begin(Tx tx, Map<String, Object?> a, String owner) {
    final sha = a['sha256']! as String;
    final size = (a['size']! as num).toInt();
    final have = _row(owner, sha);
    if (have != null) {
      if (have.size != size) {
        throw StorageError(
          StorageErrorCode.invalidArgument,
          '$sha was begun with size ${have.size}',
        );
      }
      if (have.complete && !c.blobs.intact(owner, sha, have.size)) {
        // Complete on paper, and the files are gone or cut: the set starts again, from nothing
        // (what is left of it is not a part of the new upload).
        tx.tick(c.blobs.partIndexes(owner, sha).length + 1);
        c.x(
          'UPDATE blobs SET complete = 0, last_touched = MAX(last_touched, ?) '
          'WHERE owner_id = ? AND sha256 = ?',
          [c.now(), owner, sha],
        );
        tx.afterRowsDo(() => c.blobs.deleteBlob(owner, sha));
        return {'state': 'new', 'parts': 0};
      }
      c.touchBlob(tx, owner, sha);
      return {
        'state': have.complete ? 'complete' : 'incomplete',
        'parts': c.blobs.partIndexes(owner, sha).length,
      };
    }
    tx.tick();
    final at = c.now();
    c.x(
      'INSERT INTO blobs (owner_id, sha256, size, complete, created_at, last_touched) '
      'VALUES (?, ?, ?, 0, ?, ?)',
      [owner, sha, size, at, at],
    );
    // Files a crash left under this name are not this set's parts.
    tx.afterRowsDo(() => c.blobs.deleteBlob(owner, sha));
    return {'state': 'new', 'parts': 0};
  }

  Object? _putPart(Tx tx, Map<String, Object?> a, String owner) {
    final sha = a['sha256']! as String;
    final index = (a['index']! as num).toInt();
    final have = _row(owner, sha);
    if (have == null) {
      throw StorageError(StorageErrorCode.notFound, 'blob $sha was not begun');
    }
    if (have.complete) {
      throw StorageError(StorageErrorCode.invalidArgument, 'blob $sha is complete');
    }
    final bytes = _bytes(a['data']! as String, 'data');
    // The part, then the touch: the reference's two rows.
    tx.tick();
    c.touchBlob(tx, owner, sha);
    tx.afterRowsDo(() => c.blobs.writePart(owner, sha, index, bytes));
    final existing = c.blobs.partIndexes(owner, sha);
    return {'parts': existing.contains(index) ? existing.length : existing.length + 1};
  }

  Object? _commit(Tx tx, Map<String, Object?> a, String owner) {
    final sha = a['sha256']! as String;
    final have = _row(owner, sha);
    if (have == null) {
      throw StorageError(StorageErrorCode.notFound, 'blob $sha was not begun');
    }
    if (have.complete) return {'size': have.size};
    // A refused commit leaves the parts where they were (the set can be finished or rewritten).
    final parts = c.blobs.partIndexes(owner, sha);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] != i) {
        throw StorageError(StorageErrorCode.blobMismatch, 'the parts of $sha have a gap');
      }
    }
    var size = 0;
    for (final i in parts) {
      size += c.blobs.partLength(owner, sha, i);
    }
    if (size != have.size) {
      throw StorageError(StorageErrorCode.blobMismatch, '$sha: $size bytes, declared ${have.size}');
    }
    final out = _DigestSink();
    final conv = sha256.startChunkedConversion(out);
    for (final i in parts) {
      conv.add(c.blobs.readPart(owner, sha, i));
    }
    conv.close();
    if (out.digest.toString() != sha) {
      throw StorageError(StorageErrorCode.blobMismatch, 'the parts do not hash to $sha');
    }
    tx.tick();
    c.x(
      'UPDATE blobs SET complete = 1, last_touched = MAX(last_touched, ?) '
      'WHERE owner_id = ? AND sha256 = ?',
      [c.now(), owner, sha],
    );
    return {'size': have.size};
  }

  Object? _put(Tx tx, Map<String, Object?> a, String owner) {
    final bytes = _bytes(a['data']! as String, 'data');
    final sha = sha256.convert(bytes).toString();
    final have = _row(owner, sha);
    if (have != null && have.complete && c.blobs.intact(owner, sha, have.size)) {
      c.touchBlob(tx, owner, sha);
      return {'sha256': sha, 'size': bytes.length};
    }
    // A set that is not complete, or whose files are not there, is made whole from these bytes:
    // its parts are replaced by one. They are gone only once the call has committed.
    tx.tick(c.blobs.partIndexes(owner, sha).length);
    tx.tick();
    final at = c.now();
    c.x(
      'INSERT INTO blobs (owner_id, sha256, size, complete, created_at, last_touched) '
      'VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT (owner_id, sha256) DO UPDATE SET '
      'size = excluded.size, complete = 1, last_touched = excluded.last_touched',
      [owner, sha, bytes.length, have?.createdAt ?? at, at],
    );
    tx.tick();
    final swap = c.blobs.swap(owner, sha);
    tx.afterRowsDo(() => swap.write(bytes));
    tx.onFailureDo((lockRetaken) {
      // Finished by another call while the lock was free: its files are not ours to move.
      if (lockRetaken && (_row(owner, sha)?.complete ?? false)) return;
      swap.undo();
    });
    tx.afterCommitDo(swap.drop);
    return {'sha256': sha, 'size': bytes.length};
  }

  Object? _get(Map<String, Object?> a, String owner) {
    final sha = a['sha256']! as String;
    final have = _row(owner, sha);
    if (have == null || !have.complete) return null;
    final offset = (a['offset'] as num?)?.toInt() ?? 0;
    final from = offset < have.size ? offset : have.size;
    final length = (a['length'] as num?)?.toInt();
    final to = length == null ? have.size : (from + length < have.size ? from + length : have.size);
    final Uint8List bytes;
    try {
      bytes = _read(owner, sha, have.size, from, to);
    } on FileSystemException {
      // A file went between the listing and the read (another process's collection).
      throw _gone(sha);
    }
    return {'data': base64Encode(bytes), 'size': have.size};
  }

  StorageError _gone(String sha) => StorageError(
    StorageErrorCode.blobMissing,
    'the bytes of blob $sha are not all there: its files are gone or cut short',
  );

  /// `[from, to)` of a complete blob, after checking its files are what the row says: parts 0..n-1
  /// with no gap, together [size] bytes, and exactly the bytes asked for read back.
  Uint8List _read(String owner, String sha, int size, int from, int to) {
    final parts = c.blobs.partIndexes(owner, sha);
    final lens = [for (final i in parts) c.blobs.partLength(owner, sha, i)];
    var total = 0;
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] != i) throw _gone(sha);
      total += lens[i];
    }
    if (total != size) throw _gone(sha);
    final out = BytesBuilder(copy: false);
    var at = 0;
    for (var i = 0; i < parts.length; i++) {
      final lo = from > at ? from : at;
      final hi = to < at + lens[i] ? to : at + lens[i];
      if (lo < hi) out.add(c.blobs.readRange(owner, sha, parts[i], lo - at, hi - at));
      at += lens[i];
      if (at >= to) break;
    }
    final bytes = out.takeBytes();
    if (bytes.length != to - from) throw _gone(sha);
    return bytes;
  }

  Object? _has(Map<String, Object?> a, String owner) => {
    'exists': c.completeBlob(owner, a['sha256']! as String),
  };

  Object? _collect(Tx tx, Map<String, Object?> a, String owner) {
    final now = c.now();
    // Nothing references them, and the last time they were used is more than the grace ago
    // (exactly the grace is kept).
    final due = [
      for (final r in c.q(
        'SELECT sha256 FROM blobs WHERE owner_id = ? AND ? - last_touched > ? AND NOT EXISTS ('
        'SELECT 1 FROM blob_refs r WHERE r.owner_id = blobs.owner_id AND r.sha256 = blobs.sha256) '
        'ORDER BY sha256',
        [owner, now, blobGraceMs],
      ))
        r['sha256'] as String,
    ];
    for (final sha in due) {
      tx.tick(c.blobs.partIndexes(owner, sha).length + 1);
      c.x('DELETE FROM blobs WHERE owner_id = ? AND sha256 = ?', [owner, sha]);
    }
    // The rows are gone and committed; now the files of them, and any other a crash left.
    tx.afterCommitDo(() => c.sweepOrphans(owner));
    return {'removed': due};
  }
}

final class _BlobRow {
  _BlobRow(this.size, this.complete, this.createdAt);

  final int size;
  final bool complete;
  final int createdAt;
}

final class _DigestSink implements Sink<Digest> {
  late Digest digest;

  @override
  void add(Digest data) => digest = data;

  @override
  void close() {}
}
