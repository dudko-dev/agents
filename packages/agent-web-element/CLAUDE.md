# @dudko.dev/agent-web-element — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `packages/agent-web-element`. The root `CLAUDE.md` has
> the workspace commands (pnpm + nx) and the rules shared by all packages; this file is about this
> package only.

> **Maintainers' material is not in the README.** The README is the user's manual, published on the
> site and on npm. Building, testing, publishing, CI, version bumps and how the pictures are made go in
> [MAINTAINERS.md](MAINTAINERS.md) (or here), which the site does not publish; the site's
> `tests/no-maintainer-docs.test.ts` and `scripts/sync-docs.mjs` refuse that material on a page.

`<dd-agent-chat>`: the chat of `@dudko.dev/agent-web-react` as a standard web component, for a page
without React (Vue, Angular, Svelte, Solid, Astro, plain HTML). The README is the user's manual;
this file is the why.

## Principles

- **No second chat.** The element mounts the React package's `<AgentProvider>` + `<AgentChat>`
  (`src/chat.tsx`) and adds only what a custom element needs: properties and attributes → props
  (`src/props.ts`, pure), the page's nodes in the chat (slots, `renderToolCard`), events
  (`src/events.ts`, pure), the lifecycle (`src/element.ts`) and the CSS (`src/styles.ts`). A
  change to what the chat draws or does is a change to the React package (or the ui package),
  made there - never a patch or a copy here.
