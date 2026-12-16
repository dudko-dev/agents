// A ZIP archive READ on the device: the port of the app's `files/unzip.ts`. The central
// directory, then each file inflated by `package:archive`'s pure-Dart Inflate (MIT) into a
// stream that counts every byte as it is written. An archive is somebody else's bytes, so
// everything in it is refused - not repaired - when it could mean something other than plain files
// with plain names:
//
// - a name that is absolute, has `..`, `.` or an empty segment, a backslash, a drive letter, a
//   control or text-direction character, a segment over 80 characters or a path over 240;
// - a symbolic link or any entry that is not a regular file or a directory;
// - an encrypted entry, or a compression method other than stored / deflate - said as such;
// - the same name twice (also when only the letters' case differs), a file used as a directory;
// - more entries, a larger file or more bytes in all than [unzipLimits] - counted WHILE
//   inflating, never trusted from a header - and a file that unpacks to far more than its packed
//   size (a zip bomb), or entries that share packed bytes (the overlapping kind);
// - a file whose size or CRC-32 is not what its header says.
//
// Nothing in an archive is opened as an archive. `test/unzip_test.dart` has a test per guard
// (`guard: ...`). Where it differs from the app: names are compared as they are written - Dart
// has no Unicode normalisation, so a name in decomposed form is not made NFC first.

import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart' show Inflate, OutputMemoryStream, InputStream, getCrc32;

enum UnzipCode {
  notZip,
  corrupt,
  tooMany,
  tooLarge,
  ratio,
  badName,
  link,
  encrypted,
  method,
  duplicate,
}

class UnzipError implements Exception {
  UnzipError(this.code, this.message, [String? entry])
    : entry = entry == null ? null : (entry.length > 120 ? entry.substring(0, 120) : entry);
  final UnzipCode code;
  final String message;

  /// The entry it is about, when there is one (shown to the person: cut to a line).
  final String? entry;

  @override
  String toString() => 'UnzipError(${code.name}): $message';
}

class UnzipLimits {
  const UnzipLimits({
    this.maxArchiveBytes = 20 * 1024 * 1024,
    this.maxEntries = 512,
    this.maxFileBytes = 2 * 1024 * 1024,
    this.maxTotalBytes = 16 * 1024 * 1024,
    this.maxRatio = 100,
    this.ratioFloorBytes = 256 * 1024,
  });

  /// The archive itself.
  final int maxArchiveBytes;

  /// Entries of the central directory, directories included.
  final int maxEntries;

  /// One file, unpacked.
  final int maxFileBytes;

  /// All files together, unpacked.
  final int maxTotalBytes;

  /// Unpacked bytes per packed byte (DEFLATE reaches ~1000; text rarely passes 20)...
  final int maxRatio;

  /// ...checked once a file has unpacked to more than this (a tiny file may be all zeros).
  final int ratioFloorBytes;
}

const unzipLimits = UnzipLimits();

/// The workspace's name rules (`files/limits.ts`): a segment, a whole path.
const maxEntryNameChars = 80;
const maxEntryPathChars = 240;

/// One entry of the central directory, checked.
class ZipDirEntry {
  const ZipDirEntry({
    required this.name,
    required this.directory,
    required this.method,
    required this.crc,
    required this.packedSize,
    required this.size,
    required this.offset,
  });

  /// Relative, `/`-separated, every segment a real name.
  final String name;
  final bool directory;
  final int method;
  final int crc;
  final int packedSize;
  final int size;

  /// Where its local header starts.
  final int offset;
}

class UnzippedFile {
  const UnzippedFile(this.name, this.bytes);
  final String name;
  final Uint8List bytes;
}

const _eocd = 0x06054b50;
const _central = 0x02014b50;
const _local = 0x04034b50;
const _zip64Locator = 0x07064b50;

// C0 controls, DEL, C1 controls, and the characters that reorder or hide text.
final _unsafe = RegExp('[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]');

