// The object stores (schema version 1): the tables of the model (spec/model.schema.json), one
// object store each, with the same column names as the SQL backends (`x-column`), so a row means
// the same here as there and `conformance.dump` / `load` map one to the other.
//
// A row is a flat JS object: text and JSON as strings (JSON as its text, exactly as the SQL
// backends hold it), integers and reals as numbers, booleans as 0 / 1, bytes as a `Uint8Array`.
// What IndexedDB orders by is not in the columns: it is computed here and kept in properties that
// start with `_` (and are not columns):
//
//   _pk       the primary key, an array of the key columns (strings remapped by `ck`, so that the
//             order is the contract's code-point order);
//   _i_<name> the key of a secondary index, an array. A row that is not in the index (a tombstone
//             in a list of live rows) has no such property, so the index does not hold it.
//
// A descending number is stored negated (`0 - n`, never `-n`: that is -0 for 0) and read forward.
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'keys.dart';

/// How a column's value goes between a row of the store, and the JSON of a row in the model.
enum ColType { text, integer, real, boolean, json, base64 }

final class Col {
  const Col(this.sql, this.key, this.type, {this.nullable = true});

  final String sql;
  final String key;
  final ColType type;

  /// False for a column that is NOT NULL: a JSON `null` there is the text `null`.
  final bool nullable;
}

/// A row in the engine: the columns by their SQL names, in Dart types (`String`, `int`, `double`,
/// `Uint8List`, null; a boolean is 0 / 1).
typedef Row = Map<String, Object?>;

/// A secondary index: [key] is the parts of the row's key in it (strings are remapped later), or
/// null for a row the index does not hold.
final class IndexDef {
  const IndexDef(this.name, this.key);

  final String name;
  final List<Object>? Function(Row r) key;

  String get property => '_i_$name';
}

final class TableDef {
  const TableDef(
    this.name,
    this.cols,
    this.pk, {
    this.byOwner = true,
    this.indexes = const [],
    this.hidden = const [],
  });

  final String name;
  final List<Col> cols;

  /// The primary key's columns, in order: what a dump sorts by.
  final List<String> pk;

  /// Whether rows have an `owner_id`.
  final bool byOwner;

  final List<IndexDef> indexes;

  /// Columns of the store that are not the model's (not in a dump): what the engine keeps for
  /// itself.
  final List<Col> hidden;

  Iterable<Col> get stored => [...cols, ...hidden];

  IndexDef index(String name) => indexes.firstWhere((i) => i.name == name);
}

const _o = Col('owner_id', 'ownerId', ColType.text);
const _seq = Col('change_seq', 'changeSeq', ColType.integer);
const _upd = Col('updated_at', 'updatedAt', ColType.integer);
const _del = Col('deleted_at', 'deletedAt', ColType.integer);
const _legacy = Col('legacy_key', 'legacyKey', ColType.text);

const List<Col> _record = [
  _o,
  Col('id', 'id', ColType.text),
  Col('json', 'json', ColType.json, nullable: false),
  _legacy,
  _seq,
  _upd,
  _del,
];

bool _live(Row r) => r['deleted_at'] == null;

/// `0 - n`: the number that sorts the other way (and is never -0).
num _desc(Object? n) => 0 - (n! as num);

