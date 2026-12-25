# Changelog

## 0.1.2

_2026-12-25_

- Takes `dudko_agent_store` 0.1.2: a merged chat's total counts the media and decision calls too, and a
  chat title made from a message has no control characters.

## 0.1.1

_2026-12-24_

- Deleting a chat removes the agent's session of the same id in the same transaction, at the browser's quota too. It
  used to stay, with what was said in the chat. `tombstones.scrub` removes the sessions left beside
  chats deleted before this; a session whose chat has no tombstone is never touched.
- A write the browser refuses for lack of room is tried once more, after bytes nothing references
  were removed: first those a delete released (and last put a minute ago or more), then those
  untouched for an hour. It used to answer `quota_exceeded` while the bytes of deleted files lay
  there for the rest of the collector's day.
- A delete goes through when the browser is at its quota: it used to fail with `quota_exceeded`
  and free nothing (a delete writes a tombstone, and the browser refuses every transaction that
  puts). A refused delete is now made again removing only, in one transaction; the tombstones'
  keys and times are held in `localStorage` (at most 1 000 000 characters for a database) until
  they are written. On a full store only, the bytes a delete releases go with it instead of
  waiting out the collector's grace, when nothing else refers to them and they were last used a
  minute or more ago.
- A delete leaves nothing of what was deleted in its tombstone: the title, the messages, a file's
  inline bytes, type and hash, a run's snapshot and every JSON record are blanked in the same
  transaction that marks the row. The key of the row stays (a file's path, a skill's name and a
  settings key are part of it, and `legacy_key` with them). No schema change.
- `tombstones.scrub` blanks the rows deleted before this, or by an older build open in another tab.
  `IndexedDbStorage.open` runs it once, 3 seconds after the opening (`scrubAfter`; null for not at
  all), and `IndexedDbStorage.scrubTombstones()` runs it on demand.
- A complete blob is judged by its part rows as well as by its manifest. A blob whose manifest still
  added up to the size but which had lost a part row (another window's cleanup, a bug, a browser
  that lost a record) was read as whole: `blobs.has` said yes, a message or a file could take a
  reference to it, and `blobs.get` served the bytes that were left or failed half way. Now the part
  rows must be as many as the manifest lists: such a blob is missing (`blobs.has` says no,
  `blobs.get` and a reference answer `blob_missing`), `blobs.begin` starts its set again from
  nothing, and `blobs.put` of the same bytes replaces the parts (it also compares the length of
  every part, so a part that was cut short is healed). The operations that check a reference
  (`files.put`, `messages.put`, `messages.saveChat`, `chats.delete`, `messages.delete`) and
  `blobs.has` now read the part table, so a database opened by this code needs no new schema
  version (the table was there).

## 0.1.0

_2026-12-21_

- The first version: the agent's storage ports (`packages/agent-protocol/storage`, contract version
  1) over IndexedDB for Dart on the web - chats and their messages (one row per message, the merge
  of a chat another tab saved too), the agent's session memory, runs and their journal, the files
  catalogue, blobs, skills / lessons / memory facts, settings, the search index and vectors,
  tombstones and the progress of a one-time import - 68 operations, all 25 scenarios of the
  contract and its chat-merge cases passing in Chromium.
- Schema version 1: one object store per table of the model, the keys of strings remapped so that
  IndexedDB's UTF-16 order is the contract's code-point order, one counter per owner. A database of
  a newer schema than the code is refused (`schema_too_new`, with the version) and left untouched;
  a connection that hears another tab upgrade or delete the database closes itself and refuses
  every call after.
- One call is one transaction: several tabs on one database, a chat two of them save merged in the
  one that runs second (tested with two and three real tabs saving one chat at the same time: no run
  is lost), a failed or crashed call changing nothing.
- Blobs in parts, a part per transaction, committed whole by one more that checks the parts (no
  gap, the sizes, the SHA-256) and writes the manifest of their lengths; a set nobody finishes goes
  with the collector, row and parts together, once nobody has touched it for 24 hours.
- Change notices: `notices` (this instance's commits) and `remoteNotices` (those other tabs
  committed, on a BroadcastChannel; kind, operation and key, never a value).
- What the host is told: `IndexedDbStorage.exists` answers yes, no or **unknown** (`Existence`; a
  browser with no `indexedDB.databases()` - Firefox before 126 - cannot tell, and "cannot tell" is
  not "none"); `IndexedDbStorage.open(onBlocked: ...)` is told when an opening waits for a tab of an
  older release that does not close, without failing it or giving it a time limit;
  `IndexedDbStorage.onDetached` / `detached` tell the host, once, when the database is taken from
  under an instance (upgraded or deleted by another tab, closed by the browser, a newer schema
  stamped meanwhile).
- `withWebLock`: the Web Locks API as a function, for what must run in one tab at a time.
- `package:dudko_agent_store_indexeddb/conformance.dart`: the test hooks of the contract (a manual
  clock, `dump`, `load`, `crashAfter`), kept out of the production API.
