# CLAUDE.md

> The workspace project `support-cloudflare` at `examples/support-cloudflare`. The root `CLAUDE.md`
> has the workspace commands and the shared rules; `examples/swarm-cloudflare/CLAUDE.md` the rules
> of the runtime underneath. `README.md` is the user's guide - a generic recipe for a public chat on
> anyone's site (the guards and why, every variable, deploying your own), with placeholder
> addresses only. OUR instance (agent.dudko.dev's addresses, gateway and key aliases, mail zone,
> the deploy runbook) is in [MAINTAINERS.md](MAINTAINERS.md), never in the README. This file is about this project only.

> **Maintainers' material is not in the README.** The README is the user's manual, published on the
> site. Building, testing, publishing, CI, version bumps and how the pictures are made go in
> [MAINTAINERS.md](MAINTAINERS.md) (or here), which the site does not publish; the site's
> `tests/no-maintainer-docs.test.ts` and `scripts/sync-docs.mjs` refuse that material on a page.

## What it is

The support chat of agent.dudko.dev: the Worker `agent-support`. **Private, never published**
(not in `.github/scripts/release-plan.mjs`; keep it out). No version bumps, no CHANGELOG.

## Boundaries

- **Never deploy and never log in**: no `wrangler deploy` (but `--dry-run`, which is `build`), no
  `wrangler login`, no remote binding, no `--remote`. Local runs use `.wrangler.local.jsonc`
  (`scripts/local-config.mjs`: `wrangler.jsonc` without `ai`, which is remote-only).
- **No real model, Turnstile or e-mail call** in tests: a scripted model (`tests/helpers/models.ts`,
  `e2e/scripted.ts`), a fake siteverify, Miniflare's local `send_email` (a `.eml` file).
- **Never the author's address in the repo**: `SUPPORT_AGENT_AUTHOR_EMAIL` is a deploy-time
  variable, set in the dashboard (`keep_vars`), never in `wrangler.jsonc`; the Worker refuses
  to start without it or with a placeholder (`config.ts`).
- Secrets are Worker secrets (`.dev.vars` locally, gitignored); the tests use obvious fakes.

## Reuse, don't fork

The runtime is `swarm-cloudflare`'s, re-exported as it is (`SessionDO`, `LimiterDO`,
`TurnWorkflow`), through its `./worker` entry: `useAgentSetup` (the agent, `turnConfig`,
`createAgent`), `createSwarmFetch({ admit, corsAllowHeaders })` (Turnstile's header). A change the runtime needs is made THERE (or in
`swarm-shared`), with its tests - never a copy here.

## Layout

- `src/index.ts` - the Worker: bindings wired to the modules below. `src/worker.ts` - the fetch
  without bindings (config check, `guards.ts`, the swarm, `egress.ts`).
- `src/config.ts` - every `SUPPORT_AGENT_*`; `swarmConfigProblem` (the gateway must be visitor +
  anonymous + exact origins + no answer kinds). `src/model.ts` - the providers, AI Gateway (by id, or a custom domain behind Access: its
  credentials go only to the gateway - a security boundary).
