# apps/vscode — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `apps/vscode` (nx project `vscode`, package name
> `dudko-agent` - the extension id is `dudko-dev.dudko-agent`). The root `CLAUDE.md` has the workspace commands
> and the shared rules; this file is about this project only. The README is the user's manual;
> `MAINTAINERS.md` lists the guards, each with its test.

> **Maintainers' material is not in the README.** The README is the user's manual, published on the
> site and on the Marketplace. Building, testing, publishing, CI, version bumps and how the pictures are made go in
> [MAINTAINERS.md](MAINTAINERS.md) (or here), which the site does not publish; the site's
> `tests/no-maintainer-docs.test.ts` and `scripts/sync-docs.mjs` refuse that material on a page.

"Agent by dudko.dev" for VS Code. STAGE 5: reads, and - in a trusted workspace - writes files, uses
git and runs commands and tests, every change and every command asked in the chat (a file change
shown in VS Code's diff first, a command as its exact line); the Problems panel and the code's
symbols / outline / references / definitions / implementations / call hierarchy (read-only); an
opt-in code index searched by meaning (`search_code_semantic`); `/review` (one read-only turn,
findings as comments; **Agent: Review Changes** sends it) - the chat has no modes; a project's conventions (instructions, skills, `.claude` permissions)
and, on request, the editor's context; a quick start IN the chat (provider buttons, the key pasted
there, the model picked from the provider's own listing), a settings panel (⚙: the models, a
model per role, keys, switches) in its header and a quick model switch under the message box (the
composer's model chip, `quick-model.ts`: the connected providers' models and "All models…"; a pick
posts the same `set-model` as ⚙ → Models) - the header has only ☰ and ⚙; the status bar entry's
tooltip names the model; the chat in the Secondary Side Bar (`viewsContainers.secondarySidebar`, VS Code ≥ 1.104 -
`engines.vscode` is `^1.104.0` for it), **Agent: Open Chat** (`Ctrl+Alt+A`); the person's MCP
servers and the project's (`.mcp.json`, `.vscode/mcp.json`; stdio, Streamable HTTP, HTTP+SSE; OAuth -
CIMD or DCR - or a header token), their own skill folders, the workspace's past chats and
web search through the chat provider's own search. Published to the Visual Studio Marketplace ONLY by
`.github/workflows/publish-vscode.yml` (by hand, from main, Trusted Publishing: the publisher's
policy names that file and the `release` environment - rename neither); never from a machine, never
to npm (`private: true`, not in `release-plan.mjs`), not yet to Open VSX. `version` is bumped only
in a release PR of its own. The Marketplace page is this README: keep its links absolute.
What it sends where is stated in the site's `/privacy/` (`apps/site/src/pages/privacy.astro`):
change it with the code.

## Principles

- **The agent is the Node core; the chat is the element.** No agent logic here: `createAgent` of
  `@dudko.dev/agent` with tools and settings (`src/agent-runner.ts`). No chat UI here:
  `<dd-agent-chat>` in its `backend` mode (`src/webview/main.ts`). A change to what the chat draws
  is made in the React / ui / element package; a change to the loop in `packages/agent`.
- **No network between the webview and the host.** The element's `backendFetch` carries each
  request over `postMessage` (`src/bridge.ts`); the host serves the swarm gateway's API in process
  (`src/gateway.ts`). The webview's CSP has `connect-src 'none'`; the base URL is `.invalid`.
  Never open a port for this. A change to the gateway's API (swarm-shared, the ui package's remote
  controller) is a change to `gateway.ts` too.
- **Both sides check what they receive** (`src/protocol.ts`): a new message type gets its check
  and its test in `tests/protocol.test.ts`.
- **No `vscode` import outside `extension.ts`, `view.ts`, `vscode-host.ts`, `vscode-git.ts`,
  `vscode-index.ts` and `vscode-mcp.ts`**:
  everything else is tested in Node (`tests/`), the webview page in Chromium (`e2e/`, the same
  `view-channel.ts`), the `vscode` files in a real VS Code (`tests/integration/`).
