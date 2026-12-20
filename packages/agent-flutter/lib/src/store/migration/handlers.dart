// What each store of the old database becomes. A handler plans one record: where it goes in the
// ports, how to write it (idempotent), how to read it back to compare. It is pure on the record
// (the same key and value always plan the same), so the check, which plans every record again, is
// judging what the copy wrote - not what the copy decided at the time.
//
// Every key goes through `keyOf` (the contract's key rule, the one `PortChatStore`,
// `PortContextStore`, `PortSkillStore`, `PortRunStore` and `PortVfsStore` use): the id a migrated
// record has IS the id the live store gives the same key. A record the ports have no place for is
// carried whole in `kv` (`sembast.<store>`), a field of a record that has no place is carried
// beside it (`leftover:<key>`): nothing the old database held is dropped.

import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart' show RunSnapshot, mimeFromPath;
import 'package:dudko_agent_store/ports.dart';

import '../port_util.dart';
import 'canonical.dart';
import 'item.dart';
import 'message_ids.dart';

/// The names of the old stores the app's database holds, and where they go.
abstract final class Legacy {
  static const chats = 'chats';
  static const memory = 'memory';
  static const skills = 'skills';
  static const runs = 'runs';
  static const files = 'files';
  static const userSkills = 'user_skills';
  static const memoryFacts = 'memory_facts';
  static const modelListings = 'model_listings';
  static const searchVectors = 'search_vectors';

  /// sembast's main store (`StoreRef.main()`): `settings`, `model`, `consent`, `lastBackup`.
  static const main = '_main';

  /// The old stores the migration knows, in the order it moves them.
  static const known = [
    chats,
    memory,
    skills,
    runs,
    files,
    userSkills,
    memoryFacts,
    modelListings,
    searchVectors,
    main,
  ];

  /// The settings namespace the records of the old main store are moved to.
  static const mainNamespace = 'main';

  /// The settings namespace the old `model_listings` store is moved to.
  static const listingsNamespace = 'model_listings';
}

/// One old store's plan.
abstract class Handler {
  Handler(this.backend);

  final StorageBackend backend;

  /// The old store's name.
  String get store;

  /// Before the old store is read for its plan: what the plan needs to know of the new store (read
  /// only: nothing is written).
  Future<void> prepare() async {}

  /// Before the first record of a run.
  Future<void> begin() async {}

  /// The rows of the new store that this old store's records are (or may be) written to and that
  /// can be listed, apart from the ones a record's plan names: the migration owns them until it
  /// is complete.
  List<String> get groups => ['kv:${carryNamespace(store)}'];

  /// Whether the migration is to hold the rows of [group] to what this store's records make
  /// (false: it does not write them, so they are not its to remove).
  bool owns(String group) => true;

  /// Before the migration saves its place: write what [Item.apply] held back.
  Future<void> flush() async {}

  /// Before the check reads the new store.
  Future<void> prepareVerify() async {}

  /// The plan of one record.
  Item plan(Object key, Object? value);

  Item carry(Object key, Object? value, String why) => carryWhole(backend, store, key, value, why);
}

/// A number JSON holds that a time (`Millis`) can be: a whole number from 0.
int? _millis(Object? v) {
  if (v is int) return v >= 0 && v <= 8640000000000000 ? v : null;
  if (v is double && v.isFinite && v == v.truncateToDouble()) return _millis(v.toInt());
  return null;
}

/// What is said once of the fields a record has that the ports have no place for.
String _leftoverNote(Map<String, Object?> rest) =>
    'fields with no place in the ports are carried beside the record: '
    '${(rest.keys.toList()..sort()).join(', ')}';

/// The size of a record as JSON, near enough.
int _weigh(Object? v) => jsonEncode(v).length;

// ---------------------------------------------------------------------------------------------
// chats

class ChatsHandler extends Handler {
  ChatsHandler(super.backend);

  @override
  String get store => Legacy.chats;

  @override
  List<String> get groups => ['chats', ...super.groups];

