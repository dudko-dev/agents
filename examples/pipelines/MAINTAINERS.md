# Pipelines executor - for maintainers

The README is the example's manual, for whoever runs or deploys it, and is published on the site (https://agent.dudko.dev/docs/deploy/pipelines/). This file is for whoever changes the example in this repository: how it is developed and tested. The site does not publish it. The rules are in [CLAUDE.md](CLAUDE.md).

## Tests

```bash
pnpm nx run-many -t typecheck format:check build test -p pipelines   # build = wrangler deploy --dry-run (offline)
pnpm nx run pipelines:test:e2e                                       # wrangler dev, a scripted model
```

- `tests/` (`node --test`, nothing external): the run's object and an attempt over `node:sqlite`
  and a replaying fake `step` (the order of visits, a replay after an eviction, a failure and the
  retry, cancel, the fences), a node visit with the real core on the agent package's scripted
  OpenAI-compatible model (the route call, a retry that resumes from the journal, a cancel), the
  HTTP API (the token on every route, CORS, the three checks of a save, unresolved references,
  runs, events), the zod schema against the format, the configuration; the cron grammar, the
  triggers' store and the alarm's fire, the hooks' guards and the human step (park, answer, the
  timeouts, a cancel, a form, a replay).
- `e2e/` (`test:e2e`): the Worker under `wrangler dev` with the scripted model - a wave, a join and
  a route, the event stream, a failed node retried, a cancel; and stage 2 (`e2e/triggers.test.ts`):
  a webhook, a file read by a node, a human step answered and one cancelled, a schedule fired by
  the alarm (an every-minute cron with the floor lowered). `apps/studio`'s browser tests start
  the same harness.

## A local Pipeline Studio against a local executor

`pnpm nx build @dudko.dev/agent-web-react && pnpm --filter studio dev` (`localhost:5175/studio/`,
which `.dev.vars.example`'s `CORS_ORIGINS` allows).
