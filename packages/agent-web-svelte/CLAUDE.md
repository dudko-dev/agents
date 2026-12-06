# @dudko.dev/agent-web-svelte — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `packages/agent-web-svelte`. The root `CLAUDE.md` has
> the workspace commands (pnpm + nx) and the rules shared by all packages; this file is about this
> package only.

Svelte bindings for `@dudko.dev/agent-web`: `createAgent(config, options?)`, the agent as a Svelte
store. The README is the user's manual; this file is the why.

## Principles

- **Wrap the controller, never re-implement it.** Everything the agent does in a view - building
  it, folding its events, runs, steering, consent, questions, other tabs, usage - is
  `createAgentController` from `@dudko.dev/agent-web-ui/controller`. This package adds ONLY the
  store contract, the derived stores and the lifecycle. If the binding needs something the
  controller does not offer, add it to the controller (with its test in the ui package's
  `tests/controller.test.ts`), never here: React's `useAgent`, the web component and this package
  must behave the same. React's `packages/agent-web-react/src/hooks/use-agent.ts` is the reference
  for what a binding does (and does not do); the method table here mirrors its `actions`.
- **Plain ESM, no Svelte at run time.** No `.svelte` file, no rune, no `svelte` import in `src`
  (types included: `Readable` is this package's own, structurally Svelte's store contract). So
  it needs no compiler or preprocessor and serves Svelte 4 and 5 alike. `svelte` is a peer (`>=4`)
  because the store contract is what a host relies on. `tests/entries.test.ts` pins the built
  files: the main entry imports only `@dudko.dev/agent-web-ui/controller` (and its own chunk), the
  `./pipeline` entry only `@dudko.dev/agent-web-ui/pipeline`.
- **One store, two controllers.** `src/store.ts` (`controllerStore`, internal) is the store
  contract, the derived stores and the lifecycle below over any controller; `createAgent`
  (`src/index.ts`) and `createPipeline` (`src/pipeline.ts`, the `./pipeline` entry: the ui
  package's `createPipelineRunController`; `update(definition, options?)` - a new definition read
  at once) are built on it. A change to the contract is made there, for both.
- **What is bundled:** nothing a host already has. The core is a peer (one core per page, same
  range as the ui package's), `@dudko.dev/agent-web-ui` a dependency (one copy on a page), `svelte`
  a peer (`tsup.config.ts`).

## The store (`src/index.ts`)

- **The contract.** `subscribe(run, invalidate?)` calls `run` at once and after every change, and
  returns an unsubscribe (idempotent). A value is the controller's snapshot: a new frozen object on
  a change, the same object otherwise. Each subscriber remembers the last value it got (`seen`), so
  it never hears the same one twice - also when a subscriber changes the store from inside its
  `run` (re-entrancy). A throwing subscriber does not silence the others (rethrown in a microtask,
  as the controller does).
- **Derived stores** (`select`, and `isReady`, `isRunning`, `messages`, `pendingApprovals`,
  `pendingQuestions`, `status` on it) call `run` only when the picked value changes (`Object.is`;
  an array is equal when its items are - `pendingApprovals` is a new array on every snapshot).
  `invalidate` is forwarded only when the picked value will change: `svelte/store`'s `derived`
  counts an invalidate as a change to wait for, and one with no `run` after it would stall it.
- **Lifecycle.** One `reconcile` a microtask after the subscribers changed: the controller made
  when there are subscribers and none, disposed when there are none (and the value reset to the
  initial snapshot of the latest config). The microtask is the point: `get(store)` and a server
  render (subscribe + unsubscribe in one synchronous pass) make nothing; a leave and a return in
  the same tick (`{#key}`) keep the controller. `destroy()` disposes at once, drops the
  subscribers and the queued calls, and makes everything a no-op.
- **Methods before a controller** (between a subscriber's arrival and the microtask - an
  `onMount` runs there): `reset`, `reload`, `loadChat`, `setApprovalMode`, `discardUndelivered`
  wait for it (`early`, in order); the rest answer as with none. The same split as `useAgent`'s.
- **`update(config, options?)`**: a new config OBJECT rebuilds (`controller.update(config, {
  rebuild: true })`: the transcript stays); the same object only applies the options
  (`rebuild: false`). So `$effect(() => agent.update(config))` / `$: agent.update(config)` is
  cheap. Without a controller the next one is made from it.

## Tests

- `tests/store.test.ts` — `node --test` over `dist` with a REAL core and the ui package's scripted
  model (`../agent-web-ui/tests/helpers/scripted-model.ts`, imported from there), read with
  `svelte/store`'s `get` / `derived` (Svelte 5's and Svelte 4's, the `svelte4` alias). Counted
  BroadcastChannels, timers and a `WeakRef` + `gc` (`tests/helpers/agent.ts`, the same fakes as the
  controller's test): the last subscriber leaving and `destroy()` leave nothing behind.
- `tests/ssr.test.ts` — the README's components (`e2e/fixtures/`) compiled by Svelte 5's and
  Svelte 4's compilers and rendered on the server: the initial snapshot, no controller made.
- `tests/entries.test.ts` — the built files and the manifest.
- `e2e/` — Playwright: the same components compiled for the browser at test time, bundled with
  the built `dist` by esbuild (`e2e/page-server.ts`, a TEST-ONLY page), the core's own
  `dist/agent-web.js` by an import map, the React package's scripted Gemini
  (`../agent-web-react/e2e/gemini.ts`). A run, consent, a question, and an unmount mid-run (the run
  aborted, no channel left), in Svelte 5 and in Svelte 4. `pnpm nx test:e2e
  @dudko.dev/agent-web-svelte`; CI runs it in `ci.yml`'s `e2e-svelte`.
- The README's two examples ARE `e2e/fixtures/Chat5.svelte` / `Chat4.svelte` (minus the test-only
  `globalThis.agentStore` line): change them together. So are its pipeline examples
  (`e2e/fixtures/Pipeline5.svelte` / `Pipeline4.svelte`, minus their first comment line).
- `tests/pipeline.test.ts` and `e2e/pipeline.spec.ts` - the pipeline store; the browser test runs
  the element's `e2e/pipeline-run.ts` scenario on both Svelte versions' pages.

## Docs

The README (published on the site as `docs/svelte`, `apps/site/scripts/sync-docs.mjs`) documents
every export, option, method and the lifecycle. A new controller method or snapshot field is
picked up through the controller's types; add it to the README's tables in the same pull request.

## Release

In `.github/scripts/release-plan.mjs` after `agent-web-ui`; held back until the ui package is on npm
at the version it pins. The plan only checks that that version is on npm, not that it has
`./controller`: the ui version that ships the controller (0.0.2) must be in the tree before this
package's first version is merged, or it would publish against ui 0.0.1. No version bump in a
feature change.
