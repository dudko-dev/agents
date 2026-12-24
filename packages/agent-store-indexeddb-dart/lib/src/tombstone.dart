// What a tombstone holds (spec/model.schema.json `x-tombstone`): its key, `change_seq`,
// `updated_at` and `deleted_at`. Every other column is empty. The delete blanks them in its own
// transaction (core.dart), `tombstones.scrub` the rows deleted before (ops_search.dart).
import 'dart:typed_data';

import 'tables.dart';

/// The synced tables, whose rows are tombstoned: in the order the scrub walks them.
const List<String> synced = [
  'chats',
  'messages',
  'runs',
  'files',
  'skills',
  'lessons',
  'memory_facts',
  'kv',
];

/// The columns a tombstone of [name] empties, as a row of the store holds them.
Row _empty(String name) => switch (name) {
  'chats' => {
    'title': '',
    'created_at': 0,
    'content_at': 0,
    'usage_json': null,
    'source': null,
    'legacy_key': null,
  },
  'messages' => {'ord': 0.0, 'json': 'null', 'legacy_key': null},
  'runs' => {
    'session_id': null,
    'status': '',
    'resumable': 0,
    'snapshot_json': 'null',
    'legacy_key': null,
  },
  'files' => {
    'size': 0,
    'mime': null,
    'encoding': 'utf8',
    'sha256': null,
    'inline': Uint8List(0),
    'legacy_key': null,
  },
  'skills' || 'lessons' || 'memory_facts' || 'kv' => {'json': 'null', 'legacy_key': null},
  _ => throw ArgumentError.value(name, 'name', 'not a synced table'),
};

/// The tombstone [row] of [name] with nothing but what a tombstone keeps. Refuses a live row: this
/// is the only place a row is blanked, so nothing can blank one.
Row blanked(String name, Row row) {
  if (row['deleted_at'] == null) throw StateError('$name: a live row is never blanked');
  return {...row, ..._empty(name)};
}

/// Whether the row already holds what [blanked] would give it.
bool isBlank(String name, Row row) => _empty(name).entries.every((e) {
  final empty = e.value;
  final has = row[e.key];
  return empty is Uint8List ? has is Uint8List && has.isEmpty : has == empty;
});
