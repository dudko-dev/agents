// An update's archive, read and unpacked. It is executable code from the network, so every entry is
// judged before anything is written, and anything that is not a plain file, a directory or a
// symbolic link that stays inside is refused - never repaired:
//
// - a name that is absolute, climbs (`..`), has `.` or an empty segment, a control character, a
//   backslash or (on Windows) what Windows reads as something else: `:`, a trailing dot or space,
//   a device's name;
// - the same name twice, an entry under a file or under a link;
// - a link that is absolute or leads out of the folder (also through other links: judged again on
//   disk once everything is there), any link at all in a Windows build, a hard link, a device;
// - more entries or more bytes than [ArchiveLimits].
//
// The zips (macOS, Windows) are read from their central directory; the Linux `.tar.gz` as one
// stream. A macOS zip is only CHECKED here: the system's `ditto` unpacks it (a signed bundle's
// links and attributes), and [checkTree] walks what it made.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:archive/archive.dart' show getCrc32;
import 'package:path/path.dart' as p;

import 'release.dart';

class ArchiveLimits {
  const ArchiveLimits({this.maxEntries = 100000, this.maxBytes = 4 * 1024 * 1024 * 1024});
  final int maxEntries;

  /// Unpacked, all files together.
  final int maxBytes;
}

/// Whose file names and links are allowed.
enum ArchiveRules {
  /// A Windows zip: Windows' names, no link.
  windows,

  /// A macOS zip: links that stay inside.
  macos,

  /// A Linux tarball: links that stay inside.
  linux,
}

Never _refuse(String why) => throw UpdateError(UpdateProblem.archive, why);

final _control = RegExp('[\u0000-\u001f\u007f]');
final _windowsDevice = RegExp(
  r'^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$',
  caseSensitive: false,
);