  @override
  Item plan(Object key, Object? value) {
    if (key is! String) return carry(key, value, 'the key is not text');
    final raw = plain(value);
    if (raw is! Map<String, Object?>) return carry(key, value, 'the record is not a chat');
    final k = keyOf(key);
    final rest = {...raw};
    final notes = <String>[];

    // A field that is there and null is not a field that is missing: the ports have no null for
    // these, so the chat gets what a missing one gets, and the null is kept beside the chat.
    final nulls = <String>[];
    bool wasNull(String field) {
      if (rest.containsKey(field) && rest[field] == null) {
        rest.remove(field);
        nulls.add(field);
        return true;
      }
      return false;
    }

    String title = 'New chat';
    if (rest['title'] is String) {
      title = rest.remove('title') as String;
    } else {
      notes.add('no title: given "New chat" ($key)');
    }
    int takeMillis(String field) {
      final m = _millis(rest[field]);
      if (m != null) {
        rest.remove(field);
        return m;
      }
      notes.add('no usable $field: given 0 ($key)');
      return 0;
    }

    final createdAt = takeMillis('createdAt');
    final contentAt = takeMillis('updatedAt');
    Object? usage;
    if (rest['totalUsage'] is Map) {
      usage = rest.remove('totalUsage');
    } else {
      wasNull('totalUsage');
    }
    String? source;
    if (rest['source'] is String) {
      source = rest.remove('source') as String;
    } else {
      wasNull('source');
    }
    if (rest['id'] == key) rest.remove('id');

    // The messages, by the contract's rules for an old chat. The id a message is given when it has
    // none is made from the chat's own `id` field, as the reference reads an old chat; the key is
    // what a record with no id of its own has.
    final chatId = raw['id'] is String && (raw['id'] as String).isNotEmpty
        ? raw['id'] as String
        : key;
    final list = rest['messages'] is List ? rest.remove('messages') as List : const [];
    wasNull('messages');
    final skipped = <Object?>[];
    final ids = <String>[];
    final originals = <String?>[]; // the id as given, when it was text
    final bodies = <Map<String, Object?>>[];
    final places = <int>[]; // the message's place in the old list
    for (var i = 0; i < list.length; i++) {
      final m = list[i];
      if (m is! Map<String, Object?>) {
        skipped.add({'index': i, 'value': m});
        continue;
      }
      final given = m['id'];
      String id;
      String? original;
      if (given is String) {
        original = given;
        id = breaksIdRules(given) ? legacyId(given) : given;
      } else {
        id = generatedMessageId(chatId, i);
      }
      ids.add(id);
      originals.add(original);
      bodies.add(m);
      places.add(i);
    }
    final unique = uniqueMessageIds(ids);
    final idsLeft = <Object?>[];
    final rows = <Map<String, Object?>>[];
    var generated = 0, mapped = 0, repeated = 0;
    for (var n = 0; n < bodies.length; n++) {
      final id = unique[n];
      final original = originals[n];
      String? legacyKey;
      if (original == null) {
        generated++;
        // The id the message had (a number, say) is not text: it is kept beside the chat.
        final had = bodies[n]['id'];
        if (had != null) idsLeft.add({'index': places[n], 'id': had});
      } else {
        final broke = ids[n] != original;
        if (broke) mapped++;
        if (id != ids[n]) repeated++;
        // The row says the key it had only when its id is that key's encoding.
        if (broke && id == ids[n]) {
          legacyKey = original;
        } else if (id != original) {
          idsLeft.add({'index': places[n], 'id': original});
        }
      }
      rows.add({
        'msgId': id,
        'legacyKey': legacyKey,
        'json': {...bodies[n], 'id': id},
      });
    }
    if (generated > 0) notes.add('$generated messages had no id: given one ($key)');
    if (mapped > 0) notes.add('$mapped message ids had a control character or were empty ($key)');
    if (repeated > 0) notes.add('$repeated message ids were repeated: made different ($key)');
    if (skipped.isNotEmpty) notes.add('${skipped.length} messages were not objects, kept ($key)');
    if (skipped.isNotEmpty) rest['@messages'] = skipped;
    if (idsLeft.isNotEmpty) rest['@ids'] = idsLeft;
    if (nulls.isNotEmpty) rest['@nulls'] = nulls;
    if (rest.isNotEmpty) notes.add(_leftoverNote(rest));

    final head = <String, Object?>{
      'id': k.id,
      'legacyKey': k.legacyKey,
      'title': title,
      'createdAt': createdAt,
      'contentAt': contentAt,
      'usage': usage,
      'source': source,
    };
    final view = {...head, 'messages': rows};
    final part = Part(
      target: Target('chats', k.id),
      digest: digestOf(view),
      apply: () async {
        await backend.call('chats.put', {
          'id': k.id,
          'title': title,
          'createdAt': createdAt,
          'contentAt': contentAt,
          'usage': ?usage,
          'source': source,
          'legacyKey': ?k.legacyKey,
        });
        // What an earlier try, or anything else, left in the chat that the old one does not hold.
        final want = {for (final r in rows) r['msgId']};
        for (final r in await readAllPages(backend, 'messages.list', {'chatId': k.id})) {
          if (!want.contains(r['msgId'])) {
            await backend.call('messages.delete', {
              'chatId': k.id,
              'msgId': r['msgId'],
              'contentAt': contentAt,
            });
          }
        }
        // Every message is written under the place it has in the old chat (1..n): a save of the
        // chat does not move what is where it is.
        for (var n = 0; n < rows.length; n++) {
          await backend.call('messages.put', {
            'chatId': k.id,
            'msgId': rows[n]['msgId'],
            'ord': n + 1,
            'json': rows[n]['json'],
            'contentAt': contentAt,
            'legacyKey': ?rows[n]['legacyKey'],
          });
        }
      },
      read: () async {
        final h = answerObject(await backend.call('chats.get', {'id': k.id}));
        if (h == null) return null;
        final back = await readAllPages(backend, 'messages.list', {'chatId': k.id});
        return digestOf({
          'id': h['id'],
          'legacyKey': h['legacyKey'],
          'title': h['title'],
          'createdAt': h['createdAt'],
          'contentAt': h['contentAt'],
          'usage': h['usage'],
          'source': h['source'],
          'messages': [
            for (final r in back)
              {'msgId': r['msgId'], 'legacyKey': r['legacyKey'], 'json': r['json']},
          ],
        });
      },
    );
    return Item(
      Where.migrated,
      [part, if (rest.isNotEmpty) leftoverPart(backend, store, key, rest)],
      notes: notes,
      bytes: _weigh(raw),
    );
  }
}

