# dudko_agent_store_sqlite

The agent's storage on a device, as the shared storage contract defines it: **chats and their
messages, the agent's own session memory, runs and their journal, files, blobs, skills, lessons,
memory facts, settings, the search index** - over one SQLite file, for Dart on Android, iOS,
macOS, Linux and Windows. It implements the ports of the contract
([`packages/agent-protocol/storage`](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol/storage),
version 1): 68 operations, and every scenario of the contract passes on it.

It has no UI and no dependency on the agent itself - a host (the Flutter package, an app, a
command-line tool) calls the ports.

## Using it

```yaml
dependencies:
  dudko_agent_store_sqlite: ^0.1.0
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
checked against the contract's schema, whatever the caller is.

`package:dudko_agent_store_sqlite/ports.dart` is pure Dart (no `dart:io`, no `dart:ffi`): the
constants, `StorageError`, `StorageNotice`, the `StorageBackend` interface, and the contract's
id and ordering helpers. A host that only types its calls against the ports (a web build) imports
that alone.

## What the database is

- **WAL and a busy timeout.** The file is opened in WAL mode with `busy_timeout` set first, so two
  processes (two windows of a desktop app) read and write one database; a reader is never blocked
  by a writer. Every write is a `BEGIN IMMEDIATE` transaction: a second writer waits for the first
  at the start, not half way through (where SQLite would answer `SQLITE_BUSY` at once).
- **Schema version 1.** STRICT tables (`TEXT`, `INTEGER`, `REAL`, `BLOB` only; JSON as text), one
  change counter per owner (`owner_state`), `legacy_key` columns for ids an older store had.
  `meta.schema_version` is the logical version; a database of a NEWER version than this code knows
  is refused on opening (`schema_too_new`) and left as it is. Older versions are brought forward by
  the migrator, each step in its own transaction.
- **Blobs as files.** Bytes are not rows: they are files, `<db>-blobs/o-<owner hash>/<sha[0:2]>/<sha>/<n>.part`,
  written (temp file, flush, rename) inside the write's lock before it commits. `blobs` and
  `blob_refs` rows say what they are and who holds them. A blob nobody holds is kept for 24 hours
  from the last time it was used (`lastTouched`), then collected by `blobs.collect`; files with no
  row (a crash between the file and the commit) are swept the same way.
- **Chats by message.** A chat is a header and separate message rows, read in `ord` order;
  `messages.saveChat` merges what another window saved meanwhile by the contract's rules
  (a port of `reference/merge.ts`, held to the same fixtures).

## The SQLite library

The database engine is the `sqlite3` package (the Dart binding of SQLite, MIT). Its build hook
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
`dudko_agent_sqlite` vendors (3.55.0, public domain), through the section above in this package's
own `pubspec.yaml` (which an app that depends on the package ignores). On a device the library is
a dynamic library of its own (`libsqlite3`), distinct from the `libdudko_agent_sqlite` of
`dudko_agent_sqlite`, so an app can hold both. The repository's CI builds both side by side on
Android, iOS, macOS, Windows and Linux.

## Known limits

- A new file's directory entry is not fsynced: after a power loss (not a crash of the app) a blob
  written in the last moments can be missing while its row says it is there. `blobs.get` then
  answers `blob_missing`, as for any absent part.
- A string with a lone surrogate cannot be stored (UTF-8 has no code for it).
- The test hooks (`clock.*`, `conformance.*`) are not in the production store: they are refused.
  They live in `package:dudko_agent_store_sqlite/conformance.dart` for tests.

MIT. SQLite is in the public domain; see `NOTICE`.
