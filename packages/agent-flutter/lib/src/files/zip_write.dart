// The ZIP writer of "Download all" (and of the app's backups; the web app's `files/zip.ts`): the
// classic format, no ZIP64, UTF-8 names, each entry DEFLATEd - or STORED when it would pack
// tighter than a reader that guards against bombs takes (the app's `unzip.dart`), so that every
// backup the app writes it can read back.

import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart' show Deflate, getCrc32;

/// What the writer refuses: more entries or bytes than the classic format (or the reader) takes.
class ZipWriteError implements Exception {
  const ZipWriteError(this.code, this.message);

  /// `too-many` | `too-large`.
  final String code;
  final String message;
  @override
  String toString() => 'ZipWriteError($code): $message';
}

class ZipLimits {
  const ZipLimits._();

  /// Everything together, unpacked (the app's "Download all" cap).
  static const maxTotalBytes = 512 * 1024 * 1024;

  /// The classic format's count of entries.
  static const maxEntries = 65535;

  /// A name in the archive, in UTF-8 bytes.
  static const maxNameBytes = 1024;
}

/// How an entry is packed: DEFLATE when it is worth it and the reader takes the ratio.
({int method, Uint8List packed}) packFor(Uint8List bytes, {int maxRatio = 100}) {
  if (bytes.isEmpty) return (method: 0, packed: bytes);
  final deflated = Uint8List.fromList(Deflate(bytes).getBytes());
  // The reader refuses an entry that unpacks to more than `maxRatio` times its packed size.
  if (deflated.length >= bytes.length || deflated.length * maxRatio < bytes.length) {
    return (method: 0, packed: bytes);
  }
  return (method: 8, packed: deflated);
}

/// The DOS date and time of [at] (the format's resolution: two seconds).
(int, int) _dos(DateTime at) {
  final y = at.year < 1980 ? 1980 : at.year;
  final date = ((y - 1980) << 9) | (at.month << 5) | at.day;
  final time = (at.hour << 11) | (at.minute << 5) | (at.second ~/ 2);
  return (date & 0xffff, time & 0xffff);
}

/// One archive from [entries] (name → bytes), in their order.
Uint8List writeZip(List<(String, Uint8List)> entries, {DateTime? at}) {
  if (entries.length > ZipLimits.maxEntries) {
    throw const ZipWriteError('too-many', 'more than ${ZipLimits.maxEntries} files');
  }
  final (date, time) = _dos(at ?? DateTime.now());
  final out = BytesBuilder(copy: false);
  final central = BytesBuilder(copy: false);
  var offset = 0;
  var total = 0;
  for (final (name, bytes) in entries) {
    total += bytes.length;
    if (total > ZipLimits.maxTotalBytes) {
      throw const ZipWriteError('too-large', 'more than ${ZipLimits.maxTotalBytes} bytes');
    }
    final nameBytes = utf8.encode(name);
    if (nameBytes.length > ZipLimits.maxNameBytes) {
      throw const ZipWriteError('too-large', 'a name is too long');
    }
    final crc = getCrc32(bytes);
    final (:method, :packed) = packFor(bytes);
    final local = ByteData(30)
      ..setUint32(0, 0x04034b50, Endian.little)
      ..setUint16(4, 20, Endian.little)
      ..setUint16(6, 0x0800, Endian.little)
      ..setUint16(8, method, Endian.little)
      ..setUint16(10, time, Endian.little)
      ..setUint16(12, date, Endian.little)
      ..setUint32(14, crc, Endian.little)
      ..setUint32(18, packed.length, Endian.little)
      ..setUint32(22, bytes.length, Endian.little)
      ..setUint16(26, nameBytes.length, Endian.little);
    final dir = ByteData(46)
      ..setUint32(0, 0x02014b50, Endian.little)
      ..setUint16(4, 20, Endian.little)
      ..setUint16(6, 20, Endian.little)
      ..setUint16(8, 0x0800, Endian.little)
      ..setUint16(10, method, Endian.little)
      ..setUint16(12, time, Endian.little)
      ..setUint16(14, date, Endian.little)
      ..setUint32(16, crc, Endian.little)
      ..setUint32(20, packed.length, Endian.little)
      ..setUint32(24, bytes.length, Endian.little)
      ..setUint16(28, nameBytes.length, Endian.little)
      ..setUint32(42, offset, Endian.little);
    out
      ..add(local.buffer.asUint8List())
      ..add(nameBytes)
      ..add(packed);
    central
      ..add(dir.buffer.asUint8List())
      ..add(nameBytes);
    offset += 30 + nameBytes.length + packed.length;
    if (offset > 0xfffffffe) throw const ZipWriteError('too-large', 'the archive needs ZIP64');
  }
  final dirBytes = central.takeBytes();
  final end = ByteData(22)
    ..setUint32(0, 0x06054b50, Endian.little)
    ..setUint16(8, entries.length, Endian.little)
    ..setUint16(10, entries.length, Endian.little)
    ..setUint32(12, dirBytes.length, Endian.little)
    ..setUint32(16, offset, Endian.little);
  out
    ..add(dirBytes)
    ..add(end.buffer.asUint8List());
  return out.takeBytes();
}
