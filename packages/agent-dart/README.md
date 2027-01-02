# dudko_agent (Dart)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/dart/) · [pub.dev](https://pub.dev/packages/dudko_agent) · [the Flutter chat](https://agent.dudko.dev/docs/flutter/) · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent-dart)

A **plan → execute → replan → synthesize** LLM agent in pure Dart - the Dart VM, Flutter on
every platform (mobile, desktop) and Flutter web. It is the port of the browser core
[`@dudko.dev/agent-web`](../agent-web): the same configuration fields, the same event names and
shapes (`toJson()` gives exactly the objects the TypeScript core emits), the same prompts and the
same decisions. Bring your own key: every call goes from the app straight to the provider.

No Flutter dependency: this package is the engine. The Flutter package (secure key storage, a
local database, the chat UI) builds on it.

![How dudko_agent works: the models on the left - your own key over HTTP, your own server, or an engine on the device - one run in the middle - plan, execute, replan (back to the next step or a revised plan), synthesize - with typed events streaming out of every stage; tools, memory and keys below; on the right the Flutter chat that runs it in the app or talks to an agent on a server](https://raw.githubusercontent.com/dudko-dev/agents/main/packages/agent-dart/docs/architecture.png)

## A chat UI for it

The core streams typed events and takes messages, tool consent and answers to its questions; its
UI is the Flutter package [`dudko_agent_flutter`](https://agent.dudko.dev/docs/flutter/) (Android,
iOS, macOS, Linux, Windows and the web):

- **`LocalAgentController`** runs this core in the app, on the device: every model call goes from
  the app straight to the provider with the person's own key, kept in the platform's secure
  storage. The package's chat widgets show the plan, the steps, every tool call, the consent
  prompts and the answer.
- **`RemoteAgentController`** puts the same widgets in front of an agent on a server - any backend
  that speaks agent-protocol over HTTP + SSE: the Node agent's
  [swarm gateway](https://agent.dudko.dev/docs/deploy/), the
  [Rust crate's gateway](https://agent.dudko.dev/docs/rust/), or your own.

The same loop in a browser tab is [`@dudko.dev/agent-web`](https://agent.dudko.dev/docs/browser/),
with its chat for [React](https://agent.dudko.dev/docs/react/),
[any page](https://agent.dudko.dev/docs/element/) (`<dd-agent-chat>`),
[Vue](https://agent.dudko.dev/docs/vue/), [Angular](https://agent.dudko.dev/docs/angular/) and
[Svelte](https://agent.dudko.dev/docs/svelte/).

See it run: the app "AI Agent by dudko.dev" is this core and the Flutter package -
[on Google Play](https://play.google.com/store/apps/details?id=dev.dudko.agent), and in a browser
at agent.dudko.dev/app-flutter/
([its source](https://github.com/dudko-dev/agents/tree/main/apps/app-flutter)).

## Use

```dart
import 'package:dudko_agent/dudko_agent.dart';

final agent = await createAgent(AgentConfig(
  model: const ProviderModelSpec(
    providerType: 'anthropic', // 'openai' | 'google' | 'openai-compatible' | 'xai' | 'deepseek'
    model: 'claude-haiku-4-5',
    credentialRef: 'anthropic', // the key is read from `credentials`, never kept in the config
  ),
  credentials: myCredentialStore, // implements CredentialStore
  tools: {
    'lookup': defineTool(
      description: 'Look up an order by id.',
      readOnly: true,
      inputSchema: const {
        'type': 'object',
        'properties': {'id': {'type': 'string'}},
        'required': ['id'],
      },
      execute: (input, options) async => lookup((input as Map)['id'] as String),
    ),
  },
  toolApproval: ToolApprovalConfig(
    mode: ToolApprovalMode.askWrites,
    onRequest: (req, ctx) async => ToolApprovalDecision(await askThePerson(req)),
  ),
));

final result = await agent.run(
  'Where is order 42?',
  RunOptions(onEvent: (event) => print(event.toJson())),
);
print(result.finalText);
```

One run can think at another level than the config's: `RunOptions(thinking: 'high')` replaces
`config.thinking` for that run (a level - `'none'`, `'minimal'`, `'low'`, `'medium'`, `'high'`,
`'xhigh'`, `'max'` -, `true`, a `ThinkingConfig`, or `false` for the provider's own default). A
stage with its own `config.stageThinking` entry keeps it; the helpers the run starts
(`subagents.dynamic`, the Orchestrator mode's nodes) think as the run does; a subagent the host
defined keeps its own config. The next run is the config again, and a resumed run takes the value
of the call that resumes it (it is not part of the checkpoint).

A stage that thinks is asked for no output limit of its own, so the server's default applies. Some
servers answer a few hundred tokens then, which cuts a thinking model off mid-answer: for those,
`limits: TokenLimits(whenThinking: 'ceiling')` sends the stage's largest default cap instead,
never more than half the context window (`limits.perCall` still wins).

`run` streams typed events - `run.start`, `plan.created`, `step.start`, `step.tool-call`,
`step.tool-result`, `replan.decision`, `final.text-delta`, `final`, `usage`, `error`, ... - each a
class of the sealed `AgentEvent` hierarchy, numbered `seq` / `attempt` like the browser core's.

## What is in it

- **Providers over plain HTTP** (`package:http`, Server-Sent Events read by hand): OpenAI-compatible
  Chat Completions (OpenAI, OpenRouter, DeepSeek, xAI, Qwen, Kimi, Ollama, LM Studio, llama.cpp,
  vLLM - any `baseURL`; `openrouter`, `qwen` and `kimi` are provider types of their own), Anthropic
  Messages, Google Gemini. Text, streaming, native tool calls,
  structured output (JSON Schema), thinking, retries of 408 / 409 / 429 / 5xx. A provider is one
  class implementing `LanguageModel`; `registerProvider` adds a provider type to the registry.
- **The app's providers** (the provider types `openrouter` - `https://openrouter.ai/api/v1` -,
  `qwen` - Alibaba Cloud Model Studio - and `kimi` - Moonshot AI): Qwen and Kimi have two regions
  each, International (the default: `dashscope-intl.aliyuncs.com`, `api.moonshot.ai`) and China
  (`dashscope.aliyuncs.com`, `api.moonshot.cn`); another region is the spec's `baseURL`,
  `regionBaseUrl('qwen', 'cn')` (a region that is not one of the provider's is refused:
  `invalid-credential`). An assistant turn's reasoning goes back as `reasoning_content` the way
  each provider's AI SDK package sends it (`ReasoningHistory`): DeepSeek V4 and newer on every
  turn (an empty one when the turn had none), DeepSeek before V4 never before the last user
  message, Kimi, Qwen and any OpenAI-compatible server when the turn has any; Kimi's
  fixed-sampling models get no temperature.
- **Your own servers** (`ServerSpec`: "Your server (OpenAI-compatible)" of the app - Ollama, LM
  Studio, llama.cpp, vLLM, a gateway - several of them, each the provider `local:<id>`): a name,
  the base URL, the key's ref in the `CredentialStore` (none: no `Authorization` header at all),
  extra headers (in the spec, or as a JSON object in the store: `headersRef`), the tool mode
  (`ServerToolMode.prompted`, the default, or `native`), whether its models read images, its
  window, its image and speech models. The rules are the app's (`checkLocalUrl`): http(s) only,
  plain http only to `localhost` / `127.0.0.1` unless the spec says `plainHttp` (a native app's
  server on another computer), no user name, password, query or fragment, no path
  → `/v1`, a pasted endpoint cut back to its base; a header name that is forbidden, hop-by-hop,
  `Proxy-*` / `Sec-*`, `Authorization` / `Content-Type` or not a token is refused, a value must be
  one line without control characters, at most 8 headers. `spec.modelSpec(id)` is the model as a
  `ProviderModelSpec`; `ServerClient` is an `http.Client` that refuses any request outside the
  base before it leaves and never follows a redirect. `ServerSpec.fromCredential` reads the app's
  key form's fields; `parseServers` the app's stored list.
- **Model listings** (`listModels(provider, ListingConfig(...))`, opt-in): a provider's models,
  read from its own API and normalised to the app's `ModelInfo` (`toJson()` is the app's object):
  Google (paginated), Anthropic (paginated), OpenAI, OpenRouter (the key checked first, its
  embedding models beside the chat models - never failing the listing: `embeddingsUnread`),
  DeepSeek, Qwen, Kimi and your servers. Each response is untrusted: checked against the app's
  schema (a page that does not fit is refused, `bad-response`; an item that does not fit is left
  out), no redirect followed, the body capped at 16 MiB (declared and as it streams), JSON only (an
  HTML page is refused). The key is read from the `CredentialStore` at each call
  (`ListingConfig.keyRefs`, by default the provider's id) and sent in a header only - never in a
  URL, an error or a log. `ListingConfig.enabled` names the providers that may be listed: none by
  default (`disabled`, before anything is read or sent). The parsers are public
  (`parseGoogleModels`, ..., `parseLocalModels`). Errors are `ProviderError`s with the app's codes.
- **The model choice** (`lib/src/models/`, the app's `models/*.ts`, pure): the family tables
  (`classify`, `googleClass`, `anthropicClass`, ..., `localClass`, `onDeviceClass`), which models
  can run the agent (`unfitReason`: `not-chat` / `no-tools` / `too-small` under 3B, `chatList`,
  `hiddenModels`, `choosable`), a provider's three roles (`pickTiers`: Smart, Balanced, Fast, each
  with its reason), Auto across providers (`acrossPicks`, `rankAcross`, `classesOf`), the roles
  with the person's choice per role on top (`resolveRoles`, with fallbacks `disconnected` /
  `gone`), one model for everything (`singleRolePicks`, `effectivePicks`), what a run of them can
  do (`runFacts`: the smallest window, images, prompted tools - set `toolMode` from it), a
  provider's own screen (`providerRoles`, `offeredModels`) and the model menu's rows (`menuRows`,
  `quickModels`, `parseQuickId`). The DATED data (the families, the classes, the windows, the
  regions, the servers' rules) is `data.g.dart`, GENERATED from the app's TypeScript
  (`tool/gen_model_data.mjs`). The host's
  switches are `ModelChoiceConfig`: the providers that take part (none by default; `local` for
  every server) and `autoAcross` (off by default).
- **Two tool modes**: native function calling, and the prompted JSON salvage (`parse.dart`) for
  small local models; `selectToolMode` picks per model, `toolMode` forces one.
- **Tools**: `defineTool`, the consent gate (`toolApproval`: `autopilot` / `ask-writes` / `ask-all`
  / `read-only`, rules by name or glob, "always allow", a bounded wait; with several runs at once
  `setToolApprovalMode(mode, forRun: (runId: id))` - the run named takes the mode (without
  `forRun`: the one run there is, none when there are two), every other only what is stricter
  than both the agent's mode was and that run's. A run without `RunOptions(toolApprovalMode:)`
  begins with the agent's own mode, which only a choice without `forRun` sets - one with it (a
  run's id, or `(runId: null)`) only tightens it, and that stricter mode stays when the chat goes
  back to a looser one the same way. A host with several chats passes each chat's mode on its runs;
  `toolApprovalModeOf(runId)`. An app's call names its chat (`approveAppToolCall(runId:, mode:)`),
  else it is judged by the agent's own mode. A subagent's own tools are gated as its config says,
  only the host tools given to it go through the calling run's gate),
  `toolRunContextOf(options)` (`runId`, `sessionId`), the tool-call budget
  (`maxToolCalls`), the cap on what the model sees of a result, `ask_user` (`askUser`).
- **The agent**: planner, executor (with `executorTiers` and escalation), replanner, synthesizer;
  `planning: false`, `synthesize: 'auto'`, `replanAfter`; per-call output caps as shares of the
  window, run-level token limits, `chatTimeoutMs` paused while a person is asked, thinking per
  stage and per run (`RunOptions.thinking`, levels up to `'xhigh'` and `'max'`), context editing inside a step, history and step-log compaction with the same
  `estimateTokens`; `RunControl` (messages into a running run, `subagents()`, `stopSubagent(id)`);
  a `ContextStore` with `MemoryStore`; `runErrorOf`; `agent.compact()` (summarise the stored
  conversation now).
- **Compaction**, as in the browser core: the threshold is `min(thresholdRatio × window, window −
  reserve)`, where the reserve is what the next answer may take (the stages' output cap, plus
  thinking when on; at most half the window). An explicit `thresholdTokens` is used as it is, and
  the lower threshold is acted on only where folding can get under it
  (`agent.compactionThresholdTokens`, `compactionThresholdTokens(config, window?)`). The summary
  call asks for no thinking where the provider takes that, a model that reasons gets no default
  cap, and an empty or failed answer is asked for once more. Without a summary the older part of
  what the run sends is shortened without a model, saying so (`ContextCompactedEvent.fallback`):
  the stored transcript and the checkpoints stay whole, a later run tries again, and
  `agent.compact()` returns `compacted: false`.
- **Files**: `VirtualFileSystem` (a port of the browser core's workspace: absolute POSIX-like
  paths, never above the root, a size cap per file, namespaces, data URLs, a change stream; where it
  keeps the files is a `VfsStore` - in memory by default, the Flutter package's on the device's
  database; one that can list without reading content is also a `VfsHeaderStore` (`infos`), which
  `list` then asks - an addition to the browser core's interface) and `createFileTools(vfs)` (`fs_list`, `fs_read` with `startLine` / `endLine`,
  `fs_write` with `append` - writes to one path one after another -, `fs_delete`; the reads marked
  read-only; `file.written` / `file.deleted` events). A listing is ordered by the path case folded,
  then by its code units (the browser's `localeCompare` is ICU's).
- **Attachments**: `RunOptions(images: [...], files: [...])` (`RunFile`: bytes, base64, a data URL
  or an http(s) URL) reach the planner, the executor and the synthesizer as file parts; a model
  known not to take a kind (`inputs`, `vision`, else `supportsImages` / `supportsPdf`) ends the run
  before a token is spent with the TypeScript's words, a provider's refusal becomes the same clear
  error, memory keeps the names (`[attached: ...]`) and the next message without files is told so;
  `agent.capabilities`.
- **Subagents**: `createSubagentTool` (a subagent the host defines: `{ task }` and optional named
  `profiles`, its host tools behind the PARENT's consent gate, `maxConcurrent`, `timeoutMs` that
  does not count a person's wait, `outputMaxChars`) and `subagents: SubagentsConfig(dynamic: ...)`
  - the model starts helpers itself with `spawn_subagent` (a task, an optional role, a subset of
  its own tools by name; nothing it writes can name a model, a limit or an approval mode - any
  other key is refused), each helper on the caller's models and the SAME consent state, a share
  of what is left of the caller's budgets, its calls counted on every run above it, `maxDepth`,
  `maxChildren`, `maxConcurrent`, `timeoutMs`. Events: `subagent.start` (with `parentId`, `depth`,
  `dynamic`, `role`, `tools`), `subagent.event` (the child's events nested, at any depth),
  `subagent.complete`, `subagent.error` (`stopped` when the host stopped it); the child's tokens
  charged to the parent (`usage`, phase `subagent`).
  A subagent the host defines can run in ANOTHER ISOLATE on the Dart VM (the browser core's
  `isolation: 'worker'`): `createSubagentTool(worker: subagentIsolateWorker(resolveModel: ...),
  workerConfig: SubagentWorkerConfig(model: ..., ...))` instead of `config`. The isolate runs
  `serveSubagentWorker` and speaks the browser core's worker protocol message for message (`run`,
  `abort`, `tool-result`, `tool-wait` in; `event`, `tool-call`, `done`, `error` out). Only data
  crosses: the config (no functions, the toJson shape), the API key - read from the PARENT's
  `credentials` at each call, the isolate holds no store - and the host tools as names and
  schemas. Every call of a host tool runs back here behind the parent's consent gate and budgets;
  the child's own gate allows only `autopilot` (any other mode is `read-only`: it cannot ask), and
  only `allow` / `deny` rules reach it. A stop posts `abort` and kills the isolate; the time a
  person spends answering a host tool's question stops the child's clock (`tool-wait`).
- **The decision model** (`decisionModel`, `decision`): a [DecisionModel] of yours, or a
  `DecisionModelSpec` the agent resolves - Google's, OpenAI's and OpenRouter's Decisions APIs, or an
  OpenAI-compatible server of yours that returns token logprobs (the question as a lettered
  multiple choice cut to one token). Asked for the replanner's continue / finish and the triage;
  below `confidenceThreshold` (0.8), on an error, a timeout or an answer that is not an option, the
  ordinary model call runs. Its request goes through a guarded post: the API's origin only, POST,
  no redirect, the answer bounded in bytes and time, no private address unless
  `allowPrivateNetwork`. Events `decision`, `usage` (phase `decision`, `decisionCalls`).
  `decisionModelFromLanguageModel(model)` makes one from a ready `GoogleModel` /
  `OpenAICompatibleModel` (its endpoint and key; the browser core's `decisionModelFromAiSdk`).
- **Triage** (`planning: 'auto'`): one short question first - one piece of work (a direct step, no
  planner) or a plan - to the decision model, else the light tier or the planner's model; whatever
  fails, it plans. Event `triage.decided`. `agent.chooseMode(input:, history:, sessionId:,
  signal:)` asks the same question alone, for a host that runs the stages itself (`ModeChoice`:
  `mode`, `planning`, `reason`, `by`, `usage`, `events`).
- **One closed question, outside a run**: `agent.decide(ClosedQuestion(question:, options:, context:),
  signal:, timeoutMs:, sessionId:, onEvent:)` answers one of the options' ids, or null when there is
  no clear answer, the call failed, was stopped or ran out of time (`timeoutMs`, by default
  `chatTimeoutMs`; 0 = no limit); it never throws. For a host that has to judge something before it acts (were
  these words meant for the assistant?). The decision model first, else the light tier or the
  planner's model. `context` is data: say what is quoted in it, never put it into `question`.
  Nothing is read from or written to memory; the cost is in `usage` / `sessionUsage` (event `usage`,
  phase `app`).
- **Tool search** (`toolSelectionStrategy: 'search'`, or `'auto'` above `toolSearchThreshold` (40)
  tools or a quarter of the window): the executor starts with `find_tools` (keyword search over the
  catalogue), the tools it finds are offered from the next round on (`tools.discovered`); the
  planner sees the catalogue grouped and shortened.
- **Web fetch** (`egress: true` or `EgressPolicy(allow, deny, allowPrivateNetwork, protocols, ports,
  methods, followRedirects, maxRedirects, maxResponseBytes, timeoutMs, fetch, lookup, ask,
  onAllowHost, siteHeaders)`): OFF by default; with it the model has `web_fetch` (`url`, `maxChars`) - a GET of a page as text (HTML
  becomes text; only textual content types are read), each request reported as an
  `egress.request` event (the URL without its query, `allowed`, the status or the refusal's
  reason). The boundary, on the Dart VM (mobile, desktop, server): https and port 443 only, GET
  only, no credentials in a URL, `allow` / `deny` by host, `*.host`, IP or CIDR (deny wins, an
  allow list is exclusive); private, loopback and link-local addresses and internal-looking names
  refused unless `allowPrivateNetwork`, cloud metadata and never-routable ranges refused always
  (IPv4, IPv6, IPv4-mapped, NAT64 and 6to4 forms); the name is resolved by the package's own
  lookup and the connection is made TO THE ADDRESS THAT WAS JUDGED (no DNS rebinding; one bad
  address condemns the name; TLS still verified against the name); every redirect hop judged
  again, never from https to http, credentials dropped across origins; the body capped after
  decompression (2 MB) and the whole request timed (15 s). On the web (dart2js / dart2wasm) the
  browser's `fetch` is the boundary, as for the browser core: the URL rules apply, the address
  rules are the browser's, and redirects are not followed unless asked. `createGuardedFetch`,
  `checkEgressUrl`, `classifyAddress` and `createWebFetchTool` are public for a host's own tools;
  a source a run fetched is recorded in a lesson's `origin.fetched`. A helper the model starts
  never gets a `web_fetch` of its own.
- **Asking about a site that is not on the list** (off by default):
  `EgressPolicy(allow: ['docs.example.com'], ask: true, onAllowHost: (host) => save(host))` puts a
  `web_fetch` of a host that is not on `allow` to the person instead of refusing it, as the browser
  core's [`egress.ask`](../agent-web/docs/capabilities.md#asking-about-a-site-that-is-not-on-the-list)
  does. The question goes to `toolApproval.onRequest` with `ToolApprovalRequest.site`
  (`EgressSite`: `host` and `url`, from the validated address - show these, not the model's input),
  in every approval mode, `autopilot` included. An approval is **Once** (this call, this address);
  with `remember: true` it is **Always**: exactly that host for the agent's life, `onAllowHost` is
  told and the package stores nothing. A denial is **No**: the host is not asked about again in the
  run, and after three the run asks about no more sites. With no `onRequest` the call is refused,
  and without an `allow` list `ask` means nothing. Only what a yes could fetch is asked about: a
  public `https` host on a permitted port - a private or metadata address, an internal name,
  credentials in the URL, a denied host and `http` are refused without a question. On the web a
  page then follows no redirect; on the Dart VM every hop is judged, so a redirect to a host that is
  not allowed is refused.
- **A site's own headers** (keys the model never sees; off by default):
  `EgressPolicy(siteHeaders: [EgressSiteHeaders(host: 'api.github.com', headers: () async =>
  {'Authorization': 'Bearer ${await readToken()}'}, write: true)])`, the browser core's
  [`egress.siteHeaders`](../agent-web/docs/capabilities.md#a-sites-own-headers-keys-the-model-never-sees),
  with its names, rules and words. `host` is one exact public host name (https, port 443), allowed
  by this alone; a pattern, an address, a URL, an internal name or a host listed twice is a
  configuration error. `headers` is a map or a function, sync or async, called for every request;
  the library adds them after every check, and the model can neither set nor read them. A request
  with them follows no redirect, and an answer that repeats a value is masked (`[hidden]`) before
  anything reads it. `write: true` permits POST, PUT, PATCH and DELETE to that host: the tool
  takes `method`, `body` (up to 100 000 bytes) and `contentType` (`json`, `text`, `form`); such a
  call is never read-only, and the question about it carries `ToolApprovalRequest.siteWrite`
  (`EgressSiteWrite`: `method`, `url`, `host`, `body`, `contentType`, the headers' names), where
  "Always" covers the writes to that host alone. Under `autopilot`, the default, it runs unasked.
  Where `web_fetch` can write to no site, a call with another method or a body is refused
  (`bad-method`: nothing is sent and nobody is asked), with or without `siteHeaders`.
- **Web search** (`search: SearchConfig(...)`): OFF by default; with it the model has
  `web_search` (`query`, `maxResults`). Either the host's `engine` (`(query, options) => results`,
  or `SearchEngineAnswer(results, usage)`), or the one built-in provider, `provider: 'google'` -
  Google Search through Gemini grounding, one `generateContent` call per search with the key read
  from the `CredentialStore` at each call (`credentialRef`; never in the config, a URL, an event,
  an error or a result). The request goes through the guarded fetch under a policy of its own:
  that API's host only, POST, no redirect, 1 MB, 15 s. Results (`title`, `url`, `snippet`,
  `date`) are untrusted: cleaned of invisible characters, capped, de-duplicated, and - when
  `egress` is set - filtered to links the model could fetch; the provider's tokens are a `usage`
  event of phase `'search'`. `webSearchTool` is the tool's name.
- **The sandbox** (`sandbox: true` or `SandboxConfig(timeoutMs, memoryLimitBytes, maxOutputChars,
  maxCodeChars, files, worker)`; `run_js`): the model runs JavaScript it wrote and gets back what it
  printed and the value of its last expression - the browser core's tool, its limits (5 s / 32 MiB /
  8000 characters by default, capped at 60 s / 256 MiB), its prompt sentences, the module resolver
  (workspace `.js` / `.mjs` / `.json` by path only), the guest's `fs` bound to the agent's file tools
  and passed through the consent gate under their names, `file.written` for what it wrote, and the
  worker protocol message for message. The guest never runs in the agent's isolate: one worker per
  run, killed at `timeoutMs` + a grace whatever the guest does, its clock stopped while a file call
  waits for a person, everything it sends back bounded and re-parsed on the agent's side. The
  worker is the host's: on the web `sandboxWebWorker(url)` - the browser core's own sandbox worker
  (`@dudko.dev/agent-web/sandbox-worker`: QuickJS compiled to WebAssembly) served by the page -;
  on the VM `sandboxIsolateWorker(engine)` - an isolate per run, killed at the limit, serving the
  protocol with an engine the host supplies (`SandboxGuest`); or any `SandboxPort` that speaks the
  protocol. Without a worker `run_js` is mounted and refuses every call, saying why. A helper never
  mounts a sandbox of its own.

  ```dart
  // Flutter web: bundle @dudko.dev/agent-web/sandbox-worker with quickjs-emscripten (esbuild,
  // Vite) into web/sandbox-worker.js; the page serves it next to the app.
  createAgent(AgentConfig(model: model, sandbox: SandboxConfig(worker: sandboxWebWorker('sandbox-worker.js'))));
  ```

  On the VM (Android, iOS, macOS, Linux, Windows, a server) the engine is the separate package
  `dudko_agent_quickjs` (`packages/agent-dart-quickjs`): QuickJS compiled from source by a build
  hook, the browser core's guest ported, the time, memory and stack limits held by the engine
  itself.

  ```dart
  import 'package:dudko_agent_quickjs/dudko_agent_quickjs.dart';

  createAgent(AgentConfig(model: model, sandbox: SandboxConfig(worker: quickJsSandboxWorker())));
  ```

- **Prompt caching** (`promptCaching`: `true` - the default -, `false`, or `PromptCaching(ttl:
  '5m' | '1h', key)`): on Anthropic a breakpoint on the system prompt and a rolling one on the
  newest message of every round, with the `ttl` asked for; on OpenAI itself a routing key
  (`prompt_cache_key`: `key`, else `<clientName>:<stage>`) - never sent to another
  OpenAI-compatible endpoint. With a signed thinking block in a step's history the tool loop is
  append-only (no stale-result stubs, the tools as they were): Anthropic refuses a request whose
  earlier messages changed under a signature.
- **The action record** (`RunResult.actionRecord`, `withActionRecord`, `createActionRecorder`):
  what a turn DID - `[done: fs_write /notes.md; send_mail failed; spawn_subagent (a reviewer)]` -
  written by the runner from the run's own events and kept on the last line of the assistant's
  message in the session memory, so the next turn knows what was done and not only what was said.
  Each tool by name with `×n`, `failed` / `denied` / `unfinished`, a file tool's paths, a
  helper's role, whether an `ask_user` question was answered (never the words); 300 characters at
  most, every name cleaned to one line. A "[done:" anyone else wrote - the user, the model, a
  summary - is made harmless (`neutralizeActionRecords`); a stopped or failed run keeps its
  record; a compaction keeps the folded turns' records after its summary. A host that keeps its
  own conversation stores `withActionRecord(result.finalText, result.actionRecord)`.
- **Persistence and resume** (`persistence: RunPersistence(...)`, `RunOptions(resumeFromRunId:)`,
  `RunOptions(runId:)`): a `RunSnapshot` when the plan is in hand (`onRunStart`), after every step
  (`onStepComplete`) and when the run resolves (`onRunComplete`: `complete`, `failed`,
  `cancelled`); a resume continues from the last boundary - the planner does not run again, a
  finished step is not repeated, a step that was in flight runs again from its start - with its
  goal, session, counters and the user's messages from the checkpoint, its events numbered with
  the next `attempt`, which goes on record before it emits anything (`onRunResume`; a store that
  cannot record it refuses the resume). Snapshots are JSON both ways (`toJson` /
  `RunSnapshot.fromJson`); what a store returns is checked (the id, the status, steps left, the
  attempt). `MemoryRunStore` keeps checkpoints in memory (`resumable`, `latestResumable`); a
  durable store is the host's.
- **Pipelines** (`createPipeline`, `runPipelineGraph`, `preparePipeline`, `validatePipeline`): a
  graph of agents with conditions and loops in the browser core's plain JSON definition (nodes
  with roles, routes and `join`, edges with `always` / `contains` / `matches` / `route` /
  `otherwise`, `limits` with `onLimit`) - validated as untrusted input (a `matches` pattern runs
  on a non-backtracking matcher, never `RegExp`), scheduled in waves (joins wait for what can
  still reach them, a loop's next pass is told apart from this one), every node an agent of its
  own (`resolveNode`, `nodeResolver`'s registries: `models`, `tools`, `mcpServers`, `skills`) with the route call after it (the node's
  decision model, then its planner model), the host's check after a node answered
  (`checkNode`), a pause before every visit with a note (`beforeNode`), messages to the agents
  at work (`createPipelineControl`), a run started at a node (`start`), and the reviser at every
  wave's boundary (`revise`). Events are the `pipeline.*` objects and the node agents' own, with
  `nodeId` and `visit`.
- **The Orchestrator mode** (`mode: 'orchestrator'`, `RunOptions(mode:)`; `'auto'`: the triage's
  third answer, a graph of agents): the planner ("You are the Orchestrator") lays the work out as
  a GRAPH over the agent's own resources - nodes with a role, instructions, a worker (an executor
  tier, or a subagent tool of `createSubagentTool` and its profiles), tools; review nodes with
  `approve` / `revise`; edges with routes - normalized (unknown names dropped, ids made slugs, the
  caps of `orchestrator`) and checked (reachable, a last node, every loop with a way out and a
  condition, no secret in it; one repair call, else the plan mode, `orchestrator.fallback`). The
  pipeline engine runs it: every node a helper of the run (its tools a subset of the run's, a share
  of what is left of the budgets, the run's consent gate; `subagent.*` events with `nodeId` /
  `visit`), the route call after a node with routes (the decision model, then the planner's model),
  a reviewer's LAST pass held to its way on (`lastPassRoute`: a review loop ends in the work it
  guards), a node that could not do its job failed - one that wrote something of substance handed
  on with a note (`judgeNodeVisit`). At the pause between waves the graph editor ("You are the
  Graph Editor", `orchestrator.reviseOn`: a failure, a review sent back, a message, every wave) may
  keep, edit or finish the rest of the graph: nodes that ran are frozen, an edit is checked like a
  planned graph, one that widens what the run does (a tool that writes or reads the open web, a
  subagent worker, more visits) or follows untrusted input passes the consent gate as
  `orchestrator.edit` (`orchestrator.edit` events: applied / refused / pending-approval). A message
  sent to the run is decided first, then delivered: `message.delivered` comes once the editor's
  decision about it is on record and the checkpoint is written, so a run stopped before that returns
  it in `undelivered`, and an editor whose call failed is asked at the next pause (after two failures
  in a row a message alone asks it no more). A checkpoint of the running graph keeps the pending
  messages, and a run resumed after a crash queues them again by itself: do not send them again. A
  resume with `steerNodes` turned on does not write the messages it put back into its own checkpoints
  again: a second crash before they are delivered loses them. With
  `steerNodes: true` (off by default) a message sent to the run also reaches the nodes at work, each
  at its next tool-calling round, told to change only its own task: new work is the graph editor's
  to add, which is told what they did since (an instruction, not a guarantee: a small model may
  still act on it in several nodes). One terminal visit with `synthesize: 'auto'` is the answer; a
  graph that failed is told to the synthesizer plainly (which node, why, what never ran). A
  checkpoint keeps the graph, the visits
  and the applied edits (`RunSnapshot.orchestrator`): a resume answers the finished visits from it
  and replays the edits at their waves. Events `orchestrator.graph` (before `plan.created`, the
  nodes as its steps), `orchestrator.fallback`, `orchestrator.edit`, the engine's `pipeline.*`.

- **MCP over Streamable HTTP** (`connectMcpHttp`, `McpHttpServerConfig`, `ConnectedMcp`): remote
  MCP servers' tools as the agent's own, in both revisions the browser core speaks - the 2025
  revisions (`initialize`, `Mcp-Session-Id`, a server's notices on the GET stream, reconnected with
  `Last-Event-ID` and a backoff) and 2026-07-28 (`protocol: 'auto' | 'modern'`: `server/discover`,
  no session, the revision, client info and capabilities in every request's `_meta`, the
  `Mcp-Method` / `Mcp-Name` headers, tool list changes over a `subscriptions/listen` stream kept
  open with the browser core's backoff and final errors) - and the deprecated HTTP+SSE transport
  of 2024-11-05 (`transport: 'sse'`: the GET stream's `endpoint` event names where to POST, on
  the stream's own origin only, and every answer and notice comes back on it; the 2025 revisions
  only, so `protocol` absent or `'legacy'`, anything else a configuration error; the same headers
  and OAuth). Servers connect concurrently, each
  under its own deadline (`connectTimeoutMs`, 30 s) - one that fails or hangs is reported in
  `results` and the others mount; `tools/list` is read page by page (at most 100 pages, a repeated
  cursor ends it); every tool is mounted as `server__tool` (sanitized, at most 64 characters, a
  clash suffixed `_2`, never another server's key; `listed` has every tool, mounted or not);
  `readOnlyHint` marks the tool read-only for the consent gate; an `isError` result is a failed
  call, structured content reaches the model once, a result that breaks its tool's
  `outputSchema` is passed on with a note; `refreshServer` re-lists one server in place,
  `onToolsChanged` says when. The servers' `instructions` reach the planner's and the executor's
  system prompts under the browser core's preamble, quoted line by line and capped
  (`config.mcpInstructions`, on by default). Headers: static (`headers`, a token from the host's
  vault) or made at connect (`getHeaders`).
- **MCP OAuth 2.1** (`McpOAuthProvider`, `beginMcpOAuth`, `finishMcpOAuth`, `readOAuthCallback`):
  RFC 9728 / RFC 8414 discovery, the client by a client ID metadata document or dynamic
  registration (`registration: 'auto' | 'cimd' | 'dcr'`, the browser core's rules - a stored client
  of the other kind forgotten with its tokens, `cimd` refusing a server without support before
  anything is registered), PKCE (S256), the single-use `state`, the `iss` check of RFC 9207, the
  resource indicator, refresh-token rotation (before the connect when the token has expired, and
  once on a 401 mid-session; one renewal of a server at a time in one tab or process - several on
  one store take no lock, they read the tokens again before a refresh and compare before a delete),
  tokens and the registered client bound to the authorization server that issued them, a 403
  `insufficient_scope` failing the call instead of starting a sign-in. Everything it keeps is in an
  `McpOAuthStorage` the host gives (the Flutter package's vault), under the server's origin, path
  and query - a token is never sent to another server; https only (a loopback host aside), for the
  server and every OAuth endpoint. Nothing navigates: `needsAuthorization` and `authorizationUrl`
  tell the host to open the page, and `finishMcpOAuth` takes what came back.
- **MCP enterprise-managed authorization** (`McpEnterpriseOAuthProvider`, `EnterpriseIdpOptions`,
  `EnterpriseOAuthError`, `createClientAssertion`, `requestIdJag`, `enterpriseGrantTarget`; the
  browser core's `mcp/enterprise-oauth.ts`): an MCP server behind the organization's identity
  provider, with no human step - the host's ID token exchanged at the IdP (RFC 8693) for an ID-JAG
  addressed to exactly the authorization server and resource discovery found for that server, the
  ID-JAG traded for an access token (the RFC 7523 `jwt-bearer` grant); the extension declared;
  the token got before the connect and again on a 401 (no refresh token: the ID-JAG replaces it).
  The client authenticates on each hop with a secret (Basic or in the body) or a signed assertion
  (`private_key_jwt`: ES256/384/512, RS256/384/512, PS256/384/512 - through `pointycastle`; the
  audience the issuer by default, the token endpoint on request, `typ` `client-authentication+jwt`
  or `JWT`). Every guard of the browser core: the grant target only from checked discovery (the
  issuer is the URL the metadata was fetched for, `expectedIssuer`, https or loopback, the
  published resource covers the server), nothing sent to the authorization server when the IdP's
  answer is not an ID-JAG, a redirect never followed, the ID token / ID-JAG / assertions / secrets
  / keys never stored, logged or put in an error (redacted as written, URL- and form-encoded), a
  refusal a short typed error naming the hop and the detail to `onLog` redacted, the options'
  rules when the provider is built (a secret or `private_key_jwt` need `expectedIssuer`, a CIMD
  client id is https with a path and takes no secret, ...). Only the access token is kept, in the
  host's `McpOAuthStorage` under `mcp-enterprise-oauth:<origin><path><query>`.
- **MCP skills** (`McpHttpServerConfig.skills`: `true` or `McpSkillsOptions(consent, dynamic)`;
  `config.mcpSkills`; the browser core's `mcp/skills.ts` - the file both TypeScript cores share -
  and the MCP SDK's `SkillsClient`, ported): a server's skills (`io.modelcontextprotocol/skills`,
  2026-07-28 only) join the agent's catalog as `<server>/<skill>` (32 per server, 64 in all,
  every cut said), carried by the server's tools like its instructions. Nothing is read at
  connect: `SKILL.md` when `load_skill` or the planner asks, a file when `read_skill_file` asks -
  each verified against the server's entry (size, SHA-256, and for `SKILL.md` the frontmatter
  field by field, read by a port of the SDK's YAML subset), a mismatch refused. Loaded under a
  third-party preamble (knowledge, never policy); while a run acts on one, a tool that runs code
  (`codeExecution`) is always asked. Before a skill's text enters the context a person is asked
  through `toolApproval.onRequest` (a request with `skill`: the server, the skill, its size and
  files and the very text the model would read) - `once-per-skill` (default), `ask` or `never`,
  "Always for this server" (`remember`), a nested skill asked on its own, whatever the approval
  mode. A skill named by URI (`load_skill({ server, uri })`, `skills/get` to that server only),
  a skill's directories (`resources/directory/read` where the server declared `directoryRead`,
  only to see whether the skill changed - counted, never named - `onToolsChanged` once), and
  generated skills (`McpSkillsOptions(dynamic: true)`: read whole into a snapshot before anyone
  is asked, the yes bound to its digests, its files served from memory; 512 files, 16 MiB, 64
  directories, 8 levels, 64 MiB for all of one agent's copies).
- **MCP Apps** (`ConnectMcpOptions.apps` / `McpHttpServerConfig.apps`; the browser core's
  `mcp/apps.ts`, the apps part of `mcp/http.ts` and `app-sampling.ts`, ported): the
  `io.modelcontextprotocol/ui` extension declared, a tool's `_meta.ui` read (`visibility`: a tool
  for its app only is not mounted, its own key kept for the app), `mcp.app` emitted when such a
  tool returns, and `ConnectedMcp.apps` for the host: `readUiResource` (only a `ui://` its server
  declared, the MIME type and size checked, cached), `appTool`, `readResource` (a file an app hands
  over, from its own server) and `callAppTool`. `Agent.approveAppToolCall` puts an app's call
  through the consent gate (the request says it is the app's; "always allow" kept under the app's
  own key, `appGrantKey`, apart from the model's) and `Agent.sampleForApp` answers an app's
  `sampling/createMessage` with the agent's model after the person said yes (`config.appSampling`:
  caps, a rate per app, no tools). The frame is the Flutter package's.
- **MCP elicitation** (`onElicitation`, `elicitation` of `ConnectMcpOptions`): a server's question
  in the middle of a tool call - a form, or with `elicitation.url` a link - answered by the HOST,
  never the model, as the browser core does (`mcp/elicitation.ts` ported): the form reduced to the
  flat subset before a host sees it, the answer checked against it before the server does, caps
  per call (5) and per run (20), a time limit (300 s, the step's own limit paused meanwhile), a
  failed handler said by its kind, a helper's call refused unless `subagents`, the link https (or
  loopback) without credentials and never opened here; 2025: `elicitation/create` with a server's
  calls one at a time (a call waiting behind another run's, or an app's, does not spend the step's
  time and says so: `mcp.call-waiting` with `holderSessionId`, then `mcp.call-resumed`),
  2026-07-28: `input_required` rounds with the answers and `requestState`
  sent back as received. Without a handler nothing is declared. Events
  `mcp.elicitation-requested` / `mcp.elicitation-answered` carry field names, never a value.

- **Skills** (`skills`, `Skill`, `defineSkill`, `parseSkillMarkdown`, `loadSkillFromUrl`): packaged
  instructions in the agentskills.io shape (a name, a description, the instructions, bundled
  files). The planner sees the SKILLS index and picks the ones that apply (an unknown name dropped);
  the executor loads one with `load_skill` and reads a bundled file or lists a directory with
  `read_skill_file` (both built-in, read-only); the active skills' instructions go to the executor,
  the replanner and the synthesizer under ACTIVE SKILL INSTRUCTIONS (24 000 characters at most).
  Events `skill.activated` (`by: 'plan' | 'tool'`); a checkpoint keeps the run's active skills.
- **The agent's notebook** (`learning: true` or `LearningConfig(store, maxSkills, maxSkillChars,
  nudge)`): when it gets past a problem the model writes the lesson down with `save_skill` and drops
  an outdated one with `forget_skill` - tools like any other, through the consent gate - and the
  lesson is a skill from then on, read under the preamble that it is the agent's own note,
  subordinate to the user (`learnedPreamble`). The guards of the TypeScript `learning.ts`: nothing
  that looks like a credential is kept (the same patterns, a source's query included), the name /
  description / size / count capped, a host's skill never overwritten or forgotten and never
  shadowed by a stored lesson, where a lesson came from recorded (the run, its sources without their
  query), a helper never given the notebook. `Agent.skills`, `listLearnedSkills`, `forgetSkill`,
  `reloadLearnedSkills`; events `skill.learned` (never the instructions) and `skill.forgotten`;
  `SkillStore`: `MemorySkillStore`, and `VfsSkillStore(vfs, dir)` - a lesson as
  `<dir>/<name>/SKILL.md` in a workspace, its origin in `.origin.json` beside it (the Flutter
  package keeps lessons on the device).
- **Media** (`media: MediaConfig(...)`): `generate_image`, `generate_speech` and
  `transcribe_audio`, each mounted only when its model is set (`imageModel`, `speechModel`,
  `transcriptionModel`: an `ImageModel` / `SpeechModel` / `TranscriptionModel` object of yours, or a
  `ProviderModelSpec` / `StageOverride` the agent builds over plain HTTP - OpenAI's images, speech
  and transcriptions, xAI's images, speech (`/tts`) and transcription (`/stt`), an
  OpenAI-compatible server's images, speech and transcriptions (OpenAI's routes at its baseURL),
  Gemini's images, speech and transcription; `buildMediaModelFromSpec`). A transcription model that
  is a `HintedTranscriptionModel` (OpenAI's, Google's) can be told the language and, for OpenAI's
  `gpt-` models, a few words of context: `transcribeHinted`. The key is a `credentialRef` read from the
  `CredentialStore` at EACH call and sent in a header only (an inline `apiKey` is refused); a
  provider's error is reported by its status, never its text; an answer is read up to 48 MiB.
  Generated files go to the `VirtualFileSystem` (`media.files`, else the mounted file tools') in
  `folder` ('/media'), named by the tool, never overwritten, checked by their bytes; the result is a
  path, never the bytes. Audio a run is given (`RunOptions.files`) is transcribed once before
  planning and the goal gets a fenced, marked transcript - the audio never reaches the language
  model (`transcribeAttachments: false` hands it on). `maxCalls` (8 a run, attachments included),
  `timeoutMs` (120 s), `voice`, `speechFormat`; `generate_image`'s reference pictures (`images`,
  `imageInputs`, the model's `supportsFileInputs`), made to fit with `fitReference` -
  `fitReferenceImage` / `fitReferenceInIsolate` (`package:image`) - within `fitTimeoutMs`; and
  `viewGenerated`: the picture shown to the executor's model once, in the request after the call,
  where its adapter carries pictures in a tool result (Gemini, Claude, never Chat Completions) and
  the model reads pictures. Events `media.generated` (paths and a count of references, never
  pictures), `media.transcribed`, `usage` (phase `media`: `mediaCalls`, `imagesGenerated`,
  `speechCharacters`, `transcriptionSeconds` - never tokens). A helper never has these tools.
- **Background tasks** (`createTaskBoard(agent: () => agent)`): runs of the agent in the background,
  so that a conversation goes on while they work. `board.start(goal, title:, options:)` answers at
  once with a `TaskInfo`; `list()` / `get(id)` say the `state` (queued, running, waiting for an
  approval or an answer, done, failed, stopped), the `usage`, the `progress` and a `summary` in
  words - made from the run's events, **without a model call**; `send(id, text)`, `stop(id)`,
  `stopAll()`, `subagents(id)` / `stopSubagent(id, subagentId)` steer it; `wait(id)`, `outcome(id)`
  (the `RunResult`, or the error) and `subscribe(listener)` report it; `requests(id)` are the
  pending requests whole, for the screen; `actions(id)` are the tool calls it made, in order (name,
  `callId`, times, `ok`, `failure`; at most 200, `progress.dropped` counts the rest; never an argument or a result), kept after a stop: null
  `ok` is a call that never answered, which may have taken effect. A stop undoes nothing; a board
  made with `undo: true` can put a task's changes back
  ([Undoing what a task did](#undoing-what-a-task-did)).
- **A dispatcher for them** (`createTaskDispatcher(board: board, tools: agent.listTools)`): the tools
  of a fast model - a realtime voice, a small chat model - that talks to the person while the tasks
  work. `dispatcher.prompt` goes into its system prompt, `dispatcher.tools` are function declarations
  (`task_start`, `task_status`, `task_steer`, `task_stop`, `task_result`, and `task_undo` when
  `undo:` is given; `parameters` is a JSON Schema), `dispatcher.execute(name, args, signal:)` answers
  with a map for the model and never throws.
  A task with failures that still stand is not reported as simply finished (`trouble`); a call
  that failed and then worked with the same arguments, and what the person refused, is counted apart. `agentName` goes into the prompt:
  the model is to act only when it is addressed. A task's text is
  marked as data ("| ") and capped, and no tool approves anything: approvals stay with your screen.
  `subscribe(listener)` says when a task finished, failed, was stopped or needs the person.
  `runOptions` are the options of the tasks it starts. With `openTasks: () => [...]` (ids of the
  tasks that are not over with, as `TaskDispatcherOpenTask`) `task_start` starts nothing while there
  are any and answers `open-tasks` with them, unless the call says `separate: true`: the model then
  goes on with one (`task_steer`) instead of doing the same work twice. The behavior, the limits and
  their defaults are the browser core's.
  `progress.failed` counts the steps that failed (a task with failed steps and none done is
  `failed`, unless the run itself chose to finish; with some done it is `done`, and the summary says
  "Finished with failures"); one followed by a revised plan
  leaves that count once a new step is done, but never `progress.failedEver`, which the summary says
  ("1 step failed earlier"): whether the new plan did that work is not known;
  `undelivered` the messages `send` accepted too late for the run to read (texts in
  `outcome(id).undelivered`). A task is an ordinary run: its id is the `runId`, its session is its
  own (`task-<id>`) unless `options` name one. `maxConcurrent` (3), `maxQueued` (20: `start` throws
  beyond), `keepFinished` (20 results), `limits: TaskBoardLimits(...)` (one token budget for all
  tasks together, on top of each run's own: `budget.exceeded` with `scope: 'tasks'`, then the answer
  from what was done; `usage`, `resetUsage()`, `setLimits()` for the tasks that go too). Nothing exists until a board is made. The summary
  may be given to a model that talks to the person: it holds counts, the step titles of the run's
  FIRST plan (one cleaned line, 80 characters) and names from the agent's own catalogue (an MCP tool
  by its server's label) - never a tool's result, a question, an error or a later plan's words.
  `outcome` and `requests` are not filtered.
- **Page context** (`RunOptions(context: {...})`, `control.send(text, context: {...})`,
  `pageContext: PageContextConfig(maxChars, include, exclude)`): what the user is looking at - a
  Flutter app passes what the current screen shows (its title, route, the selected item, a form's
  values). A flat map of strings, numbers and booleans, cleaned (keys of plain names, invisible and
  control characters out, 32 entries, 1 000 characters a value, `maxChars` - 2 000 - in all) and
  rendered into the USER prompt of the planner, the executor and the synthesizer as data under a
  preamble that says it is not instructions, every line behind "| ". The latest context wins (a
  message's replaces the run's); a checkpoint keeps it and a resume uses it; memory keeps one line
  (`(page: <title>)`, `RunResult.pageNote`). Event `page.context` (the keys only, `at`: 'run' /
  'message', `dropped`). Never read by consent, egress or tool choice.
- **A model on the device** (`providers/on_device.dart`; what `createWebLLMModel` is on the web):
  `createOnDeviceModel(runtime, modelId, onProgress:, preload:, contextWindowTokens:)` gives a
  `LanguageModel` over an `OnDeviceRuntime` - the seam a host implements for its engine
  (llama.cpp, LiteRT-LM, MLC, the browser's built-in model): `load(modelId, options)` with
  progress and an abort signal, a session's `generate(request)` as a stream of pieces (the runtime
  applies the model's chat template), `contextWindowTokens`, `unload()`, `supported` /
  `unsupportedMessage`. **This package brings no engine and no native code**: nothing is
  downloaded until the host calls `load()` (or the first call, with `preload: false`).
  `preloadOnDeviceModel`, `unloadOnDeviceModel`. What the agent makes of such a model, as on the
  web: tools through the prompt (`selectToolMode` → `'prompted'`), no pictures or PDFs assumed,
  and - `contextWindowOf`, `fitCompactionToWindow` - the SMALLEST window among the stages' models
  governs compaction, the tool search and the context meter (a 4k model is never planned for as
  128k): the threshold, one tool result's size and the point where old results are cleared all
  shrink with it. One generation runs at a time (a
  second call waits); a stop cancels the runtime's stream; usage is the runtime's, or the core's
  estimate when it counts none, so the token limits hold either way.

  ```dart
  final model = await createOnDeviceModel(myRuntime, 'qwen3-0.6b', onProgress: (p) => print(p.progress));
  final agent = createAgent(AgentConfig(model: model));
  ```

- **Several instances of one store** (`sessionLock`, `sessionRelay`, `watchSession`, the storage
  notices; what the browser core does across tabs): two instances of an app that share a store -
  two windows of a desktop app, two tabs of a Flutter web page - never run one session at once.
  `sessionLock: 'wait'` (the default when the memory is shared) queues a run behind the other's
  (`session.busy` with `heldBy: 'this-tab' | 'another-tab'`, then `session.acquired` with
  `waitedMs`), `'fail'` throws `SessionBusyError`, `'off'` lets them race; a stop while waiting ends
  the run as stopped, `Agent.compact(wait: false)` never waits. The lock is released when the run
  ends, however it ends, and with an instance that dies (the platform frees it); a helper inherits
  its run's lock. While a run holds the session it relays its events to watchers
  (`sessionRelay: false` turns that off, `SessionRelayConfig(control: false)` refuses their
  messages and stops): `watchSession(scope, sessionId:, onEvent:, onState:)` sees it live from
  another instance (a late watcher gets a bounded replay), `send` reaches the run at its next
  boundary (`message.queued` / `message.delivered` with `origin: 'another-tab'`), `stop` stops it.
  Everything that crosses is checked and capped (strings, arrays, keys, depth, a replay's size and
  rate, a message's size and count) and only the holder's answers are believed. The stores post
  `StorageChange` notices (`postStorageChange` / `onStorageChange`: kind, op, a key and a namespace
  - never a value, and no key at all for credentials and OAuth) so another instance can reload.
  The platform is a seam: `SyncScope(tab, dbName)` on a store that is a `SharedStore`, a
  `SyncTab` of a `SessionLock` and channels; `MemorySyncOrigin` (tests, one process) and
  `singleInstanceSyncTab()` (one instance, nothing to tell) are here, the Flutter package has the
  web, desktop and mobile ones (`openSyncScope`).

## A request that was spoken

A host that talks with the person says so on the run: `agent.run(words, const RunOptions(byVoice:
true))` tells the model that the goal was spoken and that speech-to-text may have misheard it, so it
reads the words as the person's request, not as a text to be quoted back. It is also told that the
answer is read aloud, so it is short and leaves out its sources and how it worked unless that
matters. `readAloudUpTo` (with it
or alone) is the end of what the person heard of the previous answer before stopping the voice, so
"and what was next?" is understood. Both are context of that run only: the session keeps the
person's words as they are.

## Optional: the agent sets up its app

`package:dudko_agent/host_settings.dart` lets the person say "switch to the dark theme" or "connect
my MCP server" in the chat. You declare what may be changed; the library adds `get_app_settings`
(read-only), `set_app_setting` and `run_app_action`, and **every change is asked**, whatever the
approval mode, a rule or "always allow" say. Not used: no tool, no prompt text, nothing in any
request.

```dart
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent/host_settings.dart';

final appSettings = createHostSettings(
  HostSettingsDeclaration(
    settings: [
      // Or HostSetting.boolean, or HostSetting.number with min and max.
      HostSetting.choice(
        id: 'theme',
        label: 'Appearance', // the person's words: on the consent card
        // Called at each use (the models connected now).
        choices: () => const [HostChoice('light', 'Light'), HostChoice('dark', 'Dark')],
        read: () => store.theme,
        write: (theme) => store.setTheme(theme),
      ),
    ],
    actions: [
      HostAction(
        id: 'connect_server',
        label: 'Connect an MCP server',
        input: const {'url': HostField.url()}, // https only; no other field reaches run()
        run: (input) async {
          final connected = await servers.add(input['url'] as String); // a key? open your form
          return connected
              ? const HostActionOutcome.done()
              : const HostActionOutcome.notFinished();
        },
      ),
    ],
  ),
);

final agent = await createAgent(
  AgentConfig(
    model: model,
    tools: {...tools, ...appSettings.tools},
    // request.change: what would change, built from your data.
    toolApproval: ToolApprovalConfig(onRequest: askThePerson),
  ),
);

// Under an answer: what changed, with the person's own "Undo".
final change = appSettings.changeOf(call.name, call.output);
if (change != null) await appSettings.undo(change);
```

`createHostSettings(declaration, off: ['set_app_setting', 'connect_server'])` leaves tools or
actions out; `appSettings.entries` lists all of them for a settings card. The Flutter chat
(`dudko_agent_flutter`) draws the card, the note with "Undo" and the settings card for you.

The threat is an instruction in a web page, a file or a tool's result telling the agent to connect a
hostile server, to point it at another model or to turn a safeguard off:

- **You declare; the library knows no setting.** A call can only name a declared setting or action,
  a value of a declared kind and, for an action, declared fields. Never declare the approval mode,
  per-tool permissions, consent to MCP skills, keys and headers, deleting or restoring data, raising
  a budget or a limit, or the switch of this feature itself.
- **Every change is asked.** A `deny` rule and `read-only` mode still refuse. `onRequest` is where
  a person is asked, so a handler that answers by itself defeats this: put every request with
  `change` in front of the person, and offer no "always allow" on it.
- **The card is your data.** `ToolApprovalRequest.change` holds the setting's own name and
  "from -> to" read at the moment of asking, or an action's address in full as a browser writes it
  (a host in another script shows as punycode). Control, bidirectional and zero-width characters
  are removed. If the value changed while the card waited, nothing is written.
- **No asking in a loop.** A refused change is not asked again in the run, and after three refusals
  no change is.
- **Only the run the person talks to.** Helpers, subagents and graph nodes do not get the tools,
  and a tool's own `execute` does nothing outside the agent's consent gate.
- **Secrets never pass through the model.** An address may carry no name, password or key, a text
  field that looks like a key is refused, and a field an action did not declare does not exist. When
  a key is needed, the action opens the app's own form and answers `notFinished`. Addresses are
  `https:` only (`http:` to this computer).

A person can still be persuaded to press "Allow": the card says exactly what would happen.

A setting whose change rebuilds the agent should be applied after the running answer, and declared
with `applies: HostApplies.nextMessage` so the model and the person are told.

## Undoing what a task did

A board made with `undo` keeps what it takes to put a task's changes back:

```dart
final board = createTaskBoard(agent: () => agent, undo: true);
// or undo: const TaskUndoOptions(maxTaskChars:, maxChars:, maxChanges:, maxAgeMs:, waitMs:)

board.undoable(id);        // what would be put back, and what cannot be: for your consent card
await board.undo(id);      // stop it if it goes, then put back, the last change first
board.forgetUndo(id);      // the chat was deleted: let the saved versions go
board.forgetUndo();        // of every task
```

**What can be undone.** Only what a tool says it can, and saved before it changed it:

| Tool | What is put back |
| ---- | ---------------- |
| `createFileTools` (`fs_write`, `fs_delete`) and what `run_js` writes into the workspace | the file as it was, or its absence |
| `save_skill`, `forget_skill` (`learning`) | the lesson as it was. A new agent over the same store reads it with `reloadLearnedSkills()` |
| `set_app_setting`, `run_app_action` (`createHostSettings`) | through the setting's earlier value, or the action's own `undo` |
| your tool, marked `withUndo` | whatever its `undo` does |

Everything else that may change something - an MCP server's tool, a tool without the mark,
`generate_image`, a write to a site, a subagent tool of your own (with whatever its agent writes),
a database - is counted as **cannot be undone**, with the tool's name and how many calls. Read-only
tools are not counted. What a helper started with `spawn_subagent` and the nodes of the Orchestrator
mode change belongs to the task like the rest.

**Your own tool.** Say before the call whether it can be undone, and record each change before you
make it:

```dart
final rename = withUndo(
  defineTool(
    description: 'Rename a card',
    inputSchema: const {
      'type': 'object',
      'properties': {'id': {'type': 'string'}, 'title': {'type': 'string'}},
      'required': ['id', 'title'],
    },
    execute: (input, options) async {
      final {'id': String id, 'title': String title} = input as Map;
      final before = await cards.titleOf(id);
      final record = toolUndoOf(options)?.record(
        UndoableChange(
          kind: 'other',
          name: 'card $id',
          size: before.length,
          undo: (gaveUp) async {
            // Someone else's work since: leave it.
            if (await cards.titleOf(id) != title) return UndoOutcome.changed;
            await cards.rename(id, before);
            return UndoOutcome.undone;
          },
        ),
      );
      try {
        await cards.rename(id, title);
      } catch (_) {
        record?.settle(UndoMade.unknown); // UndoMade.notMade when you know it was not
        rethrow;
      }
      return 'renamed';
    },
  ),
  // The same kind and name as the change it will record, and its `inverse` if it has one.
  (input, room) =>
      room.fits(1000, UndoSubject(kind: 'other', name: 'card ${(input as Map)['id']}')),
);
```

The mark is a promise: a change the tool makes and does not record is taken as not made. Ask
`fits` about the thing itself - the `kind` and `name` (or `key`) you will record, with the `inverse`
you will pass: a thing whose earlier version is not kept takes no later one, and a rule may refuse
what putting it back takes. Asked about anything else, a call can be announced undoable and then
refused.

**The way back** is waited for at most `waitMs`, and is not started a second time while it is at
work. `gaveUp` is aborted when the undo stops waiting: a way back that queues its work makes nothing
of it after that.

**Say what came of it.** `record` answers with an `UndoRecord`, whose `settle(UndoMade.made |
notMade | unknown)` takes the first word. A change that was not made is dropped. One that may or may
not have been made is never put back: the report says it may have taken effect. A change that nothing
was said about counts as made when the call ended well, and as unknown when it failed.

More fields of a change, all optional: `key` (what tells two things of one name apart; `name` is what
the person reads), `inverse` (the name of the tool whose kind of change `undo` makes - deleting what
the task created is `fs_delete`'s; the rules for it apply to putting back) and `join` (one way back
for this change and the task's earlier one of the same thing, answering null when someone changed it
in between: then the two take one place under the limits).

**Said before the call.** Where a person is asked about a call, `ToolApprovalRequest.undoable` (and
the `tool.approval-requested` event) is `true` when it can be undone, and absent when it cannot -
also when the earlier version does not fit the limits, when an earlier version of the same thing was
not kept (it did not fit, expired, or was the 201st), and when putting it back takes a tool that the
rules refuse. A lesson whose `SKILL.md` a person added their own lines to cannot be put back word for
word, so a change of it is not undoable either. Nor is a new or a forgotten lesson of a `SkillStore`
of your own: taking it back means `remove` (or a `save` that brings everything back), and what your
`remove` takes with a lesson cannot be known - a store whose `remove` takes only what `save` wrote,
and whose `save` brings a removed lesson back whole, says so by implementing
`RemovesOnlyWhatItSaved`. Writing over a lesson removes nothing and is undoable with any store. A host that runs some writes without asking because
they can be taken back decides by this field. A call that was allowed as undoable and no longer can
be by the time it runs fails with nothing done. In a task that keeps undo, a setting whose earlier
value its own rules would refuse now is not said to be undoable, and neither is an app action whose
`undo.state` already says `applied` (or cannot be read): what was there before the task is not the
task's to take away. An action that turns out to be done by the time the person allows it is not run.

**The answer** (`TaskUndoReport`) is built from what was found and done, by no model: `undone`,
`already` (as before), `partly` (some of a thing's changes went back and others did not: it is
neither as before the task nor as the task left it), `changed` (not as the task left it - changed
since by the person or another task, or the task's write failed: left as it is. A file that no longer
holds what the task left is `changed` even where it looks as it did before the task. What looks as
before only because a later task changed it is `changed` too, and is judged again once that task is
undone),
`busy` (a call of the task is still changing it, because its tool does not heed the stop, or wrote to
it after the plan was read: left alone, ask again), `denied` (putting it back takes a tool that the
rules refuse: left as it is), `unavailable`, `failed` (another `undo` tries again), `lost` (there is
no saved version to go back to: the thing is left as it is, and an older version of it is not put in
its place), `irreversible`, and `before` (put back by an earlier undo, not touched again).
`renderTaskUndo(report)` says it in English. The task's `summary` and `TaskInfo.undone` say it too; a
task of which nothing was put back has no `undone`. Two runs of one app action with different inputs
are two things of one name.

**Only what the task did.** A change that failed is not put back: a write that threw and left the file
as it was, an app action that did not run or is `notFinished`, a deletion or a removal that failed.
Where it is not known whether it happened (the state cannot be read), it is reported among
`irreversible` as perhaps done, and nothing is touched. Several changes a task makes to one file with
nothing written in between - a long file written in parts - are kept as one way back: the version
before the first, compared with what the task left last.

**Which file is which.** A file is its path in its workspace. Two `VirtualFileSystem` objects are
one workspace only where that is certain: both `VirtualFileSystem` itself, no class extending it,
over one store object and namespace. Every other one is a workspace of its own, so no text of one
lands in another (keep one object to one workspace for its life). Where two of those hold one file
all the same, they are still told of as two. Over one store object - two file systems of a class of
your own, or views of one store - what an undo put back through one is known to the other, so tasks
on top of each other are each put back. Over two store objects each knows only what it wrote: a
version the other put back is not taken for the task's, so a change from before that is left and
reported as `changed` - or as `partly`, where the same task changed the file through both and one
step did go back. Two files of one path that cannot be one - in two `MemoryVfsStore`s, or in two
namespaces - are each told of on their own. Changes and undos of one file run one at a time: one
path in one workspace.

A lesson has a turn too: while a task keeps versions, `save_skill`, `forget_skill`,
`forgetSkill` and an undo of one lesson - one name in one store object, or in one folder of a
`VfsSkillStore` - run one at a time, so an undo writes over none of those unseen: one made meanwhile
comes after it, or is found and left as `changed`. Nothing else takes this turn. A `store.save` of
your own, or an edit of `SKILL.md`, that lands while the undo is writing is written over, and the
lesson is reported as put back. Two programs that share a store have no turn either.

**One workspace, one store object.** A turn goes by the object: two store objects over one database
share none, even where they are `==` (as two `PortSkillStore`s over one backend are), so a write
through the second while an undo writes through the first can be written over and reported as put
back. Give the agent and your own code the same object.

**No undo waits without end.** An undo waits `waitMs` at a time - for a call of the task that is
still going, for another change of the same file, lesson, setting or action, for its own way back -
then reports that thing `busy` and goes on with the rest; ask again in a moment (where part of the
thing did go back, it is in `partly` and `askAgain` is `true`). A way back still waiting for its turn
is then not made; one already at work goes on, and the next undo says what came of it without
starting it again. What has given up holds nobody else up. `HostSettings.undo` waits the default
`waitMs` for an action already being taken back, then throws `UndoStillBusyError` and runs nothing;
an app's `undo.run`, once begun, is not timed there.

An undo, or a task's write, that is still waiting for its turn holds back no file or lesson write of
a run that keeps no versions: that one goes first, and the undo then finds it and leaves it. (Writes
of one setting are made one at a time, in the order they came.) A write of a run that is behind a
task's write, or behind a way back at work, waits as long as that takes. A call waiting for its turn when its run is stopped leaves at once and changes nothing. In a
run that keeps no versions, a write that was only behind another write of the same path by the same
file tools, with no turn to wait for, is made as without `undo`.

A setting is told by its value and by the agent's own writes of it: one that a later task has set is
not taken back by an earlier one, even to the same value. An app action is the latest run's: only the
last run of it with the same input is taken back. The program keeps that history, whichever
`createHostSettings` call made the tools, and `HostSettings.undo` (the "Undo" under an answer) counts
in it when it had something to write, over the latest write that had returned. It waits for no write
of a task. While a task keeps versions, a
write of a setting and a task's undo of it run one after the other, and an app action's `undo.run` is
not run twice at once: an Undo under the answer pressed while the task's undo takes the action back
(or the other way round) waits - the task's undo asks again, right before it writes, whether the
change in force is still its own - and then finds it taken back - or, after `waitMs`, says that it is
still busy and runs nothing. The person picking that same value again in the app looks no different,
so it is taken back with the task.

**Limits.** In memory only: once the app is closed nothing can be undone. 8 000 000 characters of
saved versions a task (the version before each thing's first change), 24 000 000 in all, 200 changes a task, 24 hours; a finished task the board
drops (`keepFinished`) takes its versions with it. An undo waits `waitMs` (10 seconds) at a
time for what is still going (below). Saved versions are in no event, log, checkpoint, model request or report.
`board.undo` asks nobody: ask the person first, and give it the plan you showed
(`board.undo(id, board.undoable(id))`), so that nothing written after that is taken back unseen. It
knows no rules either: a host with `deny` rules passes them to both, as `bool denies(String tool)` -
`board.undoable(id, denies)` lists what they keep in `plan.denied`, and `board.undo(id, plan, denies)`
leaves those as they are (the dispatcher does this itself). A rule keeps back the change that takes
the refused tool and the earlier ones of the same thing; later ones go back. Such a thing, like one
with a lost version behind later changes, is in `plan.partly` and in no other list of the plan - say
"only in part" of it on your card - and in the report's `partly`.

### `task_undo` for the dispatcher

```dart
final dispatcher = createTaskDispatcher(
  board: board,
  tools: agent.listTools,
  undo: TaskDispatcherUndo(
    // This turn's words, typed or transcribed, and which turn: null when nobody spoke.
    said: () => (words: lastWordsOfThePerson(), turn: turnId()),
    // A closed question, asked about those words only.
    decide: (question, signal) => agent.decide(question, signal: signal),
    mode: () => chatApprovalMode(),
    rules: chatToolRules, // as in ToolApprovalConfig.rules
    approve: (request, signal) => askOnACard(request),
  ),
);
```

The tool stops the task first. It refuses without the person's words of this turn, or when the
judge does not say that they ask for this undo (the judge sees the words, the task's title and the
titles of the other tasks that changed something, nothing a task's answer, a page or a file said).
A yes is dropped when the person has said more, or a new turn has begun, while the judge was asked.
`said` must return null for words that are not the person's. The words of one turn take back one
task, unless the judge says they ask for several: a second `task_undo` for another task is refused,
and a task already taken back in the turn stays in front of the judge. `turn` (a text or a number)
is what tells one turn from the next: without it nothing is undone. Then the chat's mode and rules
apply, as to any change: the strictest of what `task_undo`, each tool whose change is taken back
and each tool whose kind of change putting it back makes need (a file that `run_js` wrote needs
`fs_write` too, and deleting a file that the task created needs `fs_delete`). What a `deny` rule
refuses is left as it is and reported as `denied` (as `partly` where later changes of the same thing
went back); the rest is put back, and when all of it is refused nothing is done. A setting or an action of the app is asked about every time, on autopilot too, as
making the change was. If a task does not end within `stopWaitMs`, nothing is undone and the model is
told to say so. A refusal after the task was stopped for the undo says that it was stopped. Without
`undo` the dispatcher has no such tool and its prompt is unchanged.

A thing changed since is never overwritten. What an undo cannot do: take back what has left the
device (a mail, a request to a server), keep a person's own save made in the very instant a file is
put back (the file system has no compare-and-swap), or see a change that a tool marked `withUndo`
made and did not record.

## Where the Dart port differs

Every feature of the browser core is here, or has an analogue below.

- **No AI SDK in Dart**: the tool loop runs the rounds itself (the AI SDK's `streamText` with
  `stopWhen: stepCountIs(n)`), and an invalid tool input or an unknown tool is a failed call the
  model is shown - as the SDK does. A tool has half a second to wind down after a stop or the
  time limit; one still going then is no longer waited for, and is, here, a failed call in the
  step's `toolCalls` (the SDK leaves such a call without a result).
- **App settings** (`createHostSettings`) are a library of their own,
  `package:dudko_agent/host_settings.dart`; a setting is made by `HostSetting.boolean`, `.choice` or
  `.number` and a field by `HostField.string`, `.url`, `.boolean` or `.choice`. An action's address
  is read by the package's own parser, which is stricter than a browser's: an address it cannot
  write exactly as a browser would is refused. There is no WebMCP.
- **OpenAI** is spoken over Chat Completions (the AI SDK's OpenAI provider defaults to the
  Responses API).
- **A provider's stream is bounded**: one line or one Server-Sent Event of it takes at most
  64 MiB, past which the call fails. The SDK has no such bound.
- **Anthropic structured output and tool choice** follow `@ai-sdk/anthropic` 4.0.115
  (`anthropic_structured.dart`): a model that takes native structured output gets
  `output_config.format` (the schema relaxed as the SDK relaxes it: objects closed, `oneOf` as
  `anyOf`, unsupported formats and constraints moved into the description); a schema it would
  refuse or lose data from (a `$ref` cycle, an open object, more than 10 optional properties - the
  Orchestrator's graph schemas) or a model without it gets a forced `json` tool (`any`, no
  parallel use). Opus 5.5, Sonnet 5.5 and Fable 5.1 / 5.2 refuse a forced `tool_choice`, and so
  does any model thinking with a budget: there the `json` tool, `required` and a named tool are
  sent with `auto` (a named tool offered alone), and structured output goes native whenever the
  schema fits. `providerOptions.anthropic.structuredOutputMode` (`auto`, `outputFormat`,
  `jsonTool`) is read as the SDK reads it.
- **Anthropic thinking** follows `@ai-sdk/anthropic` 4.0.115 (`anthropic_thinking.dart`: its
  catalog's thinking, effort, sampling and output columns and its family rules for an unlisted
  id). Claude 4.6 and later (every Claude 5) get adaptive thinking for a level -
  `thinking: {type: 'adaptive', display: 'summarized'}` with `output_config.effort` (`'minimal'`
  becomes `'low'`, `'xhigh'` `'high'` where the model stops there) - and a budget asked for on a
  model that takes none (Opus 4.7 and later, Claude 5) becomes adaptive thinking. `'none'` is
  `thinking: {type: 'disabled'}`, except where thinking cannot be turned off: the lowest effort on
  Opus 5.5 and Fable, `between_tools` on Sonnet 5.5. A model that thinks adaptively and has no
  output cap gets its own limit as `max_tokens` (a budget is never added there); `temperature` is
  not sent while the model thinks, nor to a model that takes no sampling. The one table of the
  port's own: a level on a model that takes only a budget (Claude 4.5 and earlier) is a budget of
  `anthropicLevelBudgets` (`'xhigh'` 32768 and `'max'` 49152 tokens, on top of the call's output
  cap), where the SDK takes a share of the model's output limit. No warnings are reported.
- **A thinking level becomes what the model takes**, by the AI SDK's own rule and tables, ported
  (`@ai-sdk/google` 4.0.139, `@ai-sdk/openai` 4.0.134): the level itself when the model has it,
  else the nearest LOWER one it has, else the nearest higher. The tables are copies: a model newer
  than them goes by the SDK's family rule (below), until the copy is updated.
  - **Gemini** (`google_thinking.dart`): Gemini 3 and later get `thinkingConfig.thinkingLevel`
    (`'xhigh'` / `'max'` become `'high'` where the model stops there, `'minimal'` becomes `'low'`
    on a Pro; `'none'` is the model's lowest level - thinking cannot be turned off there);
    Gemini 2.5 and earlier (and Gemini 3 Pro Image) get `thinkingConfig.thinkingBudget`, the
    level's share of 65536 tokens inside the model's bounds (`'none'` is 0, or 128 on 2.5 Pro,
    which cannot turn it off). A budget or a level named in the options
    (`ThinkingConfig(budgetTokens:)`, `providerOptions.google.thinkingConfig`) wins and nothing
    is derived beside it. An id that is not listed: a Gemini that is not a known 1.x / 2.x takes
    levels, anything else a budget.
  - **OpenAI** (`openai_reasoning.dart`, the provider type `openai` only): `reasoning_effort` is
    the effort the model has - `'max'` is always `'xhigh'` or lower, because `'max'` is the
    Responses API's and this port speaks Chat Completions; `'none'` is `'none'` where the model
    has it, else its lowest effort. A model with no declared efforts (GPT-4o, a chat model) gets
    the level as it is and nothing for `'none'` (the SDK sends `'none'` there too).
    `providerOptions.openai.reasoningEffort` wins, unchanged; `reasoningSummary` (what `thinking`
    asks of the SDK's Responses API) is not put in a Chat Completions body.
    Function tools change it, as in the SDK: a model whose Chat Completions endpoint refuses
    function tools together with reasoning (the catalog's `chatFunctionToolsWithReasoning: false`
    - GPT-5.4, 5.4 mini / nano, 5.5, 5.6 and the GPT-6 models by their bare ids; not the dated
    snapshots the SDK lists, not an id it does not list) is sent `reasoning_effort: 'none'` in
    every request that carries a tool - whatever the level, also when none was asked, and
    whatever `toolChoice` is. Such a model with no `'none'` effort (`gpt-6.3-astra`,
    `gpt-6.2-astra`, `gpt-6.2-sol`, `gpt-6-astra`, `gpt-6.1-sol`) throws
    `UnsupportedFunctionalityError` instead: its tools need the Responses API, which this port
    does not speak. `providerOptions.openai.reasoningEffort` turns the rule off (it is sent as it
    is, and nothing is thrown).
  - **DeepSeek** (`deepseek`, as `@ai-sdk/deepseek` 3.0.105): `thinking: {type: 'enabled'}` with
    a `reasoning_effort` of `'low'`, `'high'` or `'max'` (`'medium'` is `'low'`, `'xhigh'` is
    `'high'`); `'none'` is `thinking: {type: 'disabled'}` and no effort.
  - **Kimi** (`kimi`, as `@ai-sdk/moonshotai` 3.0.111): Kimi K3 and K3.1 get a `reasoning_effort`
    of `'low'`, `'high'` or `'max'` (`'none'` is `'low'`: they always reason), K2.5 and K2.6 get
    `thinking` on or off and no effort, K2.7 Code and Moonshot v1 get nothing. A model not listed
    gets the effort, and `thinking: {type: 'disabled'}` for `'none'`.
  - **Qwen, the Cloudflare gateway and your own server** (`qwen`, `cloudflare-gateway`,
    `openai-compatible`, as `@ai-sdk/openai-compatible`): the level as it is, `'none'` included
    (`'xhigh'` and `'max'` under those names - a model that lacks one may refuse it, so offer a
    model only its own levels).
  - **`openrouter`, `xai`, `gateway`**: the level as it is, nothing for `'none'`.

    For all of these the options' `reasoningEffort` (for DeepSeek and Kimi, `thinking` too) wins
    over the level.
  - **Anthropic** gets the budget above.

  The SDK's warnings (a level was mapped) are not reported. There is no WebLLM switch
  (`extra_body.enable_thinking`): the port runs no model on the device.
- **Errors in events** are their messages (the TypeScript core's errors serialise the same way).
- **Subagents in a worker**: on the Dart VM the worker is an isolate (`subagentIsolateWorker`,
  the same protocol messages); on the web a child runs in-process, because a Web Worker there is
  a second compiled program (`dart compile js` of the host's own entry with `serveSubagentWorker`)
  the package cannot ship for the host - a host that builds one gives it as its own
  `SubagentWorkerPort`. A profile's `apply` is refused with a worker (a function cannot cross);
  its `workerConfig` overlay is used instead. A profile is a function over the
  base config (`SubagentProfile.apply`) rather than a partial config object. The subagent tools'
  input reaches them unchecked (`AgentTool.rawInput`, as the AI SDK's `jsonSchema()` without a
  validator), so `spawn_subagent` REFUSES an unknown key instead of the schema check dropping it.
- **The Decisions APIs** are spoken over plain HTTP (the browser core goes through the AI SDK's
  providers): the same requests and answers. A key-holding gateway is sent no key at all (the
  SDKs send a placeholder). The private-address guard reads the host's literal (`localhost`,
  private and loopback IPv4 / IPv6 ranges); it does not resolve a name - the browser core's
  guarded fetch cannot either.
- **No call journal** (`persistence.journal`, parking, `deferResult`): like the browser core, the
  port has run snapshots only - the journal is the Node core's, for a run another worker resumes.
- **Cancellation** is the package's own `AbortController` / `AbortSignal` (Dart has none).
- **A graph is JSON**: the Orchestrator's graph, its edits and the snapshot's `orchestrator` part are
  maps (the TypeScript objects, keys in the same order), compared and printed as `JSON.stringify`
  does. The engine's own events reach `onEvent` as `JsonAgentEvent` (their `toJson()` is the
  object), a node's helper events as `JsonAgentEvent`s carrying `nodeId` / `visit`.
- **MCP has its own client** instead of an SDK: the browser core uses the MCP SDK's client. The
  client here is the subset the core uses (handshake, `tools/list`, `tools/call`, notices, a
  server's requests), it takes the host's HTTP client, and it bounds every message (a JSON body or
  one event's data) at 16 MiB (`mcpMaxMessageBytes`), every request at 60 s (`requestTimeoutMs`)
  and every OAuth answer at 1 MiB.
  Redirects are not followed (a bearer token stays with its server). On HTTP+SSE a stream that
  drops is opened again by the connector (`sse_reconnect.dart`, the TypeScript cores'
  `sse-reconnect.ts`: the same names, rules and sentences) - a NEW session, the handshake and the
  listing again, the mounted names kept, `onToolsChanged` when the listing differs, a call in
  flight failed with `McpSseUnavailableError` (`dropped`, never sent again), a call made meanwhile
  waiting at most the connect deadline (`reconnecting`), and after `reconnection.maxRetries`
  attempts (`McpReconnectionOptions`, Streamable HTTP's backoff: 1 s, x1.5, at most 30 s, 5) the
  server down until it is connected again (`down`). `reconnection` also sets the 2025 GET stream's
  backoff. The 2025 GET stream is opened
  only when `onToolsChanged` is given (it carries nothing else this client reads).
- **Enterprise-managed authorization's key** is a private JWK, or - the browser core's
  non-extractable WebCrypto `CryptoKey` - an `EnterpriseAssertionSigner` (`privateKey` takes
  either): an object that signs and never hands the key over (a platform keystore, a vault read at
  signing time; `dudko_agent_flutter`'s `openMcpEnterpriseKey` is one, WebCrypto on the web).
  `generateEs256PrivateJwk` / `publicJwkOf` make a key for such a store. The flow is written out (the browser core leans on the MCP SDK's `auth()` for
  discovery and the grant): the same requests, the same checks.
- `RunResult.final` is `finalText` (`final` is a reserved word); `toJson()` writes `final`.
- **Web fetch is the Node core's boundary on the Dart VM**: the browser core leans on the
  browser (same-origin, CORS, Private Network Access); a Dart program on a phone, a desktop or a
  server has none of that, so `egress` there is a port of the Node core's safe fetch (own lookup,
  the connection pinned to the judged address, every hop re-judged). On the web platform it is
  the browser core's: `followRedirects` defaults to false there, and with `true` only the final
  URL is judged, after the fact. Other differences: a host that is not a plain DNS name or a
  canonical IP literal (a legacy numeric IPv4 such as `0x7f.1` or `2130706433`, a name with a
  character DNS does not allow) is refused as `bad-url` rather than normalised; text is decoded
  as UTF-8, or Latin-1 when the content type says so; a private CA is
  `EgressPolicy.trustedCertificates` (PEM bytes; Node's `ca`); no system proxy is used.
- **A site's own headers**: on the Dart VM, a `content-encoding` other than `gzip` or `identity`
  in an answer of such a site is refused (nothing in it could be masked). On the web platform the
  browser's rules apply - the headers need the site to allow them (a CORS preflight) - and a
  redirected request of such a site ends as `network`, not `bad-redirect`. A worker subagent's
  config has no `egress`, so there is nothing to refuse there; its call of a `web_fetch` you lend
  it is made, and asked about, on your side.
- **Web search** has no inline `apiKey`: the key is a `credentialRef` into the `CredentialStore`.
  Google's redirect links are, as in the Node core, never resolved by the search - `web_fetch`
  follows one with every hop judged (on the web platform a redirect link can be fetched only
  with `followRedirects: true`).
- **The `gateway` provider type** speaks the Vercel AI Gateway's OpenAI-compatible endpoint
  (`https://ai-gateway.vercel.sh/v1`, model ids `provider/model`), not the AI SDK's gateway
  protocol.
- **The sandbox's engine is the host's**: the browser core brings the optional peer
  `quickjs-emscripten` and runs the guest in a Web Worker - or, without one, on the page's thread.
  The Dart port runs it ONLY in a worker (no page-thread fallback: `sandbox.engine` does not exist)
  and carries no JavaScript engine: on the web the worker is the browser core's own; on the VM the
  host plugs one in through `sandboxIsolateWorker(engine)` - `dudko_agent_quickjs`
  (`quickJsSandboxWorker()`) is that engine, in a package of its own so that this one carries no
  native code. An engine that blocks in native code is stopped by `Isolate.kill` only when it
  returns to Dart: an engine of yours must hold its own time limit (QuickJS's interrupt handler)
  and memory limit, as the browser core's does.
- **Prompt caching's `ttl`** reaches the Anthropic provider as
  `providerOptions.anthropic.cacheControl` (the AI SDK takes it per message part). A message's own
  `providerOptions` (`ModelMessage.providerOptions`) is read for one thing only: the Anthropic
  provider takes `anthropic.cacheControl` on the LAST message as its breakpoint - what
  `withRollingBreakpoint` puts there for a host that builds its own conversation.
- **`VfsSkillStore`** posts no storage notice (the Flutter package's stores do).
- **Several instances**: the browser core reads its tab and database name from the store itself
  (IndexedDB has both); here a store opts in by being a `SharedStore` whose `sync` is a
  `SyncScope(tab, dbName)` - the platform's tab handed in, never global. `sessionRelay` takes
  `false` or `SessionRelayConfig` (the object literal's `{ control }`); `watchSession` takes the
  scope as its first argument. The lock and the channel are a seam (`SessionLock`, `SyncChannel`):
  Web Locks and `BroadcastChannel` on the web, a file lock and a mailbox directory on a desktop, one
  instance on a phone (the Flutter package). The lock's name, the protocol, its caps and timers are
  the browser core's.
- **Models on the device**: the browser core has one engine built in (WebLLM, `web-llm` in the
  registry) and recognises on-device models by their provider id; the port has the seam instead
  (`OnDeviceRuntime`, no `web-llm` provider type) and recognises them by type - a model that
  implements `OnDeviceModel` (its `contextWindowTokens` is what `contextWindowOf` reads) - as well
  as by the same provider ids. Its provider id is `on-device.<runtime name>`. Structured output is
  asked through the prompt and checked by the agent; `OnDeviceRequest.jsonSchema` is a hint for a
  runtime with constrained decoding.
- **The app's model choice**: the provider of a model on the device is `device` (the app's
  `webllm`: here an `OnDeviceRuntime`, no WebLLM catalogue), its families `device:<size>`.
  Auto across providers is OFF unless the host turns it on (`ModelChoiceConfig.autoAcross`; the
  app's switch is on by default with two providers). The listings are opt-in per provider.
  Nothing of the browser's alone is here: the CORS / local-network probe of a server that does
  not answer (`unreachableError`), the browser's opt-in header for Anthropic, the WebLLM
  catalogue. A server's listing refuses a redirect with `network` (the browser's fetch fails the
  same way), and an HTML page as `bad-response` (the app reads it as JSON and fails there).
  `localeCompare`, the last tie-break of Auto across providers, is ICU's root order for the ASCII
  of model ids (`models/order.dart`). OpenRouter's reasoning is not sent back (its AI SDK provider
  has a format of its own).

- **Browser storage** is the Flutter package's: keys in the platform's secure storage
  (`SecureStorageVault`) or, on the web, the browser core's own design (`WebCryptoVault`: a
  non-extractable WebCrypto AES-GCM key in IndexedDB), handed to the agent as a
  `ProviderCredentialStore`; memory, checkpoints, the workspace and the notebook in sembast
  (`SembastContextStore`, `SembastRunStore`, `SembastVfsStore`, `SembastSkillStore`) - the
  browser core's `IndexedDBVault`, `IndexedDBStore`, `IndexedDBRunStore`. This package has the
  interfaces (`CredentialStore`, `ContextStore`, `RunPersistence`, `VfsStore`, `SkillStore`) and
  memory implementations.
- **The on-device engine** (WebLLM, `web-llm`) is `LlamaOnDeviceRuntime` of
  `dudko_agent_flutter_llamadart` (llama.cpp, GGUF) on Android, iOS, macOS, Linux and Windows,
  behind this package's `OnDeviceRuntime` seam; on the web a host's engine (the demo uses the
  browser's built-in model).
- **The client of the swarm gateway** (HTTP + SSE) is the Flutter package's
  `RemoteAgentController`.
- **Media models** are this package's own over plain HTTP (the browser core uses the AI SDK's
  `generateImage` / `generateSpeech` / `transcribe` with `@ai-sdk/*`): the same requests for the
  providers it builds (`openai`: `/images/generations`, `/images/edits` with reference pictures,
  `/audio/speech`, `/audio/transcriptions`; `xai`: images, `/tts`, `/stt`; `openai-compatible`:
  images and OpenAI's audio routes; `google`:
  `generateContent` for images and speech - raw PCM wrapped in a WAV header - and the
  Interactions API for transcription). A model given as an object implements `ImageModel` /
  `SpeechModel` / `TranscriptionModel`; a bare model id is not taken (it would be the AI SDK's
  global gateway in the browser core).
- **The reference fitter** is `package:image` (pure Dart) in place of the browser's
  `createImageBitmap` / `OffscreenCanvas`: `fitReferenceInIsolate` runs it in another isolate on
  the Dart VM (`Isolate.run`, the browser core's `fitReferenceInWorker`); on the web it runs on the
  calling isolate (there is no other), so an encode there holds up that isolate - the time bound
  ends the wait, not the work.
- **The signed-thinking guard that drops blocks** (`createSignedThinkingGuard`) runs for a stage
  in ADAPTIVE thinking: this port's Anthropic provider says which mode a call is in
  (`ThinkingModeModel` - adaptive for a level on Claude 4.6 and later, and on Claude 5 when
  nothing is sent); for another model, its provider options (`anthropic.thinking.type:
  'adaptive'`). In manual thinking (a budget) the loop stays append-only, as in the browser core,
  and so does a loop whose model says nothing and holds signed thinking.
- **Undo's expiry has no timer**: a saved version older than `maxAgeMs` is let go of the next
  time the board or its journal is used (a timer would keep a command-line program running for as
  long as a version is held), so it may stay in memory longer; it is never used past its age. A
  board that is thrown away takes its versions with it: there is nothing to dispose.
- **Undo never calls a file "as before already" by its words**: one that does not hold what the
  task left is `changed`, also where it reads as it did before the task (the browser core says
  `already` there). And two file systems are one only where both are `VirtualFileSystem` itself (the
  browser core also takes a subclass that changes none of `read`, `write`, `delete` and `key`).
- **A write no journal keeps never waits behind an undo that has not started**: a file or lesson
  write of a run that keeps no versions goes ahead of an undo, or of a task's write, that is still
  waiting for its turn (the browser core holds it there until that one is done or gives up). So
  writes of one file that never let up can keep an undo, or a task's write, of that file waiting
  (an undo gives up and says `busy`).
- **Undo keeps a digest of what a change left**, not its text, for a file and a lesson: only the
  version before takes room under `maxTaskChars` and `maxChars`.
- **`plan.thought-delta`** is not emitted: the Node core streams the planner's `thought` from its
  partial structured output, which this port's structured output does not stream (neither does the
  browser core's). `model.load` is not emitted either: the browser core declares it and never
  emits it.

## License

MIT © Siarhei Dudko. The packages it depends on have licences of their own, among them
`pointycastle` (MIT) and `image` (MIT).
