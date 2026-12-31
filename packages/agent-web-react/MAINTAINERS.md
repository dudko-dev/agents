# @dudko.dev/agent-web-react - for maintainers

The README is the package's manual: it ships to npm and is published on the site (https://agent.dudko.dev/docs/react/). This file is for whoever builds, tests or releases the package; neither npm (`files` in `package.json`) nor the site carries it. The rules are in [CLAUDE.md](CLAUDE.md).

## Browser tests

`pnpm nx test:e2e @dudko.dev/agent-web-react` (from the monorepo root) builds the demo and drives it in Chromium:

- MCP: connecting to one and to several servers, the full OAuth redirect
  round-trip (authorize → come back with a code → connected), reconnecting
  with the stored tokens after a reload, and an unreachable server;
- the agent, against a scripted Gemini endpoint ([`e2e/gemini.ts`](e2e/gemini.ts),
  the real `@ai-sdk/google` provider underneath): tool calls and tokens by
  kind in the transcript, a chat saved and restored after a reload, an image
  attached (shown, sent as a file part, saved in the workspace), a file
  dropped anywhere on the page, consent in "Ask" mode, slash commands, the
  chess move that triggers the agent, and Spanish and German labels; the agent's
  notebook (a lesson written, kept in the workspace across a reload, seen by the
  planner, forgotten on request) and web access (off by default; an allowed page
  is read, a metadata address is refused). The MCP and authorization servers it
talks to are started on loopback by [`e2e/servers.ts`](e2e/servers.ts), CORS
headers included — so the test also pins the deployment requirement that the
challenge header be exposed;
- the pipeline editor is tested in its home, Pipeline Studio
  ([`apps/studio/e2e/editor.spec.ts`](../../apps/studio/e2e/editor.spec.ts)): a node
  added, dragged and connected with the mouse and with the keyboard alone, a three-node
  pipeline run for real against a scripted endpoint (nodes light up in order, the route is
  taken, the loop runs once, the result is shown), stop and a failing node, import / export /
  copy as code, the definition surviving a reload, and a phone:
  no sideways scroll, the inspector as a bottom sheet, one finger panning and two zooming the
  canvas while the page stays put.

- files written in a turn ([`e2e/files.spec.ts`](e2e/files.spec.ts)): the chips under the answer
  (one per file, none for a deleted one), the Markdown / CSV / HTML previews, the download, the
  chips after a reload, a phone; and the sandboxed frame against hostile pages - with scripts on,
  on a test-only page - which cannot read the host's DOM, storage or IndexedDB, reach a counted
  local endpoint by any request or navigation, open a window, or pre-empt the policy.

These cover what unit tests structurally cannot: effect ordering across a real
render, a real navigation away and back, and IndexedDB.

## Voice conversation: still to try

The browser tests run in Chromium with a fake microphone and stand-ins of the services. Not tried
yet: the ElevenLabs chain and the OpenAI Realtime transport with the services themselves; Safari,
iOS and Firefox; what the ElevenLabs input's two captures of one microphone cost a phone's battery.

## Demo & deployment

The demo app (Vite + React) lives in
[`apps/demo`](https://github.com/dudko-dev/agents/tree/main/apps/demo) of the monorepo. To run it
locally, from the repo root:

```bash
pnpm install
pnpm nx build @dudko.dev/agent-web-react   # build the library (and the core) into dist/
pnpm --filter demo dev
```

The demo aliases `@dudko.dev/agent-web-react` to this package's built `dist`, so rebuild the
library after changing its source.

The pipeline editor's page is Pipeline Studio (`apps/studio`, served at `/studio/`), a Vite
project of its own: `pnpm --filter studio dev` (<http://localhost:5175/studio/>).
