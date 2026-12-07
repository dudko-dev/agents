# Agent App - for maintainers

The README is the app's user guide, published on the site (https://agent.dudko.dev/docs/app/).
This file is for whoever builds or tests it; the site does not publish it. The layout and the rules
are in [CLAUDE.md](CLAUDE.md).

## Build and test

```bash
pnpm nx build app         # → apps/app/dist
pnpm --filter app preview # http://localhost:4173/app/
pnpm nx test app          # unit tests
pnpm nx test:e2e app      # browser tests, every provider scripted
```

## The model licences of "Chat on this device"

The licence each row names is read from Hugging Face's model API into
`tests/fixtures/device-chat/licences.json`, with the date: `node scripts/webllm-licences.mjs`
(the rules are in [CLAUDE.md](CLAUDE.md)).

## One origin with the rest of the site: a decision

The app shares `agent.dudko.dev` with the landing page, the docs, the demo and Studio, so an
XSS-class bug on ANY page of the origin is a path to the app's keys (the README says what that
means for a user). The project keeps one origin and accepts that: a change to the demo, the docs
or the site that renders third-party content is judged with that in mind. `/app/*`'s CSP is in
`apps/site/public/_headers`; the app's code makes requests in two places only, which
`tests/mcp.test.ts` holds by scanning the source. Moving the app to an origin of its own would cost
every user an export, their keys entered again and a reinstalled PWA.