// ---------------------------------------------------------------------------------------------
// memory: the agent's own transcript per session (`session.*`)

class SessionsHandler extends Handler {
  SessionsHandler(super.backend);

  @override
  String get store => Legacy.memory;

  /// An item is held to about this much per call.
  static const _chunkBytes = 1024 * 1024;

  @override
  Item plan(Object key, Object? value) {
    if (key is! String) return carry(key, value, 'the key is not text');
    final raw = plain(value);
    if (raw is! Map<String, Object?>) return carry(key, value, 'the record is not a session');
    final id = keyOf(key).id;
    final rest = {...raw};
    final items = rest['messages'] is List ? rest.remove('messages') as List : const [];
    if (rest.containsKey('messages') && rest['messages'] == null) rest.remove('messages');

    // In calls of a bounded size: the first replaces the session, the rest are added to it.
    final chunks = <List<Object?>>[];
    var size = 0;
    for (final item in items) {
      final w = _weigh(item);
      if (chunks.isEmpty || size + w > _chunkBytes) {
        chunks.add([]);
        size = 0;
      }
      chunks.last.add(item);
      size += w;
    }
    return Item(
      Where.migrated,
      [
        Part(
          target: Target('session', id),
          digest: digestOf({'id': id, 'items': items}),
          apply: () async {
            if (chunks.isEmpty) {
              await backend.call('session.replace', {'sessionId': id, 'items': const []});
            }
            for (var i = 0; i < chunks.length; i++) {
              await backend.call(i == 0 ? 'session.replace' : 'session.append', {
                'sessionId': id,
                'items': chunks[i],
              });
            }
          },
          read: () async {
            final back = await readAllPages(backend, 'session.read', {'sessionId': id});
            return digestOf({
              'id': id,
              'items': [for (final r in back) r['json']],
            });
          },
        ),
        if (rest.isNotEmpty) leftoverPart(backend, store, key, rest),
      ],
      notes: [if (rest.isNotEmpty) _leftoverNote(rest)],
      bytes: _weigh(raw),
    );
  }
}

