# The storage contract

One logical data model and one set of scenarios for the agent's storage, in every language and on
every platform: IndexedDB in the browser, SQLite on devices and in a single container, Postgres on a
server. The physical storage is each platform's own; **what it must do** is here. **Contract version
`1`, schema version `1`.** Part of [`@dudko.dev/agent-protocol`](../README.md).

It is for people who write a **backend** (a storage layer for one platform) or an **app / core** that
calls the ports. A backend is done when every scenario below passes on it.

| What | Where |
| --- | --- |
| The model: every table's row (JSON Schema 2020-12) | [`spec/model.schema.json`](spec/model.schema.json) |
| The ports: every operation, its arguments, answer, errors and notice | [`spec/ports.json`](spec/ports.json) |
| Saved pipelines as rows of `kv`: the rows, the writer's rules as code, the rows some actions leave | ["Pipelines"](#pipelines), [`spec/pipelines.schema.json`](spec/pipelines.schema.json), [`reference/pipelines.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/pipelines.ts), [`fixtures/pipelines/rows.json`](fixtures/pipelines/rows.json) |
| Scenarios: operations and what they must answer | [`scenarios/*.json`](scenarios) |
| The runner (in process, or over stdio) | [`src/runner.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/src/runner.ts), [`src/process-backend.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/src/process-backend.ts), [`src/cli.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/src/cli.ts) |
| The reference backend (everything in memory) and its stdio harness | [`reference/memory.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/memory.ts), [`reference/harness.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/harness.ts) |
| The ports in pure Dart (`StorageBackend`, the key rule, the merge, the argument check): what a host depends on | [`packages/agent-store-dart`](https://github.com/dudko-dev/agents/tree/main/packages/agent-store-dart) |
| Backends other than the reference: Dart on SQLite (a stdio harness; the contract's own tests of it run in CI) | [`packages/agent-store-sqlite-dart`](https://github.com/dudko-dev/agents/tree/main/packages/agent-store-sqlite-dart) |
| Dart on IndexedDB (a stdio harness over Node and Chromium; the contract's own tests of it run in CI) | [`packages/agent-store-indexeddb-dart`](https://github.com/dudko-dev/agents/tree/main/packages/agent-store-indexeddb-dart) |
| A store written by schema version 1, frozen | [`fixtures/schema/v1.json`](fixtures/schema/v1.json) |
| The ids of keys of an older store that break the rules of an id | [`fixtures/legacy/ids.json`](fixtures/legacy/ids.json) |
| The rules of saving a chat that another window may have saved (pure functions) | [`reference/merge.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/merge.ts) |
| Their fixtures: merge and title cases (from the web app's own functions), positions | [`fixtures/merge/cases.json`](fixtures/merge/cases.json), [`fixtures/merge/ord.json`](fixtures/merge/ord.json), [`scripts/merge-fixtures.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/scripts/merge-fixtures.ts) |
| Search: text to words, a file or a chat to pieces, documents and a query to the order of the results (from the app's own code) | [`fixtures/search/*.json`](fixtures/search), [`scripts/search-fixtures.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/scripts/search-fixtures.ts) |
| The words of a text, written from the rules below (what a port is held to) | [`reference/search-words.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/search-words.ts) |
| The backup: its schema and limits, the reader and writer, the archives (the two old formats, the new one, every refusal) | [`spec/backup.schema.json`](spec/backup.schema.json), [`reference/backup.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/backup.ts), [`reference/zip.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/zip.ts), [`fixtures/backup`](fixtures/backup) |
| Export and import over the ports | [`reference/backup-ports.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/backup-ports.ts) |

```bash
npx @dudko.dev/agent-protocol storage                                  # the reference, in memory
npx @dudko.dev/agent-protocol storage -- <your harness...>             # yours
npx @dudko.dev/agent-protocol storage --scenario cursors -- <your harness...>
npx @dudko.dev/agent-protocol storage --require-all -- <your harness...>   # no skips
```

The reference backend, the runner and the scripts that write the fixtures are TypeScript in the
project's repository; the package holds the runner compiled, the specifications, the scenarios and
the fixtures.

## The model

Four ports - **records, bytes, settings, search** - with the same semantics in every language.
Records are split by entity. A port speaks in domain operations (`chats.list`, `messages.put`,
`blobs.commit`), never in "put and get by key": the indexes, the order and the transactions are the
backend's.

| Table | What | Synced |
| --- | --- | --- |
| `chats`, `messages` | A chat is a header and separate messages, keyed `(chat, msgId)` and read in `ord` order | yes |
| `session_messages` | The agent's own memory of a session (`seq` 1..n); replaced whole on compaction; [goes with the chat of its id](#a-deleted-chats-session) | no |
| `runs`, `run_journal` | The latest snapshot of a run; its call journal (`n` 1..n, idempotent by entry id) | runs |
| `files` | The catalogue: `(ns, path)`, inline bytes (at most 65 536) or a SHA-256 | yes |
| `blobs`, `blob_parts`, `blob_refs` | The byte store (content-addressed per owner; the bytes are rows of parts) and who holds each blob | no |
| `skills`, `lessons`, `memory_facts` | Three tables of one shape | yes |
| `kv` | Settings: `(ns, key)` -> JSON; [saved pipelines](#pipelines) | yes |
| `search_docs`, `search_chunks`, `vectors` | The search index and the embeddings: derived, rebuildable, not in a backup | no |
| `meta`, `owner_state`, `import_state` | The store's own facts; the per-owner counter; the progress of a one-time move | no |

Every synced row carries `ownerId`, `changeSeq`, `updatedAt`, `deletedAt` from the first version:

- **`ownerId`** - whose data; `local` on a device. Every operation takes an optional `owner`.
- **`changeSeq`** - the owner's counter: every accepted write of a synced row takes the next number
  (1, 2, 3...), in the same transaction; rows written by one operation have a number each, in the
  order of the operation's description. A refused operation and one that wrote nothing use none.
- **`updatedAt`** - the clock of whoever accepted the write (a backend's clock, set by `clock.set`
  under test). **`deletedAt`** - a tombstone instead of a physical delete: the row stays under its
  key and holds nothing of what was in it ([below](#what-a-tombstone-holds)). A write to the key of
  a tombstone brings it back, with what that write says.
- A chat has two times: **`contentAt`** (the caller says it: when the CONTENT changed - the list
  and the merge are ordered by it) and `updatedAt` (any write, a rename included). A rename never
  lifts a chat in the list.

Names in JSON are camelCase; the SQL columns are snake_case (`x-column` in the schema says where
they differ: `usage` -> `usage_json`).

### What a tombstone holds

A tombstone keeps what a later sync, a revival and the move from the old stores need - `ownerId`,
the columns of its key (and `legacyKey`, the same key as the old store spelled it), `changeSeq`,
`updatedAt`, `deletedAt` - and nothing a person wrote or made. The delete blanks the rest **in the
same transaction as the mark**, on every path that deletes (a delete of each kind, the messages of
a deleted chat, a message a save drops). No column is added or made nullable: each takes the empty
value of its type, the `x-tombstone` of [`spec/model.schema.json`](spec/model.schema.json).

| Table | Stays, besides the shared columns and `legacyKey` | Blank in a tombstone |
| --- | --- | --- |
| `chats` | `id` | `title` `""`, `createdAt` 0, `contentAt` 0, `usage` null, `source` null |
| `messages` | `chatId`, `msgId` | `ord` 0, `json` null |
| `runs` | `runId` | `sessionId` null, `status` `""`, `resumable` false, `snapshot` null |
| `files` | `ns`, `path` | `size` 0, `mime` null, `encoding` `"utf8"`, `sha256` null, `inline` empty |
| `skills`, `lessons`, `memory_facts` | `id` | `json` null |
| `kv` | `ns`, `key` | `json` null |

- **A key can be the person's own text, and it stays.** The ids of chats, messages, runs and facts
  are ones the apps make. A file's `ns` and `path`, the name of a skill or a lesson, and a settings
  key (the web app keys a lesson's undo record by the lesson's name) are readable in the tombstone.
  That is a limit of the contract: a hash in their place would break the revival and the order of
  keys a sync reads. Only `tombstones.purge` takes the row away.
- **`legacyKey` stays because it is that key**, not something else: the spelling the id was made
  from (`legacyId` only escapes control characters and `%`, and cuts a key over 1024 characters).
  A revival reads it from the tombstone, so that a message saved again keeps the key it had.
- **A revival has what its write says**: every other field a write does not name is empty.
- **Rows deleted before this rule** - and rows an older build still open beside deletes - hold what
  they held. `tombstones.scrub { limit?, cursor? }` blanks them: every owner, table by table in key
  order, at most `limit` rows looked at per call (one transaction), `next` while rows are left
  (then [the sessions left beside deleted chats](#a-deleted-chats-session)).
  It writes no live row, no `changeSeq`, `updatedAt` or `deletedAt`, and sends no notice, so it can
  stop anywhere and go on, and running it again changes nothing. A backend's store runs it on its
  own once per opening, after a delay; the conformance harnesses do not.
- **Bytes** of a deleted file are not in the row: its reference goes with the delete, and
  `blobs.collect` removes what nothing holds after the grace. **What the engine keeps on disk**
  after a row is rewritten (free pages and the write-ahead log of SQLite, the files of IndexedDB
  before they are compacted) is the engine's, not the contract's.

### A deleted chat's session

The apps keep the agent's session of a chat under the chat's id, and it holds what was said: a
delete that left it would leave the conversation on the disk.

- **`chats.delete` removes the session of that id in its own transaction**, the owner's rows only.
  They are derived and keep no tombstone, and there is no `session` notice: the chat's says it. A
  delete that writes nothing (an absent chat, one deleted already) removes nothing. It is a removal,
  so it goes through [on a full store](#a-delete-on-a-full-store) too.
- **A session is not tied to a chat.** The `session.*` operations ask after none: a host keeps
  sessions of its own, and a run still going when its chat is deleted can write one again. A chat
  brought back has whatever session is there then, which is none until something writes it.
- **`tombstones.scrub` removes what is left beside a tombstone** - a session of a chat deleted
  before this rule, or written after the delete. A session is removed only where a chat of the same
  owner and id is there AND is a tombstone. One whose chat has no row stays for good: that is a
  host's own session, a chat not saved yet, or a chat whose tombstone `tombstones.purge` took.

### A delete on a full store

A delete has to go through when the engine refuses writes for lack of room: it is how a person
makes room. A browser at its quota takes a transaction that only removes and no other, so a backend
on IndexedDB makes a refused delete again that way:

- **All of what one delete removes goes in that one transaction** - a chat, all its messages and
  their references - so it is whole or gone, never part of it.
- **The tombstones are written after**, from **marks** held outside the database before the
  transaction commits: the keys, the times and `legacyKey`, the database's name, the owner's change
  counter - nothing of what was deleted. A mark that is not written yet counts as its tombstone for
  whoever asks what was deleted, and is written when there is room: before the next write the store
  makes (a key made again then finds its tombstone, and the spelling in `legacyKey`), after a later
  delete, at the latest at the next opening.
- **The marks take a bounded room.** `localStorage` is the app's too: all the marks of one database
  together take at most 1 000 000 characters of it (about ten thousand rows). A delete whose marks
  do not fit fails with `quota_exceeded`, and nothing of it happens.
- **`tombstones.scrub` is not made that way.** It is nobody's request, and it would hold a mark for
  every old row: refused for lack of room it stops, and the next opening goes on.
- **A mark never touches a live row.** It writes a tombstone only where no row has its key; where
  there is one - the transaction failed after the mark was held, or the same key was made again -
  the mark is dropped. A delete that fails drops its mark at once. A damaged mark is ignored, and
  deleting the database removes its marks.
- **Where marks cannot be held** (no `localStorage`: a worker, storage refused), the delete fails
  with `quota_exceeded`, and nothing of it happens.
- **An exception to the collector's grace.** On a full store only, the bytes a delete releases
  go with it, if nothing else references them, nothing has touched them since the record that held
  them was written, and that touch is at least 60 seconds old by the store's clock: bytes stored a
  moment ago may be about to be referenced, and the collector takes those. A delete made this way
  cannot be undone by writing the reference back.
- What a delete on a full store may leave behind: a chat's header keeps its `contentAt` and
  `changeSeq` where a single message was deleted and there was no room to write the header, and
  the engine may give the room of small rows back only when it next compacts its files.

### A write refused for room

The bytes of what was deleted stay until the collector takes them, so a browser that is nearly full
takes a delete and then refuses the next save. A backend on IndexedDB therefore does not answer a
refused write at once: it makes room and tries that write once more.

- **One transaction, removals only,** takes at most 100 blobs and looks at no more than 500 of each
  of these two, in this order:
  - what deletes released (listed in `localStorage` as
    `dudko-agent-store:<database>:free:<id>`: owner, hash, two times), where nothing references it,
    nothing has touched it since the release, and its last touch before the release is at least 60
    seconds old by the store's clock;
  - then blobs nothing references that nobody has touched for more than an hour.
- **Never a hash the refused call names.** What a running flow has put and not referenced yet is
  younger than either rule takes.
- **One retry.** With nothing to take the write answers as it did, after that one look.
- **The list only hurries.** It shares the marks' room and gives way to them; an entry is kept a
  day; one older, and a damaged one, is removed at the opening, after a `blobs.collect` and by a
  refused write (from `localStorage` alone); deleting the database removes them all. Without it (no
  `localStorage`, no room in it) a delete goes as ever, and the second rule reaches the bytes an
  hour on.
- These are the other exceptions to the collector's 24 hours. `tombstones.scrub` makes no room.
  SQLite makes none either: a write refused there answers as before, and bytes leave with
  `blobs.collect`.

### Rules that are easy to get wrong

- **Order is by Unicode code point** (the order of the UTF-8 bytes) for every id, path and key.
  IndexedDB's native order is UTF-16, which puts a character above U+FFFF *below* U+E000..U+FFFF;
  a backend on IndexedDB compares itself (`compareCodePoints` in [`src/contract.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/src/contract.ts)).
- **Cursors are places, not counts**: opaque, "strictly after" on the sort key, and bound to the
  operation AND to every argument that selects the rows (the owner, a chat or session id, a
  namespace, a prefix, `fromOrd`, `toOrd`): used with others it is `invalid_cursor` (only `limit`
  may change between pages). The cursor of a row that was deleted still works. A row that is
  written between two pages is neither repeated nor skipped **if its sort key does not change**; a
  row whose key moves (a chat's `contentAt` when a message is written) may be missed, or seen
  twice - so a client that sees a `chats` notice starts the list again from the top. `limit`:
  1..500, default 50. `next` is present only when there is more.
- **Prefixes are literal.** `files.list` / `kv.list` `prefix` is text: `%`, `_`, `\` and case mean
  what they say (a SQL backend escapes them).
- **A failed operation changes nothing.** The runner dumps the store before and after every step
  that is expected to fail and compares.
- **A reference to bytes is written with the record that holds it**, in the same transaction
  (`blob_refs`; the holder's key is its parts percent-encoded as UTF-8 and joined by `/`), and each
  must name a COMPLETE blob (`blob_missing` otherwise).
- **Bytes in parts**: `blobs.begin` -> `blobs.putPart` x n -> `blobs.commit`. A commit checks, each
  on its own, that the parts are exactly 0..k-1 (no gap), that their lengths add up to the declared
  size and that the SHA-256 of their concatenation is the name; else `blob_mismatch`, and the parts
  stay where they were (the set can be finished or rewritten). Incomplete sets are invisible to
  readers. The parts are rows of `blob_parts` (so a crash can stop inside a part write, and a
  physical backend keeps them in its own way).
- **The collector's grace counts from the last touch.** `blobs.collect` removes bytes nothing
  holds - complete or not - once they have not been **touched for more than 24 hours** (exactly
  24 h is kept). A blob's `lastTouched` is renewed by: `begin` (a new set, or a resume), `putPart`,
  `commit`, the same bytes stored again (`blobs.put`), and the **release of a reference** (a file
  deleted or replaced by other bytes, a message or chat deleted or changed). (The exceptions to the
  grace, on a full store, are above.) So an upload that
  takes days, the time between a commit and the file that holds the bytes, and a deletion that is
  undone within the day, never lose data. It only moves forward (a clock that went back does not
  make it earlier).
- **A refused opening blocks everything.** After `store.reopen` answered `schema_too_new`, every
  operation - reads and writes, `store.info` too - answers `schema_too_new` until a store this code
  knows is loaded and opened (only `clock.*`, `conformance.*` and `store.reopen` work). A newer
  store is never read as if it were ours, and never written to. `store.info` is refused **on
  purpose**: the newer version is in the text of the error (`schema 7 is newer than 1`), which is
  how an app learns it, and an answer from `store.info` would read like a store that can be used.
- **A message write or delete lifts the chat's `contentAt`** to the time it was told, and never
  lowers it: a late write of an old message does not move the chat back in the list.
- **Legacy keys.** A key of an older store that breaks the rules of an id (a control character,
  empty, over 1024 characters) is stored under a deterministic encoding of it, and the original is
  kept in the row's `legacyKey` (chats, messages, runs, files, skills / lessons / facts, settings).
  The encoding `legacyId(key)` ([`src/contract.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/src/contract.ts)): every control character
  (U+0000..U+001F, U+007F) and every `%` becomes `%XX` per UTF-8 byte, upper-case hex; the empty key
  is `%`; a result over 1024 characters is cut to its first 988 characters (never in the middle of
  a `%XX`), followed by `%~` and the first 32 hex digits of the SHA-256 of the key. Everything else
  stays, so a key without `%` and without such characters is its own id, and no two keys of one
  migration share an id (`%` itself is always `%25`, and the empty key and the cut are `%` and
  `%~`, which no other key makes). The migration applies it to every key it moves and says
  `legacyKey` for each row where the id differs (ids the new code makes itself are not encoded:
  it must not make an id that looks like an encoding of a control character); a write that names
  `legacyKey` sets it (and it must be the key the id was made from, else `invalid_argument`), one
  that does not leaves it (a tombstone keeps it); every read returns it (`null` for ordinary rows); a **backup writes the
  key back, not the id**. The expected ids are [`fixtures/legacy/ids.json`](fixtures/legacy/ids.json),
  made by separate code, and any port must give them. A key that is not well-formed Unicode (a lone
  surrogate) cannot be held by every backend: the migration reports it, it is not encoded.
- **Notices** (`conformance.drainNotices`): a committed write tells the other windows
  `{ kind, op, key?, namespace? }` - one per call, in order, never a value. Derived data, reads,
  no-ops, failures and crashes send none.

## Saving a chat

On the web a chat may be open in two windows. `messages.saveChat` saves one as the window sees it,
**merged with what the other window may have saved, in one transaction** - the rules of
`mergeChatRecord` in `@dudko.dev/agent-web-ui` (`packages/agent-web-ui/src/chat-history.ts`), now
part of the contract. A device has one window and writes the messages that changed with
`messages.put` instead.

The window gives its **view** (`messages`: ChatMessage JSON in reading order) and a **base**: the
chat header's `changeSeq` and `contentAt` it last read or wrote, and which of the view's messages
it already knew (by index; the web app compares the objects). `merged` in the answer says which
way it went:

- **Nothing stored** (no chat, or a deleted one), **or nothing saved since** (`stored.changeSeq <=
  base.changeSeq`): the view is saved as it is - header from the arguments, messages the local
  ones, stored messages that are not in it deleted (tombstoned, their references released).
- **Otherwise the stored chat is the truth** (no base at all counts as "saved since"): the window's
  **own** messages - the local ones not in `base.known` - are added to it, never replacing a stored
  one:
  - renumbered `msg-<n>`, past the highest `msg-<n>` among the stored ids (at most 15 digits; none:
    start at `msg-0`), so no id collides;
  - each placed **by its turn** (`startedAt`, a finite number): after every stored message, except
    a stored turn that began later - another window's, run once this one's had given the session
    back - which it goes before. Only what the times tell: a stored message without a time is never
    passed (a chat from before turns had times merges as it always did: the own after it), nor is
    one of the same time; an own message without a time goes after all that is stored;
  - the header takes the stored `createdAt`, a **title made again** from the merged messages
    (`chatTitle`: the first user message on one line, `New chat` when empty, the transcript or the
    names of attachments when it is attachments only, cut to 59 units and `…` past 60; the C0
    control characters that are not white space, and DEL, are dropped first), and the **usage
    summed** (stored + the own assistant messages', counter by counter: every number a usage holds,
    so media and decision calls too; each of the six token keys is present, another counter a
    message has is left out when it comes to nothing, and what only the stored total holds stays).
    `source` is the argument's.
- **A turn followed from another window** (`remote: true`) is never saved from here.

**"Saved since" is the store's counter, never a clock.** The base carries the chat header's
`changeSeq` - the number the store gave the chat when it last wrote it - taken from the answer of
the window's own last save (`chat.changeSeq`), or from its last read of the chat; a window that read
nothing holds 0. The chat was saved since when the stored `changeSeq` is greater (every message
write moves the header's too). Clocks are not asked: the web app's function compares the times
(`updatedAt`) the windows wrote, and that loses a message - window B saves at 500, window A with a
clock that is behind merges at 300 and moves the header back to 300, B saves again holding "500":
300 is not newer, so B's view overwrites A's turn; two saves in one millisecond do the same. So the
header's `contentAt` is **the greater of the stored one and the argument's**, on both paths
(`messages.put` never lowers it either), and **an app must carry `changeSeq` in its base** (`scenarios/25-chat-merge-clocks.json` is that story, in both forms). `base.contentAt`
stays in the argument, for a window's own comparisons; the rule does not read it.

**Positions** (`ord`) are numbers that take a value between two neighbours, so a turn inserted
among stored ones writes no stored row: messages that stay keep theirs while they are in strictly
increasing order; a run of k new ones goes after the last kept one (+1..+k), before the first
(-k..-1), evenly between two (`p + ((q - p) * j) / (k + 1)`), or 1..k when nothing is kept. If the
result is not strictly increasing - a kept order that disagrees with the new one, or a value that
has no precision left - **every message is numbered 1..n** in that transaction. Only rows that are
new, removed or changed (json, position, references) are written, then the header; nothing
different, nothing written and no notice. `fixtures/merge/ord.json` has the cases.

**Fixtures.** `fixtures/merge/cases.json` holds the inputs of the pure `mergeChat` and the title
function and what the **real** web functions answer (`scripts/merge-fixtures.ts` runs them; `--check`
fails when they changed - it compares with the BUILT `dist` of `@dudko.dev/agent-web-ui`, which is
what the package resolves to, so that package is built first (nx does it) and a source change
shows only after a build). The same cases run as scenarios against `messages.saveChat`
(`src/merge-cases.ts`), so a backend is held to the file, not to this text. Where the contract
differs from the web function on purpose, the case says `origin: "contract"`:

- ids `msg-<digits>` with more than 15 digits are not numbered (the function reads them with
  `Number`, losing digits - and a 64-bit language would disagree);
- a title's cut never splits a surrogate pair (the function can leave half of one, which UTF-8
  cannot hold);
- white space is spelled out (ECMAScript's `\s`: Rust's and Go's take U+0085 and leave U+FEFF out);
  a value of another type than the rule reads counts as absent where the function would throw;
- "saved since" is the counter's (above), and `contentAt` is the greater of the two: a case whose
  times the function reads one way and the counter the other (`saved-since-in-the-same-millisecond`)
  or where it would write the smaller `contentAt` (`slow-clock-*`) is marked `contract`, and the
  fixture's `stored.changeSeq` / `base.changeSeq` say what the counter said (a generated case takes
  them from the times it was written with). A scenario cannot name a counter value, so it holds the
  chat's own (`$var`) or 0, older than any chat.

## Saving one turn

`messages.saveChat` takes the whole view and decodes every stored row, so a turn costs by the length of
the chat. `messages.patchChat` is the same save said by what changed: `since` (the header's
`changeSeq` the window's view was read or written at), the header fields, `put` (the messages that are
new or may have changed, in reading order, each with `after`: the id of the live message it follows,
or null for the first) and `remove` (ids that left the view).

It is applied only when the live chat's `changeSeq` **equals** `since`; then it leaves exactly what
`saveChat` with `base.changeSeq = since` would leave for the view "the stored messages, without
`remove`, with `put` in their places" - rows, positions, tombstones, references, change log, header,
counter values and notice - and answers `{ stale: false, chat }`. It reads the rows it was given and
their neighbours, not the chat. Everything else answers `{ stale: true, chat: null }` with nothing
written, and the caller saves the whole view with `saveChat`, which merges when it has to: the chat is
gone or was saved since, an id of `remove` is not a live message, a stored message of `put` does not
follow the one `after` names, or there is no number left between two positions. The caller's side of
the bargain: the stored positions of the chat it read strictly increase (they do after any save), and
the messages it did not send are the ones it read, unchanged.

A backend may not have it (`invalid_argument` "not implemented: messages.patchChat", or whatever it
answers to an unknown operation in that form): the caller then stays with `saveChat`. A header may
carry `messageCount`, the live messages counted in the same transaction; a backend may leave it out,
and the answer of `patchChat` need not have it (counting costs what the patch spares).

## Vectors

Vectors are keyed by the hash of their text and belong to one current model: `vectors.put` for
another model, or while none is set, is `model_mismatch`, and `vectors.setModel` of another name
empties them. `list`, `keep` and `clear` go over all of them.

A backend may also have three more, all or none. `vectors.forget` removes every vector and the
current model in one step, so that a write still on its way (another tab's, a worker's) is refused
as before any model was set; `vectors.clear` keeps the name and would take it. `vectors.get` reads
the vectors of up to 500 text hashes, only while the model it names is current, and
`vectors.delete` removes those of up to 500; a hash with no vector is left out and is no error.
A backend without them answers `invalid_argument` "not implemented: <op>"; a host that needs them
says so and goes without, it does not stand a listing or `clear` in for `forget`.

## Pipelines

Saved pipelines and their versions are rows of `kv`, in three namespaces. No operation is of their
own: every backend holds them already. The rows are
[`spec/pipelines.schema.json`](spec/pipelines.schema.json).

| `ns` | `key` | `json` |
| --- | --- | --- |
| `pipelines` | `<id>` | the header: `{ name, title?, description?, latest, createdAt, savedAt }` |
| `pipelines.versions` | `<id>/<version in 10 digits>` | what a list of versions shows: `{ version, savedAt, title?, nodes }` |
| `pipelines.documents` | the same | the version: a pipeline document (`@dudko.dev/agent-web-ui/pipeline-format`) |

- **The id** is the pipeline's identity: 1..200 characters, no slash and no control character. It is
  not the name, so a name deleted and used again never takes over the rows of the old pipeline, and
  a tombstone keeps no name (ids and version numbers are all that its key holds).
- **The name** is the format's (`^[a-z][a-z0-9_-]{0,63}$`) and unique among an owner's pipelines.
- **The versions** of a pipeline are `1..latest`. A version is never rewritten once a header names
  it. Rows above `latest` are what a save that did not finish left: a reader does not take them,
  the next save writes over them.

The store does not hold these rules: **the writer does**, and
[`reference/pipelines.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/pipelines.ts) is them as code.

- **One writer at a time.** A save and a delete (and a sweep) take one exclusive lock that every
  writer of the database and owner takes - in a browser the Web Lock
  `dudko-pipelines:<database>:<owner>`, waited for with a time limit, never for ever. Where there is
  no lock that holds across writers (no Web Locks), a host only reads.
- **Save:** the summary, the document, then the header with `latest` - the header is the commit. No
  document is ever without a summary.
- **Delete:** the header first - the commit - then for each version its document, then its summary.
- **Sweep:** summaries whose header is not there, and their documents, are what a delete or a first
  save that stopped left; a writer removes them when it likes.
- **Reading:** `kv.list` is ascending by key, so the versions of one pipeline (the prefix `<id>/`)
  come oldest first; a list of pipelines is ordered by its reader (the reference: newest `savedAt`
  first).
- **Sizes.** The contract limits no value. A browser does (Chromium: 133,169,152 bytes of a
  serialised value): the largest document the pipeline format accepts, about 23 million characters,
  is under it, so a document is one value.
- **Not in a backup**: the backup format has no part for pipelines.

A host in another language leaves the rows of
[`fixtures/pipelines/rows.json`](fixtures/pipelines/rows.json) for the same actions (written by
hand). A writer that cannot take such a lock (a server with several instances) needs a port that
does a save in one transaction; it would go over these rows, so none would be moved.

## Search

The app searches the agent's files and its past chats (`apps/app/src/knowledge`: a tokenizer, a
chunker, a BM25F ranking, and an optional merge with a ranking by embedding vectors). A port - the
Rust server, the Flutter app, a Postgres function, Go - must give the same **words** and the
same **order of results**, or an index and a query made on two platforms disagree. The contract is
three files, **written from the app's real code** (`scripts/search-fixtures.ts` runs it;
`--check` fails when the code changed, and the test runs it):

| File | Holds |
| --- | --- |
| `fixtures/search/words.json` | text to words: each text, its fold, its words; a query's words; which words also match as prefixes |
| `fixtures/search/chunks.json` | a file's text (Markdown, CSV, HTML, text, JSON) or a chat's messages to the pieces the index ranks: lines, heading, text |
| `fixtures/search/search.json` | documents + a query to the **order** of the results (words alone, and with a vector) |

Each file carries `rules`: the code's constants (tokenizer id, 48-character words, 500-unit queries,
chunk sizes, BM25 weights, 3 results per document, 20 in all, the fusion constant, a floor of
similarity per model). A piece's id is `<document key>#<its number>`.

**Words** (the BASE rule, tokenizer id `t1-basic`; `reference/search-words.ts` is written from this):

1. Cut first, fold after. The text is cut into words of **letters, marks and digits**
   (`\p{L}\p{M}\p{N}`); a run of a script written without spaces (Han, Hiragana, Katakana, Hangul by
   Script_Extensions; Thai, Lao, Khmer, Myanmar by Script) gives its **overlapping pairs of
   characters** instead, a lone character being itself. So a format character (zero-width space,
   soft hyphen) splits a word, and what folding makes of a word is never cut again (`½` is the one
   word `1⁄2`).
2. A word is split at apostrophes (`'` `’` `ʼ` `‘` `` ` `` `´`), each part is folded, dropped when no
   letter or digit is left, **dropped when it is one character and not a digit** (not a pair or
   a lone character of the scripts above), and **cut to 48 characters** (code points, not UTF-16
   units).
3. **The fold**: format characters (`\p{Cf}`) removed, NFKC, lower case, `ß` `æ` `œ` `ø` `đ` `ð` `ł`
   `ı` `þ` `ħ` `ς` replaced (`ss ae oe o d d l i th h σ`), NFD, the marks U+0300-036F,
   U+0610-061A, U+064B-065F, U+0670, U+0640, U+0591-05BD, U+05BF, U+05C1-05C2, U+05C4-05C5, U+05C7
   removed, NFC.
4. **A query**: its first 500 **UTF-16 units**, its distinct words in order, at most 32.
5. **A prefix**: a query word of 4 characters or more that is not of a script written without
   spaces also matches the words it begins, at half weight - the **first 24** of the whole index
   in text order (UTF-16 units), whichever documents they are in. No stemming.

**The order** is BM25F over the body and the title (the path, or a chat's title, with the heading
above the piece), then at most 3 results per document and 20 in all, `limit` at least 1 (the
formula is in `rank.ts`; the fixtures hold what it gives). A piece's score is a sum over the query's
words in order, each followed by its prefix words in text order: exact ties depend on that order of
the additions. **Equal scores go by the piece's id as
text compared in UTF-16 units** (`…#1` before `…#10` before `…#2`; an astral character before
U+FF5E), which is what the app does - the storage lists elsewhere in this contract are ordered by
code points, so this is an open question (below). With a query vector of the stored vectors' model
the words' ranking is merged with the cosine ranking by reciprocal rank fusion (`1 / (60 + rank)`):
pieces under the model's floor or under 0.8 of the best similarity are not candidates; a result
that only meaning found says `match: "meaning"`; a vector of another model, another length, or of
zeros is ignored. Scores are rounded as the app rounds them (2 places for words, 4 with meaning):
**compare the order exactly and the scores to within one unit of the last place.**

**What is not here:** the browser's `Intl.Segmenter` (an index made with it has the tokenizer id
`t1-seg` and its words depend on the browser's version; a port makes `t1-basic` only, and an index
of the other id is built again); the snippet of a result and the places of its words (`cleanLine`,
`snippetOf`); the embedding side (which pieces wait for a vector, their hashes and the token
estimate); the size limits of one document. `reference/search-words.ts` answers `words.json` and has
a fault for each plausible mistake of a port (`tests/search.test.ts` requires a case to catch every
one); there is no reference of the chunker or the ranking yet - the fixtures are the specification
of those two.

## Backup

One archive format for every app (the web app, the Flutter app, a server's export), a reader that
takes the two older formats of the web app and the Flutter app, and export and import that go
through the ports. The schema is [`spec/backup.schema.json`](spec/backup.schema.json) (JSON Schema 2020-12;
`x-limits`, `x-entries`, `x-readable` and `x-keys` hold what a schema cannot say), the reference reader
and writer [`reference/backup.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/backup.ts) over the container code
[`reference/zip.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/zip.ts), and what moves between a backup and a store
[`reference/backup-ports.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/backup-ports.ts).

**The format.** One ZIP, format `agent.dudko.dev/backup`, version `1`. The entries have the names the
two old formats had: `manifest.json` (first), `chats/<n>.json` (`n` from 1, no leading zero),
`settings.json`, `models.json`, `skills.json`, `mcp.json`, `memory.json` (the facts), `lessons.json`,
`files.json` with `files/<n>` (the bytes; no name of the workspace is ever a name in the archive) and
`keys.enc.json`. The manifest is `{ format, version, id, created, app: { name, version }, contents }`,
nothing else: `contents` has the count of chats, skills, mcp, facts, lessons and files and a flag for
settings, models and keys, and **the entries and the counts must agree both ways**. A chat is
`{ id, title, createdAt, contentAt, usage?, source?, messages }` (the names of the ports; the old
formats' `updatedAt` and `totalUsage` are read as `contentAt` and `usage`). A message has an `id`
(required, no control character at all, at most 1024 characters) and the fields every app reads are
checked; the rest is carried as it is. A chat may carry `legacyKeys` (message id -> the original id
of an older store, see "Reading a backup whole"). `settings.json` and `models.json` are `{ app, data }`: the app's own document,
marked by it. A reader of another app skips such a section and **says so** (`skipped`).

**What a reader does, in order** (`readBackup`; each step has a refusal with a named guard in the
error's `guard`, and a case that fails it in [`fixtures/backup`](fixtures/backup)):

1. The archive is at most `maxArchiveBytes`, and is a ZIP (`not_backup`, `too_large`).
2. The container's guards (below) hold for every entry (`damaged`, or `too_large`).
3. There is a `manifest.json`; its `format` is one the reader knows and its `version` is not newer
   (`newer`: refused and left as it is, never read as if it were ours).
4. Every entry is one a backup has (`foreignEntry`), and the manifest and the entries agree.
5. Each part is checked **whole**: a part that fails any of its guards is left out whole, and the
   rest is read (`{ ok: false, reason, detail }`; a person is told which). What is checked in a part
   is its shape, that every id, name and path is used once, how many it holds (1000 skills, facts or
   lessons; 50 MCP servers), a file's path, its size against the index and the cap, that a text file
   is UTF-8, and that the files add up to at most `maxTotalBytes`. (A message id a chat has twice
   is not a part to leave out: it is made whole, see below.)
6. What an old backup or a repeated id needs to be read whole is done and **said** in `notes`.

The container's guards, each with an archive that breaks it, and a mutant of the reader that does not
have it (`tests/backup-zip.test.ts`): archive size, ZIP64, several disks, the number of entries, the
directory's place, a name that is empty, has a control character, a backslash, is absolute, has a
drive, a `.` or `..` segment or an empty segment, is too long, is not UTF-8 or not NFC, an encrypted
entry (in the directory and in the local header), a link, anything but a regular file, a directory
with content, a method other than stored or deflate (in either header), a ZIP64 field in an entry, the
same name twice, an entry inside another's bytes, an entry that overlaps another or runs past the
directory, a declared size over the cap (one file, or all of them), more bytes than declared or than
the cap while inflating (the count is made while inflating: the header is not believed), a
compression ratio over `maxRatio` above `ratioFloorBytes`, a size that is not the declared one, and
a CRC that does not match. The limits are in `x-limits`: 64 MiB an entry, 10 MiB a workspace file,
512 MiB in all, 65 535 entries.

**The two old formats.** The reader takes `agent.dudko.dev/app-backup` v1 to v4 (the web app: no
facts before v2, no lessons before v3, the headers of sites with keys under the passphrase from v4,
the counts one way) and `agent.dudko.dev/flutter-demo-backup`
v1 (counts both ways, one model at most; the headers of sites with keys under the passphrase, a
field that is there only when there are any). The writer writes the shared format only. Archives made by
the apps' own writers are in [`fixtures/backup/old`](fixtures/backup/old): **frozen copies**, never
regenerated (the generator copies the app's file once, and the hash is checked; the test also checks
that the app's file is still the same while the app has it). What each app makes of each readable
archive is in `fixtures/backup/reads.json`.

**Skills follow the apps' rules.** A skill's `name` is what both apps' import checks (`SKILL_NAME` of
the web app, `skillNameRule` of the Flutter app): lower-case letters and digits in groups joined by
one hyphen, at most 64 characters (`^[a-z0-9]+(-[a-z0-9]+)*$`); a file's `path` is relative to the
skill - no leading slash, no empty, `.` or `..` segment, no backslash, no control character - and at
most 240 characters. A skill that breaks either leaves `skills` out whole, as any shape failure
does. `tests/backup-skills.test.ts` holds the schema to the apps' own rule while the apps have it
and to a mutant of each clause; the damaged archives are `skill-name-*` and `skill-file-path-*`.

**Reading a backup whole.** The rule of the reader: *it never loses what the old app's own reader
accepted* (and nothing it was given in any format is dropped for a collision). The shared format stays
strict about what its writer never makes (a control character in an id, a rule named by the tool, a
name not in normal form); what an old format or a repeat needs is done, and each is **said**
(`notes`; the chat's id is its key). Each has an archive in [`fixtures/backup/legacy`](fixtures/backup/legacy)
(`src/legacy-cases.ts`), a test (`tests/backup-legacy.test.ts`), and a mutant of the reader without it
(`LegacyFault`) that the test catches - they are leniencies, not guards:

| Case | What the reader makes of it | Note |
| --- | --- | --- |
| A Flutter message **without an id** (that format allows it) | the message is kept; its id is `legacy-` + the lower-case base32 (RFC 4648, no padding) of SHA-256 over `<chat id>`, a line feed and its index in the chat (decimal from 0): the same chat gives the same ids, every restore | `message_id_generated:<chat>` |
| An id **with a tab, a line feed, a carriage return, or empty** (both old formats allow it) | the id is `legacyId` of it (README "Legacy keys"); the original is in the chat's `legacyKeys` (id -> original); `importBackup` writes it on the message's row as its `legacyKey`, and `exportBackup` brings it back | `message_id_mapped:<chat>` |
| An id **a chat has twice** (any format; a store holds one message per id, but nothing stops a file from having two) | every message is kept: the first has the id, each later one `<id>~<k>` for the smallest k >= 2 that no message of the chat has as its id (the ids as given and those already made count; an id that would pass 1024 characters - code points - is cut first). `exportBackup` does the same where two keys of a store come to one id; the writer refuses it. A message made different from another's keeps no original on its row (the row's key is the one its id is the encoding of) and `importBackup` says so | `message_id_repeated:<chat>` |
| A web server's rule **named by the tool** (`show`) | the key is `<server name>__<tool name>` (`maps__show`): the web format only; the Flutter app's own keys are as that app wrote them | - |
| An old chat's **field the shared chat has no place for** | dropped | `chat_field_dropped:<chat>:<field>` |
| An entry **name not in NFC** in an old format | read as its normal form, as the web reader does - which changes nothing of what is read: no name a backup has is outside ASCII, so such an archive is refused as a foreign entry (`not_backup`), as the web app's reader does; only the guard that says so differs. The shared format refuses the name itself (`damaged`, `nameNotNfc`) | - |

**The MCP key is `<server name>__<tool name>`** (decided; it was open): the Flutter app's own key, which
carries the server so two servers' tools of one name are not one rule. The shared format's reader
checks that each key starts with the server's name and a tool follows; the web format's old backups
are converted on read (the frozen archives `old/web-v1..v3` read as `maps__show`, `maps__delete_all`).

**Attachments are inline only.** A message carries its attachments inside its JSON (a data URL) and a
backup carries them the same way: `exportBackup` reads messages, not `blobRefs`. If attachments ever
move to the byte store, export must read and carry those blobs (and the format a part for them) -
until then a message's `blobRefs` in a store are not in a backup.

**Keys.** `keys.enc.json` is the only encrypted part, and only when the person gave a passphrase
(there are no keys without one): PBKDF2-HMAC-SHA-256 over the NFC passphrase (at least 12
characters; 600 000 rounds written, 600 000 to 6 000 000 taken; a 16-byte salt), AES-256-GCM with a
12-byte IV and the tag appended, and the format and the backup's `id` as additional data
(`agent.dudko.dev/backup/keys/1/<id>`), so keys cannot be moved into another backup. A wrong
passphrase, a changed byte and keys of another backup are one refusal (`passphrase`). Both old
formats' keys open with the same scheme (a test opens them). **The salt and the IV are always drawn
at random**: `sealKeys` and `writeBackup` take neither (an IV given by a caller, and used twice under
one key, breaks AES-GCM); only the fixtures and the tests fix them, through `sealKeysFixedForTests`
and `writeBackupFixedForTests`.

**Export and import over the ports.** `exportBackup(backend)` reads chats (`chats.list`,
`messages.list`), skills, lessons, facts and the workspace's files (`files.list`, `files.get`,
`blobs.get`) and returns a content the writer takes; what it cannot put in a backup (an invalid record,
a path the format forbids, a file that is larger than a backup takes, bytes that are not in the store,
text that is not text) goes to `skipped` with the reason, never silently, and what it made whole
(`message_id_repeated:<chat>`) to `notes`. `importBackup(backend, read)` writes them back, **one item
at a time and never stops halfway**: an item the store refuses or fails on (a chat, a skill, a
lesson, a fact, a file) is put in `skipped` with its part, its key and the reason, and the rest of
its part and every other part and section go on:

- **A chat** goes through `messages.saveChat`. Of two with one id the one with the newer `contentAt`
  stays (the stored one on a tie); a stored chat the backup's replaces is replaced whole (`base` is
  what `chats.get` says of it now, `changeSeq` included, so nothing counts as saved since), never merged
  message by message: a restore is not another window.
- **A skill** the person has under that name is kept (unless `replaceSkills`); **a lesson or a fact**
  that is there is kept.
- **A file** never replaces another: the same bytes are not written twice, a path taken by other
  bytes gives the new file a free name beside it (`report.md` becomes `report-2.md`). Up to 65 536
  bytes it is inline; larger goes through `blobs.begin` / `putPart` / `commit` and then `files.put`,
  **as `blobs.begin` answers**: `complete` (two paths with the same bytes, a file restored before) -
  nothing is sent, the file is named at once; `incomplete` - the upload goes on from `parts` (if the
  parts there do not fit, the commit says `blob_mismatch` and the set is sent whole: a part written
  again replaces it); `new` - all of it.
- **Keys** (original keys, README "Legacy keys"): export writes `legacyKey ?? key`, import writes
  `legacyId(key)` and `legacyKey` where they differ. A message whose key breaks the rules of an id
  (a message id in a backup has no control character) goes out under the store's id, with the
  original in the chat's `legacyKeys`, and comes back onto its row from there.
- **What the ports do not hold** - settings, the model choice, MCP servers, keys - is the app's: it
  gives them to `exportBackup` (`extras`) and takes them from the result of `importBackup`
  (`sections`). Parts left out by the reader are not imported, and are named in `leftOut`.
- The guards of what a record MEANS (`checkSkill`, `checkFact`, `checkLesson`, a workspace path, an
  MCP address, the migration of settings) stay in the apps; a backup holds only what every app reads.

## Scenarios

`scenarios/NN-name.json`: `{ protocolVersion, name, description, optional?, steps }`; `optional` names
an operation a backend may not have: one that answers `invalid_argument` "not implemented: <op>" to it
has the scenario skipped and named in the summary (`--require-all` turns a skip into a failure). A step is
`{ op, args?, expect?, error?, capture?, raw?, note? }`. `expect` uses the package's matchers
([`../src/matchers.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/src/matchers.ts): an object matches when every key it names does, an
array must have the same length, `$present`, `$absent`, `$type`, `$oneOf`, `$contains`, `$var`,
`$gte`, `$includes`); `capture` keeps `{ name: "dotted.path" }` of the answer for a later
`{ "$var": name }`; `raw` sends arguments the schema forbids, to check they are refused. Three macros
keep files small ([`src/macros.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/src/macros.ts)): `{ "$bytes": { "fill", "length" } }` (base64),
`{ "$repeat": { "text", "times" } }`, `{ "$file": "fixtures/...json#/pointer" }`.

The runner checks more than the steps say: every argument and answer against `spec/ports.json`;
that a failed step changed nothing; and, on a dump at the end, the invariants no single row shows
([`src/invariants.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/src/invariants.ts): the counter is unique and never above the owner's, a
session is 1..n, every reference points at a complete blob and is held by a live record, every live
file has its reference..., and every tombstone is blank).

| Scenario | What it pins |
| --- | --- |
| `owners-and-sequence` | one counter per owner shared by the tables; refused and empty operations use none; owners are invisible to each other |
| `chats-list-order`, `cursors`, `page-size` | list order, a rename does not lift, keyset cursors bound to their arguments, limits, the default page of 50 |
| `chats-tombstone`, `tombstone-purge` | tombstones, revival (a rename does not revive), the device collector |
| `tombstone-blank` | what every delete, and a message a save drops, leaves: the key, the number, the times and nothing else; a revival brings back what is written and the key as it was spelled |
| `tombstone-scrub` | tombstones written before: bounded, resumed after a crash, idempotent, every owner; live rows, numbers and times unchanged; no notice |
| `tombstone-patch` (optional) | the same for a save by what changed: a removal leaves a blank tombstone, a revival carries nothing but the key |
| `chat-delete-session` | a chat's delete takes its session and no other, whole or not at all; the scrub takes those beside a tombstone and never one whose chat has none |
| `messages-order` | `ord`, `fromOrd` / `toOrd`, ties by id, page breaks inside a tie, code-point order, `contentAt` never lowered |
| `session-context`, `runs-journal` | the derived sequences, idempotent journal, the interrupted runs of one session |
| `files-catalogue` | literal prefixes, code-point order, the 65 536 limit, tombstones |
| `blobs-lifecycle`, `blobs-gc-grace` | parts, each commit check, references, the 24 h grace from the last touch (a long upload, an undo) |
| `crash-mid-write` | unfinished parts, a write that dies in the middle (a part, a commit, a small blob too), everything committed survives a reopen |
| `chat-merge` | two windows, one chat: no turn lost, ordered by when it ran, numbers renumbered, usage summed, no stored row written |
| `chat-merge-clocks` | "saved since" by the counter, never a clock: a slow clock and two saves in one millisecond lose no turn, `contentAt` is not moved back |
| `chat-save-rows`, `chat-save-errors` | what a save writes (rows, tombstones, references, the header, nothing when nothing differs), renumbering, a refused or crashed save |
| `merge-case-*` (generated) | every case of `fixtures/merge/cases.json`, run through `messages.saveChat` |
| `chat-patch` (optional) | a save by what changed: applied only at the counter it names, the rows a whole save would write and no others, every reason it is stale, `messageCount` after each way a message comes and goes |
| `vectors-by-hash` (optional) | vectors and their model forgotten in one step, then a late write refused; reading and removing by text hash, the current model's and the owner's only; the cap of 500 |
| `legacy-keys` | the encoded id and the original key beside it |
| `settings-and-records`, `search-index-vectors`, `import-state` | the rest of the ports |
| `notices`, `errors-atomic` | the notices; every refusal leaves the store as it was |
| `schema-v1`, `schema-open` | a frozen v1 store opens unchanged and carries on; empty / too-new stores, and a refused one blocks every operation |

### Mutation checks

A scenario nothing can fail checks nothing. `createMemoryBackend({ faults: [...] })` builds a
deliberately wrong reference (no revival of tombstones, a grace that is not renewed, an offset cursor,
a cursor that ignores its arguments, a commit that skips the size or the gap check, UTF-16 order, a
counter shared by owners, a non-atomic write, a delete that keeps what was there, a scrub that
writes a live row or takes a number, a merge that appends where it should place by turn...); [`tests/mutants.test.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/tests/mutants.test.ts) requires each to fail the scenario that
guards the rule (the rules of the merge are also held by `tests/merge.test.ts`). A new rule comes
with a mutant.

## Writing a backend

Two ways in; the scenarios are the same.

- **In process** (TypeScript / JavaScript): implement `IStorageBackend` ([`src/contract.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/src/contract.ts)):
  `call(op, args)` answers with plain JSON or rejects with a `StorageError(code, message)`. Hand the
  runner a factory (`runStorageScenarios(() => makeBackend(), loadStorageScenarios())`).
- **A harness over stdio** (Dart, Rust, Go, a page behind a bridge): a program the runner starts once
  per scenario, with a fresh empty store ([`src/process-backend.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/src/process-backend.ts)).

  ```text
  out (first, optional):  {"harness": {"backend": "<name>", "version": "<x>"}}
  in, one per line:       {"id": 1, "op": "chats.put", "args": {...}}
  out, one per request:   {"id": 1, "result": <the answer>}
                     or   {"id": 1, "error": {"code": "not_found", "message": "..."}}
  ```

  Anything else on stdout is a failure; stderr is free; exit when stdin closes. A line ends at `\n`
  only; write U+2028 and U+2029 as `\u2028` / `\u2029` (some line readers end a line there).
  [`reference/harness.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/reference/harness.ts) is 30 lines.

Besides the ports, a backend gives the **test hooks** (`spec/ports.json`, the `conformance.*`,
`clock.*` and `store.*` operations): a controllable clock, `dump` (every row of every table and
owner, tombstones included, in primary-key order), `load` (replace the store with a dump, for the
schema fixtures), `crashAfter` (die before writing row k+1 of the next operation that writes - rows
are those of the model's tables except `meta` and `owner_state`), `drainNotices`, and `reopen` (what
a restart does: everything committed is there and nothing else). A `dump` row is exactly the JSON of
`model.schema.json`: JSON columns parsed, BLOB columns base64, flags booleans.

## Schema versions

`meta.schema_version` is the logical version. A store of a NEWER version than the code knows is
refused on opening (`schema_too_new`), and left as it is (and every operation is refused until a
store this code knows is opened). Version 1 is the first: its fixture
([`fixtures/schema/v1.json`](fixtures/schema/v1.json): `{ tables }`, parts of blobs included,
loadable with `conformance.load`) is **frozen** - [`tests/fixtures.test.ts`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/storage/tests/fixtures.test.ts)
holds its hash. A schema change adds `v2.json` and a scenario that loads the old file, opens it, and
expects the new shape; it never edits the old one.

## Decisions this contract makes (and what is open)

The specification left these open or ambiguous; the contract fixes them:

- **Who sets which time.** The caller gives `contentAt`; the backend sets `updatedAt` from its clock.
- **The counter lives per owner** in `owner_state` (not in the global `meta`): two owners on one
  server must not share a counter. `meta` keeps the global `schema_version` only.
- **`ref_id`** is the holder's whole key, percent-encoded parts joined by `/`: a `msgId` is unique
  inside its chat only, so it is never a reference on its own.
- **The grace counts from `last_touched`** (see above), not from `created_at`; `blob_missing` is
  the error for a reference to bytes that are absent or incomplete.
- **Inline limit** 65 536 bytes (`inline_too_large`); `ns` is non-empty without `:`; ids are 1..1024
  characters without control characters.
- **`runs.listInterrupted`** is ordered by `updatedAt` descending (the specification's index), where
  the code today sorts by start time.
- **Additions to the specification's table:** `chats.get`, `messages.get`, `kv.list`,
  `search.docs`, `importState.*`, `tombstones.purge` (the device collector), `tombstones.scrub`,
  the notice list, and the test hooks.
- **A tombstone holds nothing** (above): the specification's soft delete kept every column.
- **Floats**: `ord` is a double; the scenarios compare it exactly (JSON round trip of a double that
  has a shortest form).
- **The merge compares `contentAt`, not a counter**, as `mergeChatRecord` does with `updatedAt`: two
  saves in the same millisecond look "not newer". (`changeSeq` would be exact, but a rename also
  moves it and a merge recomputes the title.) The merge also recomputes the title from the first
  user message, so a title the user typed is kept only when nobody saved in between - as today.
- **`known` is a list of indexes** (the web app compares objects); a window that keeps its view in
  memory computes it. A stored row's id is its `msgId` (a row written without `id` in its json is
  read, and written back by a merge, with it).
- **A `remote` message, a title cut, a `msg-<digits>` and white space** are specified where the web
  function is accidental (see "Saving a chat"); `startedAt: NaN` / `Infinity` cannot be JSON and
  means "no time" like any other non-number.
- **Search ties go by the id as UTF-16 text** (see "Search"): that is the app's behaviour and it is
  what the fixtures hold; by code points an astral character would sort after U+FF5E.
- **The word segmenter is out of the contract**: only the base word rule `t1-basic` is, and it
  is the only one a stored index may say it was made with (see "Questions ... answered" below).
- **The backup format:**
  - The shared format is `agent.dudko.dev/backup` v1 with the entry names the two old formats
    already had (the apps change least). The apps still write their own formats until they adopt it.
  - `settings.json` and `models.json` are `{ app, data }` (the app's own document, marked): the
    contract does not decide what an app keeps in them, and an app skips another app's.
  - The MCP record is one shape for both apps. A tool's rule is `<server name>__<tool name>` (the
    Flutter app's key); the web app's old backups, which name it by the tool, are converted on read.
  - **Stricter than the old formats, in the shared format only:** a message's `id` is required and
    has no control character, and a name that is not NFC is refused. An OLD backup is read the way
    its app's own reader read it: nothing it accepted is lost (a message without an id gets a made
    one, an id with a control character is encoded and its original kept, a repeated id is made
    different), and each is said - "Backup", "Reading a backup whole".
  - A skill's name and its files' paths follow the apps' own rules (see "Backup").
  - `created` is a UTC time (`...Z`) in the new format; a Flutter v1 manifest's is read leniently
    (at most 40 characters and a date `Date.parse` takes).
  - A skill's files stay inside the skill; the skills and the workspace are two namespaces of the
    catalogue (`WORKSPACE_NS = 'workspace'` is the default and a parameter); an app that keeps
    a skill's files in the catalogue folds them in and out.
  - The limits count code points, not UTF-16 units (a path of 240 characters); the zip cap per entry
    is the larger of `maxEntryBytes` and `maxFileBytes`.
  - **Not done here:** the web app's undo of one part when it fails half way (all or nothing per part).
    `importBackup` writes what it can, item by item, and reports every item it could not
    (`skipped`); a store with a transaction around a part makes it atomic. A chat's
    message keys that a row keeps are a second write after the chat's save (not one transaction):
    if it fails the chat stays restored and the report says so.
- **Not covered:** real fault injection against the physical store, the orphan-file sweep of an
  on-disk blob store, Postgres row-level security and sync.

### Questions the specification left open, answered

- **`Intl.Segmenter` or an own tokenizer for search?** The deterministic own one: a rule every
  language reproduces from the text of the contract alone (base rule `t1-basic`; part 3). A
  platform's segmenter differs between versions and engines, so it cannot be a contract. (A platform may still use a
  segmenter for ranking it keeps to itself, but no fixture or stored index depends on it.)
- **`mergeChatRecord` in another language?** It is specified by the chat-merge scenarios and by the
  fixtures made from the real TypeScript code; a port is done when it passes them.
