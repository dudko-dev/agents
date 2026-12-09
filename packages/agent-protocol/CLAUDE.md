# CLAUDE.md

> The workspace project `@dudko.dev/agent-protocol` at `packages/agent-protocol`. The root
> `CLAUDE.md` has the workspace commands and the shared rules; this file is about this package
> only. The README is the guide for people implementing a backend, a client or a core.

## What it is

The swarm gateway's HTTP + SSE API (and the agent cores' behaviour) as a language-neutral,
versioned CONTRACT - the seam the Go / Rust backends and the Flutter clients (and the ports of the
core) are held to. **Private** (`"private": true`), NOT in `.github/scripts/release-plan.mjs`;
keep it out until the owner decides to publish. Not synced to the site's docs.

- `spec/openapi.yaml` (OpenAPI 3.1) and `spec/events.schema.json` (JSON Schema 2020-12; edit the
  JSON itself): what IS on the wire today.
- `conformance/scenarios/*.json` + `conformance/server-runner.ts` (gateway level),
  `conformance/client-traces/*.json` (generated: `scripts/client-traces.ts`),
  `conformance/reducer-traces/*.json` (generated: `scripts/reducer-traces.ts` - the browser
  core's events for the Orchestrator's core scenarios and the web reducer's state after them),
  `conformance/core/scenarios/*.json` + `conformance/core-runner.ts` + `conformance/core/harness-*.ts`
  (core level).
- `src/` - the runners' engines (`conformance.ts`, `core-conformance.ts`, `core-scenario.ts` - the
  harness contract), the matchers, the scripted model, the SSE parser, the validators, a small
  node:http adapter. `reference/` - swarm-shared's handler on an in-memory platform with the Node
  core (the conformance profile in `agent-profile.ts`), `serve.ts` on a loopback port.

## Rules

- **Describe what is.** Never change product behaviour (swarm-shared, the ui package, the cores) to
  make a document or scenario simpler: write the difference into the README's "Known gaps" (and,
  for a core, into the scenario's `expect.cores.<core>` with a `note`).
- **One protocol version**, `"1"`: `info.version`, `x-protocol-version` (both documents),
  `PROTOCOL_VERSION`, every scenario and trace - and ON THE WIRE: swarm-shared's
  `PROTOCOL_VERSION` (the `agent-protocol-version` header, the state's `protocolVersion`), the ui
  package's `REMOTE_PROTOCOL_VERSION`, the VS Code gateway's; `tests/spec.test.ts` holds the
  gateway's to this one and the runner fails an answer without it. A breaking change to the wire
  is a new version, in all of them.
- A new route, error code or event in swarm-shared / the cores is documented HERE in the same pull
  request: `tests/spec.test.ts` fails on a gateway route or error code the OpenAPI document lacks.
- A change that alters what the reference serves or what the remote controller makes of it changes
  the client traces: `pnpm --filter @dudko.dev/agent-protocol traces`, commit the result
  (`tests/client-traces.test.ts` runs the `--check`). Never hand-edit a trace.
- Scenarios are data: matchers only (`src/matchers.ts`), no wording or ids compared; the model is
  scripted by the request's shape (stage, tool results, JSON mode), never by call count.
- Imports with `.ts` extensions; Node's type stripping, no build. pnpm does not hoist: declare what
  you import.

## Tests

`tests/*.test.ts` (`test`, needs the agent, agent-web, agent-web-ui and swarm-shared built - nx
does it): `spec` (documents vs the gateway's code), `traffic` (every scenario in process, every
answer and frame validated, two mutation checks), `conformance` (the runner over a socket against
the reference; a forgetful and a careless gateway fail), `client-traces` (up to date),
`core-conformance` (both cores' harnesses pass; a broken harness fails), `reducer-traces` (up to
date: `pnpm --filter @dudko.dev/agent-protocol traces:reducer`; never hand-edit one).

```bash
pnpm nx run-many -t typecheck format:check test -p @dudko.dev/agent-protocol
```
