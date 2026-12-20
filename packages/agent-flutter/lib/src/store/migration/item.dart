// One record of the old database, planned: what it becomes in the new store, how to write it, and
// how to read it back to compare.

import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_store/ports.dart';

import '../port_util.dart';
import 'canonical.dart';

/// Where a record went.
enum Where {
  /// The ports hold it as what it is.
  migrated,

  /// The ports have no place for it: held whole in the settings port (`kv`), `sembast.<store>`.
  carried,

  /// Left in the old database only (said in the notes).
  kept,
}

/// A row of the new store, named: what an old record became there, and so what is to go when the
/// old record goes. [kind] is the port (`chats`, `session`, `runs`, `lessons`, `skills`, `memory`,
/// `files`, `kv`, `vectors`); [a] is its id, or the namespace of a `kv` / `files` row, whose key
/// / path is [b].
class Target {
  const Target(this.kind, this.a, [this.b]);

  final String kind;
  final String a;
  final String? b;

  /// What the rows of one port (and namespace) are called when they are counted together.
  String get group => kind == 'kv' || kind == 'files' ? '$kind:$a' : kind;

  String encode() => jsonEncode([kind, a, ?b]);

  static Target decode(String s) {
    final l = jsonDecode(s) as List;
    return Target(l[0] as String, l[1] as String, l.length > 2 ? l[2] as String : null);
  }
}

/// A piece of a record the new store holds in one place (a chat with its messages, a file's
/// entry, a setting): its [digest] as the old record says it should be, how to [apply] it
/// (idempotent: writing it again changes nothing), and how to [read] it back as a digest (null:
/// not there).
class Part {
  Part({required this.digest, required this.apply, required this.read, this.target});

  /// The row this piece is (null: it is not a row of its own, the vectors' model).
  final Target? target;

  final BigInt digest;
  final Future<void> Function() apply;
  final Future<BigInt?> Function() read;
}

/// A record of the old database as the migration plans it.
class Item {
  Item(this.where, this.parts, {this.notes = const [], this.bytes = 0});

  /// A record that stays in the old database, [note] says why.
  Item.kept(String note) : this(Where.kept, const [], notes: [note]);

  final Where where;
  final List<Part> parts;
  final List<String> notes;

  /// About how much the old record weighs: the migration saves its place at least every few
  /// megabytes.
  final int bytes;

  /// What the whole record is, as a number (the parts' digests together).
  BigInt get digest =>
      parts.length == 1 ? parts.single.digest : digestOf([for (final p in parts) '${p.digest}']);

  Future<void> apply() async {
    for (final p in parts) {
      await p.apply();
    }
  }

  /// The record as the new store reads it back (null: not all there).
  Future<BigInt?> read() async {
    final back = <BigInt>[];
    for (final p in parts) {
      final d = await p.read();
      if (d == null) return null;
      back.add(d);
    }
    return back.length == 1 ? back.single : digestOf([for (final d in back) '$d']);
  }
}

/// The namespace the records of [store] that the ports have no place for are carried in.
String carryNamespace(String store) {
  final encoded = StringBuffer();
  for (final c in store.runes) {
    if (c < 0x20 || c == 0x7f || c == 0x25 || c == 0x3a) {
      encoded.write('%${c.toRadixString(16).toUpperCase().padLeft(2, '0')}');
    } else {
      encoded.writeCharCode(c);
    }
  }
  final name = 'sembast.$encoded';
  if (name.runes.length <= 256) return name;
  // The namespace is at most 256 characters: a cut, and a hash of the whole name.
  final hash = sha256.convert(utf8.encode(store)).toString().substring(0, 16);
  return '${String.fromCharCodes(name.runes.take(256 - 18))}%~$hash';
}

/// A key of an old store as the key of a carried record: its kind, then the key itself - a text
/// key and a number key never meet, and nothing is said of a record by where it sorts.
String carryKey(Object key, {String kind = 'value'}) =>
    '$kind:${key is String
        ? 's:$key'
        : key is int
        ? 'i:$key'
        : 'x:$key'}';

/// A `kv` put of [json] at [key] of [ns] that reads back: `kv.put` / `kv.get`. [key] goes through
/// the key rule like every other key of every store.
Part kvPart(StorageBackend backend, String ns, String key, Object? json) {
  final k = keyOf(key);
  return Part(
    target: Target('kv', ns, k.id),
    digest: digestOf({'ns': ns, 'id': k.id, 'legacyKey': k.legacyKey, 'json': json}),
    apply: () async {
      await backend.call('kv.put', {
        'ns': ns,
        'key': k.id,
        'json': json,
        'legacyKey': ?k.legacyKey,
      });
    },
    read: () async {
      final row = answerObject(await backend.call('kv.get', {'ns': ns, 'key': k.id}));
      if (row == null) return null;
      return digestOf({
        'ns': ns,
        'id': row['key'],
        'legacyKey': row['legacyKey'],
        'json': row['json'],
      });
    },
  );
}

/// A record the ports have no place for, held whole: nothing is dropped.
Item carryWhole(StorageBackend backend, String store, Object key, Object? value, String why) =>
    Item(
      Where.carried,
      [kvPart(backend, carryNamespace(store), carryKey(key), plain(value))],
      notes: [why],
    );

/// The fields of a record the ports have no place for (a chat's unknown field, a file's time),
/// held beside the record: `leftover:<key>` in `sembast.<store>`.
Part leftoverPart(StorageBackend backend, String store, String key, Map<String, Object?> rest) =>
    kvPart(backend, carryNamespace(store), carryKey(key, kind: 'leftover'), rest);
