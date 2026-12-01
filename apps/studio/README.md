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

- **The first screen** explains the two ways and starts a pipeline: empty, or from an example
  (**Start from an example** opens a chooser; **Example** above the list does the same later).
  Each example is a job someone would pay for, with a realistic sample input (fictional companies)
  and a deliverable a business uses; its card says the business question, **what you get** and its
  node count (`src/examples.ts`):
  1. **Website generator** (the flagship, nine steps): Idea → Elaboration → Design system
     (`tokens.css`, `guidelines.md`) → Interfaces (native web components, `DEPENDENCIES.md` with
     each dependency's licence and maintenance - by default none) → Product (the pages, with
     generated images) → Review (routes fixes back to Product, Design system or Interfaces) →
     Testing (`TEST-REPORT.md`: HTML basics, links and images inside the site, alt text, the
     contrast of every token pair computed; fail routes back) → **Deploy, a human step** → Verification.
     Its nodes use the built-in skills (below): Elaboration writes the concept and the hero's
     metaphor, Design system keeps the imagery style and its prompt template in `guidelines.md`,
     Product makes the hero and section art from that template, Review checks against all six,
     Testing scores against `site-quality`'s rubric.
  2. **Product launch kit** (fan-out and fan-in): landing section, X / LinkedIn / Telegram posts,
     launch email, changelog, a cover image → an editor that makes them agree, `/launch/kit.md`.
  3. **Market research memo**: planner → market, costs and risks researchers (web search on a
     Google key; otherwise they say they cannot browse) → a fact-checker loop → a decision memo with
     estimates marked, and an SVG chart.
  4. **Support inbox triage**: five tickets → billing / bug / refund / product desks → drafted replies,
     bug reports, a table for the team lead.
  5. **Localization for launch**: ru, de, es in parallel, each back-translation checked with a revise
     loop, glossary and character limits.
  6. **Sales outreach**: three leads → account research → first emails and follow-ups → `leads.csv`.
  7. **Illustrated onboarding explainer**: a six-page story → an illustration per page → an HTML
     picture book.
  8. **Meeting to action plan**: a transcript → decisions, owners, deadlines, risks → `tasks.csv` and
     the follow-up email.
  Each example is laid out to read at **Fit** on a laptop (three columns, no edge over a card).
  The canvas, saved or not, is kept across a reload.
- **Pipelines and versions on this device**: IndexedDB, a database of the Studio's own
  (`agent-studio-local`, `src/local-store.ts`). Save version writes the canvas as the next version
  (v1, v2, ...) after the format's validator passed it (a secret VALUE is refused, as an executor
  refuses it); a version never changes after.
- **The model**: Google Gemini, Anthropic, OpenAI, OpenRouter with your own key, or your own
  OpenAI-compatible server (Ollama, LM Studio, llama.cpp, vLLM: http on this machine, or https).
  The key is kept in the core's encrypted vault (`VaultCredentialStore`, database `agent-studio`,
  ref `provider:<id>` - never the executor's record) and sent to that provider only, straight from
  the page (`src/local-models.ts`). A node's Model field can name another provider's model whose
  key is saved (`<provider>:<model>`). Or a model **on this device** (WebLLM on WebGPU: Qwen3.5,
  Gemma 3, Llama 3.2): downloaded from the model hosts once you press **Download and load**, kept
  in the browser's cache, then no call leaves the device; its licence is linked beside it.
- **What a node may use** (ticked in its inspector): **Workspace files** (the fs_* tools on a
  workspace kept on this device; the Files panel lists them - pictures with a thumbnail - opens an
  HTML page in the **Preview** and deletes them), **Generate images** (the core's `generate_image`
  on your Google - Gemini image - or OpenAI key, into the node's `settings.imageFolder`; without
  such a key the node draws SVG itself, as its prompt says), **Web search** (the core's
  `web_search` through Google Search grounding, on a Google key), **Deploy** (the human step, below),
  your own **MCP servers**
  (Streamable HTTP, added in the MCP panel - none, a bearer token for this visit, or OAuth, which
  brings you back to /studio/; the server must allow this origin), and **skills**: six **built-in**
  ones (`src/builtin-skills.ts`) - `site-design-system` (tokens by semantic role, light and dark,
  contrast-checked pairs, no raw values, the nested radius rule), `site-layout-responsive` (mobile
  first, 320 px with no sideways scroll, grid, a 60-75ch measure, 44 px targets, safe areas, sized
  images), `site-motion` (transform and opacity only, token curves, one IntersectionObserver reveal
  per section, a hero that never waits for JavaScript, reduced motion), `site-copy-and-structure`
  (one offer and one action, the hero's blocks, section order, specific copy, fictional content
  marked), `site-hero-art-direction` (the hero as the headline's metaphor, one imagery style with a
  prompt template, crops, a legibility scrim, an anti-template pass, one signature moment) and
  `site-quality` (WCAG 2.2 AA essentials, the head, performance basics, the PASS / FAIL rubric) -
  distilled for an in-browser model from the author's own Claude Code skills
  ([siarheidudko/claude](https://github.com/siarheidudko/claude/tree/main/skills):
  landing-page-design, design-to-motion, website-best-practices, qa-accessibility-testing,
  qa-nonfunctional-testing). The Skills panel lists them read-only (**View**); **Duplicate to edit**
  makes your copy, which replaces the built-in for every node that names it, and **Reset** removes
  the copy. A skill of your own cannot take a built-in's name any other way. Plus your own skills
  (a name, when to use it, its instructions). Yours and your copies are kept in this browser
  (`src/skills-store.ts`, `src/capabilities.tsx`). Answers are
  rendered as Markdown.
- **Run** from the editor's run bar: the version on the canvas (an unsaved canvas is saved first)
  runs IN the page - the core's pipeline engine through the React package's `usePipeline`, one real
  agent per node. The canvas is live (node statuses, the edges that fired, each node's activity,
  the answer). **Stop** cancels it.
- **Deploy is asked of you.** A node with the `deploy` tool stops on a card - "Deploy needs your
  approval" - through the core's tool-approval gate (`deploy` is `ask` on every node, whatever else;
  `src/node-tools.ts`). Approved, the folder is published: a .zip to download and a preview here.
  Rejected, the run stops at Deploy and says nothing was published. Pushing to GitHub or GitLab is
  not there yet (it needs a token scoped to one repository). Each node's card lists the files it
  wrote in the run.
