// The derived data (the search index, the vectors), the progress of a move from an older store,
// and the collector of tombstones.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent_store/ports.dart';

import 'core.dart';
import 'keys.dart';
import 'tables.dart';

final class SearchOps extends OpGroup {
  SearchOps(super.c);

  @override
  Map<String, Op> get ops => {
    'search.docs': Op.read(['search_docs'], _docs),
    'search.chunks': Op.read(['search_chunks'], _chunks),
    'vectors.model': Op.read(['owner_state'], _model),
    'vectors.list': Op.read(['vectors', 'owner_state'], _vectorsList),
    'importState.get': Op.read(['import_state'], _importGet),
    'search.putDoc': Op.write(['search_docs', 'search_chunks'], _putDoc),
    'search.deleteDoc': Op.write(['search_docs', 'search_chunks'], _deleteDoc),
    'vectors.setModel': Op.write(['vectors'], _setModel),
    'vectors.put': Op.write(['vectors'], _vectorsPut),
    'vectors.keep': Op.write(['vectors'], _vectorsKeep),
    'vectors.clear': Op.write(['vectors'], _vectorsClear),
    'importState.set': Op.write(['import_state'], _importSet),
    'tombstones.purge': Op.write(synced, _purge),
  };

  static final TableDef _docsT = table('search_docs');
  static final TableDef _chunksT = table('search_chunks');
  static final TableDef _vectors = table('vectors');
  static final TableDef _state = table('owner_state');
  static final TableDef _import = table('import_state');

  // ---- the search index

  /// Removes a document and its chunks; whether the document was there.
  Future<bool> _dropDoc(Tx tx, String owner, String key) async {
    final had = await tx.get(_docsT, [owner, key]) != null;
    final chunks = await tx.count(_chunksT, lower: [owner, key], upper: [owner, key, top]);
    tx.tick(chunks);
    await tx.delPrefix(_chunksT, [owner, key]);
    if (had) {
      tx.tick();
      await tx.del(_docsT, [owner, key]);
    }
    return had;
  }

  Future<Object?> _putDoc(Tx tx, Map<String, Object?> a, String owner) async {
    final key = a['key']! as String;
    await _dropDoc(tx, owner, key);
    tx.tick();
    await tx.put(_docsT, {'owner_id': owner, 'key': key, 'kind': a['kind'], 'stamp': a['stamp']});
    final chunks = a['chunks']! as List<Object?>;
    for (var n = 0; n < chunks.length; n++) {
      final ch = chunks[n]! as Map<String, Object?>;
      tx.tick();
      await tx.put(_chunksT, {
        'owner_id': owner,
        'doc': key,
        'n': n,
        'text': ch['text'],
        'terms': ch['terms'],
        'text_hash': ch['textHash'],
      });
    }
    return {'chunks': chunks.length};
  }

  Future<Object?> _deleteDoc(Tx tx, Map<String, Object?> a, String owner) async => {
    'deleted': await _dropDoc(tx, owner, a['key']! as String),
  };

  Future<Object?> _docs(Tx tx, Map<String, Object?> a, String owner) => c.page(
    tx,
    'search.docs',
    a,
    owner,
    types: 's',
    t: _docsT,
    lower: [owner],
    upper: [owner, top],
    seek: (after) => [owner, after[0]],
    item: (r) => {'key': r['key'], 'kind': r['kind'], 'stamp': r['stamp']},
    keyOf: (r) => [r['key']!],
  );

  Future<Object?> _chunks(Tx tx, Map<String, Object?> a, String owner) {
    final doc = a['doc'] as String?;
    return c.page(
      tx,
      'search.chunks',
      a,
      owner,
      types: 'sn',
      t: _chunksT,
      lower: [owner, ?doc],
      upper: [owner, ?doc, top],
      seek: (after) => [owner, after[0], after[1]],
      item: (r) => {
        'doc': r['doc'],
        'n': r['n'],
        'text': r['text'],
        'terms': r['terms'],
        'textHash': r['text_hash'],
      },
      keyOf: (r) => [r['doc']!, r['n']!],
    );
  }

  // ---- vectors

  Future<String?> _current(Tx tx, String owner) async =>
      (await tx.get(_state, [owner]))?['vectors_model'] as String?;

