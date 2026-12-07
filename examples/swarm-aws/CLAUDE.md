# CLAUDE.md

> The workspace project `swarm-aws` at `examples/swarm-aws`. The root `CLAUDE.md` has the workspace
> commands and the shared rules; this file is about this project only. `README.md` is the user's
> guide (the architecture, the mapping from the Temporal swarm, the limits of DynamoDB, SQS and
> Lambda, every env var, deploying, what was only tested on stand-ins).

> **Maintainers' material is not in the README.** The README is the user's manual, published on the
> site. Building, testing, publishing, CI, version bumps and how the pictures are made go in
> [MAINTAINERS.md](MAINTAINERS.md) (or here), which the site does not publish; the site's
> `tests/no-maintainer-docs.test.ts` and `scripts/sync-docs.mjs` refuse that material on a page.

## What it is

The swarm of `examples/swarm` - `swarm-shared`'s HTTP API and session semantics - on AWS: one
DynamoDB table holds everything of a session (a partition per session); an optimistic
**transaction** whose lock is the session's own item is the session's single writer; SQS (two
standard queues: `turns`, `control`) drives the work (a message per turn attempt, per child
attempt, per pipeline replay, per near timer; a sweep every minute for the rest); the gateway
serves the API and the event streams (replay by query, live by a poll of the stream's newest key).
The same handlers run as Lambda functions (`dist/lambda`, the default) or as containers on ECS
Fargate (the image). **Private, never published** (not in `.github/scripts/release-plan.mjs`; keep
it out). No version bumps, no CHANGELOG.

## Boundaries

- **Never deploy, never authenticate, never call AWS.** No `aws configure` / `aws sso login`, no
  `aws ...` call, no `terraform plan` / `apply` against an account, no call to an AWS endpoint - in
  code, scripts, tests or CI. Local only: DynamoDB Local and the SQS stand-in
  (`tests/helpers/sqs-fake.ts`), both with fixed fake credentials. Deploying is the owner's, by
  hand (README "Deploying"). CI holds no AWS credentials; do not add any (`tests/deploy.test.ts`
  fails on one).
- **Secrets** are Secrets Manager's (`.env` locally, gitignored). Never in a function's variable,
  a `terraform.tfvars`, Terraform's state (no `aws_secretsmanager_secret_version`), a test or a
  fixture; the tests use obvious fakes (`not-a-real-key`).
- **Local-only switches go through `SWARM_LOCAL`** (`config.ts`: `localOnly`), which is refused
  wherever a Lambda or ECS runtime variable is set. A new one (an endpoint override, an auth
  bypass) is guarded the same way, with a test in `tests/config.test.ts`.

## Layout

- `src/dynamo.ts` - the keys (everything of a session under `pk = s#<id>`, built from the id HERE
  and nowhere else), the item calls, the transaction (`transact`, `Uow`: versions read, one
  `TransactWriteItems` with a condition per item, the session's item as the `lock`, a
  `ClientRequestToken` resent when an answer is lost), the limits refused before they are met,
  blobs (values larger than an item: parts written ahead, a pointer in the transaction; parts
  nothing names are collected BY AGE - never deleted because "the transaction did not commit" or
  "the value was replaced"), the sweep's index (`dueSessions`).
- `src/store.ts` - every fenced write: runs and snapshots, the journal, the lease (watched, never
  computed from a clock), events (and their cap), parked items. `src/limiter.ts` - the bucket.
- `src/session.ts` - `SessionCore`: every transition (swarm-shared's reducer applied; its effects
  as outbox items; one transaction). `src/host.ts` - `Swarm`: a transition and its drain, the
  attempts' port, the outbox, the timer, the watchdog, retention, the sweep.
- `src/queue.ts` - the SQS client and the message shapes (`parseTask`: what a message may be).
  `src/worker.ts` - what a delivery does and its verdict (`done` | `retry` | `busy` | `drop`); no
  HTTP. `src/steps.ts` - what an attempt does (an agent per attempt, the hooks on DynamoDB).
  `src/pipeline-run.ts` - a pipeline's replay. `src/poller.ts` - the container's consumer.
  `src/lambda.ts` - the SQS event's consumer. `src/lambda-url.ts` - a Function URL event <-> fetch.
- `src/backend.ts` + `src/feed.ts` + `src/gateway-main.ts` - the gateway. `src/worker-main.ts`,
  `src/main.ts` - the image's entry. `src/lambda-worker.ts`, `src/lambda-gateway.ts` - the
  functions' entries. `src/runtime.ts` - what both share. `src/secrets.ts` - `<NAME>_SECRET_ID`.
- `src/config.ts`, `src/env.ts`, `src/agent-config.ts` - the environment. `src/redact.ts`,
  `src/log.ts` - the log filter. `src/subagents.ts`, `src/pipelines.ts`, `src/child-ask.ts`,
  `src/json.ts`, `src/ids.ts`, `src/http-adapter.ts` - copies of examples/swarm-gcp's.
- `deploy/terraform` (everything but the secrets' values, the zip and the image; the provider's
  lock file is committed), `Dockerfile` (+ `Dockerfile.dockerignore`, an allowlist: the build
  context is the repo root).
- `scripts/dynamodb-local.mjs` (DynamoDB Local's archive, pinned by checksum),
  `scripts/with-dynamodb.mjs` (runs a command with one), `scripts/build.mjs` (`build`: the Lambda
  bundles and their `package.json` - `scripts/lambda-manifest.mjs`: EXACT versions, never a range),
  `scripts/package-lambda.mjs` (`package:lambda`: their `node_modules`, a `pnpm deploy --prod` from
  the lockfile - never `npm install`), `scripts/local.ts` (`dev`).
- `tests/` - `node --test`, in `pnpm check` (the ones that need DynamoDB skip without DynamoDB
  Local - loudly: `ci.yml` has none, `swarm-aws.yml` requires it). `e2e/` - real processes
  (`test:e2e`, not in `pnpm check`; `swarm-aws.yml`).

## Rules

- **A transition is one transaction, and its effects are outbox items.** State, markers, parked
  items, children and the outbox are written together; an effect is made after the commit
  (`Swarm.drain`), in order. Never call another service inside a transaction, never make an effect
  that is not an outbox item. A message that is not a `start` is NEVER given up; a `start` given
  up fails its turn or child - never leave a session "running" for something nobody will finish.
- **Every transition writes the session's item** (the `lock`): that is what makes two transitions
  exclude each other, and what covers the items a transition only read. A transaction that does
  not take the lock must carry a condition on every item its decision rests on.
- **A transaction's function runs again** on a conflict: it decides from what it reads in THAT
  run. A commit whose answer was lost is resent under its token; when no answer ever comes the
  commit MAY be in: never delete parts for it, and a write that was refused deletes its parts only
  after reading the owner again (`discardUnnamed`). `tests/helpers/store.ts` `ambiguous` plays it.
- **SQS delivers twice.** No message may assume it is the only copy: a phase's outcome is applied
  once, a replaced message is dropped by its generation (`r`), and a second delivery must never
  stop, fence, supersede or fail an attempt that works (`busy`, uncounted). The count of attempts
  is the store's, taken when a delivery begins - never the queue's receive count, and never a
  reason alone to fail a phase (the recorded run first, then the lease, then `heardAt`).
- **No decision compares a stored time with a local clock.** The lease is watched for a TTL by the
  process that wants it and taken on the item it watched. Clocks are for guesses whose worst case
  is one more message (the watchdog: it never fails a phase on its clocks - the delivery decides)
  or a slower bucket (the limiter). A holder skips a renew only when its lease was WRITTEN less
  than TTL/6 before, and a renew the store did not answer stands only while the next renew still
  falls inside one TTL of the last write (`steps.ts` `renew`): it gives the run up before a
  watcher may take it. A run that gave up holds nothing: from the core's `lease.lost` event on,
  the attempt's batches carry no lease (its events are still written - `runOne`'s `gaveUp`), so
  the counter a watcher waits on does not move again (`tests/steps.test.ts`).
- **Fences** (security boundary - a change needs a test and a mutation check): a checkpoint writes
  at `attempt >=` the stored one, a resume at `>`, nothing below the run's `fence`; a resume
  raises the fence; a run with no plan is superseded; a journal append and an event batch carry
  the run's item in their transaction; every outcome is applied once per phase; a heartbeat or
  event batch of a phase that is not the current one answers stop. `tests/store.test.ts`,
  `tests/session.test.ts`, `tests/steps.test.ts` (with the real core) pin them.
- **The worker has no HTTP surface, and must not get one.** Its way in is a message; `parseTask`
  checks it as if anyone could have written it. A new task kind is a new way into the session
  logic: it needs the check, a test in `tests/worker.test.ts`, and the queue policies in
  `deploy/terraform/sqs.tf` are what keeps strangers out (`tests/deploy.test.ts`).
- **Keys are built in `dynamo.ts` only**, from ids it checked. **No item for a made-up id**: items
  are made by `create` only (`tests/session.test.ts` counts them).
- **Mind the limits** (README has the table): a value that may outgrow 400 KB is a blob; the
  session's item is written per transition, never per event or heartbeat (and the state blob only
  when the transition changed it); a transaction stays under 100 actions - what grows one is
  bounded where it comes in (a turn holds at most `PARK_MAX_OPEN` open items; a stop of more
  children than fit is done in parts, `stopChildren`); a timer further than 15 minutes is stored, not sent. A new access pattern
  needs its IAM action in `deploy/terraform/iam.tf` (`tests/deploy.test.ts` compares the lists
  with the commands the code sends) - DynamoDB Local checks no permissions and will not tell you.