- **What is inside, what is not** (`tsup.config.ts`): React, react-dom and the React package are
  BUNDLED (a page has no React; React is one copy per root). The core `@dudko.dev/agent-web` is a
  PEER (one core per page, the page's version and providers). `@dudko.dev/agent-web-ui` is a
  DEPENDENCY, imported (one copy on a page; its languages stay chunks). The browser build
  (`dist/browser/`) bundles everything but the core (an import map points at the core's own
  `dist/agent-web.js`). The core is external through the `coreWithoutSideEffects` plugin (and in
  `noExternal`, so tsup's own peer handling leaves it to that plugin): esbuild keeps every import
  of an external module unless told it has no side effects, so the React package's re-exports and
  hooks the chat never calls left static imports of the core in both builds - a page with `backend`
  and no bundler then fetched the whole core. Now only the ui package's dynamic import remains. `process.env.NODE_ENV` is defined as production in both: a page without a
  bundler has no `process`. `tests/entries.test.ts` pins all of it. `@dudko.dev/agent-web-react`
  is a DEV dependency on purpose: as a runtime dependency npm would install React for the page (the
  React package peers on it) - a second React beside the bundled one, and a peer conflict for a
  page on React 17.
- **Data in, never React nodes.** `options` / `composer` take only the keys in
  `CHAT_OPTION_KEYS` / `COMPOSER_OPTION_KEYS` (data, plain functions returning data, the core's
  objects, a DOM element). Render props, `components`, `slots`, `controller`, `style` are never
  taken (a warning once). A new data prop of `<AgentChat>` may be added to the list, with its
  README row; never a `render*`.
- **The page's content is the page's.** A string from the page (`emptyState`, a tool card) is a
  text node (`hostContent`, never `dangerouslySetInnerHTML`); a node given as a property is moved
  in as it is (`NodeHost`, `display: contents`). Slots: in a shadow root real `<slot>`s (the
  page's nodes stay the element's children); in the light DOM moved in (`SlotHost`) and back into
  the element when the chat lets them go.
- **Shadow DOM by default, the light DOM on request.** `AgentChatElement.shadow` (true;
  `defineAgentChat(tag, { shadow: false })` sets it for a tag) and the `light-dom` attribute (one
  element) decide, ONCE, at the first connect (`#inShadow`: a shadow root cannot be taken off). It
  works because the React package is root-aware (its `CLAUDE.md`, "Inside a shadow root": the
  focus, the element under a point and an event's target asked of the chat's own root - the
  menus, the armed consent buttons of MCP Apps, the full-screen gesture, the dialogs' focus traps,
  each with a shadow-root browser test there). Never put a `document.activeElement` /
  `document.elementFromPoint` / `event.target`-on-the-document read back into that package.
  The CSS (`src/styles.ts`), two sets:
  - In a shadow root: `shadowChatCss(CHAT_CSS)` + `shadowCss()`, adopted by the shadow root
    (`adoptShadowStyles`: one constructed sheet per document shared by every element; a `<style>`
    in the root without them). The page's CSS cannot reach in, so no reset, no icon rules, no
    Markdown copy. The THEME TOKENS move to the host: a declaration on `.awr-chat` would hide what a
    page sets on the element (an inherited value never beats a declaration), so `shadowChatCss`
    takes the `--awr-*` declarations out of the chat sheet's three token rules (refusing a sheet
    that has not exactly those three - `tests/styles.test.ts`) and declares them on `:host`, the
    device's dark scheme in its `@media`, then `:host([theme|data-awr-theme=…])`, then - last, so
    the property wins - `:host(:state(light|dark))`, the custom states the element sets from the
    theme it draws (`#showTheme`, `ElementInternals.states`). Skins the same way: the chat sheet's skin token
    block (between `awr-skin-tokens:start` / `:end`) is cut out and appended LAST on the host
    (`hostSkinTokens`), by the custom states (`skin-<name>` from `#showSkin`, with `dark` /
    `light`), and by the `skin` / `data-awr-skin` / `theme` attributes only under `@supports not
    selector(:state(a))` - in a browser with custom states a stale attribute never beats the
    property; the skins' surface rules stay inside (the chat's root carries `data-awr-skin`).
    Presets the same way, after the skins: the block between `awr-preset-tokens:start` / `:end`
    is cut out and declared on the host (`hostPresetTokens`) by the custom state `preset-<id>`
    (`#showPreset`) at three pseudo-classes' weight (over the theme's and the skins' host rules),
    the `preset` attribute only under `@supports not selector(:state(a))`. `preset` (property and
    attribute) gives its theme and skin where `theme` / `skin` are not set (`chatPresetLook`, in
    `chatPropsOf` and the getters); `e2e/preset.spec.ts`. `shadowCss`: the host a block of 560 px
    (a page's rule on the element wins over `:host`), the inherited text properties reset on the
    root (they cross the boundary), `border-box` on the chat's parts only, the slots `contents`.
    A page's `* { all: revert }` matches the HOST (the page's element) and makes it inline: the
    README says to give it `display: block`; `:host` must not use `!important` to fight it (a page
    could not hide or lay out its own element then).
  - In the light DOM, scoped CSS - the chat's sheet (text, `virtual:awr-chat-css`) + `elementCss(tag)`,
    adopted by the document once (`adoptStyles`; `<style>` only without constructed sheets). Every
    selector of the chat's sheet names an `awr-` class, every one of `elementCss` starts with the
    tag (`tests/styles.test.ts` reads them all). Inside the chat: `all: revert` + `border-box` at two
    tags' weight on the tags of `RESET_TAGS` (never svg / iframe - `revert` drops presentation
    attributes - never the page's own nodes in slots), `[hidden]` again `!important` (Chromium maps
    it as a hint), the inherited text properties on the root, the tokens rule and the weightless
    Markdown block again at two tags' weight (`dd-agent-chat:is(dd-agent-chat)`, later in the
    sheet), the icons' sizes / paint from their attributes and their geometry
    (`virtual:awr-icon-geometry`: read off the React package's build by `tsup.config.ts`, so a
    new icon is covered at the next build; the build fails when fewer than 20 shapes are found).
    `e2e/host-css.spec.ts` holds the chat on a hostile page equal to the chat on a bare page, part by
    part, and the page's own elements equal with and without the chat - in both modes (in a shadow
    root the hostile page adds class / id / attribute rules, all `!important`).
- **Lifecycle.** Mounted in `connectedCallback`; unmounted a microtask after
  `disconnectedCallback` unless the element is connected again (a move keeps the chat); unmounting
  is React's cleanup (`useAgent` aborts the run and settles consent) plus, in the light DOM, the
  slotted nodes put back (in a shadow root they never left; the root stays and is used again). Re-renders batch per microtask. A `lang` other than English: nothing is drawn until its
  labels loaded (no English flash); a later change keeps the old labels until the new arrive.
