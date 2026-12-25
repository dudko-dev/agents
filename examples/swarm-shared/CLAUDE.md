# CLAUDE.md

> The workspace project `swarm-shared` at `examples/swarm-shared`. The root `CLAUDE.md` has the
> workspace commands and the shared rules; `examples/swarm/CLAUDE.md` has the swarm's (its README is
> the user's guide: the architecture, the API, the semantics). This file is about this package only.

## What it is

The platform-independent part of the agent swarm: what every platform's swarm (Temporal + Postgres
in `examples/swarm`, Cloudflare in `examples/swarm-cloudflare`, Google Cloud in
`examples/swarm-gcp`, AWS in `examples/swarm-aws`) shares so that they expose the SAME HTTP API
with the same session semantics. **Private, never published** (not in
`.github/scripts/release-plan.mjs`; keep it out). No version bumps, no CHANGELOG.

- `./workflow` - what a workflow may import: the session's logic as plain functions over plain data
  (`session-state.ts`), a child's wait for a person (`child-state.ts`), the pipeline workflow's
  logic (`pipeline-state.ts`), the Orchestrator mode's (`orchestrator-state.ts`: the approval
  decision for a graph edit - a widening or tainted one applied under `autopilot` only -, the
  graph's child input, its outcome as the turn's, the pause as the editor's activity is given it,
  the edits and untrusted tools counted; every guard mutation-checked), the answer checks per kind (`answers.ts`), the ids and stream keys
  (`session-ids.ts`), the shapes (`session-types.ts`), and `action-record-shared.ts` - a COPY of
  the core's `neutralizeActionRecords` (the reducer builds the turn's user content in the history
  with it; `tests/action-record.test.ts` holds it to the core's).
- `.` - all of that, plus the event cursor (`cursor.ts`), the HTTP API as a fetch-style handler
  (`gateway.ts`: `createGatewayHandler(deps) -> { fetch(request): Promise<Response>, closeStreams }`),
  its plumbing (`http.ts`: bodies, the bearer check, CORS), the visitors' credentials and rate
  limits (`visitor.ts`: the token format, the anonymous cookie, `IRateLimiter`), what it needs
  from a platform (`platform.ts`: `ISessionBackend`, `IEventFeed`, the row types, the errors a backend throws),
  a turn worker's side of steering (`steering.ts`: `createSteering` - reads the turn's steering
  list, sends to the run's control, tags the core's events, counts what was delivered) and
  the JSON logger (`log.ts`), and the Orchestrator mode's worker-side rules (`orchestrator-host.ts`:
  what a node may be and the agent it runs as, the plan recorded as version 1, a pause's edit
  decided and recorded, a visit checked against the record, SESSION_MODE=auto's turn mode chosen
  once and recorded (`chooseTurnMode`, `tests/turn-mode.test.ts`) - every platform's activities / steps
  call them with their own store; a security boundary: every guard has a test in
  `tests/orchestrator-host.test.ts` and a mutation check). `index.ts` and `workflow.ts` are exports
  only.

## Rules

- **No platform in here.** No `node:*`, no `process` / `Buffer`, no dependency at runtime (the
  `@dudko.dev/agent` imports are types only): Web-standard APIs - `Request`, `Response`, `Headers`,
  `ReadableStream`, `TextEncoder` / `TextDecoder`, `crypto` (`randomUUID`, `subtle`),
  `AbortController`. The build compiles against the WebWorker lib without Node's types, so a Node API
  in `src` fails `build`; `tests/package.test.ts` checks the built files import nothing but each
  other.
- **`./workflow` is deterministic.** Its modules import only each other (and types): no clock (the
  caller passes `now`), no randomness, no I/O. The swarm's Temporal bundle takes them
  (`examples/swarm/tests/bundle.test.ts`: none of the HTTP API comes with it), and sessions REPLAY on
  them: a change that alters what a running session does (the commands it makes, their order, the
  markers) is a replay break - see `examples/swarm/CLAUDE.md` (`patched()`, the recorded histories in
  `examples/swarm/tests/fixtures`). Run the swarm's `tests/replay.test.ts` after any change here.
