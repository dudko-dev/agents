// The rows of the new store the migration wrote: how to list the ones a port can list (so that the
// rows it made can be counted, and told apart from the rows of others) and how to remove one - a
// row it wrote for a record the old database has lost since (a chat deleted between two runs).
// Only such a row is ever removed: the ports are shared with the app and with the migration of
// another old database, and a row nobody here wrote is none of this migration's to remove.

import 'package:dudko_agent_store/ports.dart';

import '../port_util.dart';
import 'item.dart';

/// Whether the rows of [group] can be listed (a session and a run cannot: the ports have no list
/// of them - what was written there is told by the snapshot the migration keeps, `state.dart`).
bool listable(String group) =>
    group == 'chats' ||
    group == 'lessons' ||
    group == 'skills' ||
    group == 'memory' ||
    group == 'vectors' ||
    group.startsWith('kv:') ||
    group.startsWith('files:');

/// The rows of [group] in the new store, a page at a time (nothing held but the page).
Future<void> listGroup(StorageBackend backend, String group, void Function(Target) each) async {
  final (String, Map<String, Object?>, String, Target Function(String)) how;
  if (group == 'chats') {
    how = ('chats.list', const {}, 'id', (v) => Target('chats', v));
  } else if (group == 'lessons' || group == 'skills' || group == 'memory') {
    how = ('$group.list', const {}, 'id', (v) => Target(group, v));
  } else if (group == 'vectors') {
    how = ('vectors.list', const {}, 'textHash', (v) => Target('vectors', v));
  } else if (group.startsWith('kv:')) {
    final ns = group.substring(3);
    how = ('kv.list', {'ns': ns}, 'key', (v) => Target('kv', ns, v));
  } else if (group.startsWith('files:')) {
    final ns = group.substring(6);
    how = ('files.list', {'ns': ns}, 'path', (v) => Target('files', ns, v));
  } else {
    throw ArgumentError('$group cannot be listed');
  }
  final (op, args, field, make) = how;
  await forEachPage(backend, op, (page) {
    for (final row in page) {
      final v = row[field];
      if (v is String) each(make(v));
    }
  }, args);
}

/// Remove one row of the new store (a chat takes its messages with it). The vectors are not
/// removed one by one (the port has no such call): see [removeVectors].
///
/// A chat the migration takes away leaves its transcript. That one is a record of the old store's
/// own, which the sessions' store keeps or removes - a step that does not run again where its old
/// store did not change, not even when the chat comes back. `chats.delete` takes the transcript,
/// so it is written back (beside the chat's tombstone, where the scrub finds it).
Future<void> removeTarget(StorageBackend backend, Target t) async {
  switch (t.kind) {
    case 'chats':
      final session = await readAllPages(backend, 'session.read', {'sessionId': t.a});
      await backend.call('chats.delete', {'id': t.a});
      if (session.isNotEmpty) {
        final items = [for (final row in session) row['json']];
        await backend.call('session.replace', {'sessionId': t.a, 'items': items});
      }
    case 'session':
      await backend.call('session.delete', {'sessionId': t.a});
    case 'runs':
      await backend.call('runs.delete', {'runId': t.a});
    case 'lessons' || 'skills' || 'memory':
      await backend.call('${t.kind}.delete', {'id': t.a});
    case 'kv':
      await backend.call('kv.delete', {'ns': t.a, 'key': t.b});
    case 'files':
      await backend.call('files.delete', {'ns': t.a, 'path': t.b});
    case 'vectors':
      break;
  }
}

/// Remove the vectors whose text hashes are [drop], and no other: the port takes the list of what
/// to keep (`vectors.keep`), so the vectors it lists now, less [drop], are what it is told to keep.
/// Returns how many vectors went.
Future<int> removeVectors(StorageBackend backend, Set<String> drop) async {
  final keep = <String>[];
  var dropped = 0;
  await listGroup(backend, 'vectors', (t) {
    if (drop.contains(t.a)) {
      dropped++;
    } else {
      keep.add(t.a);
    }
  });
  if (dropped > 0) await backend.call('vectors.keep', {'hashes': keep});
  return dropped;
}
