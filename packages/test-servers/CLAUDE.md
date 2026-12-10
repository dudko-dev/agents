# @dudko.dev/test-servers — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `packages/test-servers`. The root `CLAUDE.md` has the
> workspace commands (pnpm + nx) and the rules shared by all packages; this file is about this
> package only.

The servers the other packages' tests run against: a test enterprise identity provider, a test MCP
authorization server and a test MCP server. Real sockets, real signatures, the MCP SDK's own server
implementations (1.x for the 2025 revisions, 2.x for 2026-07-28). `"private": true` — **never
published**, never a runtime dependency of anything.

## Principles

- **For tests only, loopback only.** `listen` (`src/http.ts`) refuses every host but `127.0.0.1` and
  `::1`, and the CLI refuses the same before it starts anything. That guard is a security boundary:
  these servers issue tokens freely and have switches that make them lie. A change to it needs a
  test (`tests/cors-loopback.test.ts`, `tests/cli.test.ts`) and a mutation check. Never add a way
  around it ("just for CI", a `0.0.0.0` flag, `localhost`).
- **No secrets, ever.** Keys and client secrets are generated at start-up and die with the
  process. Nothing is read from the environment or from disk; no fixture holds a key.
- **A server here must be a faithful peer, strict where the specification is.** A check a real
  server would make stays in (signature, `typ`, `iss`, `aud`, `exp`, `jti` replay, the client the
  grant was issued to). A test that passes against a lax server proves nothing.
- **Misbehaviour is a switch, off by default, one thing at a time** (`idp.misbehave`, `as.faults`,
  `assertionProfile`, ...). A new one goes in the README table and gets its own test.
- **The default MCP wire does not move.** `protocol: 'legacy'` is what `packages/agent`,
  `packages/agent-web` and the React e2e connect to with the 1.x client, and it stays on the 1.x
  SDK: the 2.x SDK answers a 2025 client differently (schema dialect, `execution`, error shapes,
  405 on GET). `tests/mcp-protocol.test.ts` pins the bytes of `initialize` and `tools/list`. A new
  tool, option or switch is off by default and must not show in that wire.
- **No build.** Source is TypeScript run by Node's type stripping, like the Node package's tests:
  `.ts` extensions in relative imports, no enums, no parameter properties, no path aliases.
  `package.json` `exports` points at `src/index.ts`; the packages that use it declare
  `"@dudko.dev/test-servers": "workspace:*"` in `devDependencies` (pnpm does not hoist). It works
  from another package because pnpm's link resolves to the real path, which is outside
  `node_modules` — Node will not strip types inside `node_modules`.

## Layout

- `src/http.ts` — binding (`listen`, `assertLoopbackHost`), CORS (`corsHeaders`, `applyCors`), and
  the plain `node:http` helpers. The CORS header set is the browser package's README ("CORS") and
  `packages/agent-web-react/e2e/servers.ts` plus `Mcp-Method` / `Mcp-Name`, which 2026-07-28
  adds (`CORS_ALLOW_HEADERS_2025` is the list without them). The browser client speaks the modern
  era as a per-server opt-in (`protocol`); its README lists both sets, and
  `packages/agent-web/tests/mcp-protocol-cors.test.ts` plays a browser's preflight against the
  `cors` probe fault. The React e2e servers keep the 2025 list: nothing there connects with
  `protocol` set, and they must get the two headers when something does.
- `src/jwt.ts` — sign / verify (`node:crypto`), `verifyClientAssertion` with its two profiles
  (`'rfc7523bis'`: `aud` = issuer, `typ: client-authentication+jwt`; `'rfc7523'`: `aud` = token
  endpoint, `typ: JWT`), `generateClientKey`, `readClientAuth`, the grant and token-type constants.
- `src/idp-server.ts` — `startLocalIdp`: ID tokens, JWKS, the RFC 8693 token exchange → ID-JAG.
- `src/authorization-server.ts` — `startLocalAuthorizationServer`: metadata, registration, token
  endpoint; with `enterprise`, the `jwt-bearer` grant only (ID-JAG draft, section 4.4.1, in order).
