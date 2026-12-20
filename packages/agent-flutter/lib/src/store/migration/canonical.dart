// What the migration compares: a record as plain JSON, its canonical text, and a digest of that
// text that adds up in any order.
//
// A record of the old database and the same record read back from the new one are each made into
// a "view" (the fields the new store holds, as plain JSON); both views are written as canonical
// text (sorted keys, one spelling of a number) and hashed. The store's count and the SUM of those
// hashes (mod 2^256) are what a reconciliation compares: a sum does not depend on the order the
// records were read in, so the old database (read by key) and the new one (read by id, which
// orders keys otherwise) need not be walked in step, and no record has to be held to be compared.

import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:sembast/blob.dart' show Blob;
import 'package:sembast/timestamp.dart' show Timestamp;

/// [v] as plain JSON: a map, a list, a string, a number, a bool or null.
///
/// sembast holds a few values JSON does not (a `Timestamp`, a `Blob`); they are written the way
/// sembast's own export writes them (`{"@Timestamp": ...}`, `{"@Blob": ...}`), and a number JSON
/// cannot spell (NaN, infinity) as `{"@double": "NaN"}`: nothing is dropped, and nothing is
/// invented - the app's records are plain JSON already and pass through unchanged.
Object? plain(Object? v) {
  if (v == null || v is bool || v is String || v is int) return v;
  if (v is double) return v.isFinite ? v : {'@double': '$v'};
  if (v is Timestamp) return {'@Timestamp': v.toIso8601String()};
  if (v is Blob) return {'@Blob': base64Encode(v.bytes)};
  if (v is Uint8List) return {'@Blob': base64Encode(v)};
  if (v is Map) return {for (final e in v.entries) '${e.key}': plain(e.value)};
  if (v is Iterable) return [for (final x in v) plain(x)];
  return {'@unsupported': '$v'};
}

/// [v] (plain JSON) as text: object keys in code-unit order, no spaces, and a number that is whole
/// as an integer (`1.0` and `1` are one number to JSON and to the backends that keep it as text).
String canonicalJson(Object? v) {
  final out = StringBuffer();
  _write(out, v);
  return '$out';
}

void _write(StringBuffer out, Object? v) {
  if (v == null) {
    out.write('null');
  } else if (v is bool) {
    out.write(v ? 'true' : 'false');
  } else if (v is int) {
    out.write(v);
  } else if (v is double) {
    // Whole and exactly representable: an integer; the rest as Dart spells it.
    if (v.isFinite && v == v.truncateToDouble() && v.abs() < 9007199254740992) {
      out.write(v.toInt());
    } else {
      out.write(v);
    }
  } else if (v is String) {
    out.write(jsonEncode(v));
  } else if (v is List) {
    out.write('[');
    for (var i = 0; i < v.length; i++) {
      if (i > 0) out.write(',');
      _write(out, v[i]);
    }
    out.write(']');
  } else if (v is Map) {
    final keys = [for (final k in v.keys) '$k']..sort();
    out.write('{');
    for (var i = 0; i < keys.length; i++) {
      if (i > 0) out.write(',');
      out
        ..write(jsonEncode(keys[i]))
        ..write(':');
      _write(out, v[keys[i]]);
    }
    out.write('}');
  } else {
    throw ArgumentError('not plain JSON: ${v.runtimeType}');
  }
}

/// The digest of a view: SHA-256 of its canonical text, as a number.
BigInt digestOf(Object? view) =>
    BigInt.parse(sha256.convert(utf8.encode(canonicalJson(view))).toString(), radix: 16);

/// The digest of an old record as it is - its key and its value, before any plan - for the
/// fingerprint of a store: what the old database held, whatever the migration makes of it.
BigInt sourceDigest(Object key, Object? value) => digestOf({'key': key, 'value': plain(value)});

final _mask = (BigInt.one << 256) - BigInt.one;

/// A count and an order-free hash of the records added to it: the sum of their digests mod 2^256.
class Tally {
  int count = 0;
  BigInt _sum = BigInt.zero;

  /// Add one record, by its digest.
  void addDigest(BigInt digest) {
    count++;
    _sum = (_sum + digest) & _mask;
  }

  /// The hash, as 64 hex digits.
  String get hash => _sum.toRadixString(16).padLeft(64, '0');

  @override
  String toString() => '$count:$hash';
}
