# Unreleased

### :tada: Enhancements
- **Undo what a background task did**: `createTaskBoard({ agent, undo: true })` and `board.undo(id)` put back lessons and your tools marked `withUndo`, the last change first, and report what was changed since (left as it is), what was put back only in part and what cannot be undone. Only what a task did is taken back: a change that failed is not, and what takes a tool that a rule refuses stays and is reported. A tool approval request and the `tool.approval-requested` event carry `undoable: true` when the call can be undone. A lesson store of your own may say `removesOnlyWhatItSaved: true`; without it a lesson that was new in a task, or forgotten by it, is not undoable. `createTaskDispatcher({ undo })` adds `task_undo`, which needs the person's own words of the turn (one turn takes back one task unless they ask for several) and obeys the chat's approval mode. Off by default. See [Undoing what a task did](docs/capabilities.md#undoing-what-a-task-did)

### :bug: Fixes
- Task undo: a run that keeps no versions is not held behind a task's save of a lesson, or a way back, that is only waiting for its turn: it goes first

# 1.14.0 / 2027-01-01

### :tada: Enhancements
- **The dispatcher does not start the same work twice**: `createTaskDispatcher({ openTasks })` names the tasks that are not over with; `task_start` then starts nothing while there are any and answers `error: 'open-tasks'` with them, unless the call says `separate: true`. The model decides which of the two it is: it goes on with a task through `task_steer`. The new types are `TaskDispatcherOpenTask` and `TaskDispatcherOpenReport`. See [A dispatcher](docs/capabilities.md#a-dispatcher-a-fast-model-that-manages-the-tasks)

### :bug: Fixes
- The dispatcher's prompt and the descriptions of `task_start` and `task_steer` say that work a task is doing, asked for again, is `task_steer`, not a second task

# 1.13.0 / 2026-12-31

### :tada: Enhancements
- **A settings form can check a site without a copy of the rules**: `siteEntryProblem`, `siteHeaderNameProblem` and `siteHeaderValueProblem` answer what is wrong with an entry of `egress.siteHeaders` instead of throwing
- **`egress.ask`: a site off the allow list is put to the person** (off by default). The request and `tool.approval-requested` carry `site` (`{ host, url }`); Once, Always (that host, for the agent's life; `egress.onAllowHost` is told) or No (kept for the run). A redirect to another host off the list is asked about the same way; private, internal and otherwise refused addresses are never asked about; with nobody to ask the call is refused. On a task board a site the person said no to counts as refused by the person. See [Asking about a site](docs/capabilities.md#asking-about-a-site-that-is-not-on-the-list) `egress.onAllowHost(host, { runId })` says which run asked.
- **A site's own headers**: `egress.siteHeaders` (off by default) sets up access to one exact host - headers (a value or a function) that the library adds to `web_fetch`'s requests and the model never sees, with an answer that repeats a value masked and no redirect followed; `write: true` permits POST, PUT, PATCH and DELETE to that host, asked as a write with `IToolApprovalRequest.siteWrite` (header names only) and an "Always" for that host's writes alone. A write made for a subagent by a `web_fetch` lent to it is put to the calling run's approval too. Where `web_fetch` can write to no site, a call with another method or a body is refused (`bad-method`: nothing is sent and nobody is asked), with or without `siteHeaders`. See [A site's own headers](docs/capabilities.md#a-sites-own-headers-keys-the-model-never-sees)
- **A message can reach the graph's nodes at work**: `orchestrator.steerNodes: true` (off by default) lets the running nodes of the Orchestrator mode read `control.send` at their next tool-calling round, not only at the end of the wave. A node is told to change only its own task and start no new work; the graph editor is told which nodes read it and which tools that change something they called since. That is an instruction, not a guarantee: a small model may still act on the message in several nodes
- **Background tasks**: `createTaskBoard({ agent })` runs goals as background tasks - `start`, `list`, `get`, `send`, `stop`, `stopSubagent`, `wait`, `outcome`, `actions` (the calls a task made, kept after a stop) - with at most `maxConcurrent` (3) at once and one budget (`limits`) shared by all of them (`budget.exceeded` with `scope: 'tasks'`). Each task has a `progress` and a `summary` made from the run's events without a model call, in which nothing a tool, a page or an MCP server returned can appear. The names and rules of `@dudko.dev/agent-web`'s board. See [Background tasks](docs/capabilities.md#background-tasks-a-board-of-runs)
- **A dispatcher for background tasks**: `createTaskDispatcher({ board, tools })` gives a fast model that talks to the person (a realtime voice, a small chat model) five tools - `task_start`, `task_status`, `task_steer`, `task_stop`, `task_result` - as plain function declarations with one `execute`, and a prompt for it. A task that ended with failures that still stand is never reported as a plain "Finished"; a call that failed and then worked with the same arguments, one the person refused and one that never ran are counted apart (`TaskAction.failure`, `progress.dropped`). The prompt tells the model to act only when it is addressed (`agentName`), a task's text comes marked as data, and no tool can approve anything. `subscribe` tells when a task finished, failed, was stopped or needs the person. See [A dispatcher](docs/capabilities.md#a-dispatcher-a-fast-model-that-manages-the-tasks)
- **Change to events**: `step.tool-call` / `step.tool-result` carry `callId`, the id the tool was called with, and `step.tool-call` says `inputChanged: true` when the `input` it shows is not what the model gave (`inputSanitizer` changed it, or a subagent's long string was cut). A host that compares or stores these events whole sees these fields
- **Schedules**: `createSchedules({ board, tools })` in the config's `schedules` gives the model `schedule_set`, `schedule_list` and `schedule_cancel`: a report on the background tasks (no model call) or a new run, once, repeating or when a task finishes or waits, while the app is open. Off by default. They work only in a run started with the person's own words (`personWords`); a run's tools are stated when it is set and held to at every call; what was missed is told once and never made up for by itself. `createTaskDispatcher` takes them as `schedules`. See [Schedules](docs/capabilities.md#schedules-reports-and-runs-at-a-time)
- **`toolGrant`** (run option): the tools a run may use without the person. Any other call waits for them in every approval mode, with `beyondGrant: true` on the request and on `tool.approval-requested`. It only narrows, holds for the run's helpers and is kept for a resume; no consent question of a run with one has a time limit. `toolGrantApproved: true` says the person saw that list and said yes: the approval mode's own question is then not asked for those tools (rules, `read-only`, a server's skill, a question about a site and a write with a site's key still hold; not kept for a resume)
- A task of a board may have a budget of its own: `limits` of `board.start`

### :bug: Fixes
- **Task board**: a failed call is not told as made good (`recovered`) by a call whose arguments JSON cannot tell from its own (a `Set`, a `Map`, a function, NaN): it stands, as `retried`. An answer belongs to the call with its id and its name
- **A message sent to a graph's run is no longer lost with the graph editor's call.** In the Orchestrator mode it was marked delivered, and the wave over, before the editor was asked: a stop during that call or its approval, or a call that failed, lost it. Now the message stays queued until the editor decided; the decision and the snapshot come first, then `message.delivered`. A stop before that leaves it `undelivered`, a failed call asks again at the next wave (after two failures in a row a message alone does not make the editor asked), and a checkpoint of the running graph keeps the messages still waiting (`IOrchestratorSnapshot.queued`), so that a run resumed after a crash queues them again. Those are in the checkpoint's `userUpdates` too, at its end (`reconciled: false`, one for each entry of `queued`): with `queued` present, `userUpdates` is no longer only what was delivered. With `message` out of `reviseOn`, or no edits left, its `at` is `final`, not `step`. `orchestrator.steerNodes: true` takes messages as before
- **Compaction works with a model that thinks.** The summary call had a small output cap that the reasoning counts against (OpenAI, Gemini), so the summary came back empty, the history was left as it was with nothing said, and the same paid call was made again before every step. The call now asks for no thinking where the provider takes that, a model that reasons gets no default cap, and an empty or failed summary is asked for once more. Without a summary what the run sends is shortened without a model, the text says so and `context.compacted` carries `fallback: true`; the stored session stays whole and the next run tries the summary again. A run asks a failing summary model once. `agent.compact()` without a summary returns `compacted: false`. `limits.perCall.compaction: 0` now means no cap, as for a stage (it was the default 1,024)
- **Compaction leaves room for the answer.** The automatic threshold counted the prompt alone, so a long answer or deep thinking could overflow a small window it called fine. The threshold is now lower where the next answer (the stages' output cap, plus thinking when on) would not fit, keeping at most half the window, and is acted on only where folding can get under it; an explicit `thresholdTokens` is unchanged. `agent.compactionThresholdTokens` and `compactionThresholdTokens(config)` give the number, and the CLI's `/status` shows it
- A message that comes too late for a run without a synthesizer (`synthesize: false`, or `'auto'` when the steps' own words are the answer) is in `undelivered`. It was said to be delivered (`final`), and nobody read it
- With `persistence.journal` a stopped Orchestrator-mode run keeps the visits and edits it had done. Its record was the one of the graph's start, so a resume ran them again. A resumed run also finds the graph editor's recorded answer after the first one, instead of asking again
- `IPersistence` says what a store must hold to: the last snapshot it was handed stays. A stopped graph does not wait for a checkpoint still being written, so `onRunComplete` can come while `onStepComplete` is pending
- "no edits left" is logged once per run, not at every wave
- A name or path in the record of a turn (`[done: ...]`) loses every invisible character, the variation selectors and tags outside the BMP too

# 1.12.0 / 2026-12-28

### :tada: Enhancements
- **`limits.whenThinking: 'ceiling'`**: a stage that thinks and has no `limits.perCall` cap of its own is sent that stage's largest default cap (never more than half the context window, taken as 32k when none is set) instead of no limit. It is for a server whose own default is small (some answer 256 tokens when asked for no limit), which cuts a thinking model off mid-answer. The default, `'provider'`, sends no limit, as before. The cut-off notice names the setting

### :bug: Fixes
- **A thinking model on a server that returns its reasoning as text is given room to answer.** Such a server counts no reasoning tokens, so the default cap stayed on. A call now counts as reasoning when reasoning text came back, or it was cut off with nothing written, too, and one the default cap cut off is made again without it. That now includes an executor step cut off before it wrote a word or called a tool (a `retry` event of phase `'execute'`) and an answer cut off before a word of it (phase `'synthesize'`)
- **A run whose every step was cut off with nothing said fails with the cap notice** instead of answering "Step produced no output" or a note meant for the model. That note (`CUT_STEP_NOTE`) is no longer part of an answer made of the steps' own words

# 1.11.1 / 2026-12-26

### :tada: Enhancements
- Updated dependencies: ai

# 1.11.0 / 2026-12-25

### :bug: Fixes
- SQLite store: a merged chat's total (`messages.saveChat` of a chat another window saved meanwhile) lacked the media and decision calls of the turns merged in (`mediaCalls`, `imagesGenerated`, `speechCharacters`, `transcriptionSeconds`, `decisionCalls`): only the token counts were added up
- SQLite store: a chat title made from a message has no control characters (escape codes of pasted terminal output, stray bytes of a PDF's text)
- SQLite store: `messages.saveChat`, `messages.patchChat` and `chats.delete` read a chat's blob references once a call, not once a message (each read went through all of the owner's references). A chat of 2000 messages with a blob each, in a store with 20000 more references: an unchanged save 5.1 s before, 0.14 s now
- **Two token refreshes at once no longer sign you out of an MCP server.** With an authorization server that rotates refresh tokens, two tool calls or two connections that met an expired token each sent the same refresh token: the second was refused, and the tokens the first had saved were deleted. Refreshes of one server's tokens now take turns in the process, the one that waited uses the new tokens, and a refused refresh deletes tokens only while they are still the ones refused. An authorization that waits for the person holds no turn; a refresh that does not answer gives its turn up after 30 s. Several processes on one token file take no turns with each other: each reads the file again before a refresh and before tokens are deleted
- `web_fetch` / `htmlToText`: a page with "İ" (U+0130) is no longer garbled from that letter on, and `&constructor;` stays text
- A file made by a helper, a subagent or a graph node was removed when that nested run ended, before its caller could use it. A nested run now works in the outer run's directory (a worker-thread subagent too), and only the outer run removes it; `generate_image` and `transcribe_audio` of the caller take the path
- `FileOAuthStore`: every provider makes its own instance on the same default file, and parallel writes through two of them could lose tokens. The write queue is now one per file, and the temporary file has a random name. A file that cannot be read for any reason other than being absent is now an error instead of an empty store, so the next write cannot replace it
- `FileOAuthStore`: a token file whose text is not JSON (damaged, or edited by hand) read as empty, so the next write replaced it and its tokens were lost. It is now an error that leaves the file as it is; a blank file, and JSON that is not an object, still read as empty
- `agent.reconnect()` with every configured server down dropped the working tools and reported success. It now throws and keeps the old connections and tools; with only some servers down it behaves as before. An agent closed while it was connecting stays closed
- `learning`: two `forget` calls at once could drop another lesson from the list
- A stop seen between two steps now emits the `error` event and records the run as `cancelled`, as other stops do
- CLI: an approval question whose arguments are cut says how much is not shown, and `v` shows all of them. Terminal control characters (except newline and tab) are removed from everything the REPL prints
- A helper stopped while it waited for a free slot no longer counts against `maxChildren`
- A step retried after a transient error started from nothing, so a write it had already made (an email sent, a record created) could run again. Every step now has the guard that `executorTiers` escalation had: the new attempt is told what already ran and an identical call is answered from the record. A write that was started and got no result is reported as of unknown outcome. Two identical writes made on purpose within one attempt both run
- A step stopped by the caller lost its tool calls, so the replanner could plan the same write again, or the answer said nothing was done. The calls stay on the blocked step, and if the replanner revises the plan, the first step of the new one does not repeat a write that succeeded
- A failed model call is now retried `llmMaxRetries` times in all (default 2). Before, the AI SDK made two retries of its own for each call: `llmMaxRetries` had no effect on an ordinary 429 / 5xx, and a host that set `0` still got those two. Now `0` gets none, so a host that set `0` and relied on them sets a number. A connection lost in the middle of an answer is retried too, and `Retry-After` is still respected. A rate limit that hits a later round of a step now restarts the step, under the guard above, instead of repeating only that model call

# 1.10.0 / 2026-12-25

### :tada: Enhancements
- `@dudko.dev/agent/store-sqlite`, a new entry: an application's chats, messages, runs, files and their bytes, skills, lessons, memory, settings and search documents in one SQLite database, on Node's built-in `node:sqlite` (no native dependency). It is the project's storage contract, and the Dart package `dudko_agent_store_sqlite` writes the same file. `openSqliteStore({ path, blobDir?, busyTimeoutMs?, clock? })`, `store.call(operation, arguments)` (JSON in, JSON out), `store.onNotice`, a `StorageError` with a `code`; several processes may share a file on a local disk. The files are not encrypted. The agent reads or writes it only when you give it as `memory`. This entry needs Node 22.13 or newer; the rest of the package still runs on 22.6
- Session memory, off unless set: with `config.memory` (a `ContextStore`: `load`, `append`, `replace`, `clear`) the agent keeps each conversation itself and a run needs no `history`. A run reads its session (`run({ sessionId })`, else `config.sessionId`, else `'default'`; a resumed run keeps the one it started in), adds what was asked and answered, with the action record, and compacts a session that no longer fits. `agent.compact()` takes `history` as optional now: without it, the stored session is compacted. `chooseMode` and `planGraph` read the session too. `MemoryStore` keeps sessions in the process, `PortContextStore` (from `./store-sqlite`) in the SQLite store. Helpers and graph nodes keep nothing, a pipeline node built by `nodeResolver` has a session of its own, a worker-thread subagent refuses a config with `memory`
- `@dudko.dev/agent/search`, a new entry: search over files and chats. `SearchEngine` finds by words over pieces of a document (BM25F) and, with embedding vectors you compute, merges a ranking by meaning; in memory, no I/O, the same order of results as the web app's search. A library: nothing is mounted for the model
- Updated dependencies: @modelcontextprotocol/client, ai

# 1.9.1 / 2026-12-18

### :memo: Documentation
- README: a picture of the package at work, links to the live demo, the apps and the docs pages on agent.dudko.dev.

### :bug: Fixes
- MCP skills in a graph's node (mode `'orchestrator'`) and a helper the model started: tests that each is judged on the RUN's scope - a node or helper with none of a server's tools loads that server's skill (asked in its own run) and by URI from a server the run has, mounting none of the server's tools; a server the run does not have, or a skill the person refused, stays refused. This core already did so; the browser core, the Dart and the Rust ports now do the same

# 1.9.0 / 2026-12-17

### :tada: Enhancements
- Speech and transcription on an OpenAI-compatible server: a `media.speechModel` / `transcriptionModel` block with `providerType: 'openai-compatible'` (its `baseURL` required) is built from `@ai-sdk/openai` pointed there - `/audio/speech`, `/audio/transcriptions`, named `openai-compatible.speech` / `.transcription`; without an `apiKey` no `Authorization` header is sent (and `OPENAI_API_KEY` is never read for it). It was refused before: `@ai-sdk/openai-compatible` has no such models
- MCP sampling and roots: `mcpSampling` lets a server ask the agent's model (or one of its own) to write something during a tool call (`sampling/createMessage`), every request shown to a person first (`onRequest` answers `'approve'` / `'deny'`; no answer within 5 minutes, a failing handler or a stopped run is a denial) - checked before anyone is asked (no tools, user / assistant text only, capped counts and length, `maxTokens` cut to 1,024, images only with `images: true`), rate-limited per minute and per connection, the model given the server's messages alone with no tools; a server's `roots` offers it local `file:///` folders on `roots/list`. Both revisions (2025 requests; 2026-07-28 `input_required` answered and the call sent again). Off without them: no capability declared

# 1.8.1 / 2026-12-12

### :tada: Enhancements
- Updated dependencies: @modelcontextprotocol/client, ai

# 1.8.0 / 2026-12-10

### :tada: Enhancements
- `run(input, { thinking })`: a run's own thinking level, in place of the config's top-level `thinking` for that run (a stage with its own `stageThinking` entry keeps it; helpers and dynamic subagents inherit the run's level) (#432)
- `'max'` is a thinking level (`ThinkingLevel`, `AGENT_THINKING=max` in the CLI), the AI SDK's highest portable level; a model without it gets the nearest the SDK maps (#432)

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
- An answer that selects work leads to that work in the same run: after a step in which the person answered `ask_user` (a pick or their own words), the replanner is consulted, the plan's last step included, and told the answer may select work not done yet. Event `replan.decision` carries `cause: 'user-answer'` (#366)
- `compaction.model`: the model that writes the history and step-log summaries and `agent.compact()` (default: the synthesizer's model) (#367)

# 1.4.0 / 2026-12-08

### :tada: Enhancements
- Decision models beyond Google: `config.decisionModel` specs for OpenAI's Decisions API, Jev through OpenRouter, TypeSafe's Jev directly (`@ai-sdk/typesafe-ai`), and your own OpenAI-compatible server through token logprobs (lettered choice, probabilities renormalised over the options); each call under its own egress policy (exact host, POST, no redirect) (#359)
- The answering stage is told when nothing was done in the run ("NOTHING WAS DONE IN THIS RUN"), so an answer cannot claim work that no tool did (#362)
- CLI: `AGENT_DECISION_MODEL` (e.g. `google:gemini-decision-1`, `openai:gpt-6-luna`, `openrouter:typesafe/jev-…`, `typesafe:jev-latest`, `openai-compatible:<url>#<model>`) (#360)

# 1.3.0 / 2026-12-07

### :tada: Enhancements
- `agent.chooseMode({ input, history? })`: the choice `mode: 'auto'` makes - a plan or an orchestrated graph - as a call of its own for a host that runs the stages itself (the swarms' `SESSION_MODE=auto`). Returns `{ mode, planning, reason, by, usage, events }`: `by` says whether `config.decisionModel` answered, the triage model call did, or every way failed and it fell back to `'plan'`; its usage counts in `agent.usage`. The agent's own `'auto'` goes through the same function; types `IChooseModeOptions`, `IModeChoice` (#334)

# 1.2.0 / 2026-12-06

### :tada: Enhancements
- Orchestrator mode: `mode: 'orchestrator' | 'auto' | 'plan'` (default `'plan'`; `run(goal, { mode })` for one run) and `config.orchestrator` (`maxNodes`, `maxEdits`, `reviseOn`, ...): the planner lays the work out as a GRAPH of agents over the agent's own workers, tools, MCP servers and skills - nodes with tools narrowed by name, parallel branches, review loops - and the pipeline engine runs it; `'auto'` lets the triage pick one direct step, a plan or a graph; a graph that cannot be laid out after one repair falls back to the plan loop. Events `orchestrator.graph`, `orchestrator.fallback`; visits are trace steps and checkpoints, and a resume replays them (`RunSnapshot.orchestrator`). Exports `GraphPlanSchema`, `GraphNodeSchema`, `GraphEdgeSchema`, `GraphEditSchema`, `ORCHESTRATOR_DEFAULTS`, `ORCHESTRATOR_CEILINGS`, `normalizeGraph`, `checkOrchestratorGraph`, `graphToPipeline`, `graphAsPlan`, `renderOrchestratorCatalog`, `resolveAgentMode`, `resolveOrchestrator`, `TRIAGE_GRAPH_OPTIONS` and the graph types (#297)
- `agent.planGraph` and `agent.proposeGraphEdit`: the Orchestrator mode's two decisions as calls of their own, for a host that runs each node as a job - the graph with every node's tools spelled out (`portableDefinition`), and the graph editor's answer at one pause, nothing applied or approved (`widens` / `tainted` said for the host to ask); their usage counts in `agent.usage` (#312)
- The graph editor: at a pause between waves (a failed visit, a review sent back, a person's message - `orchestrator.reviseOn`) it may keep, finish or edit the rest of the graph; a node that has run is frozen, an edit is checked like a planned graph, one that widens what runs or follows untrusted input goes through the run's approval; at most `maxEdits` per run. Event `orchestrator.edit`; `applyGraphEdit`, `graphDiff`, `renderGraphDiff`, `graphEditWidens` (#305)
- Pipelines: the engine's `revise` hook at each wave's boundary (`PipelineReviser`, `PipelineRevisionView`, `PipelineRevision`): event `pipeline.revised`, a skip reason `'removed'`, a trace entry `'revised'`, a node's output may carry `failed`; without the hook nothing changes (#305)
- `reasonsByDefault` (exported): the model families that think when `thinking` is omitted (Claude 5+, the o-series, GPT-5, gpt-oss, Gemini 2.5 Pro / Flash and 3+, DeepSeek reasoner, Grok 3 Mini / 4, QwQ); a stage on such a model gets no default output cap from its first call (#307)
- CLI: `AGENT_MODE` (`--mode`: plan | orchestrator | auto) and `AGENT_ORCHESTRATOR` (JSON settings); the REPL prints the graph when it is laid out and after every edit, each editor decision as one line, and `/graph` shows it between runs and while one goes (#309)

### :bug: Bug Fixes
- A stage on a model that reasons by default (Claude Haiku 5.5 with `thinking` omitted) was cut off by its default output cap and made again without it - one wasted planner call per agent, so per pipeline node; a cap the host set, and a stage whose `thinking` the config sets (`'none'` included), are unchanged (#307)
- Docs: the README split into the README (install, quick start, MCP, configuration, API), the capabilities page and the CLI page on the site; maintainer-only material out of the published README; the config tables match the code (#299, #303, #304)

# 1.1.0 / 2026-12-06

### :tada: Enhancements
- Pipelines: each visit carries `maxVisits` and `closedRoutes` (routes whose targets have no visit left), rendered for the node and for its route call (`renderPipelineVisitLimits`, type `PipelineClosedRoute`); the route call takes a verdict the node stated on its last visit as the route instead of judging the answer again (#288)
- Context clearing backs off: a call made again for a result it cleared raises the trigger by that result's size, up to three times; the last round's tool results, which the model has not seen yet, are never cleared (#288)
- The step log's cut of a long tool result says it is the log's cut, so a checker no longer reports a complete file as cut off (#288)

### :bug: Bug Fixes
- `load_skill` lists a skill of more than 64 files by its top level - `{ name, content, files, directories, more?, note }`, the root's files and its directories, each listed by `read_skill_file` - instead of every path: the listing stays in every later call of the step, and a documentation skill of a few hundred sections put thousands of tokens into each; up to 64 files nothing changes (#279)
- Docs: "The stages' prompts: what you can change" - `systemPrompt` reaches all four stages; the stages' own instructions are fixed here (#279)

# 1.0.1 / 2026-12-05

### :tada: Enhancements
- Updated dependencies: ai

# 1.0.0 / 2026-12-04

### :tada: Enhancements
- The first stable version: the public API as of 0.0.69, from here under semantic versioning
- `planning: false` (and `run({ planning })` for one run): no planner call - the run starts at once on one step that is the whole request, with every tool, asked for the answer itself; `plan.created` still fires with that one `direct` step (question answering over a knowledge base, RAG, a chat bot with a few tools). `AGENT_PLANNING` / `AGENT_SYNTHESIZE` in the REPL
- `planning: 'auto'` (and `run({ planning: 'auto' })`): a short triage call before the run decides whether the request needs the planner or runs on one direct step - answered by `decisionModel` when there is one (`decision.triage`), else by a language model with a structured answer (the light tier, else the planner's model); nobody could decide = planned; event `triage.decided`, decision point `'triage'`, exports `TRIAGE_OPTIONS` / `triageQuestion` / `ITriage`. `synthesize: 'auto'`: the synthesizer is skipped only for a run that was one direct step that said something. REPL: `AGENT_PLANNING=auto`, `AGENT_SYNTHESIZE=auto`
- A failed last step reaches the replanner (blocked, or a tool call that stayed failed - the `'failure'` rule), which may add steps that repair it, while `maxIterations` and `maxRevisions` leave room; a clean last step still finishes the run without a call. Before, the last planned step always ended the plan (the browser core already asked)

# 0.0.69 / 2026-12-04

### :tada: Enhancements
- `synthesize: false`: a run ends after its last step with no synthesizer call - the answer is what the steps themselves said, empty when they said nothing (the browser core's name; for a run whose tool calls are the answer)

# 0.0.68 / 2026-12-02

### :tada: Enhancements
- Pipelines: pause between steps and resume with a note (`beforeNode`, `createPipelineControl`, `PIPELINE_NOTE_MAX_CHARS`, `withPipelineNote`), and a message to the step at work
- MCP over the deprecated HTTP+SSE transport (`transport: 'sse'`, `mcpHttpTransportOf`); the SSE transport takes the enterprise fetch
- `fs_write` with `append`, appends to one file in order (no lost part)

### :bug: Bug Fixes
- A step the output cap cut off is blocked and replanned (`CUT_STEP_NOTE`), not a quiet success; the note says it may not have run

# 0.0.67 / 2026-12-02

### :bug: Bug Fixes
- Anthropic with thinking: signed reasoning no longer breaks the tool loop with "Invalid signature in thinking block" after the loop's own edits (stale tool results stubbed, pictures dropped, `find_tools`): reasoning after the first edited message is dropped, and with `budgetTokens` a step's history stays append-only (#260)

# 0.0.66 / 2026-12-01

### :tada: Enhancements
- `web_fetch`: a page is read in one linear pass (unclosed `<title>`, `<!--`, `<script>` or tags never rescan it); route labels, trailing `/` and `=` trimmed without rescans (#249)

# 0.0.65 / 2026-12-01

### :tada: Enhancements
- Stale tool results: a picture or file in the conversation counts as ~1 600 tokens for the clearer, never its bytes as text - one screenshot no longer looked like 200k tokens and cleared the context every round (#227)

# 0.0.64 / 2026-12-01

### :tada: Enhancements
- **Behaviour change:** `step.start`'s `index` is 1-based and the event carries `total`, as in the browser core (it was 0-based with no `total`); a UI that printed `index/total` gets the same numbers from both cores (#228)
- `withApprovalSummary(tool, (input) => string)`: a tool attaches its own plain-text summary to its approval request (`summary` on the request and on the `tool.approval-requested` event, with the call id), cleaned and capped - a consent card reads "Edit src/config.ts: +1 -1 lines" instead of the raw input (#226)

# 0.0.63 / 2026-12-01

### :tada: Enhancements
- optional page context: `run(goal, { context })` and `RunControl.send(text, { context })` take a flat `{ key: string | number | boolean | null }` of what the user is looking at; it reaches the planner, executor, replanner and synthesizer in the USER prompt only, fenced and every line quoted as data (never instructions, never a policy input: approval, egress and tools ignore it), capped and cleaned (`config.pageContext`: `maxChars`, `include`, `exclude`), only the latest shown; memory keeps one `(page: …)` line, events carry the keys only. Off = the requests exactly as before. Exports `cleanPageContext`, `renderPageContext`, `pageContextKeys`, `pageContextNote`, `withPageContextNote`, the `PAGE_CONTEXT_*` bounds and the `PageContext*` / `RunControlSendOptions` types (#222)
- Docs: "Your own model" - an OpenAI-compatible server (Ollama, LM Studio, llama-server, vLLM), any AI SDK provider as a model object, a provider of your own (#220)

# 0.0.62 / 2026-11-30

### :tada: Enhancements
- Docs only: the README introduces the whole family - a table of the eight packages with their pages on agent.dudko.dev - and its header links this package's docs page (#200); learning's tools are refused by a `toolApproval.rules` entry (the README said `toolRules`, which does not exist)

# 0.0.61 / 2026-11-30

### :tada: Enhancements
- **Behaviour change:** one decision order for every tool call, a helper's included: the most specific rule (`'deny'` refuses, `'ask'` asks every time, `'allow'` runs), then the mode refusing the call (`read-only`, a tool that may write), then a tool approved earlier with `remember: true`, then the mode's default. Before, a remembered "always allow" came first: it beat a `'deny'` rule, an `'ask'` rule and `read-only`. A request an `'ask'` rule asked carries `rule` (the rule's name or pattern) on `IToolApprovalRequest` and on the `tool.approval-requested` event, so a UI need not offer "always allow" there. `decideToolPermission` decides in this order; the browser package decides in the same one (#174)

# 0.0.60 / 2026-11-29

### :tada: Enhancements
- The REPL makes a reference picture over the bounds smaller instead of refusing it: with [`sharp`](https://sharp.pixelplumbing.com) installed (an optional peer, `npm install sharp` - loaded only with an image model and only if it resolves) `dd-agent` sets `media.fitReference` to the README's recipe - a PNG kept when its smaller copy fits, else a JPEG on white at 85 / 70 / 55, EXIF orientation applied, sharp's input bounded by the same 200 MP the agent checks from the header. `AGENT_MEDIA_FIT_REFERENCE`: `auto` (default) | `on` (sharp required) | `off`; the start line says which. Without sharp nothing changes. The library itself still ships no codec (#160)

# 0.0.59 / 2026-11-29

### :tada: Enhancements
- The model sees the picture it generated: `media.viewGenerated`. After a successful `generate_image`, an executor model that reads pictures gets the picture itself as an image part of that call's tool result, in its next request only; from the request after it the picture is taken out again and a line says it was shown. So the model can check a picture against the request, make a wrong one again and say later what it drew. The picture is never in the tool's output, an event, the trace, the result, a snapshot, the call journal or the conversation kept. Only for an adapter that sends a tool result's image as an image (Gemini, Claude, OpenAI's Responses API, xAI, DeepSeek), read from the model's `provider`; Chat Completions and OpenAI-compatible endpoints never get one, whatever the setting. Default: on for a model known to read pictures; `true` for any model of those adapters, `false` the path alone. Bounded at 1568 px / 3.75 MiB (a larger picture goes as `fitReference`'s copy, or not at all): about 1,100-1,600 input tokens once (#151)

# 0.0.58 / 2026-11-29

### :tada: Enhancements
- What a turn did: the runner keeps its own record of a run's tool calls, `result.actionRecord` (`[done: generate_image → /srv/media/image-….png (reference /srv/media/me.jpg used); lookup ×2]`), built from the run's events - each tool by name, `×n`, `failed` / `denied` / `unfinished`, media paths and whether generate_image's references were used, a helper's role, whether a question was answered (never the words); cleaned and capped at 300 characters. Store it with the answer: `withActionRecord(result.text, result.actionRecord)`, and the user's message as `neutralizeActionRecords(input)` (only the runner writes a record). A run that throws (a stop, a failure) carries it on the error, `actionRecordOf(err)`. `renderHistory` keeps it through the clip and adds `ACTION_RECORD_NOTE` to the user prompt while one is shown; compaction keeps the records of the turns it folds. The REPL keeps it, a cancelled turn too when a tool ran. New exports: `withActionRecord`, `actionRecordOf`, `neutralizeActionRecords`, `ACTION_RECORD_NOTE`, `ACTION_RECORD_MAX_CHARS` (#144, #147)
- An oversized reference picture for `generate_image` can be made smaller instead of refused: `media.fitReference(picture, bounds, { signal })` (bounded by `media.fitTimeoutMs`, 30 s), asked only for a picture over 4096 px or 8 MiB and within the source bounds (50 MiB, 200 MP by the header); its answer goes through the same guards again. Over the 12 MiB total each picture gets an equal share, then the largest first. `fitReferenceInWorker(module)` runs the host's fitter in a `worker_threads` Worker (bytes transferred, terminated on answer or stop) (#145)

# 0.0.57 / 2026-11-29

### :tada: Enhancements
- Reference pictures for `generate_image({ prompt, images? })`: up to 4 pictures the run can already read (the person's photo, "like this") go with the prompt through the AI SDK's image prompt with images, to an image model that takes them. Which models take them: `media.imageInputs`, else the model object's own `supportsFileInputs` (unknown counts as no). A model that takes none is not refused: the picture is made from the text, nothing is read, and the result says so (`references: { used: false, count, paths, note }`). Guards: files the run can read only, PNG / JPEG / WebP judged by their bytes, `MEDIA_MAX_REFERENCE_IMAGES` (4), `MEDIA_MAX_REFERENCE_BYTES` (8 MiB) each and `MEDIA_MAX_REFERENCE_TOTAL_BYTES` (12 MiB) in all, `MEDIA_MAX_REFERENCE_SIDE` (4096 px, read from the header), all checked before the call is paid for; no bytes in the context or an event. `media.generated` carries `references?` (`{ used, count, paths }`). New exports: `acceptReference`, `imageDimensions`, `MEDIA_REFERENCE_TYPES` and the four caps; types `IImageSize`, `IReferenceUse` (#136)

# 0.0.56 / 2026-11-29

### :tada: Enhancements
- A `search.engine` may answer `{ results, usage?, summary?, note? }` instead of a bare list (a bare list works as before): `usage` - what the search spent - is checked (`searchUsageOf`: whole non-negative counts, the total recomputed, reasoning within the output) and charged like the `google` provider's, a `usage` event of phase `'search'` that counts in `result.usage`, `agent.usage`, `sessionUsage` and against `limits`; `summary` follows the provider's rule; `note` (one line, at most `SEARCH_MAX_NOTE_CHARS`, cleaned) goes with every result list. New exports: `searchEngineAnswer`, `searchUsageOf`, `SEARCH_MAX_NOTE_CHARS`, `ISearchEngineAnswer` (#128)

# 0.0.55 / 2026-11-29

### :tada: Enhancements
- `askUser` (off by default): the model may ask the person ONE closed question with 2-6 options instead of guessing - the built-in `ask_user` tool, answered by your `onQuestion(request, { signal })` with a choice, the person's own words (`allowOther`) or a decline. At most `maxPerRun` (3) per run, helpers and subagents included; each waits `timeoutMs` (5 min) and the step's own time limit stops meanwhile; a stop ends the wait. Events `user.question-asked` / `user.question-answered` carry the labels picked, never the person's own words. The question and options are the model's text, cleaned of control and bidi characters: show them as plain text
- Under a call journal an answer of `{ park: true }` parks the turn until the person answers (the swarm's pending items)
- CLI: `AGENT_ASK_USER=on` prints the agent's question with numbered choices; type a number, your own answer when it allows one, or Enter to skip

# 0.0.54 / 2026-11-28

### :bug: Fixes
- A model that reasons without being asked to (Gemini 2.5+, GPT-5 and others, with no `thinking` in the config) is no longer cut off by a default output cap: once a stage's call reports reasoning tokens, that stage has no default cap for this agent, and a plan, a replanner decision or a pipeline's route call the default cap cut off while the model reasoned is repeated once without it (a `retry` event says why; what the cut attempt cost is counted). An executor step is not repeated. A cap you set yourself stays
- A run or a reconnect that arrives while the MCP tool list is being refreshed waits for the refresh and works on the new tools, instead of being refused with "Agent is refreshing tools; retry shortly"
- The planner is told that only names from the skills list go in `skills`, never a tool's name

# 0.0.53 / 2026-11-28

### :tada: Enhancements
- A stage may run on a ready AI SDK model object: `model` (top level and per stage) takes an `AgentModel` next to a provider spec, so a host builds the model its own way (`providerType` / `apiKey` become optional with it). A subagent in a worker thread still needs a spec and says so

### :bug: Fixes
- A run that failed or was stopped inside a step, or while writing the answer, resumes where it stood: its snapshot keeps the boundary it reached, and with a call journal the finished tool calls of that step are replayed instead of made again
- A parked run lists its pending items in the order of the calls (by journal position), whatever order their records were written in
- MCP tool output schemas are checked without code generation where the runtime forbids it (Cloudflare Workers and other runtimes without `new Function`)
- Sandbox (`run_js`): a guest timer never runs before its delay when the run's deadline is close, and a run that has ended is not entered again

# 0.0.52 / 2026-11-28

### :bug: Fixes
- With `persistence.journal`, `persistence.onRunStart` is no longer fail-open: a run whose start cannot be written ends as failed before its first step (an `error` event of phase `'plan'`, the snapshot `failed`). Such a run could never be resumed (no snapshot) nor started again under its id (it has journal entries), so a run replacing it would have repeated its tools' writes. Without a journal nothing changes: the write stays a warning

# 0.0.51 / 2026-11-28

### :tada: Enhancements
- Updated dependencies: ai
- Scale-out hooks, all optional (without them nothing changes): every event carries `seq` and `attempt`, a total order across crashes, and a resume records its attempt before it emits anything; `runLease` (acquire, renew, a lost lease aborts the run and writes nothing more, `lease.lost`); `sharedLimits` (`beforeModelCall` may delay or refuse every language-model call, `ModelCallRefusedError`; `afterModelCall` gets the usage); `createSubagentTool({ isolation: 'remote', dispatch })` runs a subagent elsewhere; `examples/scale-out-memory.ts`
- A call journal, `persistence.journal` (`append`, `load`; needs `loadRun`): every model response and tool result is on record before it is acted on, and a resume replays them instead of calling the model or the tool again (`journal.diverged` on the first mismatch)
- Parking: `onRequest` may answer `{ park: true }` and a tool may return `deferResult()`; the run parks at the end of the tool round with its pending items (`run.parked`, `result.parked`, status `'waiting'`) and `agent.run({ resumeFromRunId, answers })` goes on with the answers
- Pipelines: the graph scheduler and the route call are public (`preparePipeline`, `runPipelineGraph`, `pickPipelineRoute`), so a host can run every node its own way; the engine is deterministic by contract, and is its own entry, `@dudko.dev/agent/pipeline-engine`, which imports nothing
- `agent.run({ runId })`: a fresh run under the caller's id (refused when the id has a snapshot or journal entries); `isAuthError` exported

### :bug: Fixes
- Pipelines: a `join: 'all'` inside a loop around a fan-out started only one branch; edges back to a loop's head are now left out before the start-everyone fallback

# 0.0.50 / 2026-11-27

### :tada: Enhancements
- MCP skills: `read_skill_file` on a directory path (`.`, `templates/`) lists its direct children, for every kind of skill. An MCP skill is listed from the entry it was approved with; where the server declared `directoryRead`, `resources/directory/read` is asked only to see whether the skill changed there - what it lists beyond the entry is counted, never named, a file it no longer lists is marked `notServed`, and the server's skills are re-read before the next run
- MCP skills: `"dynamic"` skills (no checksums from the server), opt-in per server with `skills: { dynamic: true }`. Before the user is asked, the agent reads a copy of the skill (its `SKILL.md`, and every file where the server can list them) within bounds (512 files, 16 MiB, 64 directories, depth 8; 64 MiB per agent), computes the checksums itself and binds the consent to them; the model reads only that copy, from memory. Off by default: such skills are declined as before
- CLI: `MCP_SERVERS` takes `skills` (`true` or `{ "consent", "dynamic" }`, with `"protocol": "auto"` or `"modern"`) and `connectTimeoutMs` per server; before a server's skill reaches the model the REPL shows it - whose it is, its size, the first lines of what the model would read - and asks `[y]es / [n]o / [a]lways for this server`

# 0.0.49 / 2026-11-27

### :tada: Enhancements
- **Breaking for `config.search`:** the Brave, Tavily and SearXNG adapters are gone from the library. `search` takes your own `engine` function (a few lines for any provider), or `provider: 'google'` - Google Search through Gemini grounding, with its tokens reported under the usage phase `'search'`
- MCP 2026-07-28 per server: `protocol: 'legacy' | 'auto' | 'modern'` (`'legacy'` keeps the 2025 revisions, the default)
- MCP elicitation: a server may ask the user something during a tool call - `onElicitation(request, { signal })` (form or URL), with limits per call and run; events `mcp.elicitation-requested` / `mcp.elicitation-answered`. Off by default
- MCP 2026-07-28: when the `subscriptions/listen` stream ends it is opened again with backoff (10 failures in a row give up), and the tools are re-listed after a re-subscribe
- MCP skills (the `io.modelcontextprotocol/skills` extension, experimental): `skills: true | { consent }` per server, `mcpSkills` agent-wide. A server's skills join the catalog as `<server>/<skill>`, are read when needed, verified against the server's digests and loaded as third-party knowledge; `load_skill({ server, uri })` loads one the listing left out. The user is asked before a skill's text reaches the model (through `toolApproval.onRequest`; once per skill by default; autopilot does not skip it), and while one is active every tool that runs code is asked
- MCP OAuth: `registration: 'auto' | 'cimd' | 'dcr'` - a client ID metadata document where the server supports it (default), the document only, or dynamic registration only; `registrationKind()` says which one a stored client is
- Approval: a question waits 5 minutes by default (`toolApproval.timeoutMs`; `0` or `Infinity` = until the run is stopped); `onRequest` gets `{ signal }`. The CLI closes a question that ended without an answer
- Time spent waiting for a person (a consent prompt, a server's question) does not count against the step's or a subagent's time limit
- Sandbox: `timeoutMs` counts from the program's first instruction, not from the engine's start (a busy machine no longer fails short limits)

# 0.0.48 / 2026-11-26

### :tada: Enhancements
- MCP runs on the 2.x SDK (`@modelcontextprotocol/client` ^2.4, a dependency: nothing to install); the wire is unchanged (protocol 2025-11-25). Errors from the SDK lost the `MCP error <code>: ` prefix, and an authorization finished without stored discovery state is refused: authorize again
- A 403 `insufficient_scope` in the middle of a session: an interactive OAuth provider fails the call with the scope the server asked for, a non-interactive one asks again once
- Decision model: a question without a context is sent with its prompt as the state (the live API refuses an empty one); an option without a description is described by its id

# 0.0.47 / 2026-11-26

### :tada: Enhancements
- Model tiers: `executorTiers` (`light` / `standard` / `strong`) - the planner rates a step and the executor runs it on that tier's model; `escalation` retries a failed step on the next stronger tier (new event `step.escalated`)
- `web_search`: `config.search` with Brave, Tavily and SearXNG adapters or your own engine; results filtered by the egress policy and treated as untrusted text
- `decisionModel`: a decision model answers the replanner's continue / finish and a pipeline route, with a confidence threshold and fallback to the ordinary call (new event `decision`)
- Media: `config.media` - `generate_image`, `generate_speech`, `transcribe_audio` and transcription of audio attachments; files are written to the workspace, never sent to the model as bytes (events `media.generated`, `media.transcribed`)
- Dynamic subagents: `subagents: { dynamic }` - the model starts a helper (`spawn_subagent`) with a subset of its own tools, under depth, count and budget limits; `subagent.start` carries `parentId` and `depth`
- MCP: a server's `instructions` reach the planner and executor as third-party notes (`mcpInstructions`); `structuredContent` is handled and a result that breaks its `outputSchema` is passed on with a note instead of lost
- A replanner failure no longer ends the run: it continues with the existing plan (`replan.decision.failed`); abort and 401/403 still stop it
- Structured calls moved off the deprecated `streamObject` / `generateObject`
- `outputSanitizer` is now also called for a tool's structured value (an object, not a content array)

# 0.0.46 / 2026-11-26

### :tada: Enhancements
- Pipelines: `createPipeline` runs a graph of agents with conditions and loops, described in plain JSON
- Sandbox: `config.sandbox` gives the model `run_js` - its JavaScript runs in QuickJS (WebAssembly) in a worker thread with time and memory limits (optional peer `quickjs-emscripten`); CLI: `AGENT_SANDBOX`
- MCP OAuth: client ID metadata documents (`clientMetadataUrl`), `application_type`, the `iss` of the authorization response is checked (RFC 9207)
- MCP OAuth: enterprise-managed authorization (ID-JAG) with `createEnterpriseOAuthProvider` - client secret or `private_key_jwt`, `assertionAudience` / `assertionType`

# 0.0.45 / 2026-11-26

### :tada: Enhancements
- Updated dependencies: ai

# 0.0.43 / 2026-11-21

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai

# 0.0.42 / 2026-11-14

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, prettier

# 0.0.36 / 2026-11-07

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai

# 0.0.35 / 2026-10-31

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai

# 0.0.34 / 2026-10-24

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @modelcontextprotocol/sdk, @opentelemetry/api, ai, workers-ai-provider

# 0.0.33 / 2026-10-17

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, prettier, tsup, zod

# 0.0.32 / 2026-10-10

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @modelcontextprotocol/sdk, ai

# 0.0.30 / 2026-09-26

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @modelcontextprotocol/sdk, ai, prettier

# 0.0.29 / 2026-09-19

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, prettier, typescript, zod

# 0.0.28 / 2026-09-12

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, typescript, zod

# 0.0.27 / 2026-09-05

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, typescript, zod

# 0.0.26 / 2026-08-29

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, typescript, zod

# 0.0.25 / 2026-08-21

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, typescript

# 0.0.21 / 2026-08-14

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, typescript

# 0.0.20 / 2026-08-07

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, typescript

# 0.0.19 / 2026-08-01

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, @modelcontextprotocol/sdk, ai, typescript

# 0.0.18 / 2026-07-25

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, prettier, typescript, workers-ai-provider

# 0.0.16 / 2026-07-02

### :tada: Enhancements
- README: cross-link to the browser sibling package [`@dudko.dev/agent-web`](https://www.npmjs.com/package/@dudko.dev/agent-web)

# 0.0.15 / 2026-06-20

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, workers-ai-provider

# 0.0.14 / 2026-06-13

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, prettier

# 0.0.13 / 2026-06-06

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/azure, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/xai, ai

# 0.0.12 / 2026-05-30

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, ai

# 0.0.11 / 2026-05-23

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai

# 0.0.10 / 2026-05-15

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/xai, ai

# 0.0.9 / 2026-05-08

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, workers-ai-provider

# 0.0.8 / 2026-05-06

### :tada: Enhancements
- Updated dependencies: @ai-sdk/amazon-bedrock, @ai-sdk/anthropic, @ai-sdk/azure, @ai-sdk/deepseek, @ai-sdk/google, @ai-sdk/google-vertex, @ai-sdk/openai, @ai-sdk/openai-compatible, @ai-sdk/xai, ai, typescript, zod

