# @dudko.dev/agent-web — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `packages/agent-web`. The root `CLAUDE.md` has the workspace
> commands (pnpm + nx) and the rules shared by all packages; this file is about this package only.

Headless, UI-agnostic, **universal in-browser** LLM agent built on the **Vercel
AI SDK** (`ai` v7). One package drives cloud providers (bring-your-own-key),
local WebGPU/WebLLM models, and any AI SDK `LanguageModel` (e.g. Chrome/Edge
built-in AI). It exposes low-level primitives (generate/stream/tool-loop/
structured output) and a high-level **plan → execute → replan → synthesize**
agent. Browser sibling of the Node package `@dudko.dev/agent` — shared shapes,
separate packages.

See [docs/design.md](docs/design.md) for the architecture and the rationale
behind every decision.

## Principles

- **The model is the only seam.** Everything accepts an AI SDK `LanguageModel`,
  supplied directly or via a `ProviderModelSpec` the registry resolves.
- **No UI, no framework, no `node:*` in the core bundle.** Streams typed
  `AgentEvent`s, returns a `RunResult`. Browser Web APIs (IndexedDB, WebGPU,
  WebCrypto) are fine.
- **Two tool-modes over one tool shape.** Native function-calling / structured
  output for capable models; a prompted JSON-salvage fallback (`parse.ts`) for
  tiny local models. `selectToolMode` picks per model.
- **Everything configurable**: models per stage, providers, credentials, tools,
  MCP, prompts, budgets, timeouts, iteration caps, replan/synthesize, memory.
- **Secrets encrypted at rest.** A non-extractable WebCrypto AES-GCM key in
  IndexedDB; API keys never inlined into config. BYOK only — shared keys go
  through a proxy/gateway (see docs/security.md).
- **Optional peers, imported dynamically.** `@ai-sdk/*`, `@browser-ai/*`,
  `@modelcontextprotocol/client`, `@mlc-ai/web-llm` — external in the bundle so
  hosts install and code-split only what they use. `ai`, `zod`, `idb` are deps.
- Tracks **AI SDK v7**, in step with `@browser-ai/*` v3 which peers `ai@^7`.
  (This was pinned to v6 while `@browser-ai/web-llm` still peered `ai@^6`.)
- The public API, config fields, event names and semantics are shared with the Node sibling
  `@dudko.dev/agent`; keep names aligned when changing them.

## Layout

- `src/providers/` — `types`, `registry` (resolveStage/buildModelFromStage),
  `webllm`, `capabilities`.
- `src/secrets/` — `crypto` (AES-GCM key, cached per CONNECTION: a database deleted under the page
  and opened again gets its own key), `vault` (IndexedDBVault; a secret is written through the
  connection its key came from), `store` (CredentialStore), `index` - the `./secrets` entry (the
  vault and the stores without the agent: `idb` only, the main entry's same objects;
  `tests/secrets-entry.test.ts` reads the built graph - keep anything that imports `ai` / `zod` /
  the agent out of these files).
- `src/storage/db.ts` — the single IndexedDB owner (keys/secrets/sessions): one connection per
  database, closed on `versionchange` (another tab's deletion or upgrade is never held up) and let
  go when the browser closes it; the next use opens it again - a new, empty database after a
  deletion, `VersionError` after an upgrade above the page's version. `tests/db-versionchange.test.ts`
  (every store; each part has a mutation check). **The version rule** (`tests/db-version-page.test.ts`,
  every order, same tick, two tabs): with no `version` asked anywhere in the page, the database is
  opened at `DB_VERSION` (3) and a higher one is `VersionError` - a copy that knows nothing of a newer
  database is shut out by default, never opened "as it is" (the app's move away from these databases
  relies on it). Never raise the default for a host's sake: a host that does not ask must never be
  moved to a version it cannot go back from. A database without the stores is an error, never a
  write. A `version` a page asked for is remembered per name for its life and used by every opener of
  the page (one that did not open is forgotten); a connection opened without one is moved to it
  (closed, reopened). `onBlocked` says an upgrade is held back and goes wherever `version` goes. Every
  store of the package runs its operation through `withAgentWebDB`, which the move waits for: a new
  store operation must use it too, not hold a handle from `openAgentWebDB` across an await.
- `src/llm/` — `generate`/`stream`/`generateStructured` (`generateText` with `Output.object`: AI
  SDK v7 deprecates `generateObject` / `streamObject`, do not bring them back; the helper keeps a
  failed attempt a `NoObjectGeneratedError` with `usage` and `finishReason`), `tool-loop`, `context-editing`
  (stale tool results → stubs inside one step), `preserved-thinking` (Anthropic's signed thinking
  dropped after the first message a round edited - stubs, a picture taken out, another tool set -
  or the API refuses the whole request; a COPY of the Node sibling's `src/preserved-thinking.ts`,
  byte for byte - its `tests/preserved-thinking.test.ts` compares them; both packages' tests run
  the loop against `tests/helpers/anthropic-thinking.ts`, a scripted Messages API that refuses a
  block whose prefix changed, the same file in both; a mutation check for any change; see
  docs/design.md), `util` (`clip`, prompt helpers,
  `usageOfError`: the spend of a failed structured attempt still counts).
- `src/model-run.ts` — whose call a model request is (`modelRunContextOf`): a symbol on the call's
  OPTIONS, set by a wrapper made at the call site (`runLanguageModel` / `runMediaModel` /
  `runDecisionModel` / `withModelRun`), never stored in place of the run's model objects. EVERY new
  model call inside a run goes through one of them (a `tests/model-run.test.ts` case each, and a
  mutation check), or a host reports its failure to no run. Never in `providerOptions`, headers or
  a body: the same test reads every provider's request. Docs: `docs/capabilities.md` ("Whose call
  it is"), `docs/design.md`, `docs/security.md`.
- `src/tools/` — `define`, `prompted` (catalog + dispatch), `mode`, `types`.
- `src/agent/` — `schemas`, `planner`/`executor`/`replanner`/`synthesizer`,
  `runner` (createAgent), `loop-types`, `control` (RunControl: mid-run messages,
  stopping one subagent), `persistence` (run checkpoints / resume; `resolveRunId` checks a
  caller's id for a fresh run, `RunOptions.runId` - the Node sibling's name and rules: the run id
  rule, refused with `resumeFromRunId`, refused when `loadRun` has the id; `tests/run-id.test.ts`;
  a run stopped or failed IN a step is written as it stood at that step's start - `inFlight` in
  `runner.ts`'s `buildSnapshot`: the step back in `remaining`, not counted in `iterations` - or
  the resume would skip the step; the Node sibling's rule (`stoppedSnapshot`), `tests/resume.test.ts`;
  `recordResume` puts a
  resume's `attempt` on record - `onRunResume`, else `onStepComplete` - BEFORE any of its events,
  and is not best-effort: a throw refuses the resume; `refuseServerOnlyConfig` /
  `refuseServerOnlyRunOptions`: the Node sibling's journal, run lease, shared limits and `answers`
  are refused, not ignored, and `{ park: true }` is a denial that says why -
  `tests/server-only.test.ts`), `internal` (per-run
  state and prompt plumbing the stages share; not public). Every event of a run is numbered in
  ONE place (`emit` in `runCore`: `seq` from 1 per attempt, `attempt` +1 per resume) - the Node
  sibling's names and rules (`tests/event-order.test.ts` in both packages).
- `src/agent/tasks.ts` + `task-progress.ts` — `createTaskBoard`: runs of an agent as background
  tasks (a queue, one shared budget, steer / stop by id, finished results kept). A task is a plain
  `run` with the board's `RunControl`; the budget is on its port (`RunControlPort.budget`, asked by
  `breach` in `runner.ts` of the run, its helpers and nodes). `task-progress.ts` is a security
  boundary: what a dispatcher model reads of a task. A new event or field read there needs a
  `guard:` test in `tests/tasks.test.ts` and a mutation check; `foreignName`
  (`tools/foreign-name.ts`) marks a tool whose name a third party wrote (WebMCP). The Dart port has
  the same names (`agent/tasks.dart`, `agent/task_progress.dart`): change both. The Node sibling and
  the Rust port have no board yet; `orchestrator.steerNodes` (a node at work reads the person's
  message: `SpawnSeed.steer`, `RunControlPort.peek`) all four cores have. Docs: `docs/capabilities.md`
  ("Background tasks"), `docs/security.md`, `docs/design.md`.
