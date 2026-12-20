// The derived data (the search index, the vectors), the progress of a move from an older store,
// and the collector of tombstones.
import 'dart:convert';

import 'package:dudko_agent_store/ports.dart';

import 'core.dart';

final class SearchOps extends OpGroup {
  SearchOps(super.c);

  @override
  Map<String, ReadOp> get reads => {
    'search.docs': _docs,
    'search.chunks': _chunks,
    'vectors.model': _model,
    'vectors.list': _vectorsList,
    'importState.get': _importGet,
  };

  @override
  Map<String, WriteOp> get writes => {
    'search.putDoc': _putDoc,
    'search.deleteDoc': _deleteDoc,
    'vectors.setModel': _setModel,
    'vectors.put': _vectorsPut,
    'vectors.keep': _vectorsKeep,
    'vectors.clear': _vectorsClear,
    'importState.set': _importSet,
    'tombstones.purge': _purge,
  };

  // ---- the search index

  /// Removes a document and its chunks; whether the document was there.
  bool _dropDoc(Tx tx, String owner, String key) {
    final had =
        c.one('SELECT 1 FROM search_docs WHERE owner_id = ? AND key = ?', [owner, key]) != null;
    final chunks = c.q('SELECT n FROM search_chunks WHERE owner_id = ? AND doc = ?', [owner, key]);
    tx.tick(chunks.length);
    c.x('DELETE FROM search_chunks WHERE owner_id = ? AND doc = ?', [owner, key]);
    if (had) {
      tx.tick();
      c.x('DELETE FROM search_docs WHERE owner_id = ? AND key = ?', [owner, key]);
    }
    return had;
  }

  Object? _putDoc(Tx tx, Map<String, Object?> a, String owner) {
    final key = a['key']! as String;
    _dropDoc(tx, owner, key);
    tx.tick();
    c.x('INSERT INTO search_docs (owner_id, key, kind, stamp) VALUES (?, ?, ?, ?)', [
      owner,
      key,
      a['kind'],
      a['stamp'],
    ]);
    final chunks = a['chunks']! as List<Object?>;
    for (var n = 0; n < chunks.length; n++) {
      final ch = chunks[n]! as Map<String, Object?>;
      tx.tick();
      c.x(
        'INSERT INTO search_chunks (owner_id, doc, n, text, terms, text_hash) '
        'VALUES (?, ?, ?, ?, ?, ?)',
        [owner, key, n, ch['text'], ch['terms'], ch['textHash']],
      );
    }
    return {'chunks': chunks.length};
  }

  Object? _deleteDoc(Tx tx, Map<String, Object?> a, String owner) => {
    'deleted': _dropDoc(tx, owner, a['key']! as String),
  };

  Object? _docs(Map<String, Object?> a, String owner) => c.page(
    'search.docs',
    a,
    owner,
    types: 's',
    keyCols: ['key'],
    select: 'SELECT key, kind, stamp FROM search_docs WHERE owner_id = ?',
    params: [owner],
    item: (r) => {'key': r['key'], 'kind': r['kind'], 'stamp': r['stamp']},
    keyOf: (r) => [r['key']! as Object],
  );

  Object? _chunks(Map<String, Object?> a, String owner) {
    final doc = a['doc'];
    return c.page(
      'search.chunks',
      a,
      owner,
      types: 'sn',
      keyCols: ['doc', 'n'],
      select:
          'SELECT doc, n, text, terms, text_hash FROM search_chunks WHERE owner_id = ?'
          '${doc == null ? '' : ' AND doc = ?'}',
      params: [owner, ?doc],
      item: (r) => {
        'doc': r['doc'],
        'n': r['n'],
        'text': r['text'],
        'terms': r['terms'],
        'textHash': r['text_hash'],
      },
      keyOf: (r) => [r['doc']! as Object, r['n']! as Object],
    );
  }

  // ---- vectors

  String? _current(String owner) =>
      c.one('SELECT vectors_model FROM owner_state WHERE owner_id = ?', [owner])?['vectors_model']
          as String?;

  Object? _model(Map<String, Object?> a, String owner) => {'model': _current(owner)};

  Object? _setModel(Tx tx, Map<String, Object?> a, String owner) {
    final model = a['model']! as String;
    if (_current(owner) == model) return {'model': model, 'cleared': 0};
    final had = c.q('SELECT 1 FROM vectors WHERE owner_id = ?', [owner]).length;
    tx.tick(had);
    c.x('DELETE FROM vectors WHERE owner_id = ?', [owner]);
    c.x(
      'INSERT INTO owner_state (owner_id, change_seq, vectors_model) VALUES (?, 0, ?) '
      'ON CONFLICT (owner_id) DO UPDATE SET vectors_model = excluded.vectors_model',
      [owner, model],
    );
    return {'model': model, 'cleared': had};
  }

