# apps/vscode — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `apps/vscode` (nx project `vscode`, package name
> `agent` - the extension id is `dudko-dev.agent`). The root `CLAUDE.md` has the workspace commands
> and the shared rules; this file is about this project only. The README is the user's manual and
> lists the guards.

"Agent by dudko.dev" for VS Code. STAGE 2: reads, and - in a trusted workspace - writes files and
uses git, every change asked in the chat (a file change shown in VS Code's diff first); a project's
conventions (instructions, skills, `.claude` permissions) and, on request, the editor's context.
No terminal commands yet. Private: never published (npm, the Marketplace, Open VSX) - no
`vsce publish` / `ovsx publish`, ever; not in `release-plan.mjs`.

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
- **No `vscode` import outside `extension.ts`, `view.ts`, `vscode-host.ts` and `vscode-git.ts`**:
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
  apply and are read widely (`Edit` / `Write` → every write tool, `Bash` / `Bash(git:*)` → every
  git tool), an `allow` from ANY file is never applied, `git_push` at least 'ask', hooks NEVER run
  and `env` is never read (all listed as ignored).
- **Security boundary: the editor's context** (`src/editor-context.ts`): every switch off by
  default and application-scoped; nothing of a file outside the workspace or on the deny list; the
  webview only names the keys of a message, the runner takes the host's values (`allowedContext`).
  A new key goes into `CONTEXT_KEYS` and `protocol.ts`'s `CONTEXT_MESSAGE_KEYS` (a test compares).
- **Settings a workspace must not set** (base URLs - they would send the key elsewhere -, the deny
  list, the approval mode, the editor-context switches) are `"scope": "application"` and in
  `capabilities.untrustedWorkspaces.restrictedConfigurations`.
- **Keys only in SecretStorage** (`src/keys.ts`): never a setting, the webview, an event, a log.
- **The test seam**: `activate()` returns `testing` (a scripted model, the gateway's handler) ONLY
  in `ExtensionMode.Test`. Nothing else switches on a test.
- Stage 3+ (terminal commands, MCP) adds more tools that act: each goes through the same gate
  (not read-only → asked), is mounted only in a trusted workspace, and gets its own guard tests and
  the integration suite's case.

## Commands

```bash
pnpm nx run-many -t typecheck format:check build test -p vscode
pnpm nx test:e2e vscode                                # Playwright over dist/webview
cd apps/vscode && xvfb-run -a pnpm test:integration    # a real VS Code (downloaded to .vscode-test/)
cd apps/vscode && pnpm package                         # dist/agent.vsix, local only
```

`test` needs `rg` on PATH (or `RG_PATH`) for the listing and search tests and `git` for the git
tools' tests; without them those skip. The integration suite needs `git` (its workspace is a
repository) and runs with `--disable-workspace-trust` (a trusted workspace).
