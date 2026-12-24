# @dudko.dev/agent - for maintainers

The README is the package's manual: it ships to npm and is published on the site (https://agent.dudko.dev/docs/node/). This file is for whoever builds, tests or releases the package; neither npm (`files` in `package.json`) nor the site carries it. The rules are in [CLAUDE.md](CLAUDE.md).

## Build & test

```bash
# from the monorepo root (https://github.com/dudko-dev/agents), after `pnpm install`
pnpm nx build @dudko.dev/agent         # tsup -> dist/ (ESM + CJS + .d.ts + cli.js with shebang)
pnpm nx typecheck @dudko.dev/agent     # tsc --noEmit
pnpm nx test @dudko.dev/agent          # node --test against tests/
pnpm nx format:check @dudko.dev/agent  # prettier --check
pnpm --filter @dudko.dev/agent format  # prettier --write
```

## The SQLite store

`src/store-sqlite/` runs the contract's shared scenarios in `pnpm test`
(`tests/store-sqlite-*.test.ts`). One test needs the Dart SDK and opens one database file in this
backend and in the Dart one; CI runs it in the "Dart storage packages" job:

```bash
AGENT_STORE_DART=dart node --experimental-strip-types --test tests/store-sqlite-dart.test.ts
```

CI runs these tests a second time on Node 22.13, the oldest the store runs on (the "Checks (Node
22)" job): its SQLite shows a lost file lock that newer ones hide.

After a change to the contract's `spec/ports.json` or `spec/model.schema.json`:

```bash
node --experimental-strip-types scripts/store-schema.ts   # rewrites src/store-sqlite/args-schema.gen.ts
```

A change to a rule listed in [CLAUDE.md](CLAUDE.md) needs its test and a mutation check: break the
rule, watch a test fail, restore it; the pull request lists what was broken.

## Testing against a real model

`npm test` never needs a key: the integration suite drives the whole loop over
loopback against a scripted OpenAI-compatible endpoint, a real MCP server and a
real authorization server.

To run the same loop against an actual model, point it at any OpenAI-compatible
endpoint — `llama-server`, Ollama, vLLM, anything:

```bash
llama-server -m qwen2.5-1.5b-instruct-q4_k_m.gguf --port 8080 --temp 0 --jinja

AGENT_LIVE_MODEL_URL=http://127.0.0.1:8080/v1 \
  node --test --experimental-strip-types tests/live-model.test.ts
```

CI runs this as a **gate on publishing** (`live-model.yml`, wired into
`release.yml`), and on any PR that touches the dependency manifests. It asserts
mechanics only — the loop finished, the model drove the MCP tool, the arguments
parsed — never the wording, which would make it a coin flip.

## The CLI from the source tree

```bash
pnpm --filter @dudko.dev/agent start  # node --experimental-strip-types src/cli/start.ts --env-file=.env
```

The CLI source lives in [`src/cli`](./src/cli).
