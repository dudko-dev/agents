# Pipeline Studio

`studio` (private, never published): the front end of the
[pipelines executor](../../examples/pipelines/README.md), at https://agent.dudko.dev/studio/. A Vite
+ React page on the React package's canvas editor (`@dudko.dev/agent-web-react/pipeline`):

- **Connect** to an executor - its URL (https anywhere, or http on this machine) and an operator
  token. The token is kept in the core's encrypted vault (`IndexedDBVault`, its own database
  `agent-studio`; never in localStorage, a cookie or a URL) TOGETHER with the executor's address,
  as one record, so the next visit connects again. The token is bound to that address
  (`src/binding.ts`): it is filled in and sent for that exact origin (scheme, host, port) only. The
  form's last address is also in localStorage, which any script of this origin could change: when
  it differs from the vault's, the token is not sent to it - the page asks you to enter the token
  of that executor, or to use the saved address.
- **Pipelines and versions**: the executor's pipelines, each one's versions. Open one in the
  editor, draw, **Save version** - the canvas's definition becomes a document of the
  [definition format](../../packages/agent-web-ui/README.md#the-pipeline-definition-format)
  (`definitionToDocument`), checked by the format's validator before it is sent (a secret VALUE is
  refused there) and by the executor again. A node's secret NAMES are a field under the inspector.
- **Run** from the editor's run bar: the version on the canvas (an unsaved canvas is saved first).
  The canvas goes live: node statuses, the edges that fired, each node's activity, the answer - the
  executor's event stream folded by the ui package's own reducer (`src/run-fold.ts`). The stream
  ending means the run ended only when the run says so (`done`, `failed`, `cancelled`); otherwise
  the page reads the run again and reconnects from the last event it saw, with a backoff. A 401 /
  403 stops it and says **Not authorised**, with the way to the executor settings.
- **Runs**: the pipeline's runs; a run's panel shows its canvas live, every node visit (status,
  route, answer, error), **Retry** the node a failed run failed at, **Cancel** a running one.

Nothing runs in the page: no model, no key of a provider. It talks to the executor only.

## Develop

```bash
pnpm nx build @dudko.dev/agent-web-react     # the editor (and the core, the ui package)
pnpm --filter studio dev                     # http://localhost:5175/studio/
```

and an executor on `localhost:8787` ([run it locally](../../examples/pipelines/README.md#run-it-locally);
its `.dev.vars.example` allows this origin).

## On the site

`pnpm nx build site` builds it (`site` depends on `studio`) and `apps/site/scripts/assemble.mjs`
copies `dist` to `/studio/`. `apps/site/public/_headers` gives `/studio/*` its
Content-Security-Policy: scripts and styles of its own only, connections to any https host (the
executor is the person's) and to loopback, no frames either way, no forms, no inline script. The
preview server sends the same policy (`vite.config.ts` reads it from `_headers`), so the browser
tests run under it. The page is `noindex` and not in the sitemap.

## Tests

```bash
pnpm nx run-many -t typecheck format:check build test -p studio
pnpm nx test:e2e studio      # Playwright over the built page against a local executor
```

`tests/` (`node --test`): the event fold, the event follow (drops, the run's end, a refused token)
and the token's binding to its address. `e2e/` (Playwright): `global-setup.ts` starts the
executor under `wrangler dev` with the agent package's scripted model (examples/pipelines'
harness; its CORS allows the preview's origin only); the spec connects (a wrong token refused, the
token kept in the vault, not in localStorage; another address in localStorage is never sent the
saved token), saves versions (a secret value refused), runs from
the editor and watches it, retries a failed node, cancels a run, and checks every screen at 390 px
for sideways scroll - failing on any CSP violation.
