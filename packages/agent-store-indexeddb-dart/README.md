# dudko_agent_store_indexeddb

The agent's storage in a browser, as the shared storage contract defines it: **chats and their
messages, the agent's own session memory, runs and their journal, files, blobs, skills, lessons,
memory facts, settings, the search index** - over one IndexedDB database, for Dart on the web
(dart2js and dart2wasm). It implements the ports of the contract
([`packages/agent-protocol/storage`](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol/storage),
version 1): every operation but the optional `messages.patchChat`, `vectors.forget`,
`vectors.get` and `vectors.delete`, and every scenario of the contract but the two of those passes
on it in a real browser.

It has no UI and no dependency on the agent itself - a host (the Flutter package, an app) calls the
ports. It is the web sibling of
[`dudko_agent_store_sqlite`](https://pub.dev/packages/dudko_agent_store_sqlite): the same
operations, the same answers, the same errors.

## Using it

```yaml
dependencies:
  dudko_agent_store_indexeddb: ^0.1.1
```

```dart
import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart';

final storage = await IndexedDbStorage.open('dudko-agent-store');

await storage.call('chats.put', {'id': 'c1', 'title': 'Hello', 'createdAt': now, 'contentAt': now});
final page = await storage.call('chats.list', {'limit': 20});

// What this tab committed (one notice per call that COMMITTED, never a value) ...
storage.notices.listen((n) => print(n));
// ... and what other tabs of the origin committed, told on a BroadcastChannel.
storage.remoteNotices.listen((r) => print('${r.from}: ${r.notice}'));
await storage.close();
```

A call takes the operation's name from
[`spec/ports.json`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/spec/ports.json)
and its arguments as plain JSON; the answer is plain JSON. A refused call throws a `StorageError`
with one of the contract's codes (`invalid_argument`, `invalid_cursor`, `not_found`,
`blob_missing`, `blob_mismatch`, `inline_too_large`, `schema_too_new`). Every call's arguments are
checked against the contract's schema, whatever the caller is. Two codes are this package's own
(`IdbErrorCode`): `quota_exceeded` (the browser refused a write for lack of space; nothing was
written) and `internal` (IndexedDB failed in a way the contract has no word for). Opening can fail
with `store_unusable` (no IndexedDB in this context, a database whose schema this code cannot
tell, a database another tab deleted).

