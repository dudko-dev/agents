# CLAUDE.md

> The workspace project `@dudko.dev/agent-protocol` at `packages/agent-protocol`. The root
> `CLAUDE.md` has the workspace commands and the shared rules; this file is about this package
> only. The README is the guide for people implementing a backend, a client or a core.

## What it is

The swarm gateway's HTTP + SSE API (and the agent cores' behaviour) as a language-neutral,
versioned CONTRACT - the seam the Go / Rust backends and the Flutter clients (and the ports of the
core) are held to. **Published on npm** (`.github/scripts/release-plan.mjs` lists it); the site's
page is generated from its README.

## The published package

- `build` is tsup: entries `.` (`src/index.ts`, the gateway side), `./storage`
  (`storage/src/index.ts`), `./core` (`src/core.ts`), and the command `agent-protocol`
  (`src/cli.ts`; its `gateway` / `storage` / `core` subcommands are `src/commands.ts`, which the
  repository's runner scripts call too). `tsconfig.build.json` emits; `tsconfig.json` only checks.
- **Shipped**: `dist`, `spec`, `conformance/{scenarios,client-traces,reducer-traces,core/scenarios}`,
  `storage/{spec,scenarios,fixtures,README.md}`, `README.md`, `LICENSE`. Data is found from the
  package's root (`src/package-root.ts`), from the sources and from `dist` alike. **Not shipped**:
  `reference/`, the harnesses, the generators (`scripts/`, `storage/scripts/`), tests,
  `storage/MAINTAINERS.md`, `docs/`.
- **Nothing published names a private package.** `swarm-shared` and `test-servers` are used by the
  reference backend and the tests only, imported BY PATH, and declared for nx in `project.json`
  (`implicitDependencies`) - never in `package.json`. `tests/packed.test.ts` holds it
  (`.github/scripts/packed-package.mjs`): every file of the data is in the tarball, nothing in it
  names a private package or links outside it, and the command runs from its files.
- The core runner ships no MCP server: the scenarios with `mcp` are skipped by the command, and run
  here through `conformance/core-runner.ts` with `conformance/core/test-mcp.ts`.
- **Versions**: `version` in `package.json` is the npm package's; the wire's is `PROTOCOL_VERSION`.
  An addition an old client ignores keeps the wire version. A release is its own pull request.

- `spec/openapi.yaml` (OpenAPI 3.1) and `spec/events.schema.json` (JSON Schema 2020-12; edit the
  JSON itself): what IS on the wire today.
- `conformance/scenarios/*.json` + `conformance/server-runner.ts` (gateway level),
  `conformance/client-traces/*.json` (generated: `scripts/client-traces.ts`),
  `conformance/reducer-traces/*.json` (generated: `scripts/reducer-traces.ts` - the browser
  core's events for the Orchestrator's core scenarios and the web reducer's state after them),
  `conformance/core/scenarios/*.json` + `conformance/core-runner.ts` + `conformance/core/harness-*.ts`
  (core level).
- `src/` - the runners' engines (`conformance.ts`, `core-conformance.ts`, `core-scenario.ts` - the
  harness contract), the matchers, the scripted model, the SSE parser, the validators, a small
  node:http adapter. `reference/` - swarm-shared's handler on an in-memory platform with the Node
  core (the conformance profile in `agent-profile.ts`), `serve.ts` on a loopback port.

- `storage/` - a second, independent contract in the same package: the agent's STORAGE layer (one
  logical model, `spec/model.schema.json`; the ports' operations, `spec/ports.json`; scenarios,
  `storage/scenarios/*.json`; a runner for any backend, in process or over stdio; a reference
  backend in memory; frozen schema fixtures; the ids of legacy keys; the rules of saving a chat that
  another window may have saved - `storage/reference/merge.ts`, with `storage/fixtures/merge/*.json`
  written from the web app's own `mergeChatRecord` / `chatTitle` by
  `storage/scripts/merge-fixtures.ts`; the search fixtures `storage/fixtures/search/*.json` - words,
  pieces, order of results - written from the app's own `apps/app/src/knowledge` by
  `storage/scripts/search-fixtures.ts`; the backup - `storage/spec/backup.schema.json`, the reader
  and writer `storage/reference/backup.ts` over the container code `storage/reference/zip.ts`,
  export / import over the ports `storage/reference/backup-ports.ts`, the archives
  `storage/fixtures/backup/**` written by `storage/scripts/backup-fixtures.ts` from the cases in
  `storage/src/zip-cases.ts` and `storage/src/backup-cases.ts`). Its own `storage/README.md` is the
  guide. The backends
  other than the reference are `packages/agent-store-sqlite-dart` (Dart on SQLite: its test runs the
  runner over its stdio harness) and `packages/agent-store-indexeddb-dart` (Dart on IndexedDB, in a
  real browser: its test runs the runner over a Node bridge to Chromium, `tool/browser_harness.mjs`). The ports it implements - `reference/merge.ts` ported, the key
  rule (`fixtures/legacy/ids.json`) and the argument schema generated from `spec/*.json`, so a
  change to those files regenerates and re-tests it - are `packages/agent-store-dart`
  (`dudko_agent_store`, pure Dart: what a host such as `agent-flutter` depends on; the SQLite and
  the IndexedDB backends implement the same ports). `agent-flutter`'s stores run over them; the app
  does not yet.

