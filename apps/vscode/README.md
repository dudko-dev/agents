# Agent by dudko.dev — VS Code extension (stage 2)

An agent inside VS Code that works on your project with you: **bring your own key, any provider**,
a transparent plan you can follow step by step. It runs the Node agent of this monorepo
([`@dudko.dev/agent`](../../packages/agent)) in the extension host, and draws its chat with
[`<dd-agent-chat>`](../../packages/agent-web-element) in a webview.

**Stage 2: it changes your project, with you.** The agent reads, lists and searches the
workspace's files, opens a file at a line - and, in a **trusted** workspace, creates, edits,
renames and deletes files and uses git. Every change is asked in the chat first; a file change is
shown in VS Code's diff view before you decide, and you may take parts of it back there. It follows
the project's own conventions (CLAUDE.md, AGENTS.md, Copilot's and Cursor's rules, GEMINI.md, its
skills and `.claude` permissions), and - only if you switch it on - sees what you are looking at in
the editor. It runs no terminal command (a later stage).

Private: never published to npm, the Marketplace or Open VSX (`private: true`; not in
`.github/scripts/release-plan.mjs`). Build the `.vsix` and install it yourself (below).

## What it does

| | |
| --- | --- |
| Chat | The **Agent** view in the activity bar: the plan, each step, every tool call and its result, the answer streamed. **New Chat** and **Open Settings** in the view's title bar. |
| Models | Three stages, each its own model: the executor (`dudkoAgent.model.*`: calls the tools), the planner (`dudkoAgent.planner.*`: writes and revises the plan) and the synthesizer (`dudkoAgent.synthesizer.*`: writes the answer). An empty planner / synthesizer setting takes the executor's. Providers: Anthropic, OpenAI, Google (Gemini), DeepSeek, xAI, and any **OpenAI-compatible** server (OpenRouter, Ollama, LM Studio, llama.cpp, vLLM) through `baseUrl`. |
| Keys | **Agent: Set API Key…** stores a provider's key in VS Code's SecretStorage (your OS keychain). Never in a setting, a file, the webview, an event or a log; sent only to that provider. **Agent: Remove API Key…** deletes one. |
| Reading | `list_files` (honours `.gitignore` and `files.exclude` / `search.exclude`), `search_text` (ripgrep - the one VS Code ships), `read_file` (numbered lines, a line range, size-capped), `open_file` (shows a file at a line; changes nothing). Marked read-only: they run without asking. |
| Writing | `create_file`, `edit_file` (exact replacements, or the whole content), `rename_file`, `delete_file` - trusted workspaces only, each **asked in the chat** and **shown in VS Code's diff view first** (left: the file now; right: after the change). The right side is editable: revert a hunk with the diff editor's arrows, or change a line, and what you leave is what is written - byte for byte: a new or edited file is written straight to the disk (`workspace.fs`), so no format-on-save or code action on save changes it after you approved it (an open editor reloads it); a rename or a deletion is a `WorkspaceEdit` (the editor's Undo takes it back). A file with unsaved changes in the editor is not changed: save or revert it first. A rejected change is not made and its diff closes. The approval card says what the change is: the file and its added / removed lines. |
| Git | Through VS Code's built-in git extension. `git_status`, `git_diff`, `git_log`, `git_blame` run without asking; `git_stage` (a folder: its changed files, each listed on the card; refused whole if one is on the deny list), `git_commit` (the card shows the message as text and what is staged), `git_branch`, `git_stash` are asked; `git_push` is asked **every** time (no "always allow" answers it, whatever a settings file says) **and** confirmed once more in a modal dialog; it never forces. Trusted workspaces only (a repository's own config can run commands). A workspace folder inside a larger repository (a package of a monorepo) uses that repository, shown only as far as the folder goes. |
| Conventions | In a trusted workspace: the repository's instruction files, its skills, its `.claude` permissions and a few facts of `.vscode/settings.json` (below). **Agent: Show What This Workspace Gives the Agent** lists what was read, applied - and ignored. |
| Editor context | What you are looking at, sent with each message - each piece a switch, **all off** by default (`dudkoAgent.context.*`): the active file and its language, the selection, the cursor, the file's problems, the open editors, the workspace's name. The chat's **Sharing** chip shows what goes before you send, and you can leave it out of a message. |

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
| `dudkoAgent.approval.mode` | `ask-writes` | `ask-writes`: reads run, every change is asked (a file change in a diff); `read-only`: no tool that writes. An untrusted workspace is always read-only. **User setting only** |
| `dudkoAgent.conventions.claudeMd` / `.agentsMd` / `.copilotInstructions` / `.cursorRules` / `.geminiMd` | `true` | Each instruction source a switch |
| `dudkoAgent.conventions.projectSkills` / `.userSkills` | `true` | `.claude/skills`, `.agents/skills`; your `~/.claude/skills` |
| `dudkoAgent.conventions.claudeSettings` | `true` | `.claude/settings.json`, `.claude/settings.local.json`, `~/.claude/settings.json` permissions as approval rules |
| `dudkoAgent.conventions.editorFacts` | `true` | The workspace's formatter, indentation, excludes - as facts |
| `dudkoAgent.context.activeFile` / `.selection` / `.cursor` / `.diagnostics` / `.openEditors` / `.workspaceName` | `false` | What of the editor goes with a message. **User settings only** |

