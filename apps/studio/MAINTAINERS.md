# Pipeline Studio - for maintainers

The README is the Studio's user guide, published on the site (https://agent.dudko.dev/docs/studio/). This file is for whoever develops, tests or serves it; the site does not publish it. The rules are in [CLAUDE.md](CLAUDE.md).

## Develop

```bash
pnpm nx build @dudko.dev/agent-web-react     # the editor (and the core, the ui package)
pnpm --filter studio dev                     # http://localhost:5175/studio/
```

The in-browser mode needs nothing else (a provider key, or a model server on this machine). For
the executor mode, an executor on `localhost:8787` ([run it locally](../../examples/pipelines/README.md#run-it-locally);
its `.dev.vars.example` allows this origin).

## On the site

`pnpm nx build site` builds it (`site` depends on `studio`) and `apps/site/scripts/assemble.mjs`
copies `dist` to `/studio/`. `apps/site/public/_headers` gives `/studio/*` its
Content-Security-Policy: scripts and styles of its own only, plus `'wasm-unsafe-eval'` - the one
widening, for WebLLM, which compiles a model's WebAssembly in the page; connections to any https
host (the executor, the model provider, the person's MCP servers and the model hosts are the
person's - the in-browser mode calls them straight from the page) and to loopback (a local
executor, a model or MCP server on this machine; GitHub's and GitLab's APIs for a push), no
worker, ONE origin it may frame (`frame-src https://agent-demo-apps.dudko.workers.dev`, the live
Preview; on loopback the preview server names its other loopback name instead), nothing may frame
it, no forms, no inline script. `tests/csp.test.ts` pins it. The
preview server sends the same policy (`vite.config.ts` reads it from `_headers`), so the browser
tests run under it. The page is public: indexable, in the site's sitemap, with its own card
(`/og/studio.png`), JSON-LD and a static description in `index.html` that React replaces.

## Tests

```bash
pnpm nx run-many -t typecheck format:check build test -p studio
pnpm nx test:e2e studio      # Playwright over the built page against a local executor
```

`tests/` (`node --test`): the CSP of /studio/* (`csp.test.ts`), the triggers' and human steps'
words, form and client calls (`triggers-view.test.ts`), the event fold, the event follow (drops, the run's end, a refused token),
the token's binding to its address, the mode (in this browser by default; no executor contacted
in it), the local store on `fake-indexeddb` (versions, a refused secret value, runs capped, a run a
closed page left running marked interrupted) and the model choice (what is stored, the node model
ids, the key refs, the server address rule). `e2e/` (Playwright): `global-setup.ts` starts the
executor under `wrangler dev` with the agent package's scripted model (examples/pipelines'
harness; its CORS allows the preview's origin only); the spec connects (a wrong token refused, the
token kept in the vault, not in localStorage; another address in localStorage is never sent the
saved token), saves versions (a secret value refused), runs from
the editor and watches it, retries a failed node, cancels a run, and checks every screen at 390 px
for sideways scroll - failing on any CSP violation. `e2e/triggers.spec.ts`: the Triggers tab (a
schedule and a webhook added, a cron under the floor refused, pause, resume, remove, a webhook call
listed with its origin, the hook's token never on the page) and a human step answered from
"Waiting for you" (a required field asked for, the run ends), at 320 px with no sideways scroll;
with `EXEC_RENDERS=<folder>` it writes `exec-*.png` at 1280 and 320 for review. `e2e/local.spec.ts` covers the in-browser mode
against a scripted Gemini (`e2e/gemini.ts`, `page.route`: the real provider SDK, only the HTTP
answers scripted, no real key): the first screen and the switch, nothing sent to an executor with a
saved connection, an example saved as versions (a secret value refused), a run watched live, its
history, a reload that keeps it all, Delete (a No keeps it), a returning executor user opening on
the executor, a cancel and Run again, the Model panel's fields inside its padding on both sides
(1280 / 390 / 320 px), and 390 / 320 px with no sideways scroll. Every CSP violation is also caught as the page sees it (`e2e/policy.ts`: the
`securitypolicyviolation` event - zod's hidden `eval` probe, caught in a try block, is one; the
Studio turns zod `jitless` first thing, `src/zod-config.ts`). `e2e/capabilities.spec.ts`: the example
chooser (every example), a run whose node writes a workspace file by a scripted tool call, a real
MCP server on loopback (`@dudko.dev/test-servers`, loaded by name in `e2e/servers.ts`) connected,
ticked on one node and its tool called, a skill added and kept, the built-in skills (a built-in
name refused for a skill of your own, Duplicate to edit replacing one for a node's model, Reset
restoring it), a device model offered with nothing
downloaded. `tests/site-preview.test.ts` and `tests/publish.test.ts` pin the live Preview's half
of the protocol (its origin, scripts only on another origin, which messages are believed) and the
push (the token to the API's host only, refused before sending otherwise; nothing remote without
an approved target, once; GitHub's and GitLab's calls against stand-ins); the loader's half is in
`apps/app-sandbox/tests/site-preview.test.ts`. `e2e/live-preview.spec.ts`: a component runs in the
preview, fetch / XHR to any URL fail and no request leaves, the Studio's localStorage and IndexedDB
are out of reach, a forged message changes nothing, Reload is a new session with the old one gone,
a page on a wrong origin can neither frame the loader nor (with its frame-ancestors taken away)
hand it a site, and the fallback runs nothing. `e2e/publish.spec.ts`: GitHub (the card's files,
repository and branch shown and NOTHING sent before Approve, then blobs, a tree, one commit, the
ref, a pull request and Pages, the token only to api.github.com and not in localStorage) and GitLab
(one commits request, a merge request, the saved token reused, a Rejection sends nothing) against
`page.route` stand-ins, and the form at 390 / 320 px. `e2e/editor.spec.ts` is the editor's own browser test (moved here from the React
package with the demo's /pipeline/ page): mouse, keyboard, a real run with a route and a loop, stop
and a failing node, import / export / copy as code, the canvas across a reload, and a phone (bottom
sheet, 44 px controls, touch pan and pinch).