// ---------------------------------------------------------------------------------------------
// skills (the notebook), user_skills, memory_facts: records of one shape, `<port>.put`

class RecordsHandler extends Handler {
  RecordsHandler(super.backend, this.store, this.port);

  @override
  final String store;

  /// `lessons`, `skills` or `memory`.
  final String port;

  @override
  List<String> get groups => [port, ...super.groups];

  @override
  Item plan(Object key, Object? value) {
    if (key is! String) return carry(key, value, 'the key is not text');
    final json = plain(value);
    final k = keyOf(key);
    return Item(Where.migrated, [
      Part(
        target: Target(port, k.id),
        digest: digestOf({'id': k.id, 'legacyKey': k.legacyKey, 'json': json}),
        apply: () async {
          await backend.call('$port.put', {'id': k.id, 'json': json, 'legacyKey': ?k.legacyKey});
        },
        read: () async {
          final row = answerObject(await backend.call('$port.get', {'id': k.id}));
          if (row == null) return null;
          return digestOf({'id': row['id'], 'legacyKey': row['legacyKey'], 'json': row['json']});
        },
      ),
    ], bytes: _weigh(json));
  }
}

// ---------------------------------------------------------------------------------------------
// model_listings, the main store: settings, `kv.put`

class SettingsHandler extends Handler {
  SettingsHandler(super.backend, this.store, this.namespace);

  @override
  final String store;

  /// The `kv` namespace the records go to.
  final String namespace;

  @override
  List<String> get groups => ['kv:$namespace', ...super.groups];

  @override
  Item plan(Object key, Object? value) {
    if (key is! String) return carry(key, value, 'the key is not text');
    final json = plain(value);
    return Item(Where.migrated, [kvPart(backend, namespace, key, json)], bytes: _weigh(json));
  }
}

// ---------------------------------------------------------------------------------------------
// runs

class RunsHandler extends Handler {
  RunsHandler(super.backend);

  @override
  String get store => Legacy.runs;

  @override
  Item plan(Object key, Object? value) {
    if (key is! String) return carry(key, value, 'the key is not text');
    final snapshot = plain(value);
    if (snapshot is! Map<String, Object?>) return carry(key, value, 'the record is not a run');
    final k = keyOf(key);
    // What the live reader makes of the record - its defaults too (a missing session is
    // `default`) - is what the row says, as `PortRunStore` writes it; a record it cannot read
    // (no status, say) is moved as it is, as a run that is not resumable: the old reader skipped it.
    RunSnapshot? live;
    try {
      live = RunSnapshot.fromJson(snapshot);
    } on FormatException {
      live = null;
    }
    final status = live != null
        ? live.status
        : snapshot['status'] is String
        ? snapshot['status'] as String
        : 'unknown';
    final resumable = live != null && live.status != 'complete' && live.remaining.isNotEmpty;
    final String? sessionId;
    if (live != null) {
      sessionId = live.sessionId.isEmpty ? null : keyOf(live.sessionId).id;
    } else {
      final session = snapshot['sessionId'];
      sessionId = session is String && session.isNotEmpty ? keyOf(session).id : null;
    }
    final view = {
      'runId': k.id,
      'legacyKey': k.legacyKey,
      'sessionId': sessionId,
      'status': status,
      'resumable': resumable,
      'snapshot': snapshot,
    };
    return Item(
      Where.migrated,
      [
        Part(
          target: Target('runs', k.id),
          digest: digestOf(view),
          apply: () async {
            await backend.call('runs.save', {
              'runId': k.id,
              'legacyKey': ?k.legacyKey,
              'sessionId': sessionId,
              'status': status,
              'resumable': resumable,
              'snapshot': snapshot,
            });
          },
          read: () async {
            final r = answerObject(await backend.call('runs.get', {'runId': k.id}));
            if (r == null) return null;
            return digestOf({
              'runId': r['runId'],
              'legacyKey': r['legacyKey'],
              'sessionId': r['sessionId'],
              'status': r['status'],
              'resumable': r['resumable'],
              'snapshot': r['snapshot'],
            });
          },
        ),
      ],
      notes: [
        if (live == null)
          'the old reader cannot read this run: moved as it is, not resumable ($key)',
      ],
      bytes: _weigh(snapshot),
    );
  }
}