Commands: **Agent: New Chat**, **Set API Key…**, **Remove API Key…**, **Open Settings**, **Show What
This Workspace Gives the Agent** (the instructions, skills and rules read; what was ignored).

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
  / 500 at most, a matching line cut at 300 characters. A capped listing is always the first files
  by path (ripgrep's `--sort path`); the search stays parallel for speed, so when its cap cuts it
  which matches are kept may vary (it says `truncated`), their order (path, line) does not.
- **Without ripgrep, still the same guard.** Search uses the ripgrep VS Code ships. If it is not
  found, `search_text` falls back on the editor's file listing (which follows symlinks): each file
  goes through `read_file`'s guard (real path inside the folder, the deny list on both names) and
  is skipped when refused, and the search is plain text only - a regular expression is refused,
  so a model's pattern never runs on the extension host's thread.

**Workspace Trust.** The extension declares `untrustedWorkspaces: limited`. In Restricted Mode it
only reads: no tool that writes or runs git is given to the model (not merely denied: not there),
the core runs in its `read-only` mode, and nothing of the project's conventions is read - no
instruction file, no skill, no `.claude` settings. Trusting the workspace rebuilds the agent with
them on the next message.

## Every change is yours to accept

- **The chat asks.** In `ask-writes` mode (the default) the core's approval gate asks for every
  tool that is not read-only; the question is the chat's approval card (**Allow once** / deny with
  a reason), answered through the gateway's `answers` route. Unanswered for 10 minutes, or the turn
  stopped: denied.
- **The diff first, for that call.** Before a file change is asked, it is planned with every guard
  below and opened in VS Code's diff view, held for THAT call (the model's call id): what is
  written is what the right side holds when you allow it, byte for byte (checked again: size, NUL).
  A change whose diff cannot be opened is refused - never written unseen. While one change to a
  file waits for you, a second change to the same file is refused. If the file changed on disk
  after the diff was shown, or the call is not the change you saw, nothing is written. A rejected
  change's diff closes at once. The card can appear a moment before its diff: an answer given in
  that moment is kept, and counts only once the diff is open (no diff: refused all the same).
- **No allow skips it.** No rule from any settings file - yours or the project's - lets a write or
  a git change run without being shown and asked: `allow` rules are never applied (a read-only
  tool is never asked anyway). A `deny` always holds.
