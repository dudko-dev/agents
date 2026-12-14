# dudko-agent (Rust)

A **plan → execute → replan → synthesize** LLM agent as a Rust crate (`dudko-agent`, the library
`dudko_agent`): async on tokio, no `unsafe`. It is the port of the agents' core - the same
configuration fields, the same event names and shapes (an event serialized with serde is exactly
the JSON object of [`agent-protocol`'s `events.schema.json`](../agent-protocol/spec/events.schema.json)),
the same prompts word for word and the same decisions as [`@dudko.dev/agent-web`](../agent-web)
and its Dart port [`dudko_agent`](../agent-dart). Names are snake_case in Rust and the TypeScript
names on the wire. Bring your own key: every call goes from your process straight to the provider.

Stage 1 is the core loop, stage 2 the MCP client, the pipeline engine and the Orchestrator mode.
Not on crates.io yet (`publish = false`).

## Use

```rust,no_run
use dudko_agent::tools::approval::{ToolApprovalConfig, ToolApprovalDecision, ToolApprovalMode};
use dudko_agent::{
    AgentConfig, EventEnvelope, MapCredentialStore, ProviderModelSpec, RunOptions, create_agent,
    define_tool,
};
use serde_json::json;
use std::sync::Arc;

# async fn demo() -> dudko_agent::Result<()> {
// 'openai' | 'anthropic' | 'google' | 'xai' | 'deepseek' | 'openai-compatible' (with a base_url)
let spec = ProviderModelSpec::new("anthropic", "claude-haiku-4-5").credential_ref("anthropic");
let mut config = AgentConfig::new(spec);
// The key is read from `credentials` when a call is made, never kept in the config.
let key = std::env::var("ANTHROPIC_API_KEY").unwrap_or_default();
config.credentials = Some(Arc::new(MapCredentialStore([("anthropic".to_string(), key)].into())));
config.tools.insert(
    "lookup".into(),
    define_tool(
        "Look up an order by id.",
        json!({"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}),
        |input, _ctx| async move { Ok(json!({"id": input["id"], "status": "shipped"})) },
    )
    .read_only(true),
);
config.tool_approval = Some(ToolApprovalConfig {
    mode: ToolApprovalMode::AskWrites,
    on_request: Some(Arc::new(|request, _cancel| {
        Box::pin(async move {
            println!("allow {}?", request.tool_name);
            Ok(ToolApprovalDecision::allow())
        })
    })),
    ..Default::default()
});

let agent = create_agent(config).await?;
let result = agent
    .run(
        "Where is order 42?",
        RunOptions {
            on_event: Some(Arc::new(|e: &EventEnvelope| {
                println!("{}", serde_json::to_string(e).unwrap())
            })),
            ..Default::default()
        },
    )
    .await?;
println!("{}", result.final_text);
# Ok(())
# }
```

`run` streams typed events - `run.start`, `plan.created`, `step.start`, `step.tool-call`,
`step.tool-result`, `replan.decision`, `final.text-delta`, `final`, `usage`, `error`, ... - each a
variant of `AgentEvent` inside an `EventEnvelope` that numbers it (`seq` from 1, `attempt`).
`RunOptions.cancel` takes a `tokio_util` `CancellationToken`: cancel it and the run ends with
`stopped` (`RunResult.stopped`). A tool that fails does not end a run: the model reads the
failure, the step is reported as blocked and the replanner decides what is next.

## What is in it

- **The loop**: triage (`planning: Auto`), the planner, the executor's tool loop, the replanner
  (`replan`, `replan_after`, `max_revisions`), the synthesizer (`synthesize: On | Off | Auto`),
  the budgets (`max_iterations`, `max_steps_per_task`, `max_plan_steps`, `max_tool_calls`,
  `chat_timeout_ms`), the token limits (`limits`: total / input / output / reasoning, `per_call`)
  with `budget.exceeded`, the per-call output caps and their notices.
- **Providers over plain HTTP** (`reqwest`, rustls with the system's roots): OpenAI-compatible
  Chat Completions (`openai`, `xai`, `deepseek`, `openai-compatible`), Anthropic Messages, Google
  Gemini - streaming, tool calls, structured output, thinking (a level mapped per model: the
  copies of the AI SDK's tables the Dart port carries), 408 / 409 / 429 / 5xx and network
  failures sent again (`Retry-After` honoured), a stop that ends a call at once. The seam is the
  `LanguageModel` trait: `ModelRef::Model(Arc<dyn LanguageModel>)` takes a host's own model.
- **Tools**: `define_tool` with a JSON Schema (inputs checked against it, unknown keys of a closed
  schema dropped), native function calling, and the prompted fallback with the JSON salvage
  parser for models without it (`tool_mode`); `tool_selection_strategy` with `find_tools`.
- **A person in the loop**: the consent gate (`tool_approval`: `Autopilot`, `AskWrites`, `AskAll`,
  `ReadOnly`, rules with globs, "always allow", a time limit) and `ask_user` (a checked question,
  a checked answer, a cap per run). Waiting for a person does not count against a step's time.
- **Memory**: `ContextStore` (`MemoryStore`), compaction of the history and of a long run's trace
  (`compaction`, `context.compacted`).
- **Helpers**: `subagents` (the `spawn_subagent` tool: a helper on the run's models with a subset
  of its tools, a share of its budgets, its consent state and its call count; its events arrive
  as `subagent.event`).
- **Skills and lessons**: `skills` (`load_skill`) and `learning` (`save_skill` / `forget_skill`
  behind the gate, a secret scan, caps, a `SkillStore`).
- **MCP** (`dudko_agent::mcp`, see [MCP](#mcp) below): `connect_mcp_http` mounts the tools of
  remote MCP servers - Streamable HTTP in both protocol revisions, the legacy HTTP+SSE transport,
  OAuth 2.1, enterprise-managed authorization, MCP skills, elicitation (a server's question to
  the person in the middle of a tool call).
- **Run persistence** (`AgentConfig.persistence`: a host's `RunPersistence`, `MemoryRunStore`
  here): a `RunSnapshot` at the start, after every step and at the end
  (`on_run_start` / `on_step_complete` / `on_run_complete`), and
  `RunOptions.resume_from_run_id` to continue a stopped or failed run from its last checkpoint -
  the planner does not run again, a finished step is not repeated, the events carry the next
  `attempt` and `run.start` says `resumed: { completedSteps, remainingSteps }`.
  `RunOptions.run_id` names a fresh run. See [Persistence and RunControl](#persistence-and-runcontrol).
- **`RunControl`** (`RunOptions.control`, `create_run_control()`): `send(text)` puts a message
  into the running loop (`message.queued`, then `message.delivered` at the next `round` of the
  tool loop, `step` boundary or before the `final` answer; the replanner weighs it -
  `replan.decision` with `byUser` / `cause: "user-message"`), `pending()`, `subagents()` and
  `stop_subagent(id)` (that helper stops, the run goes on). What came too late is in
  `RunResult.undelivered`.
- **The pipeline engine** (`pipeline`): a graph of agents as data - the engine's definition
  (`version: 1`: `nodes`, `edges` with `when` of kind `always` / `contains` / `matches` / `route` /
  `otherwise`, `entry`, `join: all | any`, `maxNodeVisits`, `maxRuns`, `onLimit`), checked by
  `validate_pipeline` with the other cores' messages and limits (`PipelineLimits`; a `matches`
  pattern runs on the crate's own linear-time matcher, never on a backtracking engine), run by
  `run_pipeline_graph` (waves, routing, loops under their caps, a failed node, skipped nodes with
  the reason, a stop) or as agents by `create_pipeline` + `node_resolver` (each node an agent
  with its own models and tools by name; a `route` edge picked by a structured call). The
  `pipeline.*` events; a node's own events carry `nodeId` / `visit` on the envelope.
- **The Orchestrator mode** (`mode: AgentMode::Orchestrator | Auto`, `orchestrator`:
  `max_nodes`, `max_total_nodes`, `max_edits`, `max_node_visits`, `max_runs`, `max_concurrent`,
  `node_budget_share`, `default_tools`, `node_planning`, `revise_on`): the planner lays the
  request out as a graph (`orchestrator.graph`, or `orchestrator.fallback` and the plain loop),
  the engine runs it with each node a helper (`subagent.*` events, a share of the run's budgets,
  a subset of its tools, its consent state), a reviewer's last pass goes on, the graph is edited
  between waves or after a failure (`orchestrator.edit`; an edit that widens what the run may do
  asks the person first), and a failed graph is told to the synthesizer. `RunOptions.mode`
  picks the mode for one run and `RunOptions.thinking` its thinking level (all seven levels;
  nodes and spawned helpers inherit it).
- `src/bin/conformance_harness.rs`: the harness of agent-protocol's core conformance scenarios
  (core `rust`). All 21 scenarios pass.

## MCP

```rust,no_run
# async fn demo() -> dudko_agent::Result<()> {
use dudko_agent::mcp::{ConnectMcpOptions, McpHttpServerConfig, connect_mcp_http};
use indexmap::IndexMap;

let mcp = connect_mcp_http(
    IndexMap::from([("docs".to_string(), McpHttpServerConfig::new("https://mcp.example/mcp"))]),
    ConnectMcpOptions::default(),
)
.await;
for server in mcp.results() {
    println!("{}: connected {} {:?}", server.name, server.connected, server.error);
}
let tools = mcp.tools(); // `docs__<tool>`: put them into `AgentConfig.tools`
// ... run the agent ...
mcp.close().await;
# Ok(())
# }
```

A server that fails does not fail the others: `results()` says which connected, why one did not,
and whether it needs an authorization. What `McpHttpServerConfig` takes (the cores' fields):

- `protocol`: `Legacy` (2025-11-25 and older, the default), `Modern` (2026-07-28: stateless, one
  request per call, `server/discover`) or `Auto` (the newest the server answers).
- `transport`: `StreamableHttp` (the default) or `Sse` - the legacy HTTP+SSE transport, whose
  dropped stream is reconnected (`reconnection`: the delays and `max_retries`). A call in flight
  when the stream drops fails and is **never sent again** (a tool call may not be safe to
  repeat); a call made while reconnecting waits up to the connect timeout; after the retries the
  server is down until the host connects again.
- `headers` or `get_headers` (made at connect time; never both), `connect_timeout_ms`,
  `request_timeout_ms`.
- `auth`: `McpAuth::OAuth(provider)` - OAuth 2.1 with discovery (RFC 9728 / 8414), dynamic client
  registration or a client ID metadata document, PKCE (S256), a single-use `state`, the `iss`
  check (RFC 9207), the resource indicator (RFC 8707) and refresh. The host opens the browser
  (`McpOAuthProviderOptions.on_redirect`) and hands the callback back (`finish_mcp_oauth`); tokens
  live in the host's `McpOAuthStorage` (`MemoryOAuthStorage` here: persistence is a later
  stage), under a namespace bound to the server's origin, path and query. Or
  `McpAuth::Enterprise(provider)` - enterprise-managed authorization (ID-JAG): the host's
  `get_id_token`, the IdP's token exchange, the JWT-bearer grant at the MCP authorization
  server, each hop with a client secret or a `private_key_jwt` assertion signed by the host's
  `EnterpriseAssertionSigner` (the crate never holds a private key).
- `skills`: the server's skills (the `io.modelcontextprotocol/skills` extension, 2026-07-28
  only) listed into the agent's skills as `<server>/<skill>`. A skill's `SKILL.md` is read only
  when the model loads it, verified against the listing (size, SHA-256 digest, frontmatter), and
  enters the context only after the person allowed it through `tool_approval.on_request` (the
  request carries `skill`, with the very text) - `consent`: `OncePerSkill` (the default), `Ask`
  (every run) or `Never` (a server the host vetted); `AgentConfig.mcp_skills` sets the agent's
  default. Its files are read with `read_skill_file`, by a path its entry lists. While a run
  acts on an MCP skill, a tool marked `code_execution(true)` is asked every time, whatever the
  mode says.

- `ConnectMcpOptions.on_elicitation` (for all the servers of the connection): a server may ask
  the person for input in the middle of a tool call - a form (a flat object of strings, numbers,
  booleans and selects) or, with `elicitation.url`, a link to open. Both revisions: an
  `elicitation/create` request on 2025, an `input_required` result answered and sent again on
  2026-07-28. The handler gets an `McpElicitationRequest` and a token cancelled when the answer
  is no longer wanted, and returns `Accept(values)`, `Decline` or `Cancel`. The capability is
  declared ONLY with a handler (`{ form }`, plus `url` when asked for); without one a server
  cannot ask and a call that needs to fails. `elicitation` (`McpElicitationOptions`):
  `timeout_ms` (default 300 000; 0 = none), `max_per_tool_call` (5), `max_per_run` (20), `url`,
  `subagents` (a helper's call may ask; off by default). The run's events are
  `mcp.elicitation-requested` and `mcp.elicitation-answered` - the latter with the NAMES of the
  answered fields, never the values, which go only to the server that asked. A link is checked
  (https, or http on a loopback host; no credentials; nothing invisible) and handed to the host:
  this crate never opens or fetches it. A decline or a cancel is the person's answer and the
  tool's result; an answer made automatically (a cap, the time limit, a form that cannot be
  shown, an answer that does not fit the form) fails the call, saying why. While a person is
  asked, the step's time and the call's own 60-second clock stand still.

Tools are mounted as `server__tool` (sanitized; `_2` on a clash; a name over 64 characters is
skipped and said), `readOnlyHint` becomes `read_only`, `tools/list` is followed through its pages
(at most 100, a repeated cursor ends it), a `list_changed` notice calls
`ConnectMcpOptions.on_tools_changed` and `ConnectedMcp::refresh_server` lists again. A server's
`instructions` reach the planner and the executor as quoted data (`AgentConfig.mcp_instructions`:
`None` renders them from the tools, `Some("")` turns them off).

The guards (each with a test in `tests/mcp*.rs` and a mutation check): no redirect is ever
followed (a request carries a token, a code, a verifier or a credential); OAuth and enterprise
endpoints are https, a loopback host aside; a token is stored and read only under its server's
namespace; the HTTP+SSE `endpoint` must be on the stream's own origin; a message past the bound
(16 MB) is refused; every request and every connect has a deadline; an IdP answer that is not an
ID-JAG sends nothing to the authorization server; the grant's audience and resource come only
from checked discovery; secrets are redacted from errors and logs; only the access token is
stored; elicitation: only a flat form reaches a host, a server's text is cleaned and capped, only
what the form asked goes back (checked: types, limits, options, required), the caps per call and
per run, the time limit, a helper's call refused, URL mode only when offered and only a safe
link, events and logs with field names only, a handler's error reported by its kind only, no
capability without a handler.

## Persistence and RunControl

```rust,no_run
# use dudko_agent::{AgentConfig, MemoryRunStore, ProviderModelSpec, RunOptions, create_agent, create_run_control};
# use std::sync::Arc;
# async fn demo() -> dudko_agent::Result<()> {
let mut config = AgentConfig::new(ProviderModelSpec::new("openai", "gpt-5-mini"));
let store = Arc::new(MemoryRunStore::new());
config.persistence = Some(store.clone());
let agent = create_agent(config).await?;

let control = create_run_control();
let first = agent
    .run(
        "Summarise the reports",
        RunOptions {
            run_id: Some("reports-1".into()),
            control: Some(control.clone()),
            ..Default::default()
        },
    )
    .await?;
// While it runs (from another task): control.send("skip the 2023 one");
if first.stopped {
    // Later, in this process or another one with the same store:
    let resumed = agent
        .run(
            "",
            RunOptions {
                resume_from_run_id: Some("reports-1".into()),
                ..Default::default()
            },
        )
        .await?;
    println!("{}", resumed.final_text);
}
# Ok(())
# }
```

A `RunSnapshot`'s JSON (`to_json` / `from_json`) is the other cores' object: a store written by
one core can be read by another. What a store returns is not trusted: a run id is 1-128 letters,
digits, `_` or `-` (it names a record: nothing that could be a path), the snapshot must carry the
id that was asked for, a complete run or one with nothing left is not resumed, and `attempt`
must be a positive integer. A resume's attempt is recorded (`on_run_resume`, by default
`on_step_complete`) BEFORE its first event; when the store cannot record it the resume is
refused and nothing runs. Any other failure of a store is a warning (`on_warning`) and the run
carries on. A helper and a graph's node write no record of their own. The model's messages of
an interrupted step are not kept: a resumed run repeats the step that was in flight, from its
start - a tool that step had already called may be called again.

## Not yet (later stages)

Nothing of these is in the public API, half-made or as a stub:

- **Of MCP**: MCP Apps, an `input_required` request other than an elicitation (sampling,
  roots: the call fails, saying so - as in the other cores), a skill loaded by URI, nested skills, generated
  (`dynamic`) skills and their snapshots, directory reads of a skill, a private JWK given to the
  enterprise provider (a signer only), token persistence (an in-memory store only), a stdio
  transport, `mcp_servers` in the agent's config (a host calls `connect_mcp_http`, as in the
  browser core).
- **Of pipelines and the Orchestrator mode**: the pipeline DOCUMENT format (`format:
  "agent-pipeline"`, `schemaVersion: 1`, with `settings.agent`, `mcpServers`, `skills` and
  `settings.human` - the ui package's `pipeline-format`; the Dart port has none either: a host
  converts a document to the engine's definition), so a graph's MCP servers, skills and human
  nodes (the planner is told there is no person to hand a node to); a node's route by the
  decision model; notes and messages into a running graph (`PipelineControl`, the `message` edit
  trigger never fires); resume of a graph (replay of recorded visits and edits); subagent workers
  and model tiers as a node's worker.
- **The HTTP + SSE gateway** of agent-protocol. Of persistence: the call journal (a tool call
  of an interrupted step answered from its record instead of made again), the run lease and
  shared limits of a scaled-out deployment, a resumed turn's marks in memory, and the resume of
  an Orchestrator-mode run (this crate writes no `orchestrator` part into a snapshot and refuses
  to resume a snapshot that has one). Of `RunControl`: a message into a running graph.
- Model tiers and escalation, the decision model, images and attachments, context editing
  (stale tool results cleared inside a step), static subagents (`createSubagentTool`), files of
  a host's own skill (`read_skill_file` reads an MCP skill's), a provider registry for hosts (`registerProvider`), provider
  options passed through, a logger (there is `on_warning`).
- A tool that fetches URLs or runs code: the crate ships none, so it has no egress guard to get
  wrong. On-device models, any UI, crates.io.

## Where the Rust port differs

- **A tool reaches its run through its context**, not through ambient state: `execute` gets a
  `ToolCallContext` with `run: Option<Arc<ToolRun>>` (the run's id, the current step, `emit`,
  `add_usage`, the cancel token). There is no AsyncLocalStorage / Zone in Rust.
- **Cancellation** is a `CancellationToken` (`RunOptions.cancel`, `ToolCallContext.cancel`, the
  handlers' second argument), not an AbortSignal.
- **Errors** are one enum (`Error`) whose `name()` gives the TypeScript error's name where the
  wire carries one.
- **Schemas are JSON Schema values** (`serde_json::Value`), as in the Dart port: there is no zod.
- **A custom provider** is the host's own `LanguageModel` given as `ModelRef::Model`.
- **Optional config fields are `Option`s**; enums replace the TypeScript unions of strings and
  booleans (`Planning::Auto` for `planning: 'auto'`, `Synthesize`, `ToolSelectionStrategy`,
  `ToolApprovalMode`); their wire names are unchanged.
- **The history clip is a plain clip**: the runner's marks on stored turns that the TypeScript
  cores keep through a clip (an interrupted turn in memory) are not ported.
- **Persistence is a trait** (`RunPersistence`) whose `load_run` is required and whose
  `on_run_resume` defaults to `on_step_complete`: the other cores' "resumeFromRunId requires
  persistence.loadRun" arises here only with no persistence at all, and their warning for a
  store with neither resume hook does not exist. `RunOptions.run_id` is checked (1-128 of
  `[A-Za-z0-9_-]`) on every run that gives one, with or without a store. `RunSnapshot`'s
  `attachments` and `escalations` are kept for the wire and never set (images and tiers are not
  ported). `SubagentInfo` has no `profile` (static subagents are not ported).
- **Elicitation's settings cannot be wrong**: `McpElicitationOptions` takes `Option<NonZeroU32>`
  caps and a `u64` time limit, so the other cores' configuration errors have nothing to refuse
  and `connect_mcp_http` stays infallible; the handler returns an enum, so "the handler returned
  no accept, decline or cancel" cannot happen. A handler's `Err` is reported by `Error::name()`
  only. A question dropped because its step's time ran out is reported `aborted` (a
  `CancellationToken` carries no reason, so the `step-timeout` reason is never produced). The
  `date` / `date-time` formats of an answer are checked by this crate's own small parser.
- **A pipeline**: an invalid definition is `Error::Config("Invalid pipeline: ...")`; a `matches`
  pattern is checked by the crate's matcher only (the Dart port also asks its `RegExp`);
  `PipelineResult` is a plain struct, not serializable; `node_resolver` names the registered
  models and tools in sorted order in its "unknown name" error. The engine's event callback gets
  the node tag as a second argument (`NodeTag`) where the other cores set fields on the event.
- **`RunOptions.thinking`** is a level; there is no "false = the provider's default" form.
- **A helper sees the skills as they were when it started**, lessons included, as plain skills;
  it never gets the notebook's tools.
- **MCP is hand-written** on `reqwest`, as in the Dart port: no MCP SDK crate. The 2026-07-28
  negotiation, the bounds and every authorization guard are this crate's own code and tests; an
  SDK would have brought its own HTTP stack, redirect policy and OAuth flow to audit instead.
- **`ConnectedMcp::tools()` is a snapshot**: after `refresh_server` call it again (the other
  cores change the map they returned in place). `mcp_instructions` is an `Option<String>`, not
  a boolean or a string.
- **One consent question at a time per run**: a second MCP skill asked about while a person
  decides waits for that answer (the other cores hold one pending question per skill).
- **Enterprise assertions are signed by a host's `EnterpriseAssertionSigner`**; the other cores
  also take a private JWK and sign with WebCrypto.
- **The MCP client's HTTP client is the crate's own** (`mcp_http_client`: no redirects, rustls);
  a host cannot pass its own `fetch`.

## Develop

```bash
pnpm nx run-many -t rust:format-check rust:licenses rust:check rust:test -p agent-rust
pnpm nx run agent-rust:rust:conformance     # agent-protocol's core scenarios, harness `rust`
```

or `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` in this folder.
The toolchain is pinned in `rust-toolchain.toml`. The tests need no network and no key: a scripted
endpoint on loopback plays the model, and the MCP tests start `packages/test-servers` (the MCP
server, the authorization server and the enterprise IdP the other cores are tested against) with
Node through `tests/helpers/*.ts`, on loopback.

## Licence

MIT. Every dependency is under MIT, Apache-2.0, BSD, ISC, Zlib or Unicode terms
(`tools/check_licenses.py` holds `Cargo.lock` to that in CI).