  Future<Object?> _model(Tx tx, Map<String, Object?> a, String owner) async => {
    'model': await _current(tx, owner),
  };

  Future<Object?> _setModel(Tx tx, Map<String, Object?> a, String owner) async {
    final model = a['model']! as String;
    if (await _current(tx, owner) == model) return {'model': model, 'cleared': 0};
    final had = await tx.count(_vectors, lower: [owner], upper: [owner, top]);
    tx.tick(had);
    await tx.delPrefix(_vectors, [owner]);
    // Only the model: the owner's counter is the counter of the synced rows.
    final row = await tx.get(_state, [owner]);
    await tx.put(_state, {
      'owner_id': owner,
      'change_seq': (row?['change_seq'] as int?) ?? 0,
      'vectors_model': model,
    });
    return {'model': model, 'cleared': had};
  }

  Future<Object?> _vectorsPut(Tx tx, Map<String, Object?> a, String owner) async {
    final model = a['model']! as String;
    final current = await _current(tx, owner);
    if (current != model) {
      throw StorageError(
        StorageErrorCode.modelMismatch,
        'the current model is $current, not $model',
      );
    }
    final items = [for (final i in a['items']! as List<Object?>) i! as Map<String, Object?>];
    final bytes = <Uint8List>[];
    for (final it in items) {
      final Uint8List vec;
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
      await tx.put(_vectors, {
        'owner_id': owner,
        'model': model,
        'text_hash': items[i]['textHash'],
        'dim': asInt(items[i]['dim']),
        'vec': bytes[i],
      });
    }
    return {'count': items.length};
  }

  Future<Object?> _vectorsList(Tx tx, Map<String, Object?> a, String owner) async {
    final model = await _current(tx, owner);
    return c.page(
      tx,
      'vectors.list',
      a,
      owner,
      types: 's',
      t: _vectors,
      // No current model: no vectors (the range [top, top) holds nothing).
      lower: model == null ? [owner, top] : [owner, model],
      upper: model == null ? [owner, top] : [owner, model, top],
      seek: (after) => model == null ? [owner, top] : [owner, model, after[0]],
      item: (r) => {
        'textHash': r['text_hash'],
        'dim': r['dim'],
        'vec': base64Encode(r['vec']! as List<int>),
      },
      keyOf: (r) => [r['text_hash']!],
    );
  }

  Future<Object?> _vectorsKeep(Tx tx, Map<String, Object?> a, String owner) async {
    final keep = {for (final h in a['hashes']! as List<Object?>) h! as String};
    final drop = [
      for (final r in await tx.prefixRows(_vectors, [owner]))
        if (!keep.contains(r['text_hash'])) (r['model']! as String, r['text_hash']! as String),
    ];
    for (final v in drop) {
      tx.tick();
      await tx.del(_vectors, [owner, v.$1, v.$2]);
    }
    return {'removed': drop.length};
  }

  Future<Object?> _vectorsClear(Tx tx, Map<String, Object?> a, String owner) async {
    final n = await tx.count(_vectors, lower: [owner], upper: [owner, top]);
    tx.tick(n);
    await tx.delPrefix(_vectors, [owner]);
    return {'removed': n};
  }

  // ---- housekeeping

  Future<Object?> _importGet(Tx tx, Map<String, Object?> a, String owner) async {
    final r = await tx.get(_import, [a['store']! as String]);
    return r == null
        ? null
        : {'store': r['store'], 'lastKey': r['last_key'], 'done': r['done'] == 1};
  }

  Future<Object?> _importSet(Tx tx, Map<String, Object?> a, String owner) async {
    tx.tick();
    await tx.put(_import, {
      'store': a['store'],
      'last_key': a['lastKey'],
      'done': a['done'] == true ? 1 : 0,
    });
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

  Future<Object?> _purge(Tx tx, Map<String, Object?> a, String owner) async {
    final before = a['before']! as num;
    var removed = 0;
    for (final name in synced) {
      final t = table(name);
      final gone = await tx.prefixRows(t, [
        owner,
      ], where: (r) => r['deleted_at'] != null && (r['deleted_at']! as num) < before);
      tx.tick(gone.length);
      for (final r in gone) {
        await tx.del(t, [for (final k in t.pk) r[k]!]);
      }
      removed += gone.length;
    }
    return {'removed': removed};
  }
}