- `src/mcp-server.ts` — `startLocalMcpServer` (tools `echo` / `secret` / `boom`; options add
  `instructions`, the structured tools `report` / `report_mixed`, whose switch is
  `structuredFaults`, and the elicitation tools) and `startLocalMcp`, the pair with its
  authorization server that most tests use. `protocol` picks the era: `legacy` (default) is the
  1.x SDK's stateless streamable-HTTP server, `modern` the 2.x SDK's `createMcpHandler`
  (2026-07-28), `dual` routes between the two with the SDK's `isLegacyRequest`. The tools are
  declared once (`plainTools`) and registered with both SDKs. Probe faults (`protocolFaults`), the
  request log, the tool-list-change trigger and what ends or refuses a `subscriptions/listen`
  stream (`dropListenStreams`, `closeListenStreams` - a fresh handler on the same bus -,
  `listenFaults`) live here, and the HTTP+SSE switches (`sseFaults`: `dropOnCall`, `refuse`;
  `dropSseStreams`, `sseStreams`).
- `src/mcp-app.ts` — the MCP Apps "travel" app (`travelAppHtml`: the extension's JSON-RPC by
  hand, and the hostile probes the React e2e reads - in both of its frames: the opaque one and a
  sandbox page of the app's own origin, which the `parent-*` probes and the two "frame" buttons use
  from inside) and its tools' data. `appTools` mounts the
  `flights.*` tools and the `ui://` resources in both eras; `appFaults` breaks the resource.
- `src/mcp-skills.ts` — the skills (`skills`, the `io.modelcontextprotocol/skills` extension, 2026-07-28
  only): the honest ones, one never listed but served by `skills/get` (`SKILL_URIS.unlisted`), the
  misbehaving ones `skillFaults` adds (and `nested`, `emptyListing`), `addSkill` (`listed: false`:
  by `skills/get` only), the `skills/get` log (`skillGets`), and a `SkillSource`
  for the 2.x SDK's `SkillsExtension` (attached to every modern server the handler builds). The
  `nameMismatch` listing is answered by hand in `mcp-server.ts`: the SDK drops such an entry.
  With `skillDirectoryRead` the source also has `readDirectory` (written here: the direct
  children of a directory of the served files, `inode/directory` for subdirectories, `undefined` =
  the SDK's -32602, `pageSize` paging), which is what makes the SDK declare `directoryRead: true`
  and route `resources/directory/read`; its log is `skillDirectoryReads`, its faults
  `directoryExtra` / `directoryOmit` / `directoryError`. Without the option the source has no
  `readDirectory`: the capability and the wire stay what they were. The generated skills
  (`"resources": "dynamic"`) are served as files so a client can walk and read them whole:
  `dynamic` (`generated`, a small tree), `dynamicChanging` (`changing`: its text is made anew on
  every read, `read <n>`), `dynamicOversize` (`sprawl`, 513 files); without `skillDirectoryRead`
  a client finds their SKILL.md alone (the no-`directoryRead` case is that, not a fault).
- `src/mcp-elicitation.ts` — the `elicit_*` tools as step functions (ask or finish), the signed
  `requestState`, the URL-mode pages and `elicitationFaults`. It knows no transport: the modern
  driver (an `input_required` result) and the legacy one (real `elicitation/create` requests on the
  call's stream) are in `mcp-server.ts`.
- `src/cli.ts` — `parseCliArgs`, `startFromCli`, and the entry that prints one JSON line.
- `src/index.ts` — exports only.
- `tests/` — `node:test` suites, one per server, plus CORS / loopback and the CLI (which is also
  spawned as a process). `tests/helpers.ts` signs assertions by hand, so the servers are checked
  against something other than the providers they are later used to test. For the same reason
  `tests/mcp-protocol.test.ts` and `tests/mcp-elicitation.test.ts` speak MCP with `fetch` and
  hand-built JSON-RPC (`tests/mcp-wire.ts`) and assert the wire: status codes, headers, error
  codes, result shapes. A new behaviour of the MCP server is tested that way, not only through
  the SDK client.

## Commands

```bash
pnpm nx run-many -t typecheck format:check test -p @dudko.dev/test-servers
```

There is no `build` target. `packages/agent` and `packages/agent-web` import this source in their
tests: after a change here, run their checks too (`pnpm affected`, or `pnpm check`).

## Conventions

- Prettier: no semicolons, single quotes, trailing commas, width 100.
- An option or a switch added to a server is documented in `README.md` in the same change.
- Keep `ILocalMcp` / `ILocalIdp` stable: several suites in other packages read their fields.
- The CLI prints exactly one line on stdout. Anything else goes to stderr.

## Boundaries

- Never remove `"private": true`, add `publishConfig`, or add this directory to
  `.github/scripts/release-plan.mjs` (`DIRS`): that script throws on a private package by design.
- The weekly autoupdate updates this package's dependencies like any other and, because it is
  private, never bumps its version or writes a changelog for it.
