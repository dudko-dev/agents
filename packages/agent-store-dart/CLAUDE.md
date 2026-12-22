# dudko_agent_store - instructions for Claude

On pub.dev under the publisher `dudko.dev`, published only by `publish-pub.yml` on a
`dudko_agent_store-v<version>` tag (its first version by the owner, by hand) -
`../agent-dart/PUBLISHING.md`. It is the storage contract in pure Dart, with NO backend and NO
native code: the seam between a host (`dudko_agent_flutter`, an app) and a backend
(`dudko_agent_store_sqlite`, `dudko_agent_store_indexeddb` for a browser). A host depends on THIS package and takes
the backend as an argument; only the app depends on a backend. Never add a dependency on a backend
(or on `sqlite3`) here, and never one to `dudko_agent`.

The contract is the specification: `../agent-protocol/storage` (`spec/ports.json` - 72 operations,
`spec/model.schema.json`, `scenarios/*.json`, `fixtures/**`, `reference/merge.ts`). A rule is changed
THERE first, with its scenario or fixture; this package follows. `.pubignore` keeps `test/` and
`tool/` out of the archive (they read the contract from the monorepo).

## Layout

- `lib/ports.dart` - constants, `StorageError`, `StorageNotice`, `StorageBackend`,
  `compareCodePoints`, `refId`, and the KEY RULE: `legacyId` / `legacyPrefix` / `keyOf` / `keyBack`.
- `lib/merge.dart` - `mergeChat`, the port of `reference/merge.ts` (the rules of `messages.saveChat`
  when another window saved the chat since the caller's base). `lib/json.dart` - `jsonEquals`.
- `lib/validate.dart` + `lib/src/args_schema.g.dart` - the check of every call's arguments against
  the contract's JSON Schema. `args_schema.g.dart` is GENERATED: `dart run tool/generate_schema.dart`
  (and `--check`, which a test and CI run). Change `ports.json` / `model.schema.json`, regenerate,
  commit both.
- `lib/dudko_agent_store.dart` - the barrel (everything above).

## Rules (each has a test; each was mutation-checked)

- **Pure Dart**: no `dart:io`, `dart:ffi`, `dart:html`, `dart:js*`, `dart:isolate` in `lib/`; the
  only dependency is `crypto` (`test/guards_test.dart`). It is how a web build can import it.
- **One key rule for every keyed entity** (chat ids, session ids, run ids and a run's session id,
  lessons, files): the id is `legacyId(key)`, the key itself goes as `legacyKey` when it differs
  (`keyOf`), a read answers `legacyKey ?? id` (`keyBack`). `legacyId` encodes control characters AND
  `%` as `%XX` (so `/50%.txt` is `/50%25.txt`), the empty key is `%`, and a result over 1024
  characters is cut to 988 + `%~` + 32 hex digits of the key's SHA-256. `test/keys_test.dart` runs
  `fixtures/legacy/ids.json`. A host must call `keyOf` on EVERY write and lookup of a keyed entity,
  plain-looking keys included.
- **`legacyPrefix(p)`** is the id of every key that starts with `p`: the characters encoded the
  same way, no rule for the empty key and no cut (a cut id cannot be named by a longer prefix).
- **Every file of `lib/` is exported by the barrel** (a test), so nothing is public by accident or
  hidden from a host.

## Tests

```bash
dart pub get
dart analyze --fatal-infos
dart format --output=none --set-exit-if-changed lib test tool example
dart run tool/generate_schema.dart --check
dart test --concurrency=1
```

A change to a rule above needs its test and a mutation check: break the rule, watch the test fail,
restore it (the PR description lists what was broken).
