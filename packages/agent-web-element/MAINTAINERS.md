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

## The README pictures

The chat and pipeline-editor pictures of the UI packages' READMEs (`docs/media/*.png` here, in
`agent-web-react` and `agent-web-ui`, and the root `docs/media/web-and-flutter.png`) are real
renders against the scripted model: `README_PICTURES=<dir> pnpm exec playwright test
e2e/readme-pictures.spec.ts --project=shadow` (after `pnpm nx build @dudko.dev/agent-web-element`)
writes `chat-{light,dark}.png`, `presets.png` and `pipeline-{light,dark}.png`; the Flutter one is
`packages/agent-flutter/test/readme_picture_test.dart`. Quantise them to 256 colours (under
300 KB each) before committing; the READMEs show them by their `raw.githubusercontent.com/.../main/`
address, and npm's `files` leaves `docs/` out.
