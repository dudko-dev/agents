# @dudko.dev/agent-store-indexeddb - maintainer notes

Not published with the package and not a page of the site. The rules of the code are in
[`CLAUDE.md`](CLAUDE.md); what a host does with the package is in the [`README.md`](README.md).

## Moving the previous release's data (`./move`)

The React app, and the Chrome extension built from it, keep their data in nine IndexedDB databases
and two `localStorage` keys when the store is off. `moveFromIdb` copies it once into the store of
this package.

```ts
import { moveFromIdb } from '@dudko.dev/agent-store-indexeddb/move'

const report = await moveFromIdb({
  backend: storage,
  parseSkill, // the app's own parser of a SKILL.md (the core's `parseSkillMarkdown`): injected, so
  //             this package does not depend on the core for it
  freezeOldTabs: () => tellOtherTabs('wiped'), // old tabs that keep data in localStorage stop
  hooks: { onWaiting, onBlocked, onDetached, onProgress, onWork }, // `onWork(0..1)`: for a bar
  estimate, // default: `navigator.storage.estimate()`; replaced in tests
  discard: async (why) => {
    // optional: an incomplete copy is in the way (`why`: 'ranOut' | 'noRoom'): delete the new database
    await storage.close()
    await IndexedDbStorage.deleteDatabase(name)
    return IndexedDbStorage.open(name) // 'noRoom' only: a fresh backend, to go on with in the same call
  },
  discardTimeoutMs: 10_000, // `discard` runs under the move's lock: it is given this long
})
```

It returns only when the move IS complete (the marker is written). Everything else is an error that
can be called again: `MoveMismatch` (a store did not read back as planned), `MoveUnsettled` (the old
data kept changing: see the last look), `MoveIncomplete` (another move finished some stores and not
the whole), `MoveNoRoom` (see room), `MoveDetached` (a connection to an old database was lost),
`MoveUnavailable` (no Web Locks).

The report of the call that completed the move also says what the host should **tell the person**:
`report.unreadable` (`{ total, keys: [{ store, key, error }] }`) lists the records whose bytes the
browser could not read (see below) - they were carried, not moved as what they were, and a
recording that cannot be read is a recording the person loses when the old databases are cleaned
up. The total is whole; the keys are listed up to `UNREADABLE_LISTED` (100) for each store. The
report of a call that finds the move already complete (`alreadyComplete`) has none: the old data
is not opened again, nothing is retried, and the carried rows (`unreadable:<key>` in
`legacy.<db>.<store>`) are the list that stays. `report.restarted` is true when this call removed
an incomplete copy of an earlier one and moved everything again (see room).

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
| `localStorage` `agent-app:settings`, `agent-app:last-backup` | `kv` namespace `settings`, keys `app` and `last-backup`; the settings' text as it was also at `previous-window`                                                             |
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
  Beside the fingerprint the move keeps the same count and sum over the records it could read whole,
  and the keys of the others (`move~state`): what a later removal of the old data is held to.
- **Reconciled, not trusted.** After a store is written every record is planned again, read back
  through the ports and compared by canonical-JSON digest; a row that does not read back is written
  again, and one that still does not stops the move (`MoveMismatch`) with nothing marked done.
  `@complete` is written last, after the last look at whether another run finished first (and after
  the look at the old data, next).
- **The last look: the bump does not shut everything out.** It shuts the previous release out of
  what it opens WITH a version (`VersionError`); it does not shut it out of an `indexedDB.open(name)`
  with none - the app's `dropKnowledgeVectors` ("Search by meaning" turned off) is one, and opens the
  bumped database as it is - nor of `localStorage`, which has no version. So before `@complete` every
  old store and both keys are fingerprinted once more, under the lock; what is not what was moved is
  moved again, and the look is repeated, at most `MOVE_LOOKS` (4) times. A move that is still seeing
  changes is `MoveUnsettled`: no marker, never "complete over data it has not seen". What is written
  between the last look and the marker is not seen; the old databases are never deleted, so it is
  kept there. That window runs from the moment the last look read each store to the marker, and it
  grows with the data (the look reads store by store, and the stores after it are read later than
  the ones before). When the index's vectors are dropped after the move saw them, the next look
  takes them out of the new store, and the model's name with them (`vectors.forget`).
- **Room, checked before anything is changed.** The new store is a copy, so the data is there twice.
  Before the old databases are bumped, under the lock, the move measures what it will read (each
  old database opened as it is, never at a version: nothing is created or upgraded; the vault is not
  measured) and asks `navigator.storage.estimate()`: at least twice the measured size must be free.
  `MoveNoRoom` has a reason of its own for "not enough room" (`noRoom`, with the numbers) and for
  "the browser cannot say" (`noEstimate`: never taken for room); both leave the old data and the
  previous release exactly as they were. Nothing is measured when there is nothing to move. The
  estimate is an estimate: a write that still fails for lack of room (`ranOut`) gives the space back
  when the host passes `discard` (the new database is deleted, the move starts clean next time,
  `discarded: true`); without it what was moved stays and the move is resumable
  (`discarded: false`).
  - **A resumed move asks for what is left.** The part already copied is in `usage`, so wanting twice
    the whole again on top would refuse for ever a move that has little left to write. On a resume
    the need is twice what is still to move: the steps not saved as done (a step half done counts
    whole). If even that is refused and an incomplete copy exists, the host's `discard` is called
    (once for the call), the room is estimated once more against the whole, and where it fits the
    move goes on in the same call from nothing (`report.restarted`; `discard` answers the new
    backend to go on with, or nothing - then the call ends with `noRoom`, `discarded: true`, and
    the next one starts clean). Still refused: `noRoom` with `discarded: true`, no loop. Without
    `discard` the copy stays.
  - **`discard` is held to what makes it safe.** It is never called when `@complete` is there or
    cannot be read - the marker is read again right before - and it runs under the move's lock, so
    it is given `discardTimeoutMs` (10 s); when it does not finish in time or throws, the move says
    `discarded: false` and the copy stays. Only a host that has written nothing of its own to the
    new store may give it.
  - **Where this does not help.** A browser with no `navigator.storage.estimate` is `noEstimate`:
    the move is never attempted there and the app stays on the old data (no copy, no risk, no
    move).
