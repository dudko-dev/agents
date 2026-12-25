# CLAUDE.md

> The workspace project `studio` at `apps/studio`: Pipeline Studio, served at
> https://agent.dudko.dev/studio/ - pipelines drawn, versioned and run IN THIS BROWSER (the default
> mode) or on the person's pipelines executor (`examples/pipelines`). The root
> `CLAUDE.md` has the workspace commands and the shared rules; `README.md` is what it does.

## Rules

- **Two modes, one mounted at a time** (`src/App.tsx`, the switch in the header, `src/mode.ts`):
  `local` (the default: anything stored but `executor` is local; with nothing stored, a saved
  executor connection in the vault opens `executor` - `initialMode`) mounts `LocalStudio.tsx`,
  `executor` mounts `ExecutorStudio.tsx`. **In the local mode nothing goes to an executor** -
  not even with a saved connection in the vault: the executor's component is not mounted, and
  `executorStartup` answers `none` there (security boundary - `tests/mode.test.ts` and the e2e
  "guard: in this browser nothing is sent to an executor" pin it; a change needs a mutation check).
- **The executor mode runs no model.** It edits, saves and starts runs on an executor; it holds no
  provider key and builds no agent. A run there is the executor's.
- **The local mode runs the model in the page**: the core's engine through the React package's
  `usePipeline` + `nodeResolver` (never a copy of the demo's code). The provider key is the
  person's, in the core's vault (`VaultCredentialStore`, database `agent-studio`, ref
  `provider:<id>` - never `executor-connection`), sent to that provider only, straight from the
  page; the SDKs are literal dynamic imports in `src/local-models.ts` (one chunk each). Pipelines,
  versions and runs live in IndexedDB, database `agent-studio-local` (`src/local-store.ts`):
  a version is written only after the format's validator passed it, and never changed. A node may
  tick: "Workspace files" (`createFileTools` on the core's `VirtualFileSystem`, database
  `agent-studio-files`), the person's own MCP servers (`useMcpServers` of the React package's
  `./mcp`, list under `agent-studio:mcp-servers`, OAuth back to this page - the site's CIMD lists
  `/studio/`), their skills (`agent-studio:skills`, each checked by the core's `defineSkill`) -
  `src/capabilities.tsx`, `src/skills-store.ts`; the six **built-in skills** (`src/builtin-skills.ts`,
  the website flagship's nodes name them) are read-only and replaced ONLY by the person's copy made
  with "Duplicate to edit" (`copyOf` = its name): a stored skill with a built-in's name and no
  such mark is dropped (`effectiveSkills`, `parseSkills`; `tests/builtin-skills.test.ts` pins it,
  a mutation check for any change); never secrets (no store here). A model ON the device is WebLLM through the
  React package's `useWebLLMModel` with `src/device-model.ts` (literal dynamic imports), listed by the
  React package's `<DeviceModels>` (`DeviceModelList` in `LocalStudio.tsx`: size, licence, fit by
  `deviceModelFitOf`, the chosen one marked; `styles.css` imported for it, `.awr-dm` on the
  palette; its consent in a DIALOG - `consent="dialog"`, the sidebar is narrow -; about 4B and up)
  and loaded only after its consent's "Download … and load" (the size stated), each model's
  licence linked beside it (and on the site's /terms/). The
  examples (`src/examples.ts`) are business cases (fictional samples, a deliverable each; the website
  generator is the nine-step chain); `tests/examples.test.ts` validates every graph, runs each with one
  round of fixes to its end, and holds the two rules of the examples: a node that writes files plans
  them first and declares them (`settings.outputs`, checked after every visit by `checkNodeOutputs`
  in `node-tools.ts` - the core's `checkNode`: asked again once, then the facts under its answer),
  and every reviewer grades findings critical / high / medium / low / suggestion with ONE rule (only
  critical and high send work back - `findings()`, `FIXES`, `APPROVE` in `examples.ts`); on its LAST
visit, or with the route that sends work back CLOSED (the engine says both in the node's input and
to its route call), a reviewer sends nothing back and lists what is open (`LAST_VISIT`). A node may
not write a file that a node which can run at the same time declares (`concurrentOutputsOf`,
`guardConcurrentWrites` in `node-tools.ts`: parallel translators overwrote each other's files on a
real model). A node's
  step has `NODE_STEP_TIMEOUT_MS` (10 minutes), not the core's 120 s: a page written in one call ran
  past it and was lost. A node's **Thinking** (`settings.agent.thinking`, the inspector's first
  Agent field, hint `thinkingHint`) is applied by `agentSettingsConfig` here and by
  `examples/pipelines/src/agent-settings.ts` on an executor - the same rules (`off` = 'none', no
  default cap for a node that thinks, a base `stageThinking` dropped when the node names one):
  change both; `e2e/thinking.spec.ts` reads the provider request in both modes (Gemini's
  `thinkingConfig` here, the executor's `reasoning_effort` echoed by the `thinker` node in
  `e2e/global-setup.ts`). Node tools
  beyond files (`src/node-tools.ts`, `configureNode`): `images` -> the core's `media` (generate_image
  into `settings.imageFolder`), `search` -> the core's `search` (Gemini grounding, the Google key's
  vault ref), and **`deploy`, the human step** (`src/deploy.ts`): `toolApproval.rules.deploy = 'ask'`
  on EVERY node, merged last so nothing loosens it (security boundary: `tests/node-tools.test.ts`,
  a mutation check for any change); a rejection stops the run. The card (`src/DeployCard.tsx`)
  chooses where it goes: this browser, or the person's GitHub / GitLab repository
  (`src/publish.ts`: GitHub's Git Data API - blobs, a tree, ONE commit, the ref, a PR and Pages on
  request; GitLab's commits API, every file in ONE request). Two more boundaries there (a test and
  a mutation check for any change, `tests/publish.test.ts` + `e2e/publish.spec.ts`): **the token
  goes to the API's host only** (`apiClient` builds every request and refuses any URL outside
  `https://api.github.com` / `https://gitlab.com/api/v4` before sending; `credentials: 'omit'`,
  `redirect: 'error'`; kept in the vault as `publish:github` / `publish:gitlab`, never in
  localStorage) and **nothing is sent before Approve** (the card only collects; `PublishGate`
  hands the deploy tool the target approved for THAT call (by its id), once; dropped on a
  rejection, all cleared when a run starts; deploy steps side by side queue their cards). **The live Preview runs the site on ANOTHER origin only** (`src/site-preview.ts`,
  `src/SitePreview.tsx`): `allow-scripts allow-same-origin` on a frame whose origin is the sandbox
  Worker's site preview (`apps/app-sandbox/public/site-preview/v1/`; on loopback the OTHER loopback
  name, served by `vite.config.ts` from those same files) - `liveFrameAllowed` refuses this page's
  own origin; files go by `postMessage` to that origin only; only messages from that frame, that
  origin and that nonce are read (`readLoaderMessage`). Security boundary: `tests/site-preview.test.ts`,
  `e2e/live-preview.spec.ts`, the loader's half in `apps/app-sandbox/tests/site-preview.test.ts`; a
  mutation check for any change. **The fallback Preview runs nothing it shows**
  (`src/preview.ts`: `PREVIEW_SANDBOX` empty, the document's own CSP, the inherited one; images and
  CSS inlined, nothing fetched) - `tests/preview.test.ts` and the e2e pin it; never add
  allow-scripts or allow-same-origin there. The canvas
  is kept across a reload (`agent-studio:draft`, a draft - not a version). Say what the engine does not do (a run ends with
  its page: Interrupted, with what it had; Run again from here is a NEW run at a node, not a resume inside a step) rather
  than faking it.