/// Every table, in the order the contract lists them (`meta` is last, apart).
final List<TableDef> tableDefs = [
  TableDef(
    'chats',
    const [
      _o,
      Col('id', 'id', ColType.text),
      Col('title', 'title', ColType.text),
      Col('created_at', 'createdAt', ColType.integer),
      Col('content_at', 'contentAt', ColType.integer),
      Col('usage_json', 'usage', ColType.json),
      Col('source', 'source', ColType.text),
      _legacy,
      _seq,
      _upd,
      _del,
    ],
    const ['owner_id', 'id'],
    indexes: [
      // The list: newest content first, then newest created, then the id; live chats only.
      IndexDef(
        'recent',
        (r) => _live(r)
            ? [r['owner_id']!, _desc(r['content_at']), _desc(r['created_at']), r['id']!]
            : null,
      ),
    ],
  ),
  TableDef(
    'messages',
    const [
      _o,
      Col('chat_id', 'chatId', ColType.text),
      Col('msg_id', 'msgId', ColType.text),
      Col('ord', 'ord', ColType.real),
      Col('json', 'json', ColType.json, nullable: false),
      _legacy,
      _seq,
      _upd,
      _del,
    ],
    const ['owner_id', 'chat_id', 'msg_id'],
    indexes: [
      IndexDef(
        'order',
        (r) => _live(r) ? [r['owner_id']!, r['chat_id']!, r['ord']!, r['msg_id']!] : null,
      ),
    ],
  ),
  const TableDef(
    'session_messages',
    [
      _o,
      Col('session_id', 'sessionId', ColType.text),
      Col('seq', 'seq', ColType.integer),
      Col('json', 'json', ColType.json, nullable: false),
    ],
    ['owner_id', 'session_id', 'seq'],
  ),
  TableDef(
    'runs',
    const [
      _o,
      Col('run_id', 'runId', ColType.text),
      Col('session_id', 'sessionId', ColType.text),
      Col('status', 'status', ColType.text),
      Col('resumable', 'resumable', ColType.boolean),
      Col('snapshot_json', 'snapshot', ColType.json, nullable: false),
      _legacy,
      _seq,
      _upd,
      _del,
    ],
    const ['owner_id', 'run_id'],
    indexes: [
      // The runs that can be resumed, newest first (live ones only), and the same by session.
      IndexDef(
        'resumable',
        (r) => _live(r) && r['resumable'] == 1
            ? [r['owner_id']!, _desc(r['updated_at']), r['run_id']!]
            : null,
      ),
      IndexDef(
        'bysession',
        (r) => _live(r) && r['resumable'] == 1 && r['session_id'] != null
            ? [r['owner_id']!, r['session_id']!, _desc(r['updated_at']), r['run_id']!]
            : null,
      ),
    ],
  ),
  TableDef(
    'run_journal',
    const [
      _o,
      Col('run_id', 'runId', ColType.text),
      Col('entry_id', 'entryId', ColType.text),
      Col('n', 'n', ColType.integer),
      Col('json', 'json', ColType.json, nullable: false),
    ],
    const ['owner_id', 'run_id', 'entry_id'],
    indexes: [
      IndexDef('n', (r) => [r['owner_id']!, r['run_id']!, r['n']!]),
    ],
  ),
  const TableDef(
    'files',
    [
      _o,
      Col('ns', 'ns', ColType.text),
      Col('path', 'path', ColType.text),
      Col('size', 'size', ColType.integer),
      Col('mime', 'mime', ColType.text),
      Col('encoding', 'encoding', ColType.text),
      Col('sha256', 'sha256', ColType.text),
      Col('inline', 'inline', ColType.base64),
      _legacy,
      _seq,
      _upd,
      _del,
    ],
    ['owner_id', 'ns', 'path'],
  ),
  TableDef(
    'blobs',
    const [
      _o,
      Col('sha256', 'sha256', ColType.text),
      Col('size', 'size', ColType.integer),
      Col('complete', 'complete', ColType.boolean),
      Col('created_at', 'createdAt', ColType.integer),
      Col('last_touched', 'lastTouched', ColType.integer),
    ],
    const ['owner_id', 'sha256'],
    indexes: [
      // For the collector: what has not been touched since a time.
      IndexDef('touched', (r) => [r['owner_id']!, r['last_touched']!]),
    ],
    // The lengths of the parts of a complete blob (a JSON list), written by the commit that made
    // the set whole: what tells a blob whose parts are all there from one that lost some, and
    // where a range read starts, without reading the bytes.
    hidden: const [Col('_lens', 'lens', ColType.json)],
  ),
  const TableDef(
    'blob_parts',
    [
      _o,
      Col('sha256', 'sha256', ColType.text),
      Col('idx', 'idx', ColType.integer),
      Col('data', 'data', ColType.base64),
    ],
    ['owner_id', 'sha256', 'idx'],
  ),
  TableDef(
    'blob_refs',
    const [
      _o,
      Col('sha256', 'sha256', ColType.text),
      Col('ref_kind', 'refKind', ColType.text),
      Col('ref_id', 'refId', ColType.text),
    ],
    const ['owner_id', 'sha256', 'ref_kind', 'ref_id'],
    indexes: [
      // What a holder (a message, a file) references, by hash.
      IndexDef('holder', (r) => [r['owner_id']!, r['ref_kind']!, r['ref_id']!, r['sha256']!]),
    ],
  ),
  const TableDef('skills', _record, ['owner_id', 'id']),
  const TableDef('lessons', _record, ['owner_id', 'id']),
  const TableDef('memory_facts', _record, ['owner_id', 'id']),
  const TableDef(
    'kv',
    [
      _o,
      Col('ns', 'ns', ColType.text),
      Col('key', 'key', ColType.text),
      Col('json', 'json', ColType.json, nullable: false),
      _legacy,
      _seq,
      _upd,
      _del,
    ],
    ['owner_id', 'ns', 'key'],
  ),
  const TableDef(
    'search_docs',
    [
      _o,
      Col('key', 'key', ColType.text),
      Col('kind', 'kind', ColType.text),
      Col('stamp', 'stamp', ColType.text),
    ],
    ['owner_id', 'key'],
  ),
  const TableDef(
    'search_chunks',
    [
      _o,
      Col('doc', 'doc', ColType.text),
      Col('n', 'n', ColType.integer),
      Col('text', 'text', ColType.text),
      Col('terms', 'terms', ColType.text),
      Col('text_hash', 'textHash', ColType.text),
    ],
    ['owner_id', 'doc', 'n'],
  ),
  const TableDef(
    'vectors',
    [
      _o,
      Col('model', 'model', ColType.text),
      Col('text_hash', 'textHash', ColType.text),
      Col('dim', 'dim', ColType.integer),
      Col('vec', 'vec', ColType.base64),
    ],
    ['owner_id', 'model', 'text_hash'],
  ),
  const TableDef(
    'owner_state',
    [
      _o,
      Col('change_seq', 'changeSeq', ColType.integer),
      Col('vectors_model', 'vectorsModel', ColType.text),
    ],
    ['owner_id'],
  ),
  const TableDef(
    'import_state',
    [
      Col('store', 'store', ColType.text),
      Col('last_key', 'lastKey', ColType.text),
      Col('done', 'done', ColType.boolean),
    ],
    ['store'],
    byOwner: false,
  ),
  const TableDef(
    'meta',
    [Col('key', 'key', ColType.text), Col('value', 'value', ColType.text)],
    ['key'],
    byOwner: false,
  ),
];

