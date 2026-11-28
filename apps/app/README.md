# app — the agent at agent.dudko.dev/app/

An everyday assistant that runs entirely in the browser, built on
[`@dudko.dev/agent-web-react`](../../packages/agent-web-react) and
[`@dudko.dev/agent-web`](../../packages/agent-web). Private; the site's build mounts it under
`/app/`.

- **Bring your own key**: Google AI, Anthropic, OpenAI, OpenRouter or Cloudflare (AI Gateway).
  Every call goes from the page straight to the provider; keys are kept encrypted in the
  browser (the core's vault) and are never sent anywhere else.
- **Three models, picked for you** from the provider's own list: a smart one plans and writes the
  answer, a balanced one does the work, a fast one takes the light steps. Each can be changed.
- **Computes instead of guessing**: `run_js` (a sandboxed JavaScript engine, asks first) and
  `run_sql` (an in-memory SQLite for the task).
- **Installable** (PWA): opens offline (answers need the network), in 33 languages.

```bash
pnpm nx build app         # → apps/app/dist
pnpm --filter app preview # http://localhost:4173/app/
pnpm nx test app          # unit tests
pnpm nx test:e2e app      # browser tests, every provider scripted
```

See [CLAUDE.md](CLAUDE.md) for the layout and the rules.

## One origin with the rest of the site (a decision, not an accident)

The app is served at `agent.dudko.dev/app/`, the same origin as the landing page, the docs, the
demo (`/demo/`) and the pipeline editor (`/pipeline/`). A browser separates storage by origin, not
by path: script on any page of this origin can open the app's IndexedDB and ask the browser to
decrypt the vault (the non-extractable key stops copying the key material, not a same-origin
`decrypt` call). The owner chose to keep one origin and accept that: the pages of this origin are
ours. What follows from it:

- An XSS-class bug on ANY page of `agent.dudko.dev` is a path to the app's keys. A change to the
  demo, the docs or the site that renders third-party content is judged with that in mind.
- `/app/*` has a strict Content-Security-Policy (`apps/site/public/_headers`): no inline or
  third-party script runs inside the app. It does not protect against script on other paths.
- Skills and MCP servers a user adds are text and data for the model, never script on the page;
  an MCP server's own UI runs on a separate sandbox host.
- Moving the app to an origin of its own later means every user exports their data, enters their
  keys again and reinstalls the PWA.
