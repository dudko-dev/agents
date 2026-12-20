// The bytes of blobs, as files beside the database: one directory per blob, one file per part.
//
//   <root>/o-<owner hash>/<sha256[0..2]>/<sha256>/<index>.part
//
// A part is written to a temporary name, flushed, and renamed, so a part file is whole or absent;
// then its directory is flushed too (and the parent of every directory the write created), so the
// NAME survives a power loss as well as the bytes. The `blobs` and `blob_refs` tables are what
// decides what exists; a directory with no `blobs` row is an orphan (a crash between the file and
// the commit) and the collector removes it. A complete blob whose files are not what its row says
// (gone, cut short) is not [intact]: the store answers `blob_missing` for it and a new upload
// heals it.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';

import 'dir_sync.dart';

final class BlobFiles {
  BlobFiles(this.root);

  final String root;

  /// The name of an owner's directory: a hash, so any owner id is a legal file name on every
  /// platform (and a case-insensitive file system cannot tell two owners apart).
  static String ownerDirName(String owner) =>
      'o-${sha256.convert(utf8.encode(owner)).toString().substring(0, 32)}';

  String _owner(String owner) => '$root/${ownerDirName(owner)}';

  String dirOf(String owner, String sha) => '${_owner(owner)}/${sha.substring(0, 2)}/$sha';

  File _part(String owner, String sha, int index) => File('${dirOf(owner, sha)}/$index.part');

  static final RegExp _partName = RegExp(r'^(0|[1-9][0-9]{0,15})\.part$');

  /// The indexes of the parts that are there, in order.
  List<int> partIndexes(String owner, String sha) {
    final dir = Directory(dirOf(owner, sha));
    if (!dir.existsSync()) return const [];
    final out = <int>[];
    for (final e in dir.listSync(followLinks: false)) {
      if (e is! File) continue;
      final m = _partName.firstMatch(e.uri.pathSegments.last);
      if (m != null) out.add(int.parse(m.group(1)!));
    }
    out.sort();
    return out;
  }

  /// A test's look at the moment before a part's length is asked for (it can remove files: what
  /// another process's sweep does between a listing and the next look).
  static void Function(File part)? beforeStat;

  int partLength(String owner, String sha, int index) {
    final file = _part(owner, sha, index);
    beforeStat?.call(file);
    return file.lengthSync();
  }

  /// Whether the files of a complete blob are what its row says: parts numbered 0..n-1 with no gap,
  /// together exactly [size] bytes. Only names and lengths are looked at (cheap), not the bytes: a
  /// part is written whole (renamed from a flushed file), so a wrong length is a file that is gone
  /// or was cut, never a half write.
  bool intact(String owner, String sha, int size) {
    try {
      final parts = partIndexes(owner, sha);
      var total = 0;
      for (var i = 0; i < parts.length; i++) {
        if (parts[i] != i) return false;
        total += partLength(owner, sha, parts[i]);
      }
      return total == size;
    } on FileSystemException {
      return false;
    }
  }

  Uint8List readPart(String owner, String sha, int index) =>
      _part(owner, sha, index).readAsBytesSync();

  /// A test's look at the moment before a part is opened to be read (it can remove files: what
  /// another process's collection does between a reader's check and its read).
  static void Function(File part)? beforeRead;

  /// Reads `[from, to)` of one part: what is there, which is less than asked if the file was cut
  /// since its length was looked at (the caller checks it got what it asked for).
  Uint8List readRange(String owner, String sha, int index, int from, int to) {
    final file = _part(owner, sha, index);
    beforeRead?.call(file);
    final raf = file.openSync();
    try {
      raf.setPositionSync(from);
      final out = Uint8List(to - from);
      var n = 0;
      while (n < out.length) {
        final got = raf.readIntoSync(out, n);
        if (got <= 0) return Uint8List.sublistView(out, 0, n);
        n += got;
      }
      return out;
    } finally {
      raf.closeSync();
    }
  }

  /// A test's look at the moment between the flushed temporary file and the rename that makes it
  /// the part.
  static void Function(File temp, File part)? beforeRename;

  /// Flushes a directory to disk ([fsyncDirectory]); a test replaces it to see which directories
  /// are flushed and when, or to make one fail.
  static void Function(String path) syncDir = fsyncDirectory;

  /// A test's look at the removal of a blob's directory (it can throw: a removal that fails).
  static void Function(String owner, String sha)? beforeDelete;

  static final RegExp _tempName = RegExp(r'^[0-9]+\.tmp-[0-9]+$');

  /// Writes a part. Durable when it returns: the file is flushed, renamed, and the directory that
  /// holds the new name is flushed, as is the parent of each directory this call had to create. A
  /// failure to flush is a failure to write (the caller's transaction rolls back).
  void writePart(String owner, String sha, int index, Uint8List bytes) {
    final dir = Directory(dirOf(owner, sha));
    // The directories this write brings into being, outermost first: each one's name lives in its
    // parent, which has to be flushed too.
    final created = <Directory>[];
    for (var d = dir; !d.existsSync(); d = d.parent) {
      created.insert(0, d);
    }
    for (final d in created) {
      d.createSync();
    }
    // Under the write lock nobody else is writing this blob's files: a temporary is what a crash
    // left, and it is removed (its index may never be written again).
    _removeTemps(dir);
    final tmp = File('${dir.path}/$index.tmp-$pid');
    final raf = tmp.openSync(mode: FileMode.write);
    try {
      raf.writeFromSync(bytes);
      raf.flushSync();
    } finally {
      raf.closeSync();
    }
    final part = File('${dir.path}/$index.part');
    beforeRename?.call(tmp, part);
    tmp.renameSync(part.path);
    syncDir(dir.path);
    for (final d in created.reversed) {
      syncDir(d.parent.path);
    }
  }

  /// Removes the temporary files a crash left in a blob's directory.
  void removeTemps(String owner, String sha) => _removeTemps(Directory(dirOf(owner, sha)));

  void _removeTemps(Directory dir) {
    if (!dir.existsSync()) return;
    for (final e in dir.listSync(followLinks: false)) {
      if (e is File && _tempName.hasMatch(e.uri.pathSegments.last)) e.deleteSync();
    }
  }

  /// Removes a blob's directory (every part, and what a crash left).
  void deleteBlob(String owner, String sha) {
    beforeDelete?.call(owner, sha);
    final dir = Directory(dirOf(owner, sha));
    if (!dir.existsSync()) return;
    dir.deleteSync(recursive: true);
    // The shard directory goes when it is empty (delete refuses a directory that is not).
    try {
      dir.parent.deleteSync();
    } on FileSystemException {
      // not empty
    }
  }

  /// A test's look at the moment before an owner's blobs are listed (it can throw).
  static void Function(String owner)? beforeList;

  /// The hashes of the blobs an owner has directories for.
  List<String> blobsOf(String owner) {
    beforeList?.call(owner);
    final base = Directory(_owner(owner));
    if (!base.existsSync()) return const [];
    final out = <String>[];
    for (final shard in base.listSync(followLinks: false)) {
      if (shard is! Directory) continue;
      for (final d in shard.listSync(followLinks: false)) {
        if (d is Directory) out.add(d.uri.pathSegments.where((s) => s.isNotEmpty).last);
      }
    }
    out.sort();
    return out;
  }

  /// Removes every blob of every owner (a test's `conformance.load`).
  void deleteAll() {
    final dir = Directory(root);
    if (!dir.existsSync()) return;
    for (final e in dir.listSync(followLinks: false)) {
      e.deleteSync(recursive: true);
    }
  }
}
