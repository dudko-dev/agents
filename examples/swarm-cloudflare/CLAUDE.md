# CLAUDE.md

> The workspace project `swarm-cloudflare` at `examples/swarm-cloudflare`. The root `CLAUDE.md` has
> the workspace commands and the shared rules; this file is about this project only. `README.md` is
> the user's guide (the architecture, the mapping from the Temporal swarm, every env var, deploying).

> **Maintainers' material is not in the README.** The README is the user's manual, published on the
> site. Building, testing, publishing, CI, version bumps and how the pictures are made go in
> [MAINTAINERS.md](MAINTAINERS.md) (or here), which the site does not publish; the site's
> `tests/no-maintainer-docs.test.ts` and `scripts/sync-docs.mjs` refuse that material on a page.

## What it is

The swarm of `examples/swarm` - `swarm-shared`'s HTTP API and session semantics - on Cloudflare:
`SessionDO` (one Durable Object per session, SQLite) is the session's single writer; `TurnWorkflow`,
`SubagentWorkflow`, `PipelineWorkflow` and `PipelineNodeWorkflow` run the turns and the children,
one `agent.run` attempt per step; `LimiterDO` holds the shared limits. The Node core runs in workerd
under `nodejs_compat`. **Private, never published** (not in `.github/scripts/release-plan.mjs`;
keep it out). No version bumps, no CHANGELOG.

## Boundaries

- **Never deploy and never log in.** No `wrangler deploy` (but `--dry-run`, which is `build`), no
  `wrangler login`, no remote bindings (`remote: true`), no `--remote`, no account calls - in code,
  scripts, tests or CI. Local only: `wrangler dev` / Miniflare. Deploying is the owner's, by hand
  (README "Deploying"). CI holds no Cloudflare secret; do not add one.
- **Secrets** are Worker secrets (`.dev.vars` locally, gitignored). Never in `wrangler.jsonc`, a
  test or a fixture; the e2e use obvious fakes (`not-a-real-key`).

## Layout

- `src/store.ts` - the object's tables and every fenced write (runs, journal, lease, events, parked,
  children, phases, outbox). `src/sql.ts` the storage shape it needs (a DO's `ctx.storage` or
  `node:sqlite` in tests) and `splitText` (rows hold 2 MB).
- `src/session.ts` - `SessionCore`: every transition (swarm-shared's reducer applied, its effects as
  outbox rows, in one transaction). `src/host.ts` - `SessionHost`: the RPC surface, the DO-local
  gateway for the streams, the outbox drain, the alarm, the watchdog. `src/durable.ts` - the thin
  `cloudflare:workers` classes (`SessionDO`, `LimiterDO`): keep them thin, logic belongs in the two
  files above (they run in Node tests).
