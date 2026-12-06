# @dudko.dev/agent-web-vue — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `packages/agent-web-vue`. The root `CLAUDE.md` has the
> workspace commands (pnpm + nx) and the rules shared by all packages; this file is about this
> package only.

Vue 3 bindings for **`@dudko.dev/agent-web`**: `useAgent` (and `provideAgent` / `injectAgent`).
Headless and thin. The README is the user's manual; this file is the why.

## The rule: wrap the controller, never re-implement it

Everything the agent does in a view - building it, folding its events into state, run / stop /
steer, consent, questions, other tabs, usage - is `@dudko.dev/agent-web-ui/controller`'s
`createAgentController` (that package's `src/controller.ts`, tested in its
`tests/controller.test.ts`). `useAgent` keeps ONLY the Vue wiring:

- the controller made in `onBeforeMount` in a component (Vue never runs it on the server; before
  the children's mount hooks, so their calls reach it), at once in an `effectScope` where there is
  a `window`; never anywhere else (no scope: it throws - nothing would dispose it);
- its snapshot mirrored into a `shallowRef` from `subscribe` (the same object = no trigger: never
  deep, never copied), the computed refs over it, `agent` read at each notice;
- the config watched by identity (`flush: 'sync'`): a new object → `update(config)` (a rebuild);
  the options → `update(config, { options, rebuild: false })`; both handed over `toRaw`;
- `onScopeDispose` → `dispose()`;
- methods of a stable identity that reach the current controller, the view-changing ones made
  before it exists (`loadChat`, `reset`, `reload`, `setApprovalMode`, `discardUndelivered`)
  replayed on it in order - exactly what React's `useAgent` does.

If a binding needs something the controller does not offer, add it to the controller in the ui
package (with its test there) - never here. No components, no CSS: the whole chat for Vue is
`<dd-agent-chat>` (`@dudko.dev/agent-web-element`).

## Layout

- `src/use-agent.ts` — `useAgent`, `UseAgentOptions`, `UseAgentReturn`.
- `src/context.ts` — `provideAgent`, `injectAgent`, `AGENT_KEY`.
- `src/index.ts` — the main entry (+ the controller's types, re-exported as types).
- `src/use-pipeline.ts`, `src/pipeline.ts` — the `./pipeline` entry: `usePipeline`,
  `providePipeline` / `injectPipeline` (`PIPELINE_KEY`), the ui package's
  `createPipelineRunController` with the same wiring as `useAgent` (made in `onBeforeMount` / at
  once in a scope with a `window`, the snapshot in a `shallowRef`, the definition watched by
  identity and read at once after `update`, disposed with the scope). Its own entry: it imports the
  ui package's `./pipeline`, which imports the core statically - the main entry must never reach it
  (`tests/use-pipeline.test.ts`). The editor is `<dd-pipeline-editor>` (the element, a dev
  dependency for the e2e only).
- `tsup.config.ts` — ESM + CJS + d.ts; `vue`, the core and the ui package external
  (peers / dependency: one copy each on a page).
- `tests/use-agent.test.ts` — `node --test` over `dist`, a REAL core and the ui package's scripted
  model (`../agent-web-ui/tests/helpers/scripted-model.ts`, imported in place); Vue's real
  lifecycle without a DOM (`createRenderer` with no-op node ops), `effectScope`, and a server
  render (`vue/server-renderer`); counted `BroadcastChannel`s for the teardown.
- `e2e/` — Playwright on a TEST-ONLY page: `page-server.ts` bundles `fixtures/vue-page.ts` (a tiny
  Vue app with `h()`, no SFC compiler) with esbuild and serves it on loopback while the test runs -
  never a route of the demo or the site. Gemini is scripted by the React package's `e2e/gemini.ts`
  (imported in place). CI: the "Browser (element)" job of `ci.yml` runs it too.
  `typecheck` checks `e2e/` too, whose fixture imports this package's own `dist`: so `typecheck`
  depends on this package's `build` (`nx.targets.typecheck` in `package.json`) - without it a clean
  runner races the build.

## Guards (each with a test and a mutation check - list them in the PR when you touch one)

Teardown disposes (unmount, `scope.stop()`); never a controller on the server (a server render,
an `effectScope` without a `window`); no update without a change (the snapshot's identity); a new
config object rebuilds, the same object and new options do not; the config handed over raw;
early calls replayed; no scope → throws. All in `tests/use-agent.test.ts`; the run, the consent
prompt and the unmount in a browser in `e2e/use-agent.spec.ts`. The pipeline's: the unmount aborts
the run and freezes the state, no controller on the server, no scope throws, the main entry carries
nothing of it (`tests/use-pipeline.test.ts`); a scripted run in `<dd-pipeline-editor>` with pause
and resume in `e2e/pipeline.spec.ts` (`fixtures/pipeline-page.ts`, the element's
`e2e/pipeline-run.ts`).

## Commands

```bash
pnpm nx build @dudko.dev/agent-web-vue      # tsup → dist
pnpm nx test @dudko.dev/agent-web-vue       # node --test tests/*.test.ts
pnpm nx test:e2e @dudko.dev/agent-web-vue   # Playwright (builds first)
```

A change to the ui package's controller changes this package: run its tests too (`pnpm affected`).

## Conventions

- Prettier as the root; `.js` specifiers inside `src`.
- Docs: the README (every argument, field and method; it is also the site's `/docs/vue/`,
  `apps/site/scripts/sync-docs.mjs`) and the CHANGELOG.
- In `.github/scripts/release-plan.mjs` after `agent-web-ui`; held back until the ui package is on
  npm at the version it pins. The plan only checks that that version is on npm, not that it has
  `./controller`: the ui package's version that ships the controller (0.0.2) must be in the tree
  before this package's first version is merged, or it would publish against ui 0.0.1.
