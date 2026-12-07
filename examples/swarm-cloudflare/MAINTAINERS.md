# Swarm on Cloudflare - for maintainers

The README is the example's manual, for whoever runs or deploys it, and is published on the site (https://agent.dudko.dev/docs/deploy/cloudflare/). This file is for whoever changes the example in this repository: how it is developed and tested. The site does not publish it. The rules are in [CLAUDE.md](CLAUDE.md).

## Development and tests

The workspace project `swarm-cloudflare` (`examples/swarm-cloudflare`): `typecheck` (the Worker
against `@cloudflare/workers-types`, tests and e2e against Node's), `format:check`, `build` (`wrangler
deploy --dry-run --outdir dist`: the bundle exactly as a deploy would upload it - it needs no
network at all, checked in an empty network namespace), `test`, and `test:e2e`.

```bash
pnpm nx run-many -t typecheck format:check build test -p swarm-cloudflare
pnpm nx run swarm-cloudflare:test:e2e      # wrangler dev, a few minutes
```

- **Unit tests** (`tests/*.test.ts`, `node --test`, in `pnpm check`): the object's tables over
  `node:sqlite` behind the shape of a Durable Object's `ctx.storage.sql` (the fences, the journal,
  the supersede, the lease, the events, the parked items, the blobs); the session's object (`SessionHost`)
  with the Workflow instances played by the test (every transition, the children, a child's wait,
  stop, the idle timer, the outbox, the watchdog); the steps with the real core against the
  scripted model (a phase, a lost result, parking, a stop, a refusal, both fences against an
  attempt the engine gave up on, and a renew the object did not answer); the lease as a step keeps
  it (`tests/lease.test.ts`: every batch answer that says held is a write, a renew the object did
  not answer stands only while the lease's last write holds, never turns "not held" into "held");
  the Worker's gateway and backend and the object's streams; the
  configuration, the ids, the limiter; what keeps a session from getting stuck
  (`tests/durability.test.ts`: an event never dropped, a start given up failing its turn, the alarm
  set with the transaction, a crash between the commit and the drain, the watchdog's own deadline
  and each of its branches, a zombie step told to stop and its events refused, the idle end of a
  parked turn, retention, no tables for a made-up id, the RPC allowlist); the Workflow classes
  themselves with `cloudflare:*` stubbed and a small engine playing the runtime
  (`tests/workflows.test.ts`: a `PipelineWorkflow` killed in the middle of its graph replays the
  same steps in the same order, makes none of them again and starts each visit once; a `settled`
  wait that timed out is taken again); the Orchestrator mode (`tests/orchestrator.test.ts`: the
  real Workflow classes, the object and the real core on a small runtime - a graph turn with a
  failed visit and an edit recorded as version 2, small talk, a steered message reaching the editor
  once, a stop mid-graph, the graph's instance killed after its edit and replayed, a forged node and
  a node of another version refused, a version recorded once, the graph started once; every guard
  mutation-checked, the shared rules in swarm-shared's `tests/orchestrator-host.test.ts`); the log filter (`tests/redact.test.ts`). The tests that run the
  real core move their own time (`tests/helpers/time.ts`: the core's lease timers, the object's
  clock, a step's clock and its wait for a lease) and hold a slow model at a gate: nothing in them
  waits on, or races, the clock. Why `node --test` and not `@cloudflare/vitest-pool-workers`:
  the code is written so that everything but the thin `cloudflare:*` classes runs in Node, so the
  state transitions and the guards are tested fast and without workerd (and mutation-checked in
  seconds), with the repository's one test runner; the platform glue - the bindings, the events
  between the object and the instances, retries, a killed runtime - is what the e2e run in a real
  workerd, the bundle that deploys.
- **End to end** (`e2e/*.test.ts`): `wrangler dev` on a temporary `--persist-to`, the scripted
  OpenAI-compatible model of `packages/agent/tests/helpers/openai-server.ts`, the MCP server of
  `@dudko.dev/test-servers`, the HTTP API. Mirrored from examples/swarm's integration tests:
  `session` (a turn end to end, replay from a cursor, `Last-Event-ID`, live, the refusals - plus
  the per-session stream cap), `parking` (park, answer, the write once; a partial answer; stop
  during a park), `crash` (a step that throws; the dev server killed mid-step and started again),
  `stop` (stop, the next message, end), `subagents` (two children side by side, the per-round cap,
  stop while they run), `child-parking` ((a), (d), (e) - and an answer in another session's URL),
  `pipelines` (a wave, a routed node, the streams; stop while a node runs), and `mcp` (a structured
  MCP tool from workerd). Not mirrored: what is Postgres' or Temporal's own (`postgres.test.ts`'s
  races, continue-as-new, `zombie.test.ts`'s SIGSTOP - its guarantee is `tests/steps.test.ts`'s,
  with the real core), `limits.test.ts` (the limiter is unit-tested), the pipelines' caps and
  crash test, child parking's (b), (c), (f), (g) (covered by the unit tests of the shared reducer
  and of the object).
- CI: `.github/workflows/swarm-cloudflare.yml` runs the e2e (`ci.yml` already runs the four checks
  with every other project).