/// An entry's name as it may be used: REFUSED when it is absolute, climbs, has a backslash, a
/// drive letter, an empty segment, a control character, or breaks the workspace's length rules.
String unzipEntryName(String raw) {
  UnzipError bad(String why) => UnzipError(UnzipCode.badName, '"$raw": $why', raw);
  if (raw.isEmpty) throw bad('the name is empty');
  if (_unsafe.hasMatch(raw)) throw bad('the name has a control character');
  if (raw.contains(r'\')) throw bad('the name has a backslash');
  if (raw.startsWith('/')) throw bad('the name is an absolute path');
  if (RegExp('^[a-zA-Z]:').hasMatch(raw)) throw bad('the name starts with a drive letter');
  for (final segment in raw.split('/')) {
    if (segment.isEmpty) throw bad('the name has an empty segment');
    if (segment == '.' || segment == '..') throw bad('the name has a "." or ".." segment');
    if (segment.length > maxEntryNameChars) throw bad('a part of the name is too long');
  }
  if (raw.length + 1 > maxEntryPathChars) {
    throw bad('the path is longer than $maxEntryPathChars characters');
  }
  return raw;
}

String _decodeName(Uint8List bytes) {
  try {
    return utf8.decode(bytes);
  } on FormatException {
    throw UnzipError(UnzipCode.badName, 'a name in the archive is not UTF-8 text');
  }
}

// Unix file types (the high bits of `st_mode`), kept in the external attributes.
const _sIfmt = 0xf000; // 0o170000
const _sIfreg = 0x8000; // 0o100000
const _sIfdir = 0x4000; // 0o040000
const _sIflnk = 0xa000; // 0o120000

/// The archive's central directory, every entry checked (names, kinds, flags, methods, the same
/// name twice, the count and the sizes its headers declare). Nothing is unpacked here.
List<ZipDirEntry> listZip(Uint8List archive, [UnzipLimits limits = unzipLimits]) {
  if (archive.length > limits.maxArchiveBytes) {
    throw UnzipError(
      UnzipCode.tooLarge,
      'the archive is larger than ${limits.maxArchiveBytes} bytes',
    );
  }
  final view = ByteData.sublistView(archive);
  int u16(int at) => view.getUint16(at, Endian.little);
  int u32(int at) => view.getUint32(at, Endian.little);
  // The end record: 22 bytes and a comment of at most 65 535, searched from the end.
  var end = -1;
  final last = archive.length - 22 - 0xffff;
  for (var at = archive.length - 22; at >= (last < 0 ? 0 : last); at--) {
    if (u32(at) == _eocd && at + 22 + u16(at + 20) <= archive.length) {
      end = at;
      break;
    }
  }
  if (end < 0) throw UnzipError(UnzipCode.notZip, 'this is not a ZIP archive');
  final disk = u16(end + 4);
  final count = u16(end + 10);
  final dirSize = u32(end + 12);
  final dirOffset = u32(end + 16);
  final zip64 =
      count == 0xffff ||
      dirSize == 0xffffffff ||
      dirOffset == 0xffffffff ||
      (end >= 20 && u32(end - 20) == _zip64Locator);
  // An archive that needs ZIP64 holds more than this reader ever takes.
  if (zip64) throw UnzipError(UnzipCode.tooMany, 'the archive is in the ZIP64 format: too large');
  if (disk != 0 || u16(end + 6) != 0 || u16(end + 8) != count) {
    throw UnzipError(UnzipCode.corrupt, 'the archive is one part of several');
  }
  if (count > limits.maxEntries) {
    throw UnzipError(UnzipCode.tooMany, 'more than ${limits.maxEntries} entries');
  }
  if (dirOffset + dirSize > end) {
    throw UnzipError(UnzipCode.corrupt, 'the directory is out of place');
  }

  final entries = <ZipDirEntry>[];
  final seen = <String>{};
  var declared = 0;
  var at = dirOffset;
  for (var i = 0; i < count; i++) {
    if (at + 46 > end || u32(at) != _central) {
      throw UnzipError(UnzipCode.corrupt, 'the directory is damaged');
    }
    final madeBy = u16(at + 4);
    final flags = u16(at + 8);
    final method = u16(at + 10);
    final crc = u32(at + 16);
    final packedSize = u32(at + 20);
    final size = u32(at + 24);
    final nameLength = u16(at + 28);
    final extraLength = u16(at + 30);
    final commentLength = u16(at + 32);
    final external = u32(at + 38);
    final offset = u32(at + 42);
    final next = at + 46 + nameLength + extraLength + commentLength;
    if (next > end) throw UnzipError(UnzipCode.corrupt, 'the directory is damaged');
    final rawName = _decodeName(Uint8List.sublistView(archive, at + 46, at + 46 + nameLength));
    at = next;

    final directory = rawName.endsWith('/');
    final name = unzipEntryName(
      directory ? rawName.replaceFirst(RegExp(r'(?<!/)/+$'), '') : rawName,
    );
    // Bit 0: encrypted; bit 6: strong encryption; bit 13: the directory itself is masked.
    if (flags & 0x2041 != 0) throw UnzipError(UnzipCode.encrypted, '"$name" is encrypted', name);
    // What kind of thing it is, where the archive says (made on Unix: host 3).
    if (madeBy >> 8 == 3) {
      final type = (external >> 16) & _sIfmt;
      if (type == _sIflnk) throw UnzipError(UnzipCode.link, '"$name" is a symbolic link', name);
      if (type != 0 && type != _sIfreg && type != _sIfdir) {
        throw UnzipError(UnzipCode.link, '"$name" is not a regular file', name);
      }
      if (type == _sIfdir && !directory && size > 0) {
        throw UnzipError(UnzipCode.corrupt, '"$name" is a directory with content', name);
      }
    }
    if (method != 0 && method != 8) {
      throw UnzipError(UnzipCode.method, '"$name" is packed with method $method', name);
    }
    if (packedSize == 0xffffffff || size == 0xffffffff || offset == 0xffffffff) {
      throw UnzipError(UnzipCode.tooLarge, '"$name" needs the ZIP64 format', name);
    }
    final key = name.toLowerCase();
    if (!seen.add(key)) throw UnzipError(UnzipCode.duplicate, '"$name" is there twice', name);
    if (directory) {
      if (size > 0 || packedSize > 0) {
        throw UnzipError(UnzipCode.corrupt, '"$name" is a directory with content', name);
      }
      entries.add(
        ZipDirEntry(
          name: name,
          directory: true,
          method: 0,
          crc: crc,
          packedSize: 0,
          size: 0,
          offset: offset,
        ),
      );
      continue;
    }
    // What the headers declare is refused early; what is really there is counted in `unzipEach`.
    if (size > limits.maxFileBytes) {
      throw UnzipError(
        UnzipCode.tooLarge,
        '"$name" is larger than ${limits.maxFileBytes} bytes',
        name,
      );
    }
    declared += size;
    if (declared > limits.maxTotalBytes) {
      throw UnzipError(UnzipCode.tooLarge, 'more than ${limits.maxTotalBytes} bytes in all');
    }
    entries.add(
      ZipDirEntry(
        name: name,
        directory: false,
        method: method,
        crc: crc,
        packedSize: packedSize,
        size: size,
        offset: offset,
      ),
    );
  }
  // A file and a directory of one name, or a file used as a directory by another entry.
  final files = {
    for (final e in entries)
      if (!e.directory) e.name.toLowerCase(),
  };
  for (final e in entries) {
    final parts = e.name.toLowerCase().split('/');
    for (var n = 1; n < parts.length; n++) {
      if (files.contains(parts.sublist(0, n).join('/'))) {
        throw UnzipError(UnzipCode.duplicate, '"${e.name}" is inside a file', e.name);
      }
    }
  }
  return entries;
}

/// Where an entry's packed bytes are, by its local header.
({int start, int end}) _dataRange(Uint8List archive, ZipDirEntry entry) {
  final view = ByteData.sublistView(archive);
  final at = entry.offset;
  if (at + 30 > archive.length || view.getUint32(at, Endian.little) != _local) {
    throw UnzipError(
      UnzipCode.corrupt,
      '"${entry.name}" is not where the directory says',
      entry.name,
    );
  }
  // The local header repeats the flags and the method: an entry cannot be plain in the
  // directory and something else where its bytes are.
  if (view.getUint16(at + 6, Endian.little) & 0x41 != 0) {
    throw UnzipError(UnzipCode.encrypted, '"${entry.name}" is encrypted', entry.name);
  }
  if (view.getUint16(at + 8, Endian.little) != entry.method) {
    throw UnzipError(
      UnzipCode.corrupt,
      '"${entry.name}" names two compression methods',
      entry.name,
    );
  }
  final start =
      at + 30 + view.getUint16(at + 26, Endian.little) + view.getUint16(at + 28, Endian.little);
  final end = start + entry.packedSize;
  if (end > archive.length) {
    throw UnzipError(UnzipCode.corrupt, '"${entry.name}" runs past the end', entry.name);
  }
  return (start: start, end: end);
}

/// Inflate's output, counted BEFORE each write: [take] throws at the first byte over a bound,
/// so the unpacking stops there (nothing past it is written).
class _Counted extends OutputMemoryStream {
  _Counted(this.take);
  final void Function(int count) take;

  @override
  void writeByte(int value) {
    take(1);
    super.writeByte(value);
  }

  @override
  void writeBytes(List<int> bytes, {int? length}) {
    take(length ?? bytes.length);
    super.writeBytes(bytes, length: length);
  }

  @override
  void writeStream(InputStream stream) {
    take(stream.length);
    super.writeStream(stream);
  }

  @override
  void writeBackReference(int distance, int count) {
    take(count);
    super.writeBackReference(distance, count);
  }
}

/// Raw DEFLATE unpacked into [out]: a seam for the tests; the default is `package:archive`.
typedef Inflater = void Function(Uint8List packed, OutputMemoryStream out);

void _inflateRaw(Uint8List packed, OutputMemoryStream out) =>
    Inflate(packed, output: out, throwOnError: true);

/// The files of an archive, unpacked ONE AT A TIME: a file is handed over once it passed every
/// check (its size, its CRC-32), and the next is not read before the caller asks for it. The
/// bounds hold on what is really unpacked: each write is counted against the file's cap, the
/// total and the ratio to its packed size, and the unpacking stops at the first byte over. The
/// directory and the packed ranges are checked before the first file is unpacked.
Iterable<UnzippedFile> unzipEach(
  Uint8List archive, {
  UnzipLimits limits = unzipLimits,
  Inflater? inflate,
  bool Function(String name)? accept,
}) sync* {
  final entries = [
    for (final e in listZip(archive, limits))
      if (!e.directory) e,
  ];
  // No two entries over the same packed bytes (one small deflate stream read as many files).
  final ranges = [
    for (final e in entries) (name: e.name, from: e.offset, end: _dataRange(archive, e).end),
  ]..sort((a, b) => a.from.compareTo(b.from));
  for (var i = 1; i < ranges.length; i++) {
    if (ranges[i].from < ranges[i - 1].end) {
      throw UnzipError(
        UnzipCode.corrupt,
        '"${ranges[i].name}" overlaps another file',
        ranges[i].name,
      );
    }
  }

  var total = 0;
  for (final entry in entries) {
    if (accept != null && !accept(entry.name)) continue;
    final range = _dataRange(archive, entry);
    final packed = Uint8List.sublistView(archive, range.start, range.end);
    var size = 0;
    void take(int count) {
      size += count;
      total += count;
      if (size > limits.maxFileBytes) {
        throw UnzipError(UnzipCode.tooLarge, '"${entry.name}" is too large', entry.name);
      }
      if (total > limits.maxTotalBytes) {
        throw UnzipError(UnzipCode.tooLarge, 'more than ${limits.maxTotalBytes} bytes in all');
      }
      if (size > limits.ratioFloorBytes && size > packed.length * limits.maxRatio) {
        throw UnzipError(
          UnzipCode.ratio,
          '"${entry.name}" unpacks to far more than its size',
          entry.name,
        );
      }
    }

    final Uint8List bytes;
    if (entry.method == 0) {
      take(packed.length);
      bytes = Uint8List.fromList(packed);
    } else {
      final out = _Counted(take);
      try {
        (inflate ?? _inflateRaw)(packed, out);
      } on UnzipError {
        rethrow;
      } catch (_) {
        throw UnzipError(UnzipCode.corrupt, 'a file in the archive is damaged');
      }
      bytes = Uint8List.fromList(out.getBytes());
    }
    if (size != entry.size) {
      throw UnzipError(
        UnzipCode.corrupt,
        '"${entry.name}" is not the size its header says',
        entry.name,
      );
    }
    if (getCrc32(bytes) != entry.crc) {
      throw UnzipError(
        UnzipCode.corrupt,
        '"${entry.name}" does not match its checksum',
        entry.name,
      );
    }
    yield UnzippedFile(entry.name, bytes);
  }
}

/// The files of an archive, unpacked, all of them (`unzipEach`, collected).
List<UnzippedFile> readZip(
  Uint8List archive, {
  UnzipLimits limits = unzipLimits,
  Inflater? inflate,
  bool Function(String name)? accept,
}) => unzipEach(archive, limits: limits, inflate: inflate, accept: accept).toList();