## Rules

- **Describe what is.** Never change product behaviour (swarm-shared, the ui package, the cores) to
  make a document or scenario simpler: write the difference into the README's "Known gaps" (and,
  for a core, into the scenario's `expect.cores.<core>` with a `note`).
- **One protocol version**, `"1"`: `info.version`, `x-protocol-version` (both documents),
  `PROTOCOL_VERSION`, every scenario and trace - and ON THE WIRE: swarm-shared's
  `PROTOCOL_VERSION` (the `agent-protocol-version` header, the state's `protocolVersion`), the ui
  package's `REMOTE_PROTOCOL_VERSION`, the VS Code gateway's; `tests/spec.test.ts` holds the
  gateway's to this one and the runner fails an answer without it. A breaking change to the wire
  is a new version, in all of them.
- A new route, error code or event in swarm-shared / the cores is documented HERE in the same pull
  request: `tests/spec.test.ts` fails on a gateway route or error code the OpenAPI document lacks.
- A change that alters what the reference serves or what the remote controller makes of it changes
  the client traces: `pnpm --filter @dudko.dev/agent-protocol traces`, commit the result
  (`tests/client-traces.test.ts` runs the `--check`). Never hand-edit a trace.
- Scenarios are data: matchers only (`src/matchers.ts`), no wording or ids compared; the model is
  scripted by the request's shape (stage, tool results, JSON mode), never by call count.
- **Storage** (`storage/`): a rule of the contract comes with a scenario AND a mutant of the
  reference (`faults` in `storage/reference/memory.ts`, listed in `storage/tests/mutants.test.ts`)
  that the scenario fails; a new operation is in `spec/ports.json` and used by a scenario
  (`storage/tests/spec.test.ts` fails on one nothing calls); `storage/fixtures/schema/vN.json` is
  FROZEN (its hash is in `storage/tests/fixtures.test.ts`) - a schema change adds `vN+1.json`, never
  edits one (`fixtures/legacy/ids.json` is made apart from the reference: a port must give the same
  ids). `storage/scenarios/*.json` and `spec/ports.json` are the sources: edit the JSON.
  `storage/fixtures/merge/cases.json` is GENERATED from the real functions of agent-web-ui
  (`pnpm --filter @dudko.dev/agent-protocol storage:merge`; the test runs the `--check`): a change
  to `mergeChatRecord` / `chatTitle` there regenerates it in the same pull request, and a case
  marked `origin: "contract"` is one where the contract deliberately differs (say why in its note);
  `storage/fixtures/merge/ord.json` (positions) has no original and is written by hand.
  `storage/fixtures/search/*.json` is GENERATED the same way from `apps/app/src/knowledge` with
  `Intl.Segmenter` removed (`storage:search`; `storage:search:check` and the test fail when the app
  code changed): change the tokenizer, chunker, ranking or limits there and regenerate in the same
  pull request. The `test` target lists that folder as an nx input, so the cache cannot hide it.
  `storage/reference/search-words.ts` is the words rules written from the README; each of its
  `faults` must be caught by a fixture case.
  **Backup** (`storage/fixtures/backup`): a SECURITY BOUNDARY (an archive is untrusted input), so
  every guard of the container (`ZipFault` in `reference/zip.ts`) and of a backup (`BackupFault` in
  `reference/backup.ts`) has an archive that breaks it (`src/zip-cases.ts`, `src/backup-cases.ts`)
  AND a mutant of the reader without the guard that the archive tells apart
  (`tests/backup-zip.test.ts`, `tests/backup.test.ts` fail on a guard with no case); a new guard
  comes with both, and a zip case's `slips` names what else it breaks so a mutant is not caught by
  accident. `fixtures/backup/old/*.zip` are FROZEN copies of the two apps' own fixtures (written once
  by `storage:backup`, hash in `index.json`; never regenerate them - a format that changed is a new
  copy, the old one stays); the rest is rewritten by `pnpm --filter @dudko.dev/agent-protocol
  storage:backup` and `storage:backup:check` compares what a reader MAKES of it (its refusal or its
  read), not the bytes (zlib differs between versions). The apps' fixture folders are `test` inputs
  in `package.json` (`nx`). The semantic guards of a record (`checkSkill`, a workspace path, an MCP
  address) stay in the apps, not here - but a skill's name and its files' paths follow the apps'
  rules in the schema (`tests/backup-skills.test.ts` holds them to the apps' own while they have
  them and to a mutant of each clause).
  The reader's rule: it never loses what an old app's own reader accepted, and drops nothing for a
  repeated message id. Each such leniency is a `LegacyFault` (a fault turns it OFF; they are not
  guards), has an archive in `fixtures/backup/legacy` (`src/legacy-cases.ts`) and a test in
  `tests/backup-legacy.test.ts` that a mutant without it fails; a new one comes with all three, and
  is said in the read's `notes`. `importBackup` never stops halfway (an item it fails on goes to
  `skipped`, with its reason, and the rest goes on) and sends bytes as `blobs.begin` answers. The
  salt and the IV of the keys are drawn at random by `sealKeys` / `writeBackup`; only the fixtures
  fix them, through the `...FixedForTests` functions - never add a parameter for them to the public
  ones. A zip guard that counts what unpacks needs an archive that goes over by exactly one byte
  (`src/zip-cases.ts`).
  **Chat merge**: "saved since" is the store's `changeSeq` in the base, never a clock; a case where
  the contract differs from the web function is marked `origin: "contract"` in `merge-fixtures.ts`.
