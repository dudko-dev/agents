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
     generated images) → Review (routes fixes back to Product, Design system or Interfaces) → Testing
     (`TEST-REPORT.md`: HTML basics, links and images inside the site, alt text, the contrast of every
     token pair computed; fail routes back) → **Deploy, a human step** → Verification. Two rounds of
     fixes at most: its limits (3 visits per node, 30 node runs) END the run when they are reached
     (`limits.onLimit: 'stop'`), never go on with what is left. Every node that writes files starts
     with a plan of them (each path, what is in it, the parts of a long one) and writes a long file
     in parts; Product's page goes out part by part (`fs_write`, then `append: true`).
     Its nodes use the built-in skills (below): Elaboration writes the concept and the hero's
     metaphor, Design system keeps the imagery style and its prompt template in `guidelines.md`,
     Product makes the hero and section art from that template, Review checks against all six,
     Testing scores against `site-quality`'s rubric.
  2. **Product launch kit** (fan-out and fan-in): landing section, X / LinkedIn / Telegram posts,
     launch email, changelog, a cover image → an editor that makes them agree, `/launch/kit.md`.
  3. **Market research memo**: planner → market, costs and risks researchers (web search on a
     Google key; otherwise they say they cannot browse) → a fact-checker loop → a decision memo with
     estimates marked, and an SVG chart.
  4. **Support inbox triage**: five tickets → the billing / bug / refund / product desks the triage
     names (`DESK: …` lines, `contains` edges: every desk with tickets runs, side by side) → drafted
     replies, bug reports, a table for the team lead.
  5. **Localization for launch**: ru, de, es in parallel, each back-translation checked with a revise
     loop, glossary and character limits.
  6. **Sales outreach**: three leads → account research → first emails and follow-ups → `leads.csv`.
  7. **Illustrated onboarding explainer**: a six-page story → an illustration per page → an HTML
     picture book.
  8. **Meeting to action plan**: a transcript → decisions, owners, deadlines, risks → `tasks.csv` and
     the follow-up email.
  **Every reviewer grades the same way** (Review and Testing of the website, the fact-checker, the
  translation checkers): each finding `- [severity] where - what is wrong - what to write
  instead`, the severity one of critical / high / medium / low / suggestion, and ONE rule - only
  critical and high send the work back; with none left the work is approved and the rest are notes
  (the routes' descriptions say so, for the route call). The nodes sent back are told the same
  scale: fix every critical and high finding, medium when quick, low and suggestions may stay. A
  reviewer (Review and Testing, the fact-checker, the translation checkers) sends nothing back on
  its LAST visit, or when the route back is CLOSED - the node it leads to has used its visits: the
  engine says both in the reviewer's input and to the route call - and lists what is still open,
  with its severity, so the run reaches the deliverable and you see what was not fixed.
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
- **How a node's agent runs** (its inspector's **Agent** group, the format's `settings.agent`):
  the output of one model call (the largest file it can write at once), the model rounds per step
  of its plan, thinking, temperature, and whether it plans at all ("No plan: one step" - the
  core's `planning: false` - for a node whose work is a single step) and whether it writes a separate final answer ("None:
  the steps' own words" - `synthesize: false`). Left empty, a node runs with 16,000 tokens a call and 8
  rounds a step (`NODE_AGENT_DEFAULTS` in `src/node-tools.ts`) - room for a whole page in one write
  and for a write, a check and a fix; a model on this device keeps the core's own (its window is a
  few thousand tokens), and so does the cap of a node set to think (reasoning counts against it).
  Thinking **off** turns it off (the core's `none`), not just "unset". A step whose output still hits the cap is not taken as done: the core
  marks it blocked and replans, and the node may write a long file in parts (`fs_write` with
  `append`). A step of a node has **10 minutes** (`NODE_STEP_TIMEOUT_MS`, the core's
  `chatTimeoutMs`, which bounds a whole step): the core's 120 s stopped a model in the middle of
  writing a page, and the write never ran.
- **What a node says it wrote is checked.** A node may declare the files it must leave in the
  workspace (`settings.outputs`, a list of paths: the examples' nodes do; set it in the definition's
  JSON). After it answers, each one must be there and not empty (`checkNodeOutputs` in
  `src/node-tools.ts`, the core's `checkNode`): a missing one is asked for again, once, with what is
  missing and how to write it (in parts); still missing, the facts go under the node's answer -
  "[Checked after this step - NOT done ...]" - so the review and the route call read them, not
  only "both files written and verified". The executor mode has no workspace and ignores it.
  The declared files are also whose they are: a node may not write or delete a file declared by a
  node that can run at the same time as it (neither reaches the other) - the write fails with
  whose it is (`concurrentOutputsOf`, `guardConcurrentWrites`). Parallel translators "fixing" each
  other's languages overwrote them on a real model; a step after them (the hand-off, an editor)
  may still rewrite them.
- **What a node may use** (ticked in its inspector): **Workspace files** (the fs_* tools on a
  workspace kept on this device; the Files panel shows them as a tree of folders - pictures with a
  thumbnail -, **Preview site** at its top when there is an `index.html` (and **Open preview** on
  that page's row), **Open files**, **Download all (.zip)**, a file to download or delete), **Generate images** (the core's `generate_image`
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
  the answer). **Stop** cancels it. **Full screen** (the toolbar) gives the editor the whole window;
  Escape or Exit full screen brings it back.
- **What happened at each step**: every node visit in the results opens to what it got (the
  request, or each output it was handed), its output, its route AND why (the router's reason), its
  tool calls (input and result, clipped), its tokens and time, the files it wrote,
  and the workspace as it was right after it (**Files after …**: browse it, preview its site,
  download it as a .zip) - its node highlighted on the canvas. The final answer shows what the run
  made: "The site is built" with **Preview site**, **Open files** and **Download .zip** (and a bar
  above the editor says so when the run ends), never just "Nothing yet".
- **A limit ends the run**: a run that reaches a limit of its pipeline (`limits.onLimit:
  'stop'`) is **Stopped at a limit**, saying which node reached which one, with what it had.
  Usage is shown in tokens (per visit and for the run), never as an amount of money.
- **Files** (`src/FilesView.tsx`): the tree beside the file picked - a page opens in the live
  Preview, a picture as a picture, Markdown rendered, anything else as text (SVG as text: it can
  carry script) - each file and the whole workspace to download. The same view shows a snapshot
  after a visit. A Preview or the Files view opens where you are looking (scrolled into view under
  the header and focused), and the sidebar scrolls by itself on a wide screen, so a long list never
  makes the canvas taller.
- **Delete all files** (the Files panel and the workspace's Files view; `src/clear-files.ts`): empties
  the workspace in this browser - ONE workspace for every pipeline here, so the question says "in
  this browser", with how many files and how large, Cancel focused (a modal dialog, never
  `window.confirm`). Off while a run goes (it writes there), gone with no files. Only the
  workspace's files go: the pipelines, their versions, the runs and the files each run kept after
  its steps, the keys and the model stay. A Preview of the workspace open at that moment says there
  is nothing to show. The executor mode has no such action: an executor keeps no workspace, and its
  API has no route to delete a run's files.
- **Deploy is asked of you.** A node with the `deploy` tool stops on a card - "Deploy needs your
  approval" - through the core's tool-approval gate (`deploy` is `ask` on every node, whatever else;
  `src/node-tools.ts`). On the card you choose where it goes (`src/DeployCard.tsx`): **This
  browser** (a .zip to download and the live preview here), **GitHub** or **GitLab** - your own
  repository, straight from the page, no backend of ours (`src/publish.ts`):
  - GitHub: the repository (`owner/name`), a branch (`site/<run id>` by default; an existing one
    moves forward, never forced), a commit message, and optionally **Open a pull request** into the
    default branch and **Enable GitHub Pages** for the branch's root. The Git Data API: a blob per
    file, one tree, ONE commit, the branch's ref. A fine-grained personal access token limited to
    that ONE repository: Contents - read and write (Pull requests and Pages - read and write for
    those two). The repository must have a first commit (the Git Data API refuses an empty one).
  - GitLab (gitlab.com): the project (`group/project`), the branch, the message, optionally a
    merge request. The commits API: every file in ONE request (`create` or `update` each, from the
    branch's tree). A project access token of that ONE project (Developer, scope `api`).
  - The card shows the repository, the branch and every file BEFORE anything is sent; nothing goes
    to an API until you press **Approve and publish to …** (the deploy tool publishes only what
    that answer handed it, once - `PublishGate`). The token is kept in the core's encrypted vault
    (`publish:github` / `publish:gitlab`, database `agent-studio`; **Replace** / **Forget** on the
    card) and sent ONLY to `api.github.com` / `gitlab.com/api/v4` as `Authorization: Bearer`, with
    no cookie, referrer or redirect followed; the form's repository and choices (never the token)
    are remembered in localStorage (`agent-studio:publish`). The files go at the repository's root.
  Rejected, the run stops at Deploy and says nothing was published. The deployed bar links the
  commit, the pull / merge request and GitHub Pages; a failed push is said there (the folder is
  still deployed here). Each node's card lists the files it wrote in the run.
- **Preview** (`src/SitePreview.tsx`, `src/site-preview.ts`): the page RUNS - its scripts, its web
  components - in a frame on ANOTHER origin: the site preview of
  [`apps/app-sandbox`](../app-sandbox/README.md) (`https://agent-demo-apps.dudko.workers.dev/site-preview/v1/`,
  static files Cloudflare serves without running a script - nothing of the site passes through
  a backend). The Studio frames it (`sandbox="allow-scripts allow-same-origin"`, given ONLY to that
  other origin, which holds nothing of yours: not this page's storage, the vault or the keys) and
  posts it the folder's files as bytes (`postMessage`, to that origin only, with a fresh nonce in
  the frame's address; the loader takes them from its parent on `https://agent.dudko.dev` with that
  nonce only, and the Studio listens to that frame, that origin and that nonce only). The loader
  clears every earlier preview's files, keeps these in Cache Storage under a random session, and
  opens its `index.html`; its service worker (scoped to `/site-preview/v1/`) answers the session's
  paths - so `img/hero.png` and `components/*.js` resolve - each with a policy made there:
  `default-src 'self' blob: data:; script-src 'self' blob:; connect-src 'none'` (no fetch, XHR,
  WebSocket or beacon to anywhere, its own files included), no worker, frame, form or plugin,
  framed by the Studio only. An inline `<script>` does not run (only the site's own files). Desktop
  / phone width, **Reload** (a new nonce, a new session), **Download .zip** of the page's folder
  (`src/zip.ts`: a stored ZIP written in the page, no dependency). When the preview site does not
  answer (offline, blocked, a browser without service workers in a frame), the pane falls back to
  the page with NOTHING of it run (`src/preview.ts`: an empty `sandbox`, a policy of the document's
  own, the Studio's own inherited by the `srcdoc` frame; its stylesheets and images inlined) and
  says why. What the live frame does not stop: a link the person clicks (or the page's script)
  can navigate the frame itself to another address - that is a navigation, not a connection.
- **Runs** are kept on the device (the last 50 of each pipeline): the request, the version and the
  model, every node visit with all of the above - written after EVERY visit, not only at the end,
  so a run a closed page left behind (**Interrupted**) keeps what it had -, and the
  workspace files after each visit (IndexedDB stores `snapshots` and `blobs`, each distinct
  content kept once; dropped with the run). A failed, cancelled, interrupted or stopped-at-a-limit
  run has **Run again** (the whole pipeline, the same request), and every visit has **Run again
  from here**: the workspace put back as it was before that visit, and the run started at that
  node (the core's `start`) with what it was handed then.
- **Steering a run** while it goes (the editor and its run page): **Pause before the next step** lets the steps
  at work finish and holds the next ones; **Resume** lets them start, with an optional note that
  goes under each held step's request for that visit only. **Message to the step at work** is
  read by the step's agent before its next action (the core's steering); with no step at work
  (none while every next step is held) it is not sent, and the page says so. Both live with the page, like the run.
- **Delete pipeline** (asked first) removes a pipeline, every version of it and its runs.

Nothing leaves the device except the calls to the model provider you picked, the files a live
Preview posts to the preview frame (another origin of this project's, kept in that browser), and
a push you approve on the Deploy card (to the API of GitHub or GitLab only); nothing is sent to an
executor in this mode - not even with a saved executor connection in the vault (`src/mode.ts`,
`executorStartup`; the executor's component is not mounted).

What the in-browser engine does not do (the executor does): a run lives as long as the page (a
reload or a closed tab ends it; it is shown as **Interrupted**, with what it had) and does not go
on by itself; **Run again from here** starts a new run at a node, it does not resume the old one
inside a node's step (no call journal in the browser). A node has no secrets here (there is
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
- **Runs**: the pipeline's runs (with who started each: by hand, a schedule, a webhook, a file);
  a run's panel shows its canvas live, every node visit (status, route, answer, error), the files it
  started with, **Retry** the node a failed run failed at, **Cancel** a running one.
- **Triggers** (an executor with stage 2: its capabilities list `triggers`): the pipeline's
  triggers - a **schedule** (a cron in UTC and the request each run gets; the executor refuses one
  more frequent than its floor, an hour by default, and skips a slot while the last run goes on),
  a **webhook** and a **file upload** (each at its own URL on the executor, `/v1/hooks/<name>`,
  with its own token: a Worker secret the owner sets, `PIPELINE_HOOK_<NAME>` - the page shows the
  secret's NAME and whether it is set, never a value). Add, **Pause** / **Resume**, **Remove**.
- **Waiting for you**: the runs whose [human step](../../examples/pipelines/README.md#the-human-step)
  waits for an answer, across every pipeline, at the top of the sidebar (polled). Open one: its
  panel has the step's card - the question, what the step was given, how long is left and what a
  timeout does - with **Approve** / **Reject** and a note, or the step's short form (**Submit** /
  **Reject**; a required field is asked for before anything is sent). The answer goes with the
  operator token, like every call; the run goes on at once.
- **On a phone** the run's graph is shown top to bottom (each column of the drawing a row; the
  version itself is unchanged) in a canvas the graph's own shape, and the Pipelines list folds
  away once a pipeline is open (**All N** shows it again, whole).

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
executor, a model or MCP server on this machine; GitHub's and GitLab's APIs for a push), no
worker, ONE origin it may frame (`frame-src https://agent-demo-apps.dudko.workers.dev`, the live
Preview; on loopback the preview server names its other loopback name instead), nothing may frame
it, no forms, no inline script. `tests/csp.test.ts` pins it. The
preview server sends the same policy (`vite.config.ts` reads it from `_headers`), so the browser
tests run under it. The page is public: indexable, in the site's sitemap, with its own card
(`/og/studio.png`), JSON-LD and a static description in `index.html` that React replaces.

## Tests

```bash
pnpm nx run-many -t typecheck format:check build test -p studio
pnpm nx test:e2e studio      # Playwright over the built page against a local executor
```

`tests/` (`node --test`): the CSP of /studio/* (`csp.test.ts`), the triggers' and human steps'
words, form and client calls (`triggers-view.test.ts`), the event fold, the event follow (drops, the run's end, a refused token),
the token's binding to its address, the mode (in this browser by default; no executor contacted
in it), the local store on `fake-indexeddb` (versions, a refused secret value, runs capped, a run a
closed page left running marked interrupted) and the model choice (what is stored, the node model
ids, the key refs, the server address rule). `e2e/` (Playwright): `global-setup.ts` starts the
executor under `wrangler dev` with the agent package's scripted model (examples/pipelines'
harness; its CORS allows the preview's origin only); the spec connects (a wrong token refused, the
token kept in the vault, not in localStorage; another address in localStorage is never sent the
saved token), saves versions (a secret value refused), runs from
the editor and watches it, retries a failed node, cancels a run, and checks every screen at 390 px
for sideways scroll - failing on any CSP violation. `e2e/triggers.spec.ts`: the Triggers tab (a
schedule and a webhook added, a cron under the floor refused, pause, resume, remove, a webhook call
listed with its origin, the hook's token never on the page) and a human step answered from
"Waiting for you" (a required field asked for, the run ends), at 320 px with no sideways scroll;
with `EXEC_RENDERS=<folder>` it writes `exec-*.png` at 1280 and 320 for review. `e2e/local.spec.ts` covers the in-browser mode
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
downloaded. `tests/site-preview.test.ts` and `tests/publish.test.ts` pin the live Preview's half
of the protocol (its origin, scripts only on another origin, which messages are believed) and the
push (the token to the API's host only, refused before sending otherwise; nothing remote without
an approved target, once; GitHub's and GitLab's calls against stand-ins); the loader's half is in
`apps/app-sandbox/tests/site-preview.test.ts`. `e2e/live-preview.spec.ts`: a component runs in the
preview, fetch / XHR to any URL fail and no request leaves, the Studio's localStorage and IndexedDB
are out of reach, a forged message changes nothing, Reload is a new session with the old one gone,
a page on a wrong origin can neither frame the loader nor (with its frame-ancestors taken away)
hand it a site, and the fallback runs nothing. `e2e/publish.spec.ts`: GitHub (the card's files,
repository and branch shown and NOTHING sent before Approve, then blobs, a tree, one commit, the
ref, a pull request and Pages, the token only to api.github.com and not in localStorage) and GitLab
(one commits request, a merge request, the saved token reused, a Rejection sends nothing) against
`page.route` stand-ins, and the form at 390 / 320 px. `e2e/editor.spec.ts` is the editor's own browser test (moved here from the React
package with the demo's /pipeline/ page): mouse, keyboard, a real run with a route and a loop, stop
and a failing node, import / export / copy as code, the canvas across a reload, and a phone (bottom
sheet, 44 px controls, touch pan and pinch).
