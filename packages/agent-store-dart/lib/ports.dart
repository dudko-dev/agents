/// The storage contract in Dart: what every backend shares (`packages/agent-protocol/storage`).
///
/// Pure Dart: no `dart:io`, no `dart:ffi`, no native code, so a host that only types its calls
/// against the ports (a web build, a test double) can import this library alone, and any backend
/// (SQLite on a device, IndexedDB in a browser) implements [StorageBackend] over it.
library;

import 'dart:convert';

import 'package:crypto/crypto.dart';

/// The version of the contract these constants and ports follow.
const String storageProtocolVersion = '1';

/// The logical schema version of the model (`meta.schema_version`).
const int schemaVersion = 1;

/// Whose data it is when a call names no `owner`.
const String defaultOwner = 'local';

/// Inline bytes of a catalogue entry: at most this many (decoded).
const int inlineMaxBytes = 65536;

/// The collector keeps unreferenced bytes for this long, counted from the last time they were
/// used (`lastTouched`); only bytes MORE than this old go.
const int blobGraceMs = 86400000;

/// Items on a page when a call names no `limit`, and the most it may ask for.
const int pageDefault = 50;
const int pageMax = 500;

/// The longest id, in characters (code points).
const int idMaxChars = 1024;

/// The error codes of the contract (`spec/ports.json`, `errors`).
abstract final class StorageErrorCode {
  static const String invalidArgument = 'invalid_argument';
  static const String invalidCursor = 'invalid_cursor';
  static const String notFound = 'not_found';
  static const String blobMissing = 'blob_missing';
  static const String blobMismatch = 'blob_mismatch';
  static const String inlineTooLarge = 'inline_too_large';
  static const String modelMismatch = 'model_mismatch';
  static const String schemaTooNew = 'schema_too_new';
  static const String crashed = 'crashed';

  /// Not one of the contract's codes (no operation answers it): the store could not be opened at
  /// all, because the database is not one this code can use (not WAL-capable, a `meta` table with
  /// no version). Only an opening raises it.
  static const String storeUnusable = 'store_unusable';
}

/// The error a failed operation raises: one of the contract's codes and a sentence.
class StorageError implements Exception {
  StorageError(this.code, this.message);

  final String code;
  final String message;

  @override
  String toString() => 'StorageError($code): $message';
}

/// What a backend tells the other windows after a write COMMITTED: which kind of thing, what was
/// done, which one. Never a value.
class StorageNotice {
  const StorageNotice(this.kind, this.op, {this.key, this.namespace});

  final String kind;
  final String op;
  final String? key;
  final String? namespace;

  Map<String, Object?> toJson() => {
    'kind': kind,
    'op': op,
    if (key != null) 'key': key,
    if (namespace != null) 'namespace': namespace,
  };

  @override
  bool operator ==(Object other) =>
      other is StorageNotice &&
      other.kind == kind &&
      other.op == op &&
      other.key == key &&
      other.namespace == namespace;

  @override
  int get hashCode => Object.hash(kind, op, key, namespace);

  @override
  String toString() => 'StorageNotice(${jsonEncode(toJson())})';
}

/// The one seam a backend implements: one call per operation of `spec/ports.json`, the arguments
/// and the answer plain JSON values. A failed call throws a [StorageError].
abstract interface class StorageBackend {
  Future<Object?> call(String op, Map<String, Object?> args);

  /// Changes other windows should hear of, one per committed call that wrote.
  Stream<StorageNotice> get notices;

  Future<void> close();
}

/// A string order by Unicode code point (the order of the strings' UTF-8 bytes). Dart compares
/// UTF-16 units, which puts a character above U+FFFF (a surrogate pair) BELOW U+E000..U+FFFF.
int compareCodePoints(String a, String b) {
  if (identical(a, b) || a == b) return 0;
  final n = a.length < b.length ? a.length : b.length;
  for (var i = 0; i < n; i++) {
    final x = a.codeUnitAt(i);
    final y = b.codeUnitAt(i);
    if (x != y) return _unitOrder(x) - _unitOrder(y);
  }
  return a.length - b.length;
}

int _unitOrder(int c) => c >= 0xd800 && c <= 0xdfff
    ? c + 0x2000
    : c >= 0xe000
    ? c - 0x800
    : c;

