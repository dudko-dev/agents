// The bytes of blobs, as files beside the database: one directory per blob, one file per part.
//
//   <root>/o-<owner hash>/<sha256[0..2]>/<sha256>/<index>.part
//
// A part is written to a temporary name, flushed, and renamed, so a part file is whole or absent;
// then its directory is flushed too (and the parent of every directory the write created), so the
// NAME survives a power loss as well as the bytes. Parts that a whole file replaces are set aside,
// not removed, until the call has committed ([PartsSwap]). The `blobs` and `blob_refs` tables are what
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

  /// A test's look at a temporary file that is written and not yet flushed (it can throw: what a
  /// disk that fills up does).
  static void Function(File temp)? whileWriting;

  /// A test's look at the moment between the flushed temporary file and the rename that makes it
  /// the part.
  static void Function(File temp, File part)? beforeRename;

  /// Flushes a directory to disk ([fsyncDirectory]); a test replaces it to see which directories
  /// are flushed and when, or to make one fail.
  static void Function(String path) syncDir = fsyncDirectory;

  /// A test's look at the removal of a blob's directory (it can throw: a removal that fails).
  static void Function(String owner, String sha)? beforeDelete;

  /// A temporary file (`.tmp-`) or a part set aside (`.old-`).
  static final RegExp _leftoverName = RegExp(r'^[0-9]+\.(tmp|old)-[0-9]+$');

  /// Writes a part. Durable when it returns: the file is flushed, renamed, and the directory that
  /// holds the new name is flushed, as is the parent of each directory this call had to create. A
  /// failure to flush is a failure to write (the caller's transaction rolls back).
  void writePart(String owner, String sha, int index, Uint8List bytes) {
    final (dir, created) = _makeDir(owner, sha);
    final tmp = _writeTemp(dir, index, bytes);
    _rename(tmp, File('${dir.path}/$index.part'));
    _syncNames(dir, created);
  }

  /// The replacement of every part of a blob by one that holds all of it.
  PartsSwap swap(String owner, String sha) => PartsSwap._(this, owner, sha);

  /// The blob's directory, made if need be, and the directories made for it, outermost first:
  /// each one's name lives in its parent, which has to be flushed too.
  (Directory, List<Directory>) _makeDir(String owner, String sha) {
    final dir = Directory(dirOf(owner, sha));
    final created = <Directory>[];
    for (var d = dir; !d.existsSync(); d = d.parent) {
      created.insert(0, d);
    }
    for (final d in created) {
      d.createSync();
    }
    return (dir, created);
  }

  /// A flushed temporary file that holds [bytes]. Nothing is left of it if it cannot be written
  /// (a full disk).
  File _writeTemp(Directory dir, int index, Uint8List bytes) {
    // Under the write lock nobody else is writing this blob's files: a temporary is what a crash
    // left, and it is removed (its index may never be written again).
    _removeTemps(dir);
    final tmp = File('${dir.path}/$index.tmp-$pid');
    try {
      final raf = tmp.openSync(mode: FileMode.write);
      try {
        raf.writeFromSync(bytes);
        whileWriting?.call(tmp);
        raf.flushSync();
      } finally {
        raf.closeSync();
      }
    } catch (_) {
      _discard(tmp);
      rethrow;
    }
    return tmp;
  }

  void _rename(File tmp, File part) {
    try {
      beforeRename?.call(tmp, part);
      tmp.renameSync(part.path);
    } catch (_) {
      _discard(tmp);
      rethrow;
    }
  }

  void _syncNames(Directory dir, List<Directory> created) {
    syncDir(dir.path);
    for (final d in created.reversed) {
      syncDir(d.parent.path);
    }
  }

  static void _discard(File file) {
    try {
      file.deleteSync();
    } on FileSystemException {
      // Left for the next write or collection.
    }
  }

  /// Removes what a crash left in a blob's directory: temporary files and parts set aside.
  void removeTemps(String owner, String sha) => _removeTemps(Directory(dirOf(owner, sha)));

  void _removeTemps(Directory dir) {
    if (!dir.existsSync()) return;
    for (final e in dir.listSync(followLinks: false)) {
      if (e is File && _leftoverName.hasMatch(e.uri.pathSegments.last)) e.deleteSync();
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

/// Every part of a blob replaced by one, in a way that can be taken back: the new file is written
/// before anything is touched, the old parts are set aside (not removed), and they go only once
/// the call has committed.
final class PartsSwap {
  PartsSwap._(this._files, this._owner, this._sha);

  /// A test's look at the moment before a stored part is set aside, or put back.
  static void Function(File from)? beforeMove;

  final BlobFiles _files;
  final String _owner;
  final String _sha;

  /// Where each part that was set aside is, and where it was.
  final List<(File, String)> _aside = [];
  File? _whole;

  /// Makes [bytes] the only part. Durable when it returns, like [BlobFiles.writePart]; if it
  /// throws, [undo] is still owed.
  void write(Uint8List bytes) {
    final (dir, created) = _files._makeDir(_owner, _sha);
    // The step a full disk fails at.
    final tmp = _files._writeTemp(dir, 0, bytes);
    // Highest first: a process killed here leaves parts with no gap, which `begin` counts right.
    for (final i in _files.partIndexes(_owner, _sha).reversed) {
      final part = File('${dir.path}/$i.part');
      beforeMove?.call(part);
      _aside.add((part.renameSync('${dir.path}/$i.old-$pid'), part.path));
    }
    final whole = File('${dir.path}/0.part');
    _files._rename(tmp, whole);
    _whole = whole;
    _files._syncNames(dir, created);
  }

  /// Puts the blob's parts back as they were. As much as can be done is done.
  void undo() {
    final whole = _whole;
    if (whole != null) BlobFiles._discard(whole);
    // Lowest first, for the same reason.
    for (final (aside, part) in _aside.reversed) {
      try {
        beforeMove?.call(aside);
        aside.renameSync(part);
      } on FileSystemException {
        // Gone, or in the way: the others still go back.
      }
    }
    if (whole == null && _aside.isEmpty) return;
    try {
      BlobFiles.syncDir(_files.dirOf(_owner, _sha));
    } on FileSystemException {
      // The names are back; only their flush failed.
    }
  }

  /// Removes what was set aside, after the commit.
  void drop() {
    for (final (aside, _) in _aside) {
      BlobFiles._discard(aside);
    }
  }
}
