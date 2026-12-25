# app-sandbox — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `apps/app-sandbox`. The root `CLAUDE.md` has the
> workspace commands (pnpm + nx) and the rules shared by all packages; this file is about this
> project only.

The Cloudflare Worker of **https://agent-demo-apps.dudko.workers.dev**: the MCP Apps sandbox page the demo
frames, so that an app runs on an origin of its own. Private, never published. A SEPARATE Worker
from the site's (`apps/worker`): its own `wrangler.jsonc`, its own Workers Builds project
(README.md), never built or deployed by `pnpm nx build site`.

## Principles

- **The library is the page; this is a deployment of it.** Everything that matters - the page,
  its script, the policy from the path, the headers, the 400 / 404 / 405 / 503 - is the
  `./mcp-app-sandbox` entry of `@dudko.dev/agent-web-ui` (`packages/agent-web-ui/src/mcp-app-sandbox.ts`,
  a security boundary with its own tests; the React package re-exports the same entry as
  `@dudko.dev/agent-web-react/mcp-app-sandbox`). `src/index.ts` adds the path (`/sandbox/v1`), the hosts
  from `env.ALLOWED_HOST_ORIGINS` and HSTS. A change to what the page does goes into the library,
  with its tests, never here.
- **One origin, one thing, never under dudko.dev.** `workers_dev: true` (its only address),
  `preview_urls: false`, no route, no Custom Domain; every other path is 404. A host under
  `dudko.dev` would let any app set cookies for every `dudko.dev` host (`Domain=dudko.dev`);
  `workers.dev` is a public suffix, so cookies stop at `dudko.workers.dev`. Do not add routes or
  other pages: anything served on this host is same-origin with every app the demo shows. The ONE
  exception is Pipeline Studio's site preview (below) - untrusted content of the same kind (a
  model's site, holding no secret), on purpose on this same throwaway origin.
- **The site preview is static assets, never the script.** `public/site-preview/v1/` (`index.html`,
  `protocol.js` - the guards -, `loader.js`, `sw.js`) and `public/_headers`, served by Cloudflare's
  static assets (`"assets": { "directory": "./public" }`): free, the Worker is not invoked for
  them. No `run_worker_first`, no assets binding, no `not_found_handling` (`tests/site-preview.test.ts`
  pins it; every other path still reaches the script, which 404s it). Its rules: files taken ONLY
  from the frame's parent on `https://agent.dudko.dev` with the nonce in the loader's address; on
  each load this tab's last preview cache is deleted (its name in `sessionStorage`) and every one a
  day old (the session's name starts with its time) - never all, another tab's preview may be on
  screen; the service worker takes no message, fetches
  nothing and answers a session's paths with headers it makes itself (`sitePolicy`: `connect-src
  'none'`, `frame-ancestors https://agent.dudko.dev`), never the cached ones. A security boundary:
  a test in `tests/site-preview.test.ts` for every guard and a mutation check for any change; the
  browser half is `apps/studio/e2e/live-preview.spec.ts` (Studio's preview server serves these same
  files under the other loopback name, swapping only the Studio origin). Plain classic scripts, no
  build: what is in `public/` is what is deployed.
- **Keeps nothing, says nothing.** No binding, no secret, no outbound request, no `console`, no
  observability; the script stores nothing (the site preview keeps a preview's files in the
  visitor's own Cache Storage: cleared on the tab's next preview, or by any preview a day later).
- **The hosts are configuration.** `vars.ALLOWED_HOST_ORIGINS` in `wrangler.jsonc`; the test pins
  it. A new host of the demo (a renamed Worker, another domain) goes there, not in code.
- **The tests run the code that is deployed**: the source and the bundle `main` names.

## Layout

- `src/index.ts` — `handleRequest`, `SANDBOX_PATH`, `Env`, `export default { fetch }`.
- `scripts/build.mjs` — esbuild like wrangler (platform `browser`, conditions `workerd`, `worker`,
  `browser`) → `dist/index.js`; fails on a `node:*` import, on React / the core / `ai` / `zod` in
  the bundle, or over 32 KiB gzipped (it is ~4 KiB).
- `tests/worker.test.ts` — `wrangler.jsonc` pinned (name, workers.dev only - no route, no Custom Domain -, the
  hosts and what they admit), the site's build and config free of this Worker, and the handler on
  the source and on the bundle.
- `public/` — the static assets: Pipeline Studio's site preview (`site-preview/v1/`) and its
  `_headers`.
- `tests/site-preview.test.ts` — the assets (nothing else on the host), the config (no
  `run_worker_first`), the headers, and `protocol.js` / `sw.js` / `loader.js` run in Node contexts
  against stand-ins of frames, caches and the service worker.
- `wrangler.jsonc` — the deployment; `README.md` — what the owner sets up on Cloudflare.

## Commands

```bash
pnpm nx run-many -t typecheck format:check build test -p app-sandbox
```

`pnpm nx build app-sandbox` builds the core and `@dudko.dev/agent-web-ui` first (`^build`) - not the
React package, which the Worker no longer imports.

## Conventions

- Prettier: no semicolons, single quotes, trailing commas, width 100.
- `.ts` extensions in relative imports (Node runs the source in the tests).
