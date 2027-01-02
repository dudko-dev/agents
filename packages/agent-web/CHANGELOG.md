# Unreleased

### :tada: Enhancements
- **Undo what a background task did**: `createTaskBoard({ agent, undo: true })` and `board.undo(id)` put back workspace files (also what `run_js` writes), lessons, app settings (`host-settings`) and your tools marked `withUndo`, the last change first, and report what was changed since (left as it is), what was put back only in part and what cannot be undone. Only what a task did is taken back: a change that failed is not, and what takes a tool that a rule refuses stays and is reported. While a board keeps versions, `settings.undo` of an app action waits at most 10 seconds for another Undo of it and then rejects with `UndoStillBusyError`. A tool approval request and the `tool.approval-requested` event carry `undoable: true` when the call can be undone. A lesson store of your own may say `removesOnlyWhatItSaved: true`; without it a lesson that was new in a task, or forgotten by it, is not undoable. `createTaskDispatcher({ undo })` adds `task_undo`, which needs the person's own words of the turn (one turn takes back one task unless they ask for several) and obeys the chat's approval mode. Off by default. See [Undoing what a task did](docs/capabilities.md#undoing-what-a-task-did)

### :bug: Fixes
- Task undo: a run that keeps no versions is not held behind a task's write of a file or a lesson, or a way back, that is only waiting for its turn: it goes first
- Task undo: the time an undo and a task go by is the one their write answers with, so the same words written by somebody else right after are not taken for their own
- Task undo: what an undo put back is known by what it holds too, so views of one file system that show their folder as the root do not take one another's files for their own

# 1.15.1 / 2027-01-01

### :bug: Fixes
- **An answer to a spoken request is written for the ear**: a run with `byVoice` is also told that its answer is read aloud - the answer itself first, in a few short sentences, without where the facts came from or how it worked unless that was asked or changes what the person should do, and without lists of sources, links or addresses. A voice no longer reads a paragraph of notes after every answer.

# 1.15.0 / 2027-01-01

### :tada: Enhancements
- **The dispatcher does not start the same work twice**: `createTaskDispatcher({ openTasks })` names the tasks that are not over with; `task_start` then starts nothing while there are any and answers `error: 'open-tasks'` with them, unless the call says `separate: true`. The model decides which of the two it is: it goes on with a task through `task_steer`. The new types are `TaskDispatcherOpenTask` and `TaskDispatcherOpenReport`. See [A dispatcher](docs/capabilities.md#a-dispatcher-a-fast-model-that-manages-the-tasks)

### :bug: Fixes
- The dispatcher's prompt and the descriptions of `task_start` and `task_steer` say that work a task is doing, asked for again, is `task_steer`, not a second task

# 1.14.0 / 2026-12-31

### :tada: Enhancements
- A run can be told that its request was spoken (`byVoice`: the words may be misheard) and how far the person heard the last answer read aloud (`readAloudUpTo`)

# 1.13.0 / 2026-12-31

### :tada: Enhancements
- **A settings form can check a site without a copy of the rules**: `siteEntryProblem`, `siteHeaderNameProblem` and `siteHeaderValueProblem` answer what is wrong with an entry of `egress.siteHeaders` instead of throwing; they are also in the new `@dudko.dev/agent-web/site-headers` entry, which loads no `ai`, `zod` or agent
- **A site's own headers**: `egress.siteHeaders` (off by default) sets up access to one exact host - headers (a value or a function) that the library adds to `web_fetch`'s requests and the model never sees, with an answer that repeats a value masked and no redirect followed; `write: true` permits POST, PUT, PATCH and DELETE to that host, asked as a write with `ToolApprovalRequest.siteWrite` (header names only) and an "Always" for that host's writes alone. Where `web_fetch` can write to no site, a call with another method or a body is refused (`bad-method`: nothing is sent and nobody is asked), with or without `siteHeaders`. See [A site's own headers](docs/capabilities.md#a-sites-own-headers-keys-the-model-never-sees)
- **Asking about a site that is not on the list**: `egress.ask` (off by default) puts a `web_fetch` of a host that is not on the `allow` list to the person instead of refusing it - Once, Always (exactly that host for the agent's life, `egress.onAllowHost` told; the library stores nothing) or No - with `ToolApprovalRequest.site` (`host`, `url`, from the validated URL). See [Asking about a site that is not on the list](docs/capabilities.md#asking-about-a-site-that-is-not-on-the-list)
- **Whose call it is**: `modelRunContextOf(options)` returns `{ runId, rootRunId, sessionId }` of the call a language model middleware, an image / speech / transcription model, a decision model, a `search.engine` or the built-in search's `fetch` is serving, so a host with several runs on one model tells each run its own failures. A helper's call names the run that started the helper as `rootRunId`. The ids are kept on the call's options under a symbol and are not part of any request
- **Background tasks**: `createTaskBoard({ agent })` runs goals as background tasks - `start`, `list`, `get`, `send`, `stop`, `stopSubagent`, `wait`, `outcome`, `actions` (the calls a task made, kept after a stop) - with at most `maxConcurrent` (3) at once and one budget (`limits`, changed by `setLimits` while tasks go) shared by all of them (`budget.exceeded` with `scope: 'tasks'`). Each task has a `progress` and a `summary` made from the run's events without a model call, in which nothing a tool, a page or an MCP server returned can appear. See [Background tasks](docs/capabilities.md#background-tasks-a-board-of-runs)
- **A dispatcher for background tasks**: `createTaskDispatcher({ board, tools })` gives a fast model that talks to the person (a realtime voice, a small chat model) five tools - `task_start`, `task_status`, `task_steer`, `task_stop`, `task_result` - as plain function declarations with one `execute`, and a prompt for it. A task that ended with failures that still stand is never reported as a plain "Finished"; a call that failed and then worked with the same arguments, one the person refused and one that never ran are counted apart (`TaskAction.failure`, `progress.dropped`). The prompt tells the model to act only when it is addressed (`agentName`), a task's text comes marked as data, and no tool can approve anything. `subscribe` tells when a task finished, failed, was stopped or needs the person. See [A dispatcher](docs/capabilities.md#a-dispatcher-a-fast-model-that-manages-the-tasks)
- **A message can reach the graph's nodes at work**: `orchestrator.steerNodes: true` (off by default) lets the running nodes of the Orchestrator mode read `control.send` at their next tool-calling round, not only at the end of the wave. A node is told to change only its own task and start no new work; the graph editor is told which nodes read it and which tools that change something they called since. That is an instruction, not a guarantee: a small model may still act on the message in several nodes
- **Change to events, with or without a task board**: `step.tool-call` / `step.tool-result` carry `callId`, the id the tool was called with (not in the prompted tool mode). A host that compares or stores these events whole sees one more field
- **One closed question outside a run**: `agent.decide({ question, options, context })` returns one of the options' ids, or `undefined` when there is no clear answer (never a throw). The decision model first, else a small model call; counted in `usage`
- **The agent can set up its own app, with consent every time**: `createHostSettings` of the new `@dudko.dev/agent-web/host-settings` entry turns a host's declared settings and actions into `get_app_settings`, `set_app_setting` and `run_app_action`. Every change is asked whatever the approval mode, a rule or "always allow" say, with a card built from the host's data (`ToolApprovalRequest.change`, also on the `tool.approval-requested` event); a refusal is an ordinary result and is not asked again in the run; helpers, subagents and WebMCP do not get the tools. `HostSettings.changeOf` / `changeState` / `undo` serve the "Undo" under an answer. A host that does not import it gets no tool, no prompt text and nothing in its requests
- `findSecret` (does a text look like it holds a credential) is in `@dudko.dev/agent-web/secrets` too, without the agent
- **The mode and the run a tool acts for**: `ToolRunContext.approvalMode(readOnly)` is the approval mode of the run that called the tool (for a tool that decides by it inside, with several runs at once), and `egress.onAllowHost(host, { sessionId, runId })` says which run asked for the site
- **Schedules**: `createSchedules({ board, tools })` in the config's `schedules` gives the model `schedule_set`, `schedule_list` and `schedule_cancel`: a report on the background tasks (no model call) or a new run, once, repeating or when a task finishes or waits, while the app is open. Off by default. They work only in a run started with the person's own words (`personWords`); a run's tools are stated when it is set and held to at every call; what was missed is told once and never made up for by itself. `createTaskDispatcher` takes them as `schedules`. See [Schedules](docs/capabilities.md#schedules-reports-and-runs-at-a-time)
- **`toolGrant`** (run option): the tools a run may use without the person. Any other call waits for them in every approval mode, with `beyondGrant: true` on the request and on `tool.approval-requested`. It only narrows, holds for the run's helpers and is kept for a resume; no consent question of a run with one has a time limit. `toolGrantApproved: true` says the person saw that list and said yes: the approval mode's own question is then not asked for those tools (rules, `read-only`, a change of the app, a server's skill, a question about a site and a write with a site's key still hold; not kept for a resume)
- A task of a board may have a budget of its own: `limits` of `board.start`

### :bug: Fixes
- **`limits.whenThinking: 'ceiling'` asks for at most half the context window**, as the Node package does, so that a server with a small window does not refuse the request
- **Task board**: a failed call is not told as made good (`recovered`) by a call whose arguments JSON cannot tell from its own (a `Set`, a `Map`, a function, NaN): it stands, as `retried`. An answer belongs to the call with its id and its name
- **Task board**: a site the person kept `web_fetch` from (`egress.ask`) counts as refused by the person, with the run's later calls for it, and is no longer told as a failed lookup
- **A message sent to a graph's run is no longer lost with the graph editor's call.** In the Orchestrator mode `message.delivered` came before the editor was asked: a stop during its call, a stop while its edit waited for approval, or a failed call lost the message, and a resume did not ask again. The message is now delivered once the editor's decision about it is on record and the checkpoint is written; until then it is pending, and comes back in `undelivered` (a task's too) when the run is stopped. An editor whose call failed is asked at the end of the next wave; after two failures in a row a message alone does not make it asked again. A checkpoint of the running graph keeps the pending messages (`OrchestratorSnapshot.queued`), and a resume after a crash queues them again. With `'message'` out of `reviseOn`, or no edits left, the message is delivered with the answer (`at: 'final'`, no longer `'step'`), or is in `undelivered` when no answer is written. With `orchestrator.steerNodes: true` the order is as it was: the message is taken, and said to be delivered, before the editor is asked
- "No edits left" (`orchestrator.maxEdits`) is logged once a run, not at every wave
- **Compaction works with a model that thinks.** The summary call had a small output cap that the reasoning counts against (OpenAI, Gemini), so the summary came back empty, the transcript was left as it was with nothing said, and the same paid call was made again before every step and every run. The call now asks for no thinking where the provider takes that, a model that reasons gets no default cap, and an empty or failed summary is asked for once more. Without a summary what the run sends is shortened without a model, the text says so and `context.compacted` carries `fallback: true`; the stored transcript stays whole and the next run tries the summary again. A run asks a failing summary model once. `agent.compact()` without a summary returns `compacted: false`. `limits.perCall.compaction: 0` now means no cap (the call was sent a cap of 0, which no model accepts, so nothing was ever compacted)
- **Compaction leaves room for the answer.** The automatic threshold counted the prompt alone, so a long answer or deep thinking could overflow a small window it called fine. The threshold is now lower where the next answer (the stages' output cap, plus thinking when on) would not fit, keeping at most half the window, and is acted on only where folding can get under it; an explicit `thresholdTokens` is unchanged. `agent.compactionThresholdTokens` and `compactionThresholdTokens(config, contextWindowTokens?)` give the number
- A name or path in the record of a turn (`[done: ...]`) loses every invisible character, the variation selectors and tags outside the BMP too

# 1.12.0 / 2026-12-27

### :tada: Enhancements
- **`limits.whenThinking: 'ceiling'`**: a stage that thinks and has no `limits.perCall` cap of its own is sent that stage's largest default cap instead of no limit. It is for a server whose own default is small (some answer 256 tokens when asked for no limit), which cuts a thinking model off mid-answer. The default, `'provider'`, sends no limit, as before. The cut-off notice names the setting, and `runErrorOf` reads it, as it now reads the executor's cut-off messages

### :bug: Fixes
- **A thinking model on a server that returns its reasoning as text is given room to answer.** Such a server counts no reasoning tokens, so the default cap stayed on. A call now counts as reasoning when reasoning text came back or the answer came back empty, too, and one the default cap cut off is made again without it. An executor step cut off before it wrote a word or called a tool is made once more without the cap (a `retry` event of phase `'execute'`); when every step of a run was cut off with nothing said, the run fails with the cap notice instead of answering "Step produced no output"
- **A refused model call is the run's error, not its answer.** When every step ended in its model's error and called no tool, the run ends with that error (an `error` event of phase `'run'`, no `final` event) instead of answering with the error quoted as if the assistant had said it, and the error is not kept in memory as something the agent said. When the answering stage writes an answer of its own, that answer stands

# 1.11.1 / 2026-12-26

### :tada: Enhancements
- Updated dependencies: ai

# 1.11.0 / 2026-12-25

### :bug: Fixes
- **Two token refreshes at once no longer sign the user out of an MCP server.** With an authorization server that rotates refresh tokens, two tool calls, two connectors or two tabs that met an expired token each sent the same refresh token: the second was refused, and the tokens the first had saved were deleted. Refreshes of one server's tokens now take turns (in the tab, and across tabs with Web Locks), the one that waited uses the new tokens, and a refused refresh deletes tokens only while they are still the ones refused. An authorization that waits for the person holds no turn; a refresh that does not answer gives its turn up after 30 s
- `web_fetch` / `htmlToText`: a page with "İ" (U+0130) is no longer garbled from that letter on, and `&constructor;` stays text
- `fs_read` and the sandbox's `fs.readFile` read a text file stored as base64 as UTF-8 (non-ASCII text came out garbled)
- A helper stopped while it waited for a free slot no longer counts against `maxChildren`
- `VirtualFileSystem.list` (so `fs_list`, `clear` and the sandbox's file listing) held the content of every file of the namespace at once with the default IndexedDB store. `IndexedDBVfsStore` now has `infos`: it goes through the records one at a time and keeps all but their contents. Nothing stored changes, and a subclass with its own `all` is still asked through it
- A step that failed for good (an error past its retries, the step time limit) listed no tool calls, so the replanner could plan a write that had already happened again, or the answer said nothing was done. The blocked step now keeps its calls and says which writes were made and which had no result; if the replanner revises the plan, the first step of the new one gets the result of an identical write from the record instead of running it again

# 1.10.0 / 2026-12-25

### :tada: Enhancements
- `version` is an option of every opener of the shared IndexedDB database: `openAgentWebDB({ dbName, version })`, `version` on `IndexedDBVault`, `VaultCredentialStore`, `VaultOAuthStorage`, `IndexedDBStore`, `IndexedDBRunStore` and `VirtualFileSystem`, and `getOrCreateVaultKey(dbName, { version })`. A host that moves its data out of the database sets one above the package's own (3), so that a copy of the package that still opens at 3 gets `VersionError` and cannot write what the host no longer keeps there. The stores are the same at every version (an upgrade only adds what is missing). The version a page asks for is the page's version of that database until it is reloaded, so the order of its openers does not matter: the ones that name none use it too (also after the database was deleted), a connection opened without one is closed - after the package's operations on it - and the database opened again, and a second, different, version is refused. A version the database is already above fails with `VersionError`, and a version that did not open is not remembered. Without a version nothing changes: the database is opened at 3, and a database above it is refused (`VersionError`), so a copy of the package that knows nothing of a newer database is shut out of it. A host that uses `version` names it on its first open (and in every worker): an opener that names none and runs before that is refused too. A version that is not a whole number of at least 3 is a `RangeError`
- `onBlocked`, an option wherever `version` is one: called when the upgrade an open needs is held back by a connection that does not close on `versionchange` (the calls wait, and go on once it closes), so a page can ask for the other windows to be closed
- `VfsStore`, `MemoryVfsStore` and `IndexedDBVfsStore`: where a `VirtualFileSystem` keeps its files, as a seam - `new VirtualFileSystem({ store })` takes any object with `get` / `put` / `delete` / `all` over the key `<namespace>:<path>` (and, optionally, `infos`: `all` without the contents, which `list` asks when it is there), in place of IndexedDB (`dbName`, `version`) or memory (`memory`). A store that sets `dbName` is the one the other tabs share: the file system sends its `files` change notices under that name. `store` together with `memory`, `dbName`, `version` or `onBlocked` is a `TypeError` (`memory: false` is not one of them). The two shipped stores are what the file system used inside, now exported
- Updated dependencies: ai

# 1.9.1 / 2026-12-18

### :memo: Documentation
- README: a picture of the package at work, links to the live demo, the apps and the docs pages on agent.dudko.dev.

### :bug: Fixes
- MCP skills in a graph's node (mode `'orchestrator'`) or a helper the model started are judged on the RUN's scope - the servers the run has and the person's consent - not on the tools the node or helper was given: one with none of a server's tools can now load that server's skill (asked in its own run, as before), and by URI from any server the run has. Loading one mounts none of the server's tools; a server the run does not have, or a skill the person refused, stays refused. It was refused before (`no one can be asked`) though the run had the server (`SpawnSeed.mcpSkillSources`, internal)

# 1.9.0 / 2026-12-17

### :tada: Enhancements
- Speech and transcription on an OpenAI-compatible server: a speech / transcription spec with `providerType: 'openai-compatible'` (its `baseURL` required) is built from `@ai-sdk/openai` pointed there - `/audio/speech`, `/audio/transcriptions`, named `openai-compatible.speech` / `.transcription`, the key from `credentialRef` in `Authorization` only; without one no `Authorization` header is sent. It was refused before: `@ai-sdk/openai-compatible` has no such models

# 1.8.1 / 2026-12-12

### :tada: Enhancements
- Updated dependencies: ai

# 1.8.0 / 2026-12-10

### :tada: Enhancements
- `run(input, { thinking })`: a run's own thinking level, in place of the config's top-level `thinking` for that run (a stage with its own `stageThinking` entry keeps it; helpers and dynamic subagents inherit the run's level) (#432)
- `'max'` is a thinking level (`ThinkingLevel`), the AI SDK's highest portable level (#432)
- A pipeline node's route call thinks at the node's level, as the Node core already did (#430)

# 1.7.0 / 2026-12-10

### :tada: Enhancements
- MCP over HTTP+SSE (`transport: 'sse'`): a dropped stream reconnects by itself with the `reconnection` backoff (1 s, x1.5, at most 30 s, 5 retries) - a new stream is a new session, re-initialized and listed again with the mounted names kept (`onToolsChanged` when the listing differs); calls in flight when it dropped fail with `McpSseUnavailableError` (`dropped`) and are never sent again, calls made while it reconnects wait up to the connect deadline (`reconnecting`), after the retries every call fails with `down`; a manual reconnect still works (#418)

# 1.6.0 / 2026-12-09

### :tada: Enhancements
- Orchestrator: a review loop ends in its builder - on a reviewer's last visit (or with its way back closed) the route back becomes its way on, with the reason recorded (`lastPassRoute`), and the reviewer is told to approve and list what is open; the planner makes one node per item when the request names the count (parallel work, not one node in turn); the answer after a failed graph names the node, its visit, why, and the nodes that never ran (#389)

### :bug: Fixes
- Orchestrator: a visit fails only on a one-sentence `[BLOCKER]` - an answer cut by the output cap, or a `[BLOCKER]` after an answer of substance, is handed on with a note; a failed visit that ends the run at a pause emits `pipeline.node.failed` (#389)

# 1.5.0 / 2026-12-08

### :tada: Enhancements
- An answer that selects work leads to that work in the same run: after a step in which the person answered `ask_user` (a pick or their own words), the replanner is consulted, the plan's last step included, and told the answer may select work not done yet. Event `replan.decision` carries `cause: 'user-answer'`; the browser core's `replan.decision` gains `cause` (`'llm-decision' | 'user-message' | 'user-answer' | 'decision-model'`, type `ReplanCause`) as the Node core has it, `byUser` kept (#366)
- `compaction.model`: the model that writes the history and step-log summaries and `agent.compact()` (default: the synthesizer's model) (#367)

# 1.4.0 / 2026-12-08

### :tada: Enhancements
- Decision models beyond Google: `config.decisionModel` specs for OpenAI's Decisions API, Jev through OpenRouter, and your own OpenAI-compatible server through token logprobs (lettered choice, probabilities renormalised over the options); each call under its own egress policy (exact host, POST, no redirect) (#359)
- The answering stage is told when nothing was done in the run ("NOTHING WAS DONE IN THIS RUN"), so an answer cannot claim work that no tool did (#362)
- `runErrorOf(errorOrText)`: the core's own run errors read back from a chat's text - context window (model and sizes), `no-plan` / `no-answer`, whether the output was cut, the cap and the window (#356)
- "NO FILE WAS WRITTEN" told to the answering stage when file-write tools were mounted and none wrote; a plan with no steps says no tool ran (#362)

### :bug: Bug Fixes
- An unterminated `<think>` / `<thinking>` block (cut off by the output cap) is dropped instead of becoming the whole answer (#362)

# 1.3.0 / 2026-12-07

### :tada: Enhancements
- `agent.chooseMode({ input, history? })`: the choice `mode: 'auto'` makes - a plan or an orchestrated graph - as a call of its own for a host that runs the stages itself (the swarms' `SESSION_MODE=auto`). Returns `{ mode, planning, reason, by, usage, events }`: `by` says whether `config.decisionModel` answered, the triage model call did, or every way failed and it fell back to `'plan'`; its usage counts in `agent.usage`. The agent's own `'auto'` goes through the same function; types `IChooseModeOptions`, `IModeChoice` (#334)

# 1.2.0 / 2026-12-06

### :tada: Enhancements
- Orchestrator mode: `mode: 'orchestrator' | 'auto' | 'plan'` (default `'plan'`; `run(goal, { mode })` for one run) and `config.orchestrator` (`maxNodes`, `maxEdits`, `reviseOn`, ...): the planner lays the work out as a GRAPH of agents over the agent's own workers, tools, MCP servers and skills - nodes with tools narrowed by name, parallel branches, review loops - and the pipeline engine runs it; `'auto'` lets the triage pick one direct step, a plan or a graph; a graph that cannot be laid out after one repair falls back to the plan loop. Events `orchestrator.graph`, `orchestrator.fallback`; visits are trace steps and checkpoints, and a resume replays them (`RunSnapshot.orchestrator`). Exports `GraphPlanSchema`, `GraphNodeSchema`, `GraphEdgeSchema`, `GraphEditSchema`, `ORCHESTRATOR_DEFAULTS`, `ORCHESTRATOR_CEILINGS`, `normalizeGraph`, `checkOrchestratorGraph`, `graphToPipeline`, `graphAsPlan`, `renderOrchestratorCatalog`, `resolveAgentMode`, `resolveOrchestrator`, `TRIAGE_GRAPH_OPTIONS` and the graph types (#297)
- The graph editor: at a pause between waves (a failed visit, a review sent back, a person's message - `orchestrator.reviseOn`) it may keep, finish or edit the rest of the graph; a node that has run is frozen, an edit is checked like a planned graph, one that widens what runs or follows untrusted input goes through the run's approval; at most `maxEdits` per run. Event `orchestrator.edit`; `applyGraphEdit`, `graphDiff`, `renderGraphDiff`, `graphEditWidens` (#305)
- Pipelines: the engine's `revise` hook at each wave's boundary (`PipelineReviser`, `PipelineRevisionView`, `PipelineRevision`): event `pipeline.revised`, a skip reason `'removed'`, a trace entry `'revised'`, a node's output may carry `failed`; without the hook nothing changes (#305)
- `reasonsByDefault` (exported): the model families that think when `thinking` is omitted (Claude 5+, the o-series, GPT-5, gpt-oss, Gemini 2.5 Pro / Flash and 3+, DeepSeek reasoner, Grok 3 Mini / 4, QwQ); a stage on such a model gets no default output cap from its first call (#307)

### :bug: Bug Fixes
- A stage on a model that reasons by default (Claude Haiku 5.5 with `thinking` omitted) was cut off by its default output cap and made again without it - one wasted planner call per agent, so per pipeline node; a cap the host set, and a stage whose `thinking` the config sets (`'none'` included), are unchanged (#307)
- Docs: the config table matches the code (`toolSearchThreshold`, `compaction.summaryMaxTokens`), the missing `pipeline.node.checked` event row, no pre-1.0 version notes (#300, #304)

# 1.1.0 / 2026-12-06

### :tada: Enhancements
- Pipelines: each visit carries `maxVisits` and `closedRoutes` (routes whose targets have no visit left), rendered for the node and for its route call (`renderPipelineVisitLimits`, type `PipelineClosedRoute`); the route call takes a verdict the node stated on its last visit as the route instead of judging the answer again (#288)
- Context clearing backs off: a call made again for a result it cleared raises the trigger by that result's size, up to three times; the last round's tool results, which the model has not seen yet, are never cleared (#288)
- The step log's cut of a long tool result says it is the log's cut, so a checker no longer reports a complete file as cut off (#288)

### :bug: Bug Fixes
- `load_skill` lists a host's skill or a lesson of more than 64 files by its top level - `{ name, content, files, directories, more?, note }`, the root's files and its directories, each listed by `read_skill_file` - instead of every path: the listing stays in every later call of the step, and a documentation skill of a few hundred sections put thousands of tokens into each; up to 64 files nothing changes (#279)
- Docs: "The stages' prompts: what you can change" (`systemPrompt`, `prompts`, `defaultPrompts`) (#279); the React package's `<DeviceModels>` / `<dd-device-models>` named under the local models (#284)

# 1.0.1 / 2026-12-05

### :tada: Enhancements
- Updated dependencies: ai

# 1.0.0 / 2026-12-04

### :tada: Enhancements
- The first stable version: the public API as it was, from here under semantic versioning
- `planning: 'auto'` (and `run(goal, { planning: 'auto' })`): a short triage call before the run decides whether the request needs the planner or runs on one direct step - answered by `decisionModel` when there is one (`decision.triage`), else by a language model (the light tier, else the planner's model; an object where the model has structured output, one word where it has not); nobody could decide = planned; event `triage.decided`, decision point `'triage'`, exports `TRIAGE_OPTIONS` / `triageQuestion` / `Triage`. `synthesize: 'auto'`: the answering call is skipped only for a run that was one direct step that said something
- `planning: false` (and `run(goal, { planning })` for one run): no planner call - the run starts at once on one step that is the whole goal, with every tool, asked for the answer itself; `plan.created` still fires with that one `direct` step (question answering over a knowledge base, RAG, a chat bot with a few tools). A custom `prompts.executor` gets `direct` and `history`

# 0.0.60 / 2026-12-02

### :tada: Enhancements
- Pipelines: pause between steps and resume with a note (`beforeNode`, `createPipelineControl`, `PIPELINE_NOTE_MAX_CHARS`, `withPipelineNote`), and a message to the step at work
- MCP over the deprecated HTTP+SSE transport (`transport: 'sse'`, `mcpHttpTransportOf`); the SSE transport takes the enterprise fetch
- `fs_write` with `append`, appends to one file in order (no lost part)

### :bug: Bug Fixes
- A step the output cap cut off is blocked and replanned (`CUT_STEP_NOTE`), not a quiet success; the note says it may not have run

# 0.0.59 / 2026-12-02

### :bug: Bug Fixes
- Anthropic with thinking: signed reasoning no longer breaks the tool loop with "Invalid signature in thinking block" after the loop's own edits (stale tool results stubbed, pictures dropped, `find_tools`): reasoning after the first edited message is dropped, and with `budgetTokens` a step's history stays append-only (#260)

# 0.0.58 / 2026-12-01

### :tada: Enhancements
- `web_fetch`: a page is read in one linear pass (unclosed `<title>`, `<!--`, `<script>` or tags never rescan it) (#249)
- `<think>` stripping, the history's runner marks, skill frontmatter, pipeline route labels, trailing `/` and `=` trimming: linear on any text (#249)

# 0.0.57 / 2026-12-01

### :tada: Enhancements
- `agentRun.approve(toolName, input, readOnly, summarize?)`: a tool that asks inside (with what it really targets) gives the card its words, as `withApprovalSummary` does for a whole tool (#227)
- Stale tool results: a picture or file in the conversation counts as ~1 600 tokens for the clearer, never its bytes as text - one screenshot no longer looked like 200k tokens and cleared the context every round (#227)

# 0.0.56 / 2026-12-01

### :tada: Enhancements
- `withApprovalSummary(tool, (input) => string)`: a tool attaches its own plain-text summary to its approval request (`summary` on the request and on the `tool.approval-requested` event, with the call id), cleaned and capped - a consent card reads "Edit src/config.ts: +1 -1 lines" instead of the raw input (#226)

# 0.0.55 / 2026-12-01

### :tada: Enhancements
- Optional page context: `run(goal, { context })` and `RunControl.send(text, { context })` take a flat `{ key: string | number | boolean | null }` of what the user is looking at; it reaches the planner, executor, replanner and synthesizer in the USER prompt only, fenced and every line quoted as data (never instructions, never a policy input: approval, egress and tools ignore it), capped and cleaned (`config.pageContext`: `maxChars`, `include`, `exclude`), only the latest shown; memory keeps one `(page: …)` line, events carry the keys only. Off = the requests exactly as before. Exports `cleanPageContext`, `renderPageContext`, `pageContextKeys`, `pageContextNote`, `withPageContextNote`, the `PAGE_CONTEXT_*` bounds and the `PageContext*` / `RunControlSendOptions` types (#222)
- Docs: `docs/providers.md` "Your own model" - a local OpenAI-compatible server (with or without a key, CORS), any AI SDK provider, a provider of your own (#220)

# 0.0.54 / 2026-11-30

### :tada: Enhancements
- No source maps in the package or in the standalone `dist/agent-web.js`, and no `agent-web-<version>.min.js.map` release asset: they were most of the unpacked size (13.9 MB -> 3.8 MB) and nothing reads them at run time (#199)
- Docs: the README introduces the whole family - a table of the eight packages with their pages on agent.dudko.dev - and its header links this package's docs page (#200). The install line is `npm install @dudko.dev/agent-web`: `ai`, `zod` and `idb` are its dependencies (add `zod` to your own package only when your code imports it). Two bullets of the docs list no longer repeat their own text; `docs/security.md` points at `@dudko.dev/agent-web-ui` for the frame's security core

# 0.0.53 / 2026-11-30

### :tada: Enhancements
- **Behaviour change:** one decision order for every tool call - the model's, a helper's and an MCP App's (`agent.approveAppToolCall`): the most specific rule (`'deny'` refuses, `'ask'` asks every time, `'allow'` runs), then the mode refusing the call (`'read-only'`, a tool that may write), then a remembered "always allow", then the mode's default. Before, a remembered "always allow" came first for the model's calls - it beat a `'deny'` rule, an `'ask'` rule and `'read-only'` - and an app's grant answered an `'ask'` rule. A request an `'ask'` rule asked carries `rule` (the rule's name or pattern) on `ToolApprovalRequest` and on the `tool.approval-requested` event, so a UI need not offer "Always allow" there. `decideToolPermission` decides in this order; the Node package decides in the same one (#174)
- **Behaviour change:** an MCP App's calls follow the agent's mode as it is: under `'autopilot'` `agent.approveAppToolCall` asks nothing, an app's writes and destructive tools included (before, an app's write still asked under autopilot); a rule still wins (`'ask'` asks, `'deny'` refuses) - the way to keep one tool gated under every mode. "Always allow" given to an app is that app's: kept under `appGrantKey(call)` - the server's identity on its connection (`McpAppTool.serverId`, passed as `AppToolCallRequest.serverId`: opaque, never the address, new for every connection, so a server removed and another added under the same name inherits nothing), the tool and the app's resource - in `options.remembered` when the host passes a `Set` (`approveAppToolCall(call, onEvent?, signal?, options?)`: the grant then outlives the agent), else in a set of the agent's; it is decided after the rules and `'read-only'`, in the order above. New exports: `appGrantKey`, type `AppToolCallOptions` (#179)
- `ConnectedMcp.listed` (`./mcp`, type `McpListedTool`): every tool each server listed, mounted or not (for its app only, or skipped for its name), for a host's settings - the key the consent rules match, `mounted`, `title`, `readOnly`, `destructive` (MCP's reading of `destructiveHint`: true for a tool that is not read-only unless the server says `false`), the app it declares and `appCallable`. Rewritten in place by `refreshServer`, like `catalog`; it changes nothing of what is mounted or sent (#174)
- Docs only (`docs/security.md`, on the site): the React package's MCP App frame carries `'wasm-unsafe-eval'` (WebAssembly compiles; a module calls only what the app's script hands it, the network is still `connect-src`) and never `'unsafe-eval'` (#165)

### :bug: Bug Fixes
- MCP: a key is one tool's. A tool that is not mounted (for its app only, or skipped) gets its key after the mounted ones, so one whose name sanitizes to a mounted tool's (`flights.refresh` beside `flights_refresh`) is `wx__flights_refresh_2` - before, the two shared a key, and a rule or an app's grant for one decided the other. No two tools of a connection share a key, mounted or not, and the mounted names are what they were; `McpAppTool.key` and `ConnectedMcp.listed` carry it (#174)

# 0.0.52 / 2026-11-29

### :tada: Enhancements
- The model sees the picture it generated: `media.viewGenerated` (the same name and rules as the Node package). After a successful `generate_image`, an executor model that reads pictures gets the picture itself as an image part of that call's tool result, in its next request only; from the request after it the picture is taken out again and a line says it was shown. The picture is never in the tool's output, an event, the result, a checkpoint or memory. Only for an adapter that sends a tool result's image as an image (Gemini, Claude, OpenAI's Responses API, xAI, DeepSeek); Chat Completions and OpenAI-compatible endpoints never get one. Default: on where the executor's model reads pictures. Bounded at 1568 px / 3.75 MiB (a larger picture goes as `fitReference`'s copy, or not at all): about 1,100-1,600 input tokens once (#151)

# 0.0.51 / 2026-11-29

### :tada: Enhancements
- What a turn did: memory keeps the runner's record with the answer (`[done: …]`: each tool by name, how its calls ended, file paths, media and generate_image's references used / NOT used, a helper's role, ask_user answered or not - never the words), so a later turn reads what was done, not only what was said; a stopped or failed run keeps what it did before it ended. The next planner reads it after the history clip, with one fixed sentence in the user prompt; compaction keeps the records. `result.actionRecord`; exports `withActionRecord`, `actionRecordOf`, `neutralizeActionRecords`, `ACTION_RECORD_NOTE`, `ACTION_RECORD_MAX_CHARS` (#144, #147)
- An oversized reference picture for `generate_image` can be made smaller instead of refused: `media.fitReference` (the same names and rules as the Node package). `fitReferenceImage` (createImageBitmap + OffscreenCanvas: PNG kept when it fits, else JPEG), `fitReferenceInWorker(createWorker)` / `serveFitReferenceWorker` and the `./fit-reference-worker` entry run it off the page's thread (#145)
- `fs_read` takes an optional line range: `startLine` / `endLine` (1-based, inclusive). The answer begins with `[<path>, lines A-B of N]`, stops at a whole line under the 50,000-character cap and says the line to read on from; without a range nothing changes (#149)

### :bug: Bug Fixes
- Several tabs: a message written to another tab's run (`watchSession().send`) is no longer answered `false` after 3 s without an ack. A tab the browser froze (iOS) took it later while the host had offered "Send now", and the message ran twice. The answer now comes from the running tab only (its ack, its run's end with no ack before it), the session seen free, or `close()`; acks and ends count only under the run's own tab id (#146)
- `IndexedDBStore.append` reads and writes in one transaction: two appends at once no longer drop one of them (#142)

# 0.0.50 / 2026-11-29

### :tada: Enhancements
- Reference pictures for `generate_image({ prompt, images? })`: up to 4 pictures the run can already read (the person's photo, "like this") go with the prompt through the AI SDK's image prompt with images, to an image model that takes them. Which models take them: `media.imageInputs`, else the model object's own `supportsFileInputs` (unknown counts as no). A model that takes none is not refused: the picture is made from the text, nothing is read, and the result says so (`references: { used: false, count, paths, note }`). Guards: files the run can read only, PNG / JPEG / WebP judged by their bytes, `MEDIA_MAX_REFERENCE_IMAGES` (4), `MEDIA_MAX_REFERENCE_BYTES` (8 MiB) each and `MEDIA_MAX_REFERENCE_TOTAL_BYTES` (12 MiB) in all, `MEDIA_MAX_REFERENCE_SIDE` (4096 px, read from the header), all checked before the call is paid for; no bytes in the context or an event. `media.generated` carries `references?` (`{ used, count, paths }`). New exports: `acceptReference`, `imageDimensions`, `MEDIA_REFERENCE_TYPES` and the four caps; types `IImageSize`, `IReferenceUse` (#136)

# 0.0.49 / 2026-11-29

### :tada: Enhancements
- A `search.engine` may answer `{ results, usage?, summary?, note? }` instead of a bare list (a bare list works as before): `usage` - what the search spent - is checked (`searchUsageOf`: whole non-negative counts, the total recomputed, reasoning within the output) and charged like the `google` provider's, a `usage` event of phase `'search'` that counts in `result.usage`, `agent.usage`, `sessionUsage` and against `limits`; `summary` follows the provider's rule; `note` (one line, at most `SEARCH_MAX_NOTE_CHARS`, cleaned) goes with every result list. New exports: `searchEngineAnswer`, `searchUsageOf`, `SEARCH_MAX_NOTE_CHARS`, `ISearchEngineAnswer` (#128)

# 0.0.48 / 2026-11-29

### :tada: Enhancements
- A `host` change-notice kind for a store of the host's own (`postStorageChange(dbName, { kind: 'host', op, namespace, key })`): `namespace` names which of the host's stores, `key` which record - names only, with the same bounds as every notice (#125)
- A light entry `@dudko.dev/agent-web/secrets`: `IndexedDBVault`, `VaultCredentialStore`, `MemoryCredentialStore`, `getOrCreateVaultKey`, `encryptJSON` / `decryptJSON` without the agent (only `idb`). In ESM these are the same objects as the main entry's; the main entry's `VaultCredentialStore` no longer pulls the whole agent into a host's bundle either (#126)

### :bug: Fixes
- Every store's IndexedDB connection is closed on `versionchange`: another tab's `indexedDB.deleteDatabase` or an upgrade by a newer copy is no longer blocked by this tab. A connection the browser closes by itself is let go. The next use opens the database again - a new, empty one after a deletion; a `VersionError` after an upgrade until a reload (#126)
- The vault key is cached per connection, not per database name: after another tab deleted the database, new secrets are written under the new database's key (before, under the old key, and unreadable after a reload). A secret being encrypted while its database is deleted fails once instead of being stored under the wrong key (#126)

# 0.0.47 / 2026-11-29

### :bug: Fixes
- An `ask_user` answer in the person's own words (`allowOther`) no longer reaches a log line at `logLevel: 'debug'`: the executor's "tool result:" and the runner's "step N detail:" lines show that tool's result as a fixed note. Every other tool's result is logged as before; what the model reads is unchanged

# 0.0.46 / 2026-11-29

### :tada: Enhancements
- `askUser` (off by default): the model may ask the person ONE closed question with 2-6 options instead of guessing - the built-in `ask_user` tool, answered by your `onQuestion(request, { signal })` with a choice, the person's own words (`allowOther`) or a decline (`true` / `{}` mounts it once a handler is given, e.g. by `useAgent`). At most `maxPerRun` (3) per run, helpers and subagents included; each waits `timeoutMs` (5 min) and the step's own time limit stops meanwhile; a stop ends the wait. Events `user.question-asked` / `user.question-answered` carry the labels picked, never the person's own words. A question never crosses tabs. The question and options are the model's text, cleaned of control and bidi characters: show them as plain text

### :bug: Fixes
- An answer in prose keeps its fenced code blocks: the final text no longer strips the ``` fences (the code fell apart into paragraphs when the finished answer replaced the streamed one). A JSON reply is still unwrapped

# 0.0.45 / 2026-11-28

### :tada: Enhancements
- Exports `stageReasons` and `NO_ATTACHMENT_NOTE`

### :bug: Fixes
- A plan with no steps is answered by the synthesizer (streamed, with the conversation and its images), instead of the planner's own thought being shown as the answer. A run that ends with nothing readable fails with a code (the `error` event's `code`: `'no-plan'` or `'no-answer'`) instead of a made-up sentence
- A model that reasons without being asked to is no longer cut off by a default output cap: a stage seen to reason has no default cap for this agent, and a plan, replanner or route call the default cap cut off while the model reasoned is repeated once without it (a `retry` event says why). A cap you set yourself stays
- A follow-up message without a file is told that it has none (`NO_ATTACHMENT_NOTE`), so the model does not answer about a picture from an earlier turn as if it were attached
- The planner's one nudged retry for a plan with no steps is used in the prompted mode only (tiny local models); a capable model's empty plan is its decision and is answered directly

# 0.0.44 / 2026-11-28

### :tada: Enhancements
- Several tabs. Stores post what changed on a `BroadcastChannel` named from their database after a write commits (`onStorageChange`, `postStorageChange`; never data or secrets). A run holds a Web Lock on its session: `sessionLock: 'wait' | 'fail' | 'off'` (default `'wait'`), events `session.busy` / `session.acquired`, `SessionBusyError`. The tab that runs relays the run to the others, which can write to it and stop it: `sessionRelay: false | { control }`, `watchSession`; approvals and elicitation answers never cross tabs. `agent.reloadLearnedSkills()`, `agent.compact({ wait, signal })`. A no-op where the browser has no `BroadcastChannel` or Web Locks
- **Behaviour change:** agents that share an IndexedDB store and a session id now queue instead of interleaving (a `warn` on the first wait; `sessionLock: 'off'` restores the old behaviour)

### :bug: Fixes
- A run that failed or was stopped inside a step, or while writing the answer, resumes where it stood: its snapshot keeps the boundary it reached
- The server agent's `persistence.journal`, `runLease`, `sharedLimits`, `answers` and a `{ park: true }` answer are refused with a clear error instead of being ignored
- Sandbox (`run_js`): a guest timer never runs before its delay when the run's deadline is close, and a run that has ended is not entered again

# 0.0.43 / 2026-11-28

### :tada: Enhancements
- Updated dependencies: ai
- Every event carries `seq` and `attempt`, a total order across crashes, and a resume records its attempt before it emits anything (`IRunSnapshot.attempt`)
- Pipelines: the graph scheduler and the route call are public (`preparePipeline`, `runPipelineGraph`, `pickPipelineRoute`), so a host can run every node its own way; the engine is deterministic by contract, and is its own entry, `@dudko.dev/agent-web/pipeline-engine`, which imports nothing
- `run(goal, { runId })`: a fresh run under the caller's id (refused when the store already has the id); the names of the Node package's call journal and parking are reserved

### :bug: Fixes
- Pipelines: a `join: 'all'` inside a loop around a fan-out started only one branch; edges back to a loop's head are now left out before the start-everyone fallback

# 0.0.42 / 2026-11-27

### :tada: Enhancements
- MCP skills: `read_skill_file` on a directory path (`.`, `templates/`) lists its direct children, for every kind of skill. An MCP skill is listed from the entry it was approved with; where the server declared `directoryRead`, `resources/directory/read` is asked only to see whether the skill changed there - what it lists beyond the entry is counted, never named, a file it no longer lists is marked `notServed`, and `onToolsChanged` asks the host to refresh that server
- MCP skills: `"dynamic"` skills (no checksums from the server), opt-in per server with `skills: { dynamic: true }`. Before the user is asked, the agent reads a copy of the skill (its `SKILL.md`, and every file where the server can list them) within bounds (512 files, 16 MiB, 64 directories, depth 8; 64 MiB per agent), computes the checksums itself and binds the consent to them; the model reads only that copy, from memory. The consent request says so (`skill.dynamic`, `skill.noFileListing`). Off by default: such skills are declined as before

# 0.0.41 / 2026-11-27

### :tada: Enhancements
- **Breaking for `config.search`:** the Brave, Tavily and SearXNG adapters are gone from the library. `search` takes your own `engine` function (a few lines for any provider), or `provider: 'google'` - Google Search through Gemini grounding, with its tokens reported under the usage phase `'search'`
- MCP Apps (the `io.modelcontextprotocol/ui` extension): a tool's interactive view, read through the connection (`apps: true` on connect; per server `apps: false`), the event `mcp.app`, and `agent.approveAppToolCall` - an app's tool calls go through the agent's consent gate (writes ask even on autopilot). `agent.sampleForApp` answers an app's `sampling/createMessage` with the synthesizer's model (no tools, no context, consent per request, caps and a rate per app, usage phase `'app'`; `config.appSampling`); a model seen reasoning gets `reasoningTokens` of room on top of the app's `maxTokens`. `apps.readResource` reads a file an app offers for download from its own server
- Files a run writes are reported: events `file.written` / `file.deleted`
- MCP 2026-07-28 per server: `protocol: 'legacy' | 'auto' | 'modern'`; when the `subscriptions/listen` stream ends it is opened again with backoff and the tools are re-listed
- MCP elicitation: `onElicitation(request, { signal })` (form or URL) with limits per call and run; events `mcp.elicitation-requested` / `mcp.elicitation-answered`. Off by default
- MCP skills (experimental): `skills: true | { consent }` per server, `mcpSkills` agent-wide - namespaced `<server>/<skill>`, verified against the server's digests, loaded as third-party knowledge, `load_skill({ server, uri })` for unlisted ones, and the user asked before a skill's text reaches the model (once per skill by default)
- MCP OAuth: `registration: 'auto' | 'cimd' | 'dcr'` on `BrowserOAuthProvider`, and `registrationKind()`
- Approval: a 5-minute default wait (`toolApproval.timeoutMs`; `0` / `Infinity` = until stopped); `onRequest` gets `{ signal }`. Time waiting for a person does not count against the step's or a subagent's limit
- Sandbox: `timeoutMs` counts from the program's first instruction

# 0.0.40 / 2026-11-26

### :tada: Enhancements
- **Breaking for hosts that use `./mcp`:** the optional peer is renamed - `npm uninstall @modelcontextprotocol/sdk && npm install @modelcontextprotocol/client` (^2.4). SDK types are imported from `@modelcontextprotocol/client`; stored tokens need no migration. See "Upgrading to the 2.x MCP SDK" in the README
- MCP on the 2.x SDK with the wire unchanged (protocol 2025-11-25); output schemas are checked with the SDK's browser validator, which generates no code and so runs under a CSP without `unsafe-eval`
- A 403 `insufficient_scope` in the middle of a session: an interactive OAuth provider fails the call with the scope the server asked for, a non-interactive one (enterprise) asks again once
- `tools/list` stops on a repeated cursor and warns when a server is still paginating after 100 pages
- An authorization finished without stored discovery state is refused: authorize again
- Decision model: a question without a context is sent with its prompt as the state (the live API refuses an empty one); an option without a description is described by its id
- `engines.node` is now `>=20` (what the MCP client declares)

# 0.0.39 / 2026-11-26

### :tada: Enhancements
- Model tiers: `executorTiers` (`light` / `standard` / `strong`) - the planner rates a step and the executor runs it on that tier's model; `escalation` retries a failed step on the next stronger tier (new event `step.escalated`)
- `web_search`: `config.search` with Brave, Tavily and SearXNG adapters or your own engine; results filtered by the egress policy and treated as untrusted text
- `decisionModel`: a decision model answers the replanner's continue / finish and a pipeline route, with a confidence threshold and fallback to the ordinary call (new event `decision`)
- Media: `config.media` - `generate_image`, `generate_speech`, `transcribe_audio` and transcription of audio attachments; files are written to the workspace, never sent to the model as bytes (events `media.generated`, `media.transcribed`)
- Dynamic subagents: `subagents: { dynamic }` - the model starts a helper (`spawn_subagent`) with a subset of its own tools, under depth, count and budget limits; `subagent.start` carries `parentId` and `depth`
- MCP: a server's `instructions` reach the planner and executor as third-party notes (`mcpInstructions`); `structuredContent` is handled and a result that breaks its `outputSchema` is passed on with a note instead of lost
- Per-call output caps follow the Node rules: `limits.perCall.<stage>: 0` means no cap, a thinking stage has no default cap, a cut answer is reported
- A replanner failure is reported (`error` with phase `replan`, `replan.decision.failed`) instead of degrading silently
- `generateStructured` returns a plain typed object (`StructuredResult`) instead of the SDK's `GenerateObjectResult`
- The guarded fetch forwards a request body

# 0.0.38 / 2026-11-26

### :tada: Enhancements
- Pipelines: `createPipeline` runs a graph of agents with conditions and loops, described in plain JSON
- Sandbox: `config.sandbox` gives the model `run_js` - its JavaScript runs in QuickJS (WebAssembly) in a Web Worker you supply (new entry `./sandbox-worker`, optional peer `quickjs-emscripten`), bound to the workspace files through the same consent rules
- MCP OAuth: client ID metadata documents (`clientMetadataUrl`), `application_type`, the `iss` of the authorization response is checked (RFC 9207)
- MCP OAuth: enterprise-managed authorization (ID-JAG) with `createEnterpriseOAuthProvider` - client secret or `private_key_jwt`, `assertionAudience` / `assertionType`

# 0.0.37 / 2026-11-26

### :tada: Enhancements
- Updated dependencies: ai

# 0.0.35 / 2026-11-21

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @mlc-ai/web-llm, ai

# 0.0.34 / 2026-11-14

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @mlc-ai/web-llm, ai, prettier

# 0.0.27 / 2026-11-07

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai

# 0.0.26 / 2026-10-31

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @mlc-ai/web-llm, ai, fake-indexeddb

# 0.0.25 / 2026-10-24

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @modelcontextprotocol/sdk, ai

# 0.0.24 / 2026-10-17

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @mlc-ai/web-llm, ai, fake-indexeddb, prettier, tsup, zod

# 0.0.23 / 2026-10-10

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @modelcontextprotocol/sdk, ai, idb

# 0.0.19 / 2026-09-26

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @modelcontextprotocol/sdk, ai, prettier

# 0.0.18 / 2026-09-19

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, prettier, zod

# 0.0.17 / 2026-09-12

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @browser-ai/core, @browser-ai/web-llm, @mlc-ai/web-llm, ai, typescript, zod

# 0.0.16 / 2026-09-05

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, typescript, zod

# 0.0.15 / 2026-08-29

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, typescript, zod

# 0.0.14 / 2026-08-21

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @browser-ai/core, @browser-ai/web-llm, ai, typescript

# 0.0.8 / 2026-08-14

### :tada: Enhancements
- Updated dependencies: @ai-sdk/anthropic, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @browser-ai/core, @browser-ai/web-llm, @modelcontextprotocol/sdk, ai, prettier, typescript

