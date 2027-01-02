# CLAUDE.md

> Lives in the `dudko-dev/agents` monorepo at `packages/agent`. The root `CLAUDE.md` has the workspace
> commands (pnpm + nx) and the rules shared by all packages; this file is about this package only.

> **Maintainers' material is not in the README.** The README is the user's manual, published on the
> site and on npm. Building, testing, publishing, CI, version bumps and how the pictures are made go in
> [MAINTAINERS.md](MAINTAINERS.md) (or here), which the site does not publish; the site's
> `tests/no-maintainer-docs.test.ts` and `scripts/sync-docs.mjs` refuse that material on a page.

> **The docs are three files**, published on the site: `README.md` (on npm too: install, the quick
> start, MCP connections, the configuration table, the API), `docs/capabilities.md` (every feature)
> and `docs/cli.md` (the REPL and its env vars). `docs/` is not in the npm package (`files`). A new
> feature goes in `docs/capabilities.md`, linked from the README's list where it belongs.

## Project

`@dudko.dev/agent` — tool-using planning agent over MCP servers, built on the Vercel AI SDK. TypeScript, ESM, Node ≥22.6.

## Layout

- `src/` — library + CLI source (`.ts`, imported with explicit `.ts` extensions)
  - `agent.ts` (`createAgent`, `IAgent`), `runner.ts` (the loop), `planner.ts` /
    `executor.ts` / `replanner.ts` / `synthesizer.ts`, `prompts.ts` (system =
    run-stable, user = dynamic), `call-options.ts` (per-stage SDK options).
  - Feature modules: `thinking.ts`, `limits.ts`, `compaction.ts`, `skills.ts`,
    `approval.ts`, `tool-wrap.ts` (approval gate + tool-call budget + output
    cap, wrapped around every tool's `execute`), `tool-search.ts`,
    `caching.ts` (system breakpoint + rolling message breakpoint),
    `context-editing.ts` (stale tool results → stubs inside a step's loop),
    `preserved-thinking.ts` (pure, no imports: Anthropic's signed thinking dropped after the first
    message a round edited - stubs, a picture taken out, another tool set - or the API refuses the
    whole request; wired in `executor.ts`'s `prepareStep` before the cache breakpoint; a COPY of
    the browser sibling's `src/llm/preserved-thinking.ts`, byte for byte -
    `tests/preserved-thinking.test.ts` compares them and the scripted Messages API
    `tests/helpers/anthropic-thinking.ts`, and runs the whole agent against it; a mutation check
    for any change),
    `subagent.ts` + `subagent-worker.ts` (worker entry, built to
    `dist/subagent-worker.js`).
  - `learning.ts` (`config.learning`: `save_skill` / `forget_skill` write the agent's own lessons
    as skills, `origin.kind: 'learned'`; Memory/Dir stores; secret scan, caps, operator skills
    never overwritten). Knowledge only, never policy: a lesson is loaded under `learnedPreamble`.
    Every guard has a test in `tests/learning*.test.ts` and a mutation check.
  - `sandbox.ts` (`config.sandbox`: the `run_js` tool; one worker thread per run, killed at the
    deadline) + `sandbox-worker.ts` (the worker entry, built to `dist/sandbox-worker.js`: the only
    file that imports the optional peer `quickjs-emscripten`) + `sandbox-engine.ts` (limits, the
    guest's runtime, the module resolver, the worker protocol, what may cross the boundary; pure,
    no imports). The engine is a COPY of the browser sibling's `src/sandbox/engine.ts`, byte for
    byte: change both (`tests/sandbox-engine.test.ts` compares them). The memory limit is the
    WebAssembly memory's maximum, NOT QuickJS's `setMemoryLimit` (which undercounts in this build:
    see the comment at `newBoundedModule`). Computation only here: the Node agent has no workspace.
    The limit's clock starts at `onStart` (the program's first instruction), not at the engine's own
    start, which `startupMs` bounds instead; `tests/helpers/sandbox-slow-start.ts` reproduces a slow
    start (a busy machine) on every run.
    Security boundary: every guard has a test in `tests/sandbox*.test.ts` and a mutation check.
  - `structured.ts` (`generateStructured` / `streamStructured`): structured output for the planner,
    the replanner and the pipeline's route call, as `generateText` / `streamText` with
    `Output.object` (AI SDK v7; `generateObject` / `streamObject` are deprecated - do not bring them
    back). It restores what the old calls guaranteed: a failed attempt is always a
    `NoObjectGeneratedError` carrying `usage` and `finishReason` (also when the model returned no
    text), and a provider error of a streamed call is thrown as it is instead of going to
    `console.error`. `tests/v6-integration.test.ts` pins both. The spend of a failed attempt is
    emitted as a `usage` event by the stage (`usageOfError` in `utils.ts`).
  - A replanner failure does not end the run (`runner.ts`): the decision becomes `continue`, the
    `replan.decision` event carries `failed: true` after an `error` event of phase 'replan'. A stop
    and refused credentials (`isAuthError`: 401 / 403; exported from the main entry for hosts) still
    throw. `tests/replan-failure.test.ts`.
    The browser sibling uses the same names.
  - `config.planning: false` / `run({ planning })` (`runner.ts`, the browser sibling's names): no
    planner call - `directPlan(input)` is the plan, ONE step marked `direct` (`IPlanStep.direct`,
    set by the runner only, kept in the snapshot so a resume - and a journal replay - sends the
    prompt the run started with; its description is the request, clipped: a UI's row).
    `plan.created` fires as ever; no 'plan' usage, no shared-limits call, no journal entry, no
    `agent.plan` span. The executor reads `step.direct`: `buildDirectStepPrompt` (`prompts.ts`:
    the request, the history, no plan block; the reply is asked for as the answer - the SYSTEM
    prompt is untouched, it is measured on the 3B) and the summary is kept whole, not clipped at
    4,000. `requiresTools` gives the step every tool under 'plan-narrowed'. The replanner still
    runs on a user's message, and after the step when it FAILED (`failedLast` in the loop: a last
    step that is blocked or whose tool call stayed failed reaches the replanner while a step and a
    revision are left - for every plan, as in the browser core; a clean last step never does).
    `planning: 'auto'` is `src/triage.ts` (`triageRun`: the decision model's closed question,
    else a structured 'planner'-stage call on the light tier or the planner's model; any failure
    = plan; `triage.decided`; the answer is an object so more of a run's start can be decided
    there later) and `synthesize: 'auto'` the `directOnly` rule at the answer (one direct step
    that said something) - `tests/triage.test.ts`, mutation-checked; the browser core has the
    same module, question and rule (`agent-web/src/agent/triage.ts`): change both.
    `tests/planning-off.test.ts` (call log per stage, MCP + host tools, history, the event,
    `control.send`, a journaled resume, the span); mutation: an unconditional
    `createInitialPlan` fails it.
  - `config.synthesize: false` (`runner.ts`, the browser sibling's name): the run ends after its
    last step with no synthesizer call and no trace compaction for it; the answer is the steps'
    own words (`stepsOwnWords`: the summaries in order, the executor's stand-ins for a silent
    step dropped, empty when nothing was said - never a stock sentence). The `final` event and
    the `complete` snapshot are written as ever. `tests/synthesize-off.test.ts`.
  - `call-options.ts` also owns the per-call output caps (`stageOutputCap`): `limits.perCall` wins (0 = no
    cap), otherwise a share of the context window between a floor and a ceiling (`OUTPUT_CAP_SHARES`), and
    none for a stage that thinks (reasoning counts against the cap on OpenAI / Gemini) - by the config's
    `thinking`, by its model (`reasonsByDefault` in `thinking.ts` - Claude 5, the o-series, GPT-5,
    Gemini 2.5+ ...; the same table as the browser sibling's, compared by
    `tests/reasons-by-default.test.ts` - applied before the first call by `noteStageModels` at
    `createAgent`: without it a pipeline paid one wasted call per node), or seen to: `observeReasoning` marks a stage whose call reported reasoning tokens (models
    that reason by default), and a plan / replanner decision / route call the DEFAULT cap cut off while
    reasoning is repeated once without it (`withReasoningRoom`; the browser sibling's names). A call the cap cut
    off is reported (`outputCapNotice`, `withCapHint`). Never add a fixed default number: it is wrong at one
    end of the range of windows.
  - `compaction.ts` also owns the estimate (`estimateTokens`: script-aware, errs high) and the fixed-prompt
    overhead (`promptOverheadTokens`): compaction is judged on prompt + history + trace together against
    `thresholdRatio` (0.85) of the window, never on one part alone. The estimate is calibrated high on Claude's tokenizer (1.1-1.4x real, never below): keep it that way. `agent.usage` is counted from the
    `usage` events as they arrive (`ctx.onUsage`), not summed at the end of a run.
  - `safe-fetch.ts` (`createSafeFetch`: own DNS lookup inside the connect, private / metadata
    ranges refused, allow/deny, redirects re-judged, size/time bounded) + `web-fetch.ts` (the
    `web_fetch` tool that `config.egress` switches on). Security boundary: every change needs a
    test in `tests/safe-fetch.test.ts` and a mutation check.
  - `web-search.ts` (`config.search`: the `web_search` tool - the host's `engine` function, or the
    ONE built-in provider, `'google'`: Google Search through Gemini grounding, a separate
    `generateContent` call with `google_search`, because the API refuses built-in tools next to
    function declarations. Third-party search APIs are not built in - they are recipes in `docs/capabilities.md` for
    `engine`; do not add adapters back. The provider's request goes through `createSafeFetch`
    under `searchEgressPolicy` - the allow list is exactly the API's host, POST only, no redirect -
    its tokens are a `usage` event of phase `'search'` - and so are an `engine`'s when it answers
    `{ results, usage }` (a search through a provider's model; `searchEngineAnswer` checks it) -,
    and results are filtered by the model's `egress` policy. Result URLs are Google redirect links and are NEVER resolved here: the
    filter judges the redirect host, a site name (`searchSiteUrl`) is used only to drop a denied
    site, `web_fetch` follows a link with every hop re-judged) + `web-search-shared.ts` (pure, no
    imports, no clock: caps, cleaning of results, the provider as request builder / response
    parser, the error message - status and the API's code word, never its text -, key redaction,
    `searchToolResult`, the tool's description). The shared
    file is a COPY of the browser sibling's `src/tools/web-search-shared.ts`, byte for byte: change
    both (`tests/web-search-shared.test.ts` compares them, and the two copies of
    `tests/helpers/search-server.ts`, the local imitation of a grounded Gemini answer in the
    shapes recorded live on 2026-11-26). Security boundary:
    every guard has a test in `tests/web-search*.test.ts` and a mutation check; the key must never
    reach a URL, an event, an error, a result or a snapshot. Tests never call a real search API.
  - `media.ts` (`config.media`: `generate_image` / `generate_speech` / `transcribe_audio`, each
    mounted only when its model is set, and `run({ files })` - audio attachments transcribed once
    and put under the input as a fenced, marked transcript by `attachRunFiles`, called from
    `runner.ts`; `generate_image`'s `images` - reference pictures of the run's directory or
    `media.dir`, the same resolve-through-symlinks rule as `transcribe_audio` (`runFile`), sent to
    a model that takes them (`media.imageInputs`, else `supportsFileInputs`; unknown = no), else
    the picture from the text and the result says so; over the bounds refused, or made smaller by
    the host's `media.fitReference` - the shared `prepareReferences`, see the browser sibling's
    CLAUDE.md: same names and rules; no codec here, the hook must not block the event loop) +
    `cli/fit-reference.ts` (the REPL's fitter: `sharp`, an optional peer, imported only there, only
    with an image model, only if it resolves - `AGENT_MEDIA_FIT_REFERENCE` auto | on | off; the
    library itself still ships no codec; `tests/cli-fit-reference.test.ts`) +
    `media-fit.ts` (`fitReferenceInWorker(module)`: the host's module in a `worker_threads`
    Worker evaluated from a string - no file to resolve next to the build -, one per picture,
    bytes transferred, terminated on answer / abort; `tests/fixtures/fit-reference-module.ts`) +
    `media-shared.ts` (pure, no imports: the
    caps, `sniffMediaType` / `acceptMedia` / `acceptReference` / `imageDimensions` -
    what a file is, is read from its bytes -, the fit orchestration, `mediaFileName`,
    `IMediaUsage`, the per-run budget, the transcript wrapper, the descriptions). The shared file is a COPY of the browser sibling's
    `src/tools/media-shared.ts`, byte for byte: change both (`tests/media-shared.test.ts` compares
    them, and the two copies of `tests/helpers/media-models.ts`, the mock models). Models are the AI
    SDK's (`generateImage` / `generateSpeech` / `transcribe`), given as objects or as a stage block
    resolved by `buildMediaModelFromStage` in `provider.ts`. Bytes never reach the language model's
    CONTEXT: files go to `<sandboxRoot>/<runId>/media/` (or `media.dir`), the result is a path.
    The one exception, `media.viewGenerated` (the browser sibling's name and rules): the picture
    generate_image made waits in the run (`generatedPicturesOf(state)`, a WeakMap - never ON the
    state, a snapshot copies that) and the executor's `prepareStep` shows it to a step model that
    sees pictures in the NEXT request only - `hideShownPictures` BEFORE the stale-result clearer,
    `showWaitingPictures` after it, by the result's place (ids repeat across rounds); the gate is
    the adapter first (`carriesToolResultPictures`: Chat Completions / OpenAI-compatible would
    stringify it - never), then `viewsGeneratedPictures(model, setting, readsPicturesByName)`;
    1568 px / 3.75 MiB (`pictureForView`: `fitReference`'s copy, else not shown - `pictureNote`),
    4 a step, checked again after the await. Never `toModelOutput`: the journal records that, and
    hashes a generate_image result without its output (`withoutGeneratedPictures`) so a resume
    replays. `tests/media-view.test.ts`, every guard with a mutation check. A call is a
    `usage` event of phase `'media'` (the flat `mediaCalls` / `imagesGenerated` / `speechCharacters` /
    `transcriptionSeconds` fields of `IUsage`, never tokens - flat numbers so that every generic
    usage sum, the pipeline's included, carries them), counted against
    `media.maxCalls` per run; `maxRetries: 0` on purpose. Security boundary: every guard has a test
    in `tests/media*.test.ts` and a mutation check. Tests never call a real provider.
  - `action-record.ts` (pure, no imports): what a turn DID, `[done: …]` - each tool by name, `×n`,
    `failed` / `denied` / `unfinished`, media paths and generate_image's references `used` / `NOT
    used`, a helper's role, ask_user answered or not (never the words); cleaned to one line per
    item (`cleanActionText`, 60 characters), 300 in all (`ACTION_RECORD_MAX_CHARS`). The runner
    feeds `createActionRecorder` from `dispatch` in `runAgentLoop` (a resume adds the trace's
    calls) and sets `result.actionRecord`; a ROOT run that throws carries it on the error
    (`carryActionRecord`, not enumerable; `actionRecordOf`). This package keeps no conversation:
    the host stores `withActionRecord(result.text, result.actionRecord)` (a `[done:` in the answer
    kept as `(done:`) - the REPL does (`keepTurn` in `cli/run.ts`, a cancelled turn too when a tool
    ran). `renderHistory` keeps the record through the 1 500-character clip and adds
    `ACTION_RECORD_NOTE` (user prompt, only while a record is shown); `compactHistory` keeps the
    folded turns' records after the summary (`carriedActionRecords`). The SAME file as the browser
    sibling's `src/memory/action-record.ts`, byte for byte - change both
    (`tests/action-record.test.ts` compares them and tests every rule). Every guard has a test and
    a mutation check.
  - `page-context-shared.ts` (pure, no imports): the page context (`run({ context })`,
    `control.send(text, { context })`, `config.pageContext`) - the config check, the cleaning and
    caps (`cleanPageContext`: keys, values, entries, the total, include / exclude), the user-prompt
    section (`renderPageContext`: heading, preamble, every line `| `-quoted), the memory line
    (`pageContextNote`), the event keys. A COPY of the browser sibling's `src/page-context-shared.ts`
    and of `examples/swarm-shared`'s, byte for byte: change all three (`tests/page-context-shared.test.ts`
    compares them and tests every guard; `tests/page-context.test.ts` drives the loop: the user
    prompt of planner / executor / replanner / synthesizer only, the keys-only event, the latest context, the
    snapshot and resume, never a policy input, off = the same wire). `IRunState.pageContext`, read
    by the prompts only. Every guard has a mutation check.
  - `control.ts` (`createRunControl`: send a message into a running loop, stop one
    subagent). The runner drains it at round / step / final boundaries; messages are
    recorded in `IRunState.userUpdates` and in run snapshots. In a graph: decided first, then
    delivered (`createGraphReviser`'s `onDecision`, the runner's; `tests/orchestrator-messages.test.ts`)
    - the queue is only looked at (`peek`), what the editor weighed leaves it with its decision, then
    the snapshot, then the event; a stop never waits for a write; a checkpoint of the graph holds
    the rest (`orchestrator.queued`) and a resume puts them back (`attach`'s `restored`). `orchestrator.steerNodes` (off by
    default; the browser sibling's, `tests/steer-nodes.test.ts`): the nodes at work also READ the
    queue (`peek`, `steerOf` in `orchestrator.ts`, `ISpawnScope.steer`) and never drain it - the
    wave's boundary and its graph editor stay as they are. A node is told in the shared words
    (`SHARED_UPDATES_RULE`, the same sentence in every core) to start no new work; the editor is told
    who read the message and which writing tools they called since, by name only. The setting is
    typed beside `IOrchestratorConfig` (`types.ts`), as in the browser core: `orchestrator-shared.ts`
    is one file in both.
  - `tasks.ts` + `task-progress.ts` (`createTaskBoard`): runs as background tasks (a queue, steer /
    stop by id, finished results kept). A port of the browser sibling's `src/agent/tasks.ts` and
    `task-progress.ts` (the Dart port has them too): the same names, states and words - change them
    together; `tests/tasks.test.ts` compares `renderTaskSummary`'s source. What differs is Node's
    own: a stop THROWS (`outcome.actionRecord` instead of `result.trace`), a run may park, a graph's
    node starts as a `subagent.start` without `nodeId` (its name is the node's id; a node done by a static
    subagent is not told apart), `listTools()` leaves some built-ins out (`ask_user`, `find_tools`,
    `load_skill`, `read_skill_file`; `BUILT_IN` in `task-progress.ts` names all: a new built-in tool goes
    there), and an event may show other arguments than the call had (`inputChanged`, set in
    `executor.ts` and `slimEvent`): such a call is never the same as another. `limits` (one budget for all
    tasks) is on the control's port (`RunControlPort.budget`), asked by `budgetBreach` in `runner.ts`
    and the executor's `stopWhen` of the run, its helpers and nodes.
    `task-progress.ts` is a security boundary: what a dispatcher model reads of a task. A new event
    or field read there needs a `guard:` test and a mutation check.
  - `task-undo-shared.ts` (`createTaskBoard({ undo })`, `task_undo`): the journal of a task's
    changes, a COPY of the browser sibling's `src/agent/task-undo-shared.ts`, byte for byte - change
    both (`tests/task-undo.test.ts` compares them and tests it). A security boundary: every guard
    has a test and a mutation check. The wrapper (`tool-wrap.ts`) counts every call that may change
    something and is not marked `withUndo` as irreversible.
  - `task-dispatcher.ts` (`createTaskDispatcher`): the tools of a fast model (a voice, a small chat
    model) over a board's PUBLIC API: declarations, `execute`, `subscribe`, no model call. A port of
    the browser sibling's `src/agent/task-dispatcher.ts` (the Dart port has it too): the same names,
    words and decisions - change them together; `tests/task-dispatcher.test.ts` compares the shared
    parts of the source, and the prompt and the declarations with
    `packages/agent-dart/test/fixtures/task_dispatcher.json`. Node's own: a built-in tool that
    `listTools()` leaves out counts as `other` (`isBuiltInTool`), and a stopped run's error is no `failure`. A
    security boundary in both directions (the header says which): a `guard:` test per guard and a
    mutation check. Never an "approve" / "answer" tool, never a run option the model sets. What counts as
    trouble rests on `TaskAction.failure` (`task-progress.ts`): a failure is never hidden, only told
    in softer words, and a change is made good by the same call (same arguments) only. Its prompt and descriptions are in `prompts.ts`.
  - `schedules.ts` + `schedules-shared.ts` + `schedule-time-shared.ts` (`createSchedules`, `config.schedules`):
    reports and runs at a time. The three files are the browser sibling's but for the paths of imports
    (`tests/schedules-shared.test.ts` compares them): change both. No timer or store of its own beyond the
    defaults: board, store and clock are handed in; a firing is claimed in the store before it is done.
    `schedule-tools.ts` mounts the tools (`withPreflight`: the call is checked before the consent gate, may
    answer without a card or force a question). A security boundary: who began the turn
    (`personWords`, `person-turn.ts`, marked `foreign` in `tool-wrap.ts` by any tool call), and what a run may use
    (`toolGrant`: only ever tightens; `toolGrantApproved`, a person's yes to that list, answers only what the
    mode alone would ask - `approval.ts`). A new way text reaches a run must mark the turn `foreign`, one that
    brings earlier turns of the chat `earlier`. A change is made from the record as it is at the moment of
    writing (inside `store.update`). A yes is bound to the card
    (`prepare`'s `shown`, given back as `ScheduleCaller.approved`; it is kept with a parked question,
    `card` in the journal's entries); a learned skill marks the turn
    `earlier` (`activateSkill`, and the run's start); a record about tasks never moves to a page without
    them; a single firing that was cut off waits for the person (`missed`);
    a page without a record's tasks waits a lease, awake, before it takes a lapsed one (`aboutOthers`). A `guard:` test
    and a mutation check per guard: `tests/schedules.test.ts` (the engine), `tests/schedule-runs.test.ts`
    (real runs, both packages). Dart and Rust have no schedules yet.
  - `ask-user.ts` + `ask-user-shared.ts` (`config.askUser`): the `ask_user` tool - the MODEL asks
    the person one closed question with 2-6 options through the host's `onQuestion`. Off without a
    handler (no tool, no prompt note: the golden fixtures pass untouched). `ask-user-shared.ts`
    (pure, no imports: bounds, text cleaning, the answer check, the per-run cap, the timeout, the
    two events, the texts the model reads) is the SAME file as the browser sibling's
    `src/tools/ask-user-shared.ts`, byte for byte - change both (`tests/ask-user-shared.test.ts`
    compares them and tests every guard). The answered event never carries the person's own words.
    A helper asks only through its caller's channel (one count for the tree); a worker or remote
    subagent cannot ask. Under `persistence.journal`, `{ park: true }` parks the turn on a `kind:
    'tool'` item (id = the question's) and the resume's answer is checked by the tool
    (`IJournalToolHooks.answer`). The REPL's numbered question is `cli/ask.ts` (`AGENT_ASK_USER`).
    A consent-like boundary: every guard has a test (`tests/ask-user*.test.ts`) and a mutation check.
  - Scale-out HOOKS (`docs/capabilities.md`, "Running on many workers"): small optional hooks, the host brings the
    broker / store - NO broker code, no runtime dependency here. Without them nothing changes: no
    timer, the models not even wrapped, the golden fixtures untouched (`tests/model-tiers.test.ts`
    also runs the golden requests WITH both hooks on and gets the same wire).
    - Event order (`runner.ts`, both cores, same names): every event of a run is tagged in ONE
      place (`dispatch` in `runAgentLoop`: the run's fixed `runId`, `seq` from 1 per attempt,
      `attempt`), so a subagent envelope emitted from inside the child's run context still
      carries the PARENT's id. `IRunSnapshot.attempt`; a resume runs as `resumeAttemptOf` (+1) and
      records it BEFORE any event (`recordResume`: `onRunResume`, else `onStepComplete`) - NOT
      fail-open, a throw refuses the resume; `resolveResume` refuses an attempt that is not a
      positive integer. `tests/event-order.test.ts` (both packages).
    - A caller's id for a fresh run (`run({ runId })`, both cores, same name): `runIdOf` decides the
      id before anything (the runId rule, a non-string refused; refused with `resumeFromRunId`),
      `assertRunIdFree` refuses an id `loadRun` has a snapshot for, or `journal.load` has entries
      for, under the lease when there is one (read errors propagate). `IAgentRunResult.runId`
      (optional in the type: hand-made results stay valid). Every guard has a test in
      `tests/run-id.test.ts` and a mutation check.
    - `run-lease.ts` (`config.runLease`, Node only: `resolveRunLease` - ttl 1000..2^31-1, owner,
      methods - `holdRunLease` - acquire, renew every ttl/3, lost on false / throw / no answer
      within ttl, `release`, `RunLeaseError`). STRICT: acquired before anything of a run (a resume
      even before `loadRun`); a lost lease aborts the run's signal (combined into the run's own)
      and `callPersistence` writes NOTHING more; one `lease.lost` event; the run rejects with the
      `RunLeaseError`; a lost lease is not released. Helpers and subagents never take one (the
      helper's ctx drops `lease` and its config `runLease`, `subagent.ts` drops `runLease`). Its
      timers have a test seam of their OWN (`Symbol.for('@dudko.dev/agent:run-lease-test-time')`,
      `tests/helpers/lease-time.ts`), never the wait clock's; real timers are unref'd; a child
      process (`tests/fixtures/run-lease-exit.ts`) proves no way out leaves one. Every guard has a
      test in `tests/run-lease.test.ts` and a mutation check.
    - `shared-limits.ts` (`config.sharedLimits`, Node only): one AI SDK middleware
      (`wrapLanguageModel`) around the stage's model, applied AT THE CALL SITE (`stageModel(ctx,
      stage, model)`, `limitedModel` for the pipeline's route call): the planner model serves the
      planner, the replanner and the route call, the synthesizer model the answer and the summaries,
      so the stage is named where the call is made. A new language-model call MUST go through it
      (`tests/shared-limits.test.ts` counts the hook's calls per stage against the endpoint's log).
      The hook in force is the run's (`IRunContext.sharedLimits`: the agent's own, else the run
      above it - an in-process subagent), `call.runId` the ROOT run (`IRunContext.rootRunId`); a
      worker child asks the parent over the worker protocol (`model-call` / `model-call-result` /
      `model-call-end`). A refusal is `ModelCallRefusedError`, never retried (`withRetry` checks
      `isModelCallRefused` in `utils.ts` before anything else) nor escalated (`tiers.ts`); a wait
      counts against the call's own timeout (not the wait clock); a slot given after the call was
      given up gets `afterModelCall(ok: false)`. Media, search grounding and decision models are
      NOT wrapped, deliberately.
    - Remote subagents (`subagent.ts`, `isolation: 'remote'`, `dispatch(task, { signal, emit })`):
      no config crosses (`config` / `tools` / a profile's `config` refused); what comes back is
      untrusted (`remoteSubagentEventOf`: plain object, `type` pattern, size, `REMOTE_SUBAGENT_LIMITS`
      count, nothing after settle; `remoteSubagentUsageOf`: non-negative counts); usage charged
      ONCE from the result (forwarded `usage` events are not charged); a stop aborts `signal` and
      does not wait for the dispatch. Every guard has a test in `tests/subagent-remote.test.ts`.
    - `journal.ts` (`persistence.journal`, Node only; the browser sibling only reserves the names, its
      `docs/design.md` says why): the CALL JOURNAL and PARKING. Every language-model response is
      appended before any tool call it contains runs (`journalMiddleware`, applied by `limitedModel`
      OUTSIDE the sharedLimits middleware, only while a run with a journal is in force: the stream's
      `tool-call` parts are held until the response is on record), every tool result right after the
      tool returns, before the model sees it (`runJournaledToolCall`, from `tool-wrap.ts`). Appends
      are fail-closed (`JournalError`: the run's journal stop aborts it, the runner fails it), and so
      is a journaled ROOT run's `onRunStart` (a run with no snapshot can never be resumed and its id,
      with journal entries, never reused: a throw fails it before its first step, phase 'plan';
      without a journal it stays fail-open). Positions
      are attempt-independent (`<segment>.<n>` - `0` before the loop, the iteration, `f` the answer;
      n counts RECORDED calls only, so a retry shares its failed call's position -, `.t<i>`, `.q<j>`,
      `.m<k>`, `/c<k>/` a run inside a tool call); a tool entry names its response (`parent`), so a
      call is never answered from another branch. On resume the run REPLAYS: a matching model call
      gets the recorded response (no request, no sharedLimits, zero usage - its recorded usage goes to
      the run's total only, drained at the stage's next `usage` event in `runner.ts`), a matching tool
      call the recorded result (counted against maxToolCalls); a mismatch emits ONE
      `journal.diverged` (positions only) and the scope goes live. Built-ins are not recorded (they
      run again); a tool that runs a run inside it (`markJournalRerun`: `spawn_subagent`, in-process
      subagents) runs again and THAT run replays under its own prefix. Parking: `{ park: true }` from
      `onRequest` (the gate in `approval.ts`, `askSkill` too; only from a tool call of the run,
      `journalQuestion`) or `deferResult()` from a tool (also a remote `dispatch`) makes the call
      PENDING (a `pending` entry; the call hands the SDK `PENDING`, which the executor skips); at the
      end of the ROUND (the next model call in that scope, or `journalRoundEnd` when the step's loop
      ends) the scope parks - a nested one marks its call (`childParked`) and its caller's round, the
      root stops (`stopped: park`) and the runner writes the BOUNDARY snapshot (the run at the step's
      start) as `'waiting'` (`onRunPark`, else `onStepComplete`; fail-closed), emits `run.parked`
      and resolves with `result.parked`. A run that FAILS or is STOPPED writes the same boundary
      (`stoppedSnapshot` in `runner.ts`: every `failed` / `cancelled` write of the loop goes
      through it, never `buildSnapshot` directly): with a journal the run at the start of the step
      in flight (`markBoundary`; after the loop, with no step left), so the resume opens the SAME
      segment and replays - a snapshot written from the loop's live state would carry
      `iterations` already incremented, the resume would open the next segment, find nothing
      there and run the step's tools again without a `journal.diverged`. Without a journal the
      live state, corrected by `resumeAt` (a step in flight is not counted, a finished step is
      not run again, after the loop no step is left). `tests/resume-failed.test.ts` (real MCP
      server, the write tool's calls counted), each rule with a mutation check. `answers` are checked in `openJournal` before the attempt
      goes on record (an id not pending is refused; one already answered is ignored); approvals are
      recorded as `answer` entries, tool answers (untrusted: shape, invisible characters,
      `outputSanitizer`, the tool's output cap) as `tool` entries. Item ids hash run, position,
      parent and request: stable across attempts. A round's items are LISTED by journal position
      (`holdItem`, `compareJournalPositions`: the order of the calls), never in the order their
      `pending` appends landed - parallel calls race for that, and a host answers by place. No timers or retries for pending items. OFF
      without the hook: the models are not even wrapped; with it a fresh run's wire is the same
      (`tests/journal.test.ts` compares). Every guard has a test in `tests/journal.test.ts` and a
      mutation check.
    - `examples/scale-out-memory.ts`: in-memory reference implementations (lease map with TTL,
      token bucket + per-run budget), typechecked with the package and exercised by
      `tests/scale-out-example.test.ts`.
  - No `listed` here (the browser sibling's `ConnectedMcp.listed`: every tool a server listed,
    mounted or not, for a host's settings): this package's connector is internal (`connectMcpServers`
    / `IConnectedMcp` are not exported - a host reaches MCP only through `config.mcpServers`), it has
    no MCP Apps (so no tool is ever "for its app only") and no settings UI; a host that wants per-tool
    choices writes `toolApproval.rules` by the exact `server__tool` names `catalog` holds. Add it -
    same name and semantics as the sibling's - when the connector becomes public.
  - `provider.ts` (`resolveStage` / model factory per provider; `resolveStageModel` lets a stage run on
    a ready AI SDK model object, `AgentModel` - top level, `planner` / `synthesizer`, a tier - used as it
    is, no provider package imported: a model id still needs a `providerType`, and a model object is
    refused for a worker subagent by `assertWorkerSafeConfig`; `tests/model-object.test.ts`), `mcp.ts` (stdio + streamable-HTTP
    MCP connections, reconnect, paginated `tools/list`) + `mcp-oauth.ts` (OAuth 2.1 provider,
    file-backed tokens; `registration: 'auto' | 'cimd' | 'dcr'`, the browser sibling's names and
    rules - change both; every rule a test in `tests/mcp-oauth-registration.test.ts`, the same tests
    in both packages, and a mutation check) + `mcp-enterprise-oauth.ts` (enterprise-managed authorization / ID-JAG: token
    exchange at the IdP, then the SDK's `jwt-bearer` grant; non-interactive; client secret or
    `private_key_jwt` signed with `node:crypto`; `transportFetch` turns a refused grant into a short
    `EnterpriseOAuthError` and sends the redacted detail to the log. Security boundary: every
    guard has a test in `tests/mcp-enterprise-oauth.test.ts`, which runs the flow against the test IdP
    of `@dudko.dev/test-servers` (`packages/test-servers`), and a mutation check. `assertionAudience` /
    `assertionType` (per hop) switch the client assertion to the RFC 7523 form; the default is the
    rfc7523bis one, and the token endpoint is only ever read from metadata that matched `expectedIssuer`. The browser package carries a copy:
    change both), `tracing.ts` (OpenTelemetry spans, a no-op without an SDK), `utils.ts`
    (retry / timeout / usage helpers).
  - `mcp-shared.ts` (pure, no imports): how a server's `instructions` become a prompt section
    (`renderMcpInstructions`: third-party preamble, every line quoted with `| `, per-server and
    total caps, invisible characters removed; `markMcpTool` / `collectMcpInstructions`: each MCP
    tool carries its server, so only servers with a mounted tool speak) and how `structuredContent`
    reaches the model (`dropStructuredDuplicates`, `withStructuredContent`, `outputSchemaNote`). A
    COPY of the browser sibling's `src/mcp/shared.ts`, byte for byte: change both
    (`tests/mcp-shared.test.ts` compares them and tests every cap and guard; each needs a mutation
    check). The section goes to the planner and the executor only, and `ctx.mcpInstructions` is
    replaced only between runs (prompt caching). A result that breaks its tool's `outputSchema`
    is passed on with a note, never thrown (`outputSchemaViolation` in `mcp.ts`).
  - MCP Apps (`io.modelcontextprotocol/ui`) are NOT here, deliberately: the browser sibling has
    them (`apps` on its connection, `mcp.app`, `approveAppToolCall`) and its React package draws
    them; this package renders nothing (`docs/capabilities.md`, "MCP Apps: not in this package"). If they are
    added, keep the browser's names, its "off = the recorded wire" test and its guards.
  - `mcp-elicitation.ts` (pure, no imports; `config.onElicitation` / `config.elicitation`): MCP
    elicitation - a server asks the USER for input during a tool call and the host's callback
    answers. The limits, what a request must be before the host sees it (third-party text
    cleaned and capped, the form restricted to the flat subset of the specification, a link only
    https or loopback http), what an answer must be before the server sees it (checked against
    the form, no field that was not asked for), the one function that asks
    (`answerMcpElicitation`: helpers refused unless `elicitation.subagents`, caps per tool call
    and per run, timeout, abort, a failed handler = cancel) and the session that drives a tool
    call in both revisions (`createMcpElicitationSession`: 2025 = the `elicitation/create`
    request handler, calls to that server ONE AT A TIME because the request does not name its
    call, the call's own 60 s clock stopped while a question waits - and the run's clock too,
    `call.pause`, see `wait-clock.ts`; 2026-07-28 = `input_required`
    answered and the same call sent again with `inputResponses` + `requestState`, never after an
    automatic answer). A COPY of the browser sibling's `src/mcp/elicitation.ts`, byte for byte:
    change both (`tests/mcp-elicitation-shared.test.ts` compares them and tests every guard).
    `mcp.ts` only wires it: the session per server (made before the client: the capability is in
    the handshake), `allowInputRequired` per call, the run context (emit, step, run id, the
    helper mark from `state.spawn`, the per-run counter kept on the ROOT run's state). OFF
    without `onElicitation`: no capability, the same `client.request` call as ever -
    `tests/mcp-elicitation.test.ts` compares the wire with
    `tests/fixtures/mcp-wire-without-protocol.json`. A consent boundary: the answer must never
    reach the model's context, an event, a log, a span or a snapshot
    (`tests/mcp-elicitation-integration.test.ts` looks for it in each); every guard has a test
    and needs a mutation check. One test takes over a minute and runs only with
    `MCP_ELICITATION_SLOW=1` (the SDK's 60 s request timeout is out of the way while a question
    waits). The REPL's side is `cli/elicit.ts` (`AGENT_MCP_ELICITATION`; pure but for the `ask`
    it is given; `tests/cli-elicit.test.ts`).
  - `mcp-sampling.ts` (`config.mcpSampling`, a server's `roots`): MCP sampling and roots - a
    server asks the CLIENT's model to write something (`sampling/createMessage`) and which
    folders it works in (`roots/list`). The rules are the browser core's MCP Apps sampling
    (`agent-web/src/mcp/app-sampling.ts`) and the Rust crate's `mcp/sampling.rs`, same numbers
    and codes: the request checked before anyone is asked (`checkMcpSamplingRequest`: no tools,
    user / assistant, caps, `maxTokens` cut, images only with `images: true`), the rate limit
    before the host, the host's `onRequest` (`'approve'` only; a failing handler, the timeout or a
    stop = `-1` denied, nothing sent to the model), the call's and the step's clocks paused while
    it decides (`IMcpServerRequestScope.pauses`), the model alone (no tools, nothing of the run
    added), a model failure by its kind only; roots `file:///` / `file://localhost/` only,
    checked at connect (`checkMcpRoots`). `mcp.ts` wires it: the capabilities only when offered,
    2025 request handlers, and on 2026-07-28 `withOwnAnswers` around the call (the elicitation
    session is a byte copy and does not know these methods: its answers are carried into the
    session's next leg). A consent boundary: every guard has a test in
    `tests/mcp-sampling.test.ts` and a mutation check.
  - The MCP client is the official 2.x SDK, `@modelcontextprotocol/client` (stdio from its
    `/stdio` subpath, the JSON Schema validator from `/validators/ajv` - or `/validators/cf-worker` where
    code generation from strings is forbidden, as in workerd: `newOutputSchemaValidator`, probed once;
    `tests/mcp-output-schema-codegen.test.ts` runs a child under `--disallow-code-generation-from-strings`); `@modelcontextprotocol/sdk`
    1.x is gone from this package (the test servers keep it, for their `legacy` mode).
    The revision is a per-server opt-in, `protocol: 'legacy' | 'auto' | 'modern'` (both config
    shapes; `mcpProtocolMode` / `mcpVersionNegotiation` in `mcp-shared.ts` map it to the SDK's
    `versionNegotiation`: nothing is passed for `'legacy'`, `'auto'`, a pin to 2026-07-28 for
    `'modern'`). Without the field the client is built with the options it always had and the wire
    does not move: `tests/mcp-protocol.test.ts` compares every request (method, headers, body)
    with `tests/fixtures/mcp-wire-without-protocol.json`, RECORDED before the option existed
    (`tests/helpers/mcp-wire.ts`; re-record only after a deliberate change of the 2025 wire). The
    same suite runs each mode against the `legacy` / `dual` / `modern` test servers. On a modern
    connection: `Mcp-Method` / `Mcp-Name` are set by the transport from the message (so
    `client.request` is enough; `Mcp-Param-*` is `callTool`'s own and is not sent), tool list
    changes need `client.listen` (opened at connect when `onToolsChanged` is given, and opened
    again by `mcp-listen.ts` when it ends), `inputRequired.autoFulfill` is off and an `input_required` answer is a `McpToolError`
    unless `onElicitation` is set (then `mcp-elicitation.ts` answers it), a stdio probe runs on a sibling process and is bounded by
    `MCP_STDIO_PROBE_TIMEOUT_MS`. The negotiated revision is in `IConnectedMcp.protocols`. Same
    names and rules in the browser sibling: change both. `mcp.ts` deliberately
    does NOT use the typed verbs: `tools/list` goes page by page through `client.request`
    (`listAllTools`: our page cap and repeated-cursor guard; `client.listTools()` would aggregate,
    throw past its own cap, skip servers without the tools capability and switch on the SDK's
    output check), and `tools/call` through `client.request` too (`client.callTool` throws on a
    result that breaks the `outputSchema` and takes the result with it). A 403 `insufficient_scope`
    never starts an interactive authorization (`onInsufficientScope: 'throw'` for a provider with a
    `redirectUrl`). OAuth guards on this boundary - the `iss` check, the refusal of a callback
    without discovery state, the issuer stamp surviving the store, the scope policy - each have a
    test in `tests/mcp-connect.test.ts` and need a mutation check.
  - `mcp-listen.ts` (pure, no imports): the 2026-07-28 `subscriptions/listen` stream kept open
    (`createMcpListenSupervisor`, used by `listenForToolChanges` in `mcp.ts`). A stream that ends
    while the connection is open - dropped, or closed by the server with its result - is opened
    again with exponential backoff and jitter (`mcpListenRetryDelay`: 1 s doubled up to 60 s, less
    up to half), the count reset only by a stream that stayed up `MCP_LISTEN_STABLE_MS`, given up
    after `MCP_LISTEN_MAX_ATTEMPTS` in a row; final at once on 401 / 403 / 404 / 405 / -32601 /
    -32602 (`mcpListenFinalReason`). Once a stream is back it calls the SAME `onToolsChanged` the
    notice calls (the agent re-lists as after a notice). `close()` stops every listener BEFORE the
    clients close (and so does every failed-connect path). Its timers (`setTimeout`) have a test
    seam of their OWN (`Symbol.for('@dudko.dev/agent:mcp-listen-test-time')`, driven by
    `tests/helpers/listen-time.ts`, the same file in both packages) - never the wait clock's: the
    agent always passes `onToolsChanged`, and a listen timer on that seam made the human-wait
    tests see a run deadline running while a person was asked. A COPY of the browser sibling's
    `src/mcp/listen.ts`, byte for byte: change both (`tests/mcp-listen.test.ts` compares them and
    tests every rule on fakes; `tests/mcp-protocol.test.ts` drives it against the test server's
    `listenFaults` / `dropListenStreams` / `closeListenStreams` on virtual time, and a child
    process, `tests/fixtures/mcp-listen-exit.ts`, proves close leaves no timer). Every rule needs
    a mutation check. No setting, by design (the browser's `docs/design.md` says why).
  - `mcp-sse-reconnect.ts` (pure, no imports): `transport: 'sse'` - a dropped HTTP+SSE stream
    opened again (a new session; the names kept; a call in flight failed and never sent again;
    calls made meanwhile wait at most the connect deadline; `down` after `reconnection.maxRetries`).
    A COPY of the browser sibling's `src/mcp/sse-reconnect.ts`, byte for byte - change both and the
    Dart port (`tests/mcp-sse-reconnect.test.ts` compares them, tests every rule on fakes and the
    wiring against the test server's `sseFaults`). Every rule has a mutation check.
  - `mcp-skills.ts` (pure, no imports; `skills: true` on a server, EXPERIMENTAL - the MCP Skills
    extension `io.modelcontextprotocol/skills`, Beta, written against 2026-07-28): the rules on a
    server's entries (`mcpSkillEntryRefusal`: URI last segment = frontmatter name, the naming
    rules, `"dynamic"` declined unless `{ dynamic: true }`, complete file list inside the skill,
    sha256 digests, the 512-file / 16 MiB limits), the catalog names (`assignMcpSkillNames`: `<server>/<skill>` by the HOST's
    label - no host skill or lesson name can hold a "/", so nothing shadows anything), the caps
    (`selectMcpSkills`, 32 per server / 64 in all; body / file / description caps), the preamble
    (`mcpSkillPreamble`: knowledge, never policy), the file rule (`resolveMcpSkillFile`: only what
    the LOADED entry lists, never a URI / absolute / `..`), the mark that carries a server's
    skills on its tools (`markMcpSkills` / `collectMcpSkillSources`, like the instructions: a
    server with no mounted tool offers none) and one server's catalog over the SDK's
    `SkillsClient` (`createMcpSkillCatalog`: list, `get` one by URI (`skills/get`, kept in
    `source.added`), load SKILL.md, read a file against the held entry - the SDK verifies size,
    digest and frontmatter), a skill by URI (`mcpSkillUriRefusal`: `skill://` only;
    `resolveMcpSkillServer`: the server the model names, never a search; `mcpSkillRoomRefusal`;
    `assignAddedMcpSkillName`) and the person's consent before a skill's text enters the context
    (`McpSkillConsent` `'once-per-skill'` default / `'ask'` / `'never'`, per server `skills:
    { consent }` over `config.mcpSkills.consent`; `decideMcpSkillConsent` / `recordMcpSkillConsent`,
    the grant bound to `mcpSkillGrantKey` - server, URI, every digest; nested skills
    (`mcpSkillEnclosingUri`) never covered by another yes; `mcpSkillConsentView` - the body is
    the model's text exactly), and a directory of a skill (`read_skill_file` on a directory, for
    every kind of skill: `skillDirectoryRef` - root `''` / `.` / `./` / `/`, never a URI, `..`,
    `?`, `#` or `\` -, `skillDirectoryChildren` / `skillDirectoryOf`, `resolveMcpSkillPath` - a
    listed file wins -, `skillDirectoryListing` - `{ name, directory, files, directories, more?,
    notServed?, note? }`, 64 at most). The listing comes from the HELD entry; with `directoryRead`
    declared, the catalog's `readDirectory` (present only then) sends `resources/directory/read` to
    that server for `<root>[/<dir>]` and `compareMcpSkillDirectory` only counts what it lists
    beyond the entry (never named: `mcpSkillDirectoryNote` is counts only) and marks `notServed`;
    a change logs a `warn` and calls `onChanged` (wired to `onToolsChanged`: the deferred
    refresh) once per held entry; a failed read = the entry alone. GENERATED skills
    (`"resources": "dynamic"`) are declined unless the server's `skills: { dynamic: true }`
    (`mcpSkillsSettingOf` returns `dynamic`, refuses a non-boolean by name; NO agent-wide switch):
    then the catalog's `load` reads one into a SNAPSHOT before anyone is asked - SKILL.md through
    the SDK, then with `directoryRead` the tree (`startMcpSkillWalk` / `nextMcpSkillWalkDirectory`
    / `takeMcpSkillWalkListing`: direct children, `inode/directory` inside the root, never twice;
    512 files, 64 directories (`MCP_SKILL_SNAPSHOT_MAX_DIRECTORIES`), depth 8
    (`MCP_SKILL_SNAPSHOT_MAX_DEPTH`)) and every file, bytes counted as read
    (`mcpSkillSnapshotBytesRefusal`: 16 MiB per skill, `MCP_SKILL_SNAPSHOTS_MAX_BYTES` 64 MiB per
    agent, `McpSkillSnapshotMemory`), digests computed here (`mcpSkillSha256`, WebCrypto, or
    `options.digest`), the manifest (`mcpSkillSnapshotEntry`) = the held entry (`loaded.snapshot`);
    `readFile` serves its files from memory, never re-read; past a bound: declined, `warn`, nobody
    asked. The record's `dynamic` marks the catalog line (`mcpSkillTag(server, true)`: "no
    checksums"), the view's `dynamic` / `noFileListing` the request. A COPY of the browser sibling's
    `src/mcp/skills.ts`, byte for byte: change both (`tests/mcp-skills-shared.test.ts` compares
    them and tests every rule). `mcp.ts` wires it (the extension declared only with `skills: true`
    and a mode that may speak 2026-07-28; listed only on a 2026-07-28 connection; a change comes
    as `notifications/resources/list_changed`, on the same listen stream, and goes the
    `onToolsChanged` -> `refreshServer` path); `skills.ts` keeps an MCP skill's state per skill
    object (`createMcpSkills`, `acquireMcpSkill` - read, verify, ASK, then let in -,
    `addMcpSkillByUri`, `prepareMcpSkills`; `isMcpSkillAllowed` per run, `IRunState.mcpSkillConsent`;
    `skillPreamble`; the agent's snapshot memory in each skill's state, given back by
    `releaseMcpSkills` when `syncMcpSkills` drops the objects); the question is `approval.ts`'s `askSkill` (`onRequest`, the request's
    `skill`; the mode and the rules play no part; grants in `mcpSkillGrants`); `agent.ts`
    syncs them into `skills` between runs; the runner reads a planner's pick before activating
    it. While a run (or a run above it) acts on an MCP skill, a tool that runs code
    (`markCodeExecution`: `run_js`) is ALWAYS asked (`decideToolPermission`, source
    `'mcp-skill'`). OFF without `skills: true`: no capability, no request. Security boundary:
    every guard has a test (`tests/mcp-skills*.test.ts`, the second over real sockets against the
    test server's `skills` / `skillFaults`) and a mutation check.
  - `pipeline-engine.ts` + `pipeline.ts` (`createPipeline`: a graph of agents with conditions and
    loops, described in plain JSON). The engine (definition types, `validatePipeline`, the conditions
    with the non-backtracking `matches` matcher, the wave scheduler; pure, no imports) is a COPY of
    the browser sibling's `src/pipeline/engine.ts`, byte for byte: change both, with tests
    (`tests/pipeline-agent.test.ts` compares the two files and the two `tests/pipeline.test.ts`).
    `pipeline.ts` is this package's adapter: a node run by `createAgent`, the route call
    (`generateStructured` on the planner model), `nodeResolver`, and the host's check after a node
    answered (`checkNode` / `checkRetries`, `pipeline.node.checked`: the browser sibling's names
    and rules; the texts live in the engine file). A definition is untrusted input: the
    caps, the `otherwise` rule, the condition input bound and the join deferral each need a test
    and a mutation check, and so does the loop's pass rule: when EVERY waiting node waits for another,
    `passReach` (dominators from the entry; an edge to a node that dominates its source is a loop's
    way back and is left out) decides who starts, before the old "all of them start" - asked only
    then, so a schedule where someone was ready is unchanged. The scheduler is PUBLIC, the same
    names in both cores: `preparePipeline` +
    `runPipelineGraph(plan, runNode, { input, signal?, onEvent?, onAbort? })` (`onAbort` default
    'reject'; createPipeline passes this package's), so a host runs the graph with its own node
    runner; `pickPipelineRoute(node, text, { config, signal?, onEvent? })` is the route call on its
    own (decision model, then the planner model; the router built once per config object), and
    createPipeline is built on exactly these. The engine is a DETERMINISTIC scheduler by contract
    (its header): no clock (`Date`, `performance`), no randomness (`Math.random`, `crypto`), no
    timers, no I/O, no imports, no global the language does not define - `DOMException` /
    `AbortController` only where the runtime has them (`abortError`, `createStopper`: an `Error`
    named AbortError, a stand-in signal). A run depends only on the definition, the input and the
    runner's answers in order. `tests/pipeline-determinism.test.ts` (the same in both packages,
    compared by `pipeline-agent.test.ts`) scans the source and runs the engine in a `node:vm`
    context with only the language's globals, with and without `DOMException` / `AbortController`;
    a new global the engine needs goes into its `LANGUAGE_GLOBALS` only if the language defines it.
    The engine is also the package's `./pipeline-engine` entry (ESM + CJS + d.ts): its JS from a
    tsup block of its own (`splitting: false`: no chunk shared with the main entry), its d.ts from
    the MAIN block's dts build (`dts.entry`) - the dts build of a block with `clean` deletes every
    d.ts in dist when it starts, so a d.ts from another block can vanish. The same determinism test
    resolves the subpath through `exports`, checks the built files import / require nothing (a
    chunk counts) and runs them in the sandbox. Docs: `docs/capabilities.md` ("Running the graph yourself").
    The engine's `revise` hook (a reviser at each wave's boundary, `PipelineNodeOutput.failed`,
    `pipeline.revised`, the skip reason `'removed'`) is additive: without it the engine is what it
    was; the determinism test runs a reviser in the sandbox.
  - `orchestrator.ts` + `orchestrator-shared.ts` (`config.mode: 'orchestrator'` / `'auto'`,
    `config.orchestrator`): the planner ("You are the Orchestrator") writes a GRAPH
    (`GraphPlanSchema`, no `maxItems`), the shared file (pure, no imports; a COPY of the browser
    sibling's `src/agent/orchestrator-shared.ts`, byte for byte - `tests/orchestrator.test.ts`
    compares them and tests every guard) normalizes, checks and converts it, `runPipelineGraph` runs
    it; a node is a helper (`spawn_subagent`'s construction: tools narrowed by name, a budget
    share, never an orchestrator - `mode` is stripped from helpers' configs), a subagent worker runs
    through its tool. One repair, then `orchestrator.fallback` and the plan loop. Visits are trace
    steps and checkpoints (`IRunSnapshot.orchestrator`); a resume answers them in order. Node runs
    are not journaled. `tests/orchestrator-loop.test.ts` over the scripted endpoint. Edits while it
    runs: `createGraphReviser` ("You are the Graph Editor") on the engine's `revise` hook,
    `applyGraphEdit` / `graphEditWidens` in the shared file, a widening or tainted edit through
    the approval gate as `orchestrator.edit`, replayed on resume by wave
    (`tests/orchestrator-edits.test.ts`). `orchestrator-api.ts`: `agent.planGraph` /
    `agent.proposeGraphEdit` for a host that runs the graph itself (the swarm) - a portable
    definition (`portableDefinition`: every node's tools spelled out by the run's narrowing rule),
    nothing applied or approved, `workers: 'tiers'`; the browser sibling reserves the names
    (`tests/orchestrator-api.test.ts`). Privilege
    boundary: every guard has a test and a mutation check.
  - `tiers.ts` (`config.executorTiers` / `config.escalation`, the pure rules: `pickTier` - the
    planner's `complexity`, else `standard`; a missing tier falls back to the nearest configured one,
    the stronger of two; `escalationReasonOf` / `isEscalatableError` - what is a failure a stronger
    model could fix; what the escalated attempt is shown; and the write guard, `IStepWrites`: a
    non-read-only call that already succeeded in an earlier attempt at the step is answered from its
    result by `tool-wrap.ts`, not executed again). The runner's escalation loop is in `runner.ts`,
    the tiered schemas in `planner.ts` / `replanner.ts` (SEPARATE schemas: an agent without tiers
    sends what it always did). Same rules and names as the browser sibling's `src/tiers.ts`: change
    both. OFF without `executorTiers.light` / `.strong`: `tests/model-tiers.test.ts` compares the
    requests with `tests/fixtures/requests-without-tiers.json`, recorded before the feature existed
    (`UPDATE_GOLDEN=1` rewrites it after a deliberate prompt or schema change). Every guard has a
    test there and a mutation check.
  - `decision.ts` (`config.decisionModel` / `config.decision`: a decision model answers a closed
    question with an option and a probability instead of writing text. The interface
    (`IDecisionModel.decide`), the guard `askDecisionModel` - below `confidenceThreshold` (default
    0.8), on an error, a timeout, an answer that is not an option or a confidence that is not a
    probability the ordinary model call runs UNCHANGED - the `decision` event, the usage record
    (`decisionCalls`: a call is not a token) and `decisionModelFromAiSdk`, the adapter over the AI
    SDK's experimental `experimental_decide` (Gemini Decision 1 via `@ai-sdk/google`, TypeSafe's
    Jev via `@ai-sdk/typesafe-ai`). Imports only `ai`; a COPY of the browser sibling's
    `src/decision.ts`, byte for byte: change both (`tests/decision.test.ts` compares them). Asked
    at two points: `decideWithDecisionModel` in `replanner.ts` (continue / finish; `revise` hands
    over to the replanner; not asked when the user's message forced the replan) and
    `pickRouteWithDecisionModel` in `pipeline.ts` (the engine is not involved). NEVER a security
    control: it is not consulted for approval, egress or the sandbox, and a test says so. OFF
    without `decisionModel`: the golden requests of `tests/model-tiers.test.ts` must pass
    untouched. Every guard has a test in `tests/decision.test.ts` and a mutation check; the vendor
    adapter is tested against a local imitation of the documented response, never a real API.
    `decision-provider.ts` (`config.decisionModel` as a SPEC: `providerType` 'google' | 'openai' |
    'openrouter' | 'typesafe' | 'openai-compatible' - the browser sibling's names, plus 'typesafe';
    the key in the spec as in every stage block; `resolveDecisionModel` validates at `createAgent`
    and builds on the first question, one model per spec object; the three use sites call it.
    The request through `createSafeFetch` under `decisionEgressPolicy` - the API's host, scheme
    and port, POST, `maxRedirects: 0`, 1 MB). `decision-logprobs.ts` (pure, no imports: the
    'openai-compatible' adapter - a lettered question, `max_tokens: 1`, `top_logprobs`, the
    letters renormalised over the options; no logprobs = refused once and never asked again) is a
    COPY of the browser sibling's, byte for byte, and so is `tests/helpers/decision-servers.ts`
    (local imitations of every vendor's documented answer): `tests/decision-provider.test.ts`
    compares them and tests every guard; each has a mutation check.
  - `subagent-dynamic.ts` + `subagent-dynamic-shared.ts` (`config.subagents.dynamic`: the
    `spawn_subagent` tool, with which the MODEL starts a helper for a sub-task). A helper is a
    nested `runAgentLoop` over a context DERIVED from the calling run's (`ISpawnScope` in
    `internal.ts`): the caller's tool objects picked by name, the same models, approval controller
    and skills, a share of what is left of its budgets. It is never a new agent built from a
    config - that is what makes "a helper can only have less" hold. The shared file (pure, no
    imports: the settings, the input schema and its validation, narrowing, the budget share, the
    depth / count guards, the texts, `adoptSubagentEvent`) is a COPY of the browser sibling's
    `src/subagent/dynamic-shared.ts`, byte for byte: change both (`tests/subagent-dynamic.test.ts`
    compares them). The tool-call share is enforced in `tool-wrap.ts` (`reserveOn`: a helper's
    call counts on every run above it), the approval label in `approval.ts`. OFF without the
    switch: the same golden fixture as the tiers. Privilege boundary: every guard has a test in
    `tests/subagent-dynamic.test.ts` and a mutation check. In-process only.
  - `wait-clock.ts` (pure, no imports): time limits that do not count the time a PERSON takes. One
    clock per run (`IRunState.clock`, made in `runner.ts`); the executor's step limit
    (`llmTimeoutMs`, `deadlineSignal` in `executor.ts`) and the `timeoutMs` of every subagent the
    run's tool calls start (`subagent.ts`, `subagent-dynamic.ts`) are its deadlines. The approval
    gate (`approval.ts`) and an MCP question (`answerMcpElicitation`, `call.pause`, wired in
    `mcp.ts`) pause it for the wait; it goes on with what it had left - never reset, never
    extended past the wait. The waits' own bounds (`toolApproval.timeoutMs`, `elicitation.timeoutMs`)
    are plain timers, NOT on the clock, and a stop is passed on at once. Both default to 5 minutes;
    `0`, `Infinity` and more than 2^31 - 1 ms are "no bound", resolved before a timer sees them
    (`resolveApprovalTimeout`, the shared file's `timeoutOf`: `setTimeout` fires those after ~1 ms);
    negative / NaN throw at creation; each rule has a test on mocked timers. A subagent tool follows its
    child's events (`followHumanWaits`: `…-requested` → `…-resolved` / `…-answered`, any depth), so
    the caller's clock stops while anything below waits; a worker child is told by `tool-wait`
    messages and a proxied call in flight follows (`followClock`) the calling run's clock. A COPY
    of the browser sibling's `src/wait-clock.ts`, byte for byte: change both
    (`tests/wait-clock.test.ts` compares them and tests the clock on mocked timers;
    `tests/human-wait.test.ts` drives the whole loop). Every guard has a test and a mutation check.
    Without a wait nothing changes: the golden fixtures pass untouched. The loop's tests run the
    limits on VIRTUAL time: `tests/helpers/virtual-time.ts` (the same file in both packages) puts
    a time source under the test seam `TEST_TIME` (a `Symbol.for` key on `globalThis`, read when
    a clock is made; not exported, not an API) and a person's wait is a `tick` while the question
    is open. Never go back to real sleeps against short real limits: the model's and the sockets'
    real latency counted against them and the suite failed under load. `llmTimeoutMs` there is
    large (it is also the planner's REAL bound). A worker THREAD does not share the seam: that
    test, and one more, stay on real timers with relative bounds only.
  - `internal.ts` (`IRunState`: the per-run mutable state shared by the runner, the stages and the tool
    wrappers) + `context.ts` (`runContext`, the AsyncLocalStorage that carries run id, emit and state
    into tools). Neither is public API.
  - `cli/` — the `dd-agent` REPL (`start.ts` entry, `args.ts` flags + `--help`, `config.ts` env →
    `IAgentConfig`, `run.ts` the REPL and its slash commands, `live.ts` what a line typed *while* a
    run goes means, `graph.ts` the graph of agents as text (`AGENT_MODE=orchestrator`, `/graph`; the
    model's ids and labels one line each, control characters dropped - `tests/cli-graph.test.ts`), `questions.ts` the approval / elicitation / skill questions at the prompt -
    `skillApprovalPrompt` says a generated skill's "no checksums" and "SKILL.md alone": one at a
    time, and one the agent stops waiting for - its `signal` aborted - closed with one line, the
    event's own line skipped via `closedAtPrompt`; `tests/cli-questions.test.ts` drives it over a
    real `readline/promises` interface and the real REPL). A new env var / flag / command goes in `args.ts` (help), `config.ts` /
    `run.ts`, `env.example` **and** `docs/cli.md`.
  - `context-store.ts` (`config.memory`, `config.sessionId`, `run({ sessionId })`: the session
    memory; `ContextStore` / `StoredMessage` / `MemoryStore` are the other cores' names). `SessionLog`
    is one run's way to a session: best-effort, and every operation of a (store, session) goes
    through one queue in the process; a compaction re-reads the session and writes only when it
    still begins with what was summarised, keeping what was added since. The stored form is the
    other cores' too: a summary is a `system` message headed `Summary of earlier conversation:`,
    shown to the model as this package's summary turn. No session lock (as in the Rust core).
    A helper and a graph node get neither `memory` nor `sessionId`, and the runner refuses them a
    session (`ctx.spawn`); a `nodeResolver` node has `<sessionId>:<node>`. `store-sqlite/context-store.ts`
    is `PortContextStore`, the Flutter package's twin (same items, same ids). Every rule has a
    test in `tests/context-store.test.ts` and a mutation check.
  - `search/` (the `./search` entry, nothing of it in the main one; imports nothing outside the
    folder): the search of the storage contract (`packages/agent-protocol/storage`, "Search").
    `chunk.ts`, `rank.ts`, `vectors.ts` and `limits.ts` are COPIES of the app's
    (`apps/app/src/knowledge`), byte for byte - change both (`tests/search.test.ts` compares them,
    and nx's test inputs name them). `tokenize.ts` is this package's own: the base rule only
    (`t1-basic`; the app's also uses `Intl.Segmenter`, whose words depend on ICU), compared with the
    app's without its segmenter on random text. `engine.ts` is the app's `engine.ts` without
    storage, worker and snippets, vectors keyed by the text's hash. The contract's three fixtures
    are the test. Exports only in `index.ts`.
  - `store-sqlite/` (the `./store-sqlite` entry, nothing of it in the main one): the storage
    contract (`packages/agent-protocol/storage`) on the built-in `node:sqlite`, Node ≥22.13. The
    SAME file as the Dart backend (`packages/agent-store-sqlite-dart`): `schema.ts` holds its
    version-1 statements word for word (`tests/store-sqlite-schema.test.ts`), the blob directory
    has its layout, `tests/store-sqlite-dart.test.ts` opens one file in both - **a schema step or
    a layout change is made in both, with a new version**, never by editing version 1. `index.ts`
    (exports), `store.ts` (the host's object: promises, the queue of calls waiting for another
    process, notices, the WAL and scrub timers), `core.ts` (opening, the refusals, one
    transaction per call, the rules every operation shares), `ops-*.ts`, `driver.ts` (the only
    place that asks for `node:sqlite`, by `process.getBuiltinModule` - never an `import`), and
    copies of the contract's: `ports.ts` (held to the contract and to the IndexedDB package's copy
    by a test - the Node package takes no dependency on the browser's store,
    `@dudko.dev/agent-store-indexeddb`), `merge.ts` (the reference's chat merge), `args-schema.gen.ts` (GENERATED:
    `node --experimental-strip-types scripts/store-schema.ts`; a test holds it current) and
    `validate.ts`. Rules, each with a test and a mutation check: every write is `BEGIN IMMEDIATE`;
    the connection's busy timeout is 0, always (a taken lock is retried from a timer for
    `busyTimeoutMs`, counted from the call: the event loop is never blocked waiting);
    `secure_delete`, the WAL cut when quiet and at close; a newer schema is refused by a READ-ONLY
    connection before one that can write is opened, and re-checked under every write lock; the
    database, `-wal` and `-shm` are opened by SQLite ALONE, never with `node:fs` (POSIX drops all
    of a process's locks on a file when any descriptor of it is closed: data was lost that way;
    Node 22.13's SQLite shows it, newer ones hide it, so CI runs these tests on both); an opening
    that fails refuses every call until one succeeds; names are well-formed Unicode and integers
    safe (`validate.ts`); TEXT is read as bytes
    (`text()` in `driver.ts`: Node 22 ends a text at its first NUL) - a new SELECT of a TEXT column
    goes through it, and its `ORDER BY` names the table; a blob is durable before its commit and
    judged by its files, not its row.
  - `index.ts` is exports only.
- `tests/` — `node:test` suites, run via `node --experimental-strip-types`
- `dist/` — `tsup` build output (do not edit)

## Test layers

- `tests/*.test.ts` — units plus `integration.test.ts`, which runs the whole
  loop over real sockets against a scripted OpenAI-compatible endpoint, a real
  MCP server and a real authorization server (`@dudko.dev/test-servers`, a private workspace
  package the browser tests share; `tests/helpers/` keeps only what is this package's own, the
  scripted OpenAI endpoint), and
  `features-integration.test.ts`, which drives thinking, limits, compaction,
  skills, approval, tool search and subagents (worker + in-process) the same
  way. No key, ~7s.
- No margin a loaded machine can miss: a model call the test must act during (a line typed into
  the REPL, an abort) is held on a promise (the scripted reply's `after`), not on a `delayMs` the
  action has to beat - a delay is only for a model that is slow by design, against a bound in the
  same process; a sandbox guest whose test is not about its time limit gets an ample one
  (`sandbox-engine.test.ts`: `run`; `runToItsLimit` for the guards that reach it); a wait is
  `until(condition)` with a generous bound, and "nothing happened" is a quiet period AFTER a
  positive signal.
- `tests/live-model.test.ts` — the same loop against a REAL model. Skipped
  unless `AGENT_LIVE_MODEL_URL` points at an OpenAI-compatible endpoint; CI
  starts one via `live-model.yml`. Asserts mechanics only (the loop finished, a
  tool was driven, arguments parsed) — never wording or plan shape, or the
  suite becomes a coin flip nobody trusts.

## Mandatory checks

After **any** change to `.ts` files in `src/` or `tests/`, run:

```bash
pnpm nx run-many -t typecheck format:check build test -p @dudko.dev/agent
```

(or `pnpm run typecheck` etc. inside `packages/agent`).

Do not consider a task done until all four exit cleanly. Run them with the `Bash` tool, do not infer success from "the change looks right".

If dependencies changed, run `pnpm install` at the repo root and ensure it returned 0 before running checks.

## Conventions

- Use `.ts` extensions in relative imports (project relies on `--experimental-strip-types`).
- Zod v4 is used; when passing heterogeneous schemas through a shared array/iterable, type the collection as `z.ZodType` to avoid union-narrowing errors.
- Anthropic's native structured output rejects `maxItems` on arrays — never add `.max()` to Zod arrays that flow into structured output. The guard test in `tests/anthropic-schema-compat.test.ts` enforces this.
- Keep system prompts run-stable (prompt caching): anything that changes per call (history, request, plan, trace) goes in the user prompt. Tests match stages on the role phrases "You are the Planner / Executor / Replanner / Synthesizer" — keep them.
- Tools reach the run through `runContext` (AsyncLocalStorage): emit, current step and the per-run state. Gate logic belongs inside `execute` (see `tool-wrap.ts`), not in the executor's stream loop.
- The public API, config fields, event names and semantics are shared with the browser sibling `@dudko.dev/agent-web`; keep names aligned when changing them.

## Boundaries

- Do not bump the package `version` manually. Versioning is handled by the autoupdate flow / maintainer on release.
- Do not edit `.github/workflows/release.yml` unless explicitly asked — it is the npm-trusted-publisher release pipeline.
- Do not push to `main` directly. Always work on the existing branch you were summoned to.

## When you are working on an autoupdate PR

- Branch will be `chore/autoupdate-<run_id>`.
- Goal: bring `pnpm nx run-many -t typecheck format:check build test` to green.
- Push compatibility fixes onto this branch. Each push re-runs the `CI` workflow automatically once the PR is open.
- If a fix is impossible without changing product behavior, stop and leave a comment explaining what's blocked rather than guessing.

## CI quirks carried over from the standalone repo

The release, live-model, autoupdate and Claude workflows now live at the monorepo root
(`.github/workflows/`, described in the root `CLAUDE.md`). The reasons below still apply; where a
file name or command differs, the root file is right.

This repo follows the unified `autoupdate-with-claude` baseline (same template across siblings). Several workarounds are intentional:
- `autoupdate.yml` uses `GITHUB_TOKEN` and explicitly dispatches `test.yml` (the `CI` workflow) after PR creation, because events created via `GITHUB_TOKEN` don't trigger `pull_request` workflows.
- `autoupdate.yml` dispatches `claude.yml` directly via `workflow_dispatch` instead of relying on an `@claude` PR comment.
- Releases stay wired through `release.yml` (npm Trusted Publisher), which fires via `workflow_run` after a successful CI on `main`. There is no `release-on-version-bump.yml` here — it would conflict with the existing tag/publish chain.
- `release.yml` now `needs:` the `live-model.yml` workflow: a smoke test against a real model (llama.cpp on the runner, no key) gates the publish. It also runs on PRs that touch `package.json` / `package-lock.json`, which is where dependency drift arrives. Deliberately NOT nightly — a 3am failure on yesterday's commit gets ignored, and the question it answers matters at publish time. `LLAMA_IMAGE` / `MODEL_*` are pinned so a rerun downloads nothing and behaves the same; bump them on purpose. `LLAMA_IMAGE` is pinned **by digest**, not by tag: the `server-bNNNN` tags stop at b5350 because the project renamed its tags, so the newest-looking tag was a year-old build that rejects streamed tool calls (`Cannot use tools with stream`) and blocked a release. Resolve `ghcr.io/ggml-org/llama.cpp:server` and paste the digest. A preflight step asserts the server can stream a tool call, so that failure names itself instead of dying inside the agent. 3B is the measured floor — a 1.5B answers from imagination instead of calling the tool (0/3 runs touched it).
- Actions are on their Node 24 majors (`checkout@v7`, `setup-node@v7`, `pnpm/action-setup@v6`, `cache@v6`, `upload-artifact@v7`, …; 2026-11-30). They were held on the Node 20 `@v4` line while the runner image lacked `externals/node24`; GitHub now runs every action on Node 24 and warned that the Node 20 ones are deprecated. A new major is checked for `runs.using: node24` and for the inputs the workflows pass before it is taken.

Do **not** "fix" any of the above by replacing dispatch calls with comment-based mentions.

## The README's diagram

`docs/architecture.svg` is the diagram near the top of the README (the same layout for the four
cores: `packages/agent`, `agent-web`, `agent-dart`, `agent-rust`); `docs/architecture.png` is it
rendered in Chromium at device scale 2 with the Inter font (`page.screenshot` of the SVG at
1200x640). The README shows the PNG by its `raw.githubusercontent.com/.../main/` address, so npm
shows it too (`docs/` is not in the package's `files`), and the site copies it into its
`docs-media/`. A change to what the package is or to what connects to it changes the SVG, and the
PNG is rendered again in the same pull request.
