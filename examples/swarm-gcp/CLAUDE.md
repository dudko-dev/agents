# CLAUDE.md

> The workspace project `swarm-gcp` at `examples/swarm-gcp`. The root `CLAUDE.md` has the workspace
> commands and the shared rules; this file is about this project only. `README.md` is the user's
> guide (the architecture, the mapping from the Temporal swarm, Firestore's limits, every env var,
> deploying, what was only tested on emulators).

> **Maintainers' material is not in the README.** The README is the user's manual, published on the
> site. Building, testing, publishing, CI, version bumps and how the pictures are made go in
> [MAINTAINERS.md](MAINTAINERS.md) (or here), which the site does not publish; the site's
> `tests/no-maintainer-docs.test.ts` and `scripts/sync-docs.mjs` refuse that material on a page.

## What it is

The swarm of `examples/swarm` - `swarm-shared`'s HTTP API and session semantics - on Google Cloud:
Firestore (Native) holds everything of a session; a Firestore **transaction** on the session's
document is the session's single writer; Cloud Tasks drives the work (a task per turn attempt, per
child attempt, per pipeline replay, per timer) by POSTing to the worker; the gateway serves the API
and the event streams (replay by query, live by a Firestore listener). One image, two Cloud Run
services (`gateway`, `worker`); the same two handlers as Firebase Functions (`src/functions.ts`).
**Private, never published** (not in `.github/scripts/release-plan.mjs`; keep it out). No version
bumps, no CHANGELOG.

## Boundaries

- **Never deploy, never authenticate, never call Google Cloud.** No `gcloud auth`, no
  `gcloud ... deploy` / `services replace`, no `firebase login` / `deploy`, no `terraform apply` /
  `plan` against a real project, no call to a Google API - in code, scripts, tests or CI. Local
  only: the Firestore emulator and the Cloud Tasks stand-in. Deploying is the owner's, by hand
  (README "Deploying"). CI holds no Google credentials; do not add any (`tests/deploy.test.ts`
  fails on one).
- **Secrets** are Secret Manager's (`.env` locally, gitignored). Never in a manifest, a
  `terraform.tfvars`, Terraform's state (no `google_secret_manager_secret_version`), a test or a
  fixture; the tests use obvious fakes (`not-a-real-key`).
- **Local-only switches go through `SWARM_LOCAL`** (`config.ts`: `localOnly`), which is refused on
  Google Cloud. A new one (an emulator host, an endpoint override, an auth bypass) is guarded the
  same way, with a test in `tests/config.test.ts`.

## Layout

