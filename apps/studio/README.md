# Pipeline Studio

`studio` (private, never published): pipelines of AI agents at https://agent.dudko.dev/studio/ -
drawn on the React package's canvas editor (`@dudko.dev/agent-web-react/pipeline`), saved as
versions of the [definition format](../../packages/agent-web-ui/README.md#the-pipeline-definition-format),
run and watched live. A Vite + React page with **two ways to work**, chosen with the switch in the
header (always visible; the choice is kept in localStorage, `agent-studio:mode`). With no choice
stored yet, a Studio whose vault holds an executor connection (someone who connected before the
two modes existed) opens on the executor; anyone else opens in this browser. A stored choice always
wins after that (`initialMode` in `src/mode.ts`).

## In this browser (the default)

The Studio opens straight into work - no executor, no account:

- **The first screen** explains the two ways and starts a pipeline: from the example (a writer,
  a reviewer that may send it back once, an editor) or empty.
- **Pipelines and versions on this device**: IndexedDB, a database of the Studio's own
  (`agent-studio-local`, `src/local-store.ts`). Save version writes the canvas as the next version
  (v1, v2, ...) after the format's validator passed it (a secret VALUE is refused, as an executor
  refuses it); a version never changes after.
- **The model**: Google Gemini, Anthropic, OpenAI, OpenRouter with your own key, or your own
  OpenAI-compatible server (Ollama, LM Studio, llama.cpp, vLLM: http on this machine, or https).
  The key is kept in the core's encrypted vault (`VaultCredentialStore`, database `agent-studio`,
  ref `provider:<id>` - never the executor's record) and sent to that provider only, straight from
  the page (`src/local-models.ts`). A node's Model field can name another provider's model whose
  key is saved (`<provider>:<model>`).
- **Run** from the editor's run bar: the version on the canvas (an unsaved canvas is saved first)
  runs IN the page - the core's pipeline engine through the React package's `usePipeline`, one real
  agent per node. The canvas is live (node statuses, the edges that fired, each node's activity,
  the answer). **Stop** cancels it.
- **Runs** are kept on the device (the last 50 of each pipeline), each with its final canvas, its
  node visits and its answer. A failed, cancelled or interrupted run has **Run again**.
- **Delete pipeline** (asked first) removes a pipeline, every version of it and its runs.

Nothing leaves the device except the calls to the model provider you picked; nothing is sent to an
executor in this mode - not even with a saved executor connection in the vault (`src/mode.ts`,
`executorStartup`; the executor's component is not mounted).

What the in-browser engine does not do (the executor does): a run lives as long as the page (a
reload or a closed tab ends it; it is shown as **Interrupted**), and **Run again** starts the whole
pipeline over - there is no resume at the node that failed. Nodes have no tools, MCP servers,
skills or secrets here (a node is its instructions, its routes and its model). Copying pipelines
between this browser and an executor is not built yet: a version's JSON (Export JSON in the
editor's toolbar) can be imported into the other.

## On your executor

The [pipelines executor](../../examples/pipelines/README.md) you deploy with your own keys:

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

In this mode nothing runs in the page: no model, no key of a provider. It talks to the executor
only, and only once you connect.

## Develop

```bash
pnpm nx build @dudko.dev/agent-web-react     # the editor (and the core, the ui package)
pnpm --filter studio dev                     # http://localhost:5175/studio/
```

The in-browser mode needs nothing else (a provider key, or a model server on this machine). For
the executor mode, an executor on `localhost:8787` ([run it locally](../../examples/pipelines/README.md#run-it-locally);
its `.dev.vars.example` allows this origin).

## On the site

`pnpm nx build site` builds it (`site` depends on `studio`) and `apps/site/scripts/assemble.mjs`
copies `dist` to `/studio/`. `apps/site/public/_headers` gives `/studio/*` its
Content-Security-Policy: scripts and styles of its own only, connections to any https host (the
executor and the model provider are the person's - the in-browser mode calls the provider straight
from the page) and to loopback (a local executor, a model server on this machine), no frames either
way, no forms, no inline script. The
preview server sends the same policy (`vite.config.ts` reads it from `_headers`), so the browser
tests run under it. The page is `noindex` and not in the sitemap.

## Tests

```bash
pnpm nx run-many -t typecheck format:check build test -p studio
pnpm nx test:e2e studio      # Playwright over the built page against a local executor
```

`tests/` (`node --test`): the event fold, the event follow (drops, the run's end, a refused token),
the token's binding to its address, the mode (in this browser by default; no executor contacted
in it), the local store on `fake-indexeddb` (versions, a refused secret value, runs capped, a run a
closed page left running marked interrupted) and the model choice (what is stored, the node model
ids, the key refs, the server address rule). `e2e/` (Playwright): `global-setup.ts` starts the
executor under `wrangler dev` with the agent package's scripted model (examples/pipelines'
harness; its CORS allows the preview's origin only); the spec connects (a wrong token refused, the
token kept in the vault, not in localStorage; another address in localStorage is never sent the
saved token), saves versions (a secret value refused), runs from
the editor and watches it, retries a failed node, cancels a run, and checks every screen at 390 px
for sideways scroll - failing on any CSP violation. `e2e/local.spec.ts` covers the in-browser mode
against a scripted Gemini (`e2e/gemini.ts`, `page.route`: the real provider SDK, only the HTTP
answers scripted, no real key): the first screen and the switch, nothing sent to an executor with a
saved connection, the example saved as versions (a secret value refused), a run watched live, its
history, a reload that keeps it all, Delete (a No keeps it), a returning executor user opening on
the executor, a cancel and Run again, the Model panel's fields inside its padding on both sides
(1280 / 390 / 320 px), and 390 / 320 px with no sideways scroll.
