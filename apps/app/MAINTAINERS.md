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
