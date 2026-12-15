// A ZIP archive written field by field, for the reader's tests (the app's
// `tests/helpers/raw-zip.ts`): every header field can be set, right or wrong. Nothing in it is
// checked.

import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart' show Deflate, getCrc32;

class RawEntry {
  const RawEntry(
    this.name, {
    this.content,
    this.method,
    this.flags,
    this.mode,
    this.declaredSize,
    this.declaredCrc,
    this.packed,
    this.sameDataAs,
    this.localFlags,
    this.localMethod,
  });

  /// The name as bytes are written (a String is UTF-8).
  final Object name;

  /// A String (UTF-8) or bytes.
  final Object? content;

  /// 0 stored, 8 deflate (default 8 when there is content), or any other number.
  final int? method;
  final int? flags;

  /// `st_mode` (Unix): 0xa1ff (0o120777) is a symbolic link. Sets "made on Unix".
  final int? mode;
  final int? declaredSize;
  final int? declaredCrc;

  /// The packed bytes as given (not made from [content]).
  final Uint8List? packed;

  /// Point this entry at another entry's local header (the overlapping kind).
  final int? sameDataAs;
  final int? localFlags;
  final int? localMethod;
}

Uint8List _bytesOf(Object? v) => v == null
    ? Uint8List(0)
    : v is String
    ? Uint8List.fromList(utf8.encode(v))
    : Uint8List.fromList(v as List<int>);

/// Raw DEFLATE, as Node's `deflateRawSync` makes it.
Uint8List deflateRaw(Uint8List data) => Uint8List.fromList(Deflate(data).getBytes());

Uint8List rawZip(List<RawEntry> entries, {int? count, Uint8List? comment}) {
  final out = BytesBuilder();
  final central = BytesBuilder();
  final offsets = <int>[];
  var offset = 0;
  for (final e in entries) {
    final name = _bytesOf(e.name);
    final content = _bytesOf(e.content);
    final method = e.method ?? (content.isNotEmpty ? 8 : 0);
    final packed = e.packed ?? (method == 8 ? deflateRaw(content) : content);
    final crc = e.declaredCrc ?? getCrc32(content);
    final size = e.declaredSize ?? content.length;
    final flags = e.flags ?? 0x0800;
    var at = offset;
    if (e.sameDataAs != null) {
      at = offsets[e.sameDataAs!];
    } else {
      final local = ByteData(30)
        ..setUint32(0, 0x04034b50, Endian.little)
        ..setUint16(4, 20, Endian.little)
        ..setUint16(6, e.localFlags ?? flags, Endian.little)
        ..setUint16(8, e.localMethod ?? method, Endian.little)
        ..setUint32(14, crc, Endian.little)
        ..setUint32(18, packed.length, Endian.little)
        ..setUint32(22, size, Endian.little)
        ..setUint16(26, name.length, Endian.little);
      out
        ..add(local.buffer.asUint8List())
        ..add(name)
        ..add(packed);
      offset += 30 + name.length + packed.length;
    }
    offsets.add(at);
    final dir = ByteData(46)
      ..setUint32(0, 0x02014b50, Endian.little)
      ..setUint16(4, e.mode != null ? (3 << 8) | 20 : 20, Endian.little)
      ..setUint16(6, 20, Endian.little)
      ..setUint16(8, flags, Endian.little)
      ..setUint16(10, method, Endian.little)
      ..setUint32(16, crc, Endian.little)
      ..setUint32(20, packed.length, Endian.little)
      ..setUint32(24, size, Endian.little)
      ..setUint16(28, name.length, Endian.little);
    if (e.mode != null) dir.setUint32(38, (e.mode! << 16) & 0xffffffff, Endian.little);
    dir.setUint32(42, at, Endian.little);
    central
      ..add(dir.buffer.asUint8List())
      ..add(name);
  }
  final centralBytes = central.takeBytes();
  final note = comment ?? Uint8List(0);
  final end = ByteData(22)
    ..setUint32(0, 0x06054b50, Endian.little)
    ..setUint16(8, count ?? entries.length, Endian.little)
    ..setUint16(10, count ?? entries.length, Endian.little)
    ..setUint32(12, centralBytes.length, Endian.little)
    ..setUint32(16, offset, Endian.little)
    ..setUint16(20, note.length, Endian.little);
  out
    ..add(centralBytes)
    ..add(end.buffer.asUint8List())
    ..add(note);
  return out.takeBytes();
}
