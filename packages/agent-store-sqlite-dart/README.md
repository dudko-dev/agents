# dudko_agent_store_sqlite

The agent's storage on a device, as the shared storage contract defines it: **chats and their
messages, the agent's own session memory, runs and their journal, files, blobs, skills, lessons,
memory facts, settings, the search index** - over one SQLite file, for Dart on Android, iOS,
macOS, Linux and Windows. It implements the ports of the contract
([`packages/agent-protocol/storage`](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol/storage),
version 1): every operation but the optional `messages.patchChat`, `vectors.forget`,
`vectors.get` and `vectors.delete`, and every scenario of the contract but the two of those passes
on it.

It has no UI and no dependency on the agent itself - a host (the Flutter package, an app, a
command-line tool) calls the ports.

## Using it

```yaml
dependencies:
  dudko_agent_store_sqlite: ^0.1.1
```

```dart
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';

// The database runs in an isolate of its own: a write that waits for another process never
// blocks the UI isolate.
final storage = await SqliteStorage.open('/path/to/agent.db');

await storage.call('chats.put', {'id': 'c1', 'title': 'Hello', 'createdAt': now, 'contentAt': now});
final page = await storage.call('chats.list', {'limit': 20});

// What other windows should hear of, one notice per call that COMMITTED. Never a value.
storage.notices.listen((n) => print(n));
await storage.close();
```

`SqliteStore` is the same without the isolate: every call blocks the caller (up to the busy
timeout when another process holds the write lock). Use it in a worker isolate, a command-line
tool or a test. Both take `busyTimeoutMs` (15 000 by default) and `blobDir` (`<db>-blobs`).

A call takes the operation's name from [`spec/ports.json`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/spec/ports.json)
and its arguments as plain JSON; the answer is plain JSON. A refused call throws a `StorageError`
with one of the contract's codes (`invalid_argument`, `invalid_cursor`, `not_found`,
`blob_missing`, `blob_mismatch`, `inline_too_large`, `schema_too_new`). Every call's arguments are
checked against the contract's schema, whatever the caller is. Opening can also fail with
`store_unusable` (not a contract code: no operation answers it): the file cannot be put in WAL
mode, or it is a `meta` table with data and no schema version.

