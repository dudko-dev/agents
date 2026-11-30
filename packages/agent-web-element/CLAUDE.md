# @dudko.dev/agent-web-element — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `packages/agent-web-element`. The root `CLAUDE.md` has
> the workspace commands (pnpm + nx) and the rules shared by all packages; this file is about this
> package only.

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
  `dist/agent-web.js`). `process.env.NODE_ENV` is defined as production in both: a page without a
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
  text node (`hostContent`, never `dangerouslySetInnerHTML`); a node is moved in as it is
  (`NodeHost` / `SlotHost`, `display: contents`) and back into the element when the chat lets it go.
- **Light DOM, scoped CSS** - decided after a probe (the README's "Light DOM, and why"): in a shadow
  root the composer's outside-click closed its menus before the pick, `document.elementFromPoint`
  answered the host (MCP Apps' `ArmedButton` would never arm) and `document.activeElement` was the
  host (focus traps, menu keys, the full-screen gesture). Moving to Shadow DOM needs those made
  root-aware in the React package first, each a guard with a mutation check there.
  The CSS (`src/styles.ts`): the chat's sheet (text, `virtual:awr-chat-css`) + `elementCss(tag)`,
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
  part, and the page's own elements equal with and without the chat.
- **Lifecycle.** Mounted in `connectedCallback`; unmounted a microtask after
  `disconnectedCallback` unless the element is connected again (a move keeps the chat); unmounting
  is React's cleanup (`useAgent` aborts the run and settles consent) plus the slotted nodes put
  back. Re-renders batch per microtask. A `lang` other than English: nothing is drawn until its
  labels loaded (no English flash); a later change keeps the old labels until the new arrive.
- **Never redefine a tag** (`defineAgentChat`): an existing definition is returned as it is; each
  name gets its own subclass (a constructor can be defined once). The main entry calls it for
  `dd-agent-chat`; `./element` has no side effect (`sideEffects` in `package.json` names the main
  entry and the browser build).

## Layout

- `src/index.ts` (`.`: defines the tag), `src/element.ts` (`./element`: the class,
  `defineAgentChat`, re-exports), `src/chat.tsx`, `src/props.ts`, `src/events.ts`,
  `src/styles.ts`, `src/css.d.ts` (the two virtual modules).
- `tests/` — `node --test` over `dist`: props / attributes, events, styles (scope, reset, icons,
  Markdown), define (a stand-in registry), entries (imports, React inside, sizes).
- `e2e/` — Playwright on TEST-ONLY plain HTML pages (`page-server.ts`: an import map, the
  browser build, the core's `dist/agent-web.js`, `@ai-sdk/google` bundled for the page; never a
  route of the demo or the site), Gemini scripted by the React package's `e2e/gemini.ts`
  (imported from there). `element.spec.ts`, `lifecycle.spec.ts`, `host-css.spec.ts`,
  `renders.spec.ts` (`ELEMENT_RENDERS=<dir>`). CI: the "Browser (element)" job of `ci.yml`.

## Guards (each with a test and a mutation check - list them in the PR when you touch one)

`defineAgentChat` never redefines (`tests/define.test.ts`, `e2e/lifecycle.spec.ts`); the option
whitelists and `dropZone` (`tests/props.test.ts`); page strings as text (`e2e/element.spec.ts`,
slots); the CSS scope (`tests/styles.test.ts`, `e2e/host-css.spec.ts` "changes nothing"); the
reset, `[hidden]`, the icons' paint and geometry, the Markdown block (`e2e/host-css.spec.ts`
"tag rules"); attribute parsing (`parseTheme`, `parseLang`, the tag name in `cssIdent`); the
unmount, the move, a same `config` (`e2e/lifecycle.spec.ts`).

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