- `src/workflows.ts` - the Workflow classes; `src/steps.ts` - what a step does (an agent per step,
  the hooks on the object, `runOne`, the fences' client side). `src/backend.ts` + `src/gateway.ts` -
  the Worker's `ISessionBackend` and its routing (streams forwarded after the credential check -
  a visitor's token bound to another session never wakes an object), the visitors' rate buckets in
  `LimiterDO` (`durableRateLimiter`).
- `src/worker.ts` - the `./worker` entry for a Worker built on this one (examples/
  support-cloudflare): `createSwarmFetch({ backend?, admit?, corsAllowHeaders?, steer? })` (index.ts is it with nothing
  changed), `useAgentSetup` (runtime.ts: the agent's setup from a factory instead of the env), and
  the helpers such a Worker needs. `IAgentSetup.turnConfig` / `createAgent` / `steering` are applied in
  `steps.ts` / `runtime.ts`. `tests/worker.test.ts` and the last test of `tests/steps.test.ts`
  pin them. `package.json` `exports` names `.` and `./worker` (TypeScript source: the dependant
  bundles it with wrangler and strips types in its tests).
- `src/redact.ts` - the log filter. `tests/helpers/cloudflare.ts` - `cloudflare:*` stubbed for Node.
  `tests/helpers/time.ts` - virtual time for the tests that run the real core (the core's lease
  timers, the object's clock, a step's clock and wait), a gate in front of the scripted model, and
  `until` (a hang guard, never an expectation) - the same helper as examples/swarm-aws' and -gcp's.
- `src/agent-config.ts` (env -> agent config, providers built in code, HTTP MCP only),
  `src/subagents.ts`, `src/pipelines.ts`, `src/child-ask.ts` - adapted copies of examples/swarm's
  (budget closures instead of AsyncLocalStorage). `src/config.ts`, `src/env.ts` - the env.
- `tests/` - `node --test` over the logic (in `pnpm check`). `e2e/` - against `wrangler dev`
  (`test:e2e`, not in `pnpm check`; `swarm-cloudflare.yml`).

## Rules

- **The object is the single writer, and a transition is one transaction.** State, markers, parked
  items, children and the outbox rows of its effects are written together (`transactionSync`); an
  effect is made after it, in order, idempotently (instance ids are functions of what they run).
  Never call another service inside a transaction, never make an effect that is not an outbox row.
  The alarm is set in the same turn as the transaction (`settle`). An `event` effect is NEVER
  given up (only dropped once its instance is over); a `create` given up fails its turn or child -
  never leave a session "running" for something nobody will finish.
- **Fences** (security boundary - a change needs a test and a mutation check): a checkpoint writes
  at `attempt >=` the stored one, a resume at `>`, nothing below the run's `fence`; a resume raises
  the fence (`fenceRun`); a run with no plan is superseded (`supersedeRun`, fence to the top); a
  journal append is refused under the fence; the lease is revoked by a newer attempt and taken only
  once it ran out. Every outcome a step reports is applied once per phase (`phases`). A heartbeat
  or event batch of a phase that is not the current one answers stop, and a step's events below
  its run's fence are not written (`unfencedRows`). `tests/store.test.ts`, `tests/session.test.ts`,
  `tests/durability.test.ts`, `tests/steps.test.ts` (with the real core) pin them.
- **The holder's lease** (`steps.ts` `createLeaseRenewer`; host.ts `heartbeat`, `appendEvents`):
  every answer of the object that says held is a WRITE of the lease (`until` = the object's clock +
  TTL), an event batch's included - `tests/lease.test.ts` pins it. So the core's renew may stand on
  a batch's answer for a third of the TTL (`LEASE_SKIP_SHARE`), and a healthy holder writes at least
  every 2 * TTL / 3. A renew the object did not answer (`isStoreBusy`: a stub error with `retryable`
  or `overloaded`) stands on the last confirmed write (the take, a renew, a batch) only while the
  core's next renew still falls inside its TTL; then the error goes to the core, which gives the
  run up before a newer attempt may take it. "Not held" is never turned into "held"; any other
  error goes to the core at once. A run that gave up holds nothing: from the core's `lease.lost`
  event on, the step's batches carry no lease (its events are still written - `runOne`'s
  `gaveUp`), and the object refuses a renew once `until` ran out (store.ts `leaseRenew`) - a late
  batch never holds the run a TTL longer; `tests/steps.test.ts` and `tests/store.test.ts` pin
  both. If a batch ever answers held WITHOUT writing (a write skipped
  because the last one is recent), the skip window must shrink to examples/swarm-gcp's (TTL / 6 of
  the last write that wrote). A change here needs a test in `tests/lease.test.ts` or
  `tests/steps.test.ts` and a mutation check (answer held after the TTL ran out, turn not held into
  held, swallow the error for good - each must fail a test). The rule is examples/swarm-gcp's
  `createLeaseRenewer` (a copy, not shared: the error classes, the error shielding, the skip window
  and the attempt's `moved` differ); when one changes, check the other.
- **Tests wait on what the code did, never on the clock.** A slow model is a call held at the gate,
  a tool in flight is one the test holds, a lease's TTL passes when the test moves the virtual time
  (`tests/helpers/time.ts`); "it waited for the lease" is the object's answers on the test's clock,
  "before the slow answer" is the model never having answered. No sleep as a wait, no wall-clock
  bound; a poll for a condition is `until` (a hang guard).
- **Visitors** (`GATEWAY_AUTH=visitor`, swarm-shared's `visitor.ts`; security boundary): the
  session's owner is stored in its meta by `create`, in the same transaction, and a create for
  another owner is refused (`exists`) - a session is never handed over; `owner` is an RPC method
  that makes no storage for a made-up id. The Worker checks the credential (and a session-bound
  token's session) before forwarding a stream; the object's own handler checks the credential and
  the owner again. `LimiterDO` forgets a visitor bucket once it is full again (an alarm every
  take moves on, limiter.ts `takeExpiring`). `tests/visitor.test.ts` drives them with real
  objects; a change needs a test there and a mutation check.
- **Answers are checked three times**: by the gateway (swarm-shared), by the reducer or the child's
  wait in the object, by the core. A child's answer is routed only to a child that exists and still
  waits; a parked item is looked up in its own session only.
- **Workflow code replays.** A Workflow's `run()` is re-executed from its step results: every side
  effect is inside a named `step.do`, step names are deterministic (`phase k`, `resume <k>.<round>`,
  `settled <n>.<round>`, `stream <point>`), results are small JSON strings. Renaming a step breaks
  instances in flight. `tests/workflows.test.ts` replays a `PipelineWorkflow` killed mid-graph.
- **Auto** (`SESSION_MODE=auto`, swarm-shared's `choosesMode` / `chooseTurnMode`):
  `ITurnParams.auto` is fixed when a fresh turn's instance is created; its step `mode`
  (`runModeStep`) records the core's `chooseMode` answer in the object (`mode:<turn>`, written once;
  `turnMode` / `recordTurnMode` on the RPC allowlist) and writes the turn.started marker with it,
  then the instance goes on as `orchestrated` or with `phase 0`; `turnOutcome` adds the choice's
  usage to a completed turn, `runPlanStep` to the graph's plan usage. `tests/orchestrator.test.ts`
  (both modes, an instance killed after the step: not asked again).
- **Orchestrator mode** (`SESSION_MODE=orchestrator`; swarm-shared's `orchestrator-state.ts` and
  `orchestrator-host.ts` hold the rules - the security boundary): `ITurnParams.orchestrated` is
  fixed when the turn's instance is created (a session without the mode never gets it, so its
  steps never change); step `plan` (`runPlanStep`) records version 1 in the object
  (`graphVersion` / `recordGraph`: blobs `graph:<turn>:<v>`, written once) and `startGraph` starts
  the turn's pipeline child (once; a turn being stopped ends stopped); the turn's instance waits
  for `graph-done`. The object applies the graph's outcome as the turn's phase 0
  (`finishGraph`), and a stop of the turn stops the graph. `PipelineWorkflow` with
  `orchestrated`: the definition from its input, no stream start, batches in the session's stream
  at the turn, step `revise <wave>` (`runReviseStep`: the steered messages read from the object
  from the count delivered, swarm-shared's `reviseOrchestratedGraph`). A node visit with
  `orchestrated` runs `runOrchestratedVisit` (swarm-shared's `orchestratedVisitConfig` against the
  recorded version; never parks). `tests/orchestrator.test.ts` pins it, every guard mutation-checked.
- **The RPC surface is an allowlist** (`RPC_METHODS`, host.ts): a new host method is private until
  it is named there; `tests/durability.test.ts` and `tests/workflows.test.ts` pin it. `steering`
  (a turn step's read of its steering list) is one: read only, `null` unless the turn and the
  phase `k` are the current ones.
- **Steering** (swarm-shared's `steering.ts`, wired in `steps.ts` `runOne`): its poll waits on
  `steerSleep` (a real timer by default), NEVER the step's `sleep` - that one is the lease's
  virtual clock in the tests, and sharing it moves the lease. `IAgentSetup.steering: false` gives a
  turn no control and no reads; `createSwarmFetch({ steer: false })` refuses the field
  (examples/support-cloudflare uses both). `tests/steps.test.ts` ("steering: ...") and
  `tests/worker.test.ts` pin them, mutation-checked.
- **No storage for a made-up id**: tables are made by `create` only; every other path checks
  `tables()` first. Retention deletes an ended session's storage (`deleteAll`).
- **Logs go through `safeLogger`** (redact.ts): outside text only as a field (`error`, `message`,
  ...), never as the line; `/readyz` answers one word and touches no object.
- **Only ids cross** into Workflows and events (1 MiB limits); big values stay in the object.
- **No AsyncLocalStorage, no I/O across requests**: an agent (and its MCP connections) per step.
- Shared logic belongs in `swarm-shared`, not here. The adapted copies above (and `planTurn` /
  `requestsOf` in `steps.ts`) are candidates to move there; when examples/swarm changes them, check
  these.
- A change the Worker needs in the core is made in `packages/agent` (and its browser sibling), with
  its tests - not worked around here.

## Commands

```bash
pnpm nx run-many -t typecheck format:check build test -p swarm-cloudflare
pnpm nx run swarm-cloudflare:test:e2e    # wrangler dev; a few minutes, run one file with
                                         # node --test e2e/<name>.test.ts from this directory
```

`build` writes `dist/` (gitignored) - the bundle a deploy would upload; it needs no network. The e2e
start `wrangler dev` with `--persist-to` a temporary directory and kill it (its process group) at the
end; a leftover `wrangler dev` holds memory - check `ps` after an interrupted run.
