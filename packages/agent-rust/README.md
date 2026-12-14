# dudko-agent (Rust)

A **plan → execute → replan → synthesize** LLM agent as a Rust crate (`dudko-agent`, the library
`dudko_agent`): async on tokio, no `unsafe`. It is the port of the agents' core - the same
configuration fields, the same event names and shapes (an event serialized with serde is exactly
the JSON object of [`agent-protocol`'s `events.schema.json`](../agent-protocol/spec/events.schema.json)),
the same prompts word for word and the same decisions as [`@dudko.dev/agent-web`](../agent-web)
and its Dart port [`dudko_agent`](../agent-dart). Names are snake_case in Rust and the TypeScript
names on the wire. Bring your own key: every call goes from your process straight to the provider.

Stage 1: the core loop. Not on crates.io yet (`publish = false`).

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
  (core `rust`). 16 of the 21 scenarios pass (the last two: `orchestrator-review-loop`,
  `orchestrator-node-failed`); the other five need MCP, listed below.

## Not yet (later stages)

Nothing of these is in the public API, half-made or as a stub:

- **MCP** (Streamable HTTP in both protocol revisions, legacy HTTP+SSE, OAuth, enterprise
  authorization, elicitation, MCP skills) - conformance scenarios `mcp-tool-call`,
  `mcp-legacy-sse`, `mcp-enterprise`, `mcp-skill-read`, `mcp-legacy-sse-drop`. `mcp_instructions`
  takes text a host got from its own MCP client.
- **Of pipelines and the Orchestrator mode**: the pipeline DOCUMENT format (`format:
  "agent-pipeline"`, `schemaVersion: 1`, with `settings.agent`, `mcpServers`, `skills` and
  `settings.human` - the ui package's `pipeline-format`; the Dart port has none either: a host
  converts a document to the engine's definition), so a graph's MCP servers, skills and human
  nodes (the planner is told there is no person to hand a node to); a node's route by the
  decision model; notes and messages into a running graph (`PipelineControl`, the `message` edit
  trigger never fires); resume of a graph (replay of recorded visits and edits); subagent workers
  and model tiers as a node's worker.
- **The HTTP + SSE gateway** of agent-protocol, persistence (run snapshots, resume, the call
  journal), `RunControl` (a message into a running loop, stopping one helper: the `message.*`
  events exist in `AgentEvent` and are never emitted).
- Model tiers and escalation, the decision model, images and attachments, context editing
  (stale tool results cleared inside a step), static subagents (`createSubagentTool`), skill
  files (`read_skill_file`), a provider registry for hosts (`registerProvider`), provider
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
  cores keep through a clip belong to persistence, which is not ported.
- **A pipeline**: an invalid definition is `Error::Config("Invalid pipeline: ...")`; a `matches`
  pattern is checked by the crate's matcher only (the Dart port also asks its `RegExp`);
  `PipelineResult` is a plain struct, not serializable; `node_resolver` names the registered
  models and tools in sorted order in its "unknown name" error. The engine's event callback gets
  the node tag as a second argument (`NodeTag`) where the other cores set fields on the event.
- **`RunOptions.thinking`** is a level; there is no "false = the provider's default" form.
- **A helper sees the skills as they were when it started**, lessons included, as plain skills;
  it never gets the notebook's tools.

## Develop

```bash
pnpm nx run-many -t rust:format-check rust:licenses rust:check rust:test -p agent-rust
pnpm nx run agent-rust:rust:conformance     # agent-protocol's core scenarios, harness `rust`
```

or `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` in this folder.
The toolchain is pinned in `rust-toolchain.toml`. The tests need no network and no key: a scripted
endpoint on loopback plays the model.

## Licence

MIT. Every dependency is under MIT, Apache-2.0, BSD, ISC, Zlib or Unicode terms
(`tools/check_licenses.py` holds `Cargo.lock` to that in CI).
