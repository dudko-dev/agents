# @dudko.dev/agent-store-indexeddb

The agent's storage in a browser, as the shared storage contract defines it: **chats and their
messages, the agent's own session memory, runs and their journal, files, blobs, skills, lessons,
memory facts, settings, the search index** - over one IndexedDB database, for the web app, the
Chrome extension and any TypeScript host. It implements the ports of the contract
([`packages/agent-protocol/storage`](../agent-protocol/storage), version 1): 68 operations, and
every scenario of the contract and every chat-merge case passes on it in a real browser.

Private to the monorepo (never on npm), the TypeScript sibling of
[`dudko_agent_store_indexeddb`](../agent-store-indexeddb-dart): the same operations, the same
answers, the same errors, **the same layout** - one object store per table, keyPath `_pk`,
secondary indexes `_i_<name>`, schema version 1, keys remapped by `ck`. It is one schema, not one
database: each app keeps its data in a database of its own (the web app and the Chrome extension
in `agent-app-store`, the Flutter web app in its own), nothing opens another app's database, and
data moves between them through the backup, whose format is the contract's.

It has no UI and no dependency on the agent itself. The only runtime dependency is
[`idb`](https://github.com/jakearchibald/idb) 8 (ISC). No `ajv`, no `eval`: the arguments of
every call are checked by a small interpreter of the contract's schema (CSP-safe), held to `ajv`
by a differential test.

## Using it

```ts
import { IndexedDbStorage } from '@dudko.dev/agent-store-indexeddb'

const storage = await IndexedDbStorage.open('agent-app-store', {
  onBlocked: () => showCloseTheOtherWindows(),
})

await storage.call('chats.put', { id: 'c1', title: 'Hello', createdAt: now, contentAt: now })
const page = await storage.call('chats.list', { limit: 20 })

// What this tab committed (one notice per call that COMMITTED, never a value) ...
const off = storage.onNotice((n) => console.log(n))
// ... and what other tabs of the origin committed, told on a BroadcastChannel.
storage.onRemoteNotice((r) => console.log(r.from, r.notice))
// The database was taken from under this instance: show the reload screen.
storage.onDetached((d) => console.log(d.reason, d.code))
await storage.close()
```

A call takes the operation's name from
[`spec/ports.json`](../agent-protocol/storage/spec/ports.json) and its arguments as plain JSON; the
answer is plain JSON. A refused call throws a `StorageError` with one of the contract's codes
(`invalid_argument`, `invalid_cursor`, `not_found`, `blob_missing`, `blob_mismatch`,
`inline_too_large`, `schema_too_new`). Two codes are this package's own: `quota_exceeded` (the
browser refused a write for lack of space; nothing was written) and `internal`. Opening can fail
with `store_unusable` (no IndexedDB in this context, a database whose schema this code cannot tell,
a database another tab deleted).

Also public: `IndexedDbStorage.exists(name)` (`'yes' | 'no' | 'unknown'`),
`IndexedDbStorage.deleteDatabase(name, onBlocked?)` (what a move and a "delete everything" need),
and `withWebLock(name, body, options)` - the Web Locks API as a function, for what must run in one
tab at a time (the move of an older store's data, a session's run). The operations themselves never
need it: a call is one transaction. `./conformance` has `ConformanceStore`, the test hooks
(`clock.*`, `conformance.*`); the production store refuses them.

### What the host is told, and when

- **`exists(name)` says yes, no or unknown.** It asks the browser's list of databases
  (`indexedDB.databases()`), which Firefox before 126 does not have: there the answer is
  `unknown`, never `no`. A host that has to decide on "it is not there" opens the database and
  looks at what is in it instead.
- **`open(name, { onBlocked })`** is told when the opening has to wait because a tab of an OLDER
  release holds the database open and does not close it: the host says "close the other windows
  of the app". A signal, not a failure: the wait has no time limit and ends the moment that tab
  lets go.
