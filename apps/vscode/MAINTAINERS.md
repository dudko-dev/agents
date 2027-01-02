# Agent by dudko.dev (VS Code) - for maintainers

The README is the user's manual: it is published on the site (https://agent.dudko.dev/docs/vscode/)
and on the Visual Studio Marketplace (`.vscodeignore` ships it in the `.vsix`). This file is for
whoever builds, tests or publishes the extension; neither the site nor the `.vsix` carries it. The
rules and the why are in [CLAUDE.md](CLAUDE.md).

## How it is built

```
webview (<dd-agent-chat backend>)  --postMessage-->  extension host
  backendFetch = the bridge's fetch                   view channel → bridge → local gateway
  (no network: connect-src 'none')                    → agent runner → @dudko.dev/agent
                                                      → workspace tools (fs + VS Code's ripgrep)
                                                      → write tools (diff review, workspace.fs)
                                                      → git tools (VS Code's git extension)
                                                      → command tools (a pseudoterminal, the
                                                        process the extension's own)
                                                      → code tools (VS Code's providers, the
                                                        Problems panel, the comments API)
                                                      → read aloud (src/speech.ts: the
                                                        provider's text-to-speech)
                                                      → code index (src/index/: chunks, vectors
                                                        in globalStorage, the embeddings provider
                                                        or src/index/device/: e5 in a worker thread)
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
- **Approvals** go through the gateway's `POST /sessions/:id/answers/:requestId` (`{ approved,
  reason? }`, checked; 404 when nothing waits for that id, 409 once answered): the core's
  `toolApproval.onRequest` waits on it, carried to the turn by an `AsyncLocalStorage` scope
  (`agent-runner.ts`). The chat draws the core's `tool.approval-requested` as its approval card.
- **The protocol's version and steering**, as the swarm gateway's (packages/agent-protocol): every
  answer names `agent-protocol-version: 1` and the state `protocolVersion` (the chat refuses another
  major). A message the person types while a turn runs comes with `steer: true` and goes INTO the
  turn through the run's `createRunControl()` (`setSteer`, given by the runner); its
  `message.queued` / `message.delivered` carry `messageId`, `turn.ended` lists `steered`, the
  history's user turn keeps what was delivered, and what the run did not take is the next turn
  (dropped on a stop). What this gateway still lacks of the swarm's (no `ask_user`: the runner
  does not configure it; no `held` answers: its approvals wait from the gate's first line, so an
  answer is never early; the rest) is the contract's README, "Known gaps".
- **The diff** is VS Code's own (`vscode.diff`): the proposal lives on an in-memory, writable file
  system (`dudko-agent-proposal:`), the other side of a new or deleted file on a read-only one.
- **The editor's context** is taken by the host (`vscode-host.ts`'s snapshot, `editor-context.ts`'s
  rules) and posted to the webview (`context`, checked) for the chip; a message names the keys it
  shares and the runner takes the host's values for them.
- **A command** is planned (`command-tools.ts`, `command-policy.ts`), asked, then run by
  `runProcess` (`process.ts`: `spawn` of the shell with the line as one argument, its own process
  group) while a pseudoterminal (`vscode-host.ts`) mirrors its output; the terminal's Ctrl+C and
  close stop it.
- **`/review`** goes as the message's text; the runner reads `/review` at the start of a turn and
  runs that turn alone on its review agent (`review.ts`: read-only, its tools only). **Agent: Review
  Changes** posts `review` to the page, which sends `/review`.
- **The setup** (`src/setup.ts`, the page's half `src/webview/setup-ui.ts`, the names both share
  `src/setup-names.ts`): the host posts `setup` (which providers have a key - never the key -, the
  models in use, the panel's switches); the card's Save posts `setup-key` ONCE (the page clears its
  field), the host lists the provider's models with it (`src/models.ts`: the provider's own
  `/models`, checked), keeps it only if the provider took it, sets the provider and the default
  model, and answers `setup-result`. The panel's Models and the model chip under the message box (`quick-model.ts`, the
  composer's `model`) post `list-models` / `set-model` - the same message, so both show the same
  model -, the panel's switches `set-pref` - only its own switches, written as your user settings.
- **Read aloud** is the element's `readAloud` option (`src/webview/read-aloud.ts`): this
  computer's `speechSynthesis` in the page, or `speak` to the host (`src/speech.ts`, the AI SDK's
  `generateSpeech`) and `speech` back with the audio as base64, played from a `blob:` URL
  (`media-src blob:`). The button is set on the live element only when it can work
  (`followReadAloud`: never a new element, which would lose the person's draft).
- **The look** follows the theme: the chat's `--awr-*` tokens from VS Code's `--vscode-*` variables
  (`media/webview.css`), and a few rules adopted into the chat's shadow root
  (`src/webview/theme.ts`).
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
extension loaded. Open the chat (**Agent: Open Chat**) and set it up on its card.

**Install it locally.**

```bash
cd apps/vscode && pnpm package      # builds, then dist/agent.vsix (vsce, --no-dependencies)
code --install-extension dist/agent.vsix
```

**Publishing** is the owner's, by hand: bump `version` here (a release PR of its own), merge, run
the **Publish VS Code extension** workflow (`.github/workflows/publish-vscode.yml`) from `main`. It
publishes through the Marketplace's Trusted Publishing (`vsce publish --oidc`: no token stored; the
publisher's policy names that workflow and the `release` environment) and attaches the `.vsix` files
to a `vscode-v<version>` GitHub release. It publishes one package per system with its audio module
and one without, built by `vscode-audio-prebuild.yml` in the same run; when one of them is missing,
nothing is published. Never `vsce publish` from a machine.

**The screenshots** in the README (`docs/screenshots/`) are rendered by `node scripts/screenshots.mjs`
after `pnpm nx build vscode`: a real VS Code (the version pinned in the script, downloaded once into
`.vscode-test/`; `xvfb-run` where there is no display) with the built extension installed in a
fresh profile, a sample project in a temporary folder, and a scripted OpenAI-compatible server on
loopback as the model - no key, nothing leaves the machine. Playwright drives the window over the
DevTools protocol at twice the pixels; the PNGs are quantized (sharp). Run it as a user other than
root (VS Code marks a root window "Superuser"). They are docs: `.vscodeignore` ships none of them.

## Tests

- `tests/*.test.ts` (`node --test`, no VS Code): the path guards (`paths.test.ts`), the four
  reading tools on real folders (`tools.test.ts`; listing and search need `rg` on `PATH` or
  `RG_PATH` - without it those tests skip, saying so), the write guard and the write tools
  (`write-paths.test.ts`), the git tools on a real repository through the git CLI
  (`git-tools.test.ts`; needs `git`, else they skip), the conventions (`conventions.test.ts`), the
  editor context (`editor-context.test.ts`), the approval gate end to end - the chat, the bridge,
  the gateway's `answers`, the core, the tools (`approval.test.ts`), the message checks
  (`protocol.test.ts`), the bridge's two ends (`bridge.test.ts`), the gateway driven by the ui
  package's remote controller (`gateway.test.ts`), a whole turn on the real Node agent with a
  scripted model (`turn.test.ts`), the settings and the keys (`settings.test.ts`); stage 3: the
  process (`process.test.ts`, real child processes), the command line's checks
  (`command-policy.test.ts`), the command tools on a real folder (`command-tools.test.ts`), the
  command's consent end to end (`commands-consent.test.ts`), the code tools (`code-tools.test.ts`),
  `/review` and the chat's prompt (`review.test.ts`); stage 4: the chunking (`index-chunk.test.ts`), what the index never
  takes (`index-filter.test.ts`), the index on real folders with a fake embedder - build, ranking,
  incremental updates, renames, saving and loading (`code-index.test.ts`), its consent and life
  (`index-manager.test.ts`), the search tool and its fallback (`semantic-tools.test.ts`); the model
  on this device - its download's guards (`device-download.test.ts`), its input and pooling and the
  worker's embedder against a fake thread (`device-embedder.test.ts`), the catalogue against the
  app's (`device-catalog.test.ts`), and, opt-in only (`DUDKO_DEVICE_MODEL=1`, after a build: it
  downloads 129.1 MB), the real model end to end (`device-live.test.ts`).
- `e2e/webview.spec.ts` (Playwright): the built webview page under its real HTML and policy, VS
  Code's API stood in for, the host's side in the test - a message typed into the chat becomes a
  turn; the host's context shows in the **Sharing** chip and goes with a message; an edit is asked
  in the chat, allowed with its button and made; no mode picker, `/review` offered and run read-only
  on its tools for one turn (and from the host's **Review Changes**); a command's card shows its exact line, its button runs it; no request
  leaves the page's own origin; no policy violation.
- `tests/integration/` (`@vscode/test-electron`): the built extension activated in a real VS Code
  (`stable`, or `VSCODE_VERSION`) over a trusted test workspace that is a git repository with a
  `CLAUDE.md` and a `.claude/settings.json` (a push denied, a hook, an env var) - the commands and
  the view; a turn that lists (VS Code's ripgrep: `.gitignore`, `files.exclude`, the deny list),
  reads and opens a file; an edit shown in the diff editor, a line taken back in it, the rest
  written; `git_status` / `git_diff` through VS Code's git, `git_push` denied by the project's rule,
  the `CLAUDE.md` quoted in the system prompt; the editor context off, then on; a command asked on
  its card (the wait for the card registered first), run in a terminal, its output read back, a
  project's `Bash(rm:*)` deny refusing a compound line; **Agent: Stop the Running Command** ending a
  long one; the Problems panel and symbols / references (a test provider AND VS Code's own
  TypeScript server) with the `.env`'s left out; `/review`: no tool that writes, a finding shown as
  a comment; stage 4: a fixture TypeScript project read by VS Code's own TypeScript server - a
  file's outline, implementations, a definition, the incoming calls - with a denied folder that
  implements and calls into it left out; the code index turned on with a fake embedder: built,
  nothing of the deny list or the ignored / excluded files sent, searched by meaning through a turn,
  a new file indexed by the watcher and a deleted one dropped, cleared; the hook never ran; the
  `.env` untouched. The model is set through `activate()`'s `testing` seam, returned ONLY in
  `ExtensionMode.Test`. Linux needs a display: `xvfb-run -a`.

No test calls a real model or the network (the integration suite downloads VS Code once).

### Guards (each with a test and a mutation check)

Reading - path containment: absolute, Windows / UNC / `~` / URI, `..`, NUL, length, a symlink
out, the folder name with several folders (`tests/paths.test.ts`); the deny list - by the name
asked, by the real name, on every segment (`paths.test.ts`), in listing and search
(`tools.test.ts`); the search fallback without ripgrep - a link to a denied file or out of the
folder skipped, regular expressions refused (`fallback-search.test.ts`); the read cap and binary
refusal (`tools.test.ts`); a capped listing always the first files by path (`tools.test.ts`, 20
runs).

A file with a byte-order mark keeps it, once, through `read_file` and the shipped write host
(`write-bom.test.ts`).

Writing (`write-paths.test.ts`) - the reading guard first; the deny list by name and by the real
folder; `.git` and `.claude/settings*.json` protected; nothing through a link; a linked folder
out, or into a denied / protected folder, refused; must / must not exist; exact-once edits; the
content cap, NUL and binary files; line endings kept (CRLF, mixed, `files.eol`); a rename across
folders; a project's write-deny patterns; the
change checked again when it runs - a file changed after its diff (edit and delete), a call that
is not the change shown, the person's text checked like the model's; a review answers its own
call only (another call's review is not consent; taken once); a change nobody was shown (no
review, or one whose diff never opened) never written; the approved text written byte for byte;
the review store holds a change per call and sees a second change to a file under review.

Consent (`approval.test.ts`) - the diff before the question, nothing written while it waits; a
rejected change never made, its diff closed before the model goes on; the person's edit in the
diff is what is written; a refused write denied without asking; an untrusted workspace: no write
or git tool, no convention read, read-only - and an untrusted build ignores conventions it is
given; `read-only` mode: no write tool, no `allow` rule passed on; an `allow` rule never lets a
write or a git change run unseen (`ask-writes` too); a change whose diff cannot be opened refused
and nothing written, no write tool without a diff view; a second change to a file under review
refused, the first written as the person left it; an answer given while the diff is still
opening kept (not lost to a 404), taken only once the diff is open; push asked, then confirmed, once
per call (`git-tools.test.ts` too); the editor context: the host's values for the keys the chat
sent. The gateway's `answers` (`gateway.test.ts`): shape, unknown id, answered once, a stop ends
the wait, one question per id at a time.

Helpers (`subagents.test.ts`) - the limits pinned (`DYNAMIC_SUBAGENTS`); the switch off (and
absent): no `spawn_subagent` offered, no `subagents` in the config; a helper given no tools gets
only the reading ones in `ask-writes`, and starts no helper (depth 1); in Restricted Mode and in
`read-only` a helper named a write tool is refused and one named none reads only, nothing asked or
written; in a `/review` a helper named a write / command tool is refused; a helper's edit opened in
the diff and asked on the card that names the helper (`subagent` = its row), nothing written until
approved; a helper's rejected edit never made; a helper's push asked on the card (a project's
`allow` not passed on) and then confirmed in the modal; a project's deny rule denies a helper's
write without asking or showing it. The chat draws a helper (`subagents` in the snapshot, its
task, its answer back to the agent).

Thinking (`thinking.test.ts`) - the gateway refuses a `thinking` that is not one of the protocol's
levels (`auto`, `off`, another case, a non-string) with 400 `invalid_thinking` on `POST /sessions`,
`/messages` and a steer, and no turn runs; `auto` sends nothing - no `thinking` in the message,
no `reasoning` and no thinking provider option on any model call, the calls the same as a turn
with no level at all; `dudkoAgent.thinking` is application-scoped AND in
`restrictedConfigurations` (a cloned repository cannot raise the cost), and the chat writes only
its own values (`set-pref`); a `/review` turn at `max` offers only the review's tools and
Restricted Mode at `max` no write tool - the same sets as at `auto`; the chip's levels per provider
(`xhigh` / `max` only where the SDK lists them, none for an OpenAI-compatible server) and the
runner dropping a level above `high` the chat's provider lacks. The chip in the webview
(`e2e/webview.spec.ts`): shown at the setting's level, a pick sent as the message's `thinking`
and written to the setting, Default sends none, a change in Settings moves it.

Git (`git-tools.test.ts`) - status and diff without the deny list's files; a diff section left out
if any of its paths may not be shown, text before the first section never shown; a repository
above the folder shows nothing outside it, and is the one a folder inside it uses; blame / diff /
log paths through the reading guard; a denied file never staged; a folder staged as its changed
files, listed on the card, refused whole when one is on the deny list (an untracked `src/.env`),
ignored and unchanged files left out; exactly the files the card listed staged; branch names;
names as git quotes them decoded, a name that cannot be read stays hidden, the diff's shape not
the person's git config's, and hidden files never read as "(no changes)".

Decisions (`decision.test.ts`) - `dudkoAgent.decisionModel` read in the core's one-line form;
a provider this extension does not bundle refused by name; a server's address held to the chat's
rule (https anywhere, http only on this machine, no credentials in the URL); a cloud decision model
without its provider's key is the setup card, and the key is that provider's own SecretStorage
entry (never another's); the request through the core's safe fetch under `decisionEgressPolicy`
(the core's tests hold that guard); the setting is application-scoped and restricted in an
untrusted workspace.

Conventions (`conventions.test.ts`) - each source a switch; a link out or a denied file not read;
the preamble, `| `-quoting, invisible characters removed, the caps; nested files once a turn;
skills: the preamble (their files too, invisible characters out), no link, no dot file, a linked
skills folder out refused, duplicates; rules: `Edit` / `Write` / `MultiEdit` cover every write
tool, `Bash` / `Bash(git:*)` every git tool and `Bash(git <sub>)` its tool, no `allow` ever
applied (yours or the project's), the strictest deny / ask wins, push at least `ask`, hooks / env /
other keys listed as ignored, a path only in a deny rule. Editor facts: the
listed keys only, one line.

Editor context (`editor-context.test.ts`) - all off by default; each switch its keys; nothing of a
denied file, one outside the workspace or not on disk; open editors filtered and capped; the
selection capped; the turn takes the host's values only. The `context` message
(`protocol.test.ts`): known keys, strings, bounded.

Commands (`process.test.ts`, `command-policy.test.ts`, `command-tools.test.ts`,
`commands-consent.test.ts`) - one plain line (control, invisible, bidirectional characters
refused); a deny rule read widely (compound lines, quotes, `sh -c`, `$(…)`, backticks, `sudo`; a
command by its name - a path, `./`, `\`, case, a file pattern; wrappers and options between its
words); with a deny rule set, every shell expansion refused; a command named by an expansion or a
pattern, a shell fed by a pipe, a git command with an expansion refused whatever the rules; `git
push` in any form the check sees (a path, a wrapper, `-c`, an alias, `--exec`, `send-pack`)
refused; `.claude/settings` and a shell write into `.claude/` refused; the person's list exact;
cmd.exe handed exactly the line the card shows; the card lists the environment the extension adds;
what a command leaves running stopped when it ends; the output without invisible characters; a
test run's counts read from the runner's summary and shown under the answer (`test-run.test.ts`,
the webview's e2e); the folder
through the reading guard; the card shows the exact line, the folder, the shell, the timeout, and
warns about a deny-list name; a call runs only the plan held for it, and only if it is still that
plan (line, folder, shell, timeout; a `run_command` plan is not a `run_tests` one); the output
cleaned, capped, under its note; the failure places inside the workspace and not denied; stdin
closed; VS Code's variables out of the environment; the timeout and Stop end the whole tree (a
background child too); end to end: asked on a card, nothing run while it waits, a rejected one never
run, a refused one denied without asking, an allow rule from any file never runs one unasked (the
ask forced), only the person's exact list does and a project's ask still asks, not mounted untrusted
/ read-only / without a terminal, the chat's Stop ends the tree.

Quick start (`setup.test.ts`, `models.test.ts`, `protocol.test.ts`, the webview's e2e
`setup.spec.ts`) - a key the provider refuses is never saved and nothing is written; a key with a
space, or none, refused before anything is sent; an OpenAI-compatible address checked as the
chat's (https, or http on this machine) before the listing is asked; the listing sent only to the
provider's own address with its own header; only checked ids and names kept from it, pages
bounded; the state the chat gets carries no key (a non-`true` key flag read as false), the page
clears the field and the host sends the key back nowhere; the panel writes only its own switches,
each with its own kind of value (never a base URL, the deny list, the shell or the commands that
run unasked); a model id one word; no model id written in the code. The gateway's cursor
(`gateway.test.ts`): a model call's retry does not move it - every later event of the turn (its
steps, its approval cards, its answer) still reaches the chat.

MCP servers (`mcp-config.test.ts`, `mcp-project.test.ts`) - a user setting only (the workspace's value never read); an
HTTP server https or http on this machine, no credentials, `headers` in the setting only from the
environment; a project's servers (`.mcp.json`, `.vscode/mcp.json`) all OFF until switched on, a
variable never the scheme or host of a URL and the URL checked again once filled in, a name of the
setting kept; names, arguments,
environment and folder checked, at most 20; any change to what runs or where data goes (command,
arguments, an environment value, the folder, the URL) is a new server, asked again; mounted only in
a trusted workspace and `ask-writes`, never in a `/review`; a project's server reached (its variables, a
sign-in) only trusted, switched on and allowed; the modal shows header and env values as written,
literals masked, and every variable read; an `${input:id}` value kept per server (never sent to
another server of the same file); the setting's servers expand a header's `${env:NAME}` only;
every call of their tools asked (a rule
`<server>__*: ask` outranks a server's `readOnlyHint`). The MCP sign-in's loopback redirect (`mcp-loopback.test.ts`, over
real sockets and against the test servers' authorization server): the listener binds 127.0.0.1
only (another host refused; another interface finds nothing); it takes exactly a `GET` of
`/callback` - the raw path, not normalized - with exactly one `state`, the expected one, and
nothing before the request was opened; one answer, then closed; the timeout fails it and closes
it; a new sign-in to the same server gives the old one up; its page and its refusals are fixed
text (no query value in them), `no-store`, a CSP; an answer carrying `error` is refused even with
a code; the client is registered with the port-less `http://127.0.0.1/callback` and sent back to
this sign-in's port, PKCE S256 and the state as the core does them; a dynamic registration made
for another redirect (an older `vscode://`) is registered again; a forwarded address (a remote) is
used only when it is http on loopback, said as 127.0.0.1 - else the URI handler with a dynamic
registration. The site's build (`assemble.mjs`) holds `oauth/vscode.json` to that one redirect and
refuses a custom scheme in it. The messages (`protocol.test.ts`): server
names and the view's commands from a closed set. Chats (`chat-history.test.ts`): bounded, a bad id
or stored record dropped; a restored chat replayed and its turns the next turn's history. The chat
database (`chat-store.test.ts`): the move from the workspace state (cut at every call of it and made
again), two processes on one file, a deleted chat staying deleted (here and by another window,
during a turn too), a damaged file, a locked one and no `node:sqlite`, a delete leaving none of the
chat's text in the file. `node:sqlite` was run in the extension host of VS Code 1.104 (Node 22.18,
SQLite 3.50), the desktop's and the server's (glibc and musl): the old way is for a host without
it, and for a container (`keepsChatDatabase`, over `vscode.env.remoteName`: `dev-container`,
`attached-container`, `k8s-container`, `apple-container`, `exec` - the Dev Containers extension's
own list - and `codespaces`). There `globalStorageUri` is under the server's data folder inside the container
(`~/.vscode-server/data/User/globalStorage`), which a rebuild replaces unless the person mounted a
volume there; a codespace keeps only `/workspaces` over a rebuild. Your
skills (`web-search.test.ts`): an absolute folder read, a relative one skipped. Web search: the
provider's own tool, only for a provider that has one, never without a key.

Background commands (`command-tools.test.ts`) - started only when the card said so (the flag and
the wait are part of the plan), the call returns while it runs, the output read in parts, stopped
with its tree, at most four at once and all stopped together; reading and stopping read-only,
starting asked.

Review (`review.test.ts`) - a `/review` turn only takes tools away (its set: reading, code, git's
reading tools and the review comments) and keeps the same rules; the core read-only whatever the
approval mode (mutation-checked: without it the test fails); no MCP server; through the whole chat,
a write the model tries is not offered, shown or made, and the next message has the chat's tools
again. The chat: everything mounted but the review comments; untrusted and read-only stay
read-only. No `mode` message any more (`protocol.test.ts`), nothing reads a stored mode.

Code (`code-tools.test.ts`) - every code tool read-only; the problems, symbols, references and
definitions of a file outside the workspace, through a link or on the deny list left out; the model's
place guarded; a duplicate place once; review comments only at a guarded file, cleaned, at most 100.
Git: a diff base is a plain ref (no option, range or reflog) (`git-tools.test.ts`). Stage 4: an
outline, implementations and the call hierarchy - a denied, linked or outside place left out, the
outline of a denied file refused before the editor is asked (`code-tools.test.ts`).

Code index - what is sent (`code-index.test.ts`, `index-filter.test.ts`): the deny list first,
dependency / build folders, generated and binary files (by name and by a NUL), the size cap, a link
out or to a denied file, a file the listing ignores - none ever reaches the embedder, in a build or
an update, even through a listing that ignores the filter; a file denied later leaves at its next
sync. Consent (`index-manager.test.ts`): off by default, untrusted, a provider without embeddings,
no key, declined - nothing sent; a consent counts for its own model only; the chat's base URL is not
taken for another provider, and an embeddings base URL is `https://` or loopback. On this device
(`index-manager.test.ts`, `device-download.test.ts`): declined - nothing downloaded; the download's
consent made only after the yes and naming the exact size; no download on any refresh - only right
after a fresh yes or from a rebuild, a cancelled one never resumed by itself; clear, dispose and
remove stop a running download; the consent's id names the revision and the size; files that do
not check out after a download never run; the worker loads a file only with its pinned hash; the download refused without the consent to that model at
that size, at an address that is not one of its pinned files (before any request), at a redirect
hop off Hugging Face or plain http, at a body longer than listed (cut off at once), shorter, with
another hash or another status, stalled - and nothing, not even a part, left; a kept file changed or cut is
deleted before use. The copy of the app's catalogue is pinned to it (`device-catalog.test.ts`). The search
(`semantic-tools.test.ts`): read-only; every hit through the reading guard again - a denied file,
one outside or through a link never shown, even when the index holds it; the fallback's symbols and
matches guarded too.

Read aloud (`speech.test.ts`) - with `device` or `off`, no key, no voice model in the key's
listing, or a text over the cap, nothing is sent; the key goes only to the address the person's
USER settings use it at (`setup.ts`'s `keyAddressOf`: every role and the code index; a workspace's
settings never decide; two addresses: no request), never through a redirect; the provider's own
error text never reaches the page; the page names no provider, model or voice; at most
`SPEAK_CHARS_PER_MINUTE` characters in any minute, counted before they go; a few pieces in the
making at most - a cancel or a closed view aborts them, and a slot is free only when its call has
settled; both ends check the messages (`speech` only as base64 of an `audio/*` type); the settings are user
settings, restricted in an untrusted workspace; the policy plays `blob:` audio and still connects
nowhere (`e2e/setup.spec.ts` plays it under that policy). The microphone is the voice modes' (below): a
webview gets none (VS Code's frames do not delegate it).

Voice (`voice.test.ts`, `e2e/voice.spec.ts`) - the native audio module
(`packages/agent-audio-native`, `dist/native/<platform>-<arch>/audio.node`) is loaded at the first
use, never at activation nor when the view is ready, and never in a remote window; whether the build
carries it is told by the file alone (`carriesNativeAudio`): without it, or with recognition `off`,
the page gets `available: false` with no reason and shows no voice button; a load that fails is a
reason in words (no path, no system text) and the extension works without it; the microphone opens
only on the page's `voice-open`, and the HOST refuses it itself (`voice.refused`) without the module,
with recognition `off` and in an untrusted workspace; every opening is a session with an id in every
message both ways, and what is about another one is not taken on either side
(`webview/voice-link.ts`, `voice-link.test.ts`); it is let go on `voice-close`, when another session
opens, when the view is hidden or disposed (`bindView`), when its page loads again, when the page has
not said `voice-alive` for `VOICE_SILENT_PAGE_MS`, when a setting or the trust takes it back, and when
the system has not answered for `OPEN_LIMIT_MS`; a start that fails is told to the page whether the
module throws or tells it before `start` returns; nothing reaches the page after the end; with
barge-in `off` a conversation hears no speech while a reading sounds (`webview/reading-gate.ts`); the
closed question "was this said to the assistant" (`decide.ts`) is asked only while the microphone is
open, bounded, its answer one of the page's option ids or nothing; the sound one view
may queue is bounded; an utterance is bounded in bytes and in number per minute (counted before it
goes), goes to the provider's own address or the ONE address the user settings name for it, never
through a redirect, and the provider's own error text never reaches the page; the page names no
provider: in voice mode the host picks who hears and who reads (`voiceProvidersOf`), and a `speak`
marked `voice` without one is refused; the settings are user settings, restricted in an untrusted
workspace, barge-in `off` by default; both ends check the messages (base64, rates, sizes). Each
with a mutation check.

## The native audio module

`@dudko.dev/agent-audio-native` (`packages/agent-audio-native`, a library of its own with its own README and MAINTAINERS.md; the extension takes it as a `workspace:*` dev dependency and bundles its loader - `src/native-audio.ts` is the glue to the webview): capture and playback through cpal, echo cancellation
and noise suppression through sonora (a Rust port of WebRTC's audio processing) with the module's
own playback as the reference, and a delay aligner in front of it (`src/dsp/align.rs`) for devices
whose echo comes later than the canceller's own window. Its checks are nx targets
`rust:check` / `rust:format-check` / `rust:test` / `rust:licenses` (no machine that runs
`pnpm check` needs Rust). `tests/echo.rs` is the offline measurement: a known signal and its
delayed echo, asserting the attenuation at 50, 150, 400, 800 and 1200 ms.

`node tools/prebuild.mjs [--target <rust triple>]` there builds it into
`prebuilds/<platform>-<arch>/audio.node` (git-ignored); the extension's `scripts/build.mjs` copies
`prebuilds/` into `dist/native/`, and `.vscodeignore` ships it. A build with no prebuild makes a
working extension without voice. The workflow `vscode-audio-prebuild.yml` (by hand, and called by
`publish-vscode.yml`) builds the
module on macOS, Windows and Linux runners, runs its tests there, and uploads the binaries and a
test `.vsix` per platform as artifacts; it publishes nothing.

On Linux the module links the system's `libasound.so.2` at run time (ALSA, LGPL, not shipped).

Never tried from here: a real microphone or loudspeaker (the build machines have none), Bluetooth,
and the macOS permission prompt. **Agent: Audio Self-Test** is the check on a real machine: run it
on loudspeakers and on a headset, once silent and once talking over the sound, and read its
`README.txt`.

Custom addresses (`settings.test.ts`, `setup.test.ts`) - a user-level base URL is used only with
the provider it was set for; the providers and models are in `restrictedConfigurations`.

Terminals (`command-terminals.test.ts`) - only a terminal whose command ended is closed to make
room.

The bridge - gateway paths only, header line breaks, gateway-only fetch, the in-flight cap
(`protocol.test.ts`, `bridge.test.ts`); base URLs - https or loopback http, no credentials
(`settings.test.ts`); the gateway's queue cap (`gateway.test.ts`). Each was checked by taking the
guard out and seeing its test fail.
