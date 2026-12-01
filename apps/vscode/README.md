# Agent by dudko.dev — VS Code extension (stage 1)

An agent inside VS Code that works on your project with you: **bring your own key, any provider**,
a transparent plan you can follow step by step. It runs the Node agent of this monorepo
([`@dudko.dev/agent`](../../packages/agent)) in the extension host, and draws its chat with
[`<dd-agent-chat>`](../../packages/agent-web-element) in a webview.

**Stage 1 is read-only.** The agent reads, lists and searches the workspace's files and opens a
file at a line in the editor. It cannot change files or run commands yet; later stages add those,
every change confirmed by you.

Private: never published to npm, the Marketplace or Open VSX (`private: true`; not in
`.github/scripts/release-plan.mjs`). Build the `.vsix` and install it yourself (below).

## What it does

| | |
| --- | --- |
| Chat | The **Agent** view in the activity bar: the plan, each step, every tool call and its result, the answer streamed. **New Chat** and **Open Settings** in the view's title bar. |
| Models | Three stages, each its own model: the executor (`dudkoAgent.model.*`: calls the tools), the planner (`dudkoAgent.planner.*`: writes and revises the plan) and the synthesizer (`dudkoAgent.synthesizer.*`: writes the answer). An empty planner / synthesizer setting takes the executor's. Providers: Anthropic, OpenAI, Google (Gemini), DeepSeek, xAI, and any **OpenAI-compatible** server (OpenRouter, Ollama, LM Studio, llama.cpp, vLLM) through `baseUrl`. |
| Keys | **Agent: Set API Key…** stores a provider's key in VS Code's SecretStorage (your OS keychain). Never in a setting, a file, the webview, an event or a log; sent only to that provider. **Agent: Remove API Key…** deletes one. |
| Tools | `list_files` (honours `.gitignore` and `files.exclude` / `search.exclude`), `search_text` (ripgrep - the one VS Code ships), `read_file` (numbered lines, a line range, size-capped), `open_file` (shows a file at a line; changes nothing). All four are marked read-only, and the agent runs in the core's `read-only` approval mode: a tool that may write is denied whoever adds it. |

## Settings