`package:dudko_agent_store_sqlite/ports.dart` re-exports `package:dudko_agent_store/ports.dart`
(pure Dart, no `dart:io`, no `dart:ffi`): the constants, `StorageError`, `StorageNotice`, the
`StorageBackend` interface, the key rule and the contract's id and ordering helpers. The ports, the
merge of a chat and the check of a call's arguments live in
[`dudko_agent_store`](https://pub.dev/packages/dudko_agent_store), which this package depends on and
every backend implements: **a host that only types its calls against the ports depends on
`dudko_agent_store` and takes the backend as an argument; the app adds this package (or another
backend) and passes it in.** `dudko_agent_flutter` does exactly that.

## What the database is

- **WAL and a busy timeout.** The file is opened in WAL mode with `busy_timeout` set first, so two
  processes (two windows of a desktop app) read and write one database; a reader is never blocked
  by a writer. Every write is a `BEGIN IMMEDIATE` transaction: a second writer waits for the first
  at the start, not half way through (where SQLite would answer `SQLITE_BUSY` at once).
- **Schema version 1.** STRICT tables (`TEXT`, `INTEGER`, `REAL`, `BLOB` only; JSON as text), one
  change counter per owner (`owner_state`), `legacy_key` columns for ids an older store had.
  `meta.schema_version` is the logical version, and the migrator stamps the same number in the
  file header (`PRAGMA user_version`). A database of a NEWER version than this code knows is
  refused on opening (`schema_too_new`) and left as it is. With no log beside it, the version is
  read from the header before SQLite opens the file; with one (`-wal`, `-shm`), through a
  read-only connection, which neither checkpoints the log nor removes it; then from `meta` before
  WAL is set. A refused open changes no byte of the database or its WAL; where a crash left a WAL
  with no `-shm`, SQLite makes that index to read it. Every write re-reads the header version under
  its lock, so a process that another release migrated meanwhile answers `schema_too_new` and
  writes nothing. Older versions are brought forward by the migrator, each step in its own
  transaction.
- **Locks of a process.** On Linux, Android, macOS and iOS a file lock belongs to the process, and
  closing any descriptor of a file drops all of them. So the package reads the database file itself
  only when no opening of the process can hold a lock on it (one lock over openings, shared by all
  isolates). The same holds for the app: **do not open, read or copy the database file yourself
  while a store is open** in the process (to copy a database, close the store first).
- **Blobs as files.** Bytes are not rows: they are files, `<db>-blobs/o-<owner hash>/<sha[0:2]>/<sha>/<n>.part`,
  written (temp file, flush, rename, then a flush of the directory that holds the new name, and of
  the parent of every directory the write created) inside the write's lock before it commits. A
  directory flush that fails fails the write. A `put` over an unfinished upload writes its bytes
  before it touches the parts already stored and keeps those until it has committed, so one that
  fails (a full disk) leaves the upload as it was. `blobs` and `blob_refs` rows say what they are
  and who holds them. A blob nobody holds is kept for 24 hours from the last time it was used
  (`lastTouched`), then collected by `blobs.collect`; files with no row (a crash between the file
  and the commit) are swept the same way, and so are the temporary files a crash left.
- **Bytes that are not what the row says are never read as if they were.** A complete blob must
  have parts numbered 0..n-1 with no gap, together exactly `size` bytes. If a file is gone or cut
  short (a power loss that kept the rows, another process's collection finishing between a
  reader's snapshot and its file reads), `blobs.get` answers `blob_missing`, `blobs.has` says no, a
  file cannot be attached to it, and a new `blobs.put` of the same bytes (or `blobs.begin` and an
  upload) heals it.
- **A step that happens after the commit never makes a committed call fail.** A collection that
  could not remove a file leaves it for the next one.
- **Chats by message.** A chat is a header and separate message rows, read in `ord` order;
  `messages.saveChat` merges what another window saved meanwhile by the contract's rules
  (a port of `reference/merge.ts`, held to the same fixtures; the merge is in `dudko_agent_store`).
- **What is removed does not stay in the database.** `secure_delete` is on: what a delete or an
  overwrite frees is filled with zeros, also the pages a large value had to itself (`FAST` would
  leave those). The WAL still holds pages as they were until it is emptied: `close` does that, and
  `SqliteStorage` does once it has had no call for 2 seconds (`truncateWalAfter`), without waiting
  for another connection (with one in the way it tries again). Not covered: space freed by an
  earlier version (nothing runs `VACUUM`), a blob's files (deleted, not overwritten) and the old
  blocks a file system or a flash disk keeps.

## The SQLite library

The database engine is the `sqlite3` package (the Dart binding of SQLite). Its build hook
decides where the library comes from:

- **By default**, it downloads the binary its maintainers publish for the target platform, checked
  against a hash in the package.
- **Built from source**, with `hooks.user_defines.sqlite3` in YOUR app's `pubspec.yaml`:

  ```yaml
  hooks:
    user_defines:
      sqlite3:
        source: source
        path: third_party/sqlite/sqlite3.c   # the SQLite amalgamation, the file you choose
  ```

  The hook then compiles that file with the platform's C compiler (Clang or GCC, Xcode's tools,
  the Android NDK, MSVC), and nothing is downloaded. Only the ROOT package's `hooks` are read: a
  package that depends on this one cannot set it for you.

This repository builds and tests the package against the SQLite amalgamation that
`dudko_agent_sqlite` vendors (3.55.0), through the section above in this package's
own `pubspec.yaml` (which an app that depends on the package ignores). On a device the library is
a dynamic library of its own (`libsqlite3`), distinct from the `libdudko_agent_sqlite` of
`dudko_agent_sqlite`, so an app can hold both. The repository's CI builds both side by side on
Android, iOS, macOS, Windows and Linux.

## Known limits

- SQLite must have its `memdb` VFS (the lock over openings lives there). Every build of 3.36 or
  newer has it unless compiled with `SQLITE_OMIT_DESERIALIZE`; without it a store does not open.
- The directory flush goes through `dart:ffi` (`open`, `fsync`, `close` from the C library that is
  already in the process) on Linux, Android, macOS and iOS. On Windows there is none to do (a
  rename is journaled by NTFS). A file system that refuses `fsync` on a directory makes writes of
  blobs fail rather than be less durable than they claim.
- A string with a lone surrogate cannot be stored (UTF-8 has no code for it).
- The test hooks (`clock.*`, `conformance.*`) are not in the production store: they are refused.
  They live in `package:dudko_agent_store_sqlite/conformance.dart` for tests.

## Licences

This package is MIT. The `sqlite3` package (the Dart binding of SQLite) is MIT, SQLite is in the
public domain; see `NOTICE`.
