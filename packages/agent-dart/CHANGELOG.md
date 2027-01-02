# Changelog

## Unreleased

- A Cloudflare AI Gateway's speech asked for `wav` gives linear PCM in a WAV file
  (`encoding: linear16`, `container: wav`).
- **A transcription told what it is about to hear.** `HintedTranscriptionModel.transcribeHinted(
  audio, signal, language:, prompt:)`, implemented for OpenAI (`language`, `languages[]` of
  `gpt-transcribe`, a `prompt` for the `gpt-` models), Google (`language_codes`) and a Cloudflare AI
  Gateway's Whisper (`language`); `isoLanguageOf(tag)`. `transcribe` sends what it sent.
- **Undo what a background task did**, as in the browser core: `createTaskBoard(agent:, undo:
  true)` (or `TaskUndoOptions`; off by default) keeps, in memory only, what it takes to put a task's
  changes back - workspace files and what `run_js` writes there, the lessons of `save_skill` /
  `forget_skill`, app settings and actions (`createHostSettings`) and a tool of your own marked
  `withUndo`, which records with `toolUndoOf(options)` before it changes anything. `board.undoable(id)`
  says what would be put back, `board.undo(id, plan)` stops the task and puts it back, the last
  change first, leaving what the person or another task changed since, and answers with a
  `TaskUndoReport` (`renderTaskUndo` says it in words); `board.forgetUndo(id)` lets the saved
  versions go. `createTaskDispatcher(undo: TaskDispatcherUndo(...))` adds the tool `task_undo`,
  which acts only on the person's own words of the turn, under the chat's approval mode and rules.
  A consent request and its event say `undoable: true` when the call can be undone.
  `TaskInfo.undone` is the count once something of a task was put back. A change that failed is not
  put back (a tool says how one came out: `UndoRecord.settle`); several changes of one file with
  nothing written in between are one way back; and an undo needs the permission of the tool its way
  back amounts to - what the rules refuse is left and reported as `denied`, or `partly` where later
  changes of the thing went back (`TaskUndoPlan.partly` says it before). A new or a forgotten lesson
  of a `SkillStore` of your own is undoable only where the store says `RemovesOnlyWhatItSaved`. Two
  `VirtualFileSystem` objects are one workspace only where that is certain (the class itself over
  one store object and namespace; `UndoWorkspace` is what is known of one otherwise). An undo waits
  `waitMs` at most for another change of the same thing, or for its own way back (which is given a
  signal, `gaveUp`, and is not started twice), and then reports the thing `busy`
  (`TaskUndoReport.askAgain` where part of it did go back); `HostSettings.undo` throws
  `UndoStillBusyError` for an action another Undo is still taking back. A file or lesson write of
  a run that keeps no versions is not held behind an undo still waiting for its turn. With the option off nothing changes: no journal, no tool, the same
  prompts.

## 0.3.6

- An answer to a spoken request is written for the ear: a run with `RunOptions.byVoice` is also told
  that its answer is read aloud - the answer itself first, in a few short sentences, without where
  the facts came from or how it worked unless that was asked or changes what the person should do,
  and without lists of sources, links or addresses. As in the browser core.

## 0.3.5

- `createTaskDispatcher(openTasks:)`: while there are tasks that are not over with, `task_start`
  starts nothing and answers `open-tasks` with them, unless the call says `separate: true`; the
  model goes on with one through `task_steer`. The dispatcher's instructions and tool descriptions
  say that work asked for again is `task_steer`, not a second task. `TaskDispatcherOpenTask` is
  the new type.
- A run can be told that its request was spoken (`RunOptions.byVoice`: the words may be misheard)
  and how far the person heard the last answer read aloud (`RunOptions.readAloudUpTo`), as in the
  browser core.

## 0.3.4

_2026-12-31_

- `mcpToolKey(server, tool)`: the key a server's tool is mounted under, for a rule or a choice
  filed about it.
- **`limits.whenThinking: 'ceiling'` never asks for more than half the context window.** On a
  server with a small window the stage's largest default cap was more than a request can hold, and
  the server refused it.