- Imports with `.ts` extensions: the repository runs the sources with Node's type stripping, and
  the build rewrites them. pnpm does not hoist: declare what you import (the two private siblings
  excepted, above).

## Tests

`tests/*.test.ts` (`test`, needs the agent, agent-web, agent-web-ui, swarm-shared and this package
built - nx does it): `packed` (the tarball), `spec` (documents vs the gateway's code), `traffic` (every scenario in process, every
answer and frame validated, two mutation checks), `conformance` (the runner over a socket against
the reference; a forgetful and a careless gateway fail), `client-traces` (up to date),
`core-conformance` (both cores' harnesses pass; a broken harness fails), `reducer-traces` (up to
date: `pnpm --filter @dudko.dev/agent-protocol traces:reducer`; never hand-edit one).
`storage/tests/*.test.ts` (run by the same `test`): `spec` (the model and the ports are consistent;
every operation and error code has a scenario), `scenarios` (well formed; the reference passes all
of them in process and over the stdio harness), `mutants` (every deliberately wrong reference fails
its scenario), `fixtures` (the frozen v1 store), `legacy` (the ids of legacy keys), `merge` (the
chat-merge rules against `fixtures/merge`, up to date with the web app's functions, every wrong
variant caught), `units` (the string order, the reference key, the macros, the invariant checker).

```bash
pnpm nx run-many -t typecheck format:check test -p @dudko.dev/agent-protocol
```
