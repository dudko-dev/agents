# apps/vscode — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `apps/vscode` (nx project `vscode`, package name
> `agent` - the extension id is `dudko-dev.agent`). The root `CLAUDE.md` has the workspace commands
> and the shared rules; this file is about this project only. The README is the user's manual and
> lists the guards.

"Agent by dudko.dev" for VS Code. STAGE 1: read-only. Private: never published (npm, the
Marketplace, Open VSX) - no `vsce publish` / `ovsx publish`, ever; not in `release-plan.mjs`.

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
- **No `vscode` import outside `extension.ts`, `view.ts` and `vscode-host.ts`**: everything else is
  tested in Node (`tests/`), the webview page in Chromium (`e2e/`, the same `view-channel.ts`).
- **Security boundary: the workspace tools** (`src/tools/paths.ts`, `workspace-tools.ts`,
  `fallback-search.ts` - search without ripgrep: the same guard per file, plain text only):
  workspace-relative paths only, no `..`, the REAL path inside the folder (symlinks), the deny list
  on the asked AND the real path and in listing / search, bounded results, the data note on every
  result with the workspace's text, every tool `markReadOnly`, the agent in `toolApproval.mode:
  'read-only'`. Each guard has a test and a mutation check - keep it so, and list the ones you
  touch in the PR.
- **Settings a workspace must not set** (base URLs - they would send the key elsewhere -, the deny
  list) are `"scope": "application"` and in `capabilities.untrustedWorkspaces.restrictedConfigurations`.
- **Keys only in SecretStorage** (`src/keys.ts`): never a setting, the webview, an event, a log.
- **The test seam**: `activate()` returns `testing` (a scripted model, the gateway's handler) ONLY
  in `ExtensionMode.Test`. Nothing else switches on a test.
- Stage 2+ (edits, terminal commands, MCP) adds tools that WRITE: each needs a confirmation by the
  person (the core's approval gate, a parked approval through the gateway's `answers` route, which
  answers 404 today), and `untrustedWorkspaces` must then refuse them in Restricted Mode.

## Commands

```bash
pnpm nx run-many -t typecheck format:check build test -p vscode
pnpm nx test:e2e vscode                                # Playwright over dist/webview
cd apps/vscode && xvfb-run -a pnpm test:integration    # a real VS Code (downloaded to .vscode-test/)
cd apps/vscode && pnpm package                         # dist/agent.vsix, local only
```

`test` needs `rg` on PATH (or `RG_PATH`) for the listing and search tests; without it they skip.