- `siteEntryProblem`, `siteHeaderNameProblem` and `siteHeaderValueProblem` judge a site's headers
  without throwing, for a settings form, with `siteHeadersMax` and `siteHeaderMaxChars`.
- **A thinking level is sent to DeepSeek, Kimi, Qwen and your own server as the browser core sends
  it.** DeepSeek and Kimi models were sent levels they do not have (`'medium'`, `'xhigh'`); they
  now get an effort they have, or `thinking` on or off (README, "Where the Dart port differs").
  `'none'` reaches `qwen`, `cloudflare-gateway` and `openai-compatible` endpoints as
  `reasoning_effort: 'none'` (it was left out), so one that honours it stops thinking.
- **A site's own headers**, as in the browser core: `EgressPolicy(siteHeaders: [EgressSiteHeaders(
  host:, headers:, write:)])` (off by default) sets up access to one exact host - headers (a map or
  a function) that the library adds to `web_fetch`'s requests and the model never sees, with an
  answer that repeats a value masked and no redirect followed; `write: true` permits POST, PUT,
  PATCH and DELETE to that host, asked as a write with `ToolApprovalRequest.siteWrite`
  (`EgressSiteWrite`, header names only) and an "Always" for that host's writes alone. Where
  `web_fetch` can write to no site, a call with another method or a body is refused (`bad-method`:
  nothing is sent and nobody is asked), with or without `siteHeaders`.
- **Asking about a site that is not on the list**, as in the browser core:
  `EgressPolicy(ask: true, onAllowHost: ...)` (off by default) puts a `web_fetch` of a host that is
  not on the `allow` list to the person instead of refusing it - Once, Always (that host for the
  agent's life; the library stores nothing) or No. The approval request and its event carry `site`
  (`EgressSite`: `host`, `url`, from the validated URL).
- **Compaction works with a model that thinks**, as in the browser core. The summary call had a
  small output cap that the reasoning counts against (OpenAI, Gemini), so the summary came back
  empty, the transcript was left as it was with nothing said, and the same paid call was made again
  before every step and every run. The call now asks for no thinking where the provider takes that,
  a model that reasons gets no default cap, and an empty or failed summary is asked for once more.
  Without a summary what the run sends is shortened without a model, the text says so and
  `ContextCompactedEvent.fallback` is true; the stored transcript stays whole and the next run tries
  the summary again. A run asks a failing summary model once. `agent.compact()` without a summary
  returns `compacted: false`. `PerCallLimits(compaction: 0)` now means no cap (the call was sent a
  cap of 0, which no model accepts, so nothing was ever compacted).
- **Compaction leaves room for the answer.** The automatic threshold counted the prompt alone, so a
  long answer or deep thinking could overflow a small window it called fine. The threshold is now
  lower where the next answer (the stages' output cap, plus thinking when on) would not fit, keeping
  at most half the window, and is acted on only where folding can get under it; an explicit
  `thresholdTokens` is unchanged. `Agent.compactionThresholdTokens` and
  `compactionThresholdTokens(config, contextWindowTokens)` give the number.
- **Background tasks**, as in the browser core: `createTaskBoard(agent: () => agent)` runs goals as
  background tasks (`TaskBoard.start`, `list`, `get`, `send`, `stop`, `stopSubagent`, `wait`,
  `outcome`, `actions`: the calls a task made, kept after a stop), at most `maxConcurrent` (3) at once, under one budget they share (`limits`, changed
  by `setLimits` while tasks go: `budget.exceeded` with `scope: 'tasks'`, `LimitBreach.scope`). `TaskInfo.progress` and `summary`
  are made from the run's events without a model call; nothing a tool, a page or an MCP server
  returned can appear in them.
- **A dispatcher for background tasks**, as in the browser core: `createTaskDispatcher(board:, tools:)`
  gives a fast model that talks to the person the tools `task_start`, `task_status`, `task_steer`,
  `task_stop` and `task_result` (`TaskDispatcher.tools`, `execute`, `prompt`, `subscribe`). A task
  that ended with failures that still stand is never reported as a plain "Finished"; a call that
  failed and then worked with the same arguments, one the person refused and one that never ran are
  counted apart
  (`TaskAction.failure`, `TaskProgress.dropped`). The prompt tells the model to act only when it is
  addressed (`agentName`), a task's text comes marked as data, and
  no tool can approve anything.
- **Task board**: a site the person kept `web_fetch` from (`EgressPolicy.ask`) counts as refused by the
  person, with the run's later calls for it, not as a failed lookup. An answer belongs to the call
  with its id and its name, and arguments with a key that is no text are never taken for the same.
- **A message can reach the graph's nodes at work**: `OrchestratorConfig(steerNodes: true)` (off by
  default) lets the running nodes of the Orchestrator mode read `RunControl.send` at their next
  tool-calling round, not only at the end of the wave. A node is told to change only its own task
  and start no new work; the graph editor is told which nodes read it and which tools that change
  something they called since. That is an instruction, not a guarantee: a small model may still act
  on the message in several nodes.
- **A message sent to a graph's run is no longer lost with the graph editor's call**, as in the
  browser core. In the Orchestrator mode `message.delivered` came before the editor was asked: a stop
  during its call, a stop while its edit waited for approval, or a failed call lost the message, and a
  resume did not ask again. It is now delivered once the editor's decision about it is on record and
  the checkpoint is written; until then it is pending, and comes back in `RunResult.undelivered` (a
  task's too) when the run is stopped. An editor whose call failed is asked at the end of the next
  wave; after two failures in a row a message alone does not make it asked again. A checkpoint of the
  running graph keeps the pending messages (`queued` in `RunSnapshot.orchestrator`), and a resume
  after a crash queues them again. With `'message'` out of `reviseOn`, or no edits left, the message
  is delivered with the answer (`at: 'final'`, no longer `'step'`), or is in `undelivered` when no
  answer is written. With `steerNodes: true` the order is as it was: the message is taken, and said to
  be delivered, before the editor is asked.
- "No edits left" (`maxEdits`) is logged once a run, not at every wave.
- A name or path in the record of a turn (`[done: ...]`) loses every invisible character, the
  variation selectors and tags outside the BMP too.
- **Change to events, with or without a task board**: `StepToolCallEvent` / `StepToolResultEvent`
  carry `callId`, the id the tool was called with (null in the prompted tool mode);
  `ToolLoopCallbacks.onToolCallId`.
- **One closed question outside a run**, as in the browser core: `agent.decide(ClosedQuestion(...))`
  answers one of the options' ids, or null when there is no clear answer (it never throws). The
  decision model first, else a small model call; counted in `usage`.
- **The agent sets up its own app**, as the browser core's `host-settings` does:
  `package:dudko_agent/host_settings.dart` (`createHostSettings`, `HostSetting`, `HostAction`,
  `HostField`) gives the tools `get_app_settings`, `set_app_setting` and `run_app_action` for what a
  host declares. Every change is asked, whatever the approval mode, a rule or "always allow" say;
  helpers, subagents and graph nodes do not get the tools.
  `ToolApprovalRequest.change` and `tool.approval-requested`'s `change` (`ToolChangeView`) say what
  would change. `decideToolPermission(everyTime:)`, `AgentTool.mainRunOnly`,
  `AgentTool.consentEveryTime`.
- **Several runs at once.** A tool is told the session of its run (`ToolRunContext.sessionId`). A
  consent mode can be chosen for one run (`setToolApprovalMode(mode, forRun: (runId: id))`,
  `RunOptions(toolApprovalMode:)`, `toolApprovalModeOf`, `approveAppToolCall(runId:, mode:)`): a
  stricter one applies to every run at once, a looser one only to the run it is given to; the mode
  later runs begin with is loosened only by a choice made without `forRun`. A call
  waiting its turn on an MCP server behind another run's call does not spend its step's time, and
  says so (`mcp.call-waiting`, `mcp.call-resumed`).
- **A server's question during a subagent's tool call is a subagent's question**, as in the browser
  core. During a call of an in-process subagent's child, or of a host tool given to a worker
  subagent, it was asked as the run's own: it is now refused unasked while `elicitation.subagents`
  is off (the default), and the call fails. When it is on, the request and the events say which
  subagent asks, and a worker's host tool emits the `mcp.elicitation-*` events, which it did not.
  Such questions, a helper's and a nested subagent's too, count toward the one
  `elicitation.maxPerRun` of the run the host started.
- **A run started from a subagent's event holds none of its parent's session.** A run or a
  `compact()` the host started from an event of a subagent's run was taken for the subagent's and
  did not wait for the session its parent holds, so the two could write one transcript at once. It
  now waits, or throws `SessionBusyError`, like any other.

## 0.3.3

_2026-12-27_

- **A person's Cloudflare AI Gateway**, as the web app's: the provider `cloudflare-gateway`
  (`gatewayProvider`), `GatewaySpec`, `checkGatewayUrl`, the headers of its token and Access
  service token (`gatewayHeaders`), its `/compat/models` listing (`ListingConfig.gateway`), the
  Workers AI picture, speech and speech-to-text models (`GatewayImageModel`,
  `GatewaySpeechModel`, `GatewayTranscriptionModel`), and `gatewayModelGone` /
  `gatewayModelGated` for a listed model that is retired or waits for a licence.
  `ModelInfo.preferred` and `ModelInfo.gone` (`pickTiers` picks a gone one only when there is
  no other). `OpenAICompatibleModel(transformRequestBody:)`.
- `localeCompare` is exported: the order of model ids the listings and picks already use, for a
  host that lists them itself.
- **A server on another computer over plain http, where the host may**: `ServerSpec(plainHttp:)`,
  `checkLocalUrl` and `serverBaseUrl` take it (off by default: plain http only at `localhost` /
  `127.0.0.1`). For a native app or a command line; a page's browser blocks such a call anyway.
- **A thinking model on a server with a small limit of its own gets room to answer.** Some
  OpenAI-compatible servers answer 256 tokens when asked for no limit and return the reasoning as
  text, with no count of reasoning tokens.
  - A call counts as reasoning when reasoning tokens were reported, reasoning text came back or
    the answer came back empty, so a call the default cap cut off is made again on such servers
    too.
  - `limits.whenThinking: 'ceiling'` sends a stage that thinks that stage's largest default cap
    instead of no limit (`'provider'`, the default); the cut-off notice names it.
  - A step the default cap cut off before it wrote a word or called a tool is made once more. When
    every step of a run was cut off with nothing said, the run fails with the cap notice instead of
    answering "Step produced no output".
- **A refused model call is the run's error, not its answer.** When every step of a run ended in
  its model's error and called no tool, the run ends with that error (an `ErrorEvent` of phase
  `run`, no `FinalEvent`) instead of answering with the error quoted as if the assistant had said
  it, and the error is not kept in memory as something the agent said. When the answering stage
  writes an answer of its own, that answer stands.

## 0.3.2

_2026-12-25_

- **A key that Google or xAI does not know is said to be wrong.** They answer 400, not 401;
  `listModels` threw `server` ("try again later") and now throws `unauthorized`.
- `acrossPicks`: a role's reason is never "the same as" a role of another provider.

## 0.3.1

_2026-12-25_

- **Claude Opus 5.6 and Sonnet 5.6**: both always think, so thinking "off" sends the lowest effort
  instead of a setting they refuse, and neither is asked for a forced tool call.
- A provider's model listing counts as old after a day (`listingMaxAgeMs`; before: 7 days).

## 0.3.0

_2026-12-25_

- **Two OAuth renewals at once no longer sign the person out.** A server's silent renewals take
  turns; a call whose token was renewed meanwhile uses the new one; after `invalid_grant` the
  tokens are deleted only while the refresh token that was sent is still the stored one (another
  tab's new pair stays). No turn is held while a person signs in. `McpTransportAuth.unauthorized`
  takes `refused:`, the access token of the refused request (a host's own implementation has to
  add it); `mcpAuth` takes an optional `staleToken`.
- **Tokens and the registered client are bound to the authorization server that issued them.** Both
  are stored with its `issuer` (the MCP SDK's SEP-2352 stamp); when the MCP server names another
  authorization server they are read as absent there, and the client is registered anew. Records
  saved before are bound to the server on record at their first use, so nobody is signed out.
  Authorization server metadata is taken only if its `issuer` is the address it was looked up at
  (RFC 8414 3.3); for a server already on record, what is stored stays in use.
- **A client the authorization server no longer knows is registered again in the same flow**,
  instead of the person being sent there with the deleted id.
- **The message size bound also covers a line with no end** in an event stream.
- **A server that closes its notice stream at once is not asked again in a loop**: its `retry`
  counts as at least 1 s, and the attempts start afresh only after an event or 5 s of an open
  stream.
- An HTTP+SSE stream that ends while a request is being posted no longer leaves an unhandled error.
- A protected resource's `resource` must be the server's URL or a parent of it by whole path
  segments.
- **A step that fails after a write keeps the record of it.** An error past its retries or the step
  time limit left the blocked step with no tool calls, so the replanner could plan a write that had
  already happened again, or the answer said nothing was done. The step now keeps its calls and its
  summary names the writes that succeeded and those with no result; when the replanner revises the
  plan, the first step of the new one gets the result of an identical write from the record instead
  of running it again. With or without tiers. (`failedStepNote`; `StepWrites.open`.)
- **OpenAI reasoning models can be called over Chat Completions.** For the `openai` provider they
  are sent `max_completion_tokens` in place of `max_tokens`, and `temperature` only where
  `@ai-sdk/openai` 4.0.134 sends it (effort `'none'` on a model that takes sampling then). The
  search preview models are sent no `temperature`. Other OpenAI-compatible endpoints are as before.
- **The page context reaches the model when the memory is shared.** `RunOptions.context` was
  dropped on the way once the session relay's signal was added.
- **Stop and the time limit end what hangs.** A guarded fetch (`egress`, `web_fetch`) stuck in a
  TLS handshake is ended and its connection closed (the VM transport makes the handshake on a
  socket it keeps), a lookup that answers late connects nothing, and a host's transport that does
  not watch its signal is no longer waited for. Nor is a tool still going half a second after the
  signal fired: what it answers or throws later is dropped, it is reported as a failed call, and
  a write of it as of unknown outcome.
- **A time limit leaves nothing behind.** The timer and the listener of a call's time limit are
  let go when the call is over, so a CLI process does not stay alive until the limit and a
  long-lived signal does not collect listeners. New: `AbortSignal.dispose()`.
- **A provider's stream is bounded.** A line or a Server-Sent Event that never ended was held in
  memory without limit; past 64 MiB it is now refused with an `ApiCallError`.
- Response bodies of the decision, model listing and MCP calls are collected as bytes, not as a
  list of integers (8 bytes a byte).
- **A `VfsStore` can list its files without their content** (`VfsHeaderStore`, its
  `infos(prefix)`): `VirtualFileSystem.list` - the `fs_list` tool, a host's file list - asks it in
  place of `all`, which reads every file. Optional: a store without it works as before.
  `VirtualFileSystem.delete` also removes a file whose content can no longer be read.

## 0.2.4

_2026-12-24_

- **A base64 file with no padding opens.** `VirtualFile.bytes` and `.text` read an
  `encoding: 'base64'` file as the browser's `atob` does - no `=` needed, ASCII whitespace ignored,
  the bits left over in the last character dropped - and still in the url alphabet. Before, such a
  file was listed and could not be opened (a `FormatException`), and a store that decodes on write
  refused it. Padded input gives the same bytes as before; what is not base64 is refused as before.
  The sandbox's `readFile` and the media tools read files the same way.

## 0.2.3

_2026-12-18_

- README: a picture of the package at work, links to the live demo, the apps and the docs pages on agent.dudko.dev.

- MCP skills in a graph's node (mode `'orchestrator'`) or a helper the model started are judged
  on the RUN's scope - the servers the run has and the person's consent - not on the tools the
  node or helper was given (`SpawnSeed.mcpSkillSources`, `OrchestratorNodeDeps.mcpSkillSources`,
  `DynamicSubagentDeps.mcpSkillSources`): one with none of a server's tools can now load that
  server's skill (asked in its own run) and by URI from any server the run has. Loading one mounts
  none of the server's tools; a server the run does not have, or a skill the person refused, stays
  refused. It was refused before (no one could be asked), as in the browser core.

## 0.2.2

_2026-12-17_

- Speech and transcription for xAI and an OpenAI-compatible server, as the browser core builds
  them: xAI's `/tts` (`XaiSpeechModel`) and `/stt` (`XaiTranscriptionModel`), a compatible
  server's OpenAI routes at its `baseURL` (`OpenAISpeechModel` / `OpenAITranscriptionModel` with
  `provider: 'openai-compatible.speech'` / `.transcription`); the key in a header only, an error
  by its status only. They were refused before.
## 0.2.1

_2026-12-17_

- The Orchestrator mode's skills, as the browser core has them: the graph's planner is offered
  the run's skills (its SKILLS catalogue; a node's `skills` were all dropped as unknown before),
  and a node is given the run's skills as they are when it runs - the host's, the lessons the run
  holds and the MCP servers' (made at run time) - so the ones its brief names can be loaded, an
  MCP server's only after the person's consent. A node also works for the MCP skills its run acts
  on: a tool of its that runs code is always asked while one does (`OrchestratorNodeDeps.skills`,
  `OrchestratorNodeRun.mcpSkills`).

## 0.2.0

_2026-12-16_

- Anthropic structured output and tool choice as `@ai-sdk/anthropic` sends them
  (`anthropic_structured.dart`): native `output_config.format` where the model and the schema
  take it, the forced `json` tool (`any`, no parallel use) only where they do not, and `auto`
  in place of a forced choice on Opus 5.5, Sonnet 5.5 and Fable 5.1 / 5.2 and under a thinking
  budget - those models answered the planner's and the replanner's calls with a 400.
- Anthropic thinking as `@ai-sdk/anthropic` sends it (`anthropic_thinking.dart`): adaptive
  thinking with `output_config.effort` for a level on Claude 4.6 and later - Claude 5 refused the
  budget it was sent before -, a budget asked for there made adaptive, `'none'` where thinking
  cannot be turned off, a thinking model's own output limit as `max_tokens` when no cap is set, no
  `temperature` to a model that takes none, and the host's `anthropic.effort` in
  `output_config`. `ThinkingModeModel`: the tool loop keeps editing (and drops stale signed
  blocks) when the model thinks adaptively.
- Several instances of one store (the browser core's tabs): `sessionLock` (`wait` / `fail` /
  `off`, `SessionBusyError`), `sessionRelay` (`SessionRelayConfig`), `watchSession`, the storage
  notices (`StorageChange`, `postStorageChange`, `onStorageChange`), the events `session.busy` /
  `session.acquired` and `origin` on `message.queued` / `message.delivered`; the platform as a
  seam (`SyncTab`, `SessionLock`, `SyncChannel`, `SyncScope`, `SharedStore`) with
  `MemorySyncOrigin` and `singleInstanceSyncTab` here.
- The provider types `openrouter`, `qwen` and `kimi` (Qwen's and Kimi's two regions:
  `regionBaseUrl`); an assistant turn's reasoning sent back as `reasoning_content` the way each
  provider's AI SDK package sends it (DeepSeek, Kimi, Qwen, any OpenAI-compatible server), and no
  temperature for Kimi's fixed-sampling models.
- Your own OpenAI-compatible servers, several of them: `ServerSpec` (base URL, key ref, extra
  headers, tool mode, vision, window, image and speech models) with the app's rules for the base
  URL and the headers, and `ServerClient` that sends nothing outside the base.
- Model listings (opt-in per provider: `listModels`, `ListingConfig`): Google, Anthropic, OpenAI,
  OpenRouter, DeepSeek, Qwen, Kimi and your servers, normalised to `ModelInfo`; each response
  checked, capped and never redirected; the key read at each call, in a header only.
- The model choice of the app (`lib/src/models/`): the family tables, fitness, a provider's three
  roles, Auto across providers (opt-in: `ModelChoiceConfig.autoAcross`), the roles with the
  person's choices, the model menu's rows - its dated data generated from the app.
- `web_fetch` behind `config.egress` (off by default): a page fetched as text through a guarded
  fetch - on the Dart VM the Node core's boundary (its own DNS lookup, the connection pinned to the
  address that was judged, private and metadata ranges refused, allow / deny lists, every redirect
  judged again, size and time bounds); on the web the browser's `fetch`. `createGuardedFetch`,
  `checkEgressUrl`, `classifyAddress` and `createWebFetchTool` are public for a host's own tools.
- `web_search` behind `config.search`: a search engine of the host's or Google Search through
  Gemini grounding, the key read from the `CredentialStore` at each call; results cleaned, capped
  and de-duplicated.
- `promptCaching` as an object (`ttl`, `key`): Anthropic's system and rolling message breakpoints,
  OpenAI's `prompt_cache_key`.
- The action record: what a turn did (`[done: ...]`) kept in the session memory and after a
  compaction's summary; `RunResult.actionRecord`.
- `agent.chooseMode(...)` for a host that runs the stages itself, the `gateway` provider type,
  `MemoryCredentialStore`, `MemoryRunStore` and `VfsSkillStore`.
- Media tools: `generate_image`, `generate_speech` and `transcribe_audio`, each mounted only when
  its model is set (`imageModel`, `speechModel`, `transcriptionModel`: OpenAI, xAI, Gemini or an
  OpenAI-compatible server over plain HTTP, or a model object of yours). Audio given to a run is
  transcribed before planning; generated files go to the workspace. Events `media.generated`,
  `media.transcribed`.
- Page context (`pageContext`, `PageContextConfig`): what the user is looking at, cleaned, capped
  and passed to the stages as data, never in the system prompt. Event `page.context`,
  `RunResult.pageNote`.
- `decisionModelFromLanguageModel(model)`: a decision model from a ready Gemini or
  OpenAI-compatible model.
- `run_js` (`SandboxConfig`): the model runs JavaScript it wrote in a sandbox worker, never in the
  agent's isolate - the browser core's own worker on the web (`sandboxWebWorker`), an isolate per
  run on the VM (`sandboxIsolateWorker` with an engine you supply), killed at its time limit; the
  guest's file access goes through the consent gate.
- A subagent in another isolate on the Dart VM (`createSubagentTool(worker:, workerConfig:)`,
  `subagentIsolateWorker`, `serveSubagentWorker`): the browser core's worker protocol, the key read
  from the parent's credentials at each call, host tools run in the parent behind its consent gate.
- Anthropic from a Flutter web app: the browser opt-in header
  (`anthropic-dangerous-direct-browser-access`) is sent, as the web core does, so the request is
  no longer refused by CORS; a host's own headers still override it.
- The model tables: Claude Haiku 5 and later read with a 1M window, GPT Terra in the Balanced
  family.

## 0.1.0

The first release on pub.dev.

- The plan → execute → replan → synthesize loop of `@dudko.dev/agent-web`, ported 1:1: the same
  configuration fields, event names and shapes, prompts and decisions.
- Providers with your own key: OpenAI, Anthropic, Google, xAI, DeepSeek and any OpenAI-compatible
  endpoint; any `LanguageModel` you implement.
- Tools with a consent gate, call budgets and output caps; `ask_user`; skills and the agent's
  notebook; subagents; pipelines and the Orchestrator mode; the decision model; run checkpoints
  and resume.
- MCP over Streamable HTTP: OAuth 2.1, enterprise authorization (ID-JAG), elicitation, MCP skills.
- A model on the device: `createOnDeviceModel` over an `OnDeviceRuntime` you implement for your
  engine (no engine or native code in this package); the agent fits itself to its small window.
- Thinking levels (`none` to `max`), for the agent, a stage or one run (`RunOptions.thinking`),
  fitted to the model by the AI SDK's tables: Gemini 3 and later get a `thinkingLevel`, earlier
  Gemini a budget; OpenAI's own models the effort they have (a level a model lacks becomes the
  nearest lower one, else the nearest higher). Over Chat Completions an OpenAI model that refuses
  function tools together with reasoning is sent `reasoning_effort: 'none'` with tools, and one
  that has no `'none'` throws `UnsupportedFunctionalityError`.