- **An agent on a server** (`backend`): `chat.tsx` mounts the React package's
  `<RemoteAgentProvider>` instead of `<AgentProvider>` - no `config`, nothing of the agent in the
  page. `parseBackend` takes `http(s)` only, without credentials in the URL; `backendHeaders` is a
  property only (a token never in the markup); `session` / `session-storage` / `dd-agent-session`
  keep the gateway session; `backendFetch` (a property only) is the `fetch` the gateway is reached with - `apps/vscode` carries every request over a webview's `postMessage` with it, `e2e/remote.spec.ts` tests it - `session-persist` (`tab`: `sessionStorage`, the default; `browser`:
  `localStorage`, and a `storage` listener while connected that switches the chat to another
  tab's session or to none, compared with the session the chat was last DRAWN on - the getter
  already reads the new value -, `sessionOfStorageChange` pure in `props.ts`); `chatPropsOf({ remote })` turns off what makes no sense there (text
  only, no saved chats, no consent chip, no context meter, no "Always allow") unless the page turns
  it on. Nothing of the core is loaded then: no file of the element imports the core
  STATICALLY (only the ui package's `loadAgentCore`, when an agent is built in the page), so a
  page's bundler leaves the core - the AI SDK, zod - out of the element's chunks
  (`tests/entries.test.ts`; the site's `e2e/support-chat.spec.ts` checks the built support chunk
  and what the page fetched). A value the chat needs of the core is the ui package's copy, never an
  import here or in the React package's chat (the ui package's `CLAUDE.md`, "The core is a peer"). `e2e/remote.spec.ts` drives it against the ui package's scripted gateway served under
  `/agent` by `page-server.ts`' `api`.