- **One unreadable record does not block the move for good.** A `Blob` of a record whose bytes the
  browser cannot read (`NotReadableError`, `NotFoundError`: the file under it is gone) is read again
  once; when it still fails, what is left of the record - every field, and the Blob as what the
  browser still says of it (`{"@Unreadable": {error, size, type}}`) - is carried as `unreadable:<key>`
  in `legacy.<db>.<store>`, counted in the report (`StoreReport.unreadable`), and the move goes on.
  Only a single record's own bytes: a failing transaction, store or database (any other error)
  still stops the move. The old record stays in the old database. When the bytes are readable at a
  later look, the record moves as it was and the carried row goes.
- **A record the old store lost since** (a chat the person deleted while the move was stopped) is
  removed from the new store, using the snapshot the move keeps of what it wrote (`move~state`): the
  rows the move wrote, never a row of the app's own.
- **One encoding for what JSON has no word for** (`src/encoding.ts`: `plain`, `unplain`,
  `encodeStored`). The old databases hold dates, binary data, maps, blobs and more; the ports hold
  JSON. Such a value is written as a tag (`{"@Date": ...}`, `{"@bytes": base64, "@kind": ...}`,
  `{"@Blob": base64, "type": ...}`), and a key of a person's own that starts with `@` is written with
  one more (`@cf/model` is `@@cf/model`), so no object of theirs is read as a tag. Every reader of a
  JSON column reads through `unplain`, and every writer of a value through `encodeStored`: the move
  and the app's stores on the ports use the one pair. What does not come back: an `undefined` field
  (absent, `null` in a list), `-0` (`0`), and a platform object other than a Blob or a File
  (`@unsupported`); an object referenced twice comes back as two.
- **Nothing is chosen for the person.** Settings are copied as the JSON that was stored: no default
  filled in (the approval mode the person never chose stays unchosen), no migration of an old
  version, no row for a key that was not set; a value that is not JSON, not an object, or a
  `last-backup` that is not a time is kept whole beside, never used.
- **What the ports have no place for is carried, not dropped**: `kv` namespace `legacy.<db>.<store>`
  holds a chat's unknown fields (`@ids`, `@nulls`, `@messages`), the old modified time of a file, a
  voice's `savedAt`, and the records the old reader skipped (a skill that is not named as its folder,
  a stray file, a lesson whose origin is not JSON), and - as `unreadable:<key>` - a record whose
  Blob could not be read. The files themselves are NOT carried: they are moved to the `files` port.
  "Delete everything" deletes the whole database, so they go with it.
- **A file's modified time.** The ports take no time on `files.put` (the backend stamps the move's
  own), so a moved file has the day of the move as its time. The old time is kept in the file's
  leftover row - key `leftover:s:default:<path>` (`default` is the old file system's own namespace,
  not the port's `workspace` or `core`) in `legacy.agent-app-files.files` (workspace) or
  `legacy.agent-app.files` (core) - as `updatedAt`, beside `@moved: { size, sha256 }`, what the file
  was at the move, so that a later restore of the dates can tell a file changed since. Files are
  written in the order of their old times, so that "newest first" lists stay sensible.
- **An old database found half made.** One at the raised version that lacks a store of its layout
  gets no upgrade to make it in: with no record at all it is made again, with records it is refused
  (`MoveHalfMade`) and nothing of it is changed. `isHalfMade` tells it from a look alone.
- **Written after the move.** A tab of the previous release can delete everything and go on writing
  into databases it made again. The move is not run again for that: `addFromIdb` adds what they
  hold to the store whose move is complete, under the move's lock. Only additive - a record the
  store holds as something else stays, and the old one is kept whole beside it (`newer:<key>` in
  `legacy.<db>.<store>`); settings, model lists and the search index are not taken
  (`e2e/move-add.spec.ts`).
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
the next one must still read and write the keys after the move. `web/legacy/entry.ts` also holds the
app's OWN modules that can write to the old data after the bump (`dropKnowledgeVectors`,
`updateSettings`): `e2e/move-late.spec.ts` runs them after each store was moved.
`e2e/move-room.spec.ts` (the estimate, `discard`) and `e2e/move-quota.spec.ts` (a real quota, lowered
with the DevTools protocol, in a persistent context: the default one keeps IndexedDB in memory and
does not enforce it) cover the room; `e2e/full.spec.ts` the deletes and the scrub at the quota,
with the marks; `e2e/move-unreadable.spec.ts` the Blobs that cannot be read;
`tests/move-versions.test.ts` reads the version constants out of the sources and compares them with
`PREVIOUS_VERSIONS` and `OLD_DATABASES`, and `tests/move-resumable.test.ts` holds the run flag to the
core's `resolveResume`.


## What a blob's commit costs, measured

**A blob's commit holds everything up while it hashes.** `blobs.commit` (and `blobs.put`, which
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