// ---------------------------------------------------------------------------------------------
// files: `<namespace>:<path>`

class FilesHandler extends Handler {
  FilesHandler(super.backend);

  @override
  String get store => Legacy.files;

  @override
  Item plan(Object key, Object? value) {
    if (key is! String) return carry(key, value, 'the key is not text');
    final at = key.indexOf(':');
    if (at <= 0) {
      return carry(key, value, 'the key has no namespace: the ports name every file by one');
    }
    final ns = key.substring(0, at);
    final path = key.substring(at + 1);
    if (ns.runes.length > 256 || ns.runes.any((c) => c < 0x20 || c == 0x7f)) {
      return carry(key, value, 'the namespace is not one the ports take');
    }
    final raw = plain(value);
    if (raw is! Map<String, Object?> || raw['content'] is! String) {
      return carry(key, value, 'the record is not a file');
    }
    final rest = {...raw};
    final content = rest.remove('content') as String;
    final encoding = rest['encoding'] == 'base64' ? 'base64' : 'utf8';
    if (rest['encoding'] == 'base64' || rest['encoding'] == 'utf8') rest.remove('encoding');
    Uint8List bytes;
    try {
      bytes = encoding == 'base64'
          ? base64Decode(content)
          : Uint8List.fromList(utf8.encode(content));
    } on FormatException {
      return carry(key, value, 'the content is not base64');
    }
    final String mime;
    if (rest['mimeType'] is String) {
      mime = rest.remove('mimeType') as String;
    } else {
      mime = mimeFromPath(path);
    }
    if (rest['path'] == path) rest.remove('path');
    if (rest['size'] == bytes.length) rest.remove('size');
    // What the ports do not hold of a file: the time the backend stamps is its own. The old time
    // stays in `rest` and goes beside the file.

    final k = keyOf(path);
    final sha = sha256.convert(bytes).toString();
    final inline = bytes.length <= inlineMaxBytes;
    final digest = digestOf({
      'ns': ns,
      'path': k.id,
      'legacyKey': k.legacyKey,
      'mime': mime,
      'encoding': encoding,
      'size': bytes.length,
      'sha256': sha,
    });
    return Item(
      Where.migrated,
      [
        Part(
          target: Target('files', ns, k.id),
          digest: digest,
          apply: () async {
            final args = <String, Object?>{
              'ns': ns,
              'path': k.id,
              'mime': mime,
              'encoding': encoding,
              'legacyKey': ?k.legacyKey,
            };
            if (inline) {
              args['inline'] = base64Encode(bytes);
            } else {
              args['sha256'] = await putBlob(backend, bytes);
            }
            await backend.call('files.put', args);
          },
          read: () async {
            final f = answerObject(await backend.call('files.get', {'ns': ns, 'path': k.id}));
            if (f == null) return null;
            final held = f['inline'];
            final readSha = held is String
                ? sha256.convert(base64Decode(held)).toString()
                : f['sha256'];
            return digestOf({
              'ns': f['ns'],
              'path': f['path'],
              'legacyKey': f['legacyKey'],
              'mime': f['mime'],
              'encoding': f['encoding'],
              'size': f['size'],
              'sha256': readSha,
            });
          },
        ),
        if (rest.isNotEmpty) leftoverPart(backend, store, key, rest),
      ],
      notes: [if (rest.isNotEmpty) _leftoverNote(rest)],
      bytes: bytes.length,
    );
  }
}

