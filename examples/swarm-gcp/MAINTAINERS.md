# Swarm on Google Cloud - for maintainers

The README is the example's manual, for whoever runs or deploys it, and is published on the site (https://agent.dudko.dev/docs/deploy/gcp/). This file is for whoever changes the example in this repository: how it is developed and tested. The site does not publish it. The rules are in [CLAUDE.md](CLAUDE.md).

## Development and tests

The workspace project `swarm-gcp` (`examples/swarm-gcp`): `typecheck`, `format:check`, `build`
(the Firebase Functions bundle, offline), `test` and `test:e2e`.

```bash
pnpm --filter swarm-gcp emulator:install                       # once
pnpm nx run-many -t typecheck format:check build test -p swarm-gcp
pnpm nx run swarm-gcp:test:e2e                                  # a few minutes
```

`test` and `test:e2e` start the Firestore emulator themselves (`scripts/with-emulator.mjs`) and
stop it. Without the emulator (no Java, or the jar not installed) the unit tests that need
Firestore **skip, saying why** - the others run - and the script says so in a banner before and
after the run (and as a warning annotation on GitHub Actions: the repository's `ci.yml` has no
Java set up for it, so most of this suite skips there). `REQUIRE_FIRESTORE_EMULATOR=1` makes
that a failure (`swarm-gcp.yml` sets it: that workflow is where they run), and the end-to-end
tests always require it.

- **Unit tests** (`tests/*.test.ts`, `node --test`, in `pnpm check`): the store on the emulator
  (`store.test.ts`: the transaction wrapper, blobs larger than a document, every fence, the
  journal's order and its race against a fence, the lease by a test clock and by the database's,
  events, parked items, the limiter); the session with the tasks played by the test
  (`session.test.ts`: every transition, six at once, children and their waits, the outbox and a
  process that dies before its drain, the timer, the watchdog, retention, no document for a
  made-up id); the attempts with the real core against the scripted model (`steps.test.ts`: a
  phase, a lost result, parking, a stop, a refusal, an attempt over its time, both fences
  against an attempt that lost its run, and - on the core's lease clock, moved by the test - a
  renew Firestore does not answer); how an attempt keeps its lease (`lease.test.ts`: what a renew
  is answered, a batch's write, a healthy holder's margin at the worst moments for a batch); a
  pipeline's replay (`pipeline.test.ts`); the Orchestrator mode (`orchestrator.test.ts`: the plan
  recorded once, the graph started once, the watchdog off a turn whose graph runs, each pause's
  editor answer asked once and taken from the record by every later replay, an edit recorded as
  version 2, a forged node or a version not on record refused, a stop, small talk - every guard
  mutation-checked); the task driver against the Cloud Tasks stand-in (`tasks.test.ts`); the worker's auth (`task-auth.test.ts`) and
  its handler (`worker.test.ts`); the gateway over Firestore (`gateway.test.ts`); the listener
  feed (`feed.test.ts`); the configuration, the limiter's math, the log filter; and what is
  deployed, as text (`deploy.test.ts`: also the functions' exact versions and their lockfile).
- **End to end** (`e2e/*.test.ts`): the gateway and the worker as real processes
  (`node src/main.ts ...`), the emulator, the Cloud Tasks stand-in delivering over real HTTP, the
  scripted OpenAI-compatible model of `packages/agent/tests/helpers/openai-server.ts`, the MCP
  server of `@dudko.dev/test-servers`. Mirrored from examples/swarm's integration tests (and the
  Cloudflare port's e2e): `session` (a turn end to end, replay from a cursor, `Last-Event-ID`,
  live, the refusals, the stream cap), `parking` (park, answer, the write once; a partial answer;
  stop during a park), `crash` (a failure between steps; the worker killed mid-step), `zombie`
  (a worker paused with `SIGSTOP` before its first snapshot and woken after the turn ended
  elsewhere), `stop`, `subagents` (two children side by side, the per-round cap, stop while they
  run), `child-parking` ((a), (d), (e)), `pipelines` (a wave, a routed node, the streams; stop
  while a node runs), `orchestrator` (`SESSION_MODE=orchestrator`: a failed visit and an editor
  edit, small talk, a steered message reaching the editor once, a stop mid-graph), `limits` (the shared bucket refuses a call: the turn fails, not retried),
  `mcp`, and `platform` (the worker refuses what is not a task; SIGTERM hands a turn over; a lost
  task; the sweep; the idle timer). Not mirrored: what is Postgres' or Temporal's own
  (`postgres.test.ts`'s races - their counterparts are in `store.test.ts` -, continue-as-new),
  `subagents-crash` and `pipelines-crash` (a child's attempt is the same code path as a turn's,
  covered by `crash`; a pipeline's replay killed half way is `pipeline.test.ts`'s), the pipelines'
  caps, child parking's (b), (c), (f), (g) (the shared reducer's unit tests and
  `session.test.ts`).
- CI: [`.github/workflows/swarm-gcp.yml`](../../.github/workflows/swarm-gcp.yml) - the checks and
  every test with the emulator, the image built (never pushed) and started read-only, Terraform's
  `fmt` and `validate`. No Google credentials.
