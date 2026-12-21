/// The agent's storage ports over IndexedDB, for Dart on the web: chats and their messages, runs,
/// files, bytes, settings and the search index in one database, a chat two tabs save merged in one
/// transaction, blobs in parts, and change notices between tabs.
///
/// [IndexedDbStorage] is the one to use from an app. It answers the operations of the contract
/// (`packages/agent-protocol/storage/spec/ports.json`) as JSON values,
/// `call('chats.put', {...})`, and fails with a [StorageError]. [withWebLock] is the Web Locks API
/// as a function, for what must run in one tab at a time (a migration, a session's run).
library;

export 'ports.dart';
export 'src/idb.dart' show IdbErrorCode;
export 'src/locks.dart' show withWebLock, webLocksAvailable;
export 'src/detached.dart' show DetachReason, StoreDetached;
export 'src/store.dart' show Existence, IndexedDbStorage, RemoteNotice;