- **`onDetached`** fires once when the database is taken from under an instance: another tab is
  upgrading it (`upgradedElsewhere`: reload, this code is the older one), another tab or this page
  deleted it (`deleted`), the browser closed the connection (`closedByBrowser`: the person cleared
  the site's data), or a write found a newer schema stamped meanwhile (`newerSchema`). The
  connection is closed and every call after fails with `StoreDetached.code`, so a host shows its
  reload screen at once instead of on the next failed save.

## What the database is

- **One call, one transaction** over the object stores the operation names: all of it or none.
  Two writers whose stores overlap run one after the other, so the read-merge-write of
  `messages.saveChat` from two tabs cannot interleave and no run is lost. Nothing inside a
  transaction waits for anything that is not an IndexedDB request (a timer, a fetch, a lock): the
  browser would commit it early. That is why SHA-256 is synchronous here (`src/sha256.ts`) and
  `crypto.subtle` is not used inside a call.
- **Strings sort by code point.** IndexedDB compares keys by UTF-16 code unit, the contract by code
  point; the two differ for characters outside the Basic Multilingual Plane. Keys are remapped
  (`ck`) so that IndexedDB's order IS the contract's; the original strings stay in the row.
- **Blobs in parts**: `blobs.begin`, `blobs.putPart` (each its own transaction), `blobs.commit`
  (one pass: no gap, then the size, then the SHA-256; one transaction marks the blob complete and
  writes its manifest of part lengths). A complete blob is judged by its manifest and its part
  rows; a damaged one answers `blob_missing`, never short bytes, and a new `blobs.put` heals it.
  Nobody holds an unfinished set: the collector removes it after more than the 24 h grace.
- **Notices** go out only after the transaction completed, once per call, never for a failed or
  empty call, and carry kind, operation and key, never a value. A tab tells the others on a
  `BroadcastChannel` named `dudko-agent-store:<database>`.
- **Cursors** are bound to their operation and to a hash of the owner and the arguments.
- **Durability** is the browser's default (relaxed in Chromium): a committed call survives a crash
  of the page, a crash of the machine may lose the last moments. An app that cannot afford an
  eviction asks `navigator.storage.persist()`.

## Moving the previous release's data (`./move`)

The React app, and the Chrome extension built from it, kept their data in nine IndexedDB databases
and two `localStorage` keys. `moveFromIdb` copies it once into the store of this package. Nothing
calls it yet: the app switch is a later change, and this one is behaviour-inert.

```ts
import { moveFromIdb } from '@dudko.dev/agent-store-indexeddb/move'

const report = await moveFromIdb({
  backend: storage,
  parseSkill, // the app's own parser of a SKILL.md (the core's `parseSkillMarkdown`): injected, so
  //             this package, which is private, does not depend on the agent packages
  freezeOldTabs: () => tellOtherTabs('wiped'), // old tabs that keep data in localStorage stop
  hooks: { onWaiting, onBlocked, onDetached, onProgress },
})
```

| Old                                                          | New                                                                                                                                                                         |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent-app-chats` / `chats`                                  | `chats` + `messages` (a message with no id gets the contract's `legacy-...` id, a repeated one `~k`; `ord` 1..n; `contentAt` = the old `updatedAt`; `usage` = `totalUsage`) |
| `agent-app` / `sessions`                                     | `session` (the agent's transcript of a chat, in 1 MiB chunks)                                                                                                               |
| `agent-app` / `runs`                                         | `runs`                                                                                                                                                                      |
| `agent-app-files` / `files`                                  | `files`, namespace `workspace`                                                                                                                                              |
| `agent-app` / `files`                                        | `files`, namespace `core`                                                                                                                                                   |
| `agent-app-skills` / `files`                                 | `skills` (a skill and the text files beside it, as one row)                                                                                                                 |
| `agent-app-lessons` / `files`                                | `lessons` (`SKILL.md` + `.origin.json` as one row); `/undo/<name>.json` in `kv` namespace `lesson-undo`                                                                     |
| `agent-app-memory` / `facts`                                 | `memory`                                                                                                                                                                    |
| `agent-app-models` / `models`                                | `kv` namespace `models`, one key per provider                                                                                                                               |
| `agent-app-voices` / `clips`                                 | `files`, namespace `voices` (the clip is a blob)                                                                                                                            |
| `agent-app-knowledge` / `vectors` + `meta`                   | `vectors` (the index's model first); `docs` and `chunks` are not moved: the index is built again                                                                            |
| `localStorage` `agent-app:settings`, `agent-app:last-backup` | `kv` namespace `settings`, keys `app` and `last-backup`                                                                                                                     |
| `agent-app` / `keys`, `secrets`                              | **stay**, never read (the vault)                                                                                                                                            |
| `localStorage` `agent-app:mcp-servers`, the service keys     | **stay**                                                                                                                                                                    |

What each rule stands on (every one has a test in `e2e/move.spec.ts` or `tests/move-*.test.ts`, and a
mutation check):

- **The old side is read only.** Every old database is opened at the version the NEXT release opens it
  at (`OLD_DATABASES`: one above `PREVIOUS_VERSIONS`), which is what shuts the previous release out:
  its `indexedDB.open(name, previous)` fails with `VersionError`. A database that was not there is
  created empty at that version, so that no old tab can create it later. A connection the browser or
  another tab takes away (`versionchange`, `close`) stops the move (`MoveDetached`); `onblocked` is
  surfaced (`hooks.onBlocked`), never a failure.
- **The keystore stays in use.** `agent-app` is not an old database after the move: the vault of the
  next release opens it at the bumped version and reads and writes `keys` and `secrets` (the
  provider keys, MCP headers and OAuth tokens) as before. The move never opens those two stores
  (`NEVER_READ`; the tests record every transaction the move makes), and a move that failed after the
  bump leaves them readable and writable by the next release's code too.
- **One store at a time, in key order, resumable.** Each store keeps its place (`importState`, places
  `idb:<db>.<store>`) and a fingerprint of the old store (count and a sum of SHA-256 digests); a
  store that is done is looked at again and moved again if the old store changed. The move runs under
  its own Web Lock (`agent-app-move`): a second tab waits (`hooks.onWaiting`) and finds it done.
- **Reconciled, not trusted.** After a store is written every record is planned again, read back
  through the ports and compared by canonical-JSON digest; a row that does not read back is written
  again, and one that still does not stops the move (`MoveMismatch`) with nothing marked done.
  `@complete` is written last, only after the last look at whether another run finished first.
- **A record the old store lost since** (a chat the person deleted while the move was stopped) is
  removed from the new store, using the snapshot the move keeps of what it wrote (`move~state`): the
  rows the move wrote, never a row of the app's own.
- **Nothing is chosen for the person.** Settings are copied as the JSON that was stored: no default
  filled in (the approval mode the person never chose stays unchosen), no migration of an old
  version, no row for a key that was not set; a value that is not JSON, not an object, or a
  `last-backup` that is not a time is kept whole beside, never used.
- **What the ports have no place for is carried, not dropped**: `kv` namespace `legacy.<db>.<store>`
  holds a chat's unknown fields (`@ids`, `@nulls`, `@messages`), the old modified time of a file, a
  voice's `savedAt`, and the records the old reader skipped (a skill that is not named as its folder,
  a stray file, a lesson whose origin is not JSON). "Delete everything" deletes the whole database,
  so they go with it.
- **A file's modified time.** The ports take no time on `files.put` (the backend stamps the move's
  own), so a moved file has the day of the move as its time. The old time is kept in the file's
  leftover row (`legacy.<db>.<store>`, `updatedAt`) beside `@moved: { size, sha256 }`, what the file
  was at the move, so that a later restore of the dates can tell a file changed since. Files are
  written in the order of their old times, so that "newest first" lists stay sensible.
- **Roll forward only.** After the first successful start of the release that calls the move, the
  previous release can no longer open its databases, and the new release must not be rolled back to
  it: those people would see a blank page. A fault is mended by a newer release.

## Tests

```bash
pnpm --filter @dudko.dev/agent-store-indexeddb typecheck
pnpm --filter @dudko.dev/agent-store-indexeddb format:check
pnpm --filter @dudko.dev/agent-store-indexeddb schema:check   # the generated argument schema is current
pnpm --filter @dudko.dev/agent-store-indexeddb test           # Node: the pure parts (order, cursors, SHA-256, merge, validator)
pnpm --filter @dudko.dev/agent-store-indexeddb test:e2e       # Chromium: the engine, and the whole contract
```

The browser tests serve a page bundle (`build/page.js`, made by `build:pages` with esbuild) on the
fake secure origin `https://dudko-store.test` through Playwright's `page.route`, so IndexedDB, Web
Locks and BroadcastChannel are the browser's own. `e2e/contract.spec.ts` runs the contract's
runner with `tool/browser-harness.ts` as the harness (the 25 scenarios) and `tool/merge-cases.ts`
(the chat-merge cases); `e2e/tabs.spec.ts` runs two and three real tabs of one browser saving one
chat at the same time (no run is lost). The browser is Playwright's Chromium; set `DUDKO_STORE_CHROME` to use another
executable.

`e2e/move.spec.ts` runs the move against the previous and the next release's OWN storage code
(`web/legacy/entry.ts`: the core's file system and vault, the chat history, the app's own databases,
bundled by `build:pages` from the sources of `agent-web` and `agent-web-ui` into `build/legacy.js` and
`build/next.js`, each with its release's `DB_VERSION`s): the previous release writes the old data, and
the next one must still read and write the keys after the move.

## Known limits

- Verified in Chromium only. Firefox and Safari are not in the repository's CI.
- It runs on a page's main thread or a worker with IndexedDB; Web Locks is optional
  (`webLocksAvailable()`).
- The origin's storage belongs to the browser: a private window may refuse a database
  (`store_unusable`), and a browser may evict an origin's data under pressure.
- **A blob's commit holds everything up while it hashes.** `blobs.commit` (and `blobs.put`, which
  commits in the same call) computes the SHA-256 of the whole blob synchronously inside the write
  transaction: a transaction cannot wait for `crypto.subtle`, which would let it commit under the
  hash. It costs about 0.8 s per 100 MB on a desktop (0.88 s measured in Chromium on a shared
  Linux machine: 93 ms for 10 MB, 458 ms for 50 MB, 880 ms for 100 MB), and for that time **the
  thread of the page that commits does not run** (no paint, no input), and **every writer of every
  tab waits** for the transaction (a one-row `kv.put` from another connection waited the whole
  commit: 878 ms behind a 100 MB one). Parts are uploaded one per transaction and do not block
  anyone; only the commit does. A host that stores large blobs (a file of the person's, a clip)
  does it from a worker, or accepts the pause, and tells the person what it is doing.
  The move writes the old files this way, and was measured with real ones (a second tab writing one
  row every 4 ms while the move ran: `e2e/move-measure.spec.ts`, skipped unless
  `DUDKO_MEASURE=1`): a file of 10 MB - the app's own limit for a file - delayed one write by up to
  about 90 ms (under 10 ms idle), a file of 50 MB by up to about 440 ms, and the 99th percentile of
  the writes stayed near 10 ms. The app is to show a waiting screen while it moves, so nothing of
  it writes meanwhile.

MIT.
