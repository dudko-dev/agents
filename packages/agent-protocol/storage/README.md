# The storage contract

One logical data model and one set of scenarios for the agent's storage, in every language and on
every platform: IndexedDB in the browser, SQLite on devices and in a single container, Postgres on a
server. The physical storage is each platform's own; **what it must do** is here. **Contract version
`1`, schema version `1`.** Part of [`@dudko.dev/agent-protocol`](..) (private for now).

It is for people who write a **backend** (a storage layer for one platform) or an **app / core** that
calls the ports. A backend is done when every scenario below passes on it.

| What | Where |
| --- | --- |
| The model: every table's row (JSON Schema 2020-12) | [`spec/model.schema.json`](spec/model.schema.json) |
| The ports: every operation, its arguments, answer, errors and notice | [`spec/ports.json`](spec/ports.json) |
| Scenarios: operations and what they must answer | [`scenarios/*.json`](scenarios) |
| The runner (in process, or over stdio) | [`src/runner.ts`](src/runner.ts), [`src/process-backend.ts`](src/process-backend.ts), [`src/cli.ts`](src/cli.ts) |
| The reference backend (everything in memory) and its stdio harness | [`reference/memory.ts`](reference/memory.ts), [`reference/harness.ts`](reference/harness.ts) |
| A store written by schema version 1, frozen | [`fixtures/schema/v1.json`](fixtures/schema/v1.json) |

```bash
pnpm --filter @dudko.dev/agent-protocol storage:conformance                        # the reference, in process
pnpm --filter @dudko.dev/agent-protocol storage:conformance -- <your harness...>   # yours
pnpm --filter @dudko.dev/agent-protocol storage:conformance --scenario cursors -- <your harness...>
```

## The model

Four ports - **records, bytes, settings, search** - with the same semantics in every language.
Records are split by entity. A port speaks in domain operations (`chats.list`, `messages.put`,
`blobs.commit`), never in "put and get by key": the indexes, the order and the transactions are the
backend's.

| Table | What | Synced |
| --- | --- | --- |
| `chats`, `messages` | A chat is a header and separate messages, keyed `(chat, msgId)` and read in `ord` order | yes |
| `session_messages` | The agent's own memory of a session (`seq` 1..n); replaced whole on compaction | no |
| `runs`, `run_journal` | The latest snapshot of a run; its call journal (`n` 1..n, idempotent by entry id) | runs |
| `files` | The catalogue: `(ns, path)`, inline bytes (at most 65 536) or a SHA-256 | yes |
| `blobs`, `blob_refs` | The byte store (content-addressed per owner, in parts) and who holds each blob | no |
| `skills`, `lessons`, `memory_facts` | Three tables of one shape | yes |
| `kv` | Settings: `(ns, key)` -> JSON | yes |
| `search_docs`, `search_chunks`, `vectors` | The search index and the embeddings: derived, rebuildable, not in a backup | no |
| `meta`, `owner_state`, `import_state` | The store's own facts; the per-owner counter; the progress of a one-time move | no |

Every synced row carries `ownerId`, `changeSeq`, `updatedAt`, `deletedAt` from the first version:

- **`ownerId`** - whose data; `local` on a device. Every operation takes an optional `owner`.
- **`changeSeq`** - the owner's counter: every accepted write of a synced row takes the next number
  (1, 2, 3...), in the same transaction; rows written by one operation have a number each, in the
  order of the operation's description. A refused operation and one that wrote nothing use none.
- **`updatedAt`** - the clock of whoever accepted the write (a backend's clock, set by `clock.set`
  under test). **`deletedAt`** - a tombstone instead of a physical delete; a write to the key of a
  tombstone brings it back.
- A chat has two times: **`contentAt`** (the caller says it: when the CONTENT changed - the list
  and the merge are ordered by it) and `updatedAt` (any write, a rename included). A rename never
  lifts a chat in the list.

Names in JSON are camelCase; the SQL columns are snake_case (`x-column` in the schema says where
they differ: `usage` -> `usage_json`).

### Rules that are easy to get wrong

