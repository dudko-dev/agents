# agent-protocol: design note

Phase 0 of the multi-language work (Go and Rust backends other people embed, Flutter clients, and
ports of the agent core): before a second implementation exists, the first one is written down as
a contract that can FAIL - so the ports are held to it from their first line, and drift in the
Node code shows up as a red test here.

## Decisions

- **Describe what is, not what should be.** The documents follow `examples/swarm-shared`'s gateway
  and the ui package's remote controller as they are. A disagreement is a numbered known gap in the
  README, fixed (if ever) in its own pull request with a protocol version bump if it breaks the wire.
- **Three layers of contract.** The wire (`spec/openapi.yaml` + `spec/events.schema.json`), the
  behaviour over the wire (gateway scenarios: the session semantics, parking, steering, stop,
  cursors), and the behaviour of a core on its own (core scenarios). A Go gateway embedding a Go
  core is held to all three; a Flutter client to the first and the client traces; a Dart core to
  the third.
- **The scenarios are data, the runners are one reference.** JSON files with plain matchers (no
  code in them), so a port can read them in its own test suite instead of shelling out to Node.
  The Node runners exist so that the existing implementations are proven against the same files.
- **The model is scripted by the request's shape, not by call count.** A rule matches the stage
  (from the system prompt's role words), the number of tool results, JSON mode, a word in the user's
  text. A core that makes one call more or less, or plans differently, still gets the right reply;
  wording and ids are never compared.
- **Differences are data too.** Where the two existing cores differ today, a scenario says so in
  `expect.cores.<core>` with a note: a port picks the behaviour it implements, and a change in a core
  that removes a difference fails until the note is updated.
- **Validated from real traffic.** The documents are checked against what swarm-shared's handler
  actually answers (in process, through the reference backend) and against the gateway's own route
  table and error codes, with mutation checks; a new route or code in the gateway fails
  `tests/spec.test.ts` until it is documented.
- **The reference backend is the shared handler on a memory platform**, not a second gateway: the
  same reducer (`session-state.ts`) and handler every swarm platform runs, so what it serves is what
  the swarm serves, minus durability.
- **Versioned from the start.** Everything carries `protocolVersion` `"1"`; the runners refuse a
  scenario of another version. The wire carries it too: the `agent-protocol-version` header on
  every answer (a header, not a route or a field of every body: it costs nothing, a stream has it
  before its first frame, and a client reads it off whatever it happened to call first) and
  `protocolVersion` in the state; a client refuses a MAJOR it does not know, and takes a server
  without the header as `1` (the gateways before it).
