// The bytes of blobs, as files beside the database: one directory per blob, one file per part.
//
//   <root>/o-<owner hash>/<sha256[0..2]>/<sha256>/<index>.part
//
// A part is written to a temporary name, flushed, and renamed, so a part file is whole or absent.
// The `blobs` and `blob_refs` tables are what decides what exists; a directory with no `blobs` row
// is an orphan (a crash between the file and the commit) and the collector removes it.
import 'dart:io';
import 'dart:typed_data';
import 'dart:convert';

import 'package:crypto/crypto.dart';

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

  int partLength(String owner, String sha, int index) => _part(owner, sha, index).lengthSync();

  Uint8List readPart(String owner, String sha, int index) =>
      _part(owner, sha, index).readAsBytesSync();

  /// Reads `[from, to)` of one part.
  Uint8List readRange(String owner, String sha, int index, int from, int to) {
    final raf = _part(owner, sha, index).openSync();
    try {
      raf.setPositionSync(from);
      final out = Uint8List(to - from);
      var n = 0;
      while (n < out.length) {
        final got = raf.readIntoSync(out, n);
        if (got <= 0) throw FileSystemException('a part is shorter than its length said');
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

  void writePart(String owner, String sha, int index, Uint8List bytes) {
    final dir = Directory(dirOf(owner, sha))..createSync(recursive: true);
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
  }

  /// Removes a blob's directory (every part, and what a crash left).
  void deleteBlob(String owner, String sha) {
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

  /// The hashes of the blobs an owner has directories for.
  List<String> blobsOf(String owner) {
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