- `src/agent/task-dispatcher.ts` — `createTaskDispatcher`: the tools of a fast model (a voice, a small
  chat model) over a board's PUBLIC API: declarations, `execute`, `subscribe`, no model call, no UI. A
  security boundary in both directions (the header says which): every guard has a test in
  `tests/task-dispatcher.test.ts` and a mutation check. Never an "approve" / "answer" tool, never a
  run option the model sets. What counts as trouble rests on `TaskAction.failure` (`task-progress.ts`):
  a failure is never hidden, only told in softer words, and a change is made good by the same call
  (same arguments, by fingerprint) only - never by a new plan. Its prompt and descriptions are in `prompts.ts`. The Dart port
  (`agent/task_dispatcher.dart`) has the same names, words and decisions: change both, and
  `packages/agent-dart/test/fixtures/task_dispatcher.json` (the prompt and the declarations), which
  both tests read; the Rust crate's `texts.rs` is generated from the Dart strings.
- `src/agent/schedules.ts` + `schedules-shared.ts` + `schedule-time-shared.ts` (`createSchedules`, `config.schedules`):
  reports and runs at a time. The three files are the Node sibling's but for the paths of imports
  (`packages/agent/tests/schedules-shared.test.ts` compares them): change both. No timer or store of its own beyond the
  defaults: board, store and clock are handed in; a firing is claimed in the store before it is done.
  `schedule-tools.ts` mounts the tools (`withPreflight`: the call is checked before the consent gate, may
  answer without a card or force a question). A security boundary: who began the turn
  (`personWords`, `PersonTurn` in `tools/consent-mark.ts`, marked `foreign` in `tools/wrap.ts` by any tool call), and what a run may use
  (`toolGrant`: only ever tightens; `toolGrantApproved`, a person's yes to that list, answers only what the
  mode alone would ask - `tools/approval.ts`). A new way text reaches a run must mark the turn `foreign`, one
  that brings earlier turns of the chat `earlier`. A change is made from the record as it is at the moment of
  writing (inside `store.update`). A yes is bound to the card
    (`prepare`'s `shown`, given back as `ScheduleCaller.approved`); a learned skill marks the turn
    `earlier` (`agent/runner.ts`: activation and the run's start); a record about tasks never moves to a page without
    them; a single firing that was cut off waits for the person (`missed`);
    a page without a record's tasks waits a lease, awake, before it takes a lapsed one (`aboutOthers`). A `guard:` test
  and a mutation check per guard: `packages/agent/tests/schedules.test.ts` (the engine), `tests/schedule-runs.test.ts`
  (real runs, both packages). Dart and Rust have no schedules yet.
- `src/agent/task-undo-shared.ts` — `createTaskBoard({ undo })`, `TaskBoard.undo`, the
  dispatcher's `task_undo`: the journal of a task's changes, the report's words and who may ask.
  A COPY of the Node sibling's `src/task-undo-shared.ts`, byte for byte - change both (its
  `tests/task-undo.test.ts` compares them and tests the journal). A security boundary: saved
  versions never leave the journal (no event, log, checkpoint, report); only the task's own changes
  are put back, and only what is still as it left them; only the person's words start it. The way
  back of a file is `files/undo.ts` (read under the path's lock, compared by text AND write time).
  A new tool that changes something on the device should take part (`withUndo`, record BEFORE the
  change); one that does not is counted as irreversible. `tests/task-undo.test.ts`, every guard
  mutation-checked. Docs: `docs/capabilities.md` ("Undoing what a task did"), security, design.
- `config.planning: false` / `run(goal, { planning })` (`agent/runner.ts`, the Node sibling's
  names): no planner call - `directPlan(goal)` is the plan, ONE step marked `direct`
  (`IPlanStep.direct`, set by the runner only, kept in the checkpoint; its description is the
  goal, clipped: a UI's row). `plan.created` fires as ever, no 'plan' usage. The executor reads
  the mark (`agent/executor.ts`: every tool under 'plan-narrowed' too; `direct` + `history` in
  `ExecutorPromptContext`, `EXECUTOR_DIRECT_STEP` in place of the `STEP i/n` line - the system
  prompt is untouched). `planning: 'auto'` is `agent/triage.ts` (`triageRun`: the decision
  model's closed question, else a 'planner'-stage call on the light tier or the planner's model -
  structured in native mode, one word in prompted; any failure = plan; `triage.decided`) and
  `synthesize: 'auto'` the `directOnly` rule at the answer; `tests/triage.test.ts`,
  mutation-checked; the Node core has the same module, question and rule: change both.
  `tests/planning-off.test.ts` (the call log per stage, MCP + host tools,
  the conversation, the event, `control.send`, a resume); mutations: planning forced on, the
  tool rule removed. Docs: README (config), `docs/capabilities.md` ("Running without a
  planner"), `docs/design.md`.
- `src/memory/` — `store`, `sessions` (IndexedDBStore; `append` reads and writes in ONE readwrite
  transaction - a run writes without waiting, two appends must not drop each other;
  `tests/session-append.test.ts`), `runs` (IndexedDBRunStore /
  MemoryRunStore), `compress` (compaction + `estimateTokens`), `action-record` (what a turn DID,
  `[done: …]` on the last line of the stored answer: `createActionRecorder` fed by `emit` in
  `runCore` - `step.tool-call` / `step.tool-result` paired by name, `file.written` while `run_js`
  runs; a resume adds the trace's calls - each tool by name, `×n`, `failed` / `denied` /
  `unfinished`, file tools' paths by their binding (`fileOp`), media paths and generate_image's
  references `used` / `NOT used`, a helper's role, ask_user answered or not (never the words);
  `cleanActionText` - one line, no bracket / `;` / control / invisible character, 60 characters;
  the record 300 (`ACTION_RECORD_MAX_CHARS`); `neutralizeActionRecords`: a `[done:` anyone else
  wrote - answer, summary, user - is kept as `(done:`; `withActionRecord`; `carriedActionRecords`:
  compaction keeps the folded turns' records after the summary). Written by the runner only
  (`rememberTurn`: the answer, or a stopped / failed run's fixed sentence, + the record; also
  `RunResult.actionRecord`); `historyLine` keeps it through the 400-character clip and
  `historyBlock` adds `ACTION_RECORD_NOTE` (user prompt, only while a record is shown: the system
  prompts and the golden fixtures stay as they were). A COPY of the server's `src/action-record.ts`,
  byte for byte - change both (the server's `tests/action-record.test.ts` compares them and tests
  every rule; `tests/action-record.test.ts` here drives the loop). Every guard has a test and a
  mutation check. Docs: README (Memory), `docs/capabilities.md`, `docs/security.md`, `docs/design.md`.
- `src/page-context-shared.ts` (pure, no imports) — the page context (`run(goal, { context })`,
  `control.send(text, { context })`, `config.pageContext`): a COPY of the server's
  `src/page-context-shared.ts`, byte for byte (its `tests/page-context-shared.test.ts` compares
  them and tests every guard). The runner keeps the latest cleaned context (a checkpoint keeps it;
  a resume uses the checkpoint's), renders it into the USER prompt of the planner, the executor
  and the synthesizer (`ctx.pageContext`, `pageBlock` in `prompts.ts`), remembers one line
  (`withPageContextNote`), emits `page.context` with the keys only. Never read by consent, egress,
  tool choice or the sandbox. `tests/page-context.test.ts`; docs: capabilities, design, security.
- `src/tools/approval.ts` (consent gate), `search.ts` (find_tools / large
  catalogues), `wrap.ts` (per-run tool wrapping: gate, call budget, output cap).
- `src/tools/egress.ts` — `config.egress` / `web_fetch`: the browser sibling of the server's
  `createSafeFetch` (same policy shape; the pure address/pattern core is a COPY of the server's —
  change both, with tests). Security boundary: a change needs a test and a mutation check.
- `src/tools/web-search.ts` — `config.search` / `web_search`: the host's `engine` function, or the
  ONE built-in provider, `'google'` (Google Search through Gemini grounding: a separate
  `generateContent` call with `google_search`, because the API refuses built-in tools next to
  function declarations). Third-party search APIs are not built in - they are recipes for `engine`
  in docs/capabilities.md; do not add adapters back. The provider's request goes through the
  guarded fetch under `searchEgressPolicy` (allow list = the API's host only, POST only, no
  redirect); its tokens are charged to the run (`addUsage(..., 'search')`), and so are an
  `engine`'s when it answers `{ results, usage }` (`searchEngineAnswer` checks it); results are filtered
  by the model's `egress` policy. Result URLs are Google redirect links and are NEVER resolved
  here: the filter judges the redirect host, a site name (`searchSiteUrl`) is used only to drop a
  denied site, and the description promises `web_fetch` only when it can open such a link
  (`followRedirects` + a host `egress.fetch`: the redirect host sends no CORS headers). The key is
  never in the config: `credentialRef` into `config.credentials`, read at each call.
  `web-search-shared.ts` (pure, no imports, no clock: caps, result cleaning, the provider as
  request builder / response parser, the error message, redaction, `searchToolResult`, the
  description) is a COPY of the server's `src/web-search-shared.ts`, byte for byte — change both
  (the server's `tests/web-search-shared.test.ts` compares them and
  `tests/helpers/search-server.ts`). Security boundary: every guard has a test in
  `tests/web-search.test.ts` and a mutation check; tests never call a real API.
- `src/tools/media.ts` — `config.media`: `generate_image` / `generate_speech` / `transcribe_audio`
  (each mounted only when its model is set) and the transcription of audio attachments (`attach`,
  called from the runner before planning: the goal gets a fenced, marked transcript, the audio
  never reaches the language model). Models are the AI SDK's (`generateImage` / `generateSpeech` /
  `transcribe`), given as objects or as a spec resolved by `buildMediaModelFromSpec` in
  `providers/registry.ts` (key by `credentialRef`; an inline `apiKey` is refused). Generated bytes
  go to the virtual file system (`media.files`, else the mounted file tools'; none = `createAgent`
  throws) and the result is a path. A call is charged through the tool's run context as a `usage`
  event of phase `'media'` (the flat `mediaCalls` / `imagesGenerated` / `speechCharacters` /
  `transcriptionSeconds` fields of `IUsage`, never tokens) and counted against `media.maxCalls`
  per run (read from the run's usage, so a resume inherits it). `generate_image`'s `images`:
  reference pictures of the VFS sent with the prompt (`generateImage({ prompt: { text, images }
  })`) to a model that takes them (`media.imageInputs`, else the model's `supportsFileInputs`;
  unknown = no) - one that takes none makes the picture from the text and its result says so
  (`referenceResult`), never a refusal; each checked by size before decoding, then by its bytes
  (`acceptReference`: PNG / JPEG / WebP, `imageDimensions` within 4096 px), count and total
  capped, all before the call is paid for; paths and a count in the result and the event, never
  bytes. Over the bounds: refused, or - with `media.fitReference` - sent as a smaller COPY (the
  workspace file stays): `prepareReferences` in the shared file asks the hook only for a picture
  over the side / per-picture bytes (with `maxBytes` = its share of the total) and within the
  SOURCE bounds (`acceptReferenceSource`: 50 MiB by size, 200 MP by the header - a bomb never
  reaches a decoder), then the largest still over its share while over the total; the answer
  goes through `acceptReference` again; `runFitReference` is the time bound (`fitTimeoutMs`,
  its own ref'd timer) and the run's stop; `references.fitted` (paths only). `tools/media-fit.ts`
  (Web APIs only, types-only import): `fitReferenceImage` (`createImageBitmap` with the SHORTER
  side's resize - never stretched; an EXIF-turned photo decoded again at its turned size - then
  `OffscreenCanvas.convertToBlob`: PNG kept when it fits, else JPEG down a quality / size
  ladder), `fitReferenceInWorker(createWorker)` (one worker per picture, bytes transferred,
  terminated on answer / abort) and `serveFitReferenceWorker`; `tools/media-fit-worker.ts` is the
  `./fit-reference-worker` entry (serves itself in a worker; its chunk imports nothing). The
  encode is a ~200 ms long task on a page's thread: hosts run it in the worker (the app does;
  its e2e measures). `media-shared.ts` (pure, no
  imports: caps, `sniffMediaType` / `acceptMedia` / `acceptReference` / `imageDimensions`, the fit
  orchestration, file names, the budget, the transcript wrapper, the descriptions) is a COPY of the server's `src/media-shared.ts`, byte for byte —
  change both (the server's `tests/media-shared.test.ts` compares them and
  `tests/helpers/media-models.ts`). Security boundary: every guard has a test in
  `tests/media.test.ts` (the shared ones in the server package) and a mutation check. Tests run
  on mock models; never a real provider.
  `media.viewGenerated` (the Node sibling's name and rules; on by default where the model reads
  pictures): the picture generate_image made is shown to the executor's model ONCE, in the next
  request, as an image part of that call's tool result - never in its output, an event, a
  checkpoint or memory. The runner makes the run's `IGeneratedPictures` (`createGeneratedPictures`,
  handed to tools as `ToolRunContext.pictures` and to the stages as `AgentContext.pictures` with
  `readsImages` - the attachments' answer, `inputs.images` / `vision` included); the executor opens
  it per step (native mode only, `viewsGeneratedPictures`: the adapter by `provider` first -
  Chat Completions / OpenAI-compatible never -, then the setting, then `readsImages`); the tool
  holds the picture (`pictureForView`: 1568 px / 3.75 MiB, else `fitReference`'s copy, else
  `pictureNote`; 4 a step, checked again after the await); `runToolLoop`'s `pictures` -
  `hideShownPictures` before the stale-result clearer, `showWaitingPictures` after it. The shared
  rules are tested in the server's `tests/media-view.test.ts`; `tests/media-view.test.ts` here
  drives the loop; `apps/app/e2e/pictures.spec.ts` reads the Gemini request. Docs: README,
  `docs/capabilities.md` ("The model sees the picture it made"), `docs/security.md`,
  `docs/design.md`.
- `src/learning.ts` — `config.learning`: `save_skill` / `forget_skill` write the agent's own lessons
  as skills (`origin.kind: 'learned'`); `MemorySkillStore` / `VfsSkillStore`; secret scan, caps, host
  skills never overwritten. Knowledge only, never policy: a lesson is loaded under `learnedPreamble`.
  Browser sibling of the server's `learning.ts` (same names and guards). Every guard needs a test in
  `tests/learning*.test.ts` and a mutation check.
- `src/pipeline/` — `createPipeline`: a graph of agents with conditions and loops, described in
  plain JSON. `engine` (definition types, `validatePipeline`, the conditions with the
  non-backtracking `matches` matcher, the wave scheduler; pure, no imports) is a COPY of the
  server's `src/pipeline-engine.ts`, byte for byte — change both, with tests (the server's
  `tests/pipeline-agent.test.ts` compares the two files and the two `tests/pipeline.test.ts`).
  `index` is this package's adapter: a node run by `createAgent`, the route call
  (`generateStructured`, then plain text), `nodeResolver`, and the host's check after a node
  answered (`checkNode` / `checkRetries`: the same agent asked again with the problems, then the
  problems under its output; `pipeline.node.checked`) - the texts (`renderPipelineCheckRequest`,
  `withPipelineCheckNote`, `normalizePipelineProblems`) live in the engine file so both cores say
  the same; the Node sibling's adapter has the same option, names and rules
  (`tests/pipeline-check.test.ts` here, `tests/pipeline-agent.test.ts` there). A definition is untrusted input (see
  docs/security.md): the caps, the `otherwise` rule, the condition input bound and the join
  deferral each need a test and a mutation check. The scheduler is PUBLIC, the same names as the
  Node sibling: `preparePipeline` + `runPipelineGraph(plan, runNode, { input, signal?, onEvent?,
  onAbort? })` (`onAbort` default 'reject'; createPipeline passes 'resolve'), so a host runs the
  graph with its own node runner; `pickPipelineRoute(node, text, { agent, config, signal?,
  onEvent? })` is the route call on its own (decision model, then the planner model), and
  createPipeline is built on exactly these. The engine is a DETERMINISTIC scheduler by contract
  (its header): no clock (`Date`, `performance`), no randomness (`Math.random`, `crypto`), no
  timers, no I/O, no imports, no global the language does not define - `DOMException` /
  `AbortController` only where the runtime has them (an `Error` named AbortError, a stand-in
  signal). A run depends only on the definition, the input and the runner's answers in order.
  `tests/pipeline-determinism.test.ts` (the same as the server's, which compares them) scans the
  source and runs the engine in a `node:vm` context with only the language's globals, with and
  without `DOMException` / `AbortController`. Docs: README ("Running the graph yourself"),
  `docs/capabilities.md`, `docs/design.md`. When EVERY waiting node waits for another, the loop's
  pass rule decides who starts (`passReach`: dominators from the entry, an edge to a node that
  dominates its source is a loop's way back and is left out), before the old "all of them start";
  asked only then, so a schedule where someone was ready is unchanged - a test and a mutation check,
  like the join deferral. The engine is also the `./pipeline-engine` entry (ESM + CJS + d.ts): its JS
  from a tsup block of its own (`splitting: false`: in the main block it would land in a chunk
  shared with the core, and the entry would import it), its d.ts from the MAIN block's dts build
  (`dts.entry`: the dts build of a block with `clean` deletes every d.ts in dist when it starts, so
  a d.ts from another block can vanish). `tests/pipeline-determinism.test.ts` resolves the subpath
  through `exports`, checks the built files import / require nothing (a chunk counts) and runs them
  in the sandbox.
- `src/agent/orchestrator.ts` + `orchestrator-shared.ts` — `config.mode: 'orchestrator'` / `'auto'`,
  `config.orchestrator`: the planner writes a graph of agents, the shared file (a COPY of the Node
  sibling's `src/orchestrator-shared.ts`, byte for byte: its `tests/orchestrator.test.ts` compares
  them and tests every guard) checks it, the engine runs it. A node is a helper built from the
  agent's own pieces (`seedHelperConfig` in `subagent/dynamic.ts`; the config minus the fields that
  mount tools, `subagents` and `mode`), a subagent worker runs through its wrapped tool. A prompted-mode
  planner falls back to the plan. `tests/orchestrator.test.ts` here drives the loop. A person's message is decided, then
  delivered: it leaves the queue only with the editor's decision (`onDecision`: record, snapshot,
  `message.delivered`; a stop says it at once and never waits for the write), except with
  `steerNodes`, which takes it before the call. A checkpoint of a running graph keeps the queued ones
  (`orchestrator.queued`), a resume queues them again. Docs: README,
  `docs/capabilities.md`, `docs/security.md`, `docs/design.md`.
- `src/sandbox/` — `config.sandbox` / the `run_js` tool: the model's code in QuickJS compiled to
  WebAssembly (optional peer `quickjs-emscripten`). `engine` (limits, the guest's runtime, the
  module resolver, the worker protocol, what may cross the boundary; pure, no imports) is a COPY of
  the server's `src/sandbox-engine.ts`, byte for byte — change both (the server's
  `tests/sandbox-engine.test.ts` compares them and tests the engine's guards). `index` is the tool
  (a Web Worker from the host's `sandbox.worker` factory, else the page thread; imported by the
  runner DYNAMICALLY, only when the flag is set — keep it out of `src/index.ts` except for types),
  `files` binds the guest to the VFS of the mounted file tools (each fs call gated under that
  tool's name), `worker` is the `./sandbox-worker` entry — the only file that names the peer.
  Security boundary: every guard has a test (`tests/sandbox.test.ts` here, the engine's in the
  server package) and a mutation check.
- `src/tiers.ts` — `config.executorTiers` / `config.escalation`, the pure rules: which tier a step
  runs on (`pickTier`: the planner's `complexity`, else `standard`; a missing tier falls back to the
  nearest configured one, the stronger of two), what is a failure a stronger model could fix
  (`escalationReasonOf`, `isEscalatableError`), what the escalated attempt is shown, and the write
  guard (`IStepWrites`: a non-read-only call that already succeeded in an earlier attempt at the
  step is answered from its result by `tools/wrap.ts`, not executed again). Same rules and names as
  the Node sibling's `src/tiers.ts`: change both. OFF without `executorTiers.light` / `.strong`:
  `tests/model-tiers.test.ts` compares the calls with `tests/fixtures/requests-without-tiers.json`,
  recorded before the feature existed (`UPDATE_GOLDEN=1` rewrites it after a deliberate prompt or
  schema change). The smallest window among all models, tiers included, governs a run; a tier's
  tool-mode and output cap are its own. Every guard has a test there and a mutation check.
- `src/decision.ts` — `config.decisionModel` / `config.decision`: a decision model answers a closed
  question with an option and a probability instead of writing text. The interface
  (`IDecisionModel.decide`), the guard `askDecisionModel` (below `confidenceThreshold`, default 0.8,
  on an error, a timeout, an answer that is not an option or a confidence that is not a probability
  the ordinary model call runs UNCHANGED), the `decision` event, the usage record (`decisionCalls`:
  a call is not a token) and `decisionModelFromAiSdk` (the AI SDK's experimental
  `experimental_decide`). Imports only `ai`; a COPY of the server's `src/decision.ts`, byte for
  byte - change both (the server's `tests/decision.test.ts` compares them and tests the guard case
  by case); what only the web adds to its adapter (the run of a question) is `src/decision-run.ts`.
  `src/decision-provider.ts` is this package's own: a spec of a hosted decision API a
  page can call (`google`, `openai`, `openrouter`, `openai-compatible`: CORS decides, see
  docs/capabilities.md; `openai-compatible` is `src/decision-logprobs.ts`, a byte-for-byte copy of the
  Node sibling's - a server of the user's read through token logprobs; `tests/decision-providers.test.ts`), the key from the
  `CredentialStore` (`credentialRef`; an inline `apiKey` is refused), the request through the
  guarded fetch under `decisionEgressPolicy` (the API's host only, POST, no redirect); the optional
  peer is imported with a variable specifier, like the registry's. Asked at two points:
  `decideReplanWithDecisionModel` (`agent/replanner.ts`) and `pickRouteWithDecisionModel`
  (`pipeline/index.ts`; the engine is not involved). NEVER a security control: not consulted for
  approval, egress or the sandbox. OFF without `decisionModel`: the golden calls of
  `tests/model-tiers.test.ts` must pass untouched. Every guard has a test in
  `tests/decision.test.ts` and a mutation check; no test calls a real API.
- `src/subagent/` — `tool` (createSubagentTool), `worker` (serveSubagentWorker),
  `protocol` (postMessage shapes).
- `src/subagent/dynamic.ts` + `dynamic-shared.ts` — `config.subagents.dynamic`: the
  `spawn_subagent` tool, with which the MODEL starts a helper for a sub-task. A helper is an agent
  ASSEMBLED from the calling agent's own pieces (its model objects, its approval state itself, its
  skills, tool objects picked by name) - never built from the model's arguments, and never with an
  `egress` / `search` / `sandbox` / `media` / `learning` / `memory` of its own; that is what makes
  "a helper can only have less" hold. The helper's config is the caller's MINUS those fields: a new
  config field that mounts a tool must be removed there too, with a test that a helper not given
  the tool does not have it (`media` was missed once, at a merge). The hand-over (`SpawnSeed`) travels in a WeakMap keyed by the helper's
  config object, not in the config. `dynamic-shared` (pure, no imports: the settings, the input
  schema and its validation, narrowing, the budget share, the depth / count guards, the texts,
  `adoptSubagentEvent`) is a COPY of the server's `src/subagent-dynamic-shared.ts`, byte for byte —
  change both (the server's `tests/subagent-dynamic.test.ts` compares them and unit-tests the
  rules). The runner mounts the tool, hands tools their `SpawnRun` through `wrap.ts` and counts a
  helper's tool calls on every run above it. OFF without the switch: the same golden fixture as
  the tiers. Privilege boundary: every guard has a test in `tests/subagent-dynamic.test.ts` and a
  mutation check. In-process only.
- `src/tools/ask-user.ts` + `ask-user-shared.ts` — `config.askUser`: the `ask_user` tool, with
  which the MODEL asks the person one closed question with 2-6 options through the host's
  `onQuestion`. Off without a handler (no tool, no prompt note; the golden fixtures pass untouched).
  `ask-user-shared.ts` (pure, no imports) is a COPY of the server's `src/ask-user-shared.ts`, byte
  for byte - change both (the server's `tests/ask-user-shared.test.ts` compares them and tests
  every guard). A helper (`spawn_subagent`) asks through its caller's channel (`SpawnSeed.askUser`,
  one count for the tree; `askUser` is stripped from its config); a host's in-process subagent with
  `askUser` asks through the calling run (`routeAskUser`); a worker child cannot ask. A question is
  relayed to other tabs as an event, but nothing on the channel answers it. The wait pauses the
  run's clock (`wait-clock.ts`). The answered event never carries the person's own words. A
  consent-like boundary: every guard has a test in `tests/ask-user.test.ts` and a mutation check.
- `src/wait-clock.ts` (pure, no imports) — time limits that do not count the time a PERSON takes.
  One clock per run (made in `agent/runner.ts`, on `AgentContext.clock` and
  `ToolRunContext.clock`); the executor's step limit (`chatTimeoutMs`, `deadlineSignal` in
  `agent/executor.ts`, passed to `runToolLoop` as its `abortSignal`) and the `timeoutMs` of every
  subagent the run's tool calls start (`subagent/tool.ts`, `subagent/dynamic.ts`) are its
  deadlines. The consent gate (`tools/approval.ts`, `ApprovalEvents.wait`, given by `tools/wrap.ts`)
  and an MCP question (`call.pause` in `mcp/elicitation.ts`, wired in `mcp/http.ts` from
  `agentRun.clock`, or `subagentCall.pause` for a worker's host tool) pause it for the wait; it goes
  on with what it had left - never reset, never extended past the wait. The waits' own bounds
  (`toolApproval.timeoutMs`, `elicitation.timeoutMs`) are plain timers, NOT on the clock, and a
  stop is passed on at once. Both default to 5 minutes; `0`, `Infinity` and more than 2^31 - 1 ms
  are "no bound", resolved before a timer sees them (`resolveApprovalTimeout` in
  `tools/approval.ts`, `timeoutOf` in `mcp/elicitation.ts`: `setTimeout` fires those after ~1 ms);
  negative / NaN throw at creation; each rule has a test on mocked timers. A subagent tool follows
  its child's events (`followHumanWaits`); a
  host tool asked about by the PARENT's gate pauses the parent's clock and the child's follows
  (`followClock`; a worker child by `tool-wait` messages). A COPY of the server's
  `src/wait-clock.ts`, byte for byte — change both (the server's `tests/wait-clock.test.ts`
  compares them and tests the clock on mocked timers; `tests/human-wait.test.ts` here drives the
  whole loop). Every guard has a test and a mutation check. Without a wait nothing changes.
  The loop's tests run the limits on VIRTUAL time: `tests/helpers/virtual-time.ts` (the same file
  in both packages) puts a time source under the test seam `TEST_TIME` (a `Symbol.for` key on
  `globalThis`, read when a clock is made; not exported, not an API) and a person's wait is a
  `tick` while the question is open. Never go back to real sleeps against short real limits: the
  model's, the sockets' and a worker's real latency counted against them and the suite failed
  under load. `chatTimeoutMs` there is large (it is also the planner's REAL bound); one test
  keeps real timers, with relative bounds only.
- `src/{thinking,limits,caching,skills,images}.ts` — see docs/capabilities.md.
- `src/logger.ts` — `logLevel` / `logger` (leveled, console-like sink; default `warn`).
- Compaction (`memory/compress.ts`, `context-window.ts`) is judged on prompt + transcript + step log together
  against `thresholdRatio` (0.85) of the window; `estimateTokens` is calibrated high on Claude's tokenizer
  (1.1-1.4x real, never below): keep it that way. `agent.usage` / `sessionUsage` count from the usage as it
  arrives (`charge`), not at the end of a run; per-call output caps default to shares of the window
  (`stageOutputCap` in `config.ts`, the Node sibling's rules: the host's value wins, 0 = no cap, none for a
  stage that thinks, a cut-off call is reported with `outputCapNotice`; only the share sizes differ). "Thinks"
  is the config's `thinking` OR the stage's model (`reasonsByDefault` in `thinking.ts`, the Node sibling's
  table, compared there; `noteStageModels` at `createAgent`; `tests/reasons-by-default.test.ts`) OR what a call's usage showed (`observeReasoning`: reasoning tokens mark the
  stage for the agent - Gemini 2.5+ / GPT-5 reason by default - and a planner / replanner / answering /
  route call the DEFAULT cap cut off while reasoning is repeated once without it, `withReasoningRoom`;
  the Node sibling's names, `tests/direct-answer.test.ts` here and `tests/output-caps.test.ts` there). An
  EMPTY plan is answered by the answering stage (`synthesizeAnswer(..., { direct: true })`), never from
  the planner's `thought`; a planner that returned nothing is `error` `code: 'no-plan'`, an empty answer
  `'no-answer'` - never a stock sentence; the nudged empty-plan retry is for a prompted-mode planner with
  tools only; a turn without a file after one with a file is told so (`NO_ATTACHMENT_NOTE`). A
  replanner that fails both attempts degrades to `continue` and says so (`replan.decision.failed`, an
  `error` event of phase 'replan'): same names as the Node sibling, `tests/replan-failure.test.ts`.
- `src/context-window.ts` — the model's real window (read from WebLLM models),
  compaction sized to it, tool search by definition size, the clear
  `ContextWindowExceededError`.
- `src/files/` — `vfs` (VirtualFileSystem over a `VfsStore`: `store.ts` has the interface, the memory
  store and the IndexedDB `files` store, key `<namespace>:<path>`; the Dart and Rust cores have the
  same four-method seam; `tests/vfs-store.test.ts`) + `tools`
  (createFileTools). `fs_write` / `fs_delete` (and the sandbox's `fs.writeFile`, `sandbox/index.ts`)
  emit `file.written` / `file.deleted` through the tool's run context, AFTER the write succeeded:
  it is how a UI knows the files of a turn. `fs_read` takes an optional line range (`startLine` /
  `endLine`, 1-based, inclusive: `lineRangeOf` checks it, `readLines` answers with a `[path, lines
  A-B of N]` head and stops at a whole line under `maxReadChars`); without one it is unchanged.
  `tests/files-images.test.ts`. Browser only - the Node sibling has no VFS.
- `src/mcp/` — optional HTTP connector (`./mcp` subpath): `http` (transport,
  mount, refresh) + `oauth` (OAuth 2.1 provider, vault-backed tokens; `registration: 'auto' |
  'cimd' | 'dcr'` - how the client is registered, the Node package's names and rules: change both.
  `'cimd'` refuses in `clientInformation()`, before the SDK can register; a stored client of the
  other kind is forgotten with its tokens; the kind is stamped on the stored record. Every rule has
  a test in `tests/mcp-oauth-registration.test.ts` - the same tests in both packages, over the test
  authorization server - and a mutation check) + `enterprise-oauth`
  (enterprise-managed authorization / ID-JAG: token exchange at the IdP, then the SDK's `jwt-bearer`
  grant; non-interactive; client secret or `private_key_jwt` signed with WebCrypto). A copy of the Node
  package's `mcp-enterprise-oauth.ts` except for the signing section - change both.
  Security boundary: every guard has a test in `tests/mcp-enterprise.test.ts` and a mutation check.
  That suite mocks `fetch`; its last tests run over real sockets against `@dudko.dev/test-servers`
  (`packages/test-servers`, a dev dependency), whose IdP and authorization server each accept one form
  of client assertion (`assertionAudience` / `assertionType`) and refuse the other.
  `shared` (pure, no imports; the core imports it too, so it must never import the SDK): how a
  server's `instructions` become a prompt section (third-party preamble, every line quoted, caps)
  and how `structuredContent` reaches the model. A COPY of the server's `src/mcp-shared.ts`, byte
  for byte — change both (the server's `tests/mcp-shared.test.ts` compares them and tests every
  cap and guard; each needs a mutation check). The section is appended in `stageCall`
  (`agent/internal.ts`) for the planner and the executor only, from text fixed in `createAgent`.
  A result that breaks its tool's `outputSchema` is passed on with a note, never thrown
  (`outputSchemaViolation` in `http.ts`).
- `src/mcp/elicitation.ts` (pure, no imports; `ConnectMcpOptions.onElicitation` /
  `.elicitation`) — MCP elicitation: a server asks the USER for input during a tool call and the
  host's callback answers. The limits, what a request must be before the host sees it
  (third-party text cleaned and capped, the form restricted to the flat subset of the
  specification, a link only https or loopback http - handed over, never opened: no
  `window.open`, no fetch), what an answer must be before the server sees it, the one function
  that asks (helpers refused unless `elicitation.subagents`, caps per tool call and per run,
  timeout, abort, a failed handler = cancel) and the session that drives a tool call in both
  revisions (2025: the `elicitation/create` handler, calls to that server ONE AT A TIME, the
  call's own 60 s clock stopped while a question waits - and the run's clock too, see
  `wait-clock.ts`; 2026-07-28: `input_required` answered
  and the same call sent again, never after an automatic answer). A COPY of the server's
  `src/mcp-elicitation.ts`, byte for byte — change both (the server's
  `tests/mcp-elicitation-shared.test.ts` compares them and tests every guard). `http.ts` wires
  it and reads the run STRUCTURALLY from `options.agentRun` (`emit`, `step`, `runId`,
  `subagent`, `elicitations` - set by `tools/wrap.ts`; the per-run counter is made in
  `agent/runner.ts` and handed to helpers through `SpawnSeed`) and `options.subagentCall` (the
  mark `subagent/tool.ts` puts on every tool it gives a child: a new way to hand a child tools
  must mark them too). The option is on the CONNECTION because the capability is in the
  handshake; the Node sibling has the same names on its agent config. OFF without
  `onElicitation`: no capability, the same `client.request` call, no new header
  (`tests/mcp-elicitation.test.ts` compares the wire with the fixture). A consent boundary: the
  answer must never reach the model's context, an event, a log or a checkpoint
  (`tests/mcp-elicitation-agent.test.ts` looks for it in each); every guard has a test and
  needs a mutation check. Docs: README (MCP), `docs/capabilities.md`, `docs/security.md`,
  `docs/design.md`.
- `src/mcp/apps.ts` (pure, no imports; `ConnectMcpOptions.apps`) — MCP Apps (the
  `io.modelcontextprotocol/ui` extension, 2026-01-26): the guards on what a server declares - a
  tool's `_meta.ui` (`mcpAppToolMeta`: a `ui://` URI or nothing, `visibility`), the
  `resources/read` answer (`mcpAppResourceOf`: the exact URI, the MIME type
  `text/html;profile=mcp-app`, `MCP_APP_MAX_HTML_CHARS`, text or base64), the declared CSP cleaned
  to ORIGINS (`mcpAppOrigin` / `mcpAppCspOf`: a keyword, scheme, path, `*`, `;` never passes; the
  React frame re-checks with the same function), the result an app is given
  (`mcpAppToolResultOf`, capped). `http.ts` wires it: the extension in the handshake, `_meta.ui`
  read at list time (a tool whose `visibility` leaves out `'model'` is not mounted), the
  `mcp.app` event from `execute` (input + result, NEVER the HTML), and `ConnectedMcp.apps`
  (`readUiResource` - only a URI a tool of THAT server declares in its current listing, cached
  per connection, a refused read not kept; `appTool`; `callAppTool` - through the elicitation
  session when there is one; it does not ask the user). The gate is the agent's:
  `Agent.approveAppToolCall` (`agent/runner.ts`): `toolApproval` as it is - its mode too:
  `'autopilot'` asks nothing for an app (the owner's decision, 2026-11-30; a rule still wins) - and
  "always allow" kept in a set of its own (`options.remembered`, the host's, else the agent's;
  `ToolApprovalRequest.app`), under `appGrantKey` (`McpAppTool.serverId` - opaque, new per
  connection, never the name - the tool and the app's resource), and decided AFTER a rule - `'deny'`
  refuses, `'ask'` asks every time - and `'read-only'` (`decideToolPermission`'s one order, the
  model's grants too: a grant never answers a rule nor outranks a refusal; a request a rule asked
  carries `rule`); its wait
(and a question during `callAppTool`) is on NO run's clock (`wait-clock.ts`): the run is not
waiting for it. OFF
  without `apps`: no capability, no `_meta` used (read for `ConnectedMcp.listed`'s description
  only), every tool mounted - `tests/mcp-apps.test.ts`. A key is ONE tool's: a tool that is not
  mounted (for its app only, skipped) gets its key after the mounted ones (`unmountedKeys`,
  `uniqueKey`), so a rule or an app's grant never matches two tools; the mounted names never
  change for it (`listed: a key is one tool's` in the tests). `listed` has no counterpart in the
  Node sibling ON PURPOSE: its connector is internal (`connectMcpServers` is not exported), it has
  no MCP Apps and no settings UI - its `CLAUDE.md` says so; add it there, same name and semantics,
  when its connector becomes public
  compares the wire with the fixture. Security boundary: every guard has a test there and needs a
  mutation check. Per server: `McpHttpServerConfig.apps` wins over the connection's
  (`mcpAppsModeOf`: `'on'`, `'declined'` for `false` - nothing declared, `_meta.ui` read for
  `visibility` only, an app-only tool mounted for nobody, no event, every `apps.*` refuses it -
  and `'off'`, the recorded wire). `apps.readResource` (`mcpAppDownloadOf`): a file an app links
  to, `resources/read` on that server only, never a fetch, capped, not cached; the UI judges the
  type. The Node sibling has none of it (it renders nothing): keep the names for when
  it does. Docs: README (MCP Apps), `docs/capabilities.md`, `docs/security.md`, `docs/design.md`.
- `src/app-sampling.ts` (pure, no imports; `config.appSampling`) - an MCP App's
  `sampling/createMessage`: `appSamplingRequestOf` (what is accepted: text, images only for a
  model known to read them, no tools, the caps; text cleaned so the user sees what the model
  reads), `createAppSamplingLimiter` (per app, per minute and in all), `AppSamplingError` (its
  `rpcCode` is what the app is told; `-1` = the user said no). `Agent.sampleForApp`
  (`agent/runner.ts`) is the seam: check, count, `approve` (bounded by `toolApproval.timeoutMs`),
  then the synthesizer's model with nothing of the agent's context, the tokens charged under
  phase `'app'` (the one event), the answer returned only - no memory, no event, no run. A
  consent boundary: every guard has a test in `tests/app-sampling.test.ts` and a mutation check.
  Docs: README (MCP Apps, config), `docs/capabilities.md` ("An app asks the model"),
  `docs/security.md`, `docs/design.md`.
- The MCP client is the official 2.x SDK, `@modelcontextprotocol/client` (the optional peer of
  `./mcp`; `@modelcontextprotocol/sdk` 1.x is gone from this package - the test servers and the
  React package's e2e servers keep it, as real 1.x SERVERS). The JSON Schema validator is imported
  from its `/validators/cf-worker` subpath: the engine the SDK's root entry already bundles under
  the `browser` export condition (so it costs a browser bundle nothing), pure JS with no code
  generation (CSP), and the same engine in the Node-run tests as in a page - never
  `/validators/ajv` (`new Function`, and ~295 kB) and never the internal `/_shims`.
  The revision is a per-server opt-in, `McpHttpServerConfig.protocol: 'legacy' | 'auto' |
  'modern'` (`mcpProtocolMode` / `mcpVersionNegotiation` in `shared.ts` map it to the SDK's
  `versionNegotiation`: nothing is passed for `'legacy'`, `'auto'`, a pin to 2026-07-28 for
  `'modern'`). Without the field the client is built with the options it always had: the same
  wire and the same CORS request headers - `tests/mcp-protocol.test.ts` compares every request
  (method, headers, body) with `tests/fixtures/mcp-wire-without-protocol.json`, RECORDED before
  the option existed (`tests/helpers/mcp-wire.ts`; re-record only after a deliberate change of
  the 2025 wire), and runs each mode against the `legacy` / `dual` / `modern` test servers. On a
  modern connection: `Mcp-Method` / `Mcp-Name` are set by the transport from the message (so
  `client.request` is enough; `Mcp-Param-*` is `callTool`'s own and is not sent), tool list
  changes need `client.listen` (opened at connect when `onToolsChanged` is given, and opened
  again by `listen.ts` when it ends), `inputRequired.autoFulfill` is off and an `input_required` answer fails the call
  unless `onElicitation` is set (then `elicitation.ts` answers it). CORS: a page's SDK reads a BLOCKED probe as "a 2025 server"
  (it decides by `window` + `document`), so `http.ts` remembers a network-level failure seen
  during the probe (`ProbeState.blocked`) and `diagnoseMcpCors(url, fetch, { protocol })` tries
  each 2026 header on its own to name the ones the server's `Access-Control-Allow-Headers`
  lacks; `tests/mcp-protocol-cors.test.ts` plays the browser's preflight against the test
  server's `cors` probe fault. The negotiated revision is in `ConnectedMcp.protocols`. Docs: README
  (MCP + CORS), `docs/capabilities.md`, `docs/security.md`. `http.ts`
  deliberately does NOT use the typed verbs: `tools/list` goes page by page through
  `client.request` (`listAllTools`: our page cap `MAX_TOOL_LIST_PAGES` and repeated-cursor guard;
  `client.listTools()` would aggregate, throw past its own cap, skip servers without the tools
  capability and switch on the SDK's output check), and `tools/call` through `client.request` too
  (`client.callTool` throws on a result that breaks the `outputSchema` and takes the result with
  it). A 403 `insufficient_scope` never starts an interactive authorization
  (`onInsufficientScope: 'throw'` for a provider with a `redirectUrl`). All of it mirrors the Node
  sibling's `src/mcp.ts` / `mcp-oauth.ts`: change both. OAuth guards on this boundary - the `iss`
  check (and `iss` handed to the SDK's `auth()`), the refusal of a callback without discovery
  state, the issuer stamp surviving storage, the scope policy - each have a test in
  `tests/mcp.test.ts` and need a mutation check.
- `src/mcp/listen.ts` (pure, no imports) — the 2026-07-28 `subscriptions/listen` stream kept
  open (`createMcpListenSupervisor`, used by `listenForToolChanges` in `http.ts`): a stream that
  ends while the connection is open - dropped, or closed by the server with its result - is
  opened again with backoff (1 s doubled up to 60 s, less up to half), the count reset only by a
  stream that stayed up a minute, given up after 10 in a row, final at once on 401 / 403 / 404 /
  405 / -32601 / -32602; once back it calls the SAME `onToolsChanged` a notice calls. `close()`
  stops every listener before the clients close (and so does every failed-connect path in
  `openConnection`). Its timers (`setTimeout`) have a test seam of their OWN
  (`Symbol.for('@dudko.dev/agent:mcp-listen-test-time')`, driven by `tests/helpers/listen-time.ts`,
  the same file in both packages), never the wait clock's, which is for run deadlines only. A COPY of the server's `src/mcp-listen.ts`, byte for byte - change both (the server's
  `tests/mcp-listen.test.ts` compares them and tests every rule; `tests/mcp-protocol.test.ts`
  here drives it against the test server on virtual time, and `tests/fixtures/mcp-listen-exit.ts`
  in a child process proves close leaves no timer). No setting: `docs/design.md` says why.
- `src/mcp/sse-reconnect.ts` (pure, no imports) — `transport: 'sse'`: a dropped HTTP+SSE stream
  opened again (`createMcpSseReconnector`, wired in `http.ts`: an `SseError` after the connect is the
  drop - the connector is told FIRST, then the transport is closed, so the SDK's EventSource never
  opens a session nobody initialized and the calls in flight fail at once). A new stream is a new
  session: `openConnection` again, the client swapped in `clients`, the mounted names kept, a
  listing that differs announced through `onToolsChanged`; a call in flight fails `dropped` (never
  sent again), a call made meanwhile waits (`readyClient`, the connect deadline), the retries spent
  = `down`. The backoff is `reconnection` (Streamable HTTP's options and defaults). A COPY of the
  server's `src/mcp-sse-reconnect.ts`, byte for byte - change both, and the Dart port
  (`sse_reconnect.dart`); the server's `tests/mcp-sse-reconnect.test.ts` compares them and tests
  every rule on fakes; `tests/mcp-sse-reconnect.test.ts` here drives it against the test server's
  `sseFaults` / `dropSseStreams`; core scenario `mcp-legacy-sse-drop`. Every rule has a mutation
  check.
- `src/mcp/skills.ts` (pure, no imports; `McpHttpServerConfig.skills`, EXPERIMENTAL - the MCP
  Skills extension `io.modelcontextprotocol/skills`, Beta, written against 2026-07-28): the rules
  on a server's entries, the `<server>/<skill>` names (by the HOST's label; no host skill or lesson
  name can hold a "/"), the caps, `mcpSkillPreamble` (knowledge, never policy), the file rule (only
  what the entry the skill was LOADED with lists), the mark that carries a server's skills on its
  tools (`markMcpSkills` / `collectMcpSkillSources`: merging `mcp.tools` is all a host does),
  one server's catalog over the SDK's `SkillsClient` (`createMcpSkillCatalog`, with `get` -
  `skills/get` to that server only, kept in `source.added`; the SDK verifies size, digest,
  frontmatter), a skill by URI (`mcpSkillUriRefusal`: `skill://` only; `resolveMcpSkillServer`;
  `mcpSkillRoomRefusal`; `assignAddedMcpSkillName`) and the consent before a skill's text enters
  the context (`McpSkillConsent`: `'once-per-skill'` default / `'ask'` / `'never'`;
  `decideMcpSkillConsent`, `recordMcpSkillConsent`, `mcpSkillGrantKey` - server, URI, every digest -,
  `mcpSkillEnclosingUri` for nested skills, `mcpSkillConsentView`), and a directory of a skill
  (`read_skill_file` on a directory, every kind of skill: `skillDirectoryRef`, `skillDirectoryOf`,
  `resolveMcpSkillPath` - a listed file wins -, `skillDirectoryListing`; listed from the HELD
  entry; with `directoryRead` declared the catalog's `readDirectory` asks that server
  (`resources/directory/read`) only for staleness - `compareMcpSkillDirectory` counts what it
  lists beyond the entry, never names it, marks `notServed`; a change fires `onToolsChanged` once
  per held entry), and GENERATED skills (`"dynamic"`): declined unless the server's
  `skills: { dynamic: true }` (no agent-wide switch); then read into a SNAPSHOT before anyone is
  asked (`startMcpSkillWalk` / `takeMcpSkillWalkListing` - the walk's bounds: 512 files, 64
  directories, depth 8 -, `mcpSkillSnapshotBytesRefusal` - 16 MiB read, 64 MiB per agent -,
  `mcpSkillSha256` over WebCrypto, `mcpSkillSnapshotEntry` = the held entry, files served from
  memory, nothing written; `mcpSkillTag(server, true)`, the view's `dynamic` / `noFileListing`).
  A COPY of the server's `src/mcp-skills.ts`, byte for byte - change
  both (the server's `tests/mcp-skills-shared.test.ts` compares them and tests every rule).
  `http.ts` wires it: the extension declared only with `skills: true` and a `protocol` that may
  speak 2026-07-28, listed only on a 2026-07-28 connection, the SDK's
  `@modelcontextprotocol/client/ext/skills` imported dynamically there; a change arrives as
  `notifications/resources/list_changed` (`resourcesListChanged` on the listen stream) and goes
  through `onToolsChanged` / `refreshServer`. `skills.ts` keeps an MCP skill's state per skill
  object (`acquireMcpSkill`: read, verify, ASK, then let in; `addMcpSkillByUri`;
  `isMcpSkillAllowed` per run; the agent's `McpSkillSnapshotMemory`, made by the runner, in each
  skill's state); the question is `askMcpSkillConsent` in `tools/approval.ts`
  (`onRequest`, the request's `skill`, `ApprovalState.mcpSkillGrants` shared with helpers; the
  mode and the rules play no part); `config.mcpSkills.consent` is the agent-wide default; the
  runner makes the per-run `McpSkillConsentScope`. The runner collects them from `baseTools` at `createAgent` (a helper gets its caller's
  through `config.skills`, `isMcpSkill`, and the RUN's sources through `SpawnSeed.mcpSkillSources`:
  a node or helper is judged on the run's servers, never on the tools it was given, and mounts none), reads a planner's pick before activating it, and hands
  `wrapToolsForRun` `mcpSkills` (its own active MCP skills + `SpawnSeed.mcpSkills`): a tool that
  runs code (`markCodeExecution`: `run_js`) is ALWAYS asked while there is one. OFF without
  `skills: true`: no capability, no request. Security boundary: every guard has a test
  (`tests/mcp-skills.test.ts` here over real sockets; the shared rules in the server package) and
  a mutation check. Docs: README (MCP skills), `docs/capabilities.md`, `docs/security.md`,
  `docs/design.md`.
- `src/sync/` — several tabs: `tab` (tab identity under a `Symbol.for`, a hub per channel, the lock
  manager, `heldExclusively` via `locks.query()`), `notices` (`onStorageChange` / `postStorageChange`,
  posted after the commit, names only - never data or secrets), `session` (`acquireSessionLock` -
  `sessionLock: 'wait' | 'fail' | 'off'` -, the relay of a locked run's events to watchers after their
  `hello`, `watchSession`, `sessionRelay: false | { control }`: remote send / stop, never approvals).
  A remote `send`'s answer is the running tab's and NOTHING else decides it while that run goes: its
  ack, that run's end said by its own tab (`idle`) with no ack before it (one tab's messages keep
  their order), the session's lock seen free, or `close()` - never a timer: a tab the browser froze
  takes the message when it wakes, and a timeout shown as "not delivered" gave one message two runs.
  Only the tab id the run was announced under answers or ends it (`Ask.from`); `stop` keeps its 3 s
  (idempotent). `tests/session-send.test.ts` freezes a tab by holding what its channels receive.
  Browser only; never reuse the Node names `runLease` / `sharedLimits`. A message on the channel is
  untrusted (any page of the origin can post): every guard has a test in `tests/storage-notices`,
  `session-lock`, `session-watch`, `session-send` and a mutation check; the real Web Locks / BroadcastChannel are
  exercised by the React package's e2e. Those suites (and `native-locks`, `learning-tabs`, the
  React package's `tabs`) NEVER sleep to let a message arrive (`tests/helpers/tabs.ts`): a wait is
  `until(condition)` on something the library produced, and "nothing happened" is asserted after a
  positive signal that comes later on the same path - a notice or an ask posted after it by the
  same sender, `spy.drained()`, a second listener on the same channel, the request seen in the
  lock's queue. A test must pass run alone (`--test-name-pattern`): one that needs the tests
  before it to have warmed the channel up is a race (two `watch guard` tests were - they failed
  alone every time, and in CI under load). `elapse(ms)` is only for the library's own real-time
  bounds (the resync interval, the 'gone' grace), after the signal, never instead of one.
- `src/webmcp/` — optional `./webmcp` subpath: publish a ToolSet through the browser's WebMCP API
  and use a page's WebMCP tools as one. No dependency; a no-op where the browser has no WebMCP.
- `src/{parse,prompts,events,config,index}.ts`.
- `tests/` — `node --test` with `--experimental-strip-types` (Node ≥ 22.6);
  tests import from `dist` (pretest builds).

## Commands

```bash
pnpm nx typecheck @dudko.dev/agent-web     # tsc --noEmit
pnpm nx format:check @dudko.dev/agent-web  # prettier
pnpm nx build @dudko.dev/agent-web         # tsup → dist (ESM + CJS + d.ts; entries: ., ./mcp, ./webmcp, ./secrets, ./sandbox-worker, ./fit-reference-worker, ./pipeline-engine; + dist/agent-web.js)
pnpm nx test @dudko.dev/agent-web          # node --test tests/*.test.ts (nx builds first: tests import dist)
```

CI (the root `.github/workflows/ci.yml`) runs typecheck → format:check → build → test for every
package. Keep all four green before pushing.

## Conventions

- Prettier: no semicolons, single quotes, trailing commas, width 100.
- Docs live next to the code (the README goes to npm; `docs/*.md` are published on the site, not in the npm package). A new config field, event, export or entry point goes in the README
  (config table), `docs/capabilities.md` (the section + the event reference) and, if it can hurt
  someone, `docs/security.md`. A new design decision gets its rationale in `docs/design.md`.
- Keep the core free of DOM-UI, framework, and `node:*` imports. Use
  `globalThis.crypto` (WebCrypto), never `node:crypto`. Anything Node-only
  (stdio MCP, fs) belongs in the sibling package, not here.
- New providers: add to the `ProviderType` union + `PROVIDER_PACKAGE` map +
  the `buildModelFromStage` switch, and declare the peer as optional.

## The README's diagram

`docs/architecture.svg` is the diagram near the top of the README (the same layout for the four
cores: `packages/agent`, `agent-web`, `agent-dart`, `agent-rust`); `docs/architecture.png` is it
rendered in Chromium at device scale 2 with the Inter font (`page.screenshot` of the SVG at
1200x640). The README shows the PNG by its `raw.githubusercontent.com/.../main/` address, so npm
shows it too (`docs/` is not in the package's `files`), and the site copies it into its
`docs-media/`. A change to what the package is or to what connects to it changes the SVG, and the
PNG is rendered again in the same pull request.
