# @dudko.dev/agent-web-angular — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `packages/agent-web-angular`. The root `CLAUDE.md` has
> the workspace commands (pnpm + nx) and the rules shared by all packages; this file is about this
> package only.

Angular bindings for `@dudko.dev/agent-web`: `injectAgent(config, options?)` - the ui package's
`createAgentController` (`@dudko.dev/agent-web-ui/controller`) with its snapshot as signals and
its life tied to an Angular injector. The README is the user's manual; this file is the why.

## Principles

- **Wrap the controller, never re-implement it.** The binding creates the controller, subscribes,
  sets ONE signal to `getSnapshot()`, derives `computed`s, hands out the controller's own methods
  and disposes it with the injector. Anything a view needs that the controller does not offer is
  added to the controller in `packages/agent-web-ui` (with its test in
  `tests/controller.test.ts`) - never here, never in one binding only. React's `useAgent`
  (`packages/agent-web-react/src/hooks/use-agent.ts`) is the reference for what a binding does.
- **Headless.** No component, no template, no CSS. The full chat for Angular is `<dd-agent-chat>`
  (`@dudko.dev/agent-web-element`, with `CUSTOM_ELEMENTS_SCHEMA`) - the README says so.
- **Plain functions, no compiler.** Only `inject`, `signal`, `computed`, `effect`, `untracked`,
  `isSignal`, `DestroyRef`, `PLATFORM_ID`, `Injector`, `runInInjectionContext`,
  `assertInInjectionContext` of `@angular/core` - all public in every supported Angular (20+). No
  decorator, no `@Injectable`, no component, no `ɵ` API in `src/`: the package is built by tsup
  (ESM + CJS + d.ts) and needs no ng-packagr or partial compilation. A decorator here would need
  the Angular compiler - don't add one.
- **What is inside.** Nothing a host has: `@angular/*` and `@dudko.dev/agent-web` are peers,
  `@dudko.dev/agent-web-ui` a dependency, all `external` (`tsup.config.ts`; `tests/entries.test.ts`).
