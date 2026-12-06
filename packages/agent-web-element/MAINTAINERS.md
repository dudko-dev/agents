# @dudko.dev/agent-web-element - for maintainers

The README is the package's manual: it ships to npm and is published on the site (https://agent.dudko.dev/docs/element/). This file is for whoever builds, tests or releases the package; neither npm (`files` in `package.json`) nor the site carries it. The rules are in [CLAUDE.md](CLAUDE.md).

## Browser tests

`pnpm nx test:e2e @dudko.dev/agent-web-element` (Playwright, Chromium) runs plain HTML pages served
on loopback by the test itself (`e2e/page-server.ts`: an import map, the element's browser build,
the core's) against a scripted Gemini (the React package's `e2e/gemini.ts`): a run with a Markdown
answer and its events, an error, consent and the sandboxed preview, Russian, attributes, slots,
removal and return, a move, two elements, property changes, another tag name, a hostile page's CSS,
nothing leaking out, no sideways scroll at 390 and 320 px - every test twice: as the element ships
(in a shadow root, where the hostile page adds class, id and `!important` rules) and with
`light-dom`. `ELEMENT_RENDERS=<dir>` writes renders of both.