- **`dd-agent-tool-result`** (`elementEventsOf` in `events.ts`, its source from `chat.tsx`): a run's
  own tool calls only (not a helper's). `live` is the remote controller's (`onEvent`'s second
  argument: a turn a message sent through THIS element started - never a replay, never another
  tab's turn); a local agent's are all live. A page navigates on it (the site's support chat opens
  a page the bot named): never make a replayed call live - `tests/events.test.ts`, the ui
  package's `tests/remote-controller.test.ts` and `e2e/remote.spec.ts` hold it.
- **Never redefine a tag** (`defineAgentChat`): an existing definition is returned as it is; each
  name gets its own subclass (a constructor can be defined once). The main entry calls it for
  `dd-agent-chat`; `./element` has no side effect (`sideEffects` in `package.json` names the main
  entry and the browser build).
- **`<dd-pipeline-editor>`** (`./pipeline`, `src/pipeline.ts` defines it on import;
  `src/pipeline-element.ts`, `src/pipeline-styles.ts`): the React package's `PipelineEditor` as an
  element; it never makes a run (no agent of its own). Data in (`value`; `controller` - a run
  source the PAGE owns, checked by `isPipelineRunSource`: the ui package's `PipelineRunController`
  or a Svelte `createPipeline` store - subscribed while connected, adapted by `runControllerOf`, so
  the editor has its own run bar (Run / Stop, Pause / Resume with a note, the status badge) and
  results: that bar is the only run UI a binding page has - never hand-rolled controls; `state` -
  a run's `PipelineUiState` as DATA, checked by `isPipelineState`, drawn through `shownRunOf` with
  `showRunBar` / `showResults` off; `controller` wins; the option lists through
  `pipelineOptionsOf`, `options` through `PIPELINE_OPTION_KEYS` - never a render prop or
  `className`), `dd-pipeline-change` / `dd-pipeline-select`
  out; the element keeps the edited value and draws an edit IN its event (`#draw`: a render a
  microtask later let React restore the controlled field, and the caret jumped to the end -
  `e2e/pipeline-editor.spec.ts` "caret"); properties set before the upgrade are taken over
  (`PIPELINE_PROPERTIES`). Shadow root only. `pipeline.css` (`virtual:awr-pipeline-css`)
  with its three token rules moved to the host by `shadowPipelineCss` (refusing a sheet without
  exactly three). It imports the core STATICALLY (the editor's default `validatePipeline`): only
  `pipeline.js` and `browser/pipeline-editor.js` may (`tests/entries.test.ts`' `PIPELINE_ENTRIES`),
  and no chat entry loads the editor. Its browser build is a tsup block of its own
  (`splitting: false`): in the chat's block, splitting moved React out of the chat's file.
  `tests/pipeline.test.ts`, `e2e/pipeline-editor.spec.ts` (shadow project only).
  `e2e/pipeline-run.ts` is the scenario the Vue, Angular and Svelte packages' `e2e/pipeline.spec.ts`
  import (a scripted run in the element, paused and resumed with a note, the page at 1280 and
  320 px with no sideways scroll - `BINDINGS_RENDERS=<dir>` saves `bindings-<framework>-<width>.png`):
  keep its page contract (`#editor`, `#run`, `#pause`, `#note`, `#resume`, `#status`, `#paused`,
  `#held`, `#answer`, `window.finish` / `window.requests`) in step with their pages.

## Layout

- `src/device-models.ts` (`./device-models`: defines `<dd-device-models>`), `src/device-models-element.ts`
  (the React package's `DeviceModels` in a shadow root with the chat's sheet; data checked -
  `deviceModelsOf`, `deviceStatusesOf`, `pickDeviceModelsOptions` -, events `dd-device-download`
  (from the consent's confirm only) / `-stop` / `-delete` / `-consent`; its own browser build;
  `tests/device-models.test.ts`, `e2e/device-models.spec.ts` - shadow project only).
- `src/index.ts` (`.`: defines the tag), `src/element.ts` (`./element`: the class,
  `defineAgentChat`, re-exports), `src/chat.tsx`, `src/props.ts`, `src/events.ts`,
  `src/styles.ts`, `src/css.d.ts` (the three virtual modules); the editor's `src/pipeline.ts`
  (`./pipeline`), `src/pipeline-element.ts`, `src/pipeline-styles.ts`.
- `tests/` — `node --test` over `dist`: props / attributes, events, styles (scope, reset, icons,
  Markdown), define (a stand-in registry), entries (imports, React inside, sizes).
- `e2e/` — Playwright on TEST-ONLY plain HTML pages (`page-server.ts`: an import map, the
  browser build, the core's `dist/agent-web.js`, `@ai-sdk/google` bundled for the page; never a
  route of the demo or the site), Gemini scripted by the React package's `e2e/gemini.ts`
  (imported from there). `element.spec.ts`, `lifecycle.spec.ts`, `host-css.spec.ts`,
  `renders.spec.ts` (`ELEMENT_RENDERS=<dir>`), `remote.spec.ts` (`backend`; two pages of one
  context for `session-persist`: one conversation with `browser`, one each by default). Two Playwright projects run every spec: `shadow`
  (the element as it ships) and `light` (`helpers.ts`' `forProject` puts `light-dom` on every chat
  element of a page; `lightDom()` for what differs - slots, tokens, the hostile CSS). The page side
  reads the chat through `window.chatRoot(el)` / `window.deepActive()` (`HOST_SCRIPT`), never
  `document.querySelector('#chat .awr-…')` alone. CI: the "Browser (element)" job of `ci.yml`.

## Guards (each with a test and a mutation check - list them in the PR when you touch one)

`defineAgentChat` never redefines (`tests/define.test.ts`, `e2e/lifecycle.spec.ts`); the option
whitelists and `dropZone` (`tests/props.test.ts`); page strings as text (`e2e/element.spec.ts`,
slots); the CSS scope (`tests/styles.test.ts`, `e2e/host-css.spec.ts` "changes nothing"); the
reset, `[hidden]`, the icons' paint and geometry, the Markdown block (`e2e/host-css.spec.ts`
"tag rules"); the link allowlist (`link-hosts` / `linkHosts`: the ui package's `parseLinkHosts` /
`linkPolicyOf`, guarded in its `tests/markdown-links.test.ts`, the renderer's in the React
package's `tests/markdown.test.ts`, in a browser in examples/support-cloudflare's e2e);
attribute parsing (`parseTheme`, `parseLang`, `parseBackend`, `parseSessionId`, `parseSessionPersist`, `sessionOfStorageChange`, the tag name in
`cssIdent`); the
unmount, the move, a same `config` (`e2e/lifecycle.spec.ts`); the editor's tokens on the host,
its options' whitelist and its tag never redefined (`tests/pipeline.test.ts`,
`e2e/pipeline-editor.spec.ts`); the shadow root by default, the
`light-dom` attribute and `{ shadow: false }` (`e2e/element.spec.ts` "where the chat is",
`tests/define.test.ts`); the tokens on the host and `shadowChatCss`'s refusal
(`tests/styles.test.ts`, `e2e/host-css.spec.ts` "a theme token").

## Commands

```bash
pnpm nx build @dudko.dev/agent-web-element      # tsup: dist (npm) + dist/browser
pnpm nx test @dudko.dev/agent-web-element       # node --test tests/*.test.ts
pnpm nx test:e2e @dudko.dev/agent-web-element   # Playwright (builds first; no demo needed)
```

A change to the React package or the ui package can change the element: run this package's
tests and browser tests too (`pnpm affected`).

## Conventions

- Prettier as the root; `.js` specifiers inside `src`.
- Docs: the README (every property, attribute, slot, event; sizes measured and dated). It is
  also the site's page `/docs/element/` (`apps/site/scripts/sync-docs.mjs`).
- In `.github/scripts/release-plan.mjs` after `agent-web-react`; held back until its runtime
  workspace dependency (`@dudko.dev/agent-web-ui`) is on npm at the version it pins.