  Object? _vectorsPut(Tx tx, Map<String, Object?> a, String owner) {
    final model = a['model']! as String;
    final current = _current(owner);
    if (current != model) {
      throw StorageError(
        StorageErrorCode.modelMismatch,
        'the current model is $current, not $model',
      );
    }
    final items = [for (final i in a['items']! as List<Object?>) i! as Map<String, Object?>];
    final bytes = <List<int>>[];
    for (final it in items) {
      final List<int> vec;
      try {
        vec = base64Decode(it['vec']! as String);
      } on FormatException {
        throw StorageError(StorageErrorCode.invalidArgument, 'vec is not base64');
      }
      if (vec.length != asInt(it['dim']) * 4) {
        throw StorageError(
          StorageErrorCode.invalidArgument,
          'vec of ${it['textHash']} is not ${it['dim']} float32 numbers',
        );
      }
      bytes.add(vec);
    }
    for (var i = 0; i < items.length; i++) {
      tx.tick();
      c.x(
        'INSERT OR REPLACE INTO vectors (owner_id, model, text_hash, dim, vec) '
        'VALUES (?, ?, ?, ?, ?)',
        [owner, model, items[i]['textHash'], items[i]['dim'], bytes[i]],
      );
    }
    return {'count': items.length};
  }

  Object? _vectorsList(Map<String, Object?> a, String owner) => c.page(
    'vectors.list',
    a,
    owner,
    types: 's',
    keyCols: ['text_hash'],
    select:
        'SELECT text_hash, dim, vec FROM vectors WHERE owner_id = ? AND model = '
        '(SELECT vectors_model FROM owner_state WHERE owner_id = ?)',
    params: [owner, owner],
    item: (r) => {
      'textHash': r['text_hash'],
      'dim': r['dim'],
      'vec': base64Encode(r['vec'] as List<int>),
    },
    keyOf: (r) => [r['text_hash']! as Object],
  );

  Object? _vectorsKeep(Tx tx, Map<String, Object?> a, String owner) {
    final keep = {for (final h in a['hashes']! as List<Object?>) h! as String};
    final drop = [
      for (final r in c.q('SELECT model, text_hash FROM vectors WHERE owner_id = ?', [owner]))
        if (!keep.contains(r['text_hash'])) (r['model']! as String, r['text_hash']! as String),
    ];
    for (final v in drop) {
      tx.tick();
      c.x('DELETE FROM vectors WHERE owner_id = ? AND model = ? AND text_hash = ?', [
        owner,
        v.$1,
        v.$2,
      ]);
    }
    return {'removed': drop.length};
  }

  Object? _vectorsClear(Tx tx, Map<String, Object?> a, String owner) {
    final n = c.q('SELECT 1 FROM vectors WHERE owner_id = ?', [owner]).length;
    tx.tick(n);
    c.x('DELETE FROM vectors WHERE owner_id = ?', [owner]);
    return {'removed': n};
  }

  // ---- housekeeping

  Object? _importGet(Map<String, Object?> a, String owner) {
    final r = c.one('SELECT store, last_key, done FROM import_state WHERE store = ?', [a['store']]);
    return r == null
        ? null
        : {'store': r['store'], 'lastKey': r['last_key'], 'done': r['done'] == 1};
  }

  Object? _importSet(Tx tx, Map<String, Object?> a, String owner) {
    tx.tick();
    c.x('INSERT OR REPLACE INTO import_state (store, last_key, done) VALUES (?, ?, ?)', [
      a['store'],
      a['lastKey'],
      a['done'] == true ? 1 : 0,
    ]);
    return {'store': a['store'], 'lastKey': a['lastKey'], 'done': a['done'] == true};
  }

  /// The synced tables, whose rows are tombstoned and later purged.
  static const List<String> synced = [
    'chats',
    'messages',
    'runs',
    'files',
    'skills',
    'lessons',
    'memory_facts',
    'kv',
  ];

  Object? _purge(Tx tx, Map<String, Object?> a, String owner) {
    var removed = 0;
    for (final table in synced) {
      final n =
          c.one(
                'SELECT COUNT(*) AS n FROM $table WHERE owner_id = ? AND deleted_at IS NOT NULL '
                'AND deleted_at < ?',
                [owner, a['before']],
              )!['n']
              as int;
      tx.tick(n);
      c.x('DELETE FROM $table WHERE owner_id = ? AND deleted_at IS NOT NULL AND deleted_at < ?', [
        owner,
        a['before'],
      ]);
      removed += n;
    }
    return {'removed': removed};
  }
}
