# CLAUDE.md

> `packages/agent-dart` — the Dart package `dudko_agent` (pure Dart, no Flutter): the port of the
> browser core `@dudko.dev/agent-web`. The root `CLAUDE.md` has the workspace rules; this file is
> about this package only. Not an npm package: no `package.json`, nothing in `release-plan.mjs`;
> on pub.dev under the publisher `dudko.dev`, published only by `publish-pub.yml` on a
> `dudko_agent-v<version>` tag - `PUBLISHING.md` has the release steps and the owner's one-time set-up.

## The rule

A 1:1 port of `packages/agent-web/src`: the same config field names, event names and shapes
(`toJson()` = the TypeScript object, optional fields left out), the same prompts word for word
(the role phrases "You are the PLANNER / EXECUTOR / REPLANNER / SYNTHESIZER"), the same defaults
and decisions. A change to the browser core's behaviour that this package has ported is made here
too, in the same pull request; a difference that cannot be avoided goes in the README ("Where the
Dart port differs").

## Layout

- `lib/src/` — `events` (sealed `AgentEvent`), `loop_types`, `config` (+ the output caps),
  `limits`, `parse`, `prompts`, `thinking` (the levels up to `'xhigh'` / `'max'`; a run's own level is
  `RunOptions.thinking`, laid over the config by `config.dart`'s `withRunThinking` - a stage's
  `stageThinking` entry kept, the run's helpers given it through `SpawnRun.thinking`), `tiers`, `run_errors`, `wait_clock`, `abort` (the
  port's AbortController / AbortSignal), `json`, `logger`.
- `lib/src/llm/` — `model` (THE seam: `LanguageModel`, messages, stream parts), `generate`
  (text, stream, structured output), `tool_loop` (native + prompted), `context_editing`.
- `lib/src/providers/` — `openai_compatible`, `anthropic`, `google`, `registry`
  (`ProviderModelSpec`, `StageOverride`, `CredentialStore`, `registerProvider`), `http_util`
  (JSON POST with the retry rule, the SSE reader), `reasoning` (the AI SDK's
  `map-reasoning-to-provider.ts`: a level a model lacks → the nearest lower, else the nearest
  higher; a level's budget), `anthropic_thinking` (the thinking, effort, sampling and output
  columns of `@ai-sdk/anthropic`'s model catalog, its family rules for an unlisted id, and the
  thinking checks of its request: adaptive + `output_config.effort`, or a budget),
  `anthropic_structured` (native structured output or the forced `json` tool, the schema checks
  and relaxation, `auto` where a forced `tool_choice` is refused), `google_thinking` (the
  thinking columns of `@ai-sdk/google`'s model catalog and its rule for an unlisted id:
  `thinkingLevel` or `thinkingBudget`) and
  `openai_reasoning` (the `reasoningEfforts` column of `@ai-sdk/openai`'s catalog, Chat
  Completions' rule) - COPIES of the SDK's tables, each file's header names the version: update
  them from the SDK's source when the browser core's SDK version moves, never by hand from
  memory; `test/providers_test.dart` pins the request bodies, every branch mutation-checked.
- `lib/src/providers/` (the app's providers, `apps/app/src/providers/`) — `model_info`
  (`ModelInfo`, `Listing`, provider ids: a built-in one or a server's `local:<id>`, `ProviderError`
  with the app's codes), `server` (`ServerSpec`: the person's own OpenAI-compatible servers -
  `checkLocalUrl`, `isUnderBase`, the header rules, `ServerClient`; the port of `local.ts`,
  `local-url.ts`, `servers.ts`), `listing` (`listModels`, `ListingConfig`, the parsers of
  `list/*.ts` with zod's rules, `requestListingJson`: no redirect, the size cap, JSON only - a
  security boundary, `test/providers_listing_test.dart`). `registry`'s `openrouter` / `qwen` /
  `kimi` types and `openai_compatible`'s `ReasoningHistory` (`reasoning_content` as each AI SDK
  package sends it - `@ai-sdk/deepseek` 3.0.94, `@ai-sdk/moonshotai` 3.0.100,
  `@ai-sdk/openai-compatible` 3.0.100: update from their source when the browser core's SDK moves)
  (`test/providers_app_test.dart`).
- `lib/src/models/` — the app's model choice (`apps/app/src/models/{families,classify,tiers,rank,
  roles,fitness,quick}.ts`), pure: `families`, `classify` (each provider's `classify` / `isChat`),
  `fitness`, `tiers`, `rank`, `roles`, `quick`, `choice` (`ModelChoiceConfig`: the host's
  switches), `order` (JavaScript's stable sort, `||` and `localeCompare`). `data.g.dart` is
  GENERATED from the app's TypeScript by `tool/gen_model_data.mjs`, with the app's recorded
  listings and `test/fixtures/models/golden.json` (what the app's own functions give on them):
  never edit them by hand - change the app, run the script; `dart:gen-check` (in CI) fails while
  they are stale. `test/models_golden_test.dart` holds the port to the golden field for field,
  `test/models_choice_test.dart` is the app's own tests ported. A change to the app's model
  choice or listings is made here too (the golden goes red until it is).
- `lib/src/providers/on_device.dart` — a model ON the device (the port of `providers/webllm.ts`
  as a seam: `OnDeviceRuntime` / `OnDeviceSession`, `OnDeviceLanguageModel`, `createOnDeviceModel`,
  `preloadOnDeviceModel`, `unloadOnDeviceModel`). NO engine and no native dependency here, ever: an
  engine is the host's. `lib/src/context_window.dart` is the port of `context-window.ts`
  (`contextWindowOf`, `fitCompactionToWindow`; the runner fits the compaction to the smallest
  model window). `OnDeviceModel` (in `llm/model.dart`) is the marker `selectToolMode`,
  `capabilities` and `contextWindowOf` read. `test/on_device_test.dart` (a scripted runtime: no
  model file in a test).
- `lib/src/tools/` — `tool` (`AgentTool`, `defineTool`, catalogue, prompted dispatch), `schema`
  (the JSON Schema subset checker), `approval`, `wrap`, `ask_user`, `mode`.
- `lib/src/tools/egress.dart` (`config.egress`, `web_fetch`, `egress.request`: the policy, the
  address classes, the URL and redirect rules, the guarded fetch, the tool - the names of the
  TypeScript cores' `tools/egress.ts`) with `egress_io.dart` (the Dart VM's transport: the Node
  core's `safe-fetch.ts` - own lookup, the socket opened to the judged address through
  `HttpClient.connectionFactory`, TLS against the name, IP literals judged again at the connect)
  and `egress_stub.dart` (the web: `package:http`'s browser client; the browser is the boundary).
  The conditional import is the ONLY place `dart:io` may appear in `lib/`: the package compiles
  for the web. `lib/src/tools/web_search.dart` (`config.search`, `web_search`: the port of
  `web-search-shared.ts` + `web-search.ts` - the caps, the cleaning, the Gemini grounding request
  and parser, the key from the `CredentialStore`, the search API's own egress policy).
- `lib/src/caching.dart` (`promptCaching`: `resolveCaching`, the provider options a stage call
  carries; the breakpoints are placed by `providers/anthropic.dart`, the routing key by
  `providers/openai_compatible.dart` for OpenAI only) and `lib/src/llm/preserved_thinking.dart`
  (`hasSignedReasoning`: with a signed block the tool loop is append-only).
- `lib/src/agent/` — `planner`, `executor`, `replanner`, `synthesizer`, `runner` (`createAgent`,
  `Agent.run`), `control` (`RunControl`), `internal`, `schemas`, `triage`, `persistence`
  (`RunSnapshot`, `RunPersistence`, the checks of a resume).
- `lib/src/subagent/` — `dynamic_shared` (the rules of `spawn_subagent`: input, narrowing, depth,
  budgets, the gate, the event tree - a privilege boundary), `dynamic` (the tool, the helper's
  seed: one consent state and one count for the tree), `tool` (`createSubagentTool`, in-process
  or in a worker), `protocol` (the worker protocol's messages, `SubagentWorkerConfig`,
  `ProxiedToolSpec`), `worker` (`serveSubagentWorker`: the child side), `workers` (conditional:
  `subagentIsolateWorker` on the VM, a refusal on the web).
- `lib/src/decision.dart` (the judge: threshold, options, timeout), `decision_logprobs.dart`,
  `decision_provider.dart` (the spec, the three Decisions APIs over HTTP, the guarded post - a
  security boundary), `agent/triage.dart` (`planning: 'auto'`),
  `agent/decide.dart` (`Agent.decide`: a port of `agent/decide.ts`, `test/decide_test.dart`), `tools/search.dart` (`find_tools`).
- `lib/src/pipeline/` — `engine` (the definition, `validatePipeline`, the non-backtracking
  `matches` matcher, the wave scheduler `runPipelineGraph`; deterministic, no clock or timers -
  the TypeScript engine's rules), `pipeline` (`createPipeline`, the route call, `checkNode`,
  `beforeNode`, `PipelineControl`, `nodeResolver`).
- `lib/src/agent/orchestrator_shared.dart` (the Orchestrator mode's pure rules: settings,
  normalize, checks, secrets, the definition, `lastPassRoute`, `judgeNodeVisit`,
  `renderGraphFailure`, edits, what widens, the prompts - the port of the file both TypeScript cores
  share, word for word) and `orchestrator.dart` (the graph plan call, a node as a helper of the run,
  the graph on the engine, the reviser at the waves' pauses); the runner wires `mode`. The person's
  message reaches the nodes at work through `SpawnSeed.steer` (`RunControl.peek`: the queue stays for
  the wave's boundary); `OrchestratorConfig.steerNodes`, off by default, as in the other three cores.
- `lib/src/agent/tasks.dart` and `task_progress.dart` - ports of the browser core's `agent/tasks.ts`
  and `task-progress.ts`: `createTaskBoard`, runs as background tasks. The shared budget is
  `RunControl.budget`, asked by the runner's `breach`. `test/tasks_test.dart`, the same cases.
- `lib/src/agent/task_dispatcher.dart` - a port of `agent/task-dispatcher.ts`: `createTaskDispatcher`,
  the tools of a fast model over a board. A security boundary: a test per guard and a mutation check
  (`test/task_dispatcher_test.dart`, the same cases). `test/fixtures/task_dispatcher.json` holds the
  prompt and the declarations; the browser core's test reads it too.
- `lib/src/mcp/` — MCP over Streamable HTTP (the browser core's `mcp/`): `shared` (a port of
  `mcp/shared.ts`, word for word: instructions, structured results, protocol modes), `transport`
  (the wire of both revisions, the bounds), `listen` (the `subscriptions/listen` supervisor),
  `sse_reconnect` (a port of `mcp/sse-reconnect.ts`: a dropped HTTP+SSE stream opened again - the
  backoff, the state, the three failures and their sentences; `connect.dart` wires it,
  `test/mcp_sse_reconnect_test.dart`), `skills` (a port of `mcp/skills.ts`: the entry rules, names, caps, files, by URI, consent,
  directories, snapshots, `McpSkillCatalog`), `skills_client` (the MCP SDK's `SkillsClient`: list,
  get, the verified read, directory reads, the frontmatter reader); the core's `skills.dart` holds
  the MCP skills' place in the catalog (`createMcpSkills`, `acquireMcpSkill` - the consent),
  `oauth` (discovery, CIMD / DCR, PKCE, state, iss, refresh, `McpOAuthStorage` keyed by the
  server; `McpAuthProvider`, what a server's `authProvider` takes), `enterprise_oauth` (a part of
  `oauth`: a port of `mcp/enterprise-oauth.ts`, ID-JAG) and `jws` (its assertion's signatures), `elicitation` (a port of `mcp/elicitation.ts`: the form, the answer, the caps, the two
  drivers), `connect` (`connectMcpHttp`: mounting, names, results). Tests against the TypeScript
  cores' own test servers (`test/mcp_test.dart`, `test/helpers/mcp_servers.ts` - Node starts
  `packages/test-servers`).
- `lib/src/sandbox/` — `config.sandbox`, `run_js`: `engine` (the agent's side of the TypeScript
  cores' `sandbox/engine.ts`: limits, prompt sentences word for word, the module resolver,
  `sanitizeSandboxResult`, the worker protocol - `runInWorker`, `serveSandbox` - message for
  message), `files` (`sandbox/files.ts`: the binding to the file tools, the gate under their
  names), `sandbox` (`createSandbox`, the tool), `workers` (`sandboxWebWorker` - the browser
  core's own sandbox worker through `dart:js_interop` - and `sandboxIsolateWorker` - an isolate per
  run; a conditional export, `dart:isolate` only in `workers_io.dart`). NO JavaScript engine here,
  ever: the engine is the host's (a `SandboxGuest`) - on the VM `packages/agent-dart-quickjs`
  (`dudko_agent_quickjs`, QuickJS by FFI, its own package). A change to the worker protocol or to
  `SandboxGuest` runs that package's tests too. `test/sandbox_test.dart`.
- `lib/src/tools/media.dart` (`config.media`: `generate_image`, `speak`, `transcribe`, the
  attachments' transcripts - the port of `tools/media.ts`), `tools/media_shared.dart` (a port of
  `media-shared.ts`, word for word: the caps, the byte checks, the file names, the picture shown
  once), `tools/media_fit.dart` (the reference fitter on `package:image` (MIT): in an `Isolate` on
  the VM, in the calling isolate on the web - `media_fit_runner_io.dart` / `_stub.dart`) and
  `providers/media_models.dart` (the image, speech and transcription models over HTTP, OpenAI, xAI and
  Google: the key read at each call from the `CredentialStore`, in a header only, a provider's
  error reduced to its status, the response capped). `lib/src/page_context.dart` (a port of
  `page-context.ts`: `RunOptions.context`, `RunControl.send(text, context:)`, the cleaning, the
  caps, the framing as data in the user prompt, `page.context` with the keys only).
  `llm/preserved_thinking.dart` also holds the signed-thinking guard of ADAPTIVE thinking
  (`createSignedThinkingGuard`: the blocks before an edited message dropped; manual thinking stays
  append-only), `caching.dart` `withRollingBreakpoint`, `decision_provider.dart`
  `decisionModelFromLanguageModel` (the decision model from the run's own `LanguageModel`).
  Tests: `test/media_test.dart`, `test/page_context_test.dart`, `test/caching_test.dart`.
- `lib/src/skills.dart` (`Skill`, `defineSkill`, SKILL.md, the index and the active instructions,
  `load_skill` / `read_skill_file`) and `lib/src/learning.dart` (the notebook: `save_skill` /
  `forget_skill`, the guards, `SkillStore`) - ports of `skills.ts` (its non-MCP part) and
  `learning.ts`; the runner wires the skills into the stages. `test/skills_test.dart`.
- `lib/src/memory/` — `action_record` (the port of `memory/action-record.ts`: the runner's
  "[done: ...]" record, cleaned and capped; the runner feeds it from `emit`, `rememberTurn` keeps
  it; its note and `hasActionRecord` stay in `prompts.dart`, and NO top-level string constant is
  added to a file `packages/agent-rust/tools/gen_texts.py` reads without regenerating the Rust
  texts), `runs` (`MemoryRunStore`), `store` (`ContextStore`, `MemoryStore`), `compress` (`estimateTokens` - a
  deliberate copy of the TypeScript estimate: `test/core_test.dart` pins the same numbers).
- `lib/src/sync/` — several instances of one store (the browser core's `sync/`): `tab` (the seam:
  `SyncTab`, `SessionLock`, `SyncChannel`, `SyncScope`, `SharedStore`), `session` (the lock's name,
  `acquireSessionLock`, the relay protocol and its caps, `startSessionRelay`, `watchSession`; a
  helper inherits its run's locks through a Zone), `notices` (`StorageChange`), `memory_sync`
  (`MemorySyncOrigin` for tests, `singleInstanceSyncTab`). Pure Dart: the file lock of a desktop
  lives in the Flutter package (`dart:io` stays in egress here). The runner wires `sessionLock` /
  `sessionRelay`. `test/session_lock_test.dart`.
- `bin/conformance_harness.dart` — the agent-protocol core-conformance harness (core `dart`).
- `test/` — `package:test`; `test/helpers/scripted_openai.dart` is the scripted OpenAI-compatible
  endpoint (the twin of `packages/agent/tests/helpers/openai-server.ts`).

## Commands

```bash
pnpm nx run-many -t dart:analyze dart:format-check dart:test -p agent-dart
pnpm nx run agent-dart:dart:conformance     # agent-protocol's core scenarios, harness `dart`
pnpm nx run agent-dart:dart:gen-check       # the model choice's generated data and golden
```

Without nx, in this folder: `dart pub get`, `dart analyze --fatal-infos`,
`dart format --output=none --set-exit-if-changed lib bin test`, `dart test`; the model choice's
data and golden are written by `node tool/gen_model_data.mjs` (needs the workspace installed).
Releases to pub.dev: `PUBLISHING.md`. The README is a page of the site (`/docs/dart/`, generated by
`apps/site/scripts/sync-docs.mjs`): nothing for maintainers in it - no build commands from the
monorepo, no release steps; they belong here. No docs page links the Flutter app's web address
(`/app-flutter/`: `apps/site/tests/app-flutter.test.ts` counts those links), so the README names
it as text and links Google Play.

`docs/architecture.svg` is the README's diagram (the same layout for the four cores:
`packages/agent`, `agent-web`, `agent-dart`, `agent-rust`); `docs/architecture.png` is it rendered
in Chromium at device scale 2 with the Inter font (`page.screenshot` of the SVG at 1200x640) - the
README shows the PNG by its `raw.githubusercontent.com/.../main/` address, so pub.dev shows it too.
Change the SVG and render the PNG again in the same pull request.

The targets are named `dart:*` ON PURPOSE: `pnpm check` and the Checks job run `typecheck`,
`format:check`, `build` and `test` on every project, and those machines have no Dart SDK. CI runs
these in `ci.yml`'s "Dart core" job (the SDK pinned there). Dart's formatter, page width 100
(`analysis_options.yaml`); `dart analyze --fatal-infos` clean.

## Security guards

The consent gate (`tools/approval.dart`), the call budget, the output cap and the write guard
(`tools/wrap.dart`), `ask_user` (`tools/ask_user.dart`), the run-level limits, the wait clock and
the subagents' rules (`subagent/`: refused keys, narrowing, depth, the shares of budgets, a
helper's calls counted up the tree, the shared consent state - `test/subagent_test.dart`; a
subagent in an isolate: the key read here and refused when missing, host tools behind the
parent's gate, the child's gate never asking, only allow / deny rules crossing, a stop told and
the isolate killed, the caller's wait clock followed - `test/subagent_worker_test.dart`) and the
decision model's (the threshold and the options, the guarded post's origin / private address /
redirect / size / time, the spec's validation, triage's safe side - `test/decision_test.dart`) and
the checks of a resume (`test/persistence_test.dart`) and the pipeline engine's (the caps, the
`otherwise` rule, the condition input bound, the join deferral, the pass rule, the pattern bounds -
`test/pipeline_engine_test.dart`) and the Orchestrator mode's (unknown names dropped, the caps,
reachability, a last node, loops with a way out, review routes, the human node, secrets, frozen
nodes, enqueue only from nodes that ran, what widens, the consent gate of an edit, `maxEdits`, the
replay of edits and visits on resume, a node's tools, the snapshot's shape, the last pass, a
failed visit - `test/orchestrator_shared_test.dart`, `test/orchestrator_agent_test.dart`) and MCP's
(the tool keys and the 64-character limit, the page cap and the repeated cursor, the message size
bound, HTTP+SSE's endpoint on the stream's own origin and its 2025-only rule, the request
deadline, `readOnlyHint` to the gate, the instructions' quoting, caps and
stages; OAuth's state, PKCE, the token bound to its server, `iss`, https only, `cimd` / `dcr`, the
refresh before the connect and on a 401 - `test/mcp_test.dart`; one silent renewal at a time,
the compare before a delete, no turn while a person signs in, the issuer binding and the
metadata's `issuer`, a forgotten client registered again, the resource by whole path segments, a
line with no end, the notice stream's least delay and when its attempts start afresh, the HTTP+SSE
waiter - `test/mcp_guards_test.dart`; MCP skills' entry rules, names,
caps, file paths, URI and server checks, the consent decision and its key bound to the digests,
the verified read (size, digest, frontmatter), a person asked before any text enters the context
(one question per skill and run, nested ones on their own), a refused skill never active, the
directory drift counted and never named, the snapshot's bounds and its copy served from memory,
code always asked while an MCP skill acts - `test/mcp_skills_test.dart`; enterprise authorization's grant
target from checked discovery only, nothing to the authorization server after a bad IdP answer, no
redirect followed, the redaction in errors and logs, nothing but the access token stored, the
options' rules, the assertion's claims and signatures - `test/mcp_enterprise_test.dart`; elicitation's form, answer, caps,
time limit, helper refusal, link check, names-only events, no capability without a handler -
`test/mcp_elicitation_test.dart`) and a model on the device's (nothing loaded until asked, an
unsupported device never reaching the runtime, an unload during a load freeing what it built, one
generation at a time, a stop cancelling the runtime's stream, the window never above the model's -
`test/on_device_test.dart`) and learning's (the secret scan in the text and in a source's
query, the name / description / size / count caps, a host's skill never overwritten, forgotten or
shadowed, a URL without its query, the preamble, the gate, the event without the instructions, a
helper without the notebook - `test/skills_test.dart`; `VfsSkillStore`'s name check before a
path is built - `test/action_record_test.dart`) and web fetch's (`test/egress_test.dart`, every
test named `guard: ...`: the address classes - private, metadata and never-routable, IPv4 inside
IPv6 -, https / port / method / credentials, deny over allow and the exclusive allow list, the
internal-looking name, the non-canonical host, every DNS answer judged, a denied CIDR against
what a name resolves to, the connection pinned to the judged address, every redirect hop judged
again and never downgraded, credentials dropped across origins, the size cap - declared, streamed,
decompressed -, the time limit over headers and body, TLS against the name, a host's transport
still under the URL checks, the content types, the event without the query, the refusal event,
off by default, read-only only with named hosts, a helper without the tool) and web search's
(`test/web_search_test.dart`: the key in a header and nowhere else - URL, event, error, result -,
read at each call, redacted from an error, the API's error text never passed on, the policy
bound to the API's host - POST, no redirect, size, time, a private address only on request -,
the caps on query and count, results cleaned, capped, de-duplicated and filtered by `egress`, the
usage shape, exactly one of `engine` / `provider`, a helper without the tool) and the action
record's (`test/action_record_test.dart`: only the runner's record has the mark's shape - the
user's, the model's and a summary's look-alikes made harmless -, one line, no bracket, nothing
invisible, the caps, never a person's words) and media's (`test/media_test.dart`: the key read at each call, in a header only - never the
URL, an event, an error -, an inline `apiKey` refused, the provider's error text never passed on,
the response cap, the budget charged on a failure, the time limit, the prompt's checks, the
written bytes checked against their type, the folder and the file name, never an overwrite, a
reference picture's size, kind and path (a text file, an escape, a missing file) before the call is
paid for, the transcript fenced and its fence never closable, audio that only claims to be audio
refused, the picture made shown once and never to a text adapter, a helper without the tools) and
page context's (`test/page_context_test.dart`: invisible characters, key names, value types, the
caps, include / exclude, `maxChars`'s range, every line prefixed as data, the user prompt never
the system prompt, the event with the keys only) and the sandbox's (`test/sandbox_test.dart`: the limits floored and capped, modules only by
workspace path, never above the root, three extensions, the result bounded and re-parsed on the
agent's side, the hard kill at `timeoutMs` + the grace, the start bound, the clock stopped while a
file call is served, a stop, a file call without files refused, a crashed worker, the guest's file
operations only for mounted tools and through the gate under their names, paths, sizes and kinds,
code XOR entry and its size, `codeExecution`, the isolate killed, the prompts' sentences only for the
sandbox's own `run_js`, a helper without a sandbox) and the signed-thinking rule of the tool loop
and the adaptive guard (`test/caching_test.dart`) and the listings' (`test/providers_listing_test.dart`, every test named
`guard: ...`: the key in a header only - never in a URL, a body or an error -, read at each call,
no redirect followed, the body capped declared and streamed, JSON only and no HTML, a page that
does not fit refused and an item dropped, Google's page loop bounded, a server's 5,000 models,
a region or a provider not enabled refused before anything is read or sent) and the person's
servers' (`test/providers_app_test.dart`, `guard: ...`: the base URL's rules, what is under the
base, the window, the server id, no key no header, the header names and values and their count,
`ServerClient` refusing outside the base, a region not the provider's) and the session lock's
(two holders never at once, a dead holder's lock freed, a notice never the data and of the right
shape, the relay's caps, rate and checks, only the holder's answers believed -
`test/session_lock_test.dart`) and what a dispatcher model reads of a background task
(`agent/task_progress.dart`: counts, the first plan's titles cleaned and capped, catalogue names, an
MCP tool by its server's label, nothing else - `test/tasks_test.dart`, `guard: ...`):
each guard has a test, and a change to one needs a mutation check (break it, see a test fail).
