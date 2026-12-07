# Swarm on Temporal + Postgres - for maintainers

The README is the example's manual, for whoever runs or deploys it, and is published on the site (https://agent.dudko.dev/docs/deploy/temporal/). This file is for whoever changes the example in this repository: how it is developed and tested. The site does not publish it. The rules are in [CLAUDE.md](CLAUDE.md).

## Development and tests

This is the workspace project `swarm` (`examples/swarm`), with `swarm-shared`
(`examples/swarm-shared`) - its platform-independent part. The swarm's source is TypeScript run
directly by Node (type stripping); its `build` only bundles the workflow code
(`dist/workflow-bundle.js`). `swarm-shared`'s `build` compiles it to `dist` (ESM + `.d.ts`), which
the swarm imports.

```bash
pnpm nx run-many -t typecheck format:check build test -p swarm,swarm-shared   # nothing external
DATABASE_URL=postgres://swarm:swarm@localhost:5432/swarm pnpm nx run swarm:test:integration
```

- **Unit tests of `swarm-shared`** (`examples/swarm-shared/tests/*.test.ts`): the session logic
  (parking, answers, children, caps, markers), the answer checks per kind, the cursor, the pipeline
  workflow's logic with the engine driven as the workflow drives it, a child's wait for a person
  (the answers it takes per kind, a partial answer, a re-park, a closed child; the session's
  notices and markers about it), the HTTP API as a fetch handler driven with `new Request(...)` -
  no sockets (routing, auth, CORS, bounds, error mapping, answers and the lookup and routing of a
  child's item, the listings, the stream: replay, cursor, live, keep-alive, the cap,
  backpressure, the client going away, shutdown) - and what the package ships (built files that
  import nothing but each other; `./workflow` without the HTTP API, a clock or I/O).
- **Unit tests** (`tests/*.test.ts`): the gateway over loopback - the shared handler behind the
  `node:http` adapter - with fakes (routing, auth, CORS, bounds, the stream, backpressure through
  the socket, a client that goes away, answers, the subagent and pipeline routes, what `node:http`
  takes that fetch cannot build), the limiter's math and loop, the SQL builders and the event
  writer, the lease and its fence, the activities in Temporal's `MockActivityEnvironment` (parks,
  resumes, a partial resume, the child activity, a pipeline node's run and route call), the
  subagent and pipeline tools and configs (every refusal), the config, the workflow bundle (the
  engine and `swarm-shared/workflow` in it, none of the agent's main entry, `ai`, `zod`, MCP or
  swarm-shared's HTTP API), the image's prune step, the Helm chart's values schema and its
  variables, and a
  **replay** of recorded histories (`tests/fixtures/*.history.json`: a session from before static
  subagents, two with subagent children, one with a pipeline child, the pipeline workflow and a
  node visit, and - with children that waited for a person - two sessions, a subagent child and a
  node visit that parked and were answered, and an orchestrated session turn and its graph's
  `pipeline` child with an applied edit) against this workflow code.
- **The Orchestrator mode** (`tests/orchestrator.test.ts`, swarm-shared's
  `tests/orchestrator-state.test.ts` and its gateway test): a node's agent from the worker's config
  only (nothing named = no tool, a name the agent lacks or another model refused, a tier, an ask
  denied), the recorded-graph match (byte for byte; another session, turn or version runs nothing),
  the plan and an edit checked and recorded, the edits counted from the record, a stale version
  refused, a retried pause answered from the record, the approval decision per mode (a widening or
  tainted edit applied under `autopilot` only), the untrusted tools carried to the next pause, and
  the graph's visit streams served under their session only. It is a security boundary: every
  guard has a mutation check (break the guard, a test fails) - run them again after a change
  there.
- **Integration tests** (`tests/integration/*.test.ts`) need a **Postgres** (`DATABASE_URL`; they
  migrate it) and start a **Temporal dev server** with `@temporalio/testing` (downloaded once from
  temporal.download; or set `TEMPORAL_CLI_PATH` to a `temporal` binary). The model is the agent
  package's scripted OpenAI-compatible server - no provider, no key. They cover a session end to end
  over SSE, ordering and replay from a cursor, continue-as-new and the idle end, a worker process
  killed mid-turn and the turn finished by another under attempt 2, stop and end, the limiter
  delaying and refusing (alone and inside a turn), snapshot fencing, the journal and its fence
  (the race of a late append against a resume), a superseded run refused everything (and the race
  of a late append, or a late first snapshot, against the supersede), a worker process paused
  (SIGSTOP) before its run's first snapshot and woken after the retry finished the turn (its tool
  call does not run; the turn ends once), the event log and its NOTIFY, a turn parked on a
  person's question and answered through the gateway (the write runs once), a partial answer, a
  partial resume parking again, stop during a park, two subagent calls run as two child workflows
  in parallel, the per-round cap, stop while children run, a worker killed while children run, a
  pipeline call (a wave of two node visits side by side, a routed node, the streams and their
  routes), the pipeline caps, stop during a pipeline, a worker killed mid-node (another
  finishes it; the finished node does not run again; the node's write runs once), and children
  that wait for a person (`child-parking.test.ts`): a subagent child and a pipeline node visit
  that park on a write and are answered through the gateway (the write runs once, the next node
  runs), a deny answer, two children waiting at once and a partial answer, a stop while a child
  waits, `CHILD_ASK=deny`, and a worker killed while a child waits; and the Orchestrator mode
  (`orchestrator.test.ts`, `orchestrator-crash.test.ts`): a graph turn whose visit fails and whose
  editor adds a node (recorded as version 2), small talk as an ordinary turn, a stop mid-graph, a
  message steered into the graph that reaches the editor once, and a worker killed mid-visit (the
  recorded node resumed on another worker, its write run once).
  `SWARM_TEST_VERBOSE=1` shows the child workers' output.
- CI: [`.github/workflows/swarm.yml`](../../.github/workflows/swarm.yml) runs both against a
  Postgres service, builds the image (no push) and smoke-tests it, and checks the Helm chart (lint,
  template, kubeconform - see the chart's README). Publishing is `swarm-image.yml`.

## Publishing the image

Published by
[`.github/workflows/swarm-image.yml`](../../.github/workflows/swarm-image.yml) for `linux/amd64`
and `linux/arm64` to `ghcr.io/dudko-dev/agent-swarm` and, when the `DOCKER_USER` / `DOCKER_PAT`
secrets are set, `docker.io/sergdudko/agent-swarm` - on the agent's release tag (`agent-v<version>`:
tags `<version>`, `latest`, `sha-<short>`) and by hand (`workflow_dispatch`: `sha-<short>` unless
the ref is the release tag), with OCI labels (source, revision, version, licenses).

The install is pruned by [`scripts/prune-image.ts`](scripts/prune-image.ts).
