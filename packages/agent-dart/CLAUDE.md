# CLAUDE.md

> `packages/agent-dart` — the Dart package `dudko_agent` (pure Dart, no Flutter): the port of the
> browser core `@dudko.dev/agent-web`. The root `CLAUDE.md` has the workspace rules; this file is
> about this package only. Not an npm package: no `package.json`, nothing in `release-plan.mjs`;
> on pub.dev under the publisher `dudko.dev`, published only by `publish-pub.yml` on a
> `dudko_agent-v<version>` tag - `PUBLISHING.md` has the release steps and the owner's one-time set-up.

## The rule

A 1:1 port of `packages/agent-web/src`: the same config field names, event names and shapes
(`toJson()` = the TypeScript object, optional fields left out), the same prompts word for word
(the role phrases "You are the PLANNER / EXECUTOR / REPLANNER / SYNTHESIZER"), the same defaults
and decisions. A change to the browser core's behaviour that this package has ported is made here
too, in the same pull request; a difference that cannot be avoided goes in the README ("Where the
Dart port differs").

## Layout

- `lib/src/` — `events` (sealed `AgentEvent`), `loop_types`, `config` (+ the output caps),
  `limits`, `parse`, `prompts`, `thinking` (the levels up to `'xhigh'` / `'max'`; a run's own level is
  `RunOptions.thinking`, laid over the config by `config.dart`'s `withRunThinking` - a stage's
  `stageThinking` entry kept, the run's helpers given it through `SpawnRun.thinking`), `tiers`, `run_errors`, `wait_clock`, `abort` (the
  port's AbortController / AbortSignal), `json`, `logger`.
- `lib/src/llm/` — `model` (THE seam: `LanguageModel`, messages, stream parts), `generate`
  (text, stream, structured output), `tool_loop` (native + prompted), `context_editing`.
- `lib/src/providers/` — `openai_compatible`, `anthropic`, `google`, `registry`
  (`ProviderModelSpec`, `StageOverride`, `CredentialStore`, `registerProvider`), `http_util`
  (JSON POST with the retry rule, the SSE reader), `reasoning` (the AI SDK's
  `map-reasoning-to-provider.ts`: a level a model lacks → the nearest lower, else the nearest
  higher; a level's budget), `google_thinking` (the thinking columns of `@ai-sdk/google`'s model
  catalog and its rule for an unlisted id: `thinkingLevel` or `thinkingBudget`) and
  `openai_reasoning` (the `reasoningEfforts` column of `@ai-sdk/openai`'s catalog, Chat
  Completions' rule) - COPIES of the SDK's tables, each file's header names the version: update
  them from the SDK's source when the browser core's SDK version moves, never by hand from
  memory; `test/providers_test.dart` pins the request bodies, every branch mutation-checked.
- `lib/src/providers/on_device.dart` — a model ON the device (the port of `providers/webllm.ts`
  as a seam: `OnDeviceRuntime` / `OnDeviceSession`, `OnDeviceLanguageModel`, `createOnDeviceModel`,
  `preloadOnDeviceModel`, `unloadOnDeviceModel`). NO engine and no native dependency here, ever: an
  engine is the host's. `lib/src/context_window.dart` is the port of `context-window.ts`
  (`contextWindowOf`, `fitCompactionToWindow`; the runner fits the compaction to the smallest
  model window). `OnDeviceModel` (in `llm/model.dart`) is the marker `selectToolMode`,
  `capabilities` and `contextWindowOf` read. `test/on_device_test.dart` (a scripted runtime: no
  model file in a test).
- `lib/src/tools/` — `tool` (`AgentTool`, `defineTool`, catalogue, prompted dispatch), `schema`
  (the JSON Schema subset checker), `approval`, `wrap`, `ask_user`, `mode`.
- `lib/src/agent/` — `planner`, `executor`, `replanner`, `synthesizer`, `runner` (`createAgent`,
  `Agent.run`), `control` (`RunControl`), `internal`, `schemas`, `triage`, `persistence`
  (`RunSnapshot`, `RunPersistence`, the checks of a resume).
- `lib/src/subagent/` — `dynamic_shared` (the rules of `spawn_subagent`: input, narrowing, depth,
  budgets, the gate, the event tree - a privilege boundary), `dynamic` (the tool, the helper's
  seed: one consent state and one count for the tree), `tool` (`createSubagentTool`, in-process).
- `lib/src/decision.dart` (the judge: threshold, options, timeout), `decision_logprobs.dart`,
  `decision_provider.dart` (the spec, the three Decisions APIs over HTTP, the guarded post - a
  security boundary), `agent/triage.dart` (`planning: 'auto'`), `tools/search.dart` (`find_tools`).
- `lib/src/pipeline/` — `engine` (the definition, `validatePipeline`, the non-backtracking
  `matches` matcher, the wave scheduler `runPipelineGraph`; deterministic, no clock or timers -
  the TypeScript engine's rules), `pipeline` (`createPipeline`, the route call, `checkNode`,
  `beforeNode`, `PipelineControl`, `nodeResolver`).
- `lib/src/agent/orchestrator_shared.dart` (the Orchestrator mode's pure rules: settings,
  normalize, checks, secrets, the definition, `lastPassRoute`, `judgeNodeVisit`,
  `renderGraphFailure`, edits, what widens, the prompts - the port of the file both TypeScript cores
  share, word for word) and `orchestrator.dart` (the graph plan call, a node as a helper of the run,
  the graph on the engine, the reviser at the waves' pauses); the runner wires `mode`.
- `lib/src/mcp/` — MCP over Streamable HTTP (the browser core's `mcp/`): `shared` (a port of
  `mcp/shared.ts`, word for word: instructions, structured results, protocol modes), `transport`
  (the wire of both revisions, the bounds), `listen` (the `subscriptions/listen` supervisor),
  `sse_reconnect` (a port of `mcp/sse-reconnect.ts`: a dropped HTTP+SSE stream opened again - the
  backoff, the state, the three failures and their sentences; `connect.dart` wires it,
  `test/mcp_sse_reconnect_test.dart`), `skills` (a port of `mcp/skills.ts`: the entry rules, names, caps, files, by URI, consent,
  directories, snapshots, `McpSkillCatalog`), `skills_client` (the MCP SDK's `SkillsClient`: list,
  get, the verified read, directory reads, the frontmatter reader); the core's `skills.dart` holds
  the MCP skills' place in the catalog (`createMcpSkills`, `acquireMcpSkill` - the consent),
  `oauth` (discovery, CIMD / DCR, PKCE, state, iss, refresh, `McpOAuthStorage` keyed by the
  server; `McpAuthProvider`, what a server's `authProvider` takes), `enterprise_oauth` (a part of
  `oauth`: a port of `mcp/enterprise-oauth.ts`, ID-JAG) and `jws` (its assertion's signatures), `elicitation` (a port of `mcp/elicitation.ts`: the form, the answer, the caps, the two
  drivers), `connect` (`connectMcpHttp`: mounting, names, results). Tests against the TypeScript
  cores' own test servers (`test/mcp_test.dart`, `test/helpers/mcp_servers.ts` - Node starts
  `packages/test-servers`).
- `lib/src/skills.dart` (`Skill`, `defineSkill`, SKILL.md, the index and the active instructions,
  `load_skill` / `read_skill_file`) and `lib/src/learning.dart` (the notebook: `save_skill` /
  `forget_skill`, the guards, `SkillStore`) - ports of `skills.ts` (its non-MCP part) and
  `learning.ts`; the runner wires the skills into the stages. `test/skills_test.dart`.
- `lib/src/memory/` — `store` (`ContextStore`, `MemoryStore`), `compress` (`estimateTokens` - a
  deliberate copy of the TypeScript estimate: `test/core_test.dart` pins the same numbers).
- `bin/conformance_harness.dart` — the agent-protocol core-conformance harness (core `dart`).
- `test/` — `package:test`; `test/helpers/scripted_openai.dart` is the scripted OpenAI-compatible
  endpoint (the twin of `packages/agent/tests/helpers/openai-server.ts`).

## Commands

```bash
pnpm nx run-many -t dart:analyze dart:format-check dart:test -p agent-dart
pnpm nx run agent-dart:dart:conformance     # agent-protocol's core scenarios, harness `dart`
```

The targets are named `dart:*` ON PURPOSE: `pnpm check` and the Checks job run `typecheck`,
`format:check`, `build` and `test` on every project, and those machines have no Dart SDK. CI runs
these in `ci.yml`'s "Dart core" job (the SDK pinned there). Dart's formatter, page width 100
(`analysis_options.yaml`); `dart analyze --fatal-infos` clean.

## Security guards

The consent gate (`tools/approval.dart`), the call budget, the output cap and the write guard
(`tools/wrap.dart`), `ask_user` (`tools/ask_user.dart`), the run-level limits, the wait clock and
the subagents' rules (`subagent/`: refused keys, narrowing, depth, the shares of budgets, a
helper's calls counted up the tree, the shared consent state - `test/subagent_test.dart`) and the
decision model's (the threshold and the options, the guarded post's origin / private address /
redirect / size / time, the spec's validation, triage's safe side - `test/decision_test.dart`) and
the checks of a resume (`test/persistence_test.dart`) and the pipeline engine's (the caps, the
`otherwise` rule, the condition input bound, the join deferral, the pass rule, the pattern bounds -
`test/pipeline_engine_test.dart`) and the Orchestrator mode's (unknown names dropped, the caps,
reachability, a last node, loops with a way out, review routes, the human node, secrets, frozen
nodes, enqueue only from nodes that ran, what widens, the consent gate of an edit, `maxEdits`, the
replay of edits and visits on resume, a node's tools, the snapshot's shape, the last pass, a
failed visit - `test/orchestrator_shared_test.dart`, `test/orchestrator_agent_test.dart`) and MCP's
(the tool keys and the 64-character limit, the page cap and the repeated cursor, the message size
bound, HTTP+SSE's endpoint on the stream's own origin and its 2025-only rule, the request
deadline, `readOnlyHint` to the gate, the instructions' quoting, caps and
stages; OAuth's state, PKCE, the token bound to its server, `iss`, https only, `cimd` / `dcr`, the
refresh before the connect and on a 401 - `test/mcp_test.dart`; MCP skills' entry rules, names,
caps, file paths, URI and server checks, the consent decision and its key bound to the digests,
the verified read (size, digest, frontmatter), a person asked before any text enters the context
(one question per skill and run, nested ones on their own), a refused skill never active, the
directory drift counted and never named, the snapshot's bounds and its copy served from memory,
code always asked while an MCP skill acts - `test/mcp_skills_test.dart`; enterprise authorization's grant
target from checked discovery only, nothing to the authorization server after a bad IdP answer, no
redirect followed, the redaction in errors and logs, nothing but the access token stored, the
options' rules, the assertion's claims and signatures - `test/mcp_enterprise_test.dart`; elicitation's form, answer, caps,
time limit, helper refusal, link check, names-only events, no capability without a handler -
`test/mcp_elicitation_test.dart`) and a model on the device's (nothing loaded until asked, an
unsupported device never reaching the runtime, an unload during a load freeing what it built, one
generation at a time, a stop cancelling the runtime's stream, the window never above the model's -
`test/on_device_test.dart`) and learning's (the secret scan in the text and in a source's
query, the name / description / size / count caps, a host's skill never overwritten, forgotten or
shadowed, a URL without its query, the preamble, the gate, the event without the instructions, a
helper without the notebook - `test/skills_test.dart`):
each guard has a test, and a change to one needs a mutation check (break it, see a test fail).
