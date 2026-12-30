# dudko_agent_store

The agent's storage contract in pure Dart: **the ports every storage backend implements, the rules
of saving a chat that two windows share, and the one key rule for records an older store held.**
No native code, no `dart:io`, no `dart:ffi` - it runs wherever Dart does, the web included.

It is the seam between a host and a backend:

- a **host** (the Flutter package `dudko_agent_flutter`, an app, a command-line tool) types its
  calls against `StorageBackend` and never knows which backend it got;
- a **backend** implements `StorageBackend` over its own storage - SQLite on a device
  ([`dudko_agent_store_sqlite`](https://pub.dev/packages/dudko_agent_store_sqlite)), IndexedDB in a
  browser ([`dudko_agent_store_indexeddb`](https://pub.dev/packages/dudko_agent_store_indexeddb)) - and every one of them passes the same scenarios of the contract
  ([`packages/agent-protocol/storage`](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol/storage),
  version 1: 73 operations, of which a backend may lack `messages.patchChat`, `vectors.forget`,
  `vectors.get` and `vectors.delete`).

**A host picks the backend.** A package that only needs the ports depends on this one and takes the
backend as an argument; the app adds the backend it wants (`dudko_agent_store_sqlite` for Android,
iOS, macOS, Linux and Windows, `dudko_agent_store_indexeddb` for the web) and passes it in. Nothing here pulls a native library into an app.

## What is in it

```dart
import 'package:dudko_agent_store/dudko_agent_store.dart';
```

| | |
| --- | --- |
| `StorageBackend`, `StorageError`, `StorageErrorCode`, `StorageNotice` | the one seam: `call(op, args)` per operation of `spec/ports.json`, a stream of change notices, `close()`; a refused call throws a `StorageError` with one of the contract's codes |
| `keyOf`, `keyBack`, `legacyId`, `legacyPrefix` | the key rule (below) |
| `refId`, `encodeRefPart`, `compareCodePoints` | the contract's id and ordering helpers (a string order by code point, not by UTF-16 unit) |
| `mergeChat`, `ChatRecord`, `StoredChat`, `MergeBase`, `MergeOutput` | the merge `messages.saveChat` does when another window saved the chat meanwhile - a port of `reference/merge.ts`, held to the same fixtures; a backend calls it, a host does not need it |
| `ArgsValidator`, `requireArgs` | the check of a call's arguments against the contract's JSON Schema (generated: `dart run tool/generate_schema.dart`) |
| `jsonEquals` | the deep equality of JSON values the merge and the hosts use |

## One key rule

A record of an older store (a chat id, a session id, a run, a lesson, a file's path) can be any
string; an id of the contract is 1..1024 characters with no control characters. **Every key goes
through `keyOf`**, on every write and every lookup, whether or not it looks plain:

```dart
keyOf('plain');    // (id: 'plain',      legacyKey: null)
keyOf('50%.txt');  // (id: '50%25.txt',  legacyKey: '50%.txt')   // `%` is encoded too
keyOf('');         // (id: '%',          legacyKey: '')

// Write: the id, and the key itself when the id is not it.
await backend.call('lessons.put', {'id': k.id, 'legacyKey': ?k.legacyKey, ...});
// Read: the key the record was written for.
final key = keyBack(row['id'] as String, row['legacyKey']);
```

One rule means a key has ONE id: the host that wrote it, the host that reads it and the migration of
an older store all agree, so a record is never written twice under two ids. A listing by prefix
(`files.list`) uses `legacyPrefix`. A key of more than 988 characters once encoded is cut and
suffixed with a hash of the whole key (`%~` and 32 hex digits): the key is kept whole in `legacyKey`.

## Writing a backend

Implement `StorageBackend`, run the contract's scenarios against it (they are in the monorepo:
`packages/agent-protocol/storage/scenarios`), and check every call with `requireArgs` before it
touches the storage - the arguments of a call are the contract's, whoever the caller is. For a chat
saved with `messages.saveChat`, call `mergeChat` for the case the stored chat changed since the
caller's base: it is the one place the rules of the merge live.

## License

MIT. See `NOTICE`.