- **Persisted formats never change.** The ids (`workflowIdOf`, `subagentWorkflowIdOf`, ...), the
  stream keys (`<session>/<item>`, `<session>/<item>/<node>/<visit>`), the cursor
  (`<turn>:<attempt>:<seq>`) and the marker seq slots are stored in Postgres and Temporal.
- **The gateway is the security boundary for answers**: every guard of the answer route (the item's
  session, the parent call's session, the recomputed child id - `childOwnerOf` -, the closed item,
  the per-kind check) has a test in `tests/gateway.test.ts` and a mutation check. So do the event
  stream's limits and the client going away.
- **Visitor auth is a security boundary** (`GatewayAuth` `visitor`): the token format (`v1`,
  HMAC-SHA256, constant time, skew and maximum lifetime) and the cookie's (`v1a`) are persisted by
  websites - never change them, add a version. A visitor reaches only sessions whose
  `ISessionBackend.ownerOf` is that visitor, checked first on every route that names a session; a
  refusal is the same 404 as a missing session (no oracle). CORS with credentials matches exact
  origins only. A visitor answers only the parked kinds `answerKinds` lists (none by default); a
  token in `?access_token=` only when session-bound and expiring within `QUERY_TOKEN_MAX_SECONDS`;
  a visitor's `thinking` is taken off the body unless `allowThinking` (cost);
  the cookie's name keeps `__Host-` unless explicitly waived; the visitors' writes go through the
  user, address (IPv4-mapped unwrapped), network (/48) and all-visitors buckets, and a limiter
  error refuses. A 503 or `/readyz` never carries a backend's error text (the log does). Every
  guard has a test in `tests/visitor.test.ts` and a mutation check.
- **The admission hook** (`IGatewayDeps.admit`): a platform's own check of a write (create,
  message, answer) runs AFTER the credential, the session's owner and the caller's own buckets
  (visitor, address, network) - never before (a request they refuse must spend nothing of it) - and
  BEFORE the buckets every visitor shares (`all:minute`, `all:day`: never spent by a request it
  refuses) and the backend; the body is not read yet. A thrown `HttpError` is its answer; any other
  error a 503 that names nothing (`unavailableOn`). The function it may return is called when a
  shared bucket then refuses, to give its count back. `tests/visitor.test.ts` ("admit: ...",
  "rate: ...") pins the order, both refusals and the give-back.
- **A message's page context** (`contextOf`, `IApiConfig.contextKeys` / `contextMaxChars`,
  `IGatewayDeps.checkContext`): untrusted - not an object is `400 invalid_context`; only the
  operator's keys (none = ignored); cleaned and capped by `src/page-context-shared.ts`, a COPY of
  the cores' file (`tests/page-context.test.ts` compares it with `packages/agent`'s); the
  platform's check sees only allowed keys, narrows and never widens (its result is cleaned again),
  its throw drops the context, never the message. `takeTurn` gives the turn the LATEST context
  of its batch (`ITurnInput.context`); every port passes it to `agent.run({ context })`. Every
  guard has a test there and a mutation check.
