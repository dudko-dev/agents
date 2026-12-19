/// The agent's storage ports over SQLite: chats and their messages, runs, files, bytes, settings
/// and the search index, in one database (WAL, a busy timeout, a versioned schema) with the bytes
/// of blobs as files beside it.
///
/// [SqliteStorage] is the one to use from an app (the database lives in its own isolate);
/// [SqliteStore] is the same engine, synchronous, for a worker isolate or a command-line tool.
/// Both answer the operations of the contract (`packages/agent-protocol/storage/spec/ports.json`)
/// as JSON values, `call('chats.put', {...})`, and fail with a [StorageError].
library;

export 'ports.dart';
export 'src/store.dart' show SqliteStore, SqliteStorage;