- `src/agent.ts` - the agent's config and setup (TWO tools; `planning: false` and
  `synthesize: 'auto'`: a turn is one direct step whose reply is the answer - `e2e/scripted.ts`
  answers as that step). `src/prompt.ts` - the system prompt
  (run-stable) and the fixed refusals. `src/skills.ts` - the four skills. `src/site.ts` -
  open_site_page (the generated list of the site's pages; a security boundary).
  `src/knowledge.generated.json` - GENERATED, not committed (gitignored): `scripts/knowledge.mjs`,
  the nx target `knowledge`, which typecheck, build, test and test:e2e depend on.
- `src/classifier.ts`, `src/gate.ts` - the classifier in front of the agent; `src/contact.ts` -
  contact_author; `src/reply-contact.ts` - its reply contact, parsed from the visitor's words;
  `src/turnstile.ts`, `src/admission.ts`, `src/counter.ts` (+ `src/durable.ts`, `CounterDO`) -
  the admission; `src/guards.ts` - text only; `src/egress.ts` - no internal error
  text out; `src/links.ts` - the link allowlist (the page carries the same list).
- `public/index.html` - the LOCAL demo page (`wrangler dev --assets public`; `public/vendor/` is
  copied in by `scripts/vendor.mjs`, gitignored). Never deployed: the production Worker has no
  assets.
- `tests/` - `node --test` (in `pnpm check`). `e2e/` - Playwright against `wrangler dev`
  (`test:e2e`; `support-cloudflare.yml`), `renders.spec.ts` (`RENDERS=1` writes `docs/*.png`).

## Rules

- **Every guard is a security boundary**: the table in the README names each one's test. A change
  to one needs its test changed with it and a mutation check (take the guard out: a test fails).
- **The classifier decides in code**: the model picks from an enum; `ALLOWED_TOPICS` decides. A
  failing classifier fails the turn - never lets it through.
- **The agent's tools are exactly contact_author and open_site_page** (+ the core's skill
  readers): `tests/agent.test.ts`. Adding one is a product decision, not a refactor.
- **open_site_page opens nothing itself**: it answers `{ url }` for a path of the generated list
  (`KNOWLEDGE.site.pages`, exact match; a `#anchor` only on a docs page) and the SITE navigates,
  after checking again (`apps/site/src/scripts/open-page.ts`). Both checks stay: never widen the
  list by hand - it comes from apps/site's sources (`scripts/knowledge.mjs`), and the site's e2e
  holds the page's list to this file's.
- **contact_author quotes the visitor's own words** (the gate hands the turn's input and the
  visitor's last messages to the tool), never the model's copy; the reply contact is parsed from
  them in code and required; the screener's `SENDABLE_VERDICTS` decide (the model picks a
  category); a refused attempt spends no count; the recipient, sender, subject and format are
  fixed.
- **Admission runs after the swarm's auth** (swarm-shared's `admit`): never move a stateful check
  in front of the credential (`worker.ts` only checks the body's shape before it). The swarm's
  buckets for every visitor come after it; the day's count is taken LAST in it and returned to be
  given back when those refuse - a new count everybody shares goes there and is given back too.
- **Never steered**: a message never joins a running turn (the classifier sees a fresh run's input
  only; `contact_author` quotes the visitor's messages): the guards refuse the `steer` field,
  `createSwarmFetch({ steer: false })` and the setup's `steering: false` stay - each pinned by a
  test (`tests/guards.test.ts`, `tests/agent.test.ts`).
- **No message text in logs**, at any level.
- The knowledge file is generated, never edited and never committed: nx's `knowledge` target writes
  it (atomically, only when it changed) before every task that reads it - typecheck, build, test,
  test:e2e, and the site's test:e2e; `pnpm dev` writes it too. Anything new that reads it gets the
  same `dependsOn`, never a `pre*` script (several tasks writing one file race). By hand:
  `pnpm nx knowledge support-cloudflare`. Its caps (`TOTAL_MAX` etc.) still fail the task.
- The prompt stays run-stable: nothing per call in `SYSTEM_PROMPT`.
- **A docs question fits one turn's budget**: `tests/budget.test.ts` runs the real agent over the
  generated knowledge (the skill, two indexes, the two longest sections, the answer) and holds the
  core's high estimate under `SUPPORT_AGENT_RUN_MAX_TOKENS`. Each call of the step carries the step
  so far: what a read leaves in the context is paid again by every later call. A failure means the
  knowledge, the sections or the prompt grew - shrink them before raising the cap (a cost guard).

## Commands

```bash
pnpm nx run-many -t typecheck format:check build test -p support-cloudflare
CI=1 pnpm nx run support-cloudflare:test:e2e
RENDERS=1 CI=1 pnpm --filter support-cloudflare exec playwright test --trace off e2e/renders.spec.ts
```

The e2e kill `wrangler dev` with the web server; a leftover one holds port 8791 - check `ps`.
