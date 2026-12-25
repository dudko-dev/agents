# Changelog

## 0.1.2

_2026-12-25_

- `SqliteStorage`: when the worker isolate dies, the calls waiting for it fail with a
  `StorageError` (`internal`), and so do the later ones. Before, they never completed.
- Saving a chat (`messages.saveChat`) and `chats.delete` read the chat's references to bytes in one
  query. Before, each message cost a read of all of the owner's references, so a large chat in a
  large store was slow to save and to delete. No change of the schema.
- README: third-party licences are named in a "Licences" section of their own. No code change.

## 0.1.1

_2026-12-24_

- Opening a store no longer drops the locks of a store already open on the same file in the same
  process (a second window, another isolate). The package read the file's header through a
  descriptor of its own before opening it, and on Linux, Android, macOS and iOS closing that drops
  every lock the process holds on the file: another process that then opened and closed the store
  could remove the log the first was still writing to, and committed writes were lost. The header
  is now read only when no log lies beside the database (also where a symbolic link leads) and no
  opening of the process is under way; otherwise the version is read through a read-only SQLite
  connection.
- A newer release's store whose new version is only in its WAL (a crash left it there) is refused
  before a connection that can write is opened. It was refused already, but closing that
  connection then checkpointed the WAL into the store.
- `blobs.put` over an unfinished upload no longer loses the parts already stored when it fails (a
  full disk, a commit that is refused): the new bytes are written first, and the parts are set
  aside and removed only once the call has committed.
- Deleting a chat removes the agent's session of the same id in the same transaction. It
  used to stay, with what was said in the chat. `tombstones.scrub` removes the sessions left beside
  chats deleted before this; a session whose chat has no tombstone is never touched.
- A delete leaves nothing of what was deleted in its tombstone: the title, the messages, a file's
  inline bytes, type and hash, a run's snapshot and every JSON record are blanked in the same
  statement that marks the row. The key of the row stays (a file's path, a skill's name and a
  settings key are part of it, and `legacy_key` with them). No schema change.
- `tombstones.scrub` blanks the rows deleted before this, or by an older build writing to the same
  database. `SqliteStorage.open` runs it once, 3 seconds after the opening (`scrubAfter`; null for
  not at all), and `SqliteStorage.scrubTombstones()` runs it on demand. `SqliteStore` runs it only
  when called.
- Several processes that open the same new database at the same moment no longer fail with
  "database is locked": the change to WAL, which SQLite refuses at once while another process
  writes, is tried again for as long as the busy timeout.
- What a delete or an overwrite removes no longer stays in the database's files. The connection has
  `secure_delete` on, so the space freed is filled with zeros, and the WAL, which still holds pages
  as they were, is emptied by `close` and once `SqliteStorage` has had no call for 2 seconds
  (`truncateWalAfter`; null for only at `close`). `SqliteStore.truncateWal()` does it on demand. It
  waits for nobody: with another connection in the way it is tried again later. Not covered: space
  freed by an earlier version (nothing runs `VACUUM`), a blob's files (deleted, not overwritten)
  and the old blocks a file system or a flash disk keeps.

## 0.1.0

_2026-12-19_

- The first version: the agent's storage ports (`packages/agent-protocol/storage`, contract version
  1) over SQLite - chats and their messages (one row per message, the merge of a chat another
  window saved too), the agent's session memory, runs and their journal, the files catalogue,
  blobs, skills / lessons / memory facts, settings, the search index and vectors, tombstones and
  the progress of a one-time import - 68 operations, all 25 scenarios of the contract passing.
- Schema version 1 (STRICT tables, one counter per owner) and its migrator: a database of a newer
  schema than the code is refused (`schema_too_new`) and left untouched (read from the file header
  before the file is opened; every write checks it again under its lock).
- Several processes on one database: WAL, a busy timeout (15 s by default), every write in a
  `BEGIN IMMEDIATE` transaction. A test runs three processes against one file.
- Blobs as files beside the database (`<db>-blobs/`), written inside the write's lock before it
  commits (the files and their directories flushed to disk), with rows for what they are
  (`blobs`, `blob_refs`); the collector keeps unreferenced bytes for 24 hours from the last time
  they were used. A blob whose files are gone or cut short is `blob_missing`, never empty or short
  bytes, and a new upload heals it.
- `SqliteStore` (synchronous) and `SqliteStorage` (the database in an isolate of its own, with a
  stream of change notices). The ports, the merge of a chat and the check of a call's arguments are
  `dudko_agent_store` (pure Dart: a host depends on it and takes the backend as an argument);
  `package:dudko_agent_store_sqlite/ports.dart` re-exports its ports.
- `package:dudko_agent_store_sqlite/conformance.dart`: the test hooks of the contract (a manual
  clock, `dump`, `load`, `crashAfter`), kept out of the production API.