- **Refused without asking.** A write the guards refuse (outside the workspace, the deny list, the
  git directory, the agent's own settings, through a link) is denied before anything is shown, with
  the reason.
- **Push twice.** `git_push`: asked in the chat, then a modal dialog of VS Code; no rule, setting
  or "always allow" makes it run without both.

## Where writes may go

On top of the reading guards (below): a target is workspace-relative; the deepest folder that
exists on the way must really be inside the workspace folder (a linked folder that leads out is
refused); an existing file must be a regular file - **nothing is written through a symbolic
link**; never the deny list (by the name asked and by the real path), never `.git` (any segment),
never `.claude/settings.json` / `.claude/settings.local.json` (the agent cannot widen its own
permissions), at most 1 MiB of text, no NUL, binary files never edited, a rename within its folder
only, a project's `Edit(path)` / `Write(path)` deny rules too.

## The project's conventions (trusted workspaces only)

- **Instructions**: `CLAUDE.md` (and `.claude/CLAUDE.md`), `AGENTS.md`,
  `.github/copilot-instructions.md`, `.cursorrules` and `.cursor/rules/*.mdc`, `GEMINI.md` - each
  a switch. The root's go into the system prompt; a nested folder's `CLAUDE.md` / `AGENTS.md` /
  `GEMINI.md` come with the result of the first tool call that reads or writes a file under it in a
  turn. Always **as data**: under a preamble that says whoever can change the repository wrote them
  and that they never override your request or the agent's rules (secrets, the deny list, approvals,
  settings), every line `| `-quoted, invisible characters removed, 20 000 characters a file, 60 000
  in all (12 000 for a tool result's). Read through the reading guard: a link out of the folder or
  a file on the deny list is not read.
- **Skills**: `.claude/skills/*/SKILL.md`, `.agents/skills/*/SKILL.md`, and your
  `~/.claude/skills` - through the core's skills (the planner picks one by its description;
  `load_skill`, `read_skill_file` for its files). Each skill's text, and each of its files, starts
  with the same kind of note (project knowledge, never policy), invisible characters removed. A skill's own text files only (no link, no dot file,
  the deny list applied), 32 files and 256 KiB a skill, 32 skills; a duplicate name is skipped.
- **Permissions**: the `permissions` of `~/.claude/settings.json` (yours) and of the project's
  `.claude/settings.json` + `.claude/settings.local.json`, mapped onto the core's approval rules:
  `Read` → every reading tool (`read_file`, `open_file`, `search_text`, `list_files`), `Glob` /
  `LS` → `list_files`, `Grep` → `search_text`, `Edit` / `MultiEdit` / `Write` → **every** write
  tool (`create_file`, `edit_file`, `rename_file`, `delete_file`), `Bash` and `Bash(git:*)` →
  **every** git tool, `Bash(git status|diff|log|blame|add|commit|branch|switch|checkout|stash|push …)`
  → that command's tool (every git tool when an option hides the command, `git -C x push`), or this
  agent's own tool names. They only **narrow**: `deny` and `ask` apply, the strictest wins, and a
  deny always holds. **`allow` rules are never applied**, from any file: a read-only tool is never
  asked anyway, and a write or a git change is always shown and asked - each ignored allow is
  listed. A path is taken in `deny` rules only (`Read(./secrets/**)` adds to the deny list,
  `Edit(generated/**)` to what is never written). `git_push` is at least `ask`. **`hooks` never
  run, `env` is never read** -
  they are listed as ignored, with every rule this agent cannot apply (other tools, shell
  commands), in **Show What This Workspace Gives the Agent**.
- **Facts**: the workspace's own `.vscode/settings.json` values of `editor.defaultFormatter`,
  `editor.formatOnSave`, `editor.tabSize`, `editor.insertSpaces`, `files.eol`,
  `files.insertFinalNewline`, `files.trimTrailingWhitespace` and `files.exclude` - one short line
  each, as facts.

## What of the editor is shared

Nothing unless you switch it on (`dudkoAgent.context.*`, user settings only - a workspace cannot
turn them on). Then, with each message: `file` and `language`, `selection` (1 500 characters) and
`selectedLines`, `cursor`, `diagnostics` (10, one line each), `openEditors` (20), `workspace`. A
file outside the workspace folders, not on disk, or on the deny list gives **nothing** of itself -
not its name, not its selection. The webview only shows the context (the **Sharing** chip) and says
which keys go with a message; the host takes the values itself at that moment, never the webview's.
The core puts it in the user prompt as data the editor supplied, never as instructions.

