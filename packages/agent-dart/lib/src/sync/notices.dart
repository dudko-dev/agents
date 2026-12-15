// Change notices (`sync/notices.ts`): after a write to a shared store COMMITS, the store that made
// it tells the app's other instances "this changed" - never what it changed to. A notice carries
// the kind of store, the operation and at most a name (a path, a session id); never a value, a
// file's content, a message, a key. An instance that hears one reads the store again if it shows
// that data.
//
// One channel per database name, so two apps with different databases never hear each other. An
// instance does not hear its own notices. Nothing is sent without a shared scope (an in-memory
// store: nothing is shared), and nothing anywhere without channels.

import 'tab.dart';

/// The stores that announce their writes:
/// - `credentials` - the vault's credential store (an API key stored or removed). No `key`.
/// - `oauth` - an MCP server's OAuth record. No `key`.
/// - `files` - the workspace: `key` = the path, `namespace` = the file system's namespace.
/// - `session` - the agent's memory: `key` = the session id.
/// - `runs` - checkpoints: `key` = the run id.
/// - `skills` - the agent's lessons: `key` = the lesson's name, `namespace` = the store's folder.
/// - `chats` - the saved chats: `key` = the chat id.
/// - `host` - a store of the host's own that is none of the above: `key` = which record,
///   `namespace` = which of the host's stores - names the host chose, never a value.
const storageChangeKinds = <String>[
  'credentials',
  'oauth',
  'files',
  'session',
  'runs',
  'skills',
  'chats',
  'host',
];
const _ops = <String>['put', 'delete', 'clear'];

/// A notice names, it does not describe: a path, an id. Longer is not a name.
const maxNoticeKeyChars = 1024;
const maxNoticeNamespaceChars = 256;

// The kinds whose name is withheld: a vault id may be an MCP server's URL with its query string,
// and a listener re-reads what it shows anyway.
const _keyless = {'credentials', 'oauth'};

/// One change (`StorageChange`).
class StorageChange {
  const StorageChange({required this.kind, required this.op, this.key, this.namespace});

  /// One of [storageChangeKinds].
  final String kind;

  /// `put` = written (created or replaced), `delete` = one removed, `clear` = all removed.
  final String op;

  /// Which one (see [storageChangeKinds]); absent for `clear` and for the kinds that carry none.
  final String? key;

  /// `files`: the file system's namespace; `skills`: the store's folder; `host`: which store.
  final String? namespace;

  Map<String, Object?> toJson() => {
    'kind': kind,
    'op': op,
    if (key != null) 'key': key,
    if (namespace != null) 'namespace': namespace,
  };

  @override
  bool operator ==(Object other) =>
      other is StorageChange &&
      other.kind == kind &&
      other.op == op &&
      other.key == key &&
      other.namespace == namespace;

  @override
  int get hashCode => Object.hash(kind, op, key, namespace);

  @override
  String toString() => 'StorageChange(${toJson()})';
}

/// The channel a database's notices go out on.
String storageChannelName(String dbName) => '@dudko.dev/agent-web/storage:${scopeOf(dbName)}';

bool _nameOk(Object? value, int max) => value is String && value.isNotEmpty && value.length <= max;

/// What a message on the channel says, or null when it is not a notice of this shape. The
/// channel is open to every instance of the app, so a message is checked before anyone reads it:
/// a known kind and op, a name of bounded length or none (none at all for the keyless kinds), and
/// nothing else is passed on.
StorageChange? storageChangeOf(Object? data) {
  if (data is! Map || data['v'] != syncVersion || data['t'] != 'change') return null;
  final from = data['from'];
  if (from is! String || !syncIdRe.hasMatch(from)) return null;
  final kind = data['kind'];
  final op = data['op'];
  if (kind is! String || op is! String) return null;
  if (!storageChangeKinds.contains(kind) || !_ops.contains(op)) return null;
  final key = data['key'];
  if (key != null && (_keyless.contains(kind) || !_nameOk(key, maxNoticeKeyChars))) return null;
  final ns = data['ns'];
  if (ns != null && !_nameOk(ns, maxNoticeNamespaceChars)) return null;
  return StorageChange(kind: kind, op: op, key: key as String?, namespace: ns as String?);
}

/// Tell the other instances that a store in [scope] changed - for a store of your own (the
/// built-in ones post their own): one of the built-in kinds when it keeps that kind of thing,
/// `host` for anything else. Call it AFTER the write committed. Never put a value in it: a
/// notice says which, not what. A no-op without a scope or channels; a notice of the wrong shape
/// is dropped.
void postStorageChange(SyncScope? scope, StorageChange change) {
  if (scope == null) return;
  final message = <String, Object?>{
    'v': syncVersion,
    't': 'change',
    'from': scope.tab.id,
    'kind': change.kind,
    'op': change.op,
    if (change.key != null && !_keyless.contains(change.kind)) 'key': change.key,
    if (change.namespace != null) 'ns': change.namespace,
  };
  // What a listener would refuse is not sent: a store with a bad name says nothing.
  if (storageChangeOf(message) == null) return;
  scope.tab.hubOf(storageChannelName(scope.dbName))?.post(message);
}

/// Hear the OTHER instances' notices for the database of [scope]. This instance's own writes are
/// not reported - you made them. Returns the unsubscribe. A no-op (and a no-op unsubscribe)
/// without a scope or channels.
void Function() onStorageChange(SyncScope? scope, void Function(StorageChange change) listener) {
  if (scope == null) return () {};
  final hub = scope.tab.hubOf(storageChannelName(scope.dbName));
  if (hub == null) return () {};
  return hub.listen((data) {
    final change = storageChangeOf(data);
    if (change != null) listener(change);
  });
}