- **What a store or a queue said of a failure goes to the log, never to a client** (`backend.ts`:
  one fixed sentence) and never into a verdict, a turn's error (`worker.ts` `failureText`) or the
  stream: the hooks the core calls throw a `PlatformError` with a fixed message in place of AWS's
  (`steps.ts` `shielded`) - the core quotes a hook's error in its own errors and `log` events. A
  transaction that does not fit (`TransactionTooLargeError`) is not "busy": the phase fails saying
  so, the gateway answers 500 `too_large`. Logs go through `createLogger` of `log.ts` (redacted).
  `/healthz` and `/readyz` touch nothing.
- **Steering** (swarm-shared's `steering.ts`, wired in `steps.ts` `runOne`): an attempt reads its
  turn's steering list in a read-only transaction (`SessionCore.steering`) - nothing written,
  `null` unless the turn and the phase `k` are the current ones; its poll waits on `steerSleep` (a
  real timer by default), never the attempt's `sleep` (the lease's virtual clock in the tests).
  Only the gateway turns it off (`IGatewayDeps.steer: false`); there is no worker-side switch
  (Cloudflare's `IAgentSetup.steering` is for Workers built on that port).
  `tests/steps.test.ts` ("steering: ...", on DynamoDB Local) pins it.
- **A reader never moves its cursor past a row it did not see** (`feed.ts` `settledRead`): a Query
  is read-committed per item, so a read during a batch's commit can miss rows of it. A new kind of
  row in a stream needs its place in `follows` (the stream's numbering), with a test.
- **A pipeline's replay is a function of its log** (`pipeline-run.ts`). An orchestrated graph's
  editor answers are part of that log: each pause's is asked by the first replay that reaches it
  without one and recorded once (`recordRevision`); every replay then takes the one on record.
- **Auto** (`SESSION_MODE=auto`, swarm-shared's `choosesMode` / `chooseTurnMode`): the meta
  carries `auto` (fixed at create), the turn's phase 0 says `auto`; `chooseModeTurn` records the
  core's `chooseMode` answer as the blob `mode.<turn>` (written once) and writes the turn.started
  marker with it, then the message runs `planGraphTurn` or the turn as any turn; a later message
  reads the record (one that may only report what is on record asks nothing); `turnOutcome` adds
  the choice's usage to a completed turn, `planGraphTurn` to the graph's plan usage.
  `tests/orchestrator.test.ts` (the record, a second delivery, the fallback) and
  `e2e/orchestrator-auto.test.ts` (both modes with the scripted model).
- **Orchestrator mode** (`SESSION_MODE=orchestrator`; swarm-shared's `orchestrator-state.ts` and
  `orchestrator-host.ts` hold the rules - the security boundary): the session's meta carries
  `orchestrated` (fixed at create) and `graphTurn`; a turn's first message plans
  (`planGraphTurn`: version 1 recorded as the blob `graph.<turn>.1`, written once) and
  `startGraph` starts the turn's pipeline once (a turn being stopped ends stopped); the turn's
  phase then answers `graph`, `live().graph` keeps the watchdog off it, and the graph's outcome is
  applied as the turn's phase 0 (`finishChild`); a stop of the turn stops the graph. A node visit
  with `orchestrated` runs `runOrchestratedVisit` (the recorded version, never parks). Messages may
  name `graph-<session>-...` (`WORKFLOW_ID`, `workflowIdOf`). `tests/orchestrator.test.ts` and
  `e2e/orchestrator.test.ts` pin it, every guard mutation-checked.
- Shared logic belongs in `swarm-shared`, not here. The copies from the other swarms (`steps.ts`'s
  planning and event writer, the marker rows in `store.ts`, the bucket math, `redact.ts`,
  `json.ts`, the env validators, the node:http adapter) are candidates to move; when one of the
  other swarms changes them, check these.
- A change the swarm needs in the core is made in `packages/agent` (and its browser sibling), with
  its tests - not worked around here. Only the agent's public API.
- Every new env var: `src/config.ts` / `src/agent-config.ts`, a test in `tests/config.test.ts`,
  the README's tables, `.env.example` if a local run needs it, and Terraform if a deployment does
  (`tests/deploy.test.ts` fails on a variable the app does not read).
- Imports with `.ts` extensions (type stripping); `erasableSyntaxOnly`. pnpm does not hoist -
  declare what you import.

## Commands

```bash
pnpm --filter swarm-aws dynamodb:install     # once: DynamoDB Local (Java 21 runs it)
pnpm nx run-many -t typecheck format:check build test -p swarm-aws
pnpm nx run swarm-aws:test:e2e               # a few minutes; one file:
                                             # node scripts/with-dynamodb.mjs --require node --test \
                                             #   --experimental-strip-types e2e/<name>.test.ts
docker build -f examples/swarm-aws/Dockerfile .                  # from the repo root
terraform -chdir=examples/swarm-aws/deploy/terraform fmt -check  # and: init -backend=false, validate
```

The e2e spawn `node src/main.ts gateway | worker` processes and kill them at the end; after an
interrupted run check `ps` for leftovers (and for a `java ... DynamoDBLocal.jar` one).