// ---------------------------------------------------------------------------------------------
// search_vectors: `model` -> the model's name, `v:<text hash>` -> base64 of float32 bytes

class VectorsHandler extends Handler {
  VectorsHandler(super.backend, this.model);

  /// The model the old store names (its `model` record), or null.
  final String? model;

  @override
  String get store => Legacy.searchVectors;

  @override
  List<String> get groups => ['vectors', ...super.groups];

  @override
  bool owns(String group) => group != 'vectors' || _ours;

  /// Whether the new store takes these vectors: it has no model yet, or the same one. The vectors
  /// of another model stay in the old database (derived data: they are made again from the text).
  bool _ours = false;
  final _held = <Map<String, Object?>>[];
  final _target = <String, BigInt>{};

  static const _batch = 200;

  bool _unset = false;

  @override
  Future<void> prepare() async {
    final m = model;
    if (m == null) return;
    final now = answerObject(await backend.call('vectors.model', const {}));
    final current = now?['model'];
    _unset = current == null;
    _ours = _unset || current == m;
  }

  @override
  Future<void> begin() async {
    final m = model;
    if (m != null && _unset) await backend.call('vectors.setModel', {'model': m});
  }

  @override
  Future<void> flush() async {
    if (_held.isEmpty) return;
    final items = [..._held];
    _held.clear();
    await backend.call('vectors.put', {'model': model, 'items': items});
  }

  @override
  Future<void> prepareVerify() async {
    _target.clear();
    if (!_ours) return;
    // A page at a time: only a digest of each vector is kept, never the vectors.
    await forEachPage(backend, 'vectors.list', (page) {
      for (final v in page) {
        _target['${v['textHash']}'] = digestOf({
          'textHash': v['textHash'],
          'dim': v['dim'],
          'vec': v['vec'],
        });
      }
    });
  }

  @override
  Item plan(Object key, Object? value) {
    if (key is! String) return carry(key, value, 'the key is not text');
    final m = model;
    if (key == 'model') {
      if (m == null) return carry(key, value, 'the model is not a name');
      if (!_ours) {
        return Item.kept(
          'the new store holds vectors of another model: those of "$m" stay in the old database '
          '(derived data, made again from the text)',
        );
      }
      return Item(Where.migrated, [
        Part(
          digest: digestOf({'model': m}),
          apply: () async {
            await backend.call('vectors.setModel', {'model': m});
          },
          read: () async {
            final now = answerObject(await backend.call('vectors.model', const {}));
            return now?['model'] == m ? digestOf({'model': m}) : null;
          },
        ),
      ]);
    }
    if (!key.startsWith('v:') || key.length == 2) {
      return carry(key, value, 'the key is not a vector of the search index');
    }
    if (m == null) return carry(key, value, 'the old store names no model: the vector has none');
    final bytes = _decode(value);
    if (bytes == null) {
      return carry(key, value, 'the value is not a vector (float32 bytes in base64)');
    }
    if (!_ours) return Item.kept('the vector is of a model the new store does not hold');
    final textHash = key.substring(2);
    final item = <String, Object?>{
      'textHash': textHash,
      'dim': bytes.length ~/ 4,
      'vec': base64Encode(bytes),
    };
    return Item(Where.migrated, [
      Part(
        target: Target('vectors', textHash),
        digest: digestOf(item),
        apply: () async {
          _held.add(item);
          if (_held.length >= _batch) await flush();
        },
        read: () async => _target[textHash],
      ),
    ], bytes: key.length + ((value as String).length));
  }

  static Uint8List? _decode(Object? v) {
    if (v is! String) return null;
    try {
      final bytes = base64Decode(v);
      return bytes.isEmpty || bytes.length % 4 != 0 ? null : bytes;
    } on FormatException {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// any other store: carried whole

class OtherHandler extends Handler {
  OtherHandler(super.backend, this.store);

  @override
  final String store;

  @override
  Item plan(Object key, Object? value) =>
      carry(key, value, 'a store the ports do not model: carried whole');
}