- **Order is by Unicode code point** (the order of the UTF-8 bytes) for every id, path and key.
  IndexedDB's native order is UTF-16, which puts a character above U+FFFF *below* U+E000..U+FFFF;
  a backend on IndexedDB compares itself (`compareCodePoints` in [`src/contract.ts`](src/contract.ts)).
- **Cursors are places, not counts**: opaque, "strictly after" on the sort key, valid for the same
  operation only (`invalid_cursor` otherwise). Rows written between two pages are neither repeated
  nor skipped; the cursor of a row that was deleted still works. `limit`: 1..500, default 50.
  `next` is present only when there is more.
- **Prefixes are literal.** `files.list` / `kv.list` `prefix` is text: `%`, `_`, `\` and case mean
  what they say (a SQL backend escapes them).
- **A failed operation changes nothing.** The runner dumps the store before and after every step
  that is expected to fail and compares.
- **A reference to bytes is written with the record that holds it**, in the same transaction
  (`blob_refs`; the holder's key is its parts percent-encoded as UTF-8 and joined by `/`), and each
  must name a COMPLETE blob (`blob_missing` otherwise).
- **Bytes in parts**: `blobs.begin` -> `blobs.putPart` x n -> `blobs.commit` (parts 0..k-1, the
  declared size, the SHA-256; else `blob_mismatch` and the set stays as it was). Incomplete sets are
  invisible to readers. The collector (`blobs.collect`) removes bytes nothing holds - complete or
  not - once they are **more than 24 hours** old (exactly 24 h is kept); the age counts from the
  first `begin` / `put` and is never renewed (not by storing the same bytes again, not by resuming
  a set, not by a reference being released).
- **Notices** (`conformance.drainNotices`): a committed write tells the other windows
  `{ kind, op, key?, namespace? }` - one per call, in order, never a value. Derived data, reads,
  no-ops, failures and crashes send none.

## Scenarios

`scenarios/NN-name.json`: `{ protocolVersion, name, description, steps }`; a step is
`{ op, args?, expect?, error?, capture?, raw?, note? }`. `expect` uses the package's matchers
([`../src/matchers.ts`](../src/matchers.ts): an object matches when every key it names does, an
array must have the same length, `$present`, `$absent`, `$type`, `$oneOf`, `$contains`, `$var`,
`$gte`, `$includes`); `capture` keeps `{ name: "dotted.path" }` of the answer for a later
`{ "$var": name }`; `raw` sends arguments the schema forbids, to check they are refused. Three macros
keep files small ([`src/macros.ts`](src/macros.ts)): `{ "$bytes": { "fill", "length" } }` (base64),
`{ "$repeat": { "text", "times" } }`, `{ "$file": "fixtures/...json#/pointer" }`.

The runner checks more than the steps say: every argument and answer against `spec/ports.json`;
that a failed step changed nothing; and, on a dump at the end, the invariants no single row shows
([`src/invariants.ts`](src/invariants.ts): the counter is unique and never above the owner's, a
session is 1..n, every reference points at a complete blob and is held by a live record, every live
file has its reference...).

| Scenario | What it pins |
| --- | --- |
| `owners-and-sequence` | one counter per owner shared by the tables; refused and empty operations use none; owners are invisible to each other |
| `chats-list-order`, `cursors`, `page-size` | list order, a rename does not lift, keyset cursors, limits, the default page of 50 |
| `chats-tombstone`, `tombstone-purge` | tombstones, revival, the device collector |
| `messages-order` | `ord`, ties by id, page breaks inside a tie, code-point order |
| `session-context`, `runs-journal` | the derived sequences, idempotent journal |
| `files-catalogue` | literal prefixes, code-point order, the 65 536 limit, tombstones |
| `blobs-lifecycle`, `blobs-gc-grace` | parts, commit checks, references, the 24 h grace |
| `crash-mid-write` | unfinished parts, a write that dies in the middle, everything committed survives a reopen |
| `settings-and-records`, `search-index-vectors`, `import-state` | the rest of the ports |
| `notices`, `errors-atomic` | the notices; every refusal leaves the store as it was |
| `schema-v1`, `schema-open` | a frozen v1 store opens unchanged and carries on; empty / too-new stores |

### Mutation checks

A scenario nothing can fail checks nothing. `createMemoryBackend({ faults: [...] })` builds a
deliberately wrong reference (no revival of tombstones, a grace that is refreshed, an offset cursor,
UTF-16 order, a counter shared by owners, a non-atomic write...); [`tests/mutants.test.ts`](tests/mutants.test.ts)
requires each to fail the scenario that guards the rule. A new rule comes with a mutant.

## Writing a backend

Two ways in; the scenarios are the same.

- **In process** (TypeScript / JavaScript): implement `IStorageBackend` ([`src/contract.ts`](src/contract.ts)):
  `call(op, args)` answers with plain JSON or rejects with a `StorageError(code, message)`. Hand the
  runner a factory (`runStorageScenarios(() => makeBackend(), loadStorageScenarios())`).
- **A harness over stdio** (Dart, Rust, Go, a page behind a bridge): a program the runner starts once
  per scenario, with a fresh empty store ([`src/process-backend.ts`](src/process-backend.ts)).

  ```text
  out (first, optional):  {"harness": {"backend": "<name>", "version": "<x>"}}
  in, one per line:       {"id": 1, "op": "chats.put", "args": {...}}
  out, one per request:   {"id": 1, "result": <the answer>}
                     or   {"id": 1, "error": {"code": "not_found", "message": "..."}}
  ```

  Anything else on stdout is a failure; stderr is free; exit when stdin closes.
  [`reference/harness.ts`](reference/harness.ts) is 30 lines.

Besides the ports, a backend gives the **test hooks** (`spec/ports.json`, the `conformance.*`,
`clock.*` and `store.*` operations): a controllable clock, `dump` (every row of every table and
owner, tombstones included, in primary-key order), `load` (replace the store with a dump, for the
schema fixtures), `crashAfter` (die before writing row k+1 of the next operation that writes - rows
are those of the model's tables except `meta` and `owner_state`), `drainNotices`, and `reopen` (what
a restart does: everything committed is there and nothing else). A `dump` row is exactly the JSON of
`model.schema.json`: JSON columns parsed, BLOB columns base64, flags booleans.

## Schema versions

`meta.schema_version` is the logical version. A store of a NEWER version than the code knows is
refused on opening (`schema_too_new`), and left as it is. Version 1 is the first: its fixture
([`fixtures/schema/v1.json`](fixtures/schema/v1.json): `{ tables, bytes }`, loadable with
`conformance.load`) is **frozen** - [`tests/fixtures.test.ts`](tests/fixtures.test.ts) holds its hash.
A schema change adds `v2.json` and a scenario that loads the old file, opens it, and expects the new
shape; it never edits the old one. (The parts of an incomplete set are not part of a dump or a
fixture: a loaded incomplete row has none.)

## Decisions this contract makes (and what is open)

The specification left these open or ambiguous; the contract fixes them (the owner may reverse any):

- **Who sets which time.** The caller gives `contentAt`; the backend sets `updatedAt` from its clock.
- **The counter lives per owner** in `owner_state` (not in the global `meta`): two owners on one
  server must not share a counter. `meta` keeps the global `schema_version` only.
- **`ref_id`** is the holder's whole key, percent-encoded parts joined by `/`: a `msgId` is unique
  inside its chat only, so it is never a reference on its own.
- **The grace counts from `created_at`** and is not refreshed (see above); `blob_missing` is the
  error for a reference to bytes that are absent or incomplete.
- **Inline limit** 65 536 bytes (`inline_too_large`); `ns` is non-empty without `:`; ids are 1..1024
  characters without control characters.
- **`runs.listInterrupted`** is ordered by `updatedAt` descending (the specification's index), where
  the code today sorts by start time.
- **Additions to the specification's table:** `chats.get`, `messages.get`, `kv.list`,
  `search.docs`, `importState.*`, `tombstones.purge` (the device collector), the notice list, and
  the test hooks.
- **Floats**: `ord` is a double; the scenarios compare it exactly (JSON round trip of a double that
  has a shortest form).
- **Not in this contract** (later stages): the merge of two tabs' saves of one chat
  (`messages.saveChat`), the search fixtures, the backup format, real fault injection against the
  physical store, the orphan-file sweep of an on-disk blob store, Postgres row-level security,
  the move from sembast, sync.
