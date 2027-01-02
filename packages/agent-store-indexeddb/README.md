# @dudko.dev/agent-store-indexeddb

[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-store-indexeddb.svg)](https://www.npmjs.com/package/@dudko.dev/agent-store-indexeddb)
[![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-store-indexeddb.svg)](https://www.npmjs.com/package/@dudko.dev/agent-store-indexeddb)
[![license](https://img.shields.io/npm/l/@dudko.dev/agent-store-indexeddb.svg)](https://github.com/dudko-dev/agents/blob/main/LICENSE)
[![last commit](https://img.shields.io/github/last-commit/dudko-dev/agents.svg?path=packages%2Fagent-store-indexeddb)](https://github.com/dudko-dev/agents/commits/main/packages/agent-store-indexeddb)
[![release](https://img.shields.io/github/v/release/dudko-dev/agents.svg?filter=agent-store-indexeddb-v*&label=release)](https://github.com/dudko-dev/agents/releases)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/store-indexeddb/) · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent-store-indexeddb)

The agent's storage in a browser, on IndexedDB: **chats and their messages, the agent's session
memory, runs and their journal, files, blobs, skills, lessons, memory facts, settings and the
search index**, in one database. Every operation is `storage.call(op, args)` with plain JSON in and
plain JSON out, as version 1 of the
[dudko.dev storage contract](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/README.md)
defines it.

- One transaction per call: all of it or none.
- Two tabs saving one chat merge it; no turn of either is lost.
- Large bytes in parts, checked by their SHA-256.
- A change notice for every committed call, to this tab and to the other tabs of the origin.
- One runtime dependency, [`idb`](https://github.com/jakearchibald/idb). No `eval`, so it runs
  under a strict Content-Security-Policy and in a Manifest V3 extension.

The Dart package
[`dudko_agent_store_indexeddb`](https://pub.dev/packages/dudko_agent_store_indexeddb) has the same
operations, errors and database layout.

<!-- family -->
## The family

One planning loop: two agents, the layers that put its chat on a page, the storage and server
contract behind them, and a native audio module for a desktop host. Every package has its page at
[agent.dudko.dev/docs](https://agent.dudko.dev/docs/). The
[live demo](https://agent.dudko.dev/demo/) and the [app](https://agent.dudko.dev/app/) are built
on them.

| Package | What it is |
| --- | --- |
| [`@dudko.dev/agent`](https://agent.dudko.dev/docs/node/) | The agent in Node: stdio and HTTP MCP servers, OAuth 2.1, a REPL CLI, persistence and resume |
| [`@dudko.dev/agent-web`](https://agent.dudko.dev/docs/browser/) | The same agent in a browser tab, with no backend: your own key or a local WebGPU model |
| [`@dudko.dev/agent-web-ui`](https://agent.dudko.dev/docs/ui/) | Its chat with no framework: the state, a controller, labels in 33 languages, Markdown |
| [`@dudko.dev/agent-web-react`](https://agent.dudko.dev/docs/react/) | React: the `useAgent` hook and a ready chat panel |
| [`@dudko.dev/agent-web-element`](https://agent.dudko.dev/docs/element/) | `<dd-agent-chat>`: the whole chat as a web component, for a page on any stack |
| [`@dudko.dev/agent-web-vue`](https://agent.dudko.dev/docs/vue/) | Vue 3: the `useAgent()` composable |
| [`@dudko.dev/agent-web-angular`](https://agent.dudko.dev/docs/angular/) | Angular: `injectAgent()`, the chat state as signals |
| [`@dudko.dev/agent-web-svelte`](https://agent.dudko.dev/docs/svelte/) | Svelte 4 and 5: `createAgent()`, the chat state as a store |
| **[`@dudko.dev/agent-store-indexeddb`](https://agent.dudko.dev/docs/store-indexeddb/)** (this package) | The agent's storage in a browser: chats, runs, files and settings in one IndexedDB database |
| [`@dudko.dev/agent-protocol`](https://agent.dudko.dev/docs/protocol/) | The HTTP + SSE API of an agent backend and the storage contract, with conformance runners |
| [`@dudko.dev/agent-audio-native`](https://agent.dudko.dev/docs/audio-native/) | Microphone, loudspeaker and echo cancellation for a Node or Electron host: a native module |
<!-- /family -->

## Install

```bash
npm install @dudko.dev/agent-store-indexeddb
```

It runs where IndexedDB is: a page, a worker, an extension page. ESM and CommonJS builds, with
TypeScript types. [`@dudko.dev/agent-web`](https://www.npmjs.com/package/@dudko.dev/agent-web)
(1.10.0 or newer) is needed only for the [`./vfs`](#the-agents-file-system-on-the-store-vfs)
subpath.

## A complete example

```ts
import { IndexedDbStorage, StorageError } from '@dudko.dev/agent-store-indexeddb'

interface Stored {
  msgId: string
  json: { role: string; content: string }
}

const storage = await IndexedDbStorage.open('my-agent')

// One notice for every call that committed: what changed, never a value.
storage.onNotice((n) => console.log('changed', n.kind, n.op, n.key))
// The database was taken from under this instance (another tab upgraded or deleted it).
storage.onDetached((d) => console.log('reload the page:', d.reason))

// Save a chat as this window sees it. Saved from two tabs, it is merged in one transaction.
const now = Date.now()
await storage.call('messages.saveChat', {
  id: 'chat-1',
  title: 'Hello',
  createdAt: now,
  contentAt: now,
  messages: [
    { json: { id: 'msg-0', role: 'user', content: 'Hello' } },
    { json: { id: 'msg-1', role: 'assistant', content: 'Hi.' } },
  ],
})

const chats = (await storage.call('chats.list', { limit: 20 })) as {
  items: { id: string; title: string }[]
}
console.log(chats.items.map((c) => c.title)) // ['Hello']

const messages = (await storage.call('messages.list', { chatId: 'chat-1' })) as { items: Stored[] }
console.log(messages.items.map((m) => `${m.json.role}: ${m.json.content}`))

// A file: its bytes are in the catalogue entry (base64), up to 65 536 of them.
await storage.call('files.put', {
  ns: 'workspace',
  path: 'notes.txt',
  mime: 'text/plain',
  encoding: 'utf8',
  inline: btoa('a note'),
})

// A setting.
await storage.call('kv.put', { ns: 'settings', key: 'theme', json: 'dark' })

// A refused call throws a StorageError with the contract's code, and changes nothing.
try {
  await storage.call('chats.rename', { id: 'no-such-chat', title: 'x' })
} catch (e) {
  if (e instanceof StorageError) console.log(e.code) // 'not_found'
}

await storage.close()
```

Load it through your bundler in a page. To run it in Node (a script, a test), IndexedDB comes from a
polyfill: `npm install fake-indexeddb`, and make `import 'fake-indexeddb/auto'` the first line.
Nothing is kept when the process ends.

## API

### `IndexedDbStorage`

| Member                                | What it does                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `IndexedDbStorage.open(name, opts?)`  | Opens the database `name`, creating it. Each app uses a name of its own.                            |
| `call(op, args?)`                     | One operation of the contract, in one transaction. Answers plain JSON (`unknown` in TypeScript).    |
| `onNotice(fn)`                        | What this instance committed: `{ kind, op, key?, namespace? }`. Returns the unsubscribe function.   |
| `onRemoteNotice(fn)`                  | The same from other tabs and windows of the origin: `{ from, notice }`.                             |
| `onDetached(fn)`, `detached`          | The database was taken from under this instance: every later call fails.                            |
| `close()`                             | Closes the connection.                                                                              |
| `scrubTombstones()`                   | Blanks what deleted rows still hold. `open` runs it once, 3 s later.                                |
| `IndexedDbStorage.exists(name)`       | `'yes'`, `'no'`, or `'unknown'` where the browser cannot list its databases.                        |
| `IndexedDbStorage.deleteDatabase(name, onBlocked?)` | Deletes the whole database.                                                           |

Options of `open`:

- `onBlocked()` - the opening waits because a tab of an older release holds the database open. A
  signal ("close the other windows"), not a failure.
- `scrubAfter` - milliseconds before the first `scrubTombstones()`, or `false`. Default 3000.
- `clock()` - the time used for `updatedAt` and the blob grace, for tests.

`onDetached` says why: `upgradedElsewhere` (reload: this code is the older one), `deleted`,
`closedByBrowser` (the person cleared the site's data) or `newerSchema`.

### Operations

The operations, their arguments, answers and errors are
[`spec/ports.json`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/spec/ports.json),
also published in [`@dudko.dev/agent-protocol`](https://www.npmjs.com/package/@dudko.dev/agent-protocol).

| Group                       | Operations                                                                        |
| --------------------------- | --------------------------------------------------------------------------------- |
| `chats`, `messages`         | chat headers and messages; `messages.saveChat` saves a chat and merges it         |
| `session`                   | the agent's own transcript of a chat                                              |
| `runs`                      | run snapshots and their call journal, for resume                                  |
| `files`, `blobs`            | a catalogue of files by namespace and path; bytes by SHA-256, whole or in parts   |
| `skills`, `lessons`         | a skill or a lesson with the files beside it                                      |
| `memory`, `kv`              | memory facts; settings by namespace and key                                       |
| `search`, `vectors`         | the search index: documents, chunks and their vectors                             |
| `importState`, `tombstones` | the place of an import; purging what was deleted                                  |
| `store`                     | the schema version, reopening                                                     |

Every list is paged: `{ limit, cursor }` in, `{ items, next? }` out; 50 items by default, at most 500. Rows belong to an `owner` (`'local'` when a call names none).

### Errors

A refused call throws a `StorageError` with `code`: `invalid_argument`, `invalid_cursor`,
`not_found`, `blob_missing`, `blob_mismatch`, `inline_too_large`, `model_mismatch`,
`schema_too_new`, and two of this package's own: `quota_exceeded` (the browser has no room; nothing
was written) and `internal`. Opening can fail with `store_unusable` (no IndexedDB here, or a
database this code cannot use). The codes are also in `ErrorCode`.

### Helpers

- `putBlob(storage, bytes)` - puts bytes in as a blob, in parts; returns its SHA-256.
- `withWebLock(name, body, options?)`, `webLocksAvailable()` - the Web Locks API as a function, for
  what must run in one tab at a time. The operations do not need it.
- `bytesToBase64`, `base64ToBytes`, `compareCodePoints`, `readAllPages`, `inOrder`, `turns`,
  `keyOf`, `asObject` - what a host's own stores over `call` use.
- `plain`, `unplain`, `encodeStored`, `encodeCopy` - one JSON encoding of dates, bytes, maps and
  blobs, for values that JSON has no word for.
- Constants: `SCHEMA_VERSION`, `STORAGE_PROTOCOL_VERSION`, `INLINE_MAX_BYTES`, `PAGE_DEFAULT`,
  `PAGE_MAX`, `ID_MAX_CHARS`, `BLOB_GRACE_MS`, `DEFAULT_OWNER`, `PACKAGE_VERSION`.

### The agent's file system on the store (`./vfs`)

```ts
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import { IndexedDbStorage } from '@dudko.dev/agent-store-indexeddb'
import { PortVfsStore } from '@dudko.dev/agent-store-indexeddb/vfs'

const storage = await IndexedDbStorage.open('my-agent')
const files = new VirtualFileSystem({
  store: new PortVfsStore(storage, { ns: 'workspace', dbName: 'my-agent-files' }),
})

await files.write('report.md', '# Done')
console.log((await files.read('report.md'))?.content)
```

`PortVfsStore` is the `VfsStore` of `@dudko.dev/agent-web` over `files.*` and `blobs.*`. The file
system's default namespace is `ns`, any other one is `ns.<name>`; a file of at most 65 536 bytes is
in its entry, a larger one is a blob. `dbName` is the name its `files` notices go out under.
`putEntry` and `readEntry` write and read one entry's bytes; `turnsOf(storage)` is the queue the
stores over one backend share.

### `./conformance`

`ConformanceStore` is the same engine for running the contract's scenarios: its clock moves only by
`clock.set` and `clock.advance`, it has the `conformance.*` hooks, and `ConformanceStore.open(name)`
deletes the database `name` first. Not for an app: `IndexedDbStorage` refuses those operations.

### `./move`

`moveFromIdb` copies, once, the data that the app and the Chrome extension of agent.dudko.dev keep in
IndexedDB databases and `localStorage` keys of their own into a store of this package. An app that
never had those databases does not need it.

## What the database is

- **One call, one transaction** over the object stores the operation names: all of it or none.
  Two writers whose stores overlap run one after the other, so the read-merge-write of
  `messages.saveChat` from two tabs cannot interleave and no run is lost. Nothing inside a
  transaction waits for anything that is not an IndexedDB request (a timer, a fetch, a lock): the
  browser would commit it early. That is why SHA-256 is synchronous here and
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
  1 000 000 characters of them for a database. Without `localStorage`, or past that room, the
  delete answers `quota_exceeded` and nothing of it happens: a host says so. The scrub is not made
  that way: refused, it stops until the next opening. A host that removes the database
  itself, not through `deleteDatabase`, loses nothing: the marks of a database that is gone are
  dropped at the next opening. Rows of a few tens of kilobytes live in the engine's own log, and
  their room comes back only when the browser next compacts it; blob parts are files and go at
  once.
- **A write refused for room is tried once more** (the contract, "A write refused for room"),
  after one transaction has removed bytes nothing references: first what deletes released, listed
  in `localStorage` under `dudko-agent-store:<database>:free:…` (bytes last put a minute ago or
  more), then what nobody has touched for an hour; never a blob the call names, at most 100.
- **Cursors** are bound to their operation and to a hash of the owner and the arguments.
- **Durability** is the browser's default (relaxed in Chromium): a committed call survives a crash
  of the page, a crash of the machine may lose the last moments. An app that cannot afford an
  eviction asks `navigator.storage.persist()`.

## Limits

- It needs IndexedDB. Its contract tests run in Chromium.
- `exists()` answers `unknown` in a browser without `indexedDB.databases()` (Firefox before 126).
- The data belongs to the browser's origin: a private window may refuse a database
  (`store_unusable`), and a browser may evict an origin's data under pressure. An app that cannot
  afford that asks `navigator.storage.persist()`.
- Nothing is encrypted at rest. Keys and tokens do not belong in it.
- A commit of a large blob computes its SHA-256 inside the write transaction: about 0.8 s per
  100 MB on a desktop, during which the committing thread does not run and writers of every tab
  wait. Store large files from a worker.
- One layout, schema version 1. A database of a newer schema is refused (`schema_too_new`) and left
  as it is.

## License

MIT
