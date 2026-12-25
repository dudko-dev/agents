# app-sandbox — the demo's MCP Apps sandbox page

A Cloudflare Worker, private, never published. It serves ONE thing on its own host,
**https://agent-demo-apps.dudko.workers.dev**: the MCP Apps sandbox page of
[`@dudko.dev/agent-web-ui/mcp-app-sandbox`](../../packages/agent-web-ui/README.md) (the same entry the React package
re-exports as `@dudko.dev/agent-web-react/mcp-app-sandbox`; how it works:
[docs/chat.md](../../packages/agent-web-react/docs/chat.md#an-app-on-an-origin-of-its-own)),
at `/sandbox/v1/<policy>`. The demo (https://agent.dudko.dev/demo/) and the app
(https://agent.dudko.dev/app/, for a server whose apps the person turned on) frame it, so that an MCP App
runs on an origin of its own - `agent-demo-apps.dudko.workers.dev`, never `agent.dudko.dev` - with storage
of its own and a real `Origin` on its requests (the specification's "sandbox proxy").

It also serves, as **static assets** (Cloudflare answers them without running the Worker - free,
nothing of them passes through a script), Pipeline Studio's **site preview** at
`/site-preview/v1/` (`public/`): the page Studio (https://agent.dudko.dev/studio/) frames to RUN a
site its pipeline built - its scripts, its web components - on this origin instead of its own. The
Studio posts the site's files as bytes (`postMessage`); the loader takes them from its parent on
`https://agent.dudko.dev` with the nonce of its address only, deletes its tab's earlier preview's
files (and any preview's a day old), keeps these in the visitor's Cache Storage under a random session and opens its
`index.html`; the service worker (`sw.js`, scope `/site-preview/v1/`) answers that session's paths
- so relative paths resolve - each with a policy it makes itself: `default-src 'self' blob: data:;
script-src 'self' blob:; connect-src 'none'` (nothing the site runs reaches the network), no
worker, frame, form or plugin, `frame-ancestors https://agent.dudko.dev`. The loader's own policy is
`public/_headers`. It shares this origin with the MCP apps on purpose: both are untrusted content
that holds no secret, kept off `agent.dudko.dev` (a site's script could reach an app's storage on
this origin in the same browser, and the other way round - neither has anything of the person's).

It is **not** the site's Worker (`apps/worker`, the root `wrangler.jsonc`): the site's requests
never reach it, `pnpm nx build site` does not build it, and it is deployed by a Workers Builds
project of its own (below).

**Why workers.dev and not a host under dudko.dev.** A page may set a cookie for any parent domain
of its host up to the registrable domain: an app on `something.dudko.dev` could set
`Domain=dudko.dev` cookies that every `dudko.dev` host receives (a session planted on a site
whose cookies lack the `__Host-` prefix). Nothing in a page's headers or an iframe's sandbox turns
that off short of the opaque frame, which also takes the storage away. `workers.dev` is on the
Public Suffix List, so cookies set here stop at `dudko.workers.dev` (the site's previews, which
keep no session). It is also another site than `agent.dudko.dev`, so browsers partition its
storage by the page that frames it - still the app's own.

**One origin for all.** Every app of every server shares this one origin (storage, and one app can
reach another's document while both are on screen) - see the trade-off in
[docs/chat.md](../../packages/agent-web-react/docs/chat.md#an-app-on-an-origin-of-its-own). One
origin per server (`{server}.…`) needs a wildcard host: a domain of its own on Cloudflare (whose
free certificate covers `*.<domain>`), a route `*.<domain>/*` and a proxied `*` DNS record.

| Request | Answer |
| --- | --- |
| `GET` / `HEAD /sandbox/v1/<policy>` | the page, with the app's policy and `frame-ancestors` as headers |
| `…/<policy>?scheme=dark` (or `light`) | the same page and headers; the page and the app's frame declare that colour scheme (any other value: none) |
| a `<policy>` the library would not write | 400 |
| another method on that path | 405 |
| `/site-preview/v1/` and its `protocol.js`, `loader.js`, `sw.js` | the static site preview (assets, no script) |
| anything else (`/`, `/sandbox/v1`, `/robots.txt`, …) | 404 |
| `ALLOWED_HOST_ORIGINS` missing or with an invalid entry | 503 |

The query is the frame's colour scheme (the theme the app is told): the React package's frame adds
it, and every layer between the page and the app must declare the same scheme, or the browser paints
an opaque canvas behind a dark app with a transparent body. Until this Worker is deployed with a
library that reads it, the page ignores the query and a dark frame looks as it did.

Every answer: `X-Robots-Tag: noindex, nofollow`, `X-Content-Type-Options: nosniff`,
`Strict-Transport-Security: max-age=31536000`.

## Configuration

`wrangler.jsonc` (in this directory) is the whole of it:

- `name: "agent-demo-apps"`, `main: "./dist/index.js"` (built by `pnpm nx build app-sandbox`).
- `workers_dev: true` (its only address, `agent-demo-apps.dudko.workers.dev`), `preview_urls: false`,
  no route and no Custom Domain - never a host under `dudko.dev` (above).
- `vars.ALLOWED_HOST_ORIGINS = "https://agent.dudko.dev https://*-agents.dudko.workers.dev"` - who
  may frame the page and hand it an app: the site, and the site's Cloudflare previews
  (`<version>-agents.dudko.workers.dev`). In the page's script the `*` is ONE label fragment
  (`[a-z0-9-]+`, no dot); `frame-ancestors` cannot say that and gets `https://*.dudko.workers.dev`
  (any Worker of the account on its workers.dev subdomain may frame the page; only the exact
  patterns may hand it an app). Change this if the site's Worker or the account's workers.dev
  subdomain is renamed.
- `assets.directory: "./public"` - the site preview, static; no `run_worker_first`, no binding
  (`tests/site-preview.test.ts` pins it). Its headers are `public/_headers`.
- No binding, no secret, no compatibility flag, no observability: nothing is stored or logged by
  the script.

## Set up on Cloudflare (once, by the owner)

1. **Workers & Pages → Create → Import a repository** (Workers Builds) and pick
   `dudko-dev/agents` - the same repository as the site's project, a second project.
2. **Project name: `agent-demo-apps`.** Workers Builds requires the Worker's name to be the `name`
   in the Wrangler file it deploys.
3. **Build configuration:**

   | Setting | Value |
   | --- | --- |
   | Production branch | `main` |
   | Root directory | `/` (the repository root: the pnpm workspace installs there) |
   | Build command | `pnpm nx build app-sandbox` |
   | Deploy command | `npx wrangler deploy --config apps/app-sandbox/wrangler.jsonc` |
   | Builds for non-production branches | **off** (the demo's previews use the production sandbox; a preview of this Worker is never framed). If you keep it on, the command is `npx wrangler versions upload --config apps/app-sandbox/wrangler.jsonc` |
   | Build watch paths (optional) | include `apps/app-sandbox/*`, `packages/agent-web-ui/*`, `pnpm-lock.yaml` |
   | Environment variables | none (the hosts are `vars` in `wrangler.jsonc`); the same Node as the site's project (≥ 22.6) |

   The build builds the core, `@dudko.dev/agent-web-ui` (whose `./mcp-app-sandbox` entry the
   Worker bundles) and this Worker - nothing of the React package, the demo or the site.
4. **The address.** The deploy turns on `agent-demo-apps.dudko.workers.dev` itself
   (`workers_dev: true`). No Custom Domain, no route, no DNS record: do not add one under
   `dudko.dev` (above).
5. **Check it:**

   ```bash
   curl -sI https://agent-demo-apps.dudko.workers.dev/sandbox/v1/eyJjIjpbXSwiciI6W119
   # 200, content-security-policy: default-src 'none'; … ; frame-ancestors https://agent.dudko.dev https://*.dudko.workers.dev
   curl -sI https://agent-demo-apps.dudko.workers.dev/        # 404
   curl -sI https://agent-demo-apps.dudko.workers.dev/site-preview/v1/
   # 200, content-security-policy: default-src 'self' blob: data:; … ; frame-ancestors https://agent.dudko.dev
   ```

   Then https://agent.dudko.dev/demo/ → MCP tab → connect a server whose tool comes with an app
   (the demo server's `trip_board`) → the app's header says **sandboxed on its own origin** (until
   the Worker answers, it says "sandboxed", and the menu says the sandbox page did not answer).

Nothing changes in the site's project: it keeps building `pnpm nx build site` and deploying the
root `wrangler.jsonc`.

## Commands

```bash
pnpm nx run-many -t typecheck format:check build test -p app-sandbox
npx wrangler dev --config apps/app-sandbox/wrangler.jsonc --local   # after the build; wrangler is not a dependency
```

Locally Studio's `vite dev` / `vite preview` serve `public/site-preview/` the same way under the
other loopback name (`apps/studio/vite.config.ts`), and its browser tests run against that.
Locally and in the browser tests the demo does not use this Worker: `vite dev` / `vite preview`
serve the same page with the same handler under the other loopback name (`apps/demo/vite.config.ts`).