- `src/firestore.ts` - the paths (everything of a session under `<prefix>_sessions/<id>`, built
  from the id HERE and nowhere else: `assertId`, `docIdOf`), the transaction wrapper (`transact`,
  `Uow`: buffered writes read back, reads before writes), blobs (values larger than a document:
  parts written ahead, a pointer in the transaction; parts nothing names are collected BY AGE,
  `collectParts` - never deleted because "the transaction did not commit" or "the value was
  replaced": nobody can know the first, and a reader may hold the pointer of the second).
- `src/store.ts` - every fenced write: runs and snapshots, the journal, the lease, events (and
  their cap), parked items. `src/limiter.ts` - the bucket (math = examples/swarm's).
- `src/session.ts` - `SessionCore`: every transition (swarm-shared's reducer applied; its effects
  as outbox documents; one transaction). `SessionTx` is one transaction's run of it.
  `src/host.ts` - `Swarm`: a transition and its drain, the attempts' port (`ISessionPort`), the
  outbox, the timer, the watchdog, retention, the sweep.
- `src/tasks.ts` - the Cloud Tasks client (REST, `fetch`), task names. `src/task-auth.ts` - who may
  call the worker (OIDC; the local secret). `src/worker.ts` - the worker's five routes and what an
  attempt answers. `src/steps.ts` - what an attempt does (an agent per attempt, the hooks on
  Firestore, `runOne`). `src/pipeline-run.ts` - a pipeline's replay.
- `src/backend.ts` + `src/feed.ts` + `src/gateway-main.ts` - the gateway: `ISessionBackend` on
  Firestore, the listener feed, the app. `src/worker-main.ts` - the worker's app. `src/main.ts` -
  the image's entry. `src/functions.ts` - the Firebase Functions entry. `src/http-adapter.ts` -
  node:http <-> fetch (examples/swarm's adapter).
- `src/config.ts`, `src/env.ts`, `src/agent-config.ts` - the environment. `src/redact.ts`,
  `src/log.ts` - the log filter. `src/subagents.ts`, `src/pipelines.ts`, `src/child-ask.ts`,
  `src/json.ts` - copies of examples/swarm-cloudflare's (budget closures, no AsyncLocalStorage).
- `deploy/terraform` (the project's infrastructure), `deploy/cloudrun/*.yaml` (the services as
  manifests), `deploy/firestore.rules`, `deploy/firestore.indexes.json`, `firebase.json`,
  `Dockerfile` (+ `Dockerfile.dockerignore`, an allowlist: the build context is the repo root).
- `scripts/emulator.mjs` (the emulator's jar, pinned), `scripts/with-emulator.mjs` (runs a command
  with one), `scripts/build.mjs` (`build`: the functions bundle and its `package.json` +
  `package-lock.json` - `scripts/functions-manifest.mjs`: EXACT versions from the workspace's
  lockfile, never a range; the buildpack installs with `npm ci`), `scripts/local.ts` (`dev`).
- `tests/` - `node --test`, in `pnpm check` (the ones that need Firestore skip without the
  emulator - loudly: `ci.yml` has none, `swarm-gcp.yml` requires it). `tests/helpers/tasks-fake.ts` - the Cloud Tasks stand-in (its clock and timers injectable). `tests/helpers/time.ts` - virtual time for the
  tests that run the real core (the core's lease timers, the store's clock, an attempt's clock and
  wait), a gate in front of the scripted model, `until` (a hang guard); `tests/helpers/timers.ts`
  - timers a test moves (the feed, the stand-in). The same helpers as examples/swarm-aws'. `e2e/` - real processes
  (`test:e2e`, not in `pnpm check`; `swarm-gcp.yml`).

## Rules

- **A transition is one transaction, and its effects are outbox documents.** State, markers,
  parked items, children and the outbox are written together (`SessionTx.save`); an effect is made
  after the commit (`Swarm.drain`), in order, idempotently (a task's name is a function of what it
  runs). Never call another service inside a transaction, never make an effect that is not an
  outbox document. A task that is not a `start` is NEVER given up; a `start` given up fails its
  turn or child - never leave a session "running" for something nobody will finish.
- **A transaction's function runs again** when another writer got in its way: it must decide from
  what it reads in THAT run. Keep nothing across runs (`SessionTx` is made per run; values written
  ahead - blob parts - are left to `collectParts`). It also runs again when the SDK could not learn
  whether its COMMIT went through - the commit may have been applied: the second run must
  recognise its own write (a snapshot's `w` mark, a journal entry that is "the same entry") and
  must never undo it. `tests/helpers/store.ts` `ambiguousOnce` plays that.
- **The count of attempts** (`phases/<scope>.<k>.attempts`) is taken when a delivery begins, so
  it includes attempts that are under way. Never fail a phase on the bare count: an attempt that
  holds the run's lease is alive (`leaseLive` -> `busy`), one whose task a worker still holds is
  not over (`tasksRunning`), and a delivery that could not take its run because the store was
  busy was never an attempt (`AttemptBusy`: 503, uncounted). A second delivery must never stop,
  fence, supersede or fail an attempt that works.
- **Fences** (security boundary - a change needs a test and a mutation check): a checkpoint writes
  at `attempt >=` the stored one, a resume at `>`, nothing below the run's `fence`; a resume raises
  the fence (`fenceRun`); a run with no plan is superseded (`supersedeRun`); a journal append and
  an event batch read the fence in the transaction that writes; the lease is NEVER taken from a holder that
  renews (a second delivery of a task is `AttemptBusy`: 503, uncounted) and taken only once it ran
  out; a task the watchdog replaced is dropped by its generation (`r` < `phase.redrives`); every outcome is applied once per phase (`phases`); a
  heartbeat or event batch of a phase that is not the current one answers stop.
  `tests/store.test.ts`, `tests/session.test.ts`, `tests/steps.test.ts` (with the real core) pin
  them.
- **The holder's lease** (`steps.ts` `createLeaseRenewer`, `store.ts` `leaseRenewal`): a write of
  the lease is skipped only when the last one that WROTE is under TTL/6 old (`LEASE_SKIP_SHARE`,
  for the core's renew and for an event batch alike - a batch that only answered does not count),
  so a healthy holder writes at least every TTL/2; a renew the store did not answer (busy) stands
  on the last confirmed write only while the next renew still falls inside its TTL, then the error
  goes to the core. A run that gave up holds nothing: from the core's `lease.lost` event on, the
  attempt's batches carry no lease (its events are still written - `runOne`'s `gaveUp`), and the
  store refuses a renew once the lease ran out (`leaseRenewal`). `tests/lease.test.ts` (on the
  emulator), `tests/store.test.ts` and `tests/steps.test.ts` pin them.
  examples/swarm-cloudflare's `createLeaseRenewer` is the same rule (a copy: its error classes, the
  shielding and the skip window differ - every batch answer there is a write); change both.
- **Tests wait on what the code did, never on the clock.** A slow model is a call held at the gate,
  a tool in flight is one the test holds, a lease's TTL passes when the test moves the virtual time;
  "it waited for the lease" is the store's answers on the test's clock, "at its deadline, not at the
  slow answer" is the deadline timer the test fired and the model never having answered; the feed's
  and the stand-in's timers are steps of manual timers. No sleep as a wait, no wall-clock bound; a
  poll for a condition is `until`. The only real-time waits are the two tests of the emulator's own
  clock (`tests/store.test.ts`), with margins of two TTLs.
- **What Firestore or Cloud Tasks said of a failure goes to the log, never to a client**: the
  hooks the core calls throw a `PlatformError` with a fixed message (`firestore.ts`
  `isPlatformError`: gRPC shapes, Google error names, service-account emails, `projects/...`
  names, through the cause chain), and a turn's error is `failureText` (`worker.ts`). A limiter
  bucket Firestore could not serve is a failed attempt (retried), never a refusal.
- **The worker's surface is five routes, each checked before its body is read**
  (`worker.ts`: `ROUTES`, `verify`). A new route is a new way into the session logic: it needs the
  check, a test in `tests/worker.test.ts`, and a reason. Every guard of `task-auth.ts` has its
  token in `tests/task-auth.test.ts` and a mutation check.
- **Paths are built in `firestore.ts` only**, from ids it checked. Never `db.collection(...)` /
  `db.doc(...)` with a string elsewhere.
- **No storage for a made-up id**: documents are made by `create` only; every other path reads the
  session's document first (`tests/session.test.ts` counts the documents).
- **Mind Firestore's limits** (README has the table): a value that may outgrow 1 MiB is a blob; the
  session's document is written per transition, never per event or heartbeat; a new query that is
  not a get, one ordered field, or equalities needs an index in BOTH `deploy/terraform/firestore.tf`
  and `deploy/firestore.indexes.json` (`tests/deploy.test.ts` compares them) - the emulator needs
  none and will not tell you.
- **Logs go through `createLogger` of `log.ts`** (redacted): outside text only as a field
  (`error`, `message`, ...), never as the line. `/healthz` and `/readyz` touch nothing.
- **Steering** (swarm-shared's `steering.ts`, wired in `steps.ts` `runOne`): an attempt reads its
  turn's steering list in a read-only transaction (`SessionCore.steering`) - nothing written,
  `null` unless the turn and the phase `k` are the current ones; its poll waits on `steerSleep` (a
  real timer by default), never the attempt's `sleep` (the lease's virtual clock in the tests).
  Only the gateway turns it off (`IGatewayDeps.steer: false`); there is no worker-side switch
  (Cloudflare's `IAgentSetup.steering` is for Workers built on that port).
  `tests/steps.test.ts` ("steering: ...", on the emulator) pins it.
- **Answers are checked three times**: by the gateway (swarm-shared), by the reducer or the
  child's wait in the session's transaction, by the core.
- **Auto** (`SESSION_MODE=auto`, swarm-shared's `choosesMode` / `chooseTurnMode`): the meta
  carries `auto` (fixed at create), the turn's phase 0 says `auto`; `chooseModeTurn` records the
  core's `chooseMode` answer as the blob `mode.<turn>` (written once) and writes the turn.started
  marker with it, then the task runs `planGraphTurn` or the turn as any turn; a later task
  reads the record (one that may only report what is on record asks nothing); `turnOutcome` adds
  the choice's usage to a completed turn, `planGraphTurn` to the graph's plan usage.
  `tests/orchestrator.test.ts` (the record, a second delivery, the fallback) and
  `e2e/orchestrator-auto.test.ts` (both modes with the scripted model).
- **Orchestrator mode** (`SESSION_MODE=orchestrator`; swarm-shared's `orchestrator-state.ts` and
  `orchestrator-host.ts` hold the rules - the security boundary): the session's meta carries
  `orchestrated` (fixed at create) and `graphTurn`; a turn's first task plans (`planGraphTurn`:
  version 1 recorded as the blob `graph.<turn>.1`, written once) and `startGraph` starts the
  turn's pipeline once (a turn being stopped ends stopped); the turn's phase then answers
  `graph`, `live().graph` keeps the watchdog off it, and the graph's outcome is applied as the
  turn's phase 0 (`finishChild`); a stop of the turn stops the graph. The replay asks the editor
  at a pause only when the pause has no answer on record (`revisions.<workflowId>`, recorded once
  - the first replay to record it decides), reading the steered messages from the count
  delivered. A node visit with `orchestrated` runs `runOrchestratedVisit` (the recorded version,
  never parks). The task bodies may name `graph-<session>-...` (`WORKFLOW_ID`, `workflowIdOf`).
  `tests/orchestrator.test.ts` and `e2e/orchestrator.test.ts` pin it, every guard mutation-checked.
- **A pipeline's replay is a function of its log**: nothing in `pipeline-run.ts` may depend on the
  clock or on what another replay did; the log's order is the session's (`SessionTx.settle`). An
  orchestrated graph's editor answers are part of that log: each pause's is asked by the first
  replay that reaches it without one and recorded once (`recordRevision`); every replay - that one
  included - then takes the one on record.
- Shared logic belongs in `swarm-shared`, not here. The copies from the other swarms
  (`planTurn` / `requestsOf` / `createEventWriter` in `steps.ts`, `eventRowOf` and the marker rows
  in `store.ts`, the bucket math in `limiter.ts`, `redact.ts`, `json.ts`, the env validators of
  `agent-config.ts` / `subagents.ts` / `pipelines.ts` / `child-ask.ts`, the node:http adapter) are
  candidates to move; when one of the other swarms changes them, check these.
- A change the swarm needs in the core is made in `packages/agent` (and its browser sibling), with
  its tests - not worked around here. Only the agent's public API.
- Every new env var: `src/config.ts` / `src/agent-config.ts`, a test in `tests/config.test.ts`,
  the README's tables, `.env.example` if a local run needs it, and Terraform / the manifests if a
  deployment does (`tests/deploy.test.ts` fails on a variable the app does not read).
- Imports with `.ts` extensions (type stripping); `erasableSyntaxOnly` (no enums, no parameter
  properties). pnpm does not hoist - declare what you import.

## Commands

```bash
pnpm --filter swarm-gcp emulator:install    # once: the Firestore emulator's jar (Java 21 runs it)
pnpm nx run-many -t typecheck format:check build test -p swarm-gcp
pnpm nx run swarm-gcp:test:e2e              # a few minutes; one file:
                                            # node scripts/with-emulator.mjs --require node --test \
                                            #   --experimental-strip-types e2e/<name>.test.ts
docker build -f examples/swarm-gcp/Dockerfile .                  # from the repo root
terraform -chdir=examples/swarm-gcp/deploy/terraform fmt -check  # and: init -backend=false, validate
```

The e2e spawn `node src/main.ts gateway | worker` processes and kill them at the end; after an
interrupted run check `ps` for leftovers (and for a `java ... cloud-firestore-emulator` one).