final Map<String, TableDef> tablesByName = {for (final t in tableDefs) t.name: t};

TableDef table(String name) => tablesByName[name]!;

/// The name of the property that holds a row's primary key.
const String pkProperty = '_pk';

/// A row of [t] as the JS object that is stored: its columns and the keys IndexedDB orders by.
JSObject rowToJs(TableDef t, Row r) {
  final o = JSObject();
  for (final c in t.stored) {
    final v = r[c.sql];
    if (v == null) continue;
    o.setProperty(c.sql.toJS, _colToJs(c, v));
  }
  o.setProperty(pkProperty.toJS, keyOfParts([for (final k in t.pk) r[k]!]));
  for (final ix in t.indexes) {
    final k = ix.key(r);
    if (k != null) o.setProperty(ix.property.toJS, keyOfParts(k));
  }
  return o;
}

JSAny _colToJs(Col c, Object v) => switch (c.type) {
  ColType.text || ColType.json => (v as String).toJS,
  ColType.integer || ColType.real || ColType.boolean => (v as num).toJS,
  ColType.base64 => (v as Uint8List).toJS,
};

/// The row [o] holds, in Dart types.
Row rowFromJs(TableDef t, JSAny o) {
  final obj = o as JSObject;
  final r = <String, Object?>{};
  for (final c in t.stored) {
    final v = obj.getProperty<JSAny?>(c.sql.toJS);
    r[c.sql] = v.isUndefinedOrNull ? null : _colFromJs(c, v!);
  }
  return r;
}

Object _colFromJs(Col c, JSAny v) => switch (c.type) {
  ColType.text || ColType.json => (v as JSString).toDart,
  ColType.integer || ColType.boolean => (v as JSNumber).toDartDouble.toInt(),
  ColType.real => (v as JSNumber).toDartDouble,
  ColType.base64 => (v as JSUint8Array).toDart,
};

/// A row of [t] as the model's JSON (what `conformance.dump` shows).
Map<String, Object?> rowToModel(TableDef t, Row r) => {
  for (final c in t.cols) c.key: _toModel(c, r[c.sql]),
};

Object? _toModel(Col c, Object? v) {
  if (v == null) return null;
  return switch (c.type) {
    ColType.json => jsonDecode(v as String),
    ColType.boolean => v == 1,
    ColType.base64 => base64Encode(v as List<int>),
    ColType.real => (v as num).toDouble(),
    _ => v,
  };
}

/// A row of the model's JSON as a row of [t]; its hidden columns are not in it.
Row rowFromModel(TableDef t, Map<String, Object?> json) => {
  for (final c in t.cols) c.sql: _fromModel(c, json[c.key]),
};

Object? _fromModel(Col c, Object? v) {
  if (v == null && c.nullable) return null;
  return switch (c.type) {
    ColType.json => jsonEncode(v),
    ColType.boolean => (v as bool) ? 1 : 0,
    ColType.base64 => Uint8List.fromList(base64Decode(v as String)),
    ColType.real => (v as num).toDouble(),
    ColType.integer => (v as num).toInt(),
    _ => v,
  };
}