- **Extra CORS headers** (`IGatewayDeps.corsAllowHeaders`): request headers a platform's own checks
  read (e.g. `admit`'s captcha token) are added to the PREFLIGHT's `access-control-allow-headers`
  only, after the API's own (`authorization`, `content-type`, `last-event-id`); nothing more by
  default. They widen nothing else: the origin still has to be listed (exactly, with credentials),
  a foreign origin gets no CORS headers at all. Lowercase header names only - anything else throws
  when the handler is created. `tests/visitor.test.ts` pins all three (mutation-checked).
- **The protocol's version** (`http.ts` `PROTOCOL_VERSION` / `PROTOCOL_VERSION_HEADER`, the
  contract's `packages/agent-protocol`): every answer of the handler but a CORS preflight carries
  `agent-protocol-version`, CORS exposes it, GET /sessions/:id adds `protocolVersion`. A breaking
  change to the wire is a new major there AND here (`tests/gateway.test.ts`, the contract's
  `tests/spec.test.ts` compare them).
- **An answer before its item is on record** (`gateway.ts` `early`): the turn's event naming an
  item reaches the stream before the platform records the park, so the answer route does not 404
  an item it has no row for while the session's turn RUNS - it is held for the session
  (`backend.answer`; every platform's single writer keeps it, `acceptAnswer` 'early', and checks it
  against the real item at the park: a wrong kind or a child's item is dropped there), its kind by
  its shape (`answerKindOf`), the visitors' kinds and the per-kind check as for a recorded item,
  202 `held: true`; while the turn is parked on a request not yet recorded, that request's kind.
  Anything else stays 404. Guards in `tests/gateway.test.ts` / `tests/visitor.test.ts`
  (mutation-checked).
- The handler never rejects: every failure is an answer (a 500 says only `internal error`, the log
  has the rest). An event stream ends on the body's `cancel` (the client is gone), the request's
  `signal`, or `closeStreams()`; a frame waits until the reader took the one before it
  (backpressure).
- **Steering a running turn** (`"steer": true` on the messages route; `session-state.ts`
  `acceptMessage` / `steeringFor` / `settleSteering` in `finishTurn`; `steering.ts`): a steered
  message is marked with the turn that runs when it is ACCEPTED (never one being stopped, and a
  `steerTurn` from outside is never trusted); a worker reads its turn's list read-only and gets
  nothing once that turn does not run; it sends from what the resumed run already has (its
  snapshot's `userUpdates` count), never one id twice, and reports the ids its run delivered
  (`steeredIds`; a count, `steered`, only when it could not name them); the turn keeps those (and
  what it had before a park) on EVERY outcome - a stop included (`acceptStop` keeps the running
  turn's steered entries until `finishTurn`), the rest become ordinary messages in place (order
  kept) or, for a stopped turn, are dropped. The history's user content is the reducer's
  (`turnUserContent`: its own texts, neutralized), never a worker's. Delivered once, never lost,
  order kept, a stale turn never receives: each has a test in `tests/steering-state.test.ts` /
  `tests/steering.test.ts` (and the route's checks in `tests/gateway.test.ts`) and a mutation
  check. Every port wires it (the platforms' CLAUDE.md say how); `IGatewayDeps.steer: false`
  refuses it (`400 steer_not_allowed`); `POST /sessions` refuses it (`400 steer_not_here`).
  A read is bounded (`STEER_READ_TIMEOUT_MS`) and `stop()` waits for nothing: a hung platform read
  never holds a run's start or a turn's end. The message route answers what the session decided
  when `ISessionBackend.message` returns it (`'queued'` -> `steer: false`); a backend that only
  signals returns nothing (`steer: true`, what was asked).
- Imports with `.ts` extensions; `build` (tsc, `rewriteRelativeImportExtensions`) emits `.js`.

## Packaging

The swarm runs its own sources with Node's type stripping, which Node refuses under `node_modules`;
the image's `pnpm deploy` COPIES this package into `node_modules`. So it ships built JS: `build` is
`tsc -p tsconfig.build.json` -> `dist` (ESM, `.d.ts`, maps), one file per module; `exports` point at
`dist`. tsc rather than a bundler: no new tool, the emitted code is the source minus its types, file
for file, and `./workflow` stays a set of modules of their own. nx builds it before anything that
depends on it (`dependsOn: ^build`); its own tests read `src` (type stripping, the real path is
outside `node_modules`) and, for `tests/package.test.ts`, `dist`.

## Tests

`tests/*.test.ts` (`test`): nothing external, no sockets - the session logic, a child's wait, the
pipeline logic with the engine driven as a workflow drives it, the answers, the cursor, the handler
driven with `new Request(...)` (routing, auth, CORS, bodies, error mapping, answers and a child's
item, the listings, the stream: replay, cursor, live, keep-alive, the cap, backpressure, the client
going away, shutdown), and what the package ships. A platform's own tests (sockets, its services)
live with the platform: the swarm's `tests/gateway.test.ts` runs this handler behind its `node:http`
adapter.

```bash
pnpm nx run-many -t typecheck format:check build test -p swarm-shared,swarm
```