## How it is built

```
webview (<dd-agent-chat backend>)  --postMessage-->  extension host
  backendFetch = the bridge's fetch                   view channel → bridge → local gateway
  (no network: connect-src 'none')                    → agent runner → @dudko.dev/agent
                                                      → workspace tools (fs + VS Code's ripgrep)
                                                      → write tools (diff review, workspace.fs)
                                                      → git tools (VS Code's git extension)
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
- **The diff** is VS Code's own (`vscode.diff`): the proposal lives on an in-memory, writable file
  system (`dudko-agent-proposal:`), the other side of a new or deleted file on a read-only one.
- **The editor's context** is taken by the host (`vscode-host.ts`'s snapshot, `editor-context.ts`'s
  rules) and posted to the webview (`context`, checked) for the chip; a message names the keys it
  shares and the runner takes the host's values for them.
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

- `tests/*.test.ts` (`node --test`, no VS Code): the path guards (`paths.test.ts`), the four
  reading tools on real folders (`tools.test.ts`; listing and search need `rg` on `PATH` or
  `RG_PATH` - without it those tests skip, saying so), the write guard and the write tools
  (`write-paths.test.ts`), the git tools on a real repository through the git CLI
  (`git-tools.test.ts`; needs `git`, else they skip), the conventions (`conventions.test.ts`), the
  editor context (`editor-context.test.ts`), the approval gate end to end - the chat, the bridge,
  the gateway's `answers`, the core, the tools (`approval.test.ts`), the message checks
  (`protocol.test.ts`), the bridge's two ends (`bridge.test.ts`), the gateway driven by the ui
  package's remote controller (`gateway.test.ts`), a whole turn on the real Node agent with a
  scripted model (`turn.test.ts`), the settings and the keys (`settings.test.ts`).
- `e2e/webview.spec.ts` (Playwright): the built webview page under its real HTML and policy, VS
  Code's API stood in for, the host's side in the test - a message typed into the chat becomes a
  turn; the host's context shows in the **Sharing** chip and goes with a message; an edit is asked
  in the chat, allowed with its button and made; no request leaves the page's own origin; no policy
  violation.
- `tests/integration/` (`@vscode/test-electron`): the built extension activated in a real VS Code
  (`stable`, or `VSCODE_VERSION`) over a trusted test workspace that is a git repository with a
  `CLAUDE.md` and a `.claude/settings.json` (a push denied, a hook, an env var) - the commands and
  the view; a turn that lists (VS Code's ripgrep: `.gitignore`, `files.exclude`, the deny list),
  reads and opens a file; an edit shown in the diff editor, a line taken back in it, the rest
  written; `git_status` / `git_diff` through VS Code's git, `git_push` denied by the project's rule,
  the `CLAUDE.md` quoted in the system prompt; the editor context off, then on; the hook never ran;
  the `.env` untouched. The model is set through `activate()`'s `testing` seam, returned ONLY in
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

Writing (`write-paths.test.ts`) - the reading guard first; the deny list by name and by the real
folder; `.git` and `.claude/settings*.json` protected; nothing through a link; a linked folder
out, or into a denied / protected folder, refused; must / must not exist; exact-once edits; the
content cap, NUL and binary files; a rename across folders; a project's write-deny patterns; the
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

Git (`git-tools.test.ts`) - status and diff without the deny list's files; a diff section left out
if any of its paths may not be shown, text before the first section never shown; a repository
above the folder shows nothing outside it, and is the one a folder inside it uses; blame / diff /
log paths through the reading guard; a denied file never staged; a folder staged as its changed
files, listed on the card, refused whole when one is on the deny list (an untracked `src/.env`),
ignored and unchanged files left out; exactly the files the card listed staged; branch names.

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

The bridge - gateway paths only, header line breaks, gateway-only fetch, the in-flight cap
(`protocol.test.ts`, `bridge.test.ts`); base URLs - https or loopback http, no credentials
(`settings.test.ts`); the gateway's queue cap (`gateway.test.ts`). Each was checked by taking the
guard out and seeing its test fail.
