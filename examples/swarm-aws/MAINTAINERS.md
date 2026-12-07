# Swarm on AWS - for maintainers

The README is the example's manual, for whoever runs or deploys it, and is published on the site (https://agent.dudko.dev/docs/deploy/aws/). This file is for whoever changes the example in this repository: how it is developed and tested. The site does not publish it. The rules are in [CLAUDE.md](CLAUDE.md).

## Development and tests

The unit tests of the attempts, the worker, the feed, the store and the functions wait on no
clock: the core's lease timers run on a clock the test moves (the core's own seam,
`Symbol.for('@dudko.dev/agent:run-lease-test-time')`), and so do the store's stopwatch, an
attempt's wait for a lease, the worker's deadline timer, the feed's polls and the built gateway's
stream timer (`tests/helpers/time.ts`); a "slow model" is a call the test holds; a wait is for
something the code reached, with a 30-second hang guard that is never an expectation. They are
meant to pass on a machine starved of CPU. (The queue tests drive the SQS stand-in, which keeps
SQS's own seconds - visibility timeouts, delays: there the waits are for what reached the queue,
with the same hang guard. The end-to-end tests run real processes on real time.)

The workspace project `swarm-aws` (`examples/swarm-aws`): `typecheck`, `format:check`, `build`
(the Lambda package, offline), `test` and `test:e2e`.

```bash
pnpm --filter swarm-aws dynamodb:install                        # once
pnpm nx run-many -t typecheck format:check build test -p swarm-aws
pnpm nx run swarm-aws:test:e2e                                   # a few minutes
```

`test` and `test:e2e` start DynamoDB Local themselves (`scripts/with-dynamodb.mjs`) and stop it.
Without it (no Java, or the archive not installed) the unit tests that need DynamoDB **skip,
saying why** - the others run - and the script says so in a banner before and after the run (and
as a warning annotation on GitHub Actions: the repository's `ci.yml` has no Java set up for it, so
most of this suite skips there). `REQUIRE_DYNAMODB_LOCAL=1` makes that a failure (`swarm-aws.yml`
sets it: that workflow is where they run), and the end-to-end tests always require it.

- **Unit tests** (`tests/*.test.ts`, `node --test`, in `pnpm check`): the store's foundation on
  DynamoDB Local (`dynamo.test.ts`: the keys, the optimistic transaction and its lock, a commit
  whose answer is lost, the limits refused before they are met, values larger than an item and
  their parts); every fenced write (`store.test.ts`: runs and snapshots, the journal's order and
  its race against a fence, the lease - watched, never computed - events, parked items, the
  limiter); the session with the messages played by the test (`session.test.ts`: every transition,
  six at once, children and their waits, the outbox and a process that dies before its drain, the
  timer near and far, the watchdog, retention, no item for a made-up id); the attempts with the
  real core against the scripted model (`steps.test.ts`: a phase, a lost result, parking, a stop,
  a refusal, an attempt over its time, both fences against an attempt that lost its run, a second
  delivery while a tool call is in flight); the worker's verdicts (`worker.test.ts`); the queues,
  the poller and the Lambda adapter against the SQS stand-in (`queue.test.ts`); the gateway over
  DynamoDB (`gateway.test.ts`); the polling feed (`feed.test.ts`); a pipeline's replay
  (`pipeline.test.ts`); the Orchestrator mode (`orchestrator.test.ts`: the plan recorded once, the
  graph started once, the watchdog off a turn whose graph runs, each pause's editor answer asked
  once and taken from the record by every later replay, an edit recorded as version 2, a forged
  node or a version not on record refused, a stop, small talk - every guard mutation-checked); the Function URL adapter (`lambda-url.test.ts`); the built functions
  invoked in-process (`lambda-entry.test.ts`); the configuration and the secrets
  (`config.test.ts`), the limiter's math, the log filter; and what is deployed, as text
  (`deploy.test.ts`).
- **End to end** (`e2e/*.test.ts`): the gateway and the worker as real processes
  (`node src/main.ts ...`, the worker polling), DynamoDB Local, the SQS stand-in over real HTTP,
  the scripted OpenAI-compatible model of `packages/agent/tests/helpers/openai-server.ts`, the MCP
  server of `@dudko.dev/test-servers`. Mirrored from examples/swarm's integration tests (and the
  other ports' e2e): `session` (a turn end to end, replay from a cursor, `Last-Event-ID`, live,
  the refusals, the stream cap), `parking` (park, answer, the write once; a partial answer; stop
  during a park), `crash` (a failure between steps; the worker killed mid-step; a second delivery
  while a tool call is in flight), `zombie` (a worker paused with `SIGSTOP` before its first
  snapshot and woken after the turn ended elsewhere), `stop`, `subagents` (two children side by
  side, the per-round cap, stop while they run), `child-parking` ((a), (d), (e)), `pipelines` (a
  wave, a routed node, the streams; stop while a node runs), `orchestrator`
  (`SESSION_MODE=orchestrator`: a failed visit and an editor edit, small talk, a steered message
  reaching the editor once, a stop mid-graph), `limits` (the shared bucket refuses a
  call: the turn fails, not retried), `mcp`, and `platform` (the worker is no endpoint and drops
  what is not a task; SIGTERM hands a turn over; a lost message; the sweep; the idle timer). Not
  mirrored: what is Postgres' or Temporal's own (`postgres.test.ts`'s races - their counterparts
  are in `store.test.ts` -, continue-as-new), `subagents-crash` and `pipelines-crash` (a child's
  attempt is the same code path as a turn's, covered by `crash`; a pipeline's replay killed half
  way is `pipeline.test.ts`'s), the pipelines' caps, child parking's (b), (c), (f), (g) (the
  shared reducer's unit tests and `session.test.ts`), and the worker as Lambda functions under a
  real runtime (the handlers are invoked in-process instead).
- CI: [`.github/workflows/swarm-aws.yml`](../../.github/workflows/swarm-aws.yml) - the checks and
  every test with DynamoDB Local, the image built (never pushed) and started read-only, Terraform's
  `fmt` and `validate`. No AWS credentials.