- **Preview** (`src/SitePreview.tsx`, `src/preview.ts`): a page of the workspace in an iframe that
  runs NONE of it - an empty `sandbox` (no scripts, an opaque origin), a policy of the document's
  own first in its head (no script, no connection), and the Studio's own policy, which an `srcdoc`
  frame inherits. Its stylesheets and images come from the workspace, inlined (`<style>`, data:
  URIs); nothing is fetched. A page of web components shows the markup they enhance (the examples
  build pages that read without JavaScript); running the components themselves would need a frame
  on another origin - not here yet. Desktop / phone width, **Download .zip** of the page's folder
  (`src/zip.ts`: a stored ZIP written in the page, no dependency).
- **Runs** are kept on the device (the last 50 of each pipeline), each with its final canvas, its
  node visits and its answer. A failed, cancelled or interrupted run has **Run again**.
- **Delete pipeline** (asked first) removes a pipeline, every version of it and its runs.

Nothing leaves the device except the calls to the model provider you picked; nothing is sent to an
executor in this mode - not even with a saved executor connection in the vault (`src/mode.ts`,
`executorStartup`; the executor's component is not mounted).

What the in-browser engine does not do (the executor does): a run lives as long as the page (a
reload or a closed tab ends it; it is shown as **Interrupted**), and **Run again** starts the whole
pipeline over - there is no resume at the node that failed. A node has no secrets here (there is
no secrets store in the browser). Copying pipelines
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
Content-Security-Policy: scripts and styles of its own only, plus `'wasm-unsafe-eval'` - the one
widening, for WebLLM, which compiles a model's WebAssembly in the page; connections to any https
host (the executor, the model provider, the person's MCP servers and the model hosts are the
person's - the in-browser mode calls them straight from the page) and to loopback (a local
executor, a model or MCP server on this machine), no worker, no frames either way, no forms, no
inline script. `tests/csp.test.ts` pins it. The
preview server sends the same policy (`vite.config.ts` reads it from `_headers`), so the browser
tests run under it. The page is public: indexable, in the site's sitemap, with its own card
(`/og/studio.png`), JSON-LD and a static description in `index.html` that React replaces.

## Tests

```bash
pnpm nx run-many -t typecheck format:check build test -p studio
pnpm nx test:e2e studio      # Playwright over the built page against a local executor
```

`tests/` (`node --test`): the CSP of /studio/* (`csp.test.ts`), the event fold, the event follow (drops, the run's end, a refused token),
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
saved connection, an example saved as versions (a secret value refused), a run watched live, its
history, a reload that keeps it all, Delete (a No keeps it), a returning executor user opening on
the executor, a cancel and Run again, the Model panel's fields inside its padding on both sides
(1280 / 390 / 320 px), and 390 / 320 px with no sideways scroll. Every CSP violation is also caught as the page sees it (`e2e/policy.ts`: the
`securitypolicyviolation` event - zod's hidden `eval` probe, caught in a try block, is one; the
Studio turns zod `jitless` first thing, `src/zod-config.ts`). `e2e/capabilities.spec.ts`: the example
chooser (every example), a run whose node writes a workspace file by a scripted tool call, a real
MCP server on loopback (`@dudko.dev/test-servers`, loaded by name in `e2e/servers.ts`) connected,
ticked on one node and its tool called, a skill added and kept, the built-in skills (a built-in
name refused for a skill of your own, Duplicate to edit replacing one for a node's model, Reset
restoring it), a device model offered with nothing
downloaded. `e2e/editor.spec.ts` is the editor's own browser test (moved here from the React
package with the demo's /pipeline/ page): mouse, keyboard, a real run with a route and a loop, stop
and a failing node, import / export / copy as code, the canvas across a reload, and a phone (bottom
sheet, 44 px controls, touch pan and pinch).