- **Security boundary: the workspace tools** (`src/tools/paths.ts`, `workspace-tools.ts`,
  `fallback-search.ts` - search without ripgrep: the same guard per file, plain text only):
  workspace-relative paths only, no `..`, the REAL path inside the folder (symlinks), the deny list
  on the asked AND the real path and in listing / search, bounded results, the data note on every
  result with the workspace's text, every tool `markReadOnly`, the agent in `toolApproval.mode:
  'read-only'` unless the next point says otherwise. Each guard has a test and a mutation check -
  keep it so, and list the ones you touch in the PR.
- **Security boundary: writes** (`src/tools/write-paths.ts`, `write-tools.ts`): the reading guard
  first, then the deepest existing folder really inside, never through a symbolic link, never the
  deny list (asked and real), `.git` or `.claude/settings*.json`, caps, binary files never edited;
  `planChange` is the ONE place a change is checked - the approval handler previews with it and the
  tool runs it again; a review is held per CALL (the model's `toolCallId`, `ReviewStore`), a call
  without its open review writes nothing, a second change to a file under review is refused, and a
  reviewed change is written only if the file and the proposal are still what the person saw
  (`sameChange`: `before` / `after`), the person's text checked like the model's and written byte
  for byte (`vscode-host.ts`: `workspace.fs`, no save participants; a dirty document refused).
- **Security boundary: consent** (`src/agent-runner.ts`'s `agentConfig` and `createApprovalHandler`,
  `gateway.ts`'s `answers`): write and git tools are MOUNTED only when `trusted` and the mode is
  `ask-writes` (git's read-only tools: trusted only - a repository's config can run commands);
  the core in `ask-writes` asks for the rest; a write is planned and its diff opened BEFORE the
  question (no diff → refused, no write tool without a `review`), a refused one denied without
  asking; the handler waits for the answer from its FIRST line (the core shows the card before
  it calls the handler: an answer given while the diff opens must not be lost to a 404), and
  takes it only once the diff is open; NO `allow` rule is ever passed on, in either mode; each acting tool gives the card its
  words (`withApprovalSummary`: a write's path and line counts, a commit's message, the files a
  `git_stage` takes - exactly those are staged); the turn's
  answer comes only through `waitForAnswer` (AsyncLocalStorage scope). `git_push` is a rule 'ask'
  (`conventions.ts` forces it) AND `GitHost.confirmPush` (a modal) in the tool. Never add an
  "always allow" path around these.
- **Security boundary: conventions** (`src/conventions.ts`, read only when trusted - the runner
  ignores them otherwise): repository text is DATA under `INSTRUCTIONS_PREAMBLE` / `SKILL_PREAMBLE`,
  `| `-quoted, invisible characters removed, capped; read through the reading guard; skills without
  links, their files cleaned and under the note too; `composePermissions` only NARROWS: deny / ask
  apply and are read widely (`Edit` / `Write` → every write tool, `Bash` → every git and command
  tool, `Bash(git:*)` → every git tool, every `Bash(…)` → the command lines it names), an `allow`
  from ANY file is never applied, `git_push` / `run_command` / `run_tests` at least 'ask', hooks
  NEVER run and `env` is never read (all listed as ignored).
- **Security boundary: the editor's context** (`src/editor-context.ts`): every switch off by
  default and application-scoped; nothing of a file outside the workspace or on the deny list; the
  webview only names the keys of a message, the runner takes the host's values (`allowedContext`).
  A new key goes into `CONTEXT_KEYS` and `protocol.ts`'s `CONTEXT_MESSAGE_KEYS` (a test compares).
- **Security boundary: commands** (`src/tools/process.ts`, `command-policy.ts`, `command-tools.ts`,
  the command branch of `createApprovalHandler`). THE CARD IS THE GATE (the person sees the exact
  line and decides); the policy is a filter on top that FAILS CLOSED - a shell line cannot be read
  airtight, so where the check cannot see what runs it refuses; never claim it catches everything.
  `planCommand` is the ONE place a command is checked - one plain line (no control / invisible /
  bidi character, `invisible.ts`: the card shows exactly what runs), the `Bash(…)` deny rules read
  WIDELY (`readShell`: quotes out, cut into commands at every operator, `$(…)` / `sh -c` / `eval`
  read too; a command word by its NAME - path, `./`, `\`, case, a file pattern in a command's
  place; the rule's words in order in one command, through wrappers and options), with a deny rule
  set every expansion refused, whatever the rules a command named by an expansion or a pattern / a
  shell fed by a pipe / a git command with an expansion refused, no `git push` in any form the check
  sees (`push` / `send-pack` / `alias` in a line that runs git), never `.claude/settings` nor a
  shell write into `.claude/`, the folder through the reading guard; the
  handler plans it, refuses without asking, holds the plan per CALL (`CommandStore`), and the tool
  runs only a held plan that plans again the same (`samePlan`); `run_command` / `run_tests` are a
  forced rule 'ask' (no "always allow"), mounted only trusted + `ask-writes` + a `CommandHost`; the
  ONE way to skip the card is the person's exact list (`dudkoAgent.terminal.allowedCommands`,
  application-scoped, `exactlyAllowed`), and a project's `Bash(…)` ask still asks. The process: the
  shell the person chose with the line as one argument (`spawnArgsOf`: cmd.exe gets it quoted as
  Node quotes it, so `/s` leaves the card's line), its own process group (Stop / timeout / Ctrl+C /
  closing its terminal end the tree; what it leaves running is stopped when the shell ends,
  `backgroundStopped`), stdin closed, VS Code's variables out, `ADDED_ENV` added and listed on the
  card; the output cleaned (invisible characters too), capped, under `COMMAND_NOTE`. A test run's
  result is drawn under the answer by the webview (`test-run.ts`, `renderToolCard`; text only).
  The integration suite waits for the card BEFORE anything else (as for a diff) - keep that
  pattern.
- **Security boundary: `/review`** (`src/review.ts`, `agentConfig`'s `reviewTurn`, the runner's
  `runTurn`): the chat has NO modes - one prompt (`GENERAL_PREAMBLE`: how to work, fix a failing
  test, study the project) and the tools the trust and the approval mode mount (all but
  `add_review_comment`). A turn whose text starts with `/review` (`reviewRequestOf`,
  `review-command.ts` - pure: the webview bundles it) runs alone on the runner's second agent: only
  `REVIEW_TOOLS` (reading, code, git's reading tools, `add_review_comment`), the core in 'read-only'
  whatever the approval mode, the same rules, no MCP server; the next turn is the chat's agent
  again. Nothing reads a stored mode (none is kept, none is migrated). A tool a review may use joins
  `REVIEW_TOOLS`; `tests/review.test.ts` checks the set, and its read-only guard has a mutation
  check.
- **Code tools** (`src/tools/code-tools.ts`): read-only, every place a provider names through the
  reading guard (outside / link / deny list: left out), review comments plain text
  (`MarkdownString.appendText`) at a guarded file. VS Code's stable API cannot read another
  extension's test results (`testObserver` is proposed): `run_tests` runs a command - do not reach
  for the proposed API.
- **Security boundary: the code index** (`src/index/`, `src/tools/semantic-tools.ts`,
  `vscode-index.ts`). What is embedded is SENT to the embeddings provider: `code-index.ts`'s
  `prepare` is the ONE place a file is taken - the listing (`.gitignore`, `files.exclude`) and
  `skipReason` (deny list first, dependency / build folders, generated, binary), then the reading
  guard (`resolveWorkspacePath`: real path inside, deny list on the asked and real path, with a
  project's `Read(…)` deny rules - `projectReadDeny`), a regular file under the cap, no NUL; an
  update takes a new file only if the listing gives it (`listed`). Consent (`manager.ts`): the
  setting OFF by default and application-scoped, trusted workspaces only, a provider WITH
  embeddings (`embedder.ts`; Anthropic / DeepSeek / xAI have none - say so, fall back), its key from
  SecretStorage, and the person's yes for THAT embedder id (`provider:model:baseURL`, a modal,
  remembered in `globalState`) before anything is sent; the chat's base URL is never reused for
  another provider (an `openai-compatible` index without its own address takes the server the
  chat's setup connected - `openaiCompatible.baseUrl`, that provider's own). A setting that cannot
  be used says what is wrong and what to do (`IndexSettingsError`: `problem` / `fix`, the status's
  `action` the menu's first entry runs); an empty provider with no chat provider is "no provider",
  never "not a known provider"; a code index setting written only in a workspace's settings (VS Code
  ignores it: application scope - and `inspect()` does not show it, checked in a real VS Code) is
  named (`misplacedIndexSettings` reads the workspace's settings files; `indexSettingsIn`). On disk (`store.ts`): vectors and places only, no code text, in
  `globalStorage`, never the workspace. The search tool checks every hit through the reading guard
  AGAIN (a file denied after it was indexed never shows) and its fallback (symbols + ripgrep) too.
  Each guard has a test and a mutation check (`code-index`, `index-filter`, `index-manager`,
  `semantic-tools` tests). The test seam `setIndexEmbedder` (test mode only) is the one way past the
  consent.
- **Security boundary: the model on this device** (`src/index/device/`; `provider: device`). The
  code is embedded in a worker thread of the extension host (`embed-worker.ts`, bundled to
  `dist/device/embed-worker.mjs`) by onnxruntime-web's WebAssembly build and
  `@huggingface/tokenizers` - NOT transformers.js, whose Node build drags onnxruntime-node's native
  binaries and sharp into a .vsix that must be one file for every platform; the runtime's `.mjs` /
  `.wasm` are copied into `dist/device/` by `scripts/build.mjs` (shipped by `.vscodeignore`) and
  loaded from there, never a CDN; the worker makes no requests (`fetch`, `WebSocket`,
  `EventSource` replaced to throw - not a sandbox: say "makes no requests", never "no network") and
  gets no environment; the licences of what it bundles go into `dist/device/THIRD_PARTY_NOTICES.txt`
  at build (from the bundle's metafile).
  The ONE download is `download.ts` (a Node port of the app's `device-models/download.ts` - change
  both): a `DownloadConsent` (model + exact bytes) made only by `manager.ts` after
  `consent.granted(spec.id)` (the id names the revision AND the bytes: a catalogue change asks
  again), and a download runs ONLY right after a fresh yes in the same pass or from `rebuild()` -
  never on a refresh (chat opened, settings, trust, a new window), a cancelled one stays cancelled;
  clear / dispose / `removeDeviceModel` abort it; every address checked before the first request, redirects followed one hop
  at a time and each hop `*.hf.co` / huggingface.co over https, the size counted and cut off, the
  exact size and SHA-256, a `.part` renamed only when whole and checked, deleted otherwise;
  a stall (60 s without bytes) refused; before a start only sizes (`modelSizesHold`, cheap), the
  full `verifyModel` (size + hash) around a download, and the WORKER hashes every model file as it
  reads it (`pinned.ts`, the SHA-256 in `workerData`) - what runs is what was pinned.
  **Agent: Remove the On-Device Model** deletes it (offered after Clear Code Index).
  `catalog.ts` is a DELIBERATE COPY of the app's e5 entry (`apps/app/src/device-models/models.ts`)
  and `splitForWindow` / `meanVector` of its `adapters.ts`, verbatim: `tests/device-catalog.test.ts`
  reads the app's files (their code text) and fails when they differ - change both. Mean pooling + L2 (`pooling.ts`) is what
  transformers.js's `pooling: 'mean', normalize: true` does (checked against it: cosine 0.997 -
  the native and WebAssembly int8 kernels differ slightly). Each guard has a test and a mutation
  check (`device-download`, `index-manager`, `device-embedder` tests); `device-live.test.ts` runs
  the real model only with `DUDKO_DEVICE_MODEL=1` (after `pnpm build`; never in CI).
- **Settings a workspace must not set** (base URLs - they would send the key elsewhere -, the deny
  list, the approval mode, the editor-context switches, the shell, the timeout, the commands that run
  unasked, the code index's switch, provider, model and base URL) are `"scope": "application"` and in
  `capabilities.untrustedWorkspaces.restrictedConfigurations`.
- **Keys only in SecretStorage** (`src/keys.ts`): never a setting, an event, a log. The ONE time a
  key is in the webview is the setup card's field: `setup-key` carries it to the host once and the
  page clears the field; nothing the host posts carries a key (`SetupState` has `keys: boolean`
  flags only; `setupStateOf` reads anything but `true` as false).
- **Security boundary: the quick start** (`src/setup.ts`, `src/models.ts`, `src/setup-names.ts`,
  `src/webview/setup-ui.ts`; `tests/setup.test.ts`, `models.test.ts`, `protocol.test.ts`,
  `e2e/setup.spec.ts`): a key is checked against the provider's listing BEFORE it is kept (refused
  → nothing saved, nothing written); a key with a space / none refused before anything is sent; an
  OpenAI-compatible address through `checkBaseUrl` before the listing; the listing goes only to the
  provider's own address (or the base URL the person set) with its own header, `redirect: 'error'`,
  a timeout, pages bounded, only checked ids / names kept; the chat writes the person's USER
  settings only, and only `model.*` / `planner.*` / `synthesizer.*` (a model id, `MODEL_ID`) and the
  panel's switches (`PREF_GROUPS` - `prefValueOf`: each its own kind of value; never a base URL, the
  deny list, the shell, the timeout or `allowedCommands`). **No model id is ever written in the
  code, the settings or the docs as a default or an example** (it rots: `claude-sonnet-4-5` did) -
  `pickDefaultModel` picks the newest middle-tier chat model of the listing by family NAME;
  `tests/models.test.ts` fails on an id in `src/` or `package.json`. A turn without a key or a model
  throws `SetupNeededError` and the chat shows the setup card (`onSetupNeeded`) - never text telling
  the person to run a command. A key ADDED is not a provider CHOSEN: `saveKey` leaves
  `model.*` / `planner.*` / `synthesizer.*` as they are unless the chat has no model it can run (none
  set, or its provider's key gone) - then that provider and its default model; for the chat's own
  provider a model it no longer lists is replaced. The local server's address is its own setting
  (`openaiCompatible.baseUrl`, written with its listing, forgotten with Remove; the model's own
  `model.baseUrl` only when the model runs there); `setModel` writes a role's `.baseUrl` with the
  provider (the server's, or cleared when the provider changes - never another provider's proxy
  carried over); a role on the server names `openai-compatible` itself (a `.baseUrl` that followed
  the main model would carry another provider's KEY to the server), the inheriting roles' `.baseUrl`
  is cleared when the main provider changes and when a role goes back to "the model's" - but a role
  with a model of its own on the main model's provider keeps it when the main model moves: it names
  that provider (and its own address) itself; when a key makes a new provider the chat's (the old
  one had none), such a role's model id goes (it was the keyless provider's). A key REMOVED never
  touches the main model (the card asks for the key again, the same models come back); a planner /
  answer of its own on that provider goes back to the model's (it cannot run). A new
  address moves every role on the server, Remove clears them all. `tests/setup.test.ts`, each rule
  with a mutation check.
- **The gateway's cursor attempt is always 1** (`gateway.ts`): it never resumes a turn. An event's
  own `attempt` (the core's `retry` carries the RETRY's number) must never become the cursor's -
  it put every later event before the retry, and the chat (which drops a frame at or before the last
  it saw) showed no step, no approval card, no answer while the turn waited on a card nobody could
  see (`gateway.test.ts`).
- **Background commands** (`command-tools.ts`'s `background`, `BackgroundJobs`, `startProcess`):
  a server / watcher is started with `background: true` (part of the plan and of `samePlan`: a call
  planned in the foreground never runs in the background, nor back), the call returns after
  `waitMs`, the process keeps running in its terminal with no timeout; `command_output` /
  `stop_command` are read-only and touch only those jobs; at most `BACKGROUND_LIMITS.running`; all
  stopped by Stop the Running Command and on dispose. `agentConfig` sets `llmTimeoutMs` (a stalled
  model call never holds the chat forever).
- **The look**: the element's tokens from `--vscode-*` (`media/webview.css`) and `theme.ts`'s
  rules adopted into the chat's shadow root (`:host`-prefixed so they win whatever the order). A
  change to what the chat draws is still made in the React / ui / element package.
- **The test seam**: `activate()` returns `testing` (a scripted model, the gateway's handler) ONLY
  in `ExtensionMode.Test`. Nothing else switches on a test.
- **Finding the chat** (`src/entry-point.ts`, wired in `extension.ts`; `tests/entry-point.test.ts`):
  the Secondary Side Bar is often closed and its icon shows only while it is open, so the extension
  activates `onStartupFinished` for a status bar entry (`dudkoAgent.statusBar`, on by default), an
  editor title button (`menus.editor/title`, `dudkoAgent.editorButton`, on by default; a light and a
  dark icon, both shipped by `.vscodeignore`), "Open Chat" in the code index's menu, and opens the
  chat ONCE after the install (`dudkoAgent.welcomed` in the global state; never in
  `ExtensionMode.Test`) - or, for someone who set it up before, says ONCE where it is
  (`dudkoAgent.whereHintShown`: an information message with "Open Chat", never a modal); the walkthrough (`contributes.walkthroughs`, `media/walkthrough/*.md`,
  shipped by `.vscodeignore`). Activation runs in EVERY window now: nothing at activation may list
  or send the project, start a server, call a provider or ask the person - the code index starts
  (`codeIndex.start()`) when the chat view is resolved or one of its own commands runs, never
  before; the chat opens by itself only for a person who never set it up (no provider, no key).
- **Finding code**: `review.ts`'s `FIND_CODE_LINE` (in the general prompt) orders it - the
  language servers' symbols, then `search_code_semantic`, then `search_text`. A new code tool joins
  `CODE_READ_TOOLS` (a review keeps it too), `conventions.ts`'s `KNOWN_TOOLS` and `Read` mapping.
- **Security boundary: MCP servers** (`src/mcp-config.ts`, `src/vscode-mcp.ts`, `agentConfig`;
  `tests/mcp-config.test.ts`): `dudkoAgent.mcp.servers` is application-scoped AND only its USER
  value is read (`inspect().globalValue`); checked (`readMcpServers`: names, args, env, absolute
  cwd, an HTTP URL https or loopback http without credentials, `headers` only as `${env:…}`
  references, at most 20); the PROJECT's servers (`readProjectMcpServers`: `.vscode/mcp.json` then
  `.mcp.json` of each local folder, JSONC, a name of the setting wins) listed OFF and switched on
  only in the panel, trusted only, after a modal (`enableProject`), kept per fingerprint in the
  workspace state (`PROJECT_ON`; the fingerprint names the file: a change turns it off); their
  variables filled only at start (`resolveMcpServer`: a variable never decides a URL's scheme or
  host - `checkWrittenUrl` - and the URL is checked again; the setting's servers expand a header's
  `${env:NAME}` and nothing else), `${input:id}` asked once into SecretStorage per server
  (`mcpInputKey`: by fingerprint - never another server's of the same file), nothing of a project's
  server reached - variables, connection, "Sign in" (`signIn` and the panel's button) - unless
  trusted, switched on and allowed (`mayReachMcpServer`); the modals (`consentQuestion`, naming a
  project server's file) show header / env values as written, literals masked (`maskMcpValue`),
  and every variable read (`variablesOf`); a stdio server in its folder, OAuth if it has no
  Authorization header (CIMD `https://agent.dudko.dev/oauth/vscode.json` - its ONE redirect the
  port-less loopback `http://127.0.0.1/callback`, never a custom scheme: an authorization server may
  refuse the whole document for one; the site's build checks it - else DCR); each
  server asked about in a modal before it starts / is connected to, the answer kept by
  `fingerprintOf` (command, args, env names AND values, cwd - or the URL: any change is asked
  again; "Never" kept, "Not now" for the window); mounted only trusted + `ask-writes`, never in a
  `/review`; `rules['<server>__*'] = 'ask'` so every call is asked (a server's `readOnlyHint` is its
  claim) unless a rule denies; OAuth through an RFC 8252 loopback redirect
  (`src/mcp-loopback.ts`, no `vscode` import: a one-answer listener on 127.0.0.1 and an ephemeral
  port, exact `/callback`, the state checked, a timeout, a fixed page; the system browser through
  `openExternal`; on a remote the port forwarded by `asExternalUri`, used only when it comes back
  http on loopback) - and only in VS Code in a browser (`UIKind.Web`, or a forward that is not
  loopback) through VS Code's URI handler (`/mcp-oauth`, DCR only: CIMD-only servers cannot be
  signed in to there, and the error says so); the flow started only by "Sign in" after a modal; the
  tokens in SecretStorage (`dudkoAgent.mcpOAuth.*`). Each listener guard has a test and a mutation
  check (`tests/mcp-loopback.test.ts`). A new
  MCP surface gets its guard test and a mutation check.
- **Chats** (`src/chat-store.ts` over `src/chat-history.ts`; `gateway.ts`'s `restore` /
  `onTurnEnded`): one SQLite file in `globalStorageUri` (`@dudko.dev/agent/store-sqlite`, loaded at
  the first use - never at activation), never the workspace's files; a workspace's rows under its
  own `owner` (`chatWorkspaceOf`); a turn is two messages added with `messages.patchChat`, never a
  rewrite of the chat or the list. The workspace state is the old way (`chat-history.ts`): used
  in a container (`keepsChatDatabase`: a rebuild would take the file), without `node:sqlite` and
  when the database cannot be used (said once, the file left), its chats
  copied over at first use, read back, marked - its value is not deleted (an older version reads
  it), only the chats the person deletes. A deleted chat stays deleted (also one deleted by another
  window while its turn ran). A restored chat is replayed as `turn.started` / `turn.ended` frames
  and its turns are the next turn's history. Tests: `tests/chat-store.test.ts`.
- **Security boundary: helpers** (`agent-runner.ts`'s `DYNAMIC_SUBAGENTS`, `agentConfig`'s
  `subagents`; `tests/subagents.test.ts`): `dudkoAgent.subagents` (on by default, application
  scope, user setting) mounts the core's `spawn_subagent` with tight limits (one level, 6 a turn, 2
  at once, `defaultTools: 'read-only'`). A helper is a nested run over THIS agent's tool objects,
  gate and models - never a config of its own: whatever the trust, the approval mode and `/review`
  leave out of `tools` it cannot have (a name it lacks is refused), its writes / commands / pushes
  reach `createApprovalHandler` inside the turn's `turnScope` (the card carries `subagent`; diff,
  modal, `CommandStore` as for the agent), the conventions' rules bind it. Off: no `subagents` in
  the config at all. Each guard has a test and a mutation check; the gateway passes `subagent.*`
  through untouched (the chat draws the rows and the "N agents" chip).
- **Thinking** (`src/thinking.ts`, `gateway.ts`, the runner's `runTurn`, `webview/main.ts`;
  `tests/thinking.test.ts`): `dudkoAgent.thinking` (auto | off | low | medium | high | xhigh |
  max, default auto; application scope, user setting, in `restrictedConfigurations`) is the
  level of the element's Thinking chip (`options.showThinking`), whose levels are
  `thinkingLevelsFor(provider)` - `xhigh` / `max` only where the provider's AI SDK package lists
  them, none for an OpenAI-compatible server. The chip's change (`dd-agent-thinking-change`) is
  written back as a `set-pref` (the panel's `Thinking` select too); a setup state moves the chip.
  A provider whose levels differ sets them on the LIVE element (`followThinking`:
  `chat.thinkingLevels`, then the level): never a new element - that lost the person's unsent
  draft (and happened once at startup, when the setup state arrived); a level the new provider
  lacks becomes Auto. `e2e/webview.spec.ts` (the Thinking chip) holds the draft and the element. The remote controller sends the
  level as each message's `thinking` (`off` = `none`, nothing for `auto`); the gateway checks
  it strictly (`turnThinkingOf`: the protocol's levels, anything else 400 `invalid_thinking` -
  the webview is not trusted), a turn takes the latest of its messages' (a steer never changes
  the running turn), and the runner passes it to `agent.run({ thinking })` - dropped
  (`runThinkingFor`) when above `high` and the chat's provider lacks it. `auto` passes nothing:
  the requests are what they were without the setting. A level grants nothing: `/review` and
  Restricted Mode keep their tools. Each guard has a test and a mutation check.
- **Web search** (`src/web-search.ts`): off by default (`dudkoAgent.webSearch.enabled`, user
  setting); the core's `search.engine` running the chat provider's own server-side search tool
  with its key; no search for a provider without one.

## Commands

```bash
pnpm nx run-many -t typecheck format:check build test -p vscode
pnpm nx test:e2e vscode                                # Playwright over dist/webview
cd apps/vscode && xvfb-run -a pnpm test:integration    # a real VS Code (downloaded to .vscode-test/)
cd apps/vscode && pnpm package                         # dist/agent.vsix (publishing: the workflow)
cd apps/vscode && node scripts/screenshots.mjs         # the README's docs/screenshots/ (not as root)
```

The README's screenshots are rendered from a REAL VS Code (`scripts/screenshots.mjs`: the pinned
version, the built extension installed in a fresh profile, Playwright over the DevTools protocol, a
scripted OpenAI-compatible server on loopback - no key, no network), quantized by sharp. The
README names them by absolute `raw.githubusercontent.com/.../main/...` addresses (the Marketplace;
the site's `sync-docs.mjs` copies them into its own `public/docs-media/`); `.vscodeignore` ships
none. The chat's clock is pinned in the run (`pinClock`), so the durations it draws are the same on
every run and so are the PNGs. After a visible change to the chat, the setup card, the ⚙ panel or
the editor's Agent button, render them again and commit the PNGs.

`test` needs `rg` on PATH (or `RG_PATH`) for the listing and search tests and `git` for the git
tools' tests; without them those skip. The process and command tests run real child processes
through `/bin/sh` (skipped on Windows). The integration suite needs `git` (its workspace is a
repository) and runs with `--disable-workspace-trust` (a trusted workspace).