bool _unreserved(int b) =>
    (b >= 0x30 && b <= 0x39) ||
    (b >= 0x41 && b <= 0x5a) ||
    (b >= 0x61 && b <= 0x7a) ||
    b == 0x2d ||
    b == 0x2e ||
    b == 0x5f ||
    b == 0x7e;

const String _hexUpper = '0123456789ABCDEF';

/// One part of a reference key, percent-encoded: the UTF-8 bytes, everything but the RFC 3986
/// unreserved characters as `%XX` with upper-case hex.
String encodeRefPart(String part) {
  final out = StringBuffer();
  for (final b in utf8.encode(part)) {
    if (_unreserved(b)) {
      out.writeCharCode(b);
    } else {
      out
        ..write('%')
        ..write(_hexUpper[b >> 4])
        ..write(_hexUpper[b & 15]);
    }
  }
  return out.toString();
}

/// The key of a holder of bytes in `blob_refs.ref_id`: its parts percent-encoded, joined by `/`.
/// A file is `(ns, path)`, a message `(chatId, msgId)`.
String refId(List<String> parts) => parts.map(encodeRefPart).join('/');

const int _legacyKeptChars = 988;

/// The id a key of an older store gets in this model where the key breaks the rules of an id (no
/// control characters, 1..1024 characters). Deterministic, so a migration run twice gives one id:
///
/// - a control character (U+0000..U+001F, U+007F) and `%` become `%XX` per UTF-8 byte, upper-case;
///   every other character stays;
/// - the empty key is `%`;
/// - a result longer than 1024 characters is its first 988 characters (never half of a `%XX`),
///   then `%~` and the first 32 hex digits of the SHA-256 of the key's UTF-8 bytes.
String legacyId(String key) {
  if (key.isEmpty) return '%';
  final units = _encodedUnits(key);
  final whole = units.join();
  if (whole.runes.length <= idMaxChars) return whole;
  final kept = StringBuffer();
  var n = 0;
  for (final u in units) {
    final len = u.runes.length;
    if (n + len > _legacyKeptChars) break;
    kept.write(u);
    n += len;
  }
  final hash = sha256.convert(utf8.encode(key)).toString().substring(0, 32);
  return '$kept%~$hash';
}

// A key's characters as ids hold them: a control character and `%` as `%XX`, the rest as they are.
List<String> _encodedUnits(String key) => [
  for (final c in key.runes)
    if (c < 0x20 || c == 0x7f || c == 0x25)
      '%${c.toRadixString(16).toUpperCase().padLeft(2, '0')}'
    else
      String.fromCharCode(c),
];

/// What the ids of every key that starts with [prefix] start with (for a listing by prefix, e.g.
/// `files.list`): the characters encoded as [legacyId] does, and nothing else - no rule for the
/// empty key, no cut. An id that was cut (a key of more than 988 characters once encoded) starts
/// with the first 988 characters of the encoding, so a longer prefix cannot name it.
String legacyPrefix(String prefix) => _encodedUnits(prefix).join();

/// The key of one keyed record - a chat, a session, a run, a lesson, a file - as the contract
/// holds it: the [id] it is stored under (`legacyId` of the key: every key goes through it, so a
/// host and the migration of an older store agree on the id of every key) and the key itself as
/// [legacyKey] when the id is not it - `null` for a key that breaks no rule (the id is the key).
///
/// ```dart
/// keyOf('plain')    // (id: 'plain', legacyKey: null)
/// keyOf('50%.txt')  // (id: '50%25.txt', legacyKey: '50%.txt')
/// ```
///
/// Use it on every write (`id: k.id`, `'legacyKey': ?k.legacyKey`) and every lookup (`id: k.id`),
/// and read a record back with [keyBack]. A key that is not well-formed Unicode (a lone
/// surrogate) cannot be held by every backend; it is not made well-formed here.
({String id, String? legacyKey}) keyOf(String key) {
  final id = legacyId(key);
  return (id: id, legacyKey: id == key ? null : key);
}

/// The key a record was written for: its `legacyKey` when it has one, else its [id] - what a read
/// answers (`legacyKey ?? id`).
String keyBack(String id, Object? legacyKey) => legacyKey is String ? legacyKey : id;