- **The signal rules** (each a guard below): `state` holds the controller's snapshot object itself
  (`set` skips an equal value, and the controller keeps one object until a change: the signal
  changes exactly when the state does); the write is `untracked` (a method called in a user's
  `computed` must not throw NG0600 - an effect may write since Angular 19, a computed never: the
  guard's test calls a method from a `computed`); a config `Signal` is applied by an `effect` that
  calls `update` only for a NEW object (the object the controller was made with included).
- **SSR.** No controller off the browser (`PLATFORM_ID !== 'browser'`): the initial snapshot,
  inert methods (the same answers as React's `useAgent` before it has a controller), no effect.

## Layout

- `src/inject-agent.ts` — `injectAgent`, `InjectAgentOptions`, `InjectedAgent`.
- `src/index.ts` — the entry: those, and the controller's types re-exported.
- `src/inject-pipeline.ts`, `src/pipeline.ts` — the `./pipeline` entry: `injectPipeline` (the ui
  package's `createPipelineRunController` under the same signal rules: one `state` signal set to
  the snapshot, `untracked`, a definition `Signal` applied by an effect for a NEW object only and
  read at once, disposed with the injector, none off the browser). Its own entry: the main entry
  never reaches the core's pipeline engine (`tests/entries.test.ts`). Tests:
  `tests/inject-pipeline.test.ts`; `e2e/pipeline.spec.ts` on `e2e/page/pipeline.ts` (the
  element's `<dd-pipeline-editor>` with `CUSTOM_ELEMENTS_SCHEMA`, the element's
  `e2e/pipeline-run.ts` scenario).
- `tests/inject-agent.test.ts` — `node --test` over `dist`, a REAL core and the ui package's
  scripted model (`../../agent-web-ui/tests/helpers/scripted-model.ts`, imported, not copied), in
  an Angular injector made in Node (`tests/helpers/angular.ts`: a root-scoped environment injector
  with zoneless change detection - what effects need - and a `PLATFORM_ID`; a child injector per
  "component", destroyed as the component's teardown). It uses `ɵINJECTOR_SCOPE` - tests only.
- `tests/angular-version.test.ts` — each run is on the Angular it claims: `VERSION.major` is 20 in
  the Angular-20 run (`angular-20.ts` sets `AGENT_WEB_ANGULAR_EXPECT_MAJOR`), newer in the other,
  and the `angular-core-20` alias is 20 (`autoupdate.mjs` never updates an `npm:` alias).
- `tests/entries.test.ts` — the built files: nothing bundled, no decorator, no `ɵ` API.
- `tests/types.ts` — a type-level test: a standalone `@Component` using `injectAgent` the way an
  app does, typechecked against Angular's types (`tests/tsconfig.json`, part of `typecheck`).
- `e2e/` — Playwright on a TEST-ONLY Angular app (`e2e/page/main.ts`: a standalone component
  bootstrapped with JIT - `@angular/compiler` in the page -, zone-less, `injectAgent` from `dist`;
  bundled by `e2e/page-server.ts` with esbuild, the core and `@ai-sdk/google` through an import
  map), Gemini scripted by the React package's `e2e/gemini.ts` (imported from there). A run through
  the template (status, consent, the answer) and the component destroyed mid-run. CI: the
  "Browser (angular)" job of `ci.yml`. Run: `CI=1 E2E_PORT=4541 pnpm nx test:e2e
  @dudko.dev/agent-web-angular -- --trace off`.
- `tests/helpers/angular-20.ts` — `--import` it to run the suite on Angular 20: a resolve hook maps
  `@angular/core` to the `angular-core-20` dev dependency (`npm:@angular/core@^20`). `test` runs
  the suite twice, on the newest Angular and on 20. Keep both green: 20 is the peer range's floor.
  It was 17 until 1.3.0: Angular 17-19 have XSS advisories with no fix on those majors, so the
  floor moved to the oldest major that has one. Keep the alias at a patch outside every advisory's
  range (`^20.3.36`; the newest fix on 20 is 20.3.28).

## Guards (each with a test and a mutation check - list them in the PR when you touch one)

The state signal is the snapshot itself, set on change only; the write is `untracked`; a config
Signal rebuilds on a new object only; destroying the injector disposes the controller (counted
channels, the run aborted, its request denied, the signal frozen); no controller on the server;
the injection context is required. In the browser (`e2e/`): the component destroyed mid-run
disposes the agent (the request never allowed, no further model call).

## Commands

```bash
pnpm nx typecheck @dudko.dev/agent-web-angular
pnpm nx format:check @dudko.dev/agent-web-angular
pnpm nx build @dudko.dev/agent-web-angular
pnpm nx test @dudko.dev/agent-web-angular       # Angular latest, then Angular 20
pnpm nx test:e2e @dudko.dev/agent-web-angular   # Playwright, the JIT page
```

## Conventions

- Prettier: no semicolons, single quotes, trailing commas, width 100.
- Docs: the README (the API, every option and signal). Published on the site as
  `/docs/angular/` (`apps/site/scripts/sync-docs.mjs`). A new option or signal goes there in the
  same pull request.
- Published by `release.yml` (`.github/scripts/release-plan.mjs`, after the ui package, which it
  depends on at run time - held back until that version is on npm). No version bump in a feature
  change.
  The plan only checks that the pinned ui version is on npm, not that it has `./controller`: the
  ui version that ships the controller (0.0.2) must be in the tree before this package's first
  version is merged, or it would publish against ui 0.0.1.
- `tests/` and `e2e/` import this package's own `dist` and `typecheck` checks them: so `typecheck`
  depends on this package's `build` (`nx.targets` in `package.json`; `test:e2e` too, without the
  demo's build the workspace default adds) - without it a clean runner races the build.
