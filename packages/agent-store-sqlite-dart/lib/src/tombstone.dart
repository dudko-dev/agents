// What a tombstone holds (spec/model.schema.json `x-tombstone`): its key (and `legacy_key`, the
// same key as the old store spelled it), `change_seq`, `updated_at` and `deleted_at`. Every other
// column is empty. The delete blanks them in its own
// statement (core.dart), `tombstones.scrub` the rows deleted before (ops_search.dart).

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

const Map<String, String> _record = {'json': "'null'"};

/// The columns a tombstone of each table empties, with the empty value as SQL writes it (a value
/// bound for the empty bytes would not do: an empty list can bind as NULL).
const Map<String, Map<String, String>> _empty = {
  'chats': {
    'title': "''",
    'created_at': '0',
    'content_at': '0',
    'usage_json': 'NULL',
    'source': 'NULL',
  },
  'messages': {'ord': '0', 'json': "'null'"},
  'runs': {'session_id': 'NULL', 'status': "''", 'resumable': '0', 'snapshot_json': "'null'"},
  'files': {
    'size': '0',
    'mime': 'NULL',
    'encoding': "'utf8'",
    'sha256': 'NULL',
    'inline': "x''",
  },
  'skills': _record,
  'lessons': _record,
  'memory_facts': _record,
  'kv': _record,
};

/// The assignments of an `UPDATE` that blanks a row of [table]. Only for a row that is, or in the
/// same statement becomes, a tombstone.
String blankSet(String table) =>
    [for (final e in _empty[table]!.entries) '${e.key} = ${e.value}'].join(', ');

/// The condition of a row of [table] that holds something a blank one would not.
String holdsSomething(String table) =>
    [for (final e in _empty[table]!.entries) '${e.key} IS NOT ${e.value}'].join(' OR ');