`package:dudko_agent_store_indexeddb/ports.dart` re-exports `package:dudko_agent_store/ports.dart`
(pure Dart): the constants, `StorageError`, `StorageNotice`, the `StorageBackend` interface, the key
rule and the contract's id and ordering helpers. A host that only types its calls against the ports
depends on [`dudko_agent_store`](https://pub.dev/packages/dudko_agent_store) and takes the backend
as an argument; the app adds this package and passes it in.

Also public: `IndexedDbStorage.exists(name)` and `IndexedDbStorage.deleteDatabase(name)` (what a
migration and a "delete everything" need), and `withWebLock(name, body)` - the Web Locks API as a
function, for what must run in one tab at a time (the move of an older store's data, a session's
run). The operations themselves never need it: a call is one transaction.

### What the host is told, and when

Three things happen to a store that a host puts on a screen, so each is a signal and not a failure
found on the next save:

- **`exists(name)` says yes, no or unknown** (`Existence`). It asks the browser's list of databases
  (`indexedDB.databases()`), which Firefox before 126 (the ESR 115) does not have: there the answer
  is `Existence.unknown`, never `no`. A host that has to decide on "it is not there" (a fresh
  install, nothing to move) opens the database and looks at what is in it instead; treating
  "cannot tell" as "none" makes a database over one it could not see.
- **`IndexedDbStorage.open(name, onBlocked: ...)`** is told when the opening has to wait because a
  tab of an OLDER release holds the database open and does not close it (it ignores
  `versionchange`; sembast_web is one): the host says "close the other windows of the app". It is a
  signal, not a failure: the opening is not given a time limit and goes through the moment that
  tab lets go. The current schema (version 1) never needs an upgrade, so it is only told by the
  release that has one; the callback is tested with an upgrade a test asks for.
- **`storage.onDetached`** (a broadcast `Stream<StoreDetached>`, and `storage.detached` for a
  listener that came late) fires once when the database is taken from under an instance:
  another tab is upgrading it (`upgradedElsewhere`: reload, this code is the older one), another tab
  or this page deleted it (`deleted`), the browser closed the connection (`closedByBrowser`: the
  person cleared the site's data), or a write found a newer schema stamped meanwhile
  (`newerSchema`). The instance's connection is closed and every call after fails with
  `StoreDetached.code` (`schema_too_new` or `store_unusable`), so a host shows its reload screen at
  once instead of on the next failed save. `store.reopen` attaches it again.

## What the database is

- **One call, one transaction.** Every operation runs in a single IndexedDB transaction over the
  object stores it names: it changes everything or nothing. IndexedDB runs two writers whose stores
  overlap one after the other, so the read-merge-write of `messages.saveChat` from two tabs cannot
  interleave and **no run is lost**: the second save merges what the first stored, by the
  contract's rules (a port of `reference/merge.ts`, held to the same fixtures; the merge is in
  `dudko_agent_store`). The repository's tests run this for real: two and three pages of one
  browser on one database, each saving the same chat at the same time (in lockstep and free
  running), and every run of every tab is in the chat exactly once, in the order of its turn.
  Nothing inside a transaction waits for anything that is not an IndexedDB request, or the
  browser commits it early.
- **Schema version 1 = IndexedDB version 1.** One object store per table of the contract, the SQL
  column names as the row's properties, JSON as text, booleans as 0 and 1, bytes as `Uint8Array`,
  one change counter per owner (`owner_state`), `legacy_key` for ids an older store had. A database
  of a NEWER version than this code knows is refused on opening (`schema_too_new`, with the version
  found where the browser can list databases) and left as it is; a tab that hears another one
  upgrade the database closes its connection and is refused from then on, rather than holding the
  upgrade back, and `onDetached` tells the host.
- **Strings sort by code point.** IndexedDB compares keys by UTF-16 code unit, the contract by code
  point, and the two differ for characters outside the Basic Multilingual Plane. Keys are remapped
  (the surrogate range moves above the one after it) so that IndexedDB's order IS the contract's;
  the original strings stay in the row. Lone surrogates are stored as they are.
- **Blobs in parts.** Bytes are stored as part rows, each written by `blobs.putPart` in a
  transaction of its own; `blobs.commit` checks them in one cursor pass (no gap, the size, the SHA-256) and
  in ONE transaction marks the blob complete and writes its manifest. A set that
  was never committed is not a blob: it is swept by `blobs.collect`. A blob nobody holds is kept
  for 24 hours from the last time it was used (`lastTouched`, which never goes back), then
  collected. `blobs.get` reads only the parts that overlap the range asked for, and a damaged blob
  (a part row gone or cut short, or one too many) answers `blob_missing` rather than short bytes; a
  new `blobs.put` heals it.
- **A large blob goes through `blobs.begin` / `blobs.putPart` / `blobs.commit`; `blobs.put` writes
  ONE part.** `blobs.put` is the contract's "begin, one part, commit" in one call: the whole bytes
  cross as one base64 string, are hashed on the page's thread and are stored as one IndexedDB value
  (about 0.75 s for 32 MB in Chromium). A host sends anything above the contract's inline limit (65,536
  bytes for a file) in parts (the contract's README, "Bytes in parts"): each part is its own small
  transaction, an upload that is cut resumes from the parts that are there (`blobs.begin` says
  which), and the host never has to hold or encode the whole file at once.
- **Commit and link are two transactions, as the contract has them.** `blobs.commit` makes a blob
  complete; the record that holds it (`files.put`, an attachment) and its `blob_refs` rows are
  written by that record's own call, in another transaction (the contract writes a reference "with
  the record that holds it"; `blobs.commit` takes no holder). A tab that dies, or a call that
  fails, between the two leaves a complete blob nobody holds: an orphan. Nothing reads it, and
  `blobs.collect` removes it once nobody has touched it for 24 hours (the commit touched it last, so
  the record has a day to arrive). It is the one place where bytes and the record that names them
  are not one atomic step; it is the contract's, the same for every backend, and the grace is what
  covers it.
- **Notices.** A tab tells the others what it committed on a `BroadcastChannel` named
  `dudko-agent-store:<database>`: the notice's kind, operation and key, never a value, and only
  after the transaction completed. A failed or empty call tells nobody.
- **Hashing.** SHA-256 is pure Dart (`package:crypto`, in chunks so the page stays responsive): a
  `blobs.put` of 32 MB takes about 0.75 s in headless Chromium (dart2js, `-O1`; the figure
  includes decoding the base64 and the write). The hashing runs on the page's thread, between
  the transactions' requests; a host that moves large files should send them in parts.
- **Durability.** Transactions use the browser's default durability (relaxed in Chromium): a
  committed call survives a crash of the page, and a crash of the machine may lose the last
  moments. A browser that evicts the origin's storage takes the database with it; an app that
  cannot afford that asks for persistent storage (`navigator.storage.persist()`).
- **A deleted row holds its key and nothing else** (the contract, "What a tombstone holds"),
  blanked in the delete's own transaction. Rows deleted before that, or by an older build open in
  another tab, are blanked by `tombstones.scrub`: `open` runs it once, 3 s after the opening
  (`scrubAfter`), 100 rows a transaction, and `scrubTombstones()` runs it on demand. What the
  browser's engine still holds on disk before it compacts is out of this package's reach.
- **A deleted chat's session goes with it** (the contract, "A deleted chat's session"):
  `chats.delete` removes it in its own transaction, at the quota too, and the scrub removes those
  left beside a chat's tombstone, never one whose chat has no row.
- **A delete goes through at the quota** (the contract, "A delete on a full store"). Chromium
  there refuses any transaction that puts, however small, and takes one that only removes. A
  refused delete is made again as removals only; the tombstones' marks are held in
  `localStorage` under `dudko-agent-store:<database>:mark:…` until they are written (at once if
  there is room, else before a later write, after a later delete or at an opening), at most
  1 000 000 characters of them for a database. Without `localStorage` (a worker, storage
  refused), or past that room, the delete answers `quota_exceeded` and nothing of it happens: a
  host says so. The scrub is not made that way: refused, it stops until the next opening. The
  marks of a database deleted some other way than `deleteDatabase` are dropped at the next
  opening. Rows of a few tens of kilobytes live in the engine's own log, and their room comes back
  only when the browser next compacts it; blob parts are files and go at once.
- **A write refused for room is tried once more** (the contract, "A write refused for room"),
  after one transaction has removed bytes nothing references: first what deletes released, listed
  in `localStorage` under `dudko-agent-store:<database>:free:…` (bytes last put a minute ago or
  more), then what nobody has touched for an hour; never a blob the call names, at most 100.

## Known limits

- Verified in Chromium only: every scenario of the contract and the merge cases run against the
  dart2js build, and the package's own browser tests run under dart2js and dart2wasm. Firefox and
  Safari are not in the repository's CI. The one thing this package leans on that engines could
  differ in is the lifetime of a transaction across a microtask (a request issued from a `Future`
  continuation after the previous request's callback). The specification fixes it; this package
  has not been run on another engine to confirm it.
- It runs on a page's main thread (`window.navigator.locks`); a worker is not supported yet.
- The origin's storage belongs to the browser: a private window may refuse a database
  (`store_unusable`), and a browser may evict an origin's data under pressure.
- The test hooks (`clock.*`, `conformance.*`) are not in the production store: they are refused.
  They live in `package:dudko_agent_store_indexeddb/conformance.dart` for tests.

MIT. See `NOTICE`.
