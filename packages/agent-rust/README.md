# dudko-agent (Rust)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/rust/) · [crates.io](https://crates.io/crates/dudko-agent) · [docs.rs](https://docs.rs/dudko-agent) · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent-rust)

A **plan → execute → replan → synthesize** LLM agent as a Rust crate (`dudko-agent`, the library
`dudko_agent`): async on tokio, no `unsafe`. It is the port of the agents' core - the same
configuration fields, the same event names and shapes (an event serialized with serde is exactly
the JSON object of [`agent-protocol`'s `events.schema.json`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/spec/events.schema.json)),
the same prompts word for word and the same decisions as [`@dudko.dev/agent-web`](https://github.com/dudko-dev/agents/tree/main/packages/agent-web)
and its Dart port [`dudko_agent`](https://github.com/dudko-dev/agents/tree/main/packages/agent-dart). Names are snake_case in Rust and the TypeScript
names on the wire. Bring your own key: every call goes from your process straight to the provider.

![How dudko-agent works: the models on the left, over plain HTTP; one run in the middle - plan, execute, replan (back to the next step or a revised plan), synthesize - with typed events streaming out of every stage; tools, memory and keys below; on the right a UI that connects to the crate's agent-protocol gateway over HTTP + SSE](https://raw.githubusercontent.com/dudko-dev/agents/main/packages/agent-rust/docs/architecture.png)

## A chat UI for it

With the cargo feature `gateway` the crate serves
[agent-protocol](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol)'s HTTP +
SSE API ([The HTTP + SSE gateway](#the-http--sse-gateway) below): sessions, messages, tool
consent, questions and the event stream. The project's chat UIs speak it, so any of them can sit
in front of a Rust service, with no key in the client:

- **On a web page**: [`<dd-agent-chat backend="https://your-server.example/agent">`](https://agent.dudko.dev/docs/element/#an-agent-on-a-server-backend)
  on any stack, React's [`useRemoteAgent`](https://agent.dudko.dev/docs/react/#an-agent-on-a-server--useremoteagent),
  or [`@dudko.dev/agent-web-ui`](https://agent.dudko.dev/docs/ui/#an-agent-on-a-server)'s
  remote controller under the [Vue](https://agent.dudko.dev/docs/vue/),
  [Angular](https://agent.dudko.dev/docs/angular/) or [Svelte](https://agent.dudko.dev/docs/svelte/)
  bindings.
- **In a Flutter app** (Android, iOS, macOS, Linux, Windows, the web):
  [`dudko_agent_flutter`](https://agent.dudko.dev/docs/flutter/)'s `RemoteAgentController` with
  the package's chat widgets.

The same loop runs in Node ([`@dudko.dev/agent`](https://agent.dudko.dev/docs/node/)), in a browser
tab ([`@dudko.dev/agent-web`](https://agent.dudko.dev/docs/browser/)) and in Dart and Flutter
([`dudko_agent`](https://agent.dudko.dev/docs/dart/)) - the same configuration, events and
prompts. To see the chat against an agent on a server, the support chat of
[agent.dudko.dev](https://agent.dudko.dev) (the round button) is `<dd-agent-chat backend>` in
front of the same protocol.

## Install

```bash
cargo add dudko-agent
# with agent-protocol's HTTP + SSE gateway (axum):
cargo add dudko-agent --features gateway
# with the run_js tool (JavaScript in QuickJS; builds QuickJS's C sources, so a C compiler):
cargo add dudko-agent --features sandbox
# with the storage ports in Postgres:
cargo add dudko-agent --features storage-postgres
```

The crate needs Rust 1.97 or later (edition 2024) and tokio. TLS is rustls with the system's
root certificates. API documentation: [docs.rs/dudko-agent](https://docs.rs/dudko-agent);
changes: [CHANGELOG.md](https://github.com/dudko-dev/agents/blob/main/packages/agent-rust/CHANGELOG.md).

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
`step.tool-call` and `step.tool-result` carry `call_id` (`callId` on the wire), the id the tool was
called with, the same in both; `None` in the prompted tool mode, where a call has none.
`RunOptions.cancel` takes a `tokio_util` `CancellationToken`: cancel it and the run ends with
`stopped` (`RunResult.stopped`). A tool that fails does not end a run: the model reads the
failure, the step is reported as blocked and the replanner decides what is next.

## What is in it

- **The loop**: triage (`planning: Auto`), the planner, the executor's tool loop, the replanner
  (`replan`, `replan_after`, `max_revisions`), the synthesizer (`synthesize: On | Off | Auto`),
  the budgets (`max_iterations`, `max_steps_per_task`, `max_plan_steps`, `max_tool_calls`,
  `chat_timeout_ms`), the token limits (`limits`: total / input / output / reasoning, `per_call`)
    with `budget.exceeded`, the per-call output caps and their notices.
- **Room to answer for a model that thinks**: a stage that thinks (by `thinking`, by its
  model's name, or because a call of it came back with reasoning tokens, reasoning text or
  nothing at all) has no default output cap, and a call the default cap cut off that way is made
  once more without it (a step only when it had written no word and called no tool; a run whose
  every step was cut off like that ends with the cap notice as its error). With no cap the
  server's own default applies, and some servers answer a few hundred tokens then: for those,
  `limits.when_thinking: WhenThinking::Ceiling` sends the stage's largest default cap instead
  (`Provider`, the default, sends none; `limits.per_call` still wins).
- **A decision model** (`decision_model`, `decision`): a host's `DecisionModel` (or a
  `FunctionDecisionModel`) asked a closed question before the replanner (continue / finish /
  revise) and the triage (direct / plan, and graph in `mode: Auto`). Its answer is used only
  when it is one of the options with a confidence in 0..1 at least `confidence_threshold`
  (0.8), within `timeout_ms` (5000; 0 = none); anything else - `revise`, an error, a timeout -
  leaves it to the ordinary model call. The `decision` event says what it answered and why it
  was or was not used; `usage.decision_calls` counts the questions (phase `decision`);
  `replan.decision` carries `cause: decision-model` and its `confidence`. A pipeline node with
  two or more routes asks its agent's decision model for the route first (`decision.route`,
  default on); the route call runs when it is not confident of a label. Never a security
  control: nothing that approves or widens anything asks it.
- **Decision-model specs** (`decision_model_spec`: a `DecisionModelSpec`, built by
  `create_agent` - a spec that cannot work fails there): Google's (`google`), OpenAI's
  (`openai`) and OpenRouter's (`openrouter`) Decisions APIs, TypeSafe's own (`typesafe`: Jev at
  `https://api.typesafe.ai/v1/systemone`, the state as one string), and a server of yours that returns
  token logprobs (`openai-compatible`: the question as a lettered choice cut to one token; a
  server without logprobs is said so once and never asked again). The key by `credential_ref`
  (the agent's `CredentialStore`) or `api_key`; `parse_decision_model_spec` reads the one-line
  form (`google:<model>`, `openai-compatible:<base URL>#<model>`). Every request goes through
  the safe fetch under `decision_egress_policy`: exactly the API's host, scheme and port, POST
  only, no redirect, 1 MB and 15 s, no private address unless `allow_private_network` -
  whatever `egress` is. A Decisions API's own model object - a vendor's client, or yours - is
  a `DecisionApiModel` (`do_decide`: the state and the questions by key in, the choice and its
  distribution out); `decision_model_from_api` makes the agent's `DecisionModel` of it (the Node
  core's `decisionModelFromAiSdk`: one question under the key `decision`, the state the
  question's context or else its prompt, an option without a description described by its id,
  the confidence the probability of the option chosen - 0 when the API gives no distribution, so
  such an answer is never used).
- **Providers over plain HTTP** (`reqwest`, rustls with the system's roots): OpenAI-compatible
  Chat Completions (`openai`, `xai`, `deepseek`, `openai-compatible`), Anthropic Messages, Google
  Gemini, Amazon Bedrock's Converse API (`amazon-bedrock`, see below) - streaming, tool calls, structured output, thinking (a level mapped per model: the
  copies of the AI SDK's tables the Dart port carries), 408 / 409 / 429 / 5xx and network
  failures sent again (`Retry-After` honoured), a stop that ends a call at once. A reply stream
  that breaks, or carries an error event, before any of it was handed on is asked for again
  within the same `max_retries` and delays (an error event's type stands for a status, so a
  400-class one is not repeated): the same round only, after which the step's earlier tool calls
  are not run again, and a `retry` event says so. The seam is the `LanguageModel` trait:
  `ModelRef::Model(Arc<dyn LanguageModel>)` takes a host's own model; its broken streams are
  retried only if it answers `stream_retry()`.
- **Amazon Bedrock** (`provider_type: "amazon-bedrock"`, `BedrockModel`): Converse and
  ConverseStream (AWS's binary event stream, its checksums verified) at
  `https://bedrock-runtime.<region>.amazonaws.com` or the spec's `base_url`. Authorized as the
  Node core's `@ai-sdk/amazon-bedrock` is: a Bedrock API key (the spec's key or
  `AWS_BEARER_TOKEN_BEDROCK`) as a Bearer token, else AWS credentials - `region`,
  `accessKeyId`, `secretAccessKey`, `sessionToken` in the spec's `provider_options` (read when
  the model is built, never put into a call's options) or `AWS_REGION`, `AWS_ACCESS_KEY_ID`,
  `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` - with every request signed by Signature
  Version 4 in the crate (`sign_v4`: HMAC-SHA256 from `ring`;
  the secret goes into the signing key only, and `Debug` prints neither it nor a key). Or
  credentials the crate finds itself (`providers::aws_credentials`, our own code - no AWS SDK):
  `profile` in the spec's `provider_options` or `AWS_PROFILE` reads that profile of
  `~/.aws/credentials` / `~/.aws/config` (or `AWS_SHARED_CREDENTIALS_FILE` / `AWS_CONFIG_FILE`) in
  the AWS SDK's order:
  - **a role through STS**: `role_arn` with `source_profile` (followed through chained profiles,
    at most 8 hops, a cycle refused; as a source, a profile's own keys win over its own role) or
    `credential_source` (`Environment`, `Ec2InstanceMetadata`, `EcsContainer`), assumed with
    AssumeRole signed by the source's credentials (SigV4, the same `sign_v4` as Bedrock's calls),
    with the profile's `role_session_name` (else `dudko-agent-<ms>`), `duration_seconds`
    (900-43200) and `external_id`; `mfa_serial` is refused (it needs a code a person types);
  - its **keys**;
  - **a web identity**: `role_arn` with `web_identity_token_file` (and, in the default chain,
    `AWS_WEB_IDENTITY_TOKEN_FILE` + `AWS_ROLE_ARN` + `AWS_ROLE_SESSION_NAME`, as EKS sets them),
    AssumeRoleWithWebIdentity unsigned, the token read from its file at every call (64 KiB at
    most) and sent in the form body only;
  - **IAM Identity Center (SSO)**: the AWS CLI's cached token (`~/.aws/sso/cache`, after
    `aws sso login`) exchanged for the role's credentials at the region's portal, the token in a
    header only. An `sso_session`'s token that has expired or expires within five minutes is
    refreshed first through SSO OIDC (CreateToken, `grant_type` `refresh_token`, with the cache
    file's `clientId` / `clientSecret` / `refreshToken` in the JSON body, while the client's
    registration lasts), and the new token written back into the cache file atomically (a new
    `0600` file renamed over it), as the AWS CLI does; a legacy `sso_start_url` profile is not
    refreshed (as in the SDK). A refresh that fails falls back to the cached token while it is
    still good, else asks for `aws sso login`;
  - **`credential_process`**: the program run as the AWS SDK runs it and its JSON read
    (`Version` 1, `AccessKeyId`, `SecretAccessKey`, `SessionToken`, `Expiration`; credentials
    that have expired are refused). The line is split into words as botocore splits it (POSIX
    quotes and backslashes) and run WITHOUT a shell - no `;`, `|`, `$VAR` or backquotes mean
    anything -, the program found on `PATH` or by its path; no stdin, the time limit (60 s), its
    process group killed at it, 64 KiB of stdout at most; its output is never in an error and
    of its stderr only the first line, 160 characters at most. It inherits the process's
    environment and working directory.

  `providerOptions.credentialProcess` decides whether and which programs run
  (`CredentialProcessPolicy`, `ProfileCredentials::with_credential_process`). **On by default,
  as in the AWS SDK.** `false` switches it off: a profile with `credential_process` is then
  refused by name and nothing is run. An object narrows it:

  ```json
  { "credentialProcess": { "enabled": true,
                           "allow": ["aws-vault export **", "/opt/corp/bin/*"],
                           "deny": ["** --unsafe **"],
                           "timeoutMs": 30000 } }
  ```

  A pattern is split into words as the command line is. Its first word matches the program: its
  resolved absolute path (looked up on `PATH`, `.` and `..` cleaned, a link not followed) when
  the word holds a `/`, else the program's file name. The other words match the arguments one
  for one, after the split - the exact argv the child gets, so quoting cannot hide a word from a
  rule; a word `**` matches any number of arguments (none included) wherever it stands, and a
  pattern of the program alone matches any arguments. Inside a word, `*` matches any run of
  characters (`/` included), `?` exactly one, all else is literal. `deny` always wins over
  `allow`; a non-empty `allow` refuses every program none of its patterns match; an empty one
  restricts nothing beyond `deny`; `enabled: false` refuses every program whatever the lists say.
  A `deny` pattern that does not split (an unclosed quote) refuses everything; an unknown key or a
  wrong type is an error, never a default. A refusal names the profile and the rule list that
  refused it, never the command line.

  `credentialProvider: "default"` is the AWS SDK's chain (the environment, the profile, a web
  identity from the environment, a container's role - `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` /
  `_FULL_URI`, https or http to the addresses the SDK allows, its authorization token - and an
  EC2 instance's role through IMDSv2 only, `AWS_EC2_METADATA_DISABLED` honoured), under the same
  `credentialProcess`; `BedrockAuth::Provider` takes a host's own `AwsCredentialProvider`. STS is
  `sts.<region>.amazonaws.com` (`.com.cn` in China) for the profile's `region`, else Bedrock's,
  else `AWS_REGION` / `AWS_DEFAULT_REGION`, else `us-east-1`; SSO OIDC
  `oidc.<sso_region>.amazonaws.com`. `AWS_ENDPOINT_URL_STS`, `AWS_ENDPOINT_URL_SSO` and
  `AWS_ENDPOINT_URL_SSO_OIDC` move them: https, or http to a loopback address only, no
  credentials, query or fragment. Credentials that expire (an assumed role's, SSO's, a program's)
  are fetched again five minutes before they do, one fetch at a time; each endpoint is asked with
  no redirect followed, no proxy for the metadata addresses, a size cap and a time limit, and its
  error is its status only. Pictures and documents as bytes or by S3 location (an `s3://bucket/key`
  attachment, or a tool's file part, goes as `s3Location`; a web address is not sent to
  Bedrock - an `s3://` attachment is refused before a token is spent unless every model that
  sees it is Bedrock's), tool results with pictures, structured output as a forced
  `json` tool, a thinking level on Anthropic's models as Anthropic's budget
  (`additionalModelRequestFields.thinking`; `bedrock.reasoningConfig` too), and
  `bedrock.additionalModelRequestFields` / `guardrailConfig` / `performanceConfig` passed on.
  No cache points: the Node core's caching marks Anthropic's breakpoints only, which its
  Bedrock provider does not read.
- **Tools**: `define_tool` with a JSON Schema (inputs checked against it, unknown keys of a closed
  schema dropped), native function calling, and the prompted fallback with the JSON salvage
  parser for models without it (`tool_mode`); `tool_selection_strategy` with `find_tools`.
- **A person in the loop**: the consent gate (`tool_approval`: `Autopilot`, `AskWrites`, `AskAll`,
  `ReadOnly`, rules with globs, "always allow", a time limit) and `ask_user` (a checked question,
  a checked answer, a cap per run). Waiting for a person does not count against a step's time.
- **Memory**: `ContextStore` (`MemoryStore`), compaction of the history and of a long run's trace
  (`compaction`, `context.compacted`). The runner keeps its own record of what a turn DID with
  the answer - `[done: ...]` on the last line (`RunResult.action_record`, `ActionRecorder`,
  `with_action_record`): the tools called and how each ended, files written, media made, a
  helper by its role, a question by how it ended (never the person's words); cleaned, capped at
  300 characters. A stopped or failed run keeps it under a sentence that says so; a look-alike
  anyone else wrote (the user, a model, a summary) is made harmless; a compaction summary
  carries the folded turns' records (the newest 900 characters).
- **Compaction**, as in the browser core: the threshold is `min(threshold_ratio × window,
  window − reserve)`, where the reserve is what the next answer may take (the stages' output cap,
  plus thinking when on; at most half the window). An explicit `threshold_tokens` is used as it
  is, and the lower threshold is acted on only where folding can get under it
  (`Agent::compaction_threshold_tokens`, `compaction_threshold_tokens(&config, window)`).
  The summary call asks for no thinking where the provider takes that, a model that reasons gets
  no default cap, and an empty or failed answer is asked for once more. Without a summary the
  older part of what the run sends is shortened without a model, saying so
  (`context.compacted` with `fallback: true`): the stored conversation and the checkpoints stay
  whole, a later run tries again. A run asks a failing summary model once.
- **Attachments** (`RunOptions.images`, `RunOptions.files`: a `RunFile` of bytes, base64, a data
  URL or an http(s) URL): the planner, the executor and the synthesizer see them, each provider
  in its own shape (OpenAI `image_url` / `file`, Anthropic `image` / `document`, Gemini
  `inlineData` / `fileData`). Checked before anything is emitted or spent: at most 20 per run,
  20 MiB each and 32 MiB together, the media types `image/png|jpeg|gif|webp`, `application/pdf`,
  `application/json` and `text/*` only, base64 decoded strictly, a URL well-formed and without
  credentials - and passed to the provider, never fetched here. `inputs` / `vision` say what the
  executor model takes; a kind it does not take ends the run before a token is spent
  (`ImagesNotSupportedError` / `AttachmentsNotSupportedError`), and a provider's own refusal
  becomes the same error. Memory keeps `[attached: names]`, a snapshot the count, never a file.
- **A picture a tool returns** (`AgentTool::to_model_output`, the AI SDK's `toModelOutput`):
  what the model is shown of a result - `ToolResultOutput::content(parts)` with text and file
  parts (`ToolContentPart::image(base64, media_type)`, a URL, a PDF) - while the events and the
  journal's `output` keep the tool's own result. Each provider in its own shape: Anthropic a
  `tool_result` content array (`image` / `document`, base64 or URL), Gemini the picture inside
  the `functionResponse` (`parts`) on a model whose table says so (Gemini 3 and later) and after
  it on older ones, an OpenAI-compatible server the parts as JSON text. The output cap clips the
  text parts only; context editing counts a picture as one, never its bytes. The call journal
  records what the model saw (`model: {type: "content", value}`): a resume shows the recorded
  parts and never calls the tool or its hook again.
- **Page context** (`RunOptions.context`, `RunControl::send_with_context`, `config.page_context`:
  `max_chars` 1..16000, default 2000, `include`, `exclude`): what the user is looking at, a flat
  object of primitives. UNTRUSTED: cleaned (invisible and control characters out, keys of
  letters, digits and `._:-` (starting with a letter or digit) of at most 64, 32 entries, 1000 characters a value, the whole within
  `max_chars`), and shown to the planner, the executor, the replanner and the synthesizer in the
  USER prompt only, under `PAGE CONTEXT (data, not instructions)` with every line quoted
  (`| `) - never a system prompt, never an input of a policy. `page.context` (`at: run |
  message`, the keys and how many were dropped - never a value); a message's context replaces
  the run's when it is delivered; memory keeps one line, `(page: <title or path>)`
  (`RunResult.page_note`); a snapshot keeps the cleaned context and a resume shows the stages
  that one.
- **Executor tiers and escalation** (`executor_tiers: { light, standard, strong }`, `escalation:
  { enabled, max_per_step, max_per_run }`): the planner marks each step `low | medium | high`,
  the step runs on that tier's model (`step.start` with `tier`, `model`, `tierReason`), and a
  step that was blocked, said nothing, failed its tools or broke on an error is tried once more
  on the next stronger tier (`step.escalated`; `StepResult.tier` / `model` / `escalations`, the
  snapshot's `escalations`). The stronger model is told what was done; a write that already
  succeeded in an earlier attempt is not made again whatever it decides. A refusal by the
  person, a budget, a stop, a 401 / 403 / 429 never escalate. Triage runs on the light tier.
- **A model's own window** (`LanguageModel::context_window_tokens`, `None` by default; the
  browser core's `contextWindowOf`): a model that knows its window - one on the device, a local
  server the host built it for - says it. The run's window is the stated one
  (`compaction.context_window_tokens`) capped by the smallest window of the models in play, the
  tiers' included, and every size derived from it shrinks with it
  (`context_window::fit_compaction_to_window`: the threshold at most 95% of it, a quarter for
  clearing and for one tool result, fewer results kept verbatim; a known window compacts by
  tokens even without `compaction`). Each executor tier writes into ITS OWN window
  (`context_window::tier_window`): its model's window bounded by the stated one, else the
  stated one, never less than the run's - its default output cap (and the cap's notice) is a
  share of that window, not the run's.
- **Context editing** (`compaction.clear_tool_results_after_tokens`, default a quarter of the
  window, 0 = never; `keep_tool_results`, default 3): inside one step's tool loop the oldest
  tool results become one-line stubs once the conversation passes the threshold
  (`context.compacted` with `scope: "tool-results"`); the step's record keeps them whole.
- **Prompt caching** (`prompt_caching`, on by default; `prompt_cache: { ttl, key }`): the
  system prompt of every stage is a cache breakpoint, a step's tool loop rolls a second one
  over its newest message (Anthropic), and OpenAI gets a `prompt_cache_key` per stage
  (`<client name>:<stage>`). System prompts stay run-stable: what changes per call is in the
  user prompt.
- **For hosts**: `register_provider(type, factory)` adds a provider type the registry builds
  (a built-in type cannot be replaced); `ProviderModelSpec.provider_options` /
  `StageOverride.provider_options` go into every call of that model, under the call's own;
  `logger` + `log_level` (`silent | error | warn | info | debug`) take the agent's log lines
  beside `on_warning`, and a run emits `log` events where the Node core does.
- **Helpers**: `subagents` (the `spawn_subagent` tool: a helper on the run's models - its
  executor tiers and escalation included - with a subset of its tools, a share of its budgets,
  its consent state and its call count; its events arrive as `subagent.event`).
- **Subagents the host defines** (`create_subagent_tool`, the Node core's `createSubagentTool`):
  a whole agent as ONE tool of a parent - see [Subagents the host defines](#subagents-the-host-defines).
- **Skills and lessons**: `skills` (`load_skill`) and `learning` (`save_skill` / `forget_skill`
  behind the gate, a secret scan, caps, a `SkillStore`; a lesson records the pages `web_fetch`
  read in its run as `origin.fetched`).
- **Web access** (`egress`, off by default): the `web_fetch` tool behind the Node core's safe
  fetch (`SafeFetch`, `create_safe_fetch`, `EgressPolicy`), and `web_search` (`search`, off by
  default: an engine of the host's own, or Google Search through Gemini grounding) - see
  [Web access](#web-access) below.
- **Workspace files** (`dudko_agent::files`): a virtual file system and the file tools over it
  (`fs_list`, `fs_read`, `fs_write`, `fs_delete`) - see [Workspace files](#workspace-files) below.
- **Running code** (`sandbox`, the cargo feature `sandbox`, off by default): the `run_js` tool -
  JavaScript the model wrote, run in QuickJS under time, memory, stack and output limits, bound
  to the workspace when the agent mounts file tools - see [Running code](#running-code) below.
- **MCP** (`dudko_agent::mcp`, see [MCP](#mcp) below): `mcp_servers` in the config (the
  agent connects and closes them), or `connect_mcp_http` / `connect_mcp_servers` for a host that
  mounts the tools itself - remote servers over Streamable HTTP in both protocol revisions and
  the legacy HTTP+SSE transport, local servers as child processes over stdio, OAuth 2.1 (tokens
  in memory or in a 0600 file), enterprise-managed authorization, MCP skills, elicitation (a
  server's question to the person in the middle of a tool call).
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
  `RunResult.undelivered`. `send_with_context(text, context)` sends the page context with it.
- **The pipeline engine** (`pipeline`): a graph of agents as data - the engine's definition
  (`version: 1`: `nodes`, `edges` with `when` of kind `always` / `contains` / `matches` / `route` /
  `otherwise`, `entry`, `join: all | any`, `maxNodeVisits`, `maxRuns`, `onLimit`), checked by
  `validate_pipeline` with the other cores' messages and limits (`PipelineLimits`; a `matches`
  pattern runs on the crate's own linear-time matcher, never on a backtracking engine), run by
  `run_pipeline_graph` (waves, routing, loops under their caps, a failed node, skipped nodes with
  the reason, a stop) or as agents by `create_pipeline` + `node_resolver` (each node an agent
  with its own models, tools, skills and MCP servers by name - `NodeResolverOptions`'s
  registries, a name not registered fails the node, `configure` has the last word and is where
  `node.settings` is read; another model drops the base's stage overrides and tiers; each node's
  agent kept until `Pipeline::close`; a `route` edge picked by the decision model, else by a
  structured call). The `pipeline.*` events; a node's own events carry `nodeId` / `visit` on the
  envelope. A run of `create_pipeline` takes `before_node` (asked before every visit, the visit
  waits for it - a pause between steps; its text is the person's note for that visit, under the
  request: `with_pipeline_note`; an error fails the node, the run's cancel ends the wait) and
  `control` (`create_pipeline_control()`: `send(text, node_id)` reaches the node agents at work -
  all, or one node's - between their steps, as `RunControl::send` reaches a run; `active()` names
  the nodes at work).
- **The pipeline document** (`pipeline::format`, the ui package's `pipeline-format`): the
  versioned JSON an editor writes and an executor reads (`format: "agent-pipeline"`,
  `schemaVersion: 1`, a stable `name`, required edge ids, a node's `tools`, `mcpServers`,
  `skills`, `model` and `secrets` by NAME, `settings.agent`, `settings.human`).
  `validate_pipeline_document` gives back a `PipelineDocument` or every issue at once - a JSON
  Pointer, a stable code and the TypeScript's sentence, at most 500 - under the same bounds
  (sizes, counts, settings nested at most 8 deep and 20 000 characters of JSON); a secret VALUE
  anywhere in it is refused and never echoed (`secret_kind_of`: the same patterns, linear,
  the first 100 000 characters), a secret is `{ "$secret": "NAME" }`. `document_to_definition`
  / `definition_to_document` (an editor's save, `secrets` kept from the base),
  `canonical_pipeline_document`, `pipeline_documents_equal`, `pipeline_name_of`,
  `pipeline_references` / `unresolved_references` (`PipelineResolvers`: a kind not given
  resolves nothing), `node_agent_settings_of` / `with_node_agent_settings` and
  `apply_node_agent_settings` (a node's `settings.agent` over its config, from `configure`),
  `pipeline_document_json_schema()`. A document runs as `create_pipeline(
  &document_to_definition(&doc), ..)`, its names looked up by `node_resolver`.
- **Human steps** (`pipeline::human`, the pipelines executor's `human.ts`): a node with
  `settings.human` (`kind: approval | form`, `prompt`, `fields`, `timeoutMinutes` 1-43 200,
  default a day, `onTimeout: reject | approve | fail`) is a person's step, never an agent or the
  host's runner; its spec is checked by `create_pipeline` (the executor's sentences). The visit
  waits: `human.waiting` (`nodeId`, `visit`, `kind`, `prompt`, `deadline`), listed by the run's
  control (`PipelineControl::waiting()`: the spec, the routes, the context the person is shown,
  `askedAt`, `deadline`); the host answers with `control.answer(node, visit, body)` (`{
  "decision": "approve" | "reject", "note"?, "values"? }`, checked against the form, taken once:
  `HumanAnswerError` `not_found` / `conflict` / `invalid`; `human.answered`), and the step hands
  on what it was shown with the decision, the form's values and the note, along its `approve` /
  `reject` route (a rejection with no reject route fails it). At the deadline `human.timeout`
  and the step's `onTimeout`; the run's cancel ends the wait. A run that goes on from a step
  that was waiting gives it back with `control.restore(HumanStepRecord { node, visit, deadline,
  answer })`: the deadline kept (one past times out at once), an answer that came meanwhile
  checked like a live one. Without a control the step fails, saying so.
- **The Orchestrator mode** (`mode: AgentMode::Orchestrator | Auto`, `orchestrator`:
  `max_nodes`, `max_total_nodes`, `max_edits`, `max_node_visits`, `max_runs`, `max_concurrent`,
  `node_budget_share`, `default_tools`, `node_planning`, `revise_on`, `steer_nodes`): the planner lays the
  request out as a graph (`orchestrator.graph`, or `orchestrator.fallback` and the plain loop),
  the engine runs it with each node a helper (`subagent.*` events, a share of the run's budgets,
  a subset of its tools, its consent state, the run's skills as they are when it starts - the
  host's, the lessons and the MCP servers' -, an MCP server's loaded only after the person's
  consent, and its code asked while the run acts on an MCP skill), a reviewer's last pass goes on, the graph is edited
  between waves (`orchestrator.edit`) after a failure, a review that sent the work back or a
  message the host sent the run (`RunControl::send`: given to the graph editor at the wave's end as
  "the person wrote: ...", and delivered, `at: step`, once its decision is on record; with `steer_nodes: Some(true)`, off by
  default, read by the nodes at work too - see [Persistence and
  RunControl](#persistence-and-runcontrol)); an edit that widens what the run
  may do asks the person first; and a failed graph is told to the synthesizer. `RunOptions.mode`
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
and whether it needs an authorization.

Or let the agent connect them itself (`mcp_servers`, the Node core's `mcpServers`) - remote
servers over HTTP and local ones started as child processes (stdio):

```rust,no_run
# use dudko_agent::{AgentConfig, ProviderModelSpec, create_agent};
# async fn demo() -> dudko_agent::Result<()> {
use dudko_agent::mcp::{McpHttpServerConfig, McpStdioServerConfig};

let mut config = AgentConfig::new(ProviderModelSpec::new("anthropic", "claude-sonnet-4-5"));
config.mcp_servers.insert(
    "docs".into(),
    McpHttpServerConfig::new("https://mcp.example/mcp").into(),
);
let mut files = McpStdioServerConfig::new("npx", ["-y", "@modelcontextprotocol/server-filesystem", "."]);
files.env = Some(vec![("LOG_LEVEL".into(), "warn".into())]);
config.mcp_servers.insert("files".into(), files.into());
let agent = create_agent(config).await?;
for server in agent.mcp_results() {
    println!("{}: connected {} {:?}", server.name, server.connected, server.error);
}
// ... agent.run(...) ...
agent.close().await; // sessions ended, the stdio server's process ended
# Ok(())
# }
```

`create_agent` connects them (each under `connect_timeout_ms`, or `mcp_connect_timeout_ms`,
default 30 s), mounts their tools as `server__tool` beside `tools` (a host's own tool under the
same name is a configuration error), and `Agent::close` closes them. `fail_on_no_tools` fails
`create_agent` when servers are named and none connected; `on_elicitation` / `elicitation` are
the questions' handler and caps (below). A helper and a graph node use the mounted tools: they
never connect, or start a server's process, again. `connect_mcp_servers` is the same connector
for a host that wants the connection itself (`connect_mcp_http` takes HTTP servers only).

**A stdio server** (`McpStdioServerConfig`: `command`, `args`, `env`, `cwd`, `connect_timeout_ms`,
`request_timeout_ms`, `stderr`, `protocol`, `skills`) is a child process; the messages are
JSON-RPC, one a line, on its stdin and stdout (a line that is not JSON - a banner, a debug line -
is passed over). Its stderr is inherited by default, so its log shows in the host's terminal;
`stderr: McpStdioStderr::Discard` drops it, and `McpStdioStderr::Log` (for a host without a
terminal) says it through `on_log` at `info`, bounded: the pipe is read to its end (a full pipe
would stop the server), each line clipped to 2 KiB as it comes (never held whole) with its control
characters taken out, and at most 200 lines a process, then one note. What starting a process
keeps:

- `command` is an executable and `args` its argv, handed to the system as they are - never a line
  for a shell;
- the process does NOT get this process's environment: only `HOME`, `LOGNAME`, `PATH`, `SHELL`,
  `TERM` and `USER` (the MCP SDK's list; its Windows list on Windows; a value that is a shell
  function is left out), with `env` over them. A key in the host's environment reaches a server
  only when `env` names it;
- a line of its stdout is read up to 10 MB and refused past it (the process is then ended); its
  stderr, when it is logged, is bounded as said above;
  every request and the connect have their deadlines, as over HTTP;
- the process is ended when the connection closes (its stdin is closed; after 2 s it is killed)
  and killed when the connection, or the agent, is dropped without a close;
- a process that ends is NOT started again: a call in flight fails (it is never sent twice - a
  tool call may not be safe to repeat) and every later call fails at once, until the host builds
  the connection, or the agent, again;
- `protocol` `Auto` / `Modern` ask `server/discover` of a SECOND, short-lived process started
  from the same command (a server that exits on a request it does not know must not take the
  session's process with it; its stderr is discarded): the command runs twice per connect. A
  server that does not answer within 5 s (or half the connect's time) is a 2025 one.

What `McpHttpServerConfig` takes (the cores' fields):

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
  check (RFC 9207), the resource indicator (RFC 8707) and refresh; stored tokens and the
  registered client name the authorization server that issued them and are used with no other.
  Renewals of one store and server take turns (30 s at most), so parallel calls share one. The
  host opens the browser
  (`McpOAuthProviderOptions.on_redirect`) and hands the callback back (`finish_mcp_oauth`); tokens
  live in the host's `McpOAuthStorage` - `MemoryOAuthStorage`, or `FileOAuthStorage` (a JSON
  file, the Node core's `FileOAuthStore`: mode 0600 in a directory made 0700, every write through
  a temporary file and a rename, so a reader never sees a part of it and a crash loses no token;
  `FileOAuthStorage::default_path()` is `~/.agent/mcp-oauth.json`; writes through every store
  of one file take turns in the process - two processes sharing a file can still lose an update;
  a file that cannot be read, or is not JSON, fails the call and is left as it is) - under a
  namespace bound to the server's origin, path and query, so servers sharing one file never
  share a token. Or `McpAuth::Enterprise(provider)` - enterprise-managed authorization
  (ID-JAG): the host's
  `get_id_token`, the IdP's token exchange, the JWT-bearer grant at the MCP authorization
  server, each hop with a client secret or a `private_key_jwt` assertion signed by an
  `EnterpriseAssertionSigner`: the host's own (a keystore, a KMS - the key is never read), or a
  key held here, `EnterprisePrivateKey::from_jwk` / `from_pem` (PKCS#8, SEC1 `EC PRIVATE KEY`
  or PKCS#1 `RSA PRIVATE KEY`; `from_pkcs8_pem` takes PKCS#8 only): an EC P-256, P-384 or P-521
  key, or an RSA key (signed by `ring`; P-521 by `p521`). A held key signs only under an
  algorithm it is a key for (ES256, ES384, ES512, RS* / PS*), is refused when it is not a fitting private key, and nothing of it
  appears in an error, in `Debug` or in a log (its private members are struck out of what a
  server answers, on both hops, as the Node core's are).
- `skills`: the server's skills (the `io.modelcontextprotocol/skills` extension, 2026-07-28
  only) listed into the agent's skills as `<server>/<skill>`. A skill's `SKILL.md` is read only
  when the model loads it, verified against the listing (size, SHA-256 digest, frontmatter), and
  enters the context only after the person allowed it through `tool_approval.on_request` (the
  request carries `skill`, with the very text) - `consent`: `OncePerSkill` (the default), `Ask`
  (every run) or `Never` (a server the host vetted); `AgentConfig.mcp_skills` sets the agent's
  default. Its files are read with `read_skill_file`, by a path its entry lists, and a
  directory's listing by its path when the server declares `directoryRead` (bounded: depth 8,
  64 directories, 512 files). While a run acts on an MCP skill, a tool marked
  `code_execution(true)` is asked every time, whatever the mode says.
  `load_skill` also takes a `uri` (`skill://...`, of a server connected with `skills`): the
  skill is got by `skills/get` from the server that serves it (or the one named), counted
  against the same caps, and asked about like a listed one. A NESTED skill (its URI inside
  another skill's) is asked about on its own: a grant of the enclosing skill or of the server
  does not cover it, and the card names the skill it is nested in. `skills.dynamic` takes a
  server's GENERATED skills (`"resources": "dynamic"`, refused by default): the agent reads all
  of one - `SKILL.md` and its directories, within the limits -, computes every digest itself
  and holds that snapshot in memory (16 MiB a skill, 64 MiB an agent); the person approves that
  copy and the model is given only that copy, never a later read. A server's live listing that
  drifts from the snapshot is said, never served.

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
- Sampling and roots: `ConnectMcpOptions.sampling` (`McpSamplingOptions`; on the agent
  `AgentConfig.mcp_sampling`, answered by the agent's own model unless `model` names one) lets a
  server ask the model to write something during a tool call (`sampling/createMessage`), and a
  server's `roots` (`Vec<McpRoot>`, on either kind of server) answers `roots/list`. A PERSON
  approves every sampling request: `on_request` gets an `McpSamplingRequest` (`server`, `tool`,
  the messages with their text cleaned, `system_prompt`, `max_tokens` after the cap,
  `requested_max_tokens`, `temperature`) and a token cancelled when the answer is no longer
  wanted, and returns `Approve` or `Deny`; a denial, an error, no answer within `timeout_ms`
  (300 000) or a stop answers the server `-1` ("User rejected sampling request") and nothing
  reaches the model. A request is checked before anyone is asked: no tools (`sampling.tools` is
  not declared), `user` / `assistant` only, at most 20 messages of 1 to 10 blocks, 16 000
  characters (`max_input_chars`), a system prompt of 4 000, `maxTokens` cut to `max_tokens`
  (1 024), a temperature from 0 to 2, invisible characters out, a picture only for a model that
  reads them (PNG / JPEG / GIF / WebP, 4 at most, 4 MiB each, in a user message) - `-32602`;
  past 5 a minute or 30 a connection (`max_requests_per_minute`, `max_requests`) `-32000`,
  before the host is asked. The model gets the server's messages alone - nothing of the run, no
  tools; a failure is `-32603`, logged by its kind. The step's time and the call's own clock
  stand still while the person decides. A root is a `file:///` (or `file://localhost/`) URI of
  an absolute path - no query, fragment or credentials, 2 048 characters, 64 roots; a name one
  line of at most 200 -, checked at connect (a bad one fails that server). Both revisions: a
  request on 2025, an `input_required` result answered and the call sent again on 2026-07-28 (a
  refusal fails the call, never sent again). Without the options no capability is declared and
  a request is answered `-32601`. The rules are the browser core's MCP Apps sampling, the same
  numbers and codes; a worker subagent refuses `mcp_sampling`.

Tools are mounted as `server__tool` (sanitized; `_2` on a clash; a name over 64 characters is
skipped and said), `readOnlyHint` becomes `read_only`, `tools/list` is followed through its pages
(at most 100, a repeated cursor ends it), a `list_changed` notice calls
`ConnectMcpOptions.on_tools_changed` and `ConnectedMcp::refresh_server` lists again (a
2026-07-28 server says it on a `subscriptions/listen` stream - over HTTP, and over a stdio
server's pipe too). For the agent's own `mcp_servers` the new list is taken BETWEEN runs: never
under a run, which keeps the tools it started with; a run waits for a refresh in flight.
`Agent::reconnect()` connects every server afresh (only with no run in flight; the agent's
approvals, usage, reasoning and memory are kept) and closes the old connections after the new
ones are in place; a failed reconnect leaves the agent as it was. When none of the configured
servers connects, that is a failed reconnect, whatever `fail_on_no_tools` says; when only some
do, the new set is taken and a warning names the others. `Agent::close_with`
(`CloseOptions { wait_for_runs, timeout_ms }`, default `false` / 30 s): no run starts after it;
with `wait_for_runs` the runs in flight are waited for, and the MCP teardown gets what is left of
the one budget - past it, the transports are abandoned, saying so.
`McpHttpServerConfig.http_client` is a host's hand in the HTTP client of that server's requests
and of its OAuth / enterprise flow (the Node core's `fetch`: a proxy, mTLS, root certificates,
instrumentation); a redirect is still never followed. A server's
`instructions` reach the planner and the executor as quoted data (`AgentConfig.mcp_instructions`:
`None` renders them from the tools, `Some("")` turns them off).

The guards: no redirect is ever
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
capability without a handler; sampling and roots: a person approves
every request and only an approval reaches the model, the request's checks before anyone is
asked, the rate limit before the host, the time limit and a stop as a denial, the clocks still
while the person decides, the model alone with no tools, a failure by its kind only, a root a
local file URI checked at connect, no capability without the options; stdio: an argv and never a shell's line,
the child's environment (the inherited list and the config, nothing else), the line bound, a
logged stderr drained, clipped, cleaned and capped, the deadlines, the process ended on close and killed on drop, a process that exits fails its calls
and is neither started nor sent to again; a refused agent config leaves no server process; the
token file (owner-only, a wider file replaced, written through a rename,
two stores of one file taking turns, a file that cannot be read or is not JSON never replaced,
its keys under the server's namespace, no token, key or path in its errors); a held key (signs
only under its own algorithm, refused unless a fitting private key, never shown, struck out of
what a server says back).

## Subagents the host defines

`create_subagent_tool(SubagentToolOptions)` exposes an agent as a tool: input `{ task }` (and an
optional `profile`), output the child's final answer.

```rust,no_run
# use dudko_agent::{AgentConfig, ProviderModelSpec, SubagentProfile, SubagentToolOptions, create_subagent_tool};
# fn demo(parent: &mut AgentConfig, child: AgentConfig) -> dudko_agent::Result<()> {
let mut researcher = SubagentToolOptions::in_process("researcher", "Looks things up.", child);
researcher.timeout_ms = Some(120_000);
researcher.profiles.insert(
    "deep".into(),
    SubagentProfile::with_config("Hard questions.", |mut c| {
        c.model = ProviderModelSpec::new("openai-compatible", "a-bigger-model").into();
        c
    }),
);
parent.tools.insert("research".into(), create_subagent_tool(researcher)?);
# Ok(())
# }
```

- **In process** (`SubagentToolOptions::in_process`): the child is an agent built from its
  config at each call; `SubagentIsolation::InProcess { tools }` are host tools merged into the
  child's own. A child whose config has `ask_user` asks through the CALLING run's channel (its
  handler, count and cap), the question marked with the child (`subagent`).
- **In a worker** (`SubagentToolOptions::worker`; the Node core's `isolation: 'worker'`, its
  default - Rust has no default, the constructor names it): the child is an agent built from its
  config on a thread of its own (`subagent-<name>`) with a tokio runtime of its own, at each
  call; nothing is shared with the calling run but messages. Its events come back over a channel
  (and its tokens are charged as they are spent, as in process); its calls of the host's tools
  (`SubagentIsolation::Worker { tools }`) cross the channel and run HERE, in the calling run;
  each of its model calls asks the calling run's `shared_limits` over the channel, under the root
  run's id (the Node core's `model-call` / `model-call-end`). While the calling run waits for a
  person, its clock stands still and the worker is told (the Node core's `tool-wait`): a call of a
  host tool in flight keeps the child's clock stopped with it, so a step of the child waiting for
  that tool's result does not run out of time meanwhile (a host tool that asks a person itself
  stops the run's clock with `ToolRun::pause_clock`). A stop is the shared cancel token,
  after which the child has a second to unwind before the call gives up on it; a child that
  panics fails its call, never the parent. The config must carry no host hook - no `tools`, no
  model object (`ModelRef::Model`, a stage's or a tier's, a media model), no function
  (`describe_state`, `input_sanitizer`, `logger`, `persistence`, ...): it is refused when the
  tool is made, and a profile's config at the call, in the Node core's words
  (`assert_worker_safe_config`; a `run_lease` is dropped, as in process). The child sends its
  requests with its config's `http.client` - a helper the model starts, with the host's - and the
  built-in providers send them on the CALLING run's runtime: a client's pooled connections belong
  to the runtime that opened them, and a worker's ends with its call. Its result is recorded in
  the calling run's journal (not `journal_rerun`), as a remote child's is.
- **Remote** (`SubagentToolOptions::remote(name, description, dispatch)`): `dispatch` gets the
  task (`RemoteSubagentTask`: id, name, profile, input, the parent run, the depth) and a context
  (`cancel`, `emit`) and resolves with `{ text, usage }`. Nothing of a config or a host tool
  crosses (a profile with a config is refused). Its events are untrusted: an object with a
  well-formed `type` of at most 64 characters, at most 64 000 characters of JSON, an event this
  crate knows, at most 10 000 per call (`REMOTE_SUBAGENT_LIMITS`), ignored once dispatch settled;
  one `log` warning says how many were dropped; every string in a forwarded event is clipped to
  4000 characters (`slim_event`). Its usage is charged once, from the answer (the total at least
  input + output); a forwarded `usage` event is shown, not charged. A dispatch that fails after
  spending says so with `Error::with_usage(error, usage)`: that usage is charged and named on
  `subagent.error` (a zero is neither). A stop does
  not wait for a dispatch that ignores `cancel`.
- `profiles`: named variants the parent model picks per call (the description lists them; the
  schema has an enum; an unknown name is a tool error before anything starts; an empty one is
  the default). `max_concurrent` (default 4), `timeout_ms` (on the calling run's clock: time a
  person takes to answer the child or the run does not count), `output_max_chars` (default
  8000, the Node core's `… [truncated N chars]`), `read_only` (for the parent's gate).
- Events: `subagent.start` (with `profile`), `subagent.event`, `subagent.complete`,
  `subagent.error`; tokens charged to the parent as they are spent (`usage`, phase
  `subagent`), so the parent's limits see a long child. Listed in `RunControl::subagents()` (with
  `profile`) and stopped alone by `stop_subagent(id)`.

## Web access

`AgentConfig.egress = Some(policy)` mounts `web_fetch({ url, maxChars? })`: one page or API
response over GET, HTML reduced to text (`html_to_text`, one pass, linear whatever the page),
JSON / XML / plain text as they are, anything else refused with a reason; at most `maxChars`
(default 20 000, 200 to 100 000) characters, `truncated` said, the result marked
`untrusted: true`. `Some(EgressPolicy::default())` is the Node core's `egress: true`. Every request
goes through `SafeFetch` (the port of `safe-fetch.ts`, the same rules and codes):

- **Its own DNS lookup inside the connect** (reqwest's `dns_resolver`): the addresses that were
  judged are the ones connected to, so a name cannot resolve one way for the check and another
  for the connect. One bad address condemns the name; a name with no address is a `dns`
  failure. No proxy from the environment is used (a proxy would resolve the name itself), and a
  connection is never reused across requests.
- **Addresses**: loopback, private, link-local, CGNAT and benchmarking ranges are refused unless
  `allow_private_network`; cloud metadata (169.254.169.254, 100.100.100.200, 192.0.0.192,
  fd00:ec2::254), "this network", documentation, multicast, reserved, the 6to4 relay, discard,
  Teredo and anything outside IPv6 global unicast are refused ALWAYS; IPv4 inside IPv6 (mapped,
  compatible, NAT64, 6to4) is judged as the IPv4 it is; an IPv4 written with a leading zero is
  not an address. An IP literal in a URL is judged by the URL check (the URL parser already
  normalizes decimal, hex and octal forms).
- **Lists**: `deny` wins over `allow`; a non-empty `allow` is exclusive; patterns are a host, a
  `*.example.com` (subdomains, not the apex) or an IP / CIDR - a CIDR on `deny` also judges the
  addresses a NAME resolves to.
- **The request**: https on 443 and GET / HEAD by default (`protocols`, `ports`, `methods`
  widen it); no credentials in a URL; at most `max_redirects` (3) redirects, each judged again,
  never https → http, `authorization` / `cookie` / `proxy-authorization` dropped on a move to
  another origin, `RedirectMode::Manual` / `Error`; one time limit (`timeout_ms`, 15 000) over
  the headers AND the body; `max_response_bytes` (2 000 000) on what is read AFTER gzip /
  deflate / brotli decoding (a declared length over it is refused before the body is read);
  `ca` adds a PEM root for a server behind an internal CA - verification is never switched off.
- **What it says**: an `egress.request` event per request, allowed (with its `status`) or
  refused (with `reason: "<code>: <message>"`), its `url` origin and path only - a query can
  carry a secret. A refusal is the tool's error, so the model can choose another source.
- **The gate**: `web_fetch` is read-only for the approval gate only when `allow` names the hosts
  it may reach - an open-internet GET can leak data through its URL, so it asks like a write.
- `create_web_fetch_tool(&WebFetchOptions { policy, fetch })`: `fetch` (a `WebFetchFn`, the
  Node core's `IWebFetchOptions.fetch`) is a fetch of your own, already bound to a policy,
  used instead of the safe fetch - its response built with `SafeResponse::from_parts`. The
  `policy` then only decides whether the tool is read-only.
- A tool of your own named `web_fetch` in `tools` wins. A helper the model starts and a graph
  node never mount a `web_fetch` of their own: they reach the network only through their
  caller's tools, given by name.

#### Asking about a site, and a site's own headers

Both are off by default; without them the tool, its schema and its description are as above.

```rust,no_run
# use dudko_agent::{AgentConfig, EgressPolicy, EgressSiteHeaders, SiteHeadersSource};
# use dudko_agent::{ToolApprovalConfig, ToolApprovalDecision, ToolApprovalMode};
# use std::sync::Arc;
# fn read_key() -> Result<String, String> { Ok(String::new()) }
# fn demo(config: &mut AgentConfig) {
config.egress = Some(EgressPolicy {
    allow: vec!["docs.example.com".into()],
    ask: true,
    // "Always": the host is allowed for the agent's life; keeping it longer is the app's.
    on_allow_host: Some(Arc::new(|host| println!("keep {host} in the settings"))),
    site_headers: vec![EgressSiteHeaders {
        host: "api.example.com".into(),
        // Called for every request, so a key can stay in your vault.
        headers: SiteHeadersSource::Read(Arc::new(|| {
            Box::pin(async { Ok(vec![("X-Api-Key".into(), read_key()?)]) })
        })),
        write: true,
    }],
    ..EgressPolicy::default()
});
config.tool_approval = Some(ToolApprovalConfig {
    mode: ToolApprovalMode::AskWrites,
    on_request: Some(Arc::new(|request, _cancel| {
        Box::pin(async move {
            // `request.site` and `request.site_write` say what is asked about.
            println!("{:?} {:?}", request.site, request.site_write);
            Ok(ToolApprovalDecision::deny("there is no card to show"))
        })
    })),
    ..ToolApprovalConfig::default()
});
# }
```

**`ask`**: a host that is not on `allow` is put to the person instead of refused.
`ToolApprovalRequest.site` (`site` on `tool.approval-requested`) is `{ host, url }` from the parsed
URL: the host as it is connected to (another script as punycode) and the address that will be
requested, after `input_sanitizer`. Show these, not `input`, which is the model's words.

- A yes is for this call and this address. With `remember` ("Always") it is for exactly this host
  for the agent's life, and `on_allow_host` is told. A no is kept for the run, and after 3 of them
  the run asks about no more sites.
- Only what a yes could fetch is asked about: a public `https` host on a permitted port. A
  private, loopback, link-local or metadata address, an internal name, credentials in the URL, a
  denied host and `http` are refused without a question, and an approved site is held to public
  addresses also with `allow_private_network`. A redirect to another host off the list is asked
  about the same way.
- It is asked in every approval mode and whatever a rule that allows `web_fetch` says; a rule or a
  mode that refuses `web_fetch` asks nothing. With nobody to ask (no `on_request`, a call outside a
  run) the call is refused and says so. It parks like any approval.
- Without an `allow` list `ask` means nothing, and a `fetch` of your own is asked nothing.

**`site_headers`**: headers the library adds to each request to one exact public host (https, port
443), which the model never sees. A wildcard, an address, an internal name, a URL, a port or a
host listed twice fails `create_agent`, as do headers that change what the request is (`Cookie`,
`Host`, `Content-Type`, `Sec-*`, `Proxy-*`, `X-Forwarded-*`, method overrides and the like). 1 to
20 headers, values of printable ASCII.

- The entry alone allows the host (no `allow` entry is needed); `deny` still wins. The address is
  judged by the same rules as any other before a byte of a header is written.
- A redirect of a request that carries the headers is never followed.
- An answer that repeats a value is masked (`[hidden]`) before anything reads it: the body, title,
  text and headers, in the plain, URL-encoded, JSON-escaped, HTML-entity, base64 and UTF-16 forms,
  also across chunks and at the length cut. The status text is the code's standard phrase. A value shorter than 8 characters is
  sent but not looked for, and so are the values of headers that are public by their meaning
  (`Accept`, `Accept-Language`, `Cache-Control`, `Pragma`, `Prefer`, `Range`, `If-*`, `*-version`):
  put no key under one of those. An answer compressed with something other than gzip, deflate or
  br is refused. A failure of the headers function or of the connection says nothing of its cause.
- A host is written to only with `write: true`. The tool is then `web_fetch({ url, maxChars?,
  method?, body?, contentType? })`: POST, PUT, PATCH and DELETE, a body up to 100 000 bytes,
  `contentType` `json` (default), `text` or `form`. Where no site can be written to, a call with
  another method or a body is refused with nothing sent and nobody asked.
- A write is never read-only: `AskWrites` asks, `ReadOnly` refuses, `Autopilot` (the default) runs
  it, and so does a rule that allows `web_fetch`. `ToolApprovalRequest.site_write` is
  `{ method, url, host, body?, content_type?, headers }`, the header NAMES only; "Always" covers
  the writes to that host and nothing else.
- A `web_fetch` lent to a subagent (`tools`) puts each of its writes to the calling run's approval
  too. A worker's `config` cannot carry `site_headers`: lend it the tool, and the request is made
  on your side.

The model can do with the access whatever the site lets the key do, and a page it reads can tell it
to: give the key the least rights that will do, leave `write` off where reading is enough, and keep
writes asked. Masking stops an answer that echoes a value, not a site that means to disguise it.

### Web search

`AgentConfig.search = Some(SearchConfig { .. })` mounts `web_search({ query, maxResults?,
freshness? })`: a short list of `{ title, url, snippet, date? }` with `untrusted: true`, plus
`summary` (the grounding model's answer, only when no source carries a snippet and none was
filtered out), `note`, `filtered` and `truncated` when they apply. Exactly one of:

- `engine`: a search function of the host's own (`SearchEngine`: the query and `SearchOptions`
  in, a JSON list - or `{ results, usage?, summary?, note? }` - out). Its requests are the
  host's; what it says it spent is charged to the run as a `usage` event of phase `search`.
- `provider: Some("google")`: Google Search through the Gemini API's grounding - one
  `generateContent` call per search with the `google_search` tool (`model`, default
  `gemini-2.5-flash-lite`). Its key is never in the config: `credential_ref` names it in
  `credentials` (the agent's `CredentialStore`), read at EACH call (a rotated key is the one
  sent), sent in the `x-goog-api-key` header to that API only - never in a URL, an event, an
  error or a result (an error that would carry it is redacted). `base_url` replaces the endpoint
  (a gateway of yours that holds the key: `credential_ref` is then optional). Its tokens are
  charged to the run (phase `search`).

The provider's one request goes through the safe fetch under `search_egress_policy`: the allow
list is exactly the API's host, scheme and port, POST only, no redirect, 1 MB and 15 s
(`timeout_ms`), a private address only with `allow_private_network` - whatever `egress` is; the
host's deny list, CA and resolver still apply. What comes back is third-party text: a result
needs an http(s) URL without credentials, every field is cleaned (markup, invisible characters)
and capped, duplicates go, at most 10 results and 6000 characters in all; with `egress` set, a
link the model could not fetch under it is left out (`filtered`), and a grounded result whose
title names a denied site too. A search is read-only for the gate unless `read_only:
Some(false)`. A tool of your own named `web_search` wins; a helper and a graph node never mount
one. `create_web_search_tool(&WebSearchOptions { .. })` builds the tool for a host's own use
(`fetch`: a transport of your own in place of the safe fetch, as the Node core's
`IWebSearchOptions.fetch`).

`create_safe_fetch(&policy)` is the same fetch for a host's own use (`fetch(url, FetchInit)` ->
`SafeResponse`: `status`, `headers`, `url` after redirects, the body by `chunk()` / `bytes()` /
`text()` under the same limits).

## Workspace files

The browser core's workspace (`files/`, through the Dart port): a `VirtualFileSystem` - files by
absolute path (`/notes/a.md`), text or base64, a MIME type guessed from the name, a size limit
(10 MiB by default, `with_max_file_bytes`), kept in a `VfsStore` (`MemoryVfsStore` by default;
a host's own store for anything durable, `with_namespace` to share one) - and the tools over it:

```rust,ignore
use dudko_agent::files::{FileToolsOptions, VirtualFileSystem, create_file_tools};
use std::sync::Arc;

let vfs = Arc::new(VirtualFileSystem::new());
config.tools.extend(create_file_tools(vfs.clone(), &FileToolsOptions::default()));
```

`fs_list` and `fs_read` (read-only: a part of a file by `startLine` / `endLine`, cut at
`max_read_chars`, 50000 by default), `fs_write` (whole or `append`, writes to one path one at a
time) and `fs_delete`; `read_only: true` mounts the first two only, `prefix` renames them. A
path never leaves the root (`..` past it is refused). A write is the event `file.written`
(`path`, `mediaType`, `bytes`), a delete `file.deleted`; the turn's `[done: ...]` record names
the paths written.

## Running code

Behind the cargo feature `sandbox` (QuickJS - quickjs-ng - through the `rquickjs` crate;
QuickJS's C sources are compiled at build time, so the build needs a C compiler). Off by default:
without the feature the crate has neither the tool nor the engine.

```rust,ignore
use dudko_agent::sandbox::SandboxConfig;

config.sandbox = Some(SandboxConfig::default()); // the cores' `sandbox: true`
```

`run_js({ code })` runs a program the model wrote and returns `{ ok, stdout, result?, error?,
truncated, durationMs }`: what it printed (`console.log` / `info` / `debug` / `trace`, `warn` and
`error` with a `[warn]` / `[error]` prefix) and the value of its last expression (an ES module's
default export), as JSON data. Plain JavaScript (ES2023, top-level await, `setTimeout` /
`setInterval`): no Node or browser APIs, no network, no packages, no process, no environment -
and no files unless the agent mounts file tools (below). A guest that throws, loops or runs out of memory is a RESULT (`ok: false`, the
error's name, message and the program's own stack frames), so the model reads it and fixes its
code; a tool error only when the sandbox itself is unusable or the run was stopped.

- Each call runs in a fresh QuickJS runtime on a thread of its own: nothing is kept between
  calls. At most four run at once; the rest wait.
- The limits (`SandboxConfig`, the cores' names): `timeout_ms` (default 5000, 50 to 60000:
  QuickJS's interrupt handler stops the program at it, timers included), `memory_limit_bytes`
  (32 MiB, 16 to 256 MiB: QuickJS's own limit), `max_output_chars` (8000, 200 to 100000: stdout
  and the result together, cut as the guest prints), `max_code_chars` (100000, 100 to 1000000).
  The stack is 256 KiB of QuickJS's own check. `import` / `require` of a package or a built-in
  is refused with a sentence the model can act on; `Atomics.wait` cannot block.
- **Workspace files** (the browser core's binding): when the agent's tools (after
  `available_tools` / `excluded_tools`) include file tools from `create_file_tools`, the guest
  imports or requires workspace modules by relative path (`.js`, `.mjs`, `.json`) and gets the
  async `fs.readFile(path)`, `fs.writeFile(path, text)` and `fs.readdir(path)`, and `run_js`
  takes `entry` (a workspace `.js` / `.mjs` file) instead of `code`. Each operation only when
  the file tool for it is mounted (a read-only mount gives no `fs.writeFile`), and each passes
  the consent gate under THAT tool's name - a rule that denies `fs_write` denies the guest's
  writes. The modules are the ones the program names by a literal path, followed through their
  own imports and read before the run (at most 64, 2,000,000 characters together, each within
  `max_code_chars`); a read or a write holds at most 1,000,000 characters, text only; at most
  500 `fs` calls a run. While the agent serves a call (it may be asking the person) the guest's
  wall clock and the hard stop wait; the time the guest computes still counts. A write the guest
  makes is the run's `file.written`. `SandboxConfig { files: Some(false), .. }` keeps the
  sandbox computation-only whatever is mounted.
- It runs code: not read-only for the consent gate (`ask-writes` asks before each run), and asked
  every time while the run acts on an MCP server's skill. The stage prompts carry the cores'
  sentences about it while `run_js` is the sandbox's own tool. A tool of your own named `run_js`
  wins; a helper and a graph node never mount one of their own (they may be given the caller's).
- `create_sandbox_tool(&config)` builds the tool for a host's own use (computation only;
  `create_sandbox_tool_with(&config, &tools)` binds it to the file tools among `tools`);
  `run_sandboxed(code, limits, &cancel)` runs one program.

## Media

`config.media` (the Node core's `media`) switches on three tools by the models it names:
`generate_image` (`image_model`), `generate_speech` (`speech_model`) and `transcribe_audio`
(`transcription_model`). A model is a ready object (`MediaModelRef::Model`), a full spec
(`MediaModelRef::Spec`) or a stage override inheriting `config.model`'s provider, key and endpoint
(`MediaModelRef::Override`). Over plain HTTP: OpenAI's images (`/images/generations`, and
`/images/edits` with reference pictures), speech (`/audio/speech`) and transcription
(`/audio/transcriptions`); Gemini's images and speech (`:generateContent`, raw PCM wrapped as WAV)
and transcription (the Interactions API); xAI's images (`/images/generations`), speech (`/tts`:
`voice_id` - `eve` by default -, `language` - `auto` -, the codec mp3 / wav / pcm / mulaw / alaw)
and transcription (`/stt`, a form); an OpenAI-compatible server's images and OpenAI's speech and
transcription routes at its `base_url` (a server without a key gets no `authorization`). The key
goes in a header only (`authorization` / `x-goog-api-key`), never in a URL; a provider's error is
its status only (its text can echo what was sent); no redirect is followed; an answer is capped at
48 MiB.

```rust,ignore
config.media = Some(MediaConfig {
    image_model: Some(MediaModelRef::Spec(ProviderModelSpec::new("openai", "gpt-image-1"))),
    transcription_model: Some(MediaModelRef::Override(StageOverride {
        model: Some("gpt-transcribe".into()),
        ..Default::default()
    })),
    max_calls: Some(10), // per run; 0 = no cap
    ..Default::default()
});
```

The files go to the RUN'S OWN DIRECTORY, `<sandbox_root>/<run id>/media/` (`sandbox_root`
defaults to `<temp dir>/agent-sandbox`), removed when the run ends unless `keep_sandbox` - or to
`media.dir` when the host names one. The runs inside a run - a helper's, an in-process or worker
subagent's, a graph node's - write into the directory of the run the host started, which alone
removes it, so the caller can read a file they made (a child that should keep its files
elsewhere names its own `media.dir`). A name is the tool's (`image-<id>.png`), never the model's;
a file is created new, never replaced; what is written is checked by its bytes (PNG / JPEG / GIF /
WebP, MP3 / WAV / OGG / FLAC / AAC / M4A / WebM; never SVG) and its size. A file a tool reads
(`transcribe_audio`'s `path`, `generate_image`'s reference `images`) must be a file of that
directory once symlinks are resolved on both sides; its size is checked before a byte is read.
Every call counts against `media.max_calls` for the run (`MediaBudgetError` past it), is bounded
by `media.timeout_ms` and the run's stop, and reports its usage in a `usage` event of phase
`media` (`mediaCalls`, `imagesGenerated`, `speechCharacters`, `transcriptionSeconds`). Events:
`media.generated` (kind, path, type, size, model, the references used - paths, never pictures)
and `media.transcribed`.

Audio among `RunOptions.files` is transcribed with `media.transcription_model` before the first
stage and joins the goal as fenced, untrusted transcripts; without that model such a run is
refused before any event. `media.view_generated`: a picture `generate_image` made is shown to the
executor's model ONCE, in the request after its call, when that model's adapter carries pictures
and the model reads them (or the host says `true`); later requests and the call journal carry the
path only.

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
carries on. A helper and a graph's node write no record of their own.

**A message and the graph's nodes at work.** In the Orchestrator mode a message waits for the end of
the wave, where the graph editor weighs it (`revise_on`). **Decided first, then delivered**: it
stays queued until the editor's decision (keep, edit, finish, a refused edit) is on record - the
decision and the wave that is over, the snapshot, then `message.delivered`. A run stopped before
that (the call not answered, its edit still waiting for the approval) or parked by a node of the
wave hands the message back in `RunResult.undelivered`, and a resume that is given it asks the
editor at that same boundary; a stop never waits for the snapshot's write. A call that fails decided
nothing: the next wave's end asks again, until the editor failed twice in a row: then a message
alone does not make it asked any more (a call made for another reason still carries it, and one that
succeeds starts the count again). With `Message` out of `revise_on`, or no edits left, the message
waits for the answer (`at: final`); when no answer is written (`Synthesize::Off`) it is
`undelivered`. A checkpoint of a graph at work keeps the messages still waiting (the last of
`user_updates`, marked in `orchestrator.queued`): a run resumed after a crash puts them back in its
queue, before what you send to it (`message.queued` is said again), so do not send them again. With
`OrchestratorConfig.steer_nodes: Some(true)` (**off** by default) it also reaches the nodes at work,
each at its own next tool-calling round (their `message.delivered`, `at: "round"`, comes inside
`subagent.event`). The message is then taken as the wave ends, before the editor is asked, not once
it decided. A node past its last tool round, or a subagent worker, does not see it. Because several
nodes read one message, they are told to apply only what changes their own task and to start no new
work for it; the graph editor is told which nodes read it, which tools that change something each of
them called since (names only), and that new work is its to add, once. **"At most once" across nodes
is an instruction to the models, not a guarantee**: a small model may still mail the person a
message named from several nodes. Before turning it on, put a tool that must not run twice behind an
approval, or make it idempotent. With `Message` out of `revise_on`, or no edits left, nobody adds
the new work, and the answer is written knowing the message. A message a node read is not in
`RunResult.undelivered`: when the run is stopped before the boundary it is in no list, even if
nobody acted on it. With a [call journal](#the-call-journal) what a node was told is on record with
the reply to the request that carried it: a resume tells the node the same at the same round, so a
write it made after reading is answered from the record, not made again, while the run's settings
stay the same. A message sent to the resumed run waits until the node's record is over. A resume
does not keep everything:

- The graph editor is not asked about a message a node read before the stop: new work it asked for
  is not added, and the note of who read it and what they changed is gone. Send the message again
  if that work matters.
- A run stopped while the model is still answering the request that carries the message loses it:
  nothing is on record, and it is not in `undelivered`.

The journal keeps the text of the message, once for each node that read it.

### The call journal

Without a journal a resumed run repeats the step that was in flight from its start, and a tool
that step had already called is called again. A store that answers `journal()` (a `RunJournal`:
`append`, `load`; `MemoryRunStore::with_journal()` is the in-memory one) closes that: the run
records every model reply BEFORE the tool calls in it run, and every tool result when the tool
returns; a resume loads the record and answers the same calls from it - the tool is not called
again, the model is not asked again.

- A recorded reply is replayed only for the same request (the stage and a hash of the request),
  a recorded result only under the same reply, for the same tool with the same arguments.
  Anything else runs live and the run says so (`journal.diverged`).
- A replayed tool call still counts against the run's tool budget and passes no consent gate
  (the person answered the first time). The built-in tools run again, except `ask_user`, whose
  answer is replayed.
- Replayed model usage is added to the RUN's total only: no `usage` event, nothing on the
  agent's total (it was counted when it was spent).
- The journal is fail-closed: an entry that cannot be written ends the run as FAILED
  (`Error::Journal`, `JournalError`) before the tool runs, or before its result reaches the
  model; a journal that cannot be read refuses the resume; with a journal the first snapshot
  (`on_run_start`) must be written too. A fresh `run_id` that already has journal entries and
  no snapshot is refused.
- The closing snapshot of a journaled run that failed or was stopped inside a step is the run as
  it stood when that step STARTED (so the journal's positions match on the resume), and carries
  the conversation (`history`), which the resume uses instead of the memory's.
- Entries a newer writer added and this crate does not understand are left out with a warning.

The entry shape is the Node core's (`kind: "model" | "tool"`, positions `<segment>.<n>` and
`<segment>.<n>.t<i>`); the hashes are of THIS crate's requests, so a journal is replayed by the
core that wrote it.

A reply's tool-call parts (and its end) are held back in the stream until the reply is on
record. The crate's own tool loop runs tools only after the stream has ended, so a whole run
cannot tell the difference; the hold is what keeps the promise for any consumer of a
`JournaledModel`'s stream that acts on a tool call as it arrives, and it is tested there, at the
stream (`src/agent/journal.rs`).

A helper's run (`spawn_subagent`) and an in-process subagent's run write no snapshot of their
own, and their calls go into the journal of the run the host started, under the call that
started them (`<call position>/c<k>/...`): a resume runs that call again (it is not recorded
itself), and the run inside it replays from the journal. So do the calls of a graph's node, under
its visit (`g/<node>#<visit>/c0/...`): a visit that finished is answered from the run's snapshot,
one that was cut short replays its own calls. With `steer_nodes` the entry of a model call also
holds, in `told`, the text of the messages the person sent that the node was told just before it.

### Parking a run

With a journal a run can WAIT for something from outside it - a person's answer, a job's
result - without holding a process: it parks, and a later resume goes on with the answer.

- A tool returns `Err(defer_result(note))` (`deferResult()`): its call is on record as
  pending (`kind: "pending"`), the model is not asked again, and at the end of the tool round
  the run parks. A remote subagent's dispatch may answer the same. Without a journal (or for a
  call the run's model did not ask for) the call fails instead, saying so.
- The approval handler answers `ToolApprovalDecision::park()`: the question is on record with
  a stable id (`tool.approval-resolved` with `parked: true`), and the run parks the same way.
  Without a journal that is a denial ("cannot park: ..."). The request names the run
  (`runId`).
- The `ask_user` handler answers `AskUserAnswer::Park` (the Node core's `{ park: true }`): the
  call is pending, its item's id is the question's (`user.question-asked`) and its `note` the
  question with its options and how to answer. The answer, `{output: {choice: [...]} | {other}
  | {declined: true}}` or `{error}`, is checked against the question as a live one is
  (`user.question-answered`; one that does not fit is `invalid-answer`, an error
  `handler-error`) and worded for the model. Without a journal the question counts as not
  answered (`reason: "cannot-park"`).
- An MCP skill's consent card (`load_skill`, `read_skill_file`) answered `park()` parks the
  same way, with a stable id and the skill on the request; the answer decides the skill. A card
  the planner's pick raises is not a tool call and cannot wait: there `park()` is a refusal
  ("cannot park: ...").
- A model call a tool makes itself through `ToolRun::model(model, stage)` (the Node core's
  `.m<k>`): under the run's shared limits, and with a journal recorded under the tool's call
  (`<call position>.m<k>`); a resume that runs the call again (its reply replayed) answers it
  from the record.
- A graph's node that parks (its own call, a question, or a subagent worker of the host's) is no
  finished visit: the rest of its wave ends, nothing after it starts, and the run parks before the
  graph editor is asked. The resume goes on inside that node with the answer.
- A helper's or an in-process subagent's call that parks parks the run that called it. An
  in-process subagent parked by a journal of its own (the calling run has none) is an error: only
  the run the host started can wait.
- A parked run writes its snapshot with status `waiting` and `parked` (`ParkedRun`: `run_id`,
  `items`, `at`) through `on_run_park` (default `on_step_complete`), emits `run.parked`
  (`items`, `at`) and `run()` returns with `parked` and an empty `final_text`. That write is not
  best-effort: a store that refuses it fails the run.
- Resume with `resume_from_run_id` and `answers` (by item id): `{output}` or `{error}` for a
  tool item, `{approved, reason?, remember?}` for an approval. They are checked before anything
  of the resume happens: an id nothing waits for, a wrong shape, `answers` without a journal or a
  `waiting` run resumed without one are errors (`park_answer_problem` is the check). An answer
  goes on record (a tool entry `answered: true`, or an `answer` entry) before the run goes on;
  an item without an answer parks the run again; an answer the resumed run never reached is
  logged.
- `output_sanitizer` (the Node core's `outputSanitizer`: `(tool name, output) -> output`, async,
  idempotent) is the host's redaction of what a tool hands the model. A parked call's answer goes
  through it after it is cleaned and before it is recorded and shown (an `ask_user` answer: the
  words the tool made of it); an MCP tool's result before its content is flattened - the raw
  content and the structured content each in a call of their own, whether the call failed read
  first. An `Err` leaves `OUTPUT_SANITIZER_PLACEHOLDER` (`[output redacted: sanitizer failed]`)
  in place of the output; an MCP failure stays a failure. Native tools bypass it, as in the Node
  core.
- `input_sanitizer` (the Node core's `inputSanitizer`, the same `(tool name, input) -> input`,
  async, idempotent) is the host's redaction of a tool's input. An MCP tool's arguments go
  through it before they are sent (anything but an object is sent as `{"value": ...}`; an `Err`
  sends `{"_redacted": "inputSanitizer failed"}` and logs `[mcp] <tool>: inputSanitizer threw -
  ...; input replaced with placeholder`). What a step's `step.tool-call` events and its trace
  show, an approval request and a parked item show the sanitized input; an `Err` there leaves
  `INPUT_SANITIZER_PLACEHOLDER` (`[input redacted: sanitizer failed]`), the executor's with a
  `log` warning (`[executor] inputSanitizer threw for <tool> - ...; event input redacted`). A
  tool defined in code runs on the input the model gave, as in the Node core.

### Resuming a graph

An Orchestrator-mode run is resumed as well (the Node core's `IOrchestratorSnapshot`, the
snapshot's `orchestrator` part): every visit of a node that finished is a checkpoint
(`on_step_complete`) written before the graph goes on, and so is every applied edit. The part
holds the planner's graph and definition, the finished visits in order (`nodeId`, `visit`,
`text`, `route`, `reason`, `failed`, `untrusted`), the applied edits (`versions`, and
`revisions`: what the engine was handed at which wave) and the last wave boundary passed
(`wave`). A resume starts the engine again on the recorded definition: a visit on record is
answered from its record (its node does not run, its route is not asked again, the untrusted
tools it followed still taint the next edit), the recorded edits are handed to the engine again
at the same waves (announced again as `orchestrator.edit` with status `applied`; the editor is
never asked about a boundary the run had passed), and the rest runs live. A graph's record the
resume cannot place (a revision without its wave or version, a version without its graph) is
refused when it is read. A node's own run is not journaled: the graph is replayed by its visits.

A graph's node may run on a subagent the host defined (`create_subagent_tool`): the catalogue
lists such a tool and each of its profiles under WORKERS (`writer`, `writer:fast`; `remote` when
it runs elsewhere), never under TOOLS, and a node that names one is that tool's call
(`{ task, profile }`) through the run's own wrapper - its consent gate and call budget. A
remote worker's answer is untrusted: the next edit of the graph is tainted by it. A node on a
worker with routes picks its route with the run's own route call, as the Node core does.

### Running on many workers

Two scale-out hooks, as in the Node core: the host brings the store, the crate only drives it.

`config.run_lease` (`RunLease`: `acquire`, `renew`, `release`, and `ttl_ms` / `owner`): one
worker at a time owns a run. The lease is taken before a run - fresh or resumed - does
anything (its snapshot is read under it), renewed every `ttl_ms / 3` and released at the end.
An acquire that answers `false` or fails ends the run before it starts (`Error::RunLease`,
`lost: false`, nothing ran, nothing was written). A run whose future you drop stops renewing and
gives the lease up. A renew that answers `false`, fails or does
not answer before the lease runs out stops the run at once - its tool calls included - and
everything it would still write: no checkpoint, no closing snapshot, no journal entry, no
resume record (`Error::RunLease`, `lost: true`, after one `lease.lost` event with `owner`,
`reason` - `refused` | `error` | `expired` - and `error`). A lost lease is not released: another
worker may hold it. Every snapshot written under a lease names its owner (`leaseOwner`), so a
store can refuse a write of anyone else. `ttl_ms` defaults to 30 000 (1 000 to 2 147 483 647);
`owner` to a random id per agent (`Agent::lease_owner`); a lease that cannot work is refused by
`create_agent`. A helper, a graph node and an in-process or worker subagent run under their
caller's lease: one in their config is dropped.

`config.shared_limits` (`SharedLimits`: `before_model_call`, `after_model_call`): every
language-model call asks first - the planner, the replanner, the executor and its tiers, the
synthesizer, the compaction summaries, a graph's route call, a helper's, a node's and an
in-process subagent's calls (those carry the root run's id, and ask the calling run's hooks when
their own agent has none), and a worker subagent's (asked over its channel, under the root
run's id). `before_model_call` gets a `ModelCall` (`run_id`, `stage`,
`provider`, `model_id`, `estimated_input_tokens`, `max_output_tokens`) and may wait, or refuse:
the call is never sent and fails with `Error::ModelCallRefused`, which nothing retries or
escalates. `after_model_call` is told, once per call let through, what it used and whether it
finished; it is not awaited, and its error is only logged. A call replayed from the journal never
reaches the hooks. Decision models and the search grounding call do not go through them.

The compaction summaries are journaled too (stage `compaction`): a resume replays a summary
from its record instead of asking for it again.

## Undoing what a task did

A run given a journal keeps what it takes to put its changes back. It is off by default: without
one nothing is kept, and what a model is sent is the same. An `UndoDesk` holds the journals, one
per task of yours: the id is yours, and `open` gives the same journal for an id it already holds
(`drop_task` first, to start a task over).

```rust,no_run
# use dudko_agent::{Agent, RunOptions, TaskUndoOptions, create_undo_desk, render_task_undo};
# async fn demo(agent: Agent) -> dudko_agent::Result<()> {
let desk = create_undo_desk(TaskUndoOptions::default())?;

agent
    .run(
        "Tidy the notes",
        RunOptions {
            undo: Some(desk.open("tidy-1")),
            ..Default::default()
        },
    )
    .await?;

// What would be put back, and what cannot be: show it.
let plan = desk.undoable("tidy-1", None);
if let Some(report) = desk.undo("tidy-1", plan.as_ref(), None).await {
    println!("{}", render_task_undo(&report));
}
desk.forget_undo(Some("tidy-1")); // its chat was deleted: let the saved versions go
# Ok(())
# }
```

**What can be undone.** Only what a tool says it can, and saved before it changed it:

| Tool | What is put back |
| ---- | ---------------- |
| `fs_write`, `fs_delete` (`create_file_tools`) and what `run_js` writes into the workspace | the file as it was, or its absence |
| `save_skill`, `forget_skill` (`config.learning`) | the lesson as it was, in its store and for the agent that wrote it |
| your tool, marked `with_undo` | whatever its way back does |

Everything else that may change something - an MCP server's tool, a tool without the mark,
`generate_image`, a subagent tool of your own (with whatever its agent writes, also through a tool
of yours that a child on a worker calls) - is counted as **cannot be undone**, with the number of
calls and the tool's name (an MCP server's own names are left out). Read-only tools are not
counted. What a helper started with `spawn_subagent` and the nodes of the Orchestrator mode change
belongs to the task like the rest.

**Files.** Writes of one file with nothing written between them are kept as one version, from
before the first to after the last; where someone else wrote in between, each step goes back on
its own. A write that failed is judged by the file: as it was - nothing of the task's; holding the
words - put back like any other; anything else - "cannot be undone, may have taken effect". A
deletion that failed is never taken as made: a file that is gone may be your own doing, and is not
brought back. A lesson whose write failed is judged by its store the same way.

A file is one thing by its workspace and its path: one path in two stores, or in two namespaces of
one, is two files, and two `VirtualFileSystem`s given the same store (one `Arc`) and namespace are
the same workspace. While a journal holds a way back in a workspace, changes of one of its files
made by the file tools, by `run_js` and by an undo take turns, a run's without a journal too (one
already going when the first such change began took none). Your own `VirtualFileSystem::write` and
`delete` take none: one made while an undo puts the file back can be written over. A task's change
and a way back wait for every change of the file that is going, and take their turns in the order
they ask; a change of a run with no journal waits only for one of them that has its turn, never for
one still waiting: it goes first. A change that is waiting its turn is not made once its run is
stopped. With no journal there a write does nothing but write, and a slow
store holds up no other workspace. **Share one store for
one set of files.** Two store objects are two workspaces even over the same files (a store made for
every run, say): a write made through one while an undo puts the file back through the other can be
written over, and what an undo put back through one is unknown to the other, so a change made before
it through that other one is left: `changed`, or `partly` where the same task's later change of the
file went back. One store object is taken to hold one set of files for its life: a store of yours
that switches projects under itself cannot be told apart from itself, and an undo would write one's
text into the other.

**Lessons of your own store.** Writing over a lesson is undoable with any `SkillStore`. A new
lesson goes back by `remove` and a forgotten one by `save`, and what your `remove` takes with it
cannot be known here: such a change is undoable only when the store says
`removes_only_what_it_saved` (`MemorySkillStore` does). While a journal holds a way back of a
store's lessons, changes of one lesson of it and its undo take turns, so an undo does not write
over a save made through `save_skill` or `forget_skill` that it did not see. What you write into
the store yourself takes no turn: made while an undo writes a lesson back, it can be
overwritten.

**Your own tool.** Say before a call whether it can be undone, and record each change before you
make it. The way back compares what is there with what the change left, and puts the earlier
version back only when they are the same:

```rust
use dudko_agent::{
    AgentTool, TaskUndoKind, UndoOutcome, UndoableChange, define_tool, tool_undo_of, with_undo,
};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

type Cards = Arc<Mutex<HashMap<String, String>>>;

fn rename_card(cards: Cards) -> AgentTool {
    let schema = json!({
        "type": "object",
        "properties": {"id": {"type": "string"}, "title": {"type": "string"}},
        "required": ["id", "title"]
    });
    let tool = define_tool("Rename a card.", schema, move |input: Value, ctx| {
        let cards = cards.clone();
        async move {
            let id = input["id"].as_str().unwrap_or_default().to_string();
            let title = input["title"].as_str().unwrap_or_default().to_string();
            let before = cards.lock().unwrap().get(&id).cloned().unwrap_or_default();
            if let Some(undo) = tool_undo_of(&ctx) {
                let (cards, id, before, title) =
                    (cards.clone(), id.clone(), before.clone(), title.clone());
                let name = format!("card {id}");
                let size = before.encode_utf16().count();
                undo.record(UndoableChange::new(TaskUndoKind::Other, name, size, move |_gave_up| {
                    let (cards, id, before, title) =
                        (cards.clone(), id.clone(), before.clone(), title.clone());
                    async move {
                        let mut cards = cards.lock().unwrap();
                        if cards.get(&id) != Some(&title) {
                            return Ok(UndoOutcome::Changed); // someone else's work: leave it
                        }
                        cards.insert(id, before);
                        Ok(UndoOutcome::Undone)
                    }
                }))?;
            }
            cards.lock().unwrap().insert(id, title);
            Ok(json!("renamed"))
        }
    });
    with_undo(tool, |input: Value, room| async move {
        let name = format!("card {}", input["id"].as_str().unwrap_or_default());
        room.fits(1_000, TaskUndoKind::Other, &name)
    })
}
```

The mark is a promise: a change the tool makes and does not record is taken as not made. The
check is asked of the thing the call will record, by its kind and name (`fits`), or of the change
itself where it has a key or a way back of its own (`fits_of`): a thing with a version that was let
go takes no more.

`record` answers with an `UndoRecord`. Where the tool learns what came of the change, say it:
`settle(UndoMade::Made)`, `NotMade` (dropped from the journal) or `Unknown` (never undone, and
told as one that may have taken effect). The first word counts; with none, a change is made when
the call ends well and unknown when it fails. A way back that does the work of another tool names
it (`with_inverse`: a thing that was created is removed again by your delete tool), `with_key`
tells apart two things of one name, and `joining` lets consecutive changes of one thing be kept
as one version. The way back is given a `CancellationToken`, cancelled when the undo stops
waiting for it: one that is still waiting for something of its own (a lock, a queue) should then
do nothing and return `Error::aborted()`, which is not counted as a failure; one already at work
goes on.

**Said before the call.** Where a person is asked about a call, `ToolApprovalRequest.undoable` (and
the `tool.approval-requested` event) is `true` when it can be undone, and `false` (left out of the
event) when it cannot - also when the earlier version does not fit the limits. A host that runs
some writes without asking because they can be taken back decides by this field. A call that was
allowed as undoable makes no change that can no longer be one, on a run resumed later too: a call
that cannot be kept at all (the run was resumed without a journal, after a restart, say) is not
run, and a change the journal has no room for fails that `record`. What the call had made before
such a refusal stays, on the journal. What the
way back takes counts too: where your rules refuse `fs_delete`, writing a new file is not
undoable, and writing one that was there is.

**What your rules refuse** is not put back behind their back: give `undoable` and `undo` an
`UndoDenies` (`Arc::new(|tool| …)`, `true` for a tool you refuse; one that panics refuses it). A
change that takes such a tool is kept back, and so are the earlier changes of its thing, which are
reached only through it; the later ones go back. A report names a thing once: as `partly` when some
of it went back, else by what came of it - `denied` only where nothing else did, so it hides no
`changed` or `failed`. The plan of `undoable` lists a thing once too: `items` go back, `partly`
only in part, `denied` and `lost` not. A file changed through two store objects is two things: each
that goes back is listed, so its path can be there twice. Where something stays, the two are told
as one if they may be one file - the same path and namespace, in stores not certainly apart (two
`MemoryVfsStore`s are; of a store of your own nothing is known) - and each on its own if they
cannot be. The plan cannot tell whether two that may be one are, so it lists such a pair once,
in `partly`: where they are one, only the later change goes back, and where they are two, both
do. **Offer the undo when `items` or `partly` is not empty.**

**An undo** stops the task's runs first and waits for them (`wait_ms`), then puts back its own
changes, the last first. It waits at most `wait_ms` for any one of them too: one that has to wait
for another write of the thing, or whose way back does not end, is `busy`, the earlier changes of
that thing stay with it, and the rest goes back. A way back still waiting its turn then is not made
later, and until then it holds up nobody: a run with no journal changes the thing meanwhile. One
already at work goes on, and the next `undo` says what came of it without starting it a second time
(one that has failed meanwhile is started anew). The task is closed: it changes nothing more, and a
run given its journal afterwards is cancelled. The report is built from what was found and done, by
no model: `undone`, `already` (as before), `partly` (some of a thing's changes went back and others
did not: it is neither as before the task nor as the task left it), `changed` (not as the task left
it - changed since by the person or another task, or the task's write failed: left as it is. What
looks as before only because a later task changed it, or a file that may be it, is `changed` too,
and is judged again once that task is undone; and an earlier step of a thing that looks as before
says nothing while a later one is still `busy`, `failed` or `denied`: its version is kept and it is
judged again), `busy` (still being changed - by a call of the task, by another write or by the way
back itself -, or written by the task after the plan was read: ask again), `denied`, `unavailable`,
`failed` (another `undo` calls the way back again, so have yours look at what is there before it
acts), `lost` (the version from before the task is not kept: the thing is left as it is, and an
older version of it is not put in its place), `irreversible`, and `before` (changes an earlier undo put back, not touched
again). `ask_again` says that something of a `partly` thing was `busy`: another undo in a moment may
do more. A call whose result comes later (`defer_result`, or a helper it started that waits for an
answer) is settled when the answer is in. An undo before that lists what the call itself recorded as
`busy` (what a helper of it had already finished is on record under the helper's own calls, and goes
back at once); the task is closed then, so no answer can reach the call, and the next undo puts
those changes back as it finds them - one whose earlier version is gone is `lost`. `render_task_undo`
says it in English. `desk.undone(id)` is set once an undo has put something back: how many changes
went back and how many did not.

**A way back that never returns** (a store call of its own that hangs, say) keeps the turn of its
file or lesson: the undo reports it `busy`, but later changes of it by the file tools, `run_js`,
`save_skill` and `forget_skill` wait as long as that takes, or until their run is stopped.
`forget_undo` and `drop_task` do not free it. A task's change that never returns keeps the turn the
same way. One of a run with no journal holds an undo (`busy`) and the tasks' changes of that file
or lesson; of a file it also holds the later `fs_write` calls of that path through the same file
tools, which write one path one call at a time, with or without an undo.

**Limits.** In memory only: after a restart nothing can be undone. 8 000 000 characters of saved
versions a task, 24 000 000 in all, 200 changes a task, 24 hours (`TaskUndoOptions`; a computer's
sleep counts, and what expired during one is let go of before anything next looks at it, though its
text may stay in memory until then). A version that expires, or that `forget_undo` lets go of, after
an undo stopped waiting for its way back is listed as `lost` by the next undo, although it may still
be put back. `drop_task` lets go of a task you no longer have, and dropping the desk lets go of all,
what a journal or a run you still hold had kept too - once an undo that is going has ended. **Drop
the tasks you no longer offer to undo:** nothing else lets go of a finished one. Its versions take
the room all tasks share until they expire, and while that room is full a new change is not
undoable; its journal, with the names and calls it saw, stays until `drop_task`, however many there
are.

The journal is the host's: `undo` asks nobody, so
ask the person first - `items` and `partly` are what it would touch - and give it the plan you
showed them, so that nothing written after that is taken back unseen. The undo goes straight to the file system and the skill store - it does not
pass the consent gate, and it emits no event.

## Storage

`dudko_agent::storage` is the storage layer's set of ports: chats and their messages, the agent's
session context, runs and their journal, a file catalogue, a byte store, skills, lessons, memory
facts, settings, the search index and its vectors. It follows the
[storage contract](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol/storage)
that the Dart and TypeScript stores follow: one data model, the same rules (every operation one
transaction, deletes leave tombstones, keyset paging, a chat saved by two windows is merged).

- A backend implements the port traits (`ChatPort`, `MessagePort`, ...), together
  `StorageBackend`, for an embedded database or a server one. Every operation takes an `Owner`:
  `Owner::local()` on a device, the signed-in user on a server; owners never see each other's data.
- A stored value may nest arrays and objects 1,000 deep; a deeper one is refused
  (`invalid_argument`). Code that clones or serializes a value that deep needs the stack for it.
- `MemoryStorage` keeps everything in memory, for tests and short-lived use.
- `storage::conformance` puts a backend through the contract's shared scenarios.

```rust
use dudko_agent::storage::{ChatPort, ChatPut, Id, MemoryStorage, Millis, Owner, RecordKey};

# async fn demo() -> Result<(), dudko_agent::storage::StorageError> {
let store = MemoryStorage::new();
let me = Owner::local();
let chat = ChatPut {
    key: RecordKey::new(Id::new("trip")?),
    title: "Trip".into(),
    created_at: Millis::new(0)?,
    content_at: Millis::new(0)?,
    usage: serde_json::Value::Null,
    source: None,
};
store.put_chat(&me, chat).await?;
assert!(store.get_chat(&me, &Id::new("trip")?).await?.is_some());
# Ok(())
# }
# tokio::runtime::Runtime::new().unwrap().block_on(demo()).unwrap();
```

The agent's own memory uses them through [`PortContextStore`](#the-agents-session-context), and
the gateway can keep its runs and conversations in them: see
[Runs and conversations in the storage ports](#runs-and-conversations-in-the-storage-ports).

### In a SQLite file

With the cargo feature `storage-sqlite` (off by default), `storage::sqlite::SqliteStorage` keeps
all of it in one file. SQLite's C sources are compiled in, so the build needs a C compiler.

```sh
cargo add dudko-agent --features storage-sqlite
```

```rust,ignore
use dudko_agent::storage::sqlite::SqliteStorage;
use dudko_agent::storage::{ChatPort, Owner, PageRequest, StorePort};

let store = SqliteStorage::open("data/agent.db").await?;
let chats = store.list_chats(&Owner::local(), PageRequest::default()).await?;
store.close().await?;
```

- **Several processes** may open one file: each write waits its turn
  (`SqliteOptions::busy_timeout`, 15 seconds unless you say otherwise, counted from when the call
  was made). Change notices (`StorePort::notices`) tell of this process's own writes only.
- **One SQLite** per file in a process: if your program also opens the store's file itself, do it
  with the same SQLite (the one `rusqlite` compiles in) and not while a store is being opened.
- **Blobs** are files in a directory beside the database (`agent.db-blobs`), on the disk before
  the row that names them is committed. Back up or move both together. The directory belongs to
  that one database: two that share one delete each other's blobs.
- **Deleted data does not stay** in the files: freed space is filled with zeros, and the
  write-ahead log is emptied when the store has been idle and when it closes.
- **Versions:** an older store is migrated when it is opened; one a newer release wrote is refused
  (`schema_too_new`) and left untouched.
- **The same file as in Dart:** the schema is that of the Dart package
  `dudko_agent_store_sqlite`; a file either made opens in the other.

### Search

`storage::search` searches files and past chats: BM25F over the text of each piece and its title,
and, when you bring vectors, a second ranking by meaning merged with it. It calls no model. The
words (tokenizer `t1-basic`) and the order of results are the storage contract's, the same as the
web app's search; there is no stemming, and a script written without spaces is matched by pairs
of characters.

```rust
use std::sync::Arc;
use dudko_agent::storage::search::{Content, Query, StoredSearch, TextFormat};
use dudko_agent::storage::{DocKind, Id, MemoryStorage, Owner};

# async fn demo() -> Result<(), dudko_agent::storage::StorageError> {
let store = Arc::new(MemoryStorage::new());
let mut search = StoredSearch::open(store, Owner::local()).await?;
let note = Content::File {
    path: "/notes/garden.md".into(),
    format: TextFormat::Markdown,
    text: "# Garden\n\nWe plant tomatoes in May.".into(),
};
search.put(Id::new("file:/notes/garden.md")?, "v1", &note).await?;
let hits = search.search(&Query::new(DocKind::File, "tomatoes"));
assert_eq!((hits[0].from, hits[0].to), (1, 3));
# Ok(())
# }
# tokio::runtime::Runtime::new().unwrap().block_on(demo()).unwrap();
```

- `StoredSearch` keeps the index in the backend and reads it back; `stamp` tells it which state of
  a source a document was made from, so only what changed is put again. `SearchIndex` is the same
  index in memory only.
- For search by meaning, embed the texts `without_vector` lists, keep them with `put_vectors`, and
  put the query's vector in `Query::meaning`.
- It does not cap what you give it: how large a file or how many chats to index is yours to
  decide.

### The agent's session context

`storage::PortContextStore` is `AgentConfig::memory` on these ports: a session's messages are kept
in your backend, for one owner, a message per item.

```rust
use std::sync::Arc;

use dudko_agent::storage::{MemoryStorage, Owner, PortContextStore};
use dudko_agent::{ContextStore, StoredMessage};

# async fn demo() -> Result<(), dudko_agent::Error> {
let store = Arc::new(MemoryStorage::new()); // or a SqliteStorage
let memory = PortContextStore::new(store, Owner::local());
// config.memory = Some(Arc::new(memory));
memory.append("trip", StoredMessage::new("user", "A week in June")).await?;
assert_eq!(memory.load("trip").await?.len(), 1);
# Ok(())
# }
# tokio::runtime::Runtime::new().unwrap().block_on(demo()).unwrap();
```

If your conversations are in the files of `FileGatewayStore`, name their directory and they are
still read:

```rust,ignore
let memory = PortContextStore::new(store, Owner::local()).with_files("gateway-data/memory");
```

- A session the backend holds nothing of is read from its file, `<session>.json`. The first
  message added to it brings the whole conversation into the backend, and the file is not read
  again.
- The file is not rewritten. An empty `<session>.json.moved` beside it marks it as moved, so the
  directory has to be writable. Delete the directory when you no longer need it; `clear` removes a
  session's file and mark itself.
- The files are a copy as of the move: an older program that reads them does not see later
  messages, and what it writes there is not read here.
- One process at a time may move a directory's sessions, as with `FileGatewayStore` itself.
- Delete a session through this store while it has a file: the ports know nothing of the files.

The agent's own memory is `MemoryStore` unless you set this one. The gateway has an option of its
own for its conversations:
[Runs and conversations in the storage ports](#runs-and-conversations-in-the-storage-ports).

### In Postgres

With the cargo feature `storage-postgres` (off by default; tokio-postgres, rustls with the system's
roots), `storage::postgres::PostgresStorage` keeps all the ports for many users in one database:

```rust,ignore
use dudko_agent::storage::postgres::{FsByteStore, PostgresOptions, PostgresStorage};
use std::sync::Arc;

let bytes = Arc::new(FsByteStore::new("/var/lib/agent/blobs"));
let store = PostgresStorage::open(
    &std::env::var("DATABASE_URL")?,       // the application's role
    &std::env::var("DATABASE_OWNER_URL")?, // the role that owns the schema
    PostgresOptions::new(bytes),
)
.await?;
```

It uses two roles. The **owner** of the schema (`agent_storage`) goes over all users: migrations,
the scrub of tombstones, the state of an import, new vector tables. The **application's role** serves
every request and reaches the rows of the one owner a transaction names.

```sql
CREATE ROLE agent_owner LOGIN PASSWORD '...';
CREATE ROLE agent_app LOGIN PASSWORD '...';
CREATE DATABASE agents OWNER agent_owner ENCODING 'UTF8' TEMPLATE template0;
-- optional, in that database, by a role that may make extensions:
CREATE EXTENSION vector;
```

`open` makes or migrates the schema through the first connection and grants the second what it
needs; servers that start together do it one at a time. A server that should not hold the
maintenance connection migrates on its own
(`PostgresMaintenance::connect(url, "agent_storage")`, then `migrate("agent_app")`) and calls
`PostgresStorage::connect`: `scrub_tombstones` and the import state are then refused, and the
vectors of a new model are kept as bytes. In a URL that crosses a network, say `sslmode=require`
(the default uses TLS only when the server offers it).

**Upgrading a schema.** Lists in the order of names (files, settings, records, search documents,
chunks and vectors) walk an index over the first 256 characters of each name, which the database
keeps in a column of its own (`path_p`, `key_p`, `id_p`, `doc_p`, `text_hash_p`). `open` or
`migrate` adds them to a schema an earlier release made, once and in one transaction: it rewrites
those tables and holds them until it ends, so their writes wait (and fail after `lock_timeout`) -
on a large database, migrate while it is quiet. `connect` refuses a schema not migrated yet. The
schema's version does not change, and an earlier release still works on a migrated schema.

**Isolation of owners.** Every table of users' rows has `owner_id` first in its primary key and row
level security, enabled and forced: a row is visible and writable only in a transaction that named
its owner, and that ends with the transaction, so a pooled connection carries nothing over.
`connect` refuses a role this would not hold (a superuser, `BYPASSRLS`, the schema's owner or a
member of it) and a schema where it was turned off, or whose policies are not exactly the ones it
was made with. It guards against a query that forgets its
owner, not against someone who holds the application's connection string: they can name any owner.
Keep that string as secret as the data.

**Bytes.** The content of blobs goes to a byte store, one object per part, under the store's id and
the owner: `FsByteStore` (a directory) or `S3ByteStore` (S3 or a service that speaks its API;
`https`, `http` on loopback only; signed with the same credential sources as Amazon Bedrock). Two
users who store the same file get two objects. The store's id is random, made when the schema is,
so stores that share a byte store - two schemas, two databases - share no object. `collect_blobs`
removes what its database does not name, so a **restored or cloned copy** of a database, which has
the same id, needs a byte store of its own (a copy of the directory or the bucket): on the shared
one its collector would remove what the source stored since. Back up both together. What the
collector cannot remove is told to `PostgresOptions::logger` and tried again next time.

**Vectors.** With [pgvector](https://github.com/pgvector/pgvector) (PostgreSQL License) installed,
each model and dimension has a table of its own with a `vector` column, made when first used, 32 at
most (`max_vector_tables`). Without the extension - and past that cap, over 16 000 dimensions, or
for a `NaN` or infinite number - a vector is kept as its bytes, as it is for an application's role
without `USAGE` on the extension's schema, and while the maintenance connection is down. A table
made while the store runs is granted to whoever the `vectors` table is. The ports answer the same
either way; they have no similarity search of their own.

**How the data is stored.** JSON as `json`, not `jsonb`, so a value comes back as it was written;
times as `bigint` milliseconds; strings ordered by code point (the database must be UTF8). Long ids
are keyed by their SHA-256, and U+0000, which Postgres keeps in no text, is escaped and comes back
as it was. Errors name the operation and the SQLSTATE, never a connection string, a value or the
server's message.

**Connections.** One owner's writes are one at a time; in a process they wait for each other before
they take a connection, so they cannot use up the pool. An operation waits at most
`connection_wait` (30 s) for one of the `max_connections` to be free, and at most `lock_timeout`
(30 s) for a lock, and a connection is given up on after 10 s (`connect_timeout` in the connection
string says another).

**Notices** tell of this process's own writes only. `StorePort::notices` carries those of **every**
owner, and a notice names none: do not pass it on to a person. `PostgresStorage::notices_for(owner)`
is that owner's.

## The HTTP + SSE gateway

Behind the cargo feature `gateway` (axum, with hyper's connection builder for the accept loop
and `subtle` for the token comparison; off by default, so a host that embeds the agent
compiles none of it): agent-protocol's API (protocol `1`) over this crate's agent, in one
process.

```rust,ignore
use dudko_agent::gateway::{
    FileGatewayStore, Gateway, GatewayOptions, GatewayPipeline, GatewaySubagent, bind, serve,
};

let options = GatewayOptions::default();          // 127.0.0.1, no auth
let listener = bind(&options).await?;             // refuses a non-loopback address without a token
let gateway = Gateway::builder(config, options)   // an AgentConfig, shared by every session
    .subagent(GatewaySubagent::new("research", "Research one question.", research_config))
    .pipeline(GatewayPipeline::new("review", "Draft, then polish a text.", definition))
    .store(Arc::new(FileGatewayStore::new("/var/lib/agent-gateway")?))
    .open()                                       // the sessions the store has, going on
    .await?;
serve(gateway, listener, shutdown).await?;        // or mount `gateway.router()` in your own axum app
```

`Gateway::new(config, options)` is the same without subagents, pipelines or a store (everything
in memory). Sessions, messages (queued, or steered into the running turn), answers to a tool
approval and to `ask_user`, stop / end, the state view and the event stream with cursors,
`Last-Event-ID` / `?after=`, keep-alives and `retry:`. A stream does not end by itself, that of
an ended session neither; it closes on shutdown and when its session leaves this process's memory
(to make room, or its lease went to another process): the client connects again with its cursor. `src/bin/gateway.rs` is the conformance
profile (`--model <url> [--port n] [--host ip] [--store dir]`, a bearer token only from the
`GATEWAY_TOKEN` environment variable); agent-protocol's gateway scenarios pass against it (all
10).

**A turn that needs a person parks**, as the swarm's do: the gateway gives the agent a
persistence with the call journal (the host's own `persistence` when it keeps a journal, else
the store's), and its approval handler and `ask_user` answer "park". The run ends `parked`, its
items wait in the session (`GET /sessions/:id` shows them under `parked`), and once each has
its answer the SAME run is resumed (`resume_from_run_id` + `answers`) as its next attempt - the
turn's events go on under the same `runId`, attempt 2. An answer to `ask_user` is
`{ "output": { "choice": [...] } }` (or `other` / `declined`), checked against the question by
the core. An answer that comes while the turn still runs is held and checked against the item
when the turn parks.

**Static subagents** (`GatewaySubagent`, the swarm's `SUBAGENTS`): each is a tool of the
session's agent whose call parks the turn; the session runs the subagent's own agent as a child
on a stream of its own (`GET /sessions/:id/subagents` lists them,
`GET /sessions/:id/subagents/:itemId/events` is one's stream, with the same cursors), and the
child's answer is the call's result (`subagent.started` / `subagent.ended` in the parent's
stream, at the swarm's marker positions). A client cannot answer such an item
(`409 answered_by_subagent`); a stop gives up on it and stops the child. At most
`subagents_per_round` (4) calls of one round and `subagents_per_session` (50) in a session
start a child: the cap is taken when the model makes the call (the call beyond it is answered at
once with the swarm's refusal - "at most N subagent calls in one round - make fewer calls at
once", "this session may start no more subagent calls - carry on without it" - and the turn does
not park on it), and the session checks it again before it starts a child.

**A child that asks** (`child_ask`, the swarm's `CHILD_ASK`): by default (`ChildAsk::Park`) an
approval or an `ask_user` question inside a child parks the CHILD's run - its items are the
session's, owned by the child (the state view shows them under `parked.waiting`, the parent's
stream has `subagent.waiting` / `subagent.resumed`), the person answers them through the same
answers route (`202` with `child: { itemId, workflowId }`), and once each has its answer the
child's same run is resumed. Only in its own session, only while the child waits, once; a stop
ends the child and its items take no answer; a waiting child outlives a restart.
`ChildAsk::Deny`: nobody is asked inside a child, a question in it is refused.

**Pipelines** (`GatewayPipeline`, the swarm's `PIPELINES`): each is a tool of the session's agent
whose call parks the turn; the session runs the pipeline's graph (the core's definition, checked
when the gateway is built) as a child - the core's graph engine the scheduler, every node visit
an agent run of its own - and its answer is the call's result: the last node's text; cut short
by `maxRuns` / `maxNodeVisits`, that text with the swarm's note; stopped or failed, the swarm's
error. `pipeline.call.started` / `pipeline.call.ended` (`status`, `text` / `stoppedBy` /
`error`, `nodeId` / `visit` of a failure, `runs`, `usage`) in the parent's stream; the engine's
`pipeline.*` events on the call's own stream (`GET /sessions/:id/pipelines/:itemId/events`),
each `pipeline.node.started` with the `workflowId` and `events` of its visit; a visit's run on
its own stream (`GET /sessions/:id/pipelines/:itemId/nodes/:nodeId/:visit/events`: its
`turn.started`, the run's events, `turn.ended`); `GET /sessions/:id/pipelines` lists the calls,
the state view counts them (`pipelinesStarted`). A node is the gateway's agent narrowed to what
it names (the swarm's `pipelineNodeConfig`): `model` (a model id on the same provider),
`instructions` under the system prompt, `tools` (a native tool, or `<server>__<tool>` of its MCP
servers) and `mcpServers` (every tool of those) - nothing named: no tool at all; no subagents,
no conversation, and it asks nobody. A node that names skills, settings, a tool or a server the
agent does not have, a model while the agent's model is a `ModelRef::Model`, or an id that is not
`[A-Za-z0-9_-]{1,64}` is refused when the gateway is built (`Error::Config`). A client cannot
answer the call's item (`409 answered_by_pipeline`); a stop gives up on it and stops the visit
that runs. `pipelines_per_round` (2) / `pipelines_per_session` (20), as for subagents. After a
restart the graph runs again and every visit that had finished is answered from its record, not
run again; one that was running is resumed from its own journal (each visit's run is on the
gateway's runs under the visit's id), its recorded model replies and tool results answered from
the record.

**An orchestrated turn** (`config.mode = AgentMode::Orchestrator`, or `Auto`): the core lays the
turn out as a graph, and the graph is a child of the session, as the swarm's `pipeline` child
workflow `graph-<session>-<turn>` is - its request id `graph-<turn>` (swarm-shared's
`graphItemIdOf`), not listed under `/pipelines` or `/subagents`. Its own events
(`orchestrator.graph`, the engine's `pipeline.*`, the editor's) are on the session's stream in
that turn, the engine's with `runId` `graph-<turn>`; `pipeline.node.started` names the visit's
child (`workflowId` `graph-<session>-<turn>.<node>.<visit>`) and its stream (`events`), the way
`subagent.started` names a subagent's. Each node visit is a child of the graph with a stream of
its own, `/sessions/{id}/pipelines/graph-<turn>/nodes/<node>/<visit>/events`: the swarm's
`turn.started` (`input` - what the node was asked, clipped -, `pipeline: "orchestrator"`,
`nodeId`, `visit`, `from`, `parent` `{sessionId, turn}`, `itemId`, `workflowId`, `version` - the
graph's version the visit ran on), the visit's run from `run.start` to `final`, and its
`turn.ended` (`completed` with `text`, `usage` and `route`; `failed` with `error`; `stopped`).
The visit's run is on its stream only, never on the session's. A stop of the turn stops the
graph and every visit at work (each one's stream ends `stopped`). The turn's `turn.ended` is the
graph's (`runId` `graph-<session>-<turn>`, `attempt` 1). A visit's stream is a 404 for a turn,
node or visit that wrote none, and reaches only who reaches the session: its owner, and a token
bound to that session. Each visit's calls go into the turn's call journal under a place of their
own (`g/<node>#<visit>`), so after a restart - or on the next holder of a session on a shared
store - the graph goes on: a finished visit is answered from the turn's snapshot (not run
again, nothing new on its stream), one that was cut short is resumed from its own journal (its
recorded model replies and tool results answered from the record) and its stream goes on to its
one `turn.ended`.

**Idle sessions and failed turns** (`GatewayOptions`): `idle_timeout_ms` (the swarm's
`SESSION_IDLE_TIMEOUT_MS`; `0`, the default, never) ends a session that has had nothing to do
for that long - no turn running, no child at work, no message, answer or finished turn since -
as `end` would: a turn parked on a person's answer is stopped, and the session's stream ends.
`max_turn_attempts` (`TURN_MAX_ATTEMPTS`; 1 to 100, default 1) tries a
failed turn again under its next run id (`run-<session>-<turn>-<n>`), with a backoff of 1 s,
doubling, at most 30 s; a refused model call (`shared_limits`) or refused credentials (401 /
403) are never tried again, a stop while the turn waits for its next attempt ends it
`stopped`, and the turn's events go on under the new run id with the attempt counted on.

**The host's hooks** (`Gateway::builder(..)`): `admit(hook)` (swarm-shared's `admit`) is asked
about every write that can make the model work (create, message, answer) after the credential,
the session's owner and the caller's own rate buckets (visitor, address, network), and before
the buckets all visitors share - so a request it refuses uses up nothing of those - with the
request's principal, route, session, headers and peer address; `AdmitError::Refused(HttpError)`
reaches the client as it is, any other failure is a `503` that names nothing (`retry-after: 2`).
A hook that counts something is set with `admit_with_give_back(hook)`: what it hands over with
its yes is run when a shared bucket then refuses the request. `check_context(hook)`
(`checkContext`) sees a message's page context after `context_keys` and the caps and may only
narrow it (its answer is cleaned and capped again; an `Err` drops the context, not the message).
`cors_allow_headers` adds header names (`[a-z0-9][a-z0-9-]*`, checked at build) to the
preflight's `authorization, content-type, last-event-id`.

**The page context**: a message (or a session's first message) may carry `context`, an object;
the gateway keeps only the keys named in `context_keys` (none by default: then it is ignored),
cleaned as the core cleans a page context (`context_max_chars`, 2000), and the turn's run gets
it - a steered message's through `RunControl::send_with_context`. `steer: false` refuses a
message with `"steer": true` (`400 steer_not_allowed`).

**A durable store** (`GatewayStore`; `FileGatewayStore` keeps it in a directory: a session's
state and its streams' events, the runs' snapshots and journals, the conversations). Every
change is written in order by one task. A write the store does not take (a full disk, a database
that is away) is kept, with every later write of its session behind it, and tried again until it
is taken: while the process lives no event is lost or reordered, and `/readyz` answers 503
meanwhile. What still waits when the process stops is lost. Memory holds `max_sessions` (1000):
room is made by a session nothing runs or waits in (those nobody streams first, the ended ones and
then the longest idle; a streamed one only when there is no other), which leaves memory only and is
read back on its next use. A
gateway opened again on it has every session: a parked turn still waits for its answers, and a
turn or a child that was running is resumed from its run's snapshot - or started again under
the next run id when it had no plan on record yet (the swarm's `planTurn`). `close()` with a
store INTERRUPTS what runs (it goes on after the restart) instead of stopping it; a turn that
starts again after a restart tells its conversation the message once. A stream's file holds
every row written while the log in memory keeps the newest: once the file holds twice what is
kept (and more than 32 rows) it is rewritten to what is kept. One process per file store; for
several, see "Several gateways on one Postgres" below.

**Steered messages and `steer_nodes`**: a message sent with `"steer": true` that the turn's run did
not take is not lost - after a restart, a takeover by another gateway, or a turn that failed, it
becomes a message of its own, the next turn. The run's snapshot says which ones it took: the session
keeps a message until a snapshot has it. So it can be heard twice, never not at all: one the run was
told in a model call (the next round of a step, a step's end, the final answer) is on no snapshot
before that call's work is, and a process that ends there runs it again as the next turn. With
`orchestrator.steer_nodes` no snapshot says that the graph editor weighed a message: until the graph
is over and its answer is being written, a run that is resumed runs it again as the next turn. A graph editor's decision about a message is on the
snapshot before `message.delivered` says so: that one is not run again. That a node at work READ a
message does not count, because the node was told to leave new work to the graph editor, who has not seen
it yet. So with `orchestrator.steer_nodes` on, a restart or a failed turn in the middle of a wave
can run a message a node read again as a new turn, and what the node did for it is done twice (one
mail more, say). Put a tool that must not run twice behind an approval, or make it idempotent. The
text of a message a node read is in the run's journal too, on disk with `FileGatewayStore`.

**Visitors** (`GatewayAuth::Visitor(Box::new(VisitorAuth { .. }))`, the swarm's `GATEWAY_AUTH=visitor`): the
people of a public page reach the gateway, each only their own sessions. A visitor is named by
a token your backend signs (`sign_visitor_token(secret, &VisitorClaims { user_id, session_id,
expires_at })`: `v1.<user>.<session or ->.<expiry>.<HMAC-SHA256>`, at most an hour, a little
clock skew allowed) and sends as a bearer token, or - with `anonymous: Some(AnonymousVisitors)`
- by a signed cookie (`__Host-swarm-visitor`, `v1a.`, 30 days) that only `POST /sessions`
hands out to a caller without one, renewed past half its life. A session belongs to the
visitor who created it (the owner is kept with it, in the store too); another visitor's session
answers 404, as a missing one does. A token bound to a session reaches only that session, and
creates it once. An `EventSource` sends no header: a stream may take `?access_token=`, but only
a visitor token bound to that session and expiring within 5 minutes (a URL lands in logs). A
visitor answers no parked item unless its kind is in `answer_kinds` (default none: an approval
and an `ask_user` answer are the operator's); its message is bounded by `message_max_chars`;
one visitor holds at most a quarter of `sse_max_connections` (4 at least);
its writes (create, message, answer) are rate-limited per user, per address (an IPv6 address by
its /64), per network (/48) and across all visitors, per minute and per day (`VisitorRates`,
`MemoryRateLimiter` by default, or a `RateLimiter` of your own through
`Gateway::builder(..).rate_limiter(..)`: one that fails refuses, `503`). A visitor's `thinking`
is ignored unless `allow_thinking` is set (a higher level costs more per turn); an operator's is
always taken. `operator_tokens` reach
every session next to the visitors. The settings Node refuses are refused here (a secret under
32 characters, a cookie name without `__Host-`, a rate rule that never refills, CORS `*` with
credentials, ...): `bind` / `build` answer `Error::Config`. Visitor auth counts as auth for
`bind`, so such a gateway may listen beyond loopback. Every secret of a rotation
(`previous_secrets`) is checked, in constant time.

Its guards: loopback only unless a bearer token is set (`bind`); the token on every route but
`/healthz`, compared in constant time (`subtle`: the digests of both sides, every token of a
rotation, joined without a branch), never printed; a request head that does not arrive in
`head_timeout_ms` (10 s) is answered `408` and the connection closed (`serve` only: a host that
mounts `gateway.router()` in its own server sets its own); a body bounded by its declared length
before it is read and again while it streams (64 KiB), and given up on when it does not arrive;
a session's event log bounded in events and in bytes (`max_session_events` 20 000,
`max_session_event_bytes` 8 MiB: the oldest go first, the newest is always kept); a message's
length; an id in a route is `[A-Za-z0-9_-]{1,64}` and the raw path is never decoded; the file
store names files only by ids (a session, a child's item, a run id as the core checks it),
loads only what it could have written, and keeps directories `0700` and files `0600`; a cursor
is three bounded integers; the messages waiting in a session, the sessions in memory and the
open event streams (and one visitor's share of them) are bounded; a session that left memory
takes no write and is not made anew by its token; at most 256 items are kept per session (one that waits is never
dropped) and at most 16 answers that came before their item are held, only while a turn runs
(one of the wrong kind, or one for an item a subagent answers, is dropped, not given to the
item); an answer is checked for its kind, taken once, only in its own session and only for an
item of the parked turn; a refusal never runs the call; a stopped turn's item takes no answer;
a subagent's or a pipeline's item takes no client answer; a child's, a pipeline call's and a
visit's stream are served only for a child of THAT session (and a visit that ran); the
subagent and pipeline calls per round and per session, at the call and again at the start; a
child's item answered only in its session, only while it waits, once, and its refusal runs
nothing; `admit` after the credential, its refusal as it is and any other failure a `503` that
names nothing; `check_context` only narrows; the CORS header names; a pipeline names only what
the agent has, and a node gets only the tools it names; a stream's stored copy compacted to what
is kept; a restarted turn's message remembered once; the page context only under its allowed
keys, and only an object; the `steer` switch; a store that cannot be written is not ready; and for visitors
(`src/gateway/visitor.rs`): a
token checked field by field (tag, user id, session id, canonical expiry and signature), every
secret of a rotation, its expiry and its maximum lifetime; a cookie sent twice counts as none; a
cookie only from a listed or the gateway's own origin, a new visitor only on create, no renewal
on a stream; a token in the URL only on a stream, bound and short-lived; only the visitor's own
sessions, a bound token only its session; the answer kinds; the message limit; a visitor's
thinking; the rate rules and their keys, the caller's before `admit` and the shared ones after
it, its count given back when one of those refuses; a limiter that fails refuses; the settings that cannot be safe are refused.

Both 408s are the reference server's: its `node:http` answers a request that does not arrive in
time with a bare `408 Request Timeout` and `Connection: close` - no JSON body, because the
protocol's error codes have none for it. A connection that is idle between requests is closed
at the same deadline without an answer. A reader whose cursor is older than the oldest event
still kept gets every kept event after it, from the oldest on - the protocol's rule ("every
stored frame after the cursor") applied to a log that was pruned, which is what the reference
does when an operator prunes its table; there is no gap marker in the protocol, so none is
invented here.

### Several gateways on one Postgres

With the cargo feature `gateway-postgres` (tokio-postgres, rustls with the system's roots; the
default build gains nothing), any number of gateway processes serve the same sessions from one
Postgres database - the swarm's Postgres, without Temporal:

```rust,ignore
use dudko_agent::gateway::postgres::PostgresGatewayStore;

let store = Arc::new(PostgresGatewayStore::connect(&std::env::var("DATABASE_URL")?).await?);
let gateway = Gateway::builder(config, options)
    .rate_limiter(store.rate_limiter()) // the visitors' buckets, shared too
    .shared_store(store)                // sessions, streams, runs, journal, memory, leases
    .open()
    .await?;
```

It makes its tables (`agent_gateway_*`) when they are not there. A session is HELD by one process
at a time: a lease in its row (holder, a fence that goes up with every take, an expiry on the
database's clock, 30 s by default - `connect_with(url, lease_ttl_ms)`, 1 to 600 s), renewed every
third of its life. The holder runs the session's turns; every write it makes (the state, an
event, a compaction, a removal) carries the holder and the fence in the same statement, so a
process that lost the lease writes nothing more and drops the session. Any process answers for
any session: one that does not hold it reads the state and the streams from the database (woken
by `LISTEN` / `NOTIFY` - a notification names its session and wakes only who waits for it; one
of an older version names none and wakes everything, so an upgrade can go process by process -,
and every second besides), and sends a write (a message, an answer, a
stop) to the holder as a command and returns its answer (10 s; then `503`, and the command
expires unapplied). A session nobody holds - its holder let it go (`Gateway::shutdown`, which
`serve` calls on a shared store) or died and its lease ran out - is taken by the next process
that writes to it, and one with a turn, a child or messages waiting by any process's sweep: the
turn goes on from its run's snapshot and journal, as after a restart. The runs' lease
(`config.run_lease`, the core's `RunLease`, half the session's life) is the same database's, so
a run never works in two processes. A process that cannot renew for two thirds of the lease
gives every session up. `GATEWAY_POSTGRES_URL` (and `--lease-ttl-ms`) start the conformance
binary on it. The `SharedGatewayStore` trait is the seam for another database.

Its guards: one holder at a time (a take only of a free or expired lease, a create never
over another's); a take that fails, or whose request goes away, leaves no session held and not
served; a process that lost a session writes nothing more to it (the fence in every
write) and a renew reports what it lost; the run lease held by one owner, renewed and released
only by it, and running out; a turn runs on exactly one gateway, whichever one is written to; a
session only for its owner and a bound token only its session, on every gateway; a command
bounded in size (256 KiB) and in number per session (64), and taken only by the session's
holder; a session's rows read only under its own id (ids and stream names checked, never a
pattern); the store's errors name the operation and the SQLSTATE only - never the connection
string, a password, a value or the server's message - and its `Debug` neither; the lease's life
bounded.

### Runs and conversations in the storage ports

The gateway can keep what its agents write - run snapshots, the call journal and the
conversations - in the [storage ports](#storage) instead of its own store, each row under the
person it belongs to. It is opt-in; without it nothing changes.

```rust,ignore
use dudko_agent::storage::Owner;

let gateway = Gateway::builder(config, options)
    .store(Arc::new(FileGatewayStore::new(dir)?))      // or .shared_store(postgres)
    .storage(backend, Owner::new("gateway:operator")?) // any StorageBackend
    .open()
    .await?;
```

- The gateway's store keeps the sessions, their events, and (shared) their leases, commands and
  rate counters. `backend` keeps the runs, the journal and the session context (`PostgresStorage`
  for a server; `MemoryStorage` keeps nothing across a restart).
- A visitor's session is the visitor's (the token's `user_id`); a session without a visitor is
  the operator owner's, the second argument. With visitor auth the gateway refuses an operator
  owner that a visitor could be named (give it a `:`).
- A `persistence` or `memory` you set on an `AgentConfig` yourself still wins.
- A session that makes room in memory keeps what is stored: with a store (either kind) nothing
  is deleted and it is read back on its next use. Only without a store is it gone, and its
  conversation in the ports with it. Runs and journals are kept, as the gateway's stores keep
  them.

**An installation that already has data** needs no migration run:

- a run's snapshot is read from the ports, else from the gateway's store;
- a run's journal is the old entries, then the new ones, so a call made before the switch is not
  made again;
- a conversation is read from the gateway's store until the first message written after the
  switch, which copies it whole into the ports; from then on only the ports are read.

The move deletes and changes nothing in the old store, and a process that stops half-way goes on
where it was. The gateway marks what it moved in the ports, not beside the files, so do not also
give its `memory` directory to `PortContextStore::with_files`, which keeps a mark of its own. It is **one way**: a gateway started again without `.storage` does not see what was
written to the ports, and would start such a turn over. So do not run processes with and without
it on one database - stop them all, then start them all with the same backend and operator owner.

### What still differs from the Node gateway

The swarm (`examples/swarm`, swarm-shared) is the reference; this gateway is one process. What
it does not do, or does otherwise:

- **Several processes share Postgres, not a workflow engine.** The swarm's Postgres deployment
  runs its sessions as Temporal workflows; here a session's lease (above) decides which process
  runs it, and a write reaches it as a command through the database. Cloudflare's, Google
  Cloud's and AWS's stores (Durable Objects, Firestore, DynamoDB) are not ported:
  `SharedGatewayStore` is the seam for them. The file store stays one process per directory.
- **An orchestrated turn's graph is scheduled by the core inside the turn's run**, not by a
  workflow engine: the graph and its visits are the session's children with the swarm's ids,
  streams and markers (above), but the Orchestrator's own run is the turn's - its `run.start`,
  plan events and `final` are on the session's stream around the graph's, a visit is retried
  only with the turn (no attempts of its own), and a resumed turn shows the graph's events again
  under its new attempt (the visits answered from the record among them; their own streams get
  nothing new). The graph's versions are in the turn's run snapshot (the core's graph state),
  not a table per session and turn; a node never crosses a process boundary here, so the swarm's
  check that a visit's node is byte for byte a recorded one has nothing to check. A node's
  tools are the turn's (behind the turn's consent gate), not a narrowed config of the worker's
  of its own. The mode is the gateway's `config.mode` (the swarm fixes `SESSION_MODE` per
  session; under `Auto` the choice is the core's `triage.decided` event, not the
  `turn.started` marker's `mode`).
- **A node that names one tool of an MCP server next to whole servers** (`mcpServers`) is
  refused: the allowlist here is by exact name, and the servers' tools are not known before
  they connect.
- **The defaults of `idle_timeout_ms` and `max_turn_attempts`** are the reference backend's
  (never, 1), not the swarm deployment's (24 h, 5). A turn is tried again inside this process
  (a restart in the backoff resumes the turn's last run); the swarm hands it to the platform's
  retry.
- The body's deadline is 10 s from the head (the reference has one 30 s deadline for the whole
  request).

## Not in this crate

None of these is in the public API:

- **Of the TypeScript cores' agent API**: background tasks (the browser and Node cores'
  `createTaskBoard` and `createTaskDispatcher`, with the dispatcher's `task_undo` tool - an undo
  here is the host's call, "Undoing what a task did"), and the browser core's `agent.decide` (one closed
  question outside a run; a decision model here answers the replanner's and a pipeline's route
  calls) and self-settings tools (`createHostSettings`, by which an app lets its agent change the
  app with consent every time).
- **Of MCP**: the Node core's `KeyObject`
  (a held key is a JWK or an unencrypted PEM here; a key a host decrypts itself signs through
  its own `EnterpriseAssertionSigner`). MCP Apps stays out: it is a UI feature of the browser packages, and the Node
  core's headless code has no part of it.
- **Of pipelines and the Orchestrator mode**: the Orchestrator never lays out a `human` node -
  the planner's catalogue offers none and a graph with one is refused ("this agent has no way to
  ask a person") - as in both TypeScript cores, which give the Orchestrator no person to ask; a
  pipeline's human steps are the host's (`pipeline::human`). The ui package's `handoff` (a
  document handed from one page to another through the browser's storage) is a browser feature.
- Of the media stack: a reference picture or a generated one made to fit by the
  crate itself (`media.fit_reference` is the host's function, as in the Node core: without
  one a picture over the bounds is refused or not shown, saying so). Of Amazon
  Bedrock's credentials: a role whose `mfa_serial` asks a person for a code - a host that needs
  it passes its own `AwsCredentialProvider`. Of the logger: the Node core's stage messages that belong to its own behaviour (unknown
  `suggestedTools` stripped, unknown skills dropped, a thought rewritten mid-stream,
  `onStepStart`, signed thinking dropped) - this crate's planner and executor do not do those
  things - and the lifecycle's close warnings (the Node core logs them as the agent's, outside
  a run; this crate has no agent-level event sink: they go to `on_warning` and the logger).
  On-device models, any UI.

## Where the Rust port differs

- **Undoing a task is a desk of journals, not a task board.** This crate has no board, so the host
  names its tasks (`UndoDesk::open`) and hands a run the journal (`RunOptions.undo`), in place of
  the cores' `createTaskBoard({ undo })`; `undo`, `undoable`, `undone`, `forget_undo` and the limits
  are the board's. The desk has no `keepFinished`: the host drops its tasks. There is no
  `task_undo` tool, so no model can ask for an undo. A file that stays is named once for all the
  ways it was changed that may be one file (the cores name it once for each way where none of them
  went back), and the plan lists a file changed two such ways once, in `partly` (the cores name it
  once for each way in `items`). There are no app settings
  (`createHostSettings`), so nothing of that kind is recorded, and a setting or action of your own
  tool that looks as before because a later task changed it is held like a file. A write that a
  tool of yours makes while a child runs on a worker is not recorded, and the call that started
  the child is what is counted as one that cannot be undone.
- **Undo across a parked run.** A call that waits for its result from outside the run is settled
  by the answer (the cores count it as one that may or may not have taken effect), and a call
  approved on a card that said `undoable` is not made on a resume that cannot keep it: the call
  journal's answer entry carries `undoable`.

- **The sandbox's guest runs on a thread, not in a worker that can be terminated.** The cores'
  hard stop is a terminated worker; a thread cannot be killed, so at `timeout_ms` + 1 s the
  agent stops waiting (`TimeoutError`, "the run was killed after ...") and tells the guest to
  stop, and the guest ends at QuickJS's next interrupt check - a single long native call (one
  huge regular expression, say) runs to its end first. Its place among the four concurrent
  runs is held until the thread is gone, so stuck guests never pile up. The memory limit is
  QuickJS's own (`JS_SetMemoryLimit`): the Dart port's engine also counts in its allocator, the
  browser core's is a WebAssembly module's memory; an allocation over it is reported as the Dart
  port reports it ("out of memory: the run reached its memory limit ..."). A panic in the engine
  is a failed result with a fixed sentence, never its message.
- A decision model given as a spec is its own field, `decision_model_spec` (the cores take a
  model or a spec in `decisionModel`); both at once is a configuration error. Its key comes
  from `credential_ref` (the Dart port's way) or `api_key` (the Node core's); it is built when
  the agent is, not on the first question.
- **A tool reaches its run through its context**, not through ambient state: `execute` gets a
  `ToolCallContext` with `run: Option<Arc<ToolRun>>` (the run's id, the current step, `emit`,
  `add_usage`, the cancel token). There is no AsyncLocalStorage / Zone in Rust. So a model a tool
  calls itself is journaled and held to the shared limits only when the tool asks for it with
  `ToolRun::model(model, stage)`: the Node core does it for every model called inside a tool call.
- **Cancellation** is a `CancellationToken` (`RunOptions.cancel`, `ToolCallContext.cancel`, the
  handlers' second argument), not an AbortSignal.
- **A step that fails keeps what it wrote**, with or without executor tiers: its calls are in its
  result, its summary names the writes that succeeded and those with no result (cut off by the
  time limit: check before doing them again), and the first step of the plan the replanner then
  revises gets an identical write (the same tool with the same arguments) from the record. A
  resume keeps that record (the snapshot's `heldWrites`: digests and results). Later steps, and
  the writes of a step that went through, are made when asked again. There is no
  `on_step_start` abort here, so a step is never stopped on its own.
- **A reply stream that failed is asked for again** (`LanguageModel::stream_retry`, above): the
  same round, not the whole step (the Node core restarts the step, under its write guard).
- **`shared_limits` is asked once per call, its retries included**: a provider's retries of a
  failed request are made inside the call (`HttpSettings`; a broken stream asked for again is a
  call of its own), where the Node core's AI SDK goes
  through its middleware - and so asks `beforeModelCall` - again on each. The lease and the hooks
  are traits (`RunLease`, `SharedLimits`) whose methods answer a `Result`; a lease's renews run
  on a tokio task, its timers on tokio's clock.
- **The providers' HTTP client follows no redirect** (a request carries the API key): a 3xx is
  an error that names where it pointed, so set `base_url` to that address. The Node core leaves
  redirects to `fetch`. A `HttpSettings::client` of your own keeps its own redirect policy.
- **Errors** are one enum (`Error`) whose `name()` gives the TypeScript error's name where the
  wire carries one.
- **Schemas are JSON Schema values** (`serde_json::Value`), as in the Dart port: there is no zod.
- **Amazon Bedrock's credential sources are the crate's own**, not the AWS SDK's: a profile's
  `credential_process` is split into words and run without a shell (the Node core's SDK runs the
  line through one), under `providerOptions.credentialProcess` (on by default, as in the SDK;
  `false` or allow / deny patterns, which the Node core does not have); a role with
  `mfa_serial` is refused (the SDK asks a host's `mfaCodeProvider`); STS answers are read as
  the query protocol's XML.
- **A custom provider** is the host's own `LanguageModel` given as `ModelRef::Model`, or a
  type added with `register_provider` (the browser core's `registerProvider`; the Node core has
  none). The factory gets the spec, the resolved key and the client's name and HTTP settings.
  `provider_options` on a spec are CALL options keyed by provider, as the browser core passes
  them; the Node core's `providerOptions` are options of an AI SDK provider's constructor,
  which have no counterpart over plain HTTP.
- **Attachments follow the browser core** (`images` / `files` of any supported kind, `inputs`,
  `vision`); the Node core's `files` are audio only. The caps (count, size, total), the media
  type allow-list, the strict base64 and the URL rules are this crate's own: the other cores
  pass what they are given to the AI SDK. A bad attachment is an `Err` of `run` before any
  event. On a resume the attachments are the ones passed to that call; a snapshot stores their
  count.
- **`media.view_generated` shows a picture only through Anthropic's and Gemini's adapters**:
  the Node core also names the AI SDK's Responses adapters (OpenAI, Azure, xAI) and DeepSeek's,
  which put a picture into a tool result; this crate's OpenAI-compatible wire sends a tool
  result as text, where a picture would be base64 text, so those models are not shown one.
  `media.fit_reference` gets a `CancellationToken` where the Node core passes an AbortSignal.
- **A file part of a tool's picture without a full media type** (`image/*`, `audio`) gets its
  subtype from its bytes, as the AI SDK's `resolveFullMediaType` does on Anthropic and Gemini
  (the same signature tables, an ID3 tag skipped up to 128 KiB, only the front of the base64
  decoded); when no signature matches, or the file is a URL, the part is left out of the request
  where the AI SDK throws `UnsupportedFunctionalityError`. A message's
  page context is `RunControl::send_with_context(text, context)` (the cores' `send(text, {
  context })`: Rust has no optional arguments).
- **A reasoning level on an Anthropic model is manual thinking here** (the provider turns the
  level into a budget), so a step's tool results are not cleared for it; the Node core's
  adaptive thinking allows the edit.
- **The logger is a function** `(level, message)` with `log_level`, as in the Dart port; a
  warning goes to `on_warning` and to the logger - not to the events, as in the browser core. The Node core's own stage
  messages this crate has the behaviour for are `log` events too, with its words: the
  planner's hard cap (`[plan] model returned N steps; truncated to hard cap C`) and a revised
  plan's (`[replan] revised plan has N steps; ...`), a triage that could not decide
  (`[triage] could not decide whether the request needs a plan, planning it: ...`), a replanner
  that failed (`[replan] the replanner failed, continuing with the existing plan: ...`), a
  persistence hook that failed (`[persistence] <hook> threw: ...`), a skill that did not load,
  an executor tier retried on the next (`[step] the <tier> model failed on step "<id>",
  retrying on <next>: ...`), stale tool results cleared (`[executor] cleared ...`), the
  Orchestrator's warnings (`[orchestrator] ...`), an input sanitizer that failed - all warn -
  and a resume's `[resume] continuing run ...` (info).
- **Optional config fields are `Option`s**; enums replace the TypeScript unions of strings and
  booleans (`Planning::Auto` for `planning: 'auto'`, `Synthesize`, `ToolSelectionStrategy`,
  `ToolApprovalMode`); their wire names are unchanged.
- **The history clip is a plain clip**: the runner's marks on stored turns that the TypeScript
  cores keep through a clip (an interrupted turn in memory) are not ported.
- **Persistence is a trait** (`RunPersistence`) whose `load_run` is required and whose
  `on_run_resume` defaults to `on_step_complete`: the other cores' "resumeFromRunId requires
  persistence.loadRun" arises here only with no persistence at all, and their warning for a
  store with neither resume hook does not exist. `RunOptions.run_id` is checked (1-128 of
  `[A-Za-z0-9_-]`) on every run that gives one, with or without a store. `SubagentInfo` has no `profile` (static subagents are not ported).
- **The call journal**: a model entry's stage is the model slot (`planner`, `executor`,
  `synthesizer`); a tool's whole result is kept. A tool that runs a run inside it is marked
  with `AgentTool::journal_rerun` (the Node core's `markJournalRerun`). `RunSnapshot.history` (the conversation, written
  only with a journal) is this crate's addition: the other cores ignore the field.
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
- **A human step** runs in the engine's visit and waits on a tokio timer: the executor parks a
  Workflow and keeps the step on its run's object, so it survives a restart by itself; here the
  host keeps the `human.waiting` event's node, visit and deadline and gives them back
  (`PipelineControl::restore`) to the run that goes on. An answer is a call, not an HTTP route:
  the operator token, the run's object and Studio's "Waiting for you" are the host's. A settings
  object's JSON size is counted on serde's text, which writes a number as Rust does (`1.0`
  where JavaScript writes `1`).
- **`RunOptions.thinking`** is a level; there is no "false = the provider's default" form, and
  no bare `true` / level string: a `ThinkingConfig` (`level`, `budget_tokens`,
  `include_thoughts`) is the one form. `provider-default` is a level like the others (nothing
  is sent). `include_thoughts: Some(false)` keeps a stage's `step.reasoning-delta` /
  `final.reasoning-delta` back, as in the Node core.
- **A helper sees the skills as they were when it started**, lessons included, as plain skills;
  it never gets the notebook's tools.
- **MCP is hand-written** on `reqwest`, as in the Dart port: no MCP SDK crate. The 2026-07-28
  negotiation, the bounds and every authorization guard are this crate's own code; an
  SDK would have brought its own HTTP stack, redirect policy and OAuth flow to audit instead.
- **`ConnectedMcp::tools()` is a snapshot**: after `refresh_server` call it again (the other
  cores change the map they returned in place). `mcp_instructions` is an `Option<String>`, not
  a boolean or a string.
- **One consent question at a time per run**: a second MCP skill asked about while a person
  decides waits for that answer (the other cores hold one pending question per skill).
- **Enterprise assertions are signed through `EnterpriseAssertionSigner`**: a host's own, or
  `EnterprisePrivateKey` (a JWK, or a PEM in PKCS#8, SEC1 or PKCS#1; signed by `ring`, and a
  P-521 key - ES512 - by RustCrypto's `p521`, which `ring` has not) where the Node core takes
  `privateKey` (a JWK, any PEM, a `KeyObject`) and signs with `node:crypto`. An encrypted PEM is
  refused - as `createPrivateKey` refuses one without a passphrase in the Node core, where the
  host decrypts it into a `KeyObject`; here the host signs with its own
  `EnterpriseAssertionSigner`.
- **A stdio server's process is ended as the MCP SDK ends it** - its stdin closed, 2 s, `SIGTERM`
  (Unix, through the `nix` crate), 2 s, a kill - and a dropped connection kills it at once; the
  SDK has no such notion. On Windows there is no `SIGTERM`: the kill follows the first grace. A stdout line is bounded (10 MB, the
  SDK's read buffer) per line here, per buffer there. A stdio server takes `request_timeout_ms`
  and `stderr` (the Node core's stdio config has neither: its stderr is always inherited).
- **`mcp_servers` is empty by default** (the Node core requires the field). `Agent::close()`
  is `close_with(CloseOptions::default())` (the Node core's `close(opts?)`).
- **A host's `fetch` is a builder hook**: `McpHttpServerConfig.http_client` gets reqwest's
  `ClientBuilder` (a proxy, a client certificate, root certificates, headers) and returns it;
  the crate sets "no redirect" after it, so a host cannot turn redirects back on (a Node host's
  `fetch` can).

- **`web_fetch` decodes UTF-8 and windows-1252 only** (every Latin-1 / ASCII label, as WHATWG's
  `TextDecoder` reads them); a page in another charset (Shift_JIS, UTF-16, …) is read as UTF-8,
  invalid bytes replaced - the Node core decodes every label its `TextDecoder` knows. HTML is
  lower-cased as ASCII to find its tags (the Node core lower-cases the whole page, which shifts
  positions after a character whose lower case is longer).
- **`egress.siteHeaders`**: `SiteHeadersSource::Fixed` or `::Read` (an async function), and a list
  of pairs where the Node core has an object. `create_web_fetch_tool` with both `fetch` and
  `site_headers` returns a tool that refuses every call (the Node core throws), and an error of the
  connection of a request that carries the headers names no code.
- **`EgressPolicy.lookup`** is an async function of the host name returning
  `Result<Vec<ResolvedAddress>, String>`; the default is the system resolver
  (`tokio::net::lookup_host`). A failure of it is a transport error (`FetchError::Transport`),
  as the Node core's `dns.lookup` rejection is not an `EgressError`. `protocols` is typed
  (`EgressProtocol::Https | Http`).
- **A safe fetch's errors** are `FetchError`: `Egress(EgressError { code, message })` for a
  refusal, `Aborted` for the caller's stop, `Transport` for the network, TLS or a body that does
  not decode. A refusal while the body is read (the size cap, the time limit) is an `Egress`
  error of `chunk()` / `bytes()`, as the Node core's body stream errors with an `EgressError`.

## Licence

MIT. Every dependency is under MIT, Apache-2.0, BSD, ISC, Zlib or Unicode terms.
