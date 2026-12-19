// The tables as the model shows their rows (spec/model.schema.json): which column holds which
// field, how its value is read and written. `conformance.dump` and `conformance.load` use them; a
// test holds them to the model's own `x-column` names and to the database's real columns.

/// How a column's value goes between the database and the JSON of a row.
enum ColType { text, integer, real, boolean, json, base64 }

final class Col {
  const Col(this.sql, this.key, this.type, {this.nullable = true});

  final String sql;
  final String key;
  final ColType type;

  /// False for a column that is NOT NULL: a JSON `null` there is the text `null`.
  final bool nullable;
}

final class TableDef {
  const TableDef(this.name, this.cols, this.order, {this.byOwner = true, this.physical = true});

  final String name;
  final List<Col> cols;

  /// The primary key's columns, in order: what a dump sorts by.
  final List<String> order;

  /// Whether rows have an `owner_id`.
  final bool byOwner;

  /// False for a table that is files, not rows (`blob_parts`).
  final bool physical;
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

/// Every table the dump shows, in the order the contract lists them (`meta` is last, apart).
const List<TableDef> tableDefs = [
  TableDef(
    'chats',
    [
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
    ['owner_id', 'id'],
  ),
  TableDef(
    'messages',
    [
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
    ['owner_id', 'chat_id', 'msg_id'],
  ),
  TableDef(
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
    [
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
    ['owner_id', 'run_id'],
  ),
  TableDef(
    'run_journal',
    [
      _o,
      Col('run_id', 'runId', ColType.text),
      Col('entry_id', 'entryId', ColType.text),
      Col('n', 'n', ColType.integer),
      Col('json', 'json', ColType.json, nullable: false),
    ],
    ['owner_id', 'run_id', 'entry_id'],
  ),
  TableDef(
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
    [
      _o,
      Col('sha256', 'sha256', ColType.text),
      Col('size', 'size', ColType.integer),
      Col('complete', 'complete', ColType.boolean),
      Col('created_at', 'createdAt', ColType.integer),
      Col('last_touched', 'lastTouched', ColType.integer),
    ],
    ['owner_id', 'sha256'],
  ),
  // The parts of blobs are files: the table exists in the model and in the dump, not in SQLite.
  TableDef(
    'blob_parts',
    [
      _o,
      Col('sha256', 'sha256', ColType.text),
      Col('idx', 'idx', ColType.integer),
      Col('data', 'data', ColType.base64),
    ],
    ['owner_id', 'sha256', 'idx'],
    physical: false,
  ),
  TableDef(
    'blob_refs',
    [
      _o,
      Col('sha256', 'sha256', ColType.text),
      Col('ref_kind', 'refKind', ColType.text),
      Col('ref_id', 'refId', ColType.text),
    ],
    ['owner_id', 'sha256', 'ref_kind', 'ref_id'],
  ),
  TableDef('skills', _record, ['owner_id', 'id']),
  TableDef('lessons', _record, ['owner_id', 'id']),
  TableDef('memory_facts', _record, ['owner_id', 'id']),
  TableDef(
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
  TableDef(
    'search_docs',
    [
      _o,
      Col('key', 'key', ColType.text),
      Col('kind', 'kind', ColType.text),
      Col('stamp', 'stamp', ColType.text),
    ],
    ['owner_id', 'key'],
  ),
  TableDef(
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
  TableDef(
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
  TableDef(
    'owner_state',
    [
      _o,
      Col('change_seq', 'changeSeq', ColType.integer),
      Col('vectors_model', 'vectorsModel', ColType.text),
    ],
    ['owner_id'],
  ),
  TableDef(
    'import_state',
    [
      Col('store', 'store', ColType.text),
      Col('last_key', 'lastKey', ColType.text),
      Col('done', 'done', ColType.boolean),
    ],
    ['store'],
    byOwner: false,
  ),
  TableDef(
    'meta',
    [Col('key', 'key', ColType.text), Col('value', 'value', ColType.text)],
    ['key'],
    byOwner: false,
  ),
];