/// An entry's name as it may be used (`/`-separated, no leading `./`, no trailing `/`), or null
/// for the folder itself.
String? entryName(String raw, ArchiveRules rules) {
  var name = rules == ArchiveRules.windows ? raw.replaceAll(r'\', '/') : raw;
  while (name.startsWith('./')) {
    name = name.substring(2);
  }
  if (name.endsWith('/')) name = name.substring(0, name.length - 1);
  if (name.isEmpty || name == '.') return null;
  final shown = name.length > 120 ? '${name.substring(0, 120)}…' : name;
  if (name.length > 1024) _refuse('a name is too long');
  if (_control.hasMatch(name)) _refuse('a name has a control character');
  if (name.contains(r'\')) _refuse('"$shown" has a backslash');
  if (name.startsWith('/')) _refuse('"$shown" is an absolute path');
  for (final part in name.split('/')) {
    if (part.isEmpty) _refuse('"$shown" has an empty segment');
    if (part == '.' || part == '..') _refuse('"$shown" leads outside');
    if (rules == ArchiveRules.windows) {
      if (part.endsWith('.') || part.endsWith(' ')) _refuse('"$shown" ends in a dot or a space');
      if (part.contains(RegExp('[<>:"|?*]'))) _refuse('"$shown" is not a Windows name');
      if (_windowsDevice.hasMatch(part)) _refuse('"$shown" names a device');
    }
  }
  return name;
}

/// A link's [target] from the entry [name], refused unless it is relative and stays inside.
void checkLinkTarget(String name, String target) {
  if (target.isEmpty || target.length > 1024 || _control.hasMatch(target)) {
    _refuse('"$name" is a link to nothing usable');
  }
  if (target.startsWith('/') || target.contains(r'\')) _refuse('"$name" links outside');
  final parts = name.split('/')..removeLast();
  for (final part in target.split('/')) {
    if (part == '' || part == '.') continue;
    if (part != '..') {
      parts.add(part);
    } else if (parts.isEmpty) {
      _refuse('"$name" links outside');
    } else {
      parts.removeLast();
    }
  }
}

/// What has been seen, so that no entry lands on or under another.
class _Seen {
  _Seen(this.rules, this.limits);
  final ArchiveRules rules;
  final ArchiveLimits limits;

  final _leaves = <String>{};
  final _folders = <String>{};
  var _entries = 0;
  var _bytes = 0;

  // Windows and (as installed) macOS do not tell names apart by case.
  String _key(String name) => rules == ArchiveRules.linux ? name : name.toLowerCase();

  void add(String name, {required bool folder, int size = 0}) {
    if (++_entries > limits.maxEntries) _refuse('too many entries');
    if (size < 0) _refuse('a size is not usable');
    _bytes += size;
    if (_bytes > limits.maxBytes) _refuse('unpacks to too much');
    final parts = _key(name).split('/');
    for (var n = 1; n < parts.length; n++) {
      final parent = parts.sublist(0, n).join('/');
      if (_leaves.contains(parent)) _refuse('"$name" is under a file or a link');
      _folders.add(parent);
    }
    final key = parts.join('/');
    if (folder) {
      if (_leaves.contains(key)) _refuse('"$name" is there twice');
      _folders.add(key);
    } else {
      if (_folders.contains(key) || !_leaves.add(key)) _refuse('"$name" is there twice');
    }
  }
}

// ── zip ───────────────────────────────────────────────────────────────────────

class _ZipEntry {
  _ZipEntry(this.name, this.raw, this.method, this.crc, this.packed, this.size, this.offset);

  /// Null for the folder itself.
  final String? name;
  final List<int> raw;
  final int method;
  final int crc;
  final int packed;
  final int size;
  final int offset;
  var folder = false;
  var link = false;
  String? target;
}

const _eocd = 0x06054b50;
const _central = 0x02014b50;
const _local = 0x04034b50;
const _sIfmt = 0xf000;
const _sIfreg = 0x8000;
const _sIfdir = 0x4000;
const _sIflnk = 0xa000;

List<int> _readAt(RandomAccessFile file, int at, int count) {
  file.setPositionSync(at);
  final bytes = file.readSync(count);
  if (bytes.length != count) _refuse('the archive is cut short');
  return bytes;
}

/// Where an entry's packed bytes start; its local header must name it as the directory does.
int _dataStart(RandomAccessFile file, _ZipEntry entry) {
  final head = ByteData.sublistView(Uint8List.fromList(_readAt(file, entry.offset, 30)));
  if (head.getUint32(0, Endian.little) != _local) _refuse('the archive is damaged');
  if (head.getUint16(8, Endian.little) != entry.method) _refuse('two compression methods');
  final nameLength = head.getUint16(26, Endian.little);
  final extraLength = head.getUint16(28, Endian.little);
  final name = _readAt(file, entry.offset + 30, nameLength);
  if (name.length != entry.raw.length) _refuse('two names for one entry');
  for (var i = 0; i < name.length; i++) {
    if (name[i] != entry.raw[i]) _refuse('two names for one entry');
  }
  return entry.offset + 30 + nameLength + extraLength;
}

/// The entry's bytes, unpacked into [sink] a piece at a time, counted and checked against the size
/// and the CRC the directory declares.
void _inflate(RandomAccessFile file, _ZipEntry entry, void Function(List<int>) sink) {
  var size = 0;
  var crc = 0;
  void take(List<int> piece) {
    size += piece.length;
    if (size > entry.size) _refuse('a file is larger than it says');
    crc = getCrc32(piece, crc);
    sink(piece);
  }

  var at = _dataStart(file, entry);
  var left = entry.packed;
  final inflate = entry.method == 8
      ? ZLibDecoder(raw: true).startChunkedConversion(_Sink(take))
      : null;
  try {
    while (left > 0) {
      final piece = _readAt(file, at, left < 65536 ? left : 65536);
      at += piece.length;
      left -= piece.length;
      inflate == null ? take(piece) : inflate.add(piece);
    }
    inflate?.close();
  } on FormatException {
    _refuse('a file in the archive is damaged');
  }
  if (size != entry.size || crc != entry.crc) _refuse('a file does not match its checksum');
}

class _Sink implements Sink<List<int>> {
  _Sink(this.take);
  final void Function(List<int>) take;
  @override
  void add(List<int> data) => take(data);
  @override
  void close() {}
}

/// The archive's directory, every entry judged. Nothing is written.
List<_ZipEntry> _listZip(RandomAccessFile file, ArchiveRules rules, ArchiveLimits limits) {
  final length = file.lengthSync();
  if (length < 22) _refuse('not a zip archive');
  final tailLength = length < 22 + 0xffff ? length : 22 + 0xffff;
  final tail = Uint8List.fromList(_readAt(file, length - tailLength, tailLength));
  final view = ByteData.sublistView(tail);
  var end = -1;
  for (var at = tail.length - 22; at >= 0; at--) {
    if (view.getUint32(at, Endian.little) == _eocd &&
        at + 22 + view.getUint16(at + 20, Endian.little) == tail.length) {
      end = at;
      break;
    }
  }
  if (end < 0) _refuse('not a zip archive');
  final count = view.getUint16(end + 10, Endian.little);
  final size = view.getUint32(end + 12, Endian.little);
  final offset = view.getUint32(end + 16, Endian.little);
  if (count == 0xffff || size == 0xffffffff || offset == 0xffffffff) _refuse('a ZIP64 archive');
  if (view.getUint16(end + 4, Endian.little) != 0 ||
      view.getUint16(end + 8, Endian.little) != count) {
    _refuse('one part of several');
  }
  if (count > limits.maxEntries) _refuse('too many entries');
  if (offset + size > length) _refuse('the directory is out of place');
  final dir = Uint8List.fromList(_readAt(file, offset, size));
  final d = ByteData.sublistView(dir);
  int u16(int at) => d.getUint16(at, Endian.little);
  int u32(int at) => d.getUint32(at, Endian.little);

  final seen = _Seen(rules, limits);
  final entries = <_ZipEntry>[];
  var at = 0;
  for (var i = 0; i < count; i++) {
    if (at + 46 > dir.length || u32(at) != _central) _refuse('the directory is damaged');
    final madeBy = u16(at + 4);
    final flags = u16(at + 8);
    final method = u16(at + 10);
    final nameLength = u16(at + 28);
    final next = at + 46 + nameLength + u16(at + 30) + u16(at + 32);
    if (next > dir.length) _refuse('the directory is damaged');
    final raw = Uint8List.sublistView(dir, at + 46, at + 46 + nameLength);
    final String text;
    try {
      text = utf8.decode(raw);
    } on FormatException {
      _refuse('a name is not UTF-8');
    }
    final entry = _ZipEntry(
      entryName(text, rules),
      raw,
      method,
      u32(at + 16),
      u32(at + 20),
      u32(at + 24),
      u32(at + 42),
    );
    // Bit 0: encrypted; bit 6: strong encryption; bit 13: a masked directory.
    if (flags & 0x2041 != 0) _refuse('an encrypted entry');
    if (method != 0 && method != 8) _refuse('an unknown compression');
    if (entry.packed == 0xffffffff || entry.size == 0xffffffff || entry.offset == 0xffffffff) {
      _refuse('a ZIP64 entry');
    }
    final type = madeBy >> 8 == 3 ? (u32(at + 38) >> 16) & _sIfmt : 0;
    if (type != 0 && type != _sIfreg && type != _sIfdir && type != _sIflnk) {
      _refuse('"${entry.name}" is not a file, a folder or a link');
    }
    entry
      ..folder = text.endsWith('/') || text.endsWith(r'\') || type == _sIfdir
      ..link = type == _sIflnk;
    at = next;
    final name = entry.name;
    if (name == null) continue;
    if (entry.folder && entry.size > 0) _refuse('"$name" is a folder with content');
    if (entry.link) {
      if (rules == ArchiveRules.windows) _refuse('"$name" is a link');
      if (entry.size > 1024) _refuse('"$name" is a link to nothing usable');
    }
    seen.add(name, folder: entry.folder, size: entry.size);
    entries.add(entry);
  }
  for (final entry in entries) {
    if (!entry.link) continue;
    final bytes = <int>[];
    _inflate(file, entry, bytes.addAll);
    try {
      entry.target = utf8.decode(bytes);
    } on FormatException {
      _refuse('a link is not UTF-8');
    }
    checkLinkTarget(entry.name!, entry.target!);
  }
  return entries;
}

/// A zip judged whole and not unpacked (`ditto` unpacks the macOS one): its names, its links, and
/// that each local header names what the directory names.
void checkZip(String archive, ArchiveRules rules, [ArchiveLimits limits = const ArchiveLimits()]) {
  final file = File(archive).openSync();
  try {
    for (final entry in _listZip(file, rules, limits)) {
      _dataStart(file, entry);
    }
  } finally {
    file.closeSync();
  }
}

/// A zip unpacked into [into], an existing empty folder.
void extractZip(
  String archive,
  String into,
  ArchiveRules rules, [
  ArchiveLimits limits = const ArchiveLimits(),
]) {
  final file = File(archive).openSync();
  try {
    final links = <(String, String)>[];
    for (final entry in _listZip(file, rules, limits)) {
      final path = _under(into, entry.name!);
      if (entry.folder) {
        Directory(path).createSync(recursive: true);
      } else if (entry.link) {
        links.add((path, entry.target!));
      } else {
        File(path).parent.createSync(recursive: true);
        final out = File(path).openSync(mode: FileMode.write);
        try {
          _inflate(file, entry, out.writeFromSync);
        } finally {
          out.closeSync();
        }
      }
    }
    _link(links);
    checkTree(into);
  } finally {
    file.closeSync();
  }
}

String _under(String root, String name) => p.joinAll([root, ...name.split('/')]);

// Links are made last: nothing is ever written through one.
void _link(List<(String, String)> links) {
  for (final (path, target) in links) {
    File(path).parent.createSync(recursive: true);
    Link(path).createSync(target);
  }
}

/// Every link under [root] leads to something that exists under [root].
void checkTree(String root) {
  final real = Directory(root).resolveSymbolicLinksSync();
  for (final e in Directory(root).listSync(recursive: true, followLinks: false)) {
    if (e is! Link) continue;
    final String to;
    try {
      to = e.resolveSymbolicLinksSync();
    } on FileSystemException {
      _refuse('a link leads nowhere');
    }
    if (!p.isWithin(real, to)) _refuse('a link leads outside');
  }
}

// ── tar.gz ────────────────────────────────────────────────────────────────────

/// Exact-length reads over a stream of chunks.
class _Reader {
  _Reader(Stream<List<int>> stream) : _chunks = StreamIterator(stream);
  final StreamIterator<List<int>> _chunks;
  List<int> _buffer = const [];
  var _at = 0;

  Future<bool> _fill() async {
    while (_at >= _buffer.length) {
      if (!await _chunks.moveNext()) return false;
      _buffer = _chunks.current;
      _at = 0;
    }
    return true;
  }

  /// The next [count] bytes into [sink], in pieces.
  Future<void> pipe(int count, void Function(Uint8List) sink) async {
    var left = count;
    while (left > 0) {
      if (!await _fill()) _refuse('the archive is cut short');
      final take = left < _buffer.length - _at ? left : _buffer.length - _at;
      sink(Uint8List.fromList(_buffer.sublist(_at, _at + take)));
      _at += take;
      left -= take;
    }
  }

  Future<Uint8List> read(int count) async {
    final out = BytesBuilder(copy: false);
    await pipe(count, out.add);
    return out.takeBytes();
  }

  Future<void> cancel() => _chunks.cancel();
}

String _field(Uint8List block, int at, int length) {
  var end = at;
  while (end < at + length && block[end] != 0) {
    end++;
  }
  try {
    return utf8.decode(Uint8List.sublistView(block, at, end));
  } on FormatException {
    _refuse('a name is not UTF-8');
  }
}

int _number(Uint8List block, int at, int length) {
  if (block[at] & 0x80 != 0) {
    // GNU's base-256.
    var v = block[at] & 0x7f;
    for (var i = at + 1; i < at + length; i++) {
      v = v * 256 + block[i];
      if (v > 1 << 40) _refuse('a number is too large');
    }
    return v;
  }
  final text = _field(block, at, length).trim();
  if (text.isEmpty) return 0;
  final v = int.tryParse(text, radix: 8);
  if (v == null || v < 0) _refuse('a number is not usable');
  return v;
}

/// The `key=value` records of a pax header.
Map<String, String> _pax(Uint8List bytes) {
  final out = <String, String>{};
  var at = 0;
  while (at < bytes.length) {
    var space = at;
    while (space < bytes.length && bytes[space] != 32) {
      space++;
    }
    final length = space < bytes.length
        ? int.tryParse(String.fromCharCodes(bytes, at, space))
        : null;
    if (length == null || length <= space - at + 1 || at + length > bytes.length) {
      _refuse('a damaged pax header');
    }
    final String record;
    try {
      record = utf8.decode(Uint8List.sublistView(bytes, space + 1, at + length - 1));
    } on FormatException {
      _refuse('a name is not UTF-8');
    }
    final eq = record.indexOf('=');
    if (eq > 0) out[record.substring(0, eq)] = record.substring(eq + 1);
    at += length;
  }
  return out;
}

/// A `.tar.gz` unpacked into [into], an existing empty folder. The files that carry an execute
/// bit are returned (Dart cannot set one).
Future<List<String>> extractTarGz(
  String archive,
  String into, [
  ArchiveLimits limits = const ArchiveLimits(),
]) async {
  const rules = ArchiveRules.linux;
  final seen = _Seen(rules, limits);
  final reader = _Reader(gzip.decoder.bind(File(archive).openRead()));
  final executable = <String>[];
  final links = <(String, String)>[];
  String? longName;
  String? longLink;
  int? longSize;
  try {
    while (true) {
      final block = await reader.read(512);
      if (block.every((b) => b == 0)) break;
      var sum = 0;
      for (var i = 0; i < 512; i++) {
        sum += i >= 148 && i < 156 ? 32 : block[i];
      }
      if (sum != _number(block, 148, 8)) _refuse('not a tar archive');
      final type = block[156] == 0 ? '0' : String.fromCharCode(block[156]);
      var size = _number(block, 124, 12);
      final padding = (512 - size % 512) % 512;

      if (type == 'x' || type == 'L' || type == 'K') {
        if (size > 64 * 1024) _refuse('a header is too large');
        final body = await reader.read(size);
        await reader.read(padding);
        if (type == 'x') {
          final records = _pax(body);
          longName = records['path'] ?? longName;
          longLink = records['linkpath'] ?? longLink;
          if (records['size'] != null) longSize = int.tryParse(records['size']!) ?? -1;
        } else {
          final text = _field(body, 0, body.length);
          type == 'L' ? longName = text : longLink = text;
        }
        continue;
      }
      if (type == 'g') {
        if (size > 64 * 1024) _refuse('a header is too large');
        final records = _pax(await reader.read(size));
        await reader.read(padding);
        if (records.keys.any((k) => k == 'path' || k == 'linkpath' || k == 'size')) {
          _refuse('a global header renames entries');
        }
        continue;
      }

      var name = longName;
      if (name == null) {
        name = _field(block, 0, 100);
        // The prefix is POSIX ustar's; GNU keeps times there.
        if (_field(block, 257, 6) == 'ustar' && block[262] == 0) {
          final prefix = _field(block, 345, 155);
          if (prefix.isNotEmpty) name = '$prefix/$name';
        }
      }
      final target = longLink ?? _field(block, 157, 100);
      size = longSize ?? size;
      longName = longLink = null;
      longSize = null;
      final mode = _number(block, 100, 8);
      final folder = type == '5';
      if (type != '0' && type != '7' && !folder && type != '2') {
        _refuse('an entry that is not a file, a folder or a link');
      }
      if (type != '0' && type != '7') {
        if (size != 0) _refuse('a folder or a link with content');
      }
      final clean = entryName(name, rules);
      if (clean == null) {
        if (!folder) _refuse('a file with no name');
        continue;
      }
      seen.add(clean, folder: folder, size: size);
      final path = _under(into, clean);
      if (folder) {
        Directory(path).createSync(recursive: true);
      } else if (type == '2') {
        checkLinkTarget(clean, target);
        links.add((path, target));
      } else {
        File(path).parent.createSync(recursive: true);
        final out = File(path).openSync(mode: FileMode.write);
        try {
          await reader.pipe(size, out.writeFromSync);
        } finally {
          out.closeSync();
        }
        await reader.read((512 - size % 512) % 512);
        if (mode & 0x49 != 0) executable.add(path);
      }
    }
    // The rest (tar's padding) is read so that gzip checks the whole stream.
    while (await reader._fill()) {
      reader._at = reader._buffer.length;
    }
  } on FormatException {
    _refuse('the archive is damaged');
  } finally {
    await reader.cancel();
  }
  _link(links);
  checkTree(into);
  return executable;
}