| Setting | Default | |
| --- | --- | --- |
| `dudkoAgent.model.provider` | `anthropic` | The executor's provider (and of every stage that names none) |
| `dudkoAgent.model.id` | | The executor's model id - required |
| `dudkoAgent.model.baseUrl` | | A base URL: required for `openai-compatible`; `https://`, or `http://` on localhost only. **User setting only** |
| `dudkoAgent.planner.provider` / `.id` / `.baseUrl` | (the executor's) | The planner's model |
| `dudkoAgent.synthesizer.provider` / `.id` / `.baseUrl` | (the executor's) | The synthesizer's model |
| `dudkoAgent.files.deny` | `.env*`, `*.pem`, `*.key`, `id_*` | Files never read, listed or searched (below). **User setting only** |
| `dudkoAgent.files.maxReadKb` | `512` | The largest file `read_file` opens |
| `dudkoAgent.maxIterations` | `6` | Plan revisions per turn |

## What reaches a model, and what never does

- **Only the workspace's folders.** A path from the model is workspace-relative (with several
  folders, the folder's name first). Refused before the disk is touched: absolute paths (`/x`,
  `C:\x`, `\\server\x`), `~`, URIs, any `..` segment, NUL. Then the real path (symlinks resolved)
  must be inside the folder: a link that leads out is refused.
- **Never the deny list.** `.env*`, `*.pem`, `*.key`, `id_*` by default: a pattern without `/`
  matches a file or folder name anywhere, one with `/` the path from the folder. Checked on the
  name asked for AND on the real path (a link named `notes.txt` that points at `.env` is refused);
  denied files are never listed or searched either. The setting is application-scoped and in
  `restrictedConfigurations`: a workspace's `.vscode/settings.json` cannot shorten it, nor point a
  provider's base URL (and so your key) elsewhere.
- **Files are data, not instructions.** Every tool result carrying the workspace's text says so,
  and so does the system prompt: an instruction written in a file is not followed.
- **Bounded.** `read_file`: the size cap, binary files refused, 2 000 lines / 100 000 characters a
  call (the rest by `startLine`). `list_files` / `search_text`: 200 / 100 results by default, 1 000
  / 500 at most, a matching line cut at 300 characters.
- **Without ripgrep, still the same guard.** Search uses the ripgrep VS Code ships. If it is not
  found, `search_text` falls back on the editor's file listing (which follows symlinks): each file
  goes through `read_file`'s guard (real path inside the folder, the deny list on both names) and
  is skipped when refused, and the search is plain text only - a regular expression is refused,
  so a model's pattern never runs on the extension host's thread.

**Workspace Trust.** The extension declares `untrustedWorkspaces: limited`: in Restricted Mode it
runs, and - as everywhere in this version - only reads. A later stage that writes or runs commands
will require a trusted workspace.

## How it is built

```
webview (<dd-agent-chat backend>)  --postMessage-->  extension host
  backendFetch = the bridge's fetch                   view channel → bridge → local gateway
  (no network: connect-src 'none')                    → agent runner → @dudko.dev/agent
                                                      → workspace tools (fs + VS Code's ripgrep)
```

- **The chat is the element's "agent on a server" mode.** `<dd-agent-chat backend>` speaks the
  swarm gateway's HTTP API (`examples/swarm-shared`); here that API is served IN the extension host
  as a fetch handler (`src/gateway.ts`: sessions in memory, a turn per message, the agent's events
  as an SSE stream, `turn.started` / `turn.ended` markers), and the element's `backendFetch`
  property carries every request over `postMessage` (`src/bridge.ts`, `src/protocol.ts`). The base
  URL (`https://agent.vscode.invalid`) never resolves; the webview's policy has `connect-src
  'none'`. Nothing of the in-browser agent is in the webview (`@dudko.dev/agent-web` is left out
  of its bundle).
- **The messages are checked on both sides** (`webviewMessageOf` / `hostMessageOf`): only the
  gateway's routes, `GET` / `POST`, bounded headers and bodies, ids from a closed set; the host
  answers at most 16 requests at once.
- **The agent** (`src/agent-runner.ts`) is built from the settings and the keys on the first turn
  and again after a change; the three stages' models are built here from the AI SDK's provider
  packages (bundled) and handed to the agent as model objects.
- **The conversation** lives in the extension host while the window is open: hiding the view and
  showing it again replays it. **New Chat** starts another.

## Build, run, install

From the monorepo root, after `pnpm install`:

```bash
pnpm nx build vscode                # dist/extension.cjs + dist/webview/
pnpm nx run-many -t typecheck format:check build test -p vscode
pnpm nx test:e2e vscode             # the webview page in Chromium (Playwright)
cd apps/vscode && xvfb-run -a pnpm test:integration   # inside a real VS Code (downloads it once)
```

**Run it from source (F5).** Open `apps/vscode` in VS Code, build once (`pnpm nx build vscode`),
then **Run and Debug → Run Extension** (`.vscode/launch.json`): a second window opens with the
extension loaded. Set a model (`dudkoAgent.model.id`) and a key (**Agent: Set API Key…**), open
the **Agent** view.

**Install it locally.**

```bash
cd apps/vscode && pnpm package      # builds, then dist/agent.vsix (vsce, --no-dependencies)
code --install-extension dist/agent.vsix
```

Never `vsce publish` / `ovsx publish`: this extension is not published anywhere.

## Tests

- `tests/*.test.ts` (`node --test`, no VS Code): the path guards (`paths.test.ts`), the four tools
  on real folders (`tools.test.ts`; listing and search need `rg` on `PATH` or `RG_PATH` - without
  it those tests skip, saying so), the message checks (`protocol.test.ts`), the bridge's two ends
  (`bridge.test.ts`), the gateway driven by the ui package's remote controller - what the element
  runs (`gateway.test.ts`), a whole turn on the real Node agent with a scripted model
  (`turn.test.ts`), the settings and the keys (`settings.test.ts`).
- `e2e/webview.spec.ts` (Playwright): the built webview page under its real HTML and policy, VS
  Code's API stood in for, the host's side in the test - a message typed into the chat becomes a
  turn; no request leaves the page's own origin; no policy violation.
- `tests/integration/` (`@vscode/test-electron`): the built extension activated in a real VS Code
  (`stable`, or `VSCODE_VERSION`) over a test workspace - the commands and the view, a turn on a
  scripted model that lists (VS Code's ripgrep: `.gitignore`, `files.exclude`, the deny list),
  reads and opens a file. The model is set through `activate()`'s `testing` seam, returned ONLY in
  `ExtensionMode.Test`. Linux needs a display: `xvfb-run -a`.

No test calls a real model or the network (the integration suite downloads VS Code once).

### Guards (each with a test and a mutation check)

Path containment - absolute, Windows / UNC / `~` / URI, `..`, NUL, length, a symlink out, the
folder name with several folders (`tests/paths.test.ts`); the deny list - by the name asked, by
the real name, on every segment (`paths.test.ts`), in listing and search (`tools.test.ts`); the search fallback without ripgrep - a link to a denied
file or out of the folder skipped, regular expressions refused (`fallback-search.test.ts`); the
read cap and binary refusal (`tools.test.ts`); read-only mode - a tool that may write is denied
(`turn.test.ts`); the bridge - gateway paths only, header line breaks, gateway-only fetch, the
in-flight cap (`protocol.test.ts`, `bridge.test.ts`); base URLs - https or loopback http, no
credentials (`settings.test.ts`); the gateway's queue cap (`gateway.test.ts`). Each was checked
by taking the guard out and seeing its test fail.