- **Addresses** (the in-browser mode only; `src/routes.ts`, pure, `tests/routes.test.ts`): a
  pipeline of this browser is `/studio/pipeline/<id>/v/<n>` (`/studio/pipeline/<id>`: its latest,
  then replaced by its `/v/<n>`), a graph the app hands over `/studio/import/<id>`. Only a
  lower-case UUID is an id and a whole number from 1 a version; anything else is `unknown` - said
  in words (`ROUTE_WORDS`, `data-testid="route-note"`), nothing read, the canvas left as it was. A
  pipeline's `id` is its own UUID (`local-store.ts` DB v3: given at its first save, kept for every
  version; `migratePipelineIds` gives one to every pipeline an older Studio saved, idempotent;
  `pipelineById` through the `id` index). THE ADDRESS DECIDES FIRST: the draft
  (`agent-studio:draft`, shared by every tab of the origin) is put back only on `/studio/` (or an
  address that names nothing here), and over a named version only when it was made on that very
  version - it never replaces what an address names. Opening from the list, picking a version,
  saving a new version: a new history entry; the first save of a new canvas, the page's own
  openings: in place; Back / Forward open what the entry names (not during a run; unsaved changes
  asked first). The handoff: `takeStudioHandoffById` of exactly the id in the address (the old
  single slot only on `/studio/`), saved by `saveAsNew` (a free name, a NEW pipeline - never a
  version of one already here), then the path is that pipeline's. The executor mode has no
  addresses (its pipelines are a server's, reached with its token): a pipeline / import address
  opens the in-browser mode for that visit (the stored choice untouched), switching to the
  executor shows `/studio/`. MCP sign-ins come back to `/studio/` whatever path the page is on
  (`useMcpServers({ redirectUrl })`: the site's client document lists that one address).
  `e2e/addresses.spec.ts`, `e2e/handoff.spec.ts`.
- **Seeing a run** (`LocalStudio.tsx`): the editor's results (the React package's `PipelineResults`, also in the run
  panel; tokens and time only - no price tables, no money budget: the owner's decision) with `renderVisitExtra` (the snapshot after
  the visit, Run again from here), `slots.resultsFinal` (what the run made: Preview site, never "Nothing yet") and
  `allowFullscreen`. A run is written after every visit (not only at its end) and the workspace is snapshotted after
  each visit (`local-store.ts` v2: `snapshots` by `[runId, seq]`, contents in `blobs` by SHA-256, collected when no
  snapshot names them; `src/snapshots.ts`: a file not written since the run's last snapshot is taken over, not read
  again, and a restore writes before it deletes; old runs are pruned by their keys, v4's `age` index; a live run holds
  a Web Lock, `src/run-lock.ts`, so another tab never marks it interrupted; `src/file-source.ts` reads the workspace or a snapshot alike for the Files view, the Preview and
  the .zip). A run ended by a cap of its pipeline (`onLimit: 'stop'`) is `limit`, said in words. A pane that opens in the
  work area is brought into view and focused (`bringIntoView`, `ui.tsx`): never content above the screen. The sidebar
  scrolls by itself on a wide screen (`.st-col`). `tests/run-insight.test.ts`, `e2e/run-insight.spec.ts`.
- **Steering a live run** (`RunSteer` in `LocalStudio.tsx`, on the editor tab while a run goes and on the run page of
  the run going on):
  `usePipeline`'s `pause` / `resume(note)` / `held` / `send` - the cores' `beforeNode` and
  `createPipelineControl`; the note's cap is the core's (`PIPELINE_NOTE_MAX_CHARS`). Nothing of it is
  stored with the run (the note and the messages reach the agents' prompts only). One status region
  (`role="status"`), always in the accessibility tree (empty, it leaves the flow - never
  `display: none`): the pause and what Send did, together; Resume clears the latter. Pause / Resume
  move the focus to what replaces them. `e2e/run-steer.spec.ts`.
- **The operator token** lives in the core's vault (`src/settings.ts`, database `agent-studio`),
  goes out only as `Authorization: Bearer` to the executor's URL (`src/executor.ts`, `credentials:
  'omit'`), never in localStorage, a cookie, a URL or a log. The e2e checks localStorage.
- **The token is bound to its address** (security boundary - a change needs a test and a
  mutation check): the vault keeps ONE record `{ url, token }` (`src/settings.ts`), and
  `src/binding.ts` hands the token out for that exact origin only (`tokenForAddress`). An address
  in localStorage that is not the record's is never sent it (`startupDecision`: ask, don't
  connect; the form drops a filled-in token when the address changes). `tests/binding.test.ts`
  and the e2e ("the saved token goes to its own address only") pin it.
- **Triggers and human steps** (the executor's stage 2; `src/ExecutorTriggers.tsx`, the pure words
  and form in `src/triggers-view.ts`, `tests/triggers-view.test.ts`, `e2e/triggers.spec.ts`): the
  Triggers tab shows only when the executor's capabilities list `triggers`. A hook's token is a
  Worker secret on the executor: the page shows its NAME (`secret`) and `tokenSet`, never asks for
  or holds a value - never add a token field. Answering a human step is an executor call like any
  other (the operator token, `executor.ts`'s `answer`); the form's required fields are checked in
  the page first (`answerOf`), and the executor checks the answer again. "Waiting for you" polls
  `GET /v1/waiting` every 5 s while connected (executor mode only).
  On a phone (`max-width: 600px`) the run panel STACKS the graph's columns top to bottom for
  display only (`src/run-layout.ts`, `stackForNarrow`; `tests/run-layout.test.ts`) and the canvas
  takes that graph's aspect ratio (200 px to 75dvh), so its cards are readable at 320 px; the
  Pipelines list folds once one is open ("All N" / "Hide list") and is never a box that cuts a
  row; "Waiting for you" sits above it, outside its box.
- **A run's stream ending is not the run's end** unless the run says it is over
  (`executor.ts`'s `follow`): a drop re-reads the run and reconnects from the last event; a 401 /
  403 stops for good (`onUnauthorised`: the page says Not authorised). `tests/executor.test.ts`.
- **No logic of the editor or the format is re-implemented here**: the canvas is the React
  package's `PipelineEditor`, a run's state is the ui package's `pipelineStateReducer`
  (`src/run-fold.ts` adds only the executor's run-level events), documents are the ui package's
  `pipeline-format` (`definitionToDocument`, `validatePipelineDocument`). A change to what those do
  is made there.
- **The CSP** of `/studio/*` is in `apps/site/public/_headers`; `vite.config.ts` reads it for the
  preview server, and the e2e fails on a violation. No inline script, no `eval` of JavaScript, no
  worker; ONE frame source, the live Preview's origin (`frame-src
  https://agent-demo-apps.dudko.workers.dev`; the preview server swaps in its other loopback name). One widening, for WebLLM: `'wasm-unsafe-eval'` in script-src (it compiles the
  model's WebAssembly in the page). Its `connect-src` (any https host and loopback) covers the
  providers, the person's MCP servers, an executor and the model hosts. `tests/csp.test.ts` pins
  the policy (a guard: a mutation check for any change).
  zod probes for `eval` (a violation even when caught): `src/zod-config.ts` turns it `jitless`,
  imported FIRST by `main.tsx` - keep it first; the e2e "no CSP violation at all" records the
  page's own `securitypolicyviolation` events (`e2e/policy.ts`) and fails on the probe.
- Dark only, the site's tokens (copied into `src/studio.css`); phone first - every screen at 390 px
  with no sideways scroll (the e2e checks).
- The e2e scripts models with `page.route` (`e2e/gemini.ts`), never a real key.
- The pipeline editor's browser tests are here (`e2e/editor.spec.ts`, moved from the React package
  with the demo's /pipeline/ page): a change to the editor in the React package runs them.
- Its strings are English and its own (it is a tool page, not the chat): the editor's strings are
  the React package's `PipelineLabels`.

## Commands

```bash
pnpm nx run-many -t typecheck format:check build test -p studio
pnpm nx test:e2e studio
```
