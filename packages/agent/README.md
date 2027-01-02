# @dudko.dev/agent

[![npm](https://img.shields.io/npm/v/@dudko.dev/agent.svg)](https://www.npmjs.com/package/@dudko.dev/agent)
[![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent.svg)](https://www.npmjs.com/package/@dudko.dev/agent)
[![license](https://img.shields.io/npm/l/@dudko.dev/agent.svg)](https://github.com/dudko-dev/agents/blob/main/LICENSE)
[![last commit](https://img.shields.io/github/last-commit/dudko-dev/agents.svg?path=packages%2Fagent)](https://github.com/dudko-dev/agents/commits/main/packages/agent)
[![release](https://img.shields.io/github/v/release/dudko-dev/agents.svg?filter=agent-v*&label=release)](https://github.com/dudko-dev/agents/releases)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/node/) · [live demo](https://agent.dudko.dev/demo/) · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent)

This lightweight, opinionated planning agent automates complex workflows by orchestrating tools through the [Model Context Protocol (MCP)](https://modelcontextprotocol.io/). Built on the [Vercel AI SDK](https://sdk.vercel.ai/) and TypeScript, it offers a truly platform-agnostic solution that integrates into any environment. Its modular architecture allows you to mix and match LLM providers for planning, execution, and synthesis—optimizing for both performance and cost while turning sophisticated AI orchestration into a streamlined, production-ready process. ESM and CJS builds, a REPL CLI, OpenTelemetry instrumentation, and built-in support for persistence and resume make it a versatile choice for developers looking to harness the full potential of LLM-driven agents.

> Node/server sibling of the **browser** package
> [`@dudko.dev/agent-web`](https://www.npmjs.com/package/@dudko.dev/agent-web) —
> the same plan → execute → replan → synthesize loop running fully in-browser
> (BYOK cloud providers or local WebGPU/WebLLM models, encrypted IndexedDB
> token vault, HTTP MCP).

![How @dudko.dev/agent works: the models on the left, one run in the middle - plan, execute, replan (back to the next step or a revised plan), synthesize - with typed events streaming out of every stage; tools, memory and keys below; a UI on the right that connects over HTTP + SSE through an agent-protocol gateway](https://raw.githubusercontent.com/dudko-dev/agents/main/packages/agent/docs/architecture.png)

The agent runs a plan → execute → replan → synthesize loop:

1. **Plan** — the planner LLM produces a structured plan (a thought + ordered steps with optional suggested tools). A host that needs no plan can skip this stage: with [`planning: false`](docs/capabilities.md#running-without-a-planner) the run starts at once on one step that is the whole request.
2. **Execute** — the executor LLM runs each step, calling MCP tools through the Vercel AI SDK.
3. **Replan** — after each step the replanner decides whether to continue, revise the plan, or finish.
4. **Synthesize** — once finished, the synthesizer LLM writes the final answer for the user. A run whose tool calls are the answer can skip this stage: with [`synthesize: false`](#configuration) it ends after its last step, and the answer is what the steps themselves said.

Multi-provider out of the box: OpenAI, Anthropic, Google (Gemini), xAI (Grok), Azure OpenAI, Amazon Bedrock, Google Vertex, DeepSeek, Vercel AI Gateway, Cloudflare Workers AI, and any OpenAI-compatible endpoint. Streaming events, per-run cancellation via `AbortSignal`, retry/timeout, and concurrent runs on a single agent instance.

On top of the loop:

- **[Thinking](docs/capabilities.md#thinking-reasoning)** per stage, with the model's thoughts streamed as events.
- **[Token limits](docs/capabilities.md#token-limits-and-step-caps)** — input / output / reasoning / total caps per run, enforced at every LLM step boundary, plus per-call output caps and a tool-call cap.
- **[Compaction](docs/capabilities.md#compaction)** of long histories and traces (automatic and manual), and a cap on what the model sees of each tool result.
- **[Session memory](docs/capabilities.md#session-memory)** — opt-in: the agent keeps each conversation itself (in memory, in the SQLite store or in a store of yours) instead of being passed `history`.
- **[Skills](docs/capabilities.md#skills)** — agentskills.io-style `SKILL.md` instructions the planner picks and the executor loads on demand.
- **[Tool approval](docs/capabilities.md#tool-approval-and-autopilot)** — autopilot, ask-for-writes, ask-for-all or read-only, with glob rules and a runtime toggle.
- **[Large MCP catalogs](docs/capabilities.md#large-mcp-catalogs)** — tool search for hundreds of tools, `tools/list` pagination, connect timeouts.
- **[The stages' prompts](docs/capabilities.md#the-stages-prompts-what-you-can-change)** — `systemPrompt` reaches all four stages; what else shapes them.
- **[Prompt caching](docs/capabilities.md#prompt-caching)** — run-stable system prompts, Anthropic cache breakpoints, OpenAI cache keys.
- **[Subagents](docs/capabilities.md#subagents-worker_threads)** — a whole agent exposed as one tool, isolated in a `worker_thread`.
- **[Images, speech, transcription](docs/capabilities.md#media-images-speech-and-transcription)** — three optional tools, each mounted only when its model is configured; files on disk, never bytes in the context.
- **[Dynamic subagents](docs/capabilities.md#dynamic-subagents-helpers-the-model-starts-itself)** — opt-in: the model starts a helper for a sub-task itself, with a subset of its own tools and a share of its budgets; a helper can only have less than its parent.
- **[Background tasks](docs/capabilities.md#background-tasks-a-board-of-runs)** — `createTaskBoard`: several runs going at once, listed with their progress without asking a model, steered and stopped by id.
- **[A dispatcher](docs/capabilities.md#a-dispatcher-a-fast-model-that-manages-the-tasks)** — `createTaskDispatcher`: the tools with which a fast model (a realtime voice, a small chat model) starts, follows, corrects and stops those tasks for the person.
- **[Schedules](docs/capabilities.md#schedules-reports-and-runs-at-a-time)** — `createSchedules`: "give me the status every 5 minutes". Off by default; set only in a turn the person began, with the tools a run may use stated at once.
- **[Undo](docs/capabilities.md#undoing-what-a-task-did)** — `createTaskBoard({ agent, undo: true })`, `board.undo(id)` and the dispatcher's `task_undo`: lessons and tools marked `withUndo` are put back; everything else is reported as not undoable.
- **[Call journal](docs/capabilities.md#the-call-journal-exact-resume) and [parking](docs/capabilities.md#parking-a-run-a-persons-answer-or-a-result-from-outside)** — opt-in: a resume replays the interrupted step instead of running it again (no write twice), and a run that waits for a person's answer or a result from outside parks without failing and is resumed later, by any worker.
- **[A graph on your own workers](docs/capabilities.md#running-the-graph-on-your-own-workers)** — `agent.chooseMode`, `agent.planGraph` and `agent.proposeGraphEdit`: whether a request is worth a graph (`mode: 'auto'`'s question, the decision model first), the Orchestrator mode's graph and its edits for a host that runs each node as a job of its own (a durable workflow); every node's tools spelled out, nothing applied or approved for you.
- **[Search over files and chats](docs/capabilities.md#searching-files-and-past-chats)** — `@dudko.dev/agent/search`: words, pieces, BM25F and the merge with embedding vectors, in memory, the same order of results as the web app's search.
- **[SQLite store](docs/capabilities.md#storing-chats-and-files-the-sqlite-store)** — `@dudko.dev/agent/store-sqlite`: your application's chats, runs, files and settings in one database on Node's built-in `node:sqlite`, the same file the Dart store writes.
- **[Autonomy](docs/capabilities.md#autonomy)** — the agent looks things up and decides on its own instead of asking.

The rest of the docs:

- [Capabilities](docs/capabilities.md) — every feature above and the rest: planning or not, the
  replanner, resume and scale-out, parking, memory, consent, MCP servers' questions and skills,
  subagents, steering, egress, search, media, learning, the sandbox, pipelines, orchestrator mode,
  model tiers and decision models.
- [The `dd-agent` CLI](docs/cli.md) — the REPL, its commands and every environment variable.
- [Deploy](https://agent.dudko.dev/docs/deploy/) — one process, or a swarm on Temporal and
  Postgres, Cloudflare, Google Cloud or AWS.

<!-- family -->
## The family

One planning loop: two agents, the layers that put its chat on a page, the storage and server
contract behind them, and a native audio module for a desktop host. Every package has its page at
[agent.dudko.dev/docs](https://agent.dudko.dev/docs/). The
[live demo](https://agent.dudko.dev/demo/) and the [app](https://agent.dudko.dev/app/) are built
on them.

| Package | What it is |
| --- | --- |
| **[`@dudko.dev/agent`](https://agent.dudko.dev/docs/node/)** (this package) | The agent in Node: stdio and HTTP MCP servers, OAuth 2.1, a REPL CLI, persistence and resume |
| [`@dudko.dev/agent-web`](https://agent.dudko.dev/docs/browser/) | The same agent in a browser tab, with no backend: your own key or a local WebGPU model |
| [`@dudko.dev/agent-web-ui`](https://agent.dudko.dev/docs/ui/) | Its chat with no framework: the state, a controller, labels in 33 languages, Markdown |
| [`@dudko.dev/agent-web-react`](https://agent.dudko.dev/docs/react/) | React: the `useAgent` hook and a ready chat panel |
| [`@dudko.dev/agent-web-element`](https://agent.dudko.dev/docs/element/) | `<dd-agent-chat>`: the whole chat as a web component, for a page on any stack |
| [`@dudko.dev/agent-web-vue`](https://agent.dudko.dev/docs/vue/) | Vue 3: the `useAgent()` composable |
| [`@dudko.dev/agent-web-angular`](https://agent.dudko.dev/docs/angular/) | Angular: `injectAgent()`, the chat state as signals |
| [`@dudko.dev/agent-web-svelte`](https://agent.dudko.dev/docs/svelte/) | Svelte 4 and 5: `createAgent()`, the chat state as a store |
| [`@dudko.dev/agent-store-indexeddb`](https://agent.dudko.dev/docs/store-indexeddb/) | The agent's storage in a browser: chats, runs, files and settings in one IndexedDB database |
| [`@dudko.dev/agent-protocol`](https://agent.dudko.dev/docs/protocol/) | The HTTP + SSE API of an agent backend and the storage contract, with conformance runners |
| [`@dudko.dev/agent-audio-native`](https://agent.dudko.dev/docs/audio-native/) | Microphone, loudspeaker and echo cancellation for a Node or Electron host: a native module |
<!-- /family -->

## A chat UI for it

The agent streams typed events and takes messages, tool consent and answers to its questions, so
a UI can sit in front of it. On a server that UI connects over HTTP + SSE through a gateway that
speaks [agent-protocol](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol):
the [swarm deployments](https://agent.dudko.dev/docs/deploy/) serve one on Temporal, Cloudflare,
Google Cloud or AWS, and agent-protocol's in-memory reference backend shows how to serve one from
your own process. Then:

- **On a web page**: [`<dd-agent-chat backend="https://your-server.example/agent">`](https://agent.dudko.dev/docs/element/#an-agent-on-a-server-backend)
  on any stack, React's [`useRemoteAgent`](https://agent.dudko.dev/docs/react/#an-agent-on-a-server--useremoteagent),
  or [`@dudko.dev/agent-web-ui`](https://agent.dudko.dev/docs/ui/#an-agent-on-a-server)'s
  remote controller under the [Vue](https://agent.dudko.dev/docs/vue/),
  [Angular](https://agent.dudko.dev/docs/angular/) or [Svelte](https://agent.dudko.dev/docs/svelte/)
  bindings - the same chat, its consent prompts and questions, with no key in the browser.
- **In a Flutter app** (Android, iOS, macOS, Linux, Windows, the web):
  [`dudko_agent_flutter`](https://agent.dudko.dev/docs/flutter/)'s `RemoteAgentController` with
  the package's chat widgets.
- **At a terminal**: the [`dd-agent` CLI](docs/cli.md) of this package.

To see one: the support chat of [agent.dudko.dev](https://agent.dudko.dev) (the round button in
the corner) is this agent on a server - the Cloudflare swarm behind `<dd-agent-chat backend>`;
[A public chat on your site](https://agent.dudko.dev/docs/deploy/support/) is how to run your own.

The same loop also runs in a browser tab ([`@dudko.dev/agent-web`](https://agent.dudko.dev/docs/browser/)),
in Dart and Flutter ([`dudko_agent`](https://agent.dudko.dev/docs/dart/)) and in Rust
([`dudko-agent`](https://agent.dudko.dev/docs/rust/)), with the same configuration names and events.

## Install

```bash
npm install @dudko.dev/agent
```

Requires Node.js **22.6+** (the [SQLite store](docs/capabilities.md#storing-chats-and-files-the-sqlite-store), an entry of its own, needs **22.13+**).

Provider SDKs are **optional peer dependencies** — install only the one(s) you actually use:

```bash
# pick one (or more) per project
npm install @ai-sdk/openai
npm install @ai-sdk/anthropic
npm install @ai-sdk/google
npm install @ai-sdk/openai-compatible
npm install @ai-sdk/xai
npm install @ai-sdk/azure
npm install @ai-sdk/amazon-bedrock
npm install @ai-sdk/google-vertex
npm install @ai-sdk/deepseek
npm install workers-ai-provider          # cloudflare
# gateway: no extra install — ships inside `ai`
```

Setting `providerType` to a value whose SDK isn't installed throws a clear `"Provider package "@ai-sdk/X" is not installed"` error at `createAgent` time. Or build the model yourself and pass the object as `model`: the agent then imports no provider package at all (see [Your own model object](#your-own-model-object)).

### Your own model

Three ways, from the simplest:

1. **A server with an OpenAI-compatible API** - Ollama, LM Studio, llama.cpp's `llama-server`, vLLM,
   LocalAI or your own proxy. `providerType: 'openai-compatible'` plus its address; `apiKey` only if
   the server asks for one.

   ```ts
   const agent = await createAgent({
     clientName: 'my-app',
     providerType: 'openai-compatible',
     baseURL: 'http://localhost:11434/v1', // Ollama; LM Studio :1234/v1, llama-server :8080/v1, vLLM :8000/v1
     model: 'qwen3:8b', // the model's name on that server
     mcpServers: {},
     maxIterations: 6,
     maxStepsPerTask: 8,
     logLevel: 'info',
   })
   ```

   The model has to call tools: a small one that cannot is the usual reason a run goes nowhere.

2. **Any other AI SDK provider** - build its model and pass the object as `model` (see
   [Your own model object](#your-own-model-object)). The list of providers is the AI SDK's own:
   [ai-sdk.dev/providers](https://ai-sdk.dev/providers).
3. **A model of your own code** - an object that implements the AI SDK's language model interface
   ([writing a custom provider](https://ai-sdk.dev/providers/community-providers/custom-providers)),
   passed the same way.

## Quick start

```ts
import { createAgent } from '@dudko.dev/agent'

const agent = await createAgent({
  clientName: 'my-app',
  providerType: 'openai',
  apiKey: process.env.OPENAI_API_KEY!,
  model: 'gpt-4.1-mini',
  mcpServers: {
    docs: { url: 'https://mcp.example.com/mcp' },
  },
  maxIterations: 6,
  maxStepsPerTask: 8,
  logLevel: 'info',
})

const result = await agent.run({
  input: 'Find the latest pricing page and summarize the tiers.',
})

console.log(result.text)
console.log(`tokens: ${result.usage.totalTokens}`)

await agent.close()
```

### Streaming events

Pass an event handler as the second argument to `createAgent`, or per run via `onEvent`. Every event carries the `runId` of its run, so a handler shared by concurrent runs can tell them apart, and `seq` / `attempt`, its place in the run: `attempt` is 1 for a fresh run and one more for every [resume](docs/capabilities.md#resume-after-crash), `seq` counts the events of one attempt from 1. Ordered by `(attempt, seq)`, the events of a run are a total order, across crashes and resumes (see [Running on many workers](docs/capabilities.md#running-on-many-workers-scale-out-hooks)). The full union is [`AgentEvent`](./src/types.ts); this is the whole list, by stage.

**The loop**

| Event | When |
| --- | --- |
| `plan.thought-delta` | The planner's thought, streamed. |
| `plan.step-added` | A step of the plan is coherent enough to show (`step`, `index`). A hint for incremental UIs — it can still change before `plan.created`. |
| `plan.created` | The canonical plan (`plan`). |
| `plan.revised` | The replanner replaced the remaining steps (`plan`, `reason`). |
| `step.start` | A step began (`step`; `index` - its 1-based number in the run, counted across plan revisions and resumes; `total` - the steps done before it plus what the current plan has left, this one included: "2/3"; the browser package's numbers. `onStepStart`'s `index` is still the 0-based place in the current plan). With [model tiers](docs/capabilities.md#model-tiers-and-escalation): `tier`, `model`, `tierReason` - the tier it starts on and why. |
| `step.escalated` | The step failed on tier `from` and is retried on the stronger tier `to` (`model`, `reason`). See [escalation](docs/capabilities.md#model-tiers-and-escalation). |
| `step.text-delta` | The executor's text for the step. |
| `step.reasoning-delta` / `final.reasoning-delta` | The executor's / synthesizer's thoughts, when [thinking](docs/capabilities.md#thinking-reasoning) is on and the provider streams them. |
| `step.tool-call` / `step.tool-result` | A tool was called (`name`, `input`, `callId?`, `inputChanged?`) / returned (`output`, `ok`, `callId?`). `inputChanged: true`: the `input` shown is not what the model gave - `inputSanitizer` changed it, or a long string of a subagent's call was cut. `callId`: the id the tool was called with (`toolCallId`), the same in both. |
| `step.complete` | The step finished (`result`; with tiers it carries `tier`, `model` and `escalations`). |
| `replan.decision` | The replanner's verdict: `mode: 'continue' \| 'revise' \| 'finish'`, `reason`, and `cause: 'last-step' \| 'clean-step' \| 'llm-decision' \| 'user-message' \| 'user-answer' \| 'decision-model'` (`user-answer`: the person answered a question in the step just done) (the last with `confidence`: a [decision model](docs/capabilities.md#decision-models) decided and the replanner was not called). `failed: true` when the replanner call itself failed and `continue` is the fallback (see [When the replanner fails](docs/capabilities.md#when-the-replanner-fails)). |
| `revisions.exceeded` | The cap on plan revisions (`cap`) was reached; the run goes on to synthesize. |
| `final.text-delta` | The final answer, streamed. |
| `final` | The final answer, whole (`text`). |
| `retry` | A stage failed and is being retried (`phase`, `attempt`, `error`). |
| `error` | A stage failed for good (`error`, `phase: 'plan' \| 'execute' \| 'replan' \| 'synthesize' \| 'init'`). It ends the run, except for a planner failure (the run answers directly from a one-step fallback plan) and a replanner failure (the run [carries on with the plan it has](docs/capabilities.md#when-the-replanner-fails)). |
| `log` | A log line (`level`, `message`), the same ones `config.logger` gets. |

**Budgets, context and cost**

| Event | When |
| --- | --- |
| `triage.decided` | [`planning: 'auto'`](docs/capabilities.md#deciding-per-request-planning-auto) decided how the run starts: `planning` (`true` = the planner, `false` = one direct step), `reason`, `by: 'decision-model' \| 'model' \| 'fallback'`, and with `mode: 'auto'` `mode: 'orchestrator'` when it chose a graph. Before `plan.created`; not on a resume. |
| `orchestrator.graph` | [`mode: 'orchestrator'`](docs/capabilities.md#orchestrator-mode-the-agent-lays-out-its-own-pipeline) laid the work out as a graph: `version`, `graph`, `definition` (what the engine runs), `thought`. Before `plan.created` (the nodes as steps); again on a resume. |
| `orchestrator.fallback` | No graph that runs could be laid out (the call failed, or it was still invalid after one repair): `reason`, `issues?`; the run goes on in the plan mode. |
| `orchestrator.edit` | The graph editor decided at a pause between waves: `version`, `mode` (`'edit' \| 'finish'`), `ops`, `reason`, `trigger`, `status: 'applied' \| 'refused' \| 'pending-approval'`, `graph?`, `definition?`, `diff?`, `issues?`, `widens?`, `tainted?`. |
| `decision` | A [decision model](docs/capabilities.md#decision-models) was asked a question: `point` (`'replan' \| 'route' \| 'triage'`), `accepted`, `choice?`, `confidence?`, `threshold`, `reason?` (`'low-confidence' \| 'invalid-choice' \| 'invalid-confidence' \| 'error' \| 'timeout' \| 'needs-model'` - why the ordinary model call ran instead), `error?`, `durationMs`, `model?`. |
| `usage` | Per LLM call; `phase` is `'plan' \| 'execute' \| 'replan' \| 'synthesize' \| 'compact' \| 'subagent' \| 'decision' \| 'media' \| 'search'`. Counted live into [`agent.usage`](docs/capabilities.md#usage-what-a-session-has-spent). Phase `'decision'` is a decision-model call (`usage.decisionCalls: 1` plus the tokens its API reported). A call to a [media model](docs/capabilities.md#media-images-speech-and-transcription) is a `usage` event of phase `'media'`: zero tokens, and the media fields of `usage` (`mediaCalls`, ...) with the units. Phase `'search'` is the model call behind a [`web_search` through Google](docs/capabilities.md#the-google-provider-google-search-through-gemini-grounding): the tokens its API reported. |
| `budget.exceeded` | A run cap was crossed; `kind: 'input' \| 'output' \| 'reasoning' \| 'total' \| 'tool-calls'`, `tokens`, `cap`; `scope: 'tasks'` when it is the budget the tasks of a [board](docs/capabilities.md#background-tasks-a-board-of-runs) share. |
| `context.compacted` | History, trace or stale tool results were compacted (`scope: 'history' \| 'trace' \| 'tool-results'`, `beforeTokens`, `afterTokens`, `fallback?`: no summary could be written, so the older part was shortened without one). |

**Tools, skills and consent**

| Event | When |
| --- | --- |
| `skill.activated` | A skill became active (`by: 'plan' \| 'tool'`; `server` for a skill an MCP server serves). |
| `tools.discovered` | `find_tools` activated tools (`query`, `names`). |
| `tool.approval-requested` / `tool.approval-resolved` | The approval gate asked / decided (`automatic` for rule, mode and timeout denials). `beyondGrant` on a request: the tool is outside the run's `toolGrant`. `mcpSkills` on a request: the call runs code while the run acts on those MCP skills (always asked). `site` on a request: `web_fetch` wants a [site that is not on the allow list](docs/capabilities.md#asking-about-a-site-that-is-not-on-the-list). `siteWrite` on a request: `web_fetch` wants to write to a [site with access set up](docs/capabilities.md#a-sites-own-headers-keys-the-model-never-sees) (method, URL, body and header names, never a value). `skill` on a request (`name: 'load_skill'`): an MCP server's skill about to enter the model's context - see [MCP skills](docs/capabilities.md#mcp-skills-experimental). `summary` on a request: the tool's own words about the call (`withApprovalSummary`). `parked: true` on a resolution: nobody answered yet - the run [parks](docs/capabilities.md#parking-a-run-a-persons-answer-or-a-result-from-outside) with the question. |
| `user.question-asked` / `user.question-answered` | The model asked the person a question ([`askUser`](docs/capabilities.md#asking-the-user-a-question-with-choices)) and `onQuestion` is being called (`id`, `question`, `options: { label, description? }[]`, `multiple`, `allowOther`, `step?`, `subagent?` - the model's text, cleaned) / how it ended (`id`, `action: 'choice' \| 'other' \| 'declined' \| 'timeout' \| 'stopped'`, `automatic`, `choice?` - the labels picked -, `reason?: 'handler-error' \| 'invalid-answer' \| 'cannot-park'`). Never the person's own words. With the journal the id is the id of the item a [park](docs/capabilities.md#parking-a-run-a-persons-answer-or-a-result-from-outside) on it would have; a question the run parks on is answered in the attempt that resumes it. |
| `mcp.elicitation-requested` / `mcp.elicitation-answered` | An MCP server asked the user for input during a tool call and `onElicitation` is being called (`id`, `server`, `tool`, `mode`, `message`, `requestedSchema?`, `url?`, `step?`, `subagent?` - the server's text, cleaned and capped) / the question was settled (`action`, `automatic`, `reason?`, `fields?` - field names, never a value). See [MCP elicitation](docs/capabilities.md#mcp-elicitation-a-server-asks-the-user). |
| `egress.request` | A `web_fetch` request (or `web_search`'s call to its [search API](docs/capabilities.md#search-finding-the-page-to-fetch)), allowed or refused by the [egress policy](docs/capabilities.md#egress-what-the-model-may-fetch) (`url` is origin and path only, `allowed`, `status?`, `reason?`). |
| `media.generated` | A [media tool](docs/capabilities.md#media-images-speech-and-transcription) wrote a file: `kind: 'image' \| 'speech'`, `path` (absolute), `mediaType`, `bytes`, `model`, `references?` (`{ used, count, paths, fitted? }`: the reference pictures of a `generate_image` call, whether they were sent), `step?`. The bytes are in the file, never in an event. |
| `media.transcribed` | An audio file became text: `source: 'attachment' \| 'tool'`, `name`, `text` (what the model reads), `language?`, `durationInSeconds?`, `model`. |
| `skill.learned` / `skill.forgotten` | The agent wrote, rewrote (`update`) or removed a lesson — see [Learning](docs/capabilities.md#learning-lessons-that-outlive-the-task) (`name`, and for a lesson `description`, `chars`, `sources`). |

**Subagents and steering**

| Event | When |
| --- | --- |
| `subagent.start` / `subagent.event` / `subagent.complete` / `subagent.error` | A subagent's lifecycle and its forwarded child events - a static one (`createSubagentTool`, local or [remote](docs/capabilities.md#remote-subagents-isolation-remote)) or a helper the model started (`subagents.dynamic`, `dynamic: true`). `start` carries `parentId` and `depth`, `error` carries `stopped` when the user stopped it. A `subagent.event` envelope is numbered (`seq`) in the parent run; the child event inside keeps its own `runId` / `seq` / `attempt`. See [the subagent tree](docs/capabilities.md#the-subagent-tree-from-the-events). |
| `message.queued` / `message.delivered` | A `RunControl.send()` message is waiting for a boundary / the model has seen it (`at: 'round' \| 'step' \| 'final'`; in a graph `'step'` means that the graph editor's decision about it is on record). See [Steering a run](docs/capabilities.md#steering-a-run-that-is-already-going). |
| `page.context` | A [page context](docs/capabilities.md#page-context-what-the-user-is-looking-at) reached the run: `at: 'run'` (with `run({ context })`) or `'message'` (with a `control.send(text, { context })`, when delivered). The KEYS only (`keys`), never the values; `dropped` = entries the caps, the cleaning or `config.pageContext` left out. |
| `lease.lost` | With [`runLease`](docs/capabilities.md#running-on-many-workers-scale-out-hooks): a renew answered false (`reason: 'refused'`), threw (`'error'`, the message in `error`) or did not answer before the lease ran out (`'expired'`); `owner`. The run is aborted at once and persists nothing more; it rejects with `RunLeaseError` (`lost: true`). |
| `run.parked` | The run [parked](docs/capabilities.md#parking-a-run-a-persons-answer-or-a-result-from-outside): `items` (what it waits for, each with its stable `id` and `kind: 'approval' \| 'tool'`), `at`. `run()` resolves with `result.parked`; the snapshot is `'waiting'`. |
| `journal.diverged` | A resumed run's request at `position` is not the one [recorded there](docs/capabilities.md#the-call-journal-exact-resume) (`kind: 'model' \| 'tool'`, `stage?`): from here the run is live. Positions only, never content; once per run (and per run inside one of its calls). |

**Pipelines**

| Event | When |
| --- | --- |
| `pipeline.started` / `pipeline.finished` | A [pipeline](docs/capabilities.md#pipelines) run began (`pipeline?`) / ended (`stoppedBy?`, `runs`). |
| `pipeline.node.started` / `pipeline.node.finished` / `pipeline.node.failed` | A node visit began (`nodeId`, `visit`, `from`), answered (`text`, `route?`, `usage?`) or failed (`error`, a string). |
| `pipeline.node.checked` | `createPipeline`'s `checkNode` found a node's answer not done (`problems`, `attempt`, `retrying`). |
| `pipeline.node.skipped` | An edge fired towards a node but a cap refused the visit (`nodeId`, `from`, `reason: 'maxRuns' \| 'maxNodeVisits' \| 'removed'` - 'removed': a revision of the graph took it out). |
| `pipeline.edge` | An edge was decided (`from`, `to`, `edgeId`, `visit` of the source node, `fired`). |

Events a pipeline forwards from a node's agent carry `nodeId` and `visit` next to `runId`.

```ts
const agent = await createAgent(config, (event) => {
  if (event.type === 'final.text-delta') process.stdout.write(event.delta)
})
```

### Cancellation

```ts
const ac = new AbortController()
setTimeout(() => ac.abort(), 30_000)

await agent.run({ input: '...', signal: ac.signal })
```

The run-level signal terminates everything. To cancel a single step (e.g. a long tool call) without aborting the whole run, use `onStepStart` — the cancelled step records as `blocked: true` and the replanner runs next:

```ts
await agent.run({
  input: '...',
  onStepStart: ({ step, abort }) => {
    if (step.suggestedTools?.includes('expensive_tool')) {
      abort()
    }
  },
})
```

### OpenTelemetry

The agent emits OTel spans for `agent.run`, `agent.plan`, `agent.execute_step`, `agent.replan`, and `agent.synthesize` via the `@opentelemetry/api` package (no `agent.plan` span for a run with [`planning: false`](docs/capabilities.md#running-without-a-planner), no `agent.synthesize` with `synthesize: false`: a stage that does not run opens none). With no SDK installed, the calls are no-ops; install your favorite OTel exporter (jaeger, otlp, console) and you get traces and parent-child relationships out of the box. Span attributes are documented in [`src/tracing.ts`](./src/tracing.ts).

### Reconnecting MCP

Use `getHeaders` on a server config to inject fresh credentials at connect time, then call `agent.reconnect()` after a token rotation. Reconnect refuses while runs are in flight. When none of the configured servers connects, it throws and the tools you had stay; when only some fail, it succeeds and their tools are gone until a later reconnect.

`getHeaders` is resolved **once per connect**, so it cannot save a token that expires mid-run — for that, use OAuth.

### MCP over HTTP+SSE

A server that still speaks the deprecated HTTP+SSE transport (2024-11-05: a `GET` stream whose
`endpoint` event names where to `POST`) is reached with `transport: 'sse'`:

```ts
mcpServers: {
  legacy: { url: 'https://mcp.example.com/sse', transport: 'sse', headers: { Authorization: `Bearer ${process.env.MCP_TOKEN}` } },
}
```

`headers`, `getHeaders`, `authProvider` (OAuth) and `fetch` work as for Streamable HTTP, the
enterprise provider's refused grant included, with one difference: the SDK's SSE transport has no
`onInsufficientScope`, so a 403 `insufficient_scope` fails the call and never asks again for a
wider scope (whatever the provider). It has no
2026-07-28 form: with `'sse'`, `protocol` must be absent or `'legacy'` - anything else, or a
`transport` that is neither `'streamable-http'` (the default) nor `'sse'`, fails that server with
the reason and the others still mount.

On this transport the stream IS the session, so a stream that drops (the network, a proxy, a
server restart) takes the session with it. The connector opens a new one by itself, with the
backoff Streamable HTTP's `reconnection` describes - the same option and defaults:
`initialReconnectionDelay` 1 000 ms, `reconnectionDelayGrowFactor` 1.5, `maxReconnectionDelay`
30 000 ms, `maxRetries` 5. A new stream is a new session: the handshake (`initialize`) and the
listing run again, and the mounted tool names stay as they are; when the new listing differs
from the one the tools were mounted from, the tools-changed callback fires as it does for
`notifications/tools/list_changed` (the refresh is yours, as ever). A call that was in flight when
the stream dropped fails with `McpSseUnavailableError` (`reason: 'dropped'`) and is **never sent
again** - a tool call is not idempotent, and whether the server ran it is unknown. A call made
while the connector reconnects waits for it, at most the server's connect deadline
(`connectTimeoutMs`, 30 s by default), and then fails (`'reconnecting'`). After `maxRetries` failed
attempts the server is given up on: an `error` line in the log, and every call fails (`'down'`)
until you connect it again (`agent.reconnect()`, as ever). Each drop and each failed
attempt is a `warn` line in the log, the reconnection an `info` one; nothing is tried after
`close()`.

### MCP protocol revision

Per server, `protocol` says which revisions of the protocol the connection may use:

```ts
mcpServers: {
  docs: { url: 'https://docs.example.com/mcp' },                       // 'legacy', the default
  crm: { url: 'https://crm.example.com/mcp', protocol: 'auto' },
  files: { command: 'files-mcp', protocol: 'modern' },
}
```

| `protocol` | What is spoken | Against a server of the other kind |
| --- | --- | --- |
| `'legacy'` (default, same as leaving it out) | The 2025 revisions: the `initialize` handshake. | A server that speaks only 2026-07-28: the connect fails at once with `Unsupported protocol version: 2025-11-25`. |
| `'auto'` | The server is asked first (`server/discover`). One that answers with 2026-07-28 is spoken to that way; any other gets the 2025 handshake on the same connection. | Works with both. A probe that goes wrong in another way (HTTP 5xx, an answer that is not JSON-RPC, no answer over HTTP) fails the connect: an outage is not read as "an old server". |
| `'modern'` | 2026-07-28 only. | A 2025 server: the connect fails at once with `the server did not offer pinned protocol version 2026-07-28 …`. |

The revision is decided **once, at connect**, by that one probe. No tool call is ever sent again in another revision. What was negotiated is on the log: `[mcp] crm: protocol 2026-07-28 (modern: stateless, no session; configured 'auto')`, or `… protocol 2025-11-25 (legacy: the initialize handshake; configured 'auto')` after a fall back - level `info`, one line per server whose `protocol` is `auto` or `modern`. The modes are the SDK's `versionNegotiation` (`'auto'`, and a pin to `2026-07-28` for `'modern'`): `'modern'` stays on 2026-07-28 when the SDK learns a newer one, `'auto'` takes the newest the SDK and the server share.

What is different on 2026-07-28:

- **No session and no handshake.** Every request carries the revision, the client's name and its capabilities, and the HTTP headers `MCP-Protocol-Version`, `Mcp-Method` and (for a tool call) `Mcp-Name`. There is no `Mcp-Session-Id`, no GET stream and nothing to reconnect; `agent.reconnect()` still works. This package does not send `Mcp-Param-*` headers (the mirror of tool arguments a server may ask for with `x-mcp-header`).
- **Tool list changes.** A server cannot write to the client unasked, so the connector opens a `subscriptions/listen` stream at connect - when the server advertises `tools.listChanged` - and `notifications/tools/list_changed` arrives there; the agent re-lists. When that stream ends while the connection is open, **it is opened again**, and once it is back the agent re-lists once - exactly as after a notice, since a change made in the gap was announced to nobody:
  - **Which ends.** A dropped stream (no result: the network, a proxy, a crash) and one the server closed with its result (a process shutting down: on a stateless revision the next request may reach another one) are both retried, and so is an attempt that failed for a passing reason (a 5xx, a timeout, no connection, the server's "subscription limit"). Never retried: 401 / 403 (authorization is the OAuth flow's to fix), 404 / 405 / `-32601` (the server does not offer the method), `-32602`, and an acknowledgement without `toolsListChanged`.
  - **When.** Exponential backoff with jitter: at most 1 s before the first attempt, then 2 s, 4 s, ... up to 60 s, each less a random share of up to half. The count starts over only after a stream that stayed up a minute, so a server that accepts and drops at once is not a fresh start every time; after **10 attempts in a row** it gives up.
  - **What is logged.** One `warn` per loss or failed attempt, with the attempt and the delay (`[mcp] crm: the tool list change stream ended (dropped); listening again in 0.8 s (attempt 1 of 10)`), one `info` when the stream is back, one `warn` on giving up. The transport may log its own `transport error` line for the same loss.
  - `agent.close()` (and `agent.reconnect()`, for the old connection) takes down a pending retry and an attempt in flight: nothing is left to keep the process alive. After it gave up, `agent.reconnect()` opens a new stream.
  - There is no setting: the stream exists only to announce changes, the retries are bounded, and a server that wants no listeners says so with a 404. The 2025 revisions are unchanged: their notices come on the GET stream, which the transport resumes by itself.
- **`input_required` needs `onElicitation`.** Without it, a tool that asks the user something (elicitation) or asks for the call to be sent again with a state fails with `MCP tool "x" did not finish: the server asked for more input …`; the call is not repeated. The client then declares no elicitation capability, so a server that checks answers `-32021` instead. With it, see [MCP elicitation](docs/capabilities.md#mcp-elicitation-a-server-asks-the-user). A request for sampling or roots in that answer is answered only with `mcpSampling` / the server's `roots` - see [MCP sampling and roots](docs/capabilities.md#mcp-sampling-and-roots-a-server-asks-the-model).
- **Results and errors** reach the model as on the 2025 revisions: `isError` is a failed call, `structuredContent` and the `outputSchema` note work the same way.
- **OAuth** is unchanged: the probe is simply the first request to get the 401.
- **stdio.** `'auto'` and `'modern'` ask on a **second, short-lived process** started from the same `command` (a 2025 server may exit on a request it does not know; that must not cost the session its process): the command runs twice per connect. A server that does not answer the probe at all is taken for a 2025 one after 5 s (half the connect timeout, if that is less).

`MCP_SERVERS` (the CLI) takes the field as it is: `{"crm":{"url":"https://…","protocol":"auto"}}` - and `skills` and `connectTimeoutMs` the same way (see [the CLI](docs/cli.md)).

### MCP over OAuth 2.1

Point `authProvider` at an `OAuthClientProvider` and the SDK discovers the authorization server (RFC 9728), registers this client when it has no `client_id` yet - dynamically (RFC 7591) or by its client ID metadata document (CIMD), automatically or one of them only (`registration`) - runs PKCE, and — the part a header cannot do — **refreshes the access token on a 401 and retries the request**. `createNodeOAuthProvider` persists tokens and the registration in a `0600` JSON file, so a restarted process picks up where it left off.

```ts
import { createAgent, createNodeOAuthProvider, finishMcpOAuth } from '@dudko.dev/agent'

const auth = createNodeOAuthProvider({
  serverUrl: 'https://mcp.example.com/mcp',
  redirectUrl: 'http://127.0.0.1:8765/callback', // whatever you listen on
  onAuthorizationUrl: (url) => console.error('Authorize here:', url.href),
})

const agent = await createAgent({ /* … */ mcpServers: { docs: { url: auth.serverUrl, authProvider: auth } } })

// First run only: the server answers 401, the connect result carries
// needsAuthorization, and the operator visits the URL above. Feed the code back:
await finishMcpOAuth(auth, { code, state, iss }) // iss: pass it when the redirect carries one
await agent.reconnect()
```

Nothing is printed or opened on your behalf; `onAuthorizationUrl` and the loopback listener are yours to wire. `agent.listTools()` stays empty until the flow completes — a server that needs authorization reports `needsAuthorization: true` in its connect result rather than a generic failure. `MCP_SERVERS` (the CLI's env config) is JSON, so it can only express static `headers` (plus `protocol`, `skills` and `connectTimeoutMs`); OAuth is a library-level feature.

- **`iss` (RFC 9207).** `finishMcpOAuth` checks the `iss` query parameter of the redirect against the authorization server the flow was started with, after `state` and before the code is exchanged. A different issuer is refused (a mix-up attack: a code meant for one server sent to another), and so is a missing `iss` when the server's metadata says `authorization_response_iss_parameter_supported: true`. The comparison is exact, character for character. Read `iss` off the callback URL together with `code` and `state`; `checkAuthorizationResponseIssuer` is the rule on its own.
- **`clientMetadataUrl` (CIMD).** Host a client ID metadata document and pass its URL: an authorization server that advertises `client_id_metadata_document_supported` takes the URL as the `client_id`, and no registration request is made. Other servers get dynamic registration, and a registration already in the store wins over both. The URL must be https with a path (anything else throws when the provider is built), and the document must list the same `redirect_uris` as `redirectUrl`.
- **`registration`: how the client is registered** - `'auto'` (the default), `'cimd'` or `'dcr'`; the browser package has the same option.

  | value | the client | an authorization server without CIMD support |
  |---|---|---|
  | `'auto'` | the document where the server advertises `client_id_metadata_document_supported` (and `clientMetadataUrl` is set), a dynamic registration elsewhere; a stored client is used as it is | dynamic registration |
  | `'cimd'` | the document only; needs `clientMetadataUrl` (building the provider throws without one) | **refused before anything is sent to its registration endpoint**: the connect (or `beginMcpOAuth`) fails with `… does not support client ID metadata documents (CIMD), which this connection requires (registration: 'cimd') - nothing was sent to its registration endpoint`, and what discovery found is dropped, so the next attempt reads the server's metadata again |
  | `'dcr'` | a dynamic registration only, even with a `clientMetadataUrl` (the provider's `clientMetadataUrl` is then `undefined`: the SDK never sees the URL) | dynamic registration |

  `await auth.registrationKind()` says how the stored client was made - `'cimd'`, `'dcr'` (also a client you saved yourself), or `undefined` when there is none this provider would use; `auth.registration` is the setting. Under `'cimd'` / `'dcr'` **a stored client of the other kind is not reused**: it is forgotten together with the tokens issued to it (a token belongs to its client) before either is read, and the operator authorizes again. The kind is stamped on the stored record when it is saved, so a later change of `clientMetadataUrl` does not make a document client look like a dynamic one; a record with no stamp is CIMD when its `client_id` is the document configured now.
- **Registration** describes a public PKCE client. `application_type` follows the redirect URL: `'native'` for a loopback address (the usual CLI callback), `'web'` for an https one. Change any field through `clientMetadata`.
- **Discovery is stored** next to the tokens (the authorization server and its metadata), so later calls skip it and the issuer check has something to compare with. `auth.reset()` forgets it with everything else - use it when a server moved to another authorization server. A code is exchanged only when that record is still there: a flow whose discovery state is gone (the store was cleared in between) is refused by `finishMcpOAuth` with `Authorization cannot be completed: ... start the authorization again`. Tokens already in the store are not touched; begin again and the new redirect completes.
- **Credentials belong to the authorization server that issued them.** The registration and the tokens are stored with an `issuer` stamp and are never presented to another authorization server: stamped for a different one, they are read as absent and a new authorization is asked for. Stored values with no stamp are used as they are and stamped on first use (the SDK says so once on stderr). A custom `IOAuthStore` only has to return what it was given.
- **A token endpoint must be https** (or loopback). The SDK refuses to send a code, a refresh token or a grant to a plain-http token endpoint; the error names it, and no new authorization is started in its place.
- **The metadata must be the server's own.** Authorization server metadata whose `issuer` is not the URL it was fetched for is refused by the SDK (RFC 8414 section 3.3): the connect fails with the two issuers named, and nothing is registered.
- **`403 insufficient_scope`.** When the server answers a request with `403` and `WWW-Authenticate: Bearer error="insufficient_scope"`, the tool call fails with `Insufficient scope: required "<scope>"` (the SDK's `InsufficientScopeError`, with `requiredScope`). No authorization is started from inside a run: a new authorization URL in the middle of a tool call would replace the state and PKCE verifier of the one you may have open. Provide the scope up front (`scope`), or authorize again with it. A provider **without** a human step (no `redirectUrl`: the enterprise one below) asks once for the wider scope and retries the request once.
- **A refresh whose result cannot be saved is an error**, not a new authorization: when the store throws while saving refreshed tokens, the connect (or the tool call) fails with the store's error.

### MCP with enterprise-managed authorization (ID-JAG)

When the company's identity provider decides who may use which MCP server (the MCP extension `io.modelcontextprotocol/enterprise-managed-authorization`, also called Cross App Access), there is no consent page and nobody to send anywhere. Your application already holds the user's OpenID Connect ID token from single sign-on; the provider turns it into an access token in two POSTs:

1. **at the IdP** - an RFC 8693 token exchange: the ID token goes in, an Identity Assertion JWT Authorization Grant (**ID-JAG**) addressed to the MCP server's authorization server comes out;
2. **at the MCP server's authorization server** - an RFC 7523 `jwt-bearer` grant: the ID-JAG goes in, an ordinary access token comes out.

```ts
import { createAgent, createEnterpriseOAuthProvider } from '@dudko.dev/agent'

const auth = createEnterpriseOAuthProvider({
  serverUrl: 'https://mcp.example.com/mcp',
  // This client as registered at the MCP server's authorization server.
  clientId: 'agent',
  clientSecret: process.env.MCP_AS_CLIENT_SECRET,
  expectedIssuer: 'https://auth.example.com', // required with clientSecret: nothing goes to any other
  // This client as registered at the IdP (the audience of the ID token).
  idp: {
    tokenEndpoint: 'https://acme.idp.example/oauth2/token',
    clientId: 'agent-at-idp',
    clientSecret: process.env.IDP_CLIENT_SECRET,
  },
  getIdToken: () => session.idToken, // yours: called each time a new ID-JAG is needed
  scope: 'mcp:tools', // optional
})

const agent = await createAgent({
  ...config,
  mcpServers: { docs: { url: 'https://mcp.example.com/mcp', authProvider: auth } },
})
```

- **When it runs.** Before the first request when there is no usable token, and again whenever the token expires or the server answers 401. Each time is a fresh ID token from `getIdToken` and a fresh exchange: the ID-JAG takes the place of a refresh token, and a refresh token the authorization server returns anyway is not used.
- **What is stored.** The access token and what discovery found, in the same kind of store as the interactive provider (`store`, default the `0600` file). The ID token, the ID-JAG, the client assertions and the private key are never stored, logged or put in an error. Use one store per user.
- **What is checked before anything is sent.** `serverUrl`, the IdP token endpoint, the authorization server and its token endpoint must be https (or loopback). The ID-JAG is requested for the issuer and the resource that discovery found for this server - never for a value you pass - and the authorization server's metadata must name the URL it was fetched from as its issuer. With `expectedIssuer`, any other authorization server gets nothing. The IdP's answer must be a 200 with `issued_token_type` `urn:ietf:params:oauth:token-type:id-jag` and a token; otherwise nothing reaches the authorization server. A redirect from the IdP is refused.
- **`expectedIssuer` is required with `clientSecret` and with `private_key_jwt`.** Without it the MCP server's metadata would choose who receives the secret, or which audience a signed assertion is made for, so the provider throws when it is built (`clientSecret needs expectedIssuer`, `private_key_jwt needs expectedIssuer`). A client with no credential at the authorization server may omit it: the only thing sent there is then the ID-JAG, which the IdP addressed to that one server and which no other can use. (The latest draft lets an authorization server accept such a client only with a key-bound ID-JAG, which is not supported here, so expect most servers to want a credential.)
- **Client authentication, per hop.** At the IdP: `idp.clientAuthMethod` is `'client_secret_basic'` (the default with a secret), `'client_secret_post'` or `'private_key_jwt'`; no secret sends `client_id` alone. At the authorization server: `clientAuthMethod` is one of those or `'none'`; left out, the SDK picks from the server's metadata.
- **`private_key_jwt`** (RFC 7523 section 2.2) signs a client assertion instead of sending a secret. Give `privateKey` (a PEM string, a JWK object or a `KeyObject`), `algorithm` (`ES256`, `RS256`; also `ES384`, `ES512`, `RS384`, `RS512`, `PS256`, `PS384`, `PS512`) and optionally `keyId` - on the provider for the authorization server, inside `idp` (with `idp.issuer`) for the IdP. The key must be one for that algorithm, or signing is refused. Each assertion has `iss` = `sub` = the client id, a random `jti`, an `exp` 60 seconds away, the header `typ: client-authentication+jwt`, and as its only `aud` the **issuer identifier** of the server it is for (`idp.issuer`, or the authorization server's issuer once it matched `expectedIssuer`) - not the token endpoint URL, unless `assertionAudience` says so (below). That is the rule of `draft-ietf-oauth-rfc7523bis`: an assertion made for the IdP is useless at the authorization server and the other way round. The key and the assertions are never stored, logged or put in an error, and the provider does not show them when printed or serialized. Signing uses `node:crypto`; there is no new dependency.

  ```ts
  createEnterpriseOAuthProvider({
    serverUrl: 'https://mcp.example.com/mcp',
    clientId: 'agent',
    clientAuthMethod: 'private_key_jwt',
    privateKey: process.env.MCP_AS_PRIVATE_KEY_PEM,
    algorithm: 'ES256',
    keyId: 'agent-2026',
    expectedIssuer: 'https://auth.example.com',
    idp: {
      tokenEndpoint: 'https://acme.idp.example/oauth2/token',
      issuer: 'https://acme.idp.example',
      clientId: 'agent-at-idp',
      clientAuthMethod: 'private_key_jwt',
      privateKey: idpJwk,
      algorithm: 'RS256',
    },
    getIdToken: () => session.idToken,
  })
  ```
- **`assertionAudience` and `assertionType`: for a server built to RFC 7523.** The assertion above follows `draft-ietf-oauth-rfc7523bis`. Many deployed identity providers were built to RFC 7523 as published: they expect the **token endpoint URL** as `aud` and may refuse a `typ` they do not know. Two options, each available on the provider (for the authorization server) and inside `idp` (for the IdP), each only with `private_key_jwt`, and independent of each other and of the other hop:

  | Option | Values | Default |
  | --- | --- | --- |
  | `assertionAudience` / `idp.assertionAudience` | `'issuer'`: the server's issuer identifier. `'token-endpoint'`: its token endpoint URL - `idp.tokenEndpoint` for the IdP; for the authorization server the `token_endpoint` of the discovered metadata, used only after that metadata matched `expectedIssuer` and the endpoint passed the https-or-loopback check | `'issuer'` |
  | `assertionType` / `idp.assertionType` | `'client-authentication+jwt'` or `'JWT'`: the `typ` header | `'client-authentication+jwt'` |

  With `idp.assertionAudience: 'token-endpoint'`, `idp.issuer` is not required. The default is the issuer because an assertion addressed to a token endpoint URL is what the bis draft forbids: the token endpoint is one field of a metadata document, and a client that takes its audience from metadata can be handed a document naming an honest server's endpoint (audience injection) and made to sign an assertion that is valid there. Here neither value ever comes from the MCP server alone, so `'token-endpoint'` gives up the defence in depth and not the check itself - use it only for a server that refuses the issuer form. A value other than the ones listed, or either option without `private_key_jwt`, throws when the provider is built.

  ```ts
  createEnterpriseOAuthProvider({
    // ...as above, for an IdP and an authorization server built to RFC 7523
    clientAuthMethod: 'private_key_jwt',
    assertionAudience: 'token-endpoint', // aud = the discovered token endpoint
    assertionType: 'JWT',
    expectedIssuer: 'https://auth.example.com',
    idp: {
      tokenEndpoint: 'https://acme.idp.example/oauth2/token', // aud of the IdP assertion
      clientId: 'agent-at-idp',
      clientAuthMethod: 'private_key_jwt',
      privateKey: idpJwk,
      algorithm: 'RS256',
      assertionAudience: 'token-endpoint',
      assertionType: 'JWT',
    },
    // ...
  })
  ```
- **A client ID metadata document as `clientId`.** `clientId` may be the https URL of a client ID metadata document (CIMD) you host, for an authorization server that resolves clients that way instead of pre-registering them. The URL must be https with a path of its own, and takes no `clientSecret` (a public document establishes no shared secret): such a client uses `private_key_jwt`, with the keys the document lists in `jwks` / `jwks_uri` and `token_endpoint_auth_method: 'private_key_jwt'`, or no credential. The IdP must know the client by the same URL, because it goes into the ID-JAG's `client_id`.
- **Errors say who refused, and say it briefly.** `EnterpriseOAuthError` has `hop`: `'idp'` (the exchange: `Enterprise IdP token exchange failed: ...`), `'authorization-server'` (the grant) or `'discovery'`, and `code` with the OAuth error. A refusal by the authorization server reads `MCP authorization server refused the ID-JAG grant: invalid_grant (HTTP 400)` - the code and the status, never the server's own text. What the server said goes to the log (`connectMcpServers`' log at `warn`, or the provider's `onLog`), with the ID token, the ID-JAG, the client assertion, the secrets and the key cut out first. This holds at connect and in the middle of a session: when a token dies during a run and the server refuses a new one, the tool call fails with the same `EnterpriseOAuthError`. A refusal fails that server's connect (`results[].error`) with no `needsAuthorization` - there is nobody to ask - and is not retried, since every grant is already a fresh one. `auth.authorize()` runs the flow on its own if you want to fail early. If you hand the provider to an SDK transport yourself, give that transport `auth.transportFetch(fetch, log)` as its `fetch` to get the same behaviour.
- **Not supported:** SAML assertions or a refresh token as the subject token, key-bound (DPoP) ID-JAGs, `client_secret_jwt`.
- **What it follows.** `draft-ietf-oauth-identity-assertion-authz-grant` and the extension's 2026-07-28 revision.

## Configuration

`createAgent(config)` accepts an [`IAgentConfig`](./src/types.ts). Highlights:

| Field | Notes |
| --- | --- |
| `providerType` | `'openai' \| 'anthropic' \| 'google' \| 'openai-compatible' \| 'xai' \| 'azure' \| 'amazon-bedrock' \| 'google-vertex' \| 'deepseek' \| 'gateway' \| 'cloudflare'`. Each provider's SDK is an **optional peerDependency** — install only the package(s) you intend to use; setting `providerType` to a missing one throws at `createAgent` time. The provider of every model given as an id; optional when every stage runs on a [model object](#your-own-model-object), and a model id with no `providerType` (its block's or the top level's) throws at `createAgent`, naming the block. |
| `baseURL` | Required for `openai-compatible` (point at your self-hosted server) and `azure` (point at your deployment URL). Optional for the rest. |
| `apiKey` | Optional: unset, the provider's SDK reads its own environment variable (`OPENAI_API_KEY`, ...). **Ignored** for `google-vertex` (which authenticates via Google ADC) and by a model object. |
| `providerOptions` | Escape hatch for provider-specific factory options. Spread into the SDK's `create*()` call after `baseURL` / `apiKey`, so anything documented for the underlying SDK works: e.g. `{ apiVersion, resourceName }` for Azure, `{ region, accessKeyId, secretAccessKey }` for Bedrock, `{ project, location, googleAuthOptions }` for Vertex, `{ accountId }` (or `{ binding }` inside a Worker) for Cloudflare. Per-stage override blocks have their own `providerOptions`; if absent, the top-level value is used. |
| `pageContext` | `{ maxChars?, include?, exclude? }`: how much of a [page context](docs/capabilities.md#page-context-what-the-user-is-looking-at) the agent takes - keys and values together (default 2000, at most 16000), only / never these exact keys. The context itself is off until a run is given one. A wrong value throws at `createAgent`. |
| `askUser` | Off by default. `{ onQuestion(req, { signal }), timeoutMs?, maxPerRun? }` gives the model `ask_user`: ONE closed question with 2-6 options (`multiple`, `allowOther` optional), answered by the host with `{ choice: [label] }`, `{ other: text }`, `{ declined: true }` - or, under `persistence.journal`, `{ park: true }`. Without `onQuestion` no tool (`true` / `{}`: the handler comes later). At most `maxPerRun` (3) per run, each waiting `timeoutMs` (300000; the step's limit stops meanwhile). The question is the model's text, cleaned: show it as plain text. See [Asking the user](docs/capabilities.md#asking-the-user-a-question-with-choices). |
| `schedules` | Off by default. What `createSchedules` made: the model may set schedules for the person (`schedule_set`, `schedule_list`, `schedule_cancel`), and it carries them out while the process runs. The tools work only in a run with `personWords`. See [Schedules](docs/capabilities.md#schedules-reports-and-runs-at-a-time). |
| `subagents` | Off by default. `{ dynamic: true }` or `{ dynamic: { maxDepth, maxChildren, maxConcurrent, budgetShare, minTokens, timeoutMs, defaultTools } }` gives the model `spawn_subagent`: it starts a helper agent for a sub-task, with a subset of its own tools and a share of what is left of its budgets. A helper can only have less than the run that starts it. See [Dynamic subagents](docs/capabilities.md#dynamic-subagents-helpers-the-model-starts-itself). |
| `sandbox` | Off by default. `true` or `{ timeoutMs, memoryLimitBytes, maxOutputChars, maxCodeChars }` gives the model `run_js`: JavaScript it wrote runs in QuickJS/WebAssembly inside a worker thread that is killed at the deadline. Needs the optional peer `quickjs-emscripten`. See [Running code](docs/capabilities.md#running-code-the-sandbox). |
| `model` | Default model for every stage (executor / planner / synthesizer) when no per-stage override is set: a model id of `providerType`, or a ready AI SDK model object (`AgentModel`), used as it is. See [Your own model object](#your-own-model-object). |
| `planner` / `synthesizer` | Optional per-stage override blocks: `{ providerType?, baseURL?, apiKey?, model? }`, or a model object for the stage. Use these to mix providers (e.g. Gemini planner, Anthropic synthesizer). Cross-provider overrides MUST set their own `apiKey`. |
| `executorTiers` | Off by default. `{ light?, standard?, strong? }`, each a stage override like `planner` (a block or a model object): the planner rates every step `low` / `medium` / `high` and the executor runs it on that tier's model; a tier that is not configured falls back to the nearest one. See [Model tiers and escalation](docs/capabilities.md#model-tiers-and-escalation). |
| `escalation` | `true` (default once `executorTiers` is on) \| `false` \| `{ maxPerStep?, maxPerRun? }` (defaults 1 / 3). A step that fails in a way a stronger model could fix is retried on the next stronger tier before the replanner is consulted. Nothing without tiers. |
| `decisionModel` | Off by default. A [decision model](docs/capabilities.md#decision-models): an object with `decide(question, { abortSignal })` that answers a closed question with `{ choice, confidence }` (`decisionModelFromAiSdk(...)` adapts Gemini Decision 1, TypeSafe's Jev or any AI SDK decision model), or a spec the agent builds: `{ providerType: 'google' \| 'openai' \| 'openrouter' \| 'typesafe' \| 'openai-compatible', model, apiKey?, baseURL? }` (the last is your own server, read through token logprobs). Where it is confident it replaces the replanner's continue / finish call and a pipeline node's route call. Never consulted for tool approval or egress. |
| `decision` | `{ confidenceThreshold?, timeoutMs?, replan?, route?, triage? }` (defaults `0.8`, `5000`, `true`, `true`, `true`; `triage`: ask it the question of [`planning: 'auto'`](docs/capabilities.md#deciding-per-request-planning-auto), of `mode: 'auto'` and of `agent.chooseMode`). Below the threshold, on an error, a timeout or an answer that is not an option, the ordinary model call runs unchanged. |
| `plannerModel` / `synthesizerModel` | **Deprecated** model-only shortcuts. Equivalent to `planner: { model }` / `synthesizer: { model }`. The override block, if present, wins. |
| `mcpServers` | `Record<name, { url, headers?, getHeaders?, authProvider?, fetch?, connectTimeoutMs?, protocol? } \| { command, args?, env?, cwd?, connectTimeoutMs?, protocol? }>` — StreamableHTTP for remote (or the deprecated HTTP+SSE with `transport: 'sse'`; `reconnection` its backoff - see [MCP over HTTP+SSE](#mcp-over-httpsse)), stdio for locally-spawned servers. `protocol`: `'legacy'` (default) \| `'auto'` \| `'modern'` - the 2025 revisions, 2026-07-28 when the server offers it, or 2026-07-28 only; see [MCP protocol revision](#mcp-protocol-revision). `skills: true` or `{ consent: 'once-per-skill' \| 'ask' \| 'never', dynamic?: boolean }` (**experimental**, needs `'auto'` / `'modern'`): load the server's skills into the catalog as `<server>/<skill>`, each let into the model's context only once a person allowed it (`consent`); `dynamic: true` also takes its generated skills (no checksums: each read whole into a snapshot before anyone is asked, and only that copy used); off by default - see [MCP skills](docs/capabilities.md#mcp-skills-experimental). `roots: [{ uri, name? }]`: the folders offered to the server on `roots/list` (`file:///` URIs only; unset: no capability) - see [MCP sampling and roots](docs/capabilities.md#mcp-sampling-and-roots-a-server-asks-the-model). |
| `tools` | Optional `ToolSet` of native AI-SDK tools registered alongside MCP-discovered ones. Names must not collide with MCP-prefixed names or the built-in tools (`createAgent` throws on conflict). Mark read-only tools with `markReadOnly(tool)`, and tools that run code with `markCodeExecution(tool)` (always asked while a run acts on an MCP server's skill). |
| `availableTools` / `excludedTools` | Whitelist / blacklist applied to **all** tools (MCP and native). |
| `maxIterations` | Cap on **executed steps** across the run (every step counts, including those run after a `revise`). |
| `maxStepsPerTask` | Cap on LLM steps inside a single executor call (multi-step tool calling). |
| `maxRevisions` | Cap on `revise` decisions the replanner can make per run. Default `2`. |
| `replanAfter` | Replan trigger: `'failure'` (default; blocked step or a tool failure that stayed failed) \| `'always'` \| `(stepResult) => boolean \| Promise<boolean>` (bounded by `llmTimeoutMs`; falls back to `'failure'` on error). After the **last** planned step the replanner runs only when that step failed by the `'failure'` rule (it may add steps that repair it), while `maxIterations` and `maxRevisions` leave room - never after a clean one. |
| `mode` | How a run is carried out: `'plan'` (default) \| `'orchestrator'` (a graph of agents over this agent's workers, tools, MCP servers and skills, run on the pipeline engine - [Orchestrator mode](docs/capabilities.md#orchestrator-mode-the-agent-lays-out-its-own-pipeline)) \| `'auto'` (the triage picks one direct step, a plan or a graph; the decision model first when there is one). `agent.chooseMode({ input, history })` asks the same question without a run, for a host that runs the stages itself ([on your own workers](docs/capabilities.md#running-the-graph-on-your-own-workers)). `run({ mode })` overrides it for one run; a resume keeps the mode it started in. The browser sibling's name. |
| `orchestrator` | The Orchestrator mode's settings: `maxNodes` (16), `maxTotalNodes` (32), `maxEdits` (8), `maxNodeVisits` (3, at most 10), `maxRuns` (48), `maxConcurrent` (3), `nodeBudgetShare` (0.5), `defaultTools` (`'read-only'`), `nodePlanning` (`false`), `reviseOn` (`['failure', 'review', 'message']`), `steerNodes` (`false`; `true`: a message sent to the run also reaches the nodes at work - [Steering a run](docs/capabilities.md#steering-a-run-that-is-already-going); only `true` turns it on, anything else is off, with no error). A bad value of any other one throws at `createAgent`. |
| `planning` | Make a plan with the planner: `true` (default) \| `false` \| `'auto'` (a triage call decides per request - [Deciding per request](docs/capabilities.md#deciding-per-request-planning-auto)). With `false` the planner is never called: the run starts on one `direct` step that is the whole request, with every tool, asked for the answer itself; `plan.created` still fires with that step. Gone with the plan: its pick of skills, `'plan-narrowed'`, a `complexity` for the tiers, a replan after a failed step. `run({ planning })` overrides it for one run; a resume follows the snapshot's plan. See [Running without a planner](docs/capabilities.md#running-without-a-planner). The browser sibling's name. |
| `synthesize` | Write the final answer with the synthesizer: `true` (default) \| `false` \| `'auto'` (skipped only for a run that was one direct step that said something). With `false` the run ends after its last step - no synthesizer call, no compaction of the trace for it - and `text` (and the `final` event's) is what the steps themselves said: their summaries in order, each at most 4,000 characters, joined by a blank line; empty when no step said anything (never a stock sentence). For a run whose tool calls are the answer - a move on a board, a record written. Not kept in a run's snapshot: a resume follows the config it runs with. The browser sibling's name (there, a run whose steps said nothing answers with a fixed sentence). |
| `maxTotalTokens` | Soft cap on cumulative input + output tokens; checked between steps and triggers an early jump to synthesis when crossed. Legacy shortcut for `limits.maxTotalTokens` (which wins). |
| `limits` | `{ maxInputTokens?, maxOutputTokens?, maxReasoningTokens?, maxTotalTokens?, perCall?: { planner?, executor?, replanner?, synthesizer?, compaction? }, whenThinking?: 'provider' \| 'ceiling' }` — cumulative per-run caps (also enforced inside an executor step) and per-call output caps (default: a share of the context window; `0` = none). `whenThinking: 'ceiling'` sends a cap for a phase that thinks, for a server whose own default is small. See [Token limits](docs/capabilities.md#token-limits-and-step-caps). |
| `maxToolCalls` | Cap on tool calls per run; further calls fail with "tool-call budget exhausted" and the run goes to synthesis. |
| `maxPlanSteps` | Hard cap on plan steps (initial and revised). Default `8`. |
| `thinking` / `stageThinking` | Reasoning for every stage / per stage (`planner`, `executor`, `replanner`, `synthesizer`). See [Thinking](docs/capabilities.md#thinking-reasoning). |
| `compaction` | `{ auto?, contextWindowTokens?, thresholdRatio?, thresholdTokens?, keepRecentTurns?, keepRecentSteps?, summaryMaxTokens?, maxToolOutputChars? }` - auto, at 85% of the window (`thresholdRatio` 0.85), earlier where the next answer would not fit. See [Compaction](docs/capabilities.md#compaction). |
| `memory` / `sessionId` | A `ContextStore` the agent keeps conversations in, and the session of a run that names none (`'default'`). Off unless set. See [Session memory](docs/capabilities.md#session-memory). |
| `skills` | `ISkill[]` — see [Skills](docs/capabilities.md#skills). |
| `toolApproval` | `{ mode?, rules?, onRequest?, timeoutMs? }` — default autopilot; a question waits `timeoutMs` for a decision (default `300000`; `0` or `Infinity` = until the run is stopped). See [Tool approval](docs/capabilities.md#tool-approval-and-autopilot). |
| `llmTimeoutMs` / `llmMaxRetries` | Per-LLM-call timeout (for the executor: the whole step, its tool calls included; stopped while a tool call waits for a person - see [Tool approval](docs/capabilities.md#tool-approval-and-autopilot)) and retry budget: the retries of a transient error (429, 5xx, a broken connection), `0` = none, default `2`; the provider's `Retry-After` is honoured. A retried executor step continues: its writes that succeeded are not made again. |
| `toolSelectionStrategy` | `'auto'` (default: `'all'` up to `toolSearchThreshold` tools, `'search'` above), `'all'` (every tool each step), `'plan-narrowed'` (only `step.suggestedTools`), `'search'` (built-ins + suggested + discovered, plus `find_tools`). |
| `toolSearchThreshold` | Catalogue size above which `'auto'` switches to `'search'`. Default `40`. |
| `mcpConnectTimeoutMs` | Connect + `tools/list` budget per MCP server (each server's `connectTimeoutMs` wins). Default `30000`; `0` disables. |
| `onElicitation` | `(request, { signal }) => { action: 'accept', content? } \| { action: 'decline' } \| { action: 'cancel' }`. Answers an MCP server that asks the user for input during a tool call. Unset (default): no capability is declared, a server cannot ask, the wire is unchanged. See [MCP elicitation](docs/capabilities.md#mcp-elicitation-a-server-asks-the-user). |
| `elicitation` | `{ timeoutMs?, maxPerToolCall?, maxPerRun?, url?, subagents? }` — defaults `300000` / `5` / `20` / `false` / `false`. Only read with `onElicitation`. |
| `mcpSampling` | `{ onRequest(request, signal) => 'approve' \| 'deny', model?, maxTokens?, maxRequestsPerMinute?, maxRequests?, maxInputChars?, timeoutMs?, images? }` — defaults: the executor's model, `1024` / `5` / `30` / `16000` / `300000` / `false`. Lets an MCP server ask the model to write something (`sampling/createMessage`), every request approved by a person. Unset (default): no capability declared. See [MCP sampling and roots](docs/capabilities.md#mcp-sampling-and-roots-a-server-asks-the-model). |
| `mcpSkills` | `{ consent?: 'once-per-skill' \| 'ask' \| 'never' }` (**experimental**) — when a person is asked (through `toolApproval.onRequest`) before an MCP server's skill enters the model's context, for the servers whose own `skills: { consent }` does not say. Default `'once-per-skill'`. See [MCP skills](docs/capabilities.md#mcp-skills-experimental). |
| `mcpInstructions` | `true` (default) \| `false`. Show the model the `instructions` MCP servers return on `initialize` (planner + executor system prompts, marked as third-party text, capped). See [MCP server instructions](docs/capabilities.md#mcp-server-instructions-and-structured-results). |
| `promptCaching` | `true` (default) \| `false` \| `{ ttl?: '5m' \| '1h', key? }`. See [Prompt caching](docs/capabilities.md#prompt-caching). |
| `outputSanitizer` | Optional `(toolName, output) => unknown` hook to redact tool results before they reach the LLM. |
| `inputSanitizer` | Optional `(toolName, input) => unknown` hook to redact LLM-generated tool args before they hit the MCP server **and** before they appear in `step.tool-call` events. **Must be idempotent** — applied at both the event boundary and the dispatch boundary. |
| `outputSanitizer` ordering | The sanitizer runs on the **raw MCP `result.content`** (image/audio base64 still inline), **before** the agent spills binary parts to the sandbox. This favors privacy: a sanitizer that drops a sensitive image keeps the bytes out of the disk entirely. If you want post-spill sanitization (e.g. redact a path), do it in your tool wrapper instead. A result with `structuredContent` calls the sanitizer a second time with that object, so it cannot bypass redaction. |
| `media` | Off by default. `{ imageModel, imageInputs, fitReference, fitTimeoutMs, viewGenerated, speechModel, transcriptionModel, maxCalls, timeoutMs, dir, voice, speechFormat }`: each model mounts its tool (`generate_image` - with reference pictures for a model that takes them; one over 4096 px / 8 MiB refused, or made smaller by your `fitReference` (no codec here: `sharp`, or `fitReferenceInWorker(module)`; it must not block the event loop) -, `generate_speech`, `transcribe_audio` + audio attachments). Files on disk, never bytes in the context - except the picture `generate_image` made, shown once to an executor model that reads pictures (`viewGenerated`); calls counted in `usage.mediaCalls` (and the other media fields) and capped per run. See [Media](docs/capabilities.md#media-images-speech-and-transcription). |
| `sandboxRoot` | Per-run sandbox subdirs are created at `<sandboxRoot>/<runId>/` for tools that spill binary content (images, audio, blob resources). Defaults to `<os.tmpdir()>/agent-sandbox`. |
| `keepSandbox` | When `true`, the per-run directory is not removed after the run completes. Default `false`. |
| `systemPrompt` | Appended to the planner, executor, replanner, and synthesizer system prompts so the same domain context (persona, language, tone) reaches every stage. The stages' own instructions are fixed - see [The stages' prompts](docs/capabilities.md#the-stages-prompts-what-you-can-change). |
| `failOnNoTools` | When `true`, `createAgent` throws if every configured MCP server failed to connect (otherwise the agent starts with zero tools and emits an `error`-level log). Default `false`. |
| `maxConcurrentRuns` | Hard cap on concurrent `agent.run()` calls. When reached, further calls reject synchronously. Default: unlimited. Intentionally a throw, not a queue — back-pressure belongs on the caller. |
| `persistence` | Optional `IPersistence` facade. Receives `IRunSnapshot` at run start, at every iteration boundary, and at run completion, `onRunResume` when a resume starts (the new `attempt`, before any event; else that write goes to `onStepComplete`) and `onRunPark` when a run parks (status `'waiting'`; else `onStepComplete`; not fail-open). With `journal`, `onRunStart` is not fail-open either (a throw fails the run before its first step). Implementing the optional `loadRun(runId)` enables resume via `agent.run({ resumeFromRunId })`. `journal: { append(runId, entry), load(runId) }` (needs `loadRun`): the [call journal](docs/capabilities.md#the-call-journal-exact-resume) - a resume replays the interrupted step instead of running it again, and a run can [park](docs/capabilities.md#parking-a-run-a-persons-answer-or-a-result-from-outside). See [`examples/persistence-sqlite.ts`](./examples/persistence-sqlite.ts) for a `node:sqlite`-backed adapter. |
| `runLease` | Off by default. `{ acquire, renew, release, ttlMs?, owner? }`: one worker at a time owns a run - acquired before it starts, renewed every `ttlMs / 3` (default `30000`), released at the end; a lost lease aborts the run and stops every persistence write (`RunLeaseError`, `lease.lost`). `agent.leaseOwner`. See [Running on many workers](docs/capabilities.md#running-on-many-workers-scale-out-hooks). |
| `sharedLimits` | Off by default. `{ beforeModelCall(call, { signal }), afterModelCall?(call, usage, { ok }) }`: asked before every language-model call (wait = a rate limit, throw = a refusal, `ModelCallRefusedError`, never retried) and told its usage. Not for media, search grounding or decision models. See [Running on many workers](docs/capabilities.md#running-on-many-workers-scale-out-hooks). |
| `logLevel` | `'none' \| 'error' \| 'warn' \| 'info' \| 'debug'` |

### Your own model object

`model` - and `planner`, `synthesizer` and each `executorTiers` entry - also takes a ready AI SDK language model object: the agent uses it as it is, imports no provider package for it, and needs no `providerType` or `apiKey`.

```ts
import { createOpenAI } from '@ai-sdk/openai'
import { createAgent } from '@dudko.dev/agent'

const openai = createOpenAI({ apiKey: env.OPENAI_API_KEY })

const agent = await createAgent({
  clientName: 'my-worker',
  model: openai('gpt-5-mini'), // every stage
  planner: openai('gpt-5'), // a stage of its own: an object, or a block
  mcpServers: {},
  maxIterations: 6,
  maxStepsPerTask: 8,
  logLevel: 'info',
})
```

Why: with a model id the agent builds the model itself, with a dynamic `import()` of the provider package `providerType` names - which a runtime that bundles everything ahead of time (Cloudflare Workers / workerd) cannot do. A model object also carries what only the host has: a model wrapped in its own middleware (`wrapLanguageModel`), a Workers AI binding's model, a test mock.

- **Mixing.** Stages can mix objects and ids. Over a top-level object, a stage with no block (or a block that sets nothing) runs on that object; a block that names a model id goes the provider way and needs a `providerType` - its own or the top level's (createAgent throws, naming the block, when there is none). A block with provider fields but no model id over an object throws too: there is nothing to apply them to. The top-level `providerType` / `apiKey` / `baseURL` / `providerOptions` are then only the defaults of such blocks; a block that names another provider and inherits a top-level `apiKey` throws as ever (cross-provider key inheritance), since a top level with no `providerType` has a key of no named provider. `plannerModel` / `synthesizerModel` are `{ model }` blocks.
- **Names.** Where a model is named - `step.start`'s `model` with tiers, the `agent.model` / `agent.provider` span attributes - an object is named by its `modelId` / `provider`.
- **Media.** `media.*Model` took objects already; a media block with a model id over a top-level object needs a `providerType` as well (`media.imageModel: model "..." is a model id, so a providerType is needed ...`).
- **Pipelines.** A registry entry may be an object: `models: { smart: { model: openai('gpt-5') } }`. Its node's route call runs on it too.
- **Worker subagents: no.** A model object is a class instance with methods: it cannot cross into a worker thread. `createSubagentTool` with `isolation: 'worker'` (the default) throws when the tool is created if the child's config or a profile's carries one anywhere (`config.model is a model object, which cannot cross into a worker thread ...`). Use `isolation: 'in-process'`, or give the worker child a provider config (`providerType` + a model id). In-process subagents, dynamic helpers (`spawn_subagent`, which use the caller's models) and remote subagents (no config crosses) are not affected.

### Picking models per stage

Match each stage to the **thinking level** the role needs, not to a specific model name (vendors rename and re-tier often). When in doubt, set `model` once and let every stage inherit it — split per stage only when cost or quality becomes a real constraint.

| Stage | Thinking level | Why |
| --- | --- | --- |
| Planner / Replanner | **high** | Decomposes the task and decides when to stop or revise. A bad plan burns the whole iteration budget. |
| Synthesizer | **medium**–**high** | Reads the full trace and writes the user-visible answer. |
| Executor | **low**–**medium** | Runs one step at a time, mostly tool calls. Invoked many times per run — the natural place to optimize cost and latency, as long as tool-call reliability holds. |

Rough family mapping (verify against current vendor docs — examples, not recommendations):

- **High** — e.g. Anthropic Opus, Gemini Pro with thinking enabled.
- **Medium** — e.g. Anthropic Sonnet, OpenAI GPT-4.1.
- **Low** — e.g. Anthropic Haiku, Gemini Flash.

Notes:

- Replanner has no separate override — it always shares the planner's model and provider.
- A too-weak executor with flaky tool-call JSON collapses the whole loop. The **low** tier only works for models specifically tuned for tool use.
- The executor runs once per plan step (× multi-step tool calling inside each step), so it dominates per-run cost. Optimize there first.

## API

```ts
interface IAgent {
  run(options: IAgentRunOptions): Promise<IAgentRunResult>
  listTools(): { name: string; description: string; server?: string; readOnly?: boolean }[]
  listSkills(): { name: string; description: string; learned?: true }[]
  listLearnedSkills(): ISkill[] // the agent's own lessons, with origin (see Learning)
  readonly usage: IUsage // tokens this agent has spent over all its runs (a snapshot; see below)
  resetUsage(): void
  forgetSkill(name: string): Promise<boolean> // delete one of them; false if there is none
  // mode: 'auto''s question for a host that runs the stages itself: a graph or the plan mode
  chooseMode(options: { input: string; history?: IConversationTurn[]; sessionId?: string; signal?: AbortSignal }): Promise<IModeChoice>
  // without `history`: the stored session (`memory`), rewritten
  compact(options?: { history?: IConversationTurn[]; sessionId?: string; signal?: AbortSignal; force?: boolean }): Promise<{
    history: IConversationTurn[]
    summary?: string
    beforeTokens: number
    afterTokens: number
    compacted: boolean
  }>
  // the prompt size past which a run compacts it, in estimated tokens
  readonly compactionThresholdTokens: number
  setToolApprovalMode(mode: ToolApprovalMode): void
  getToolApprovalMode(): ToolApprovalMode
  reconnect(): Promise<void>
  close(options?: { waitForRuns?: boolean; timeoutMs?: number }): Promise<void>
  activeRuns(): number
  readonly leaseOwner?: string // with runLease: who this agent is to the lease
}
```

`IAgentRunResult` is `{ runId, text, plan, trace, iterations, usage, compactedHistory?, undelivered?, actionRecord?, parked? }` (`actionRecord`: the runner's record of what the run did - see [What a turn did](docs/capabilities.md#what-a-turn-did-the-action-record); a run that throws carries it on the error, `actionRecordOf(err)`) (`runId`: the run's id, the one its events and snapshots carry - always set by `run()`, optional in the type only so that a hand-made result stays valid; `parked`: the run [parked](docs/capabilities.md#parking-a-run-a-persons-answer-or-a-result-from-outside) and waits for `parked.items`). `run()` also takes `files` (audio attachments, with `media.transcriptionModel` - see [Media](docs/capabilities.md#media-images-speech-and-transcription)), `sessionId` (with `memory`: the [session](docs/capabilities.md#session-memory) of this run), `runId` (a fresh run under an id of yours - see [Your own run id](docs/capabilities.md#resume-after-crash)), `thinking` (this run's thinking level instead of the config's top-level `thinking`; a stage's own `stageThinking` entry keeps it - see [Thinking](docs/capabilities.md#thinking-reasoning)) and, with `resumeFromRunId`, `answers` (the answers to a parked run's items, by id).

A single agent instance supports concurrent `run()` calls — each gets its own `runId` (via `AsyncLocalStorage`), usage accumulator, abort signal, and `onEvent`. Tools and models are shared.

Top-level exports beyond `createAgent`:

- `getCurrentRunId(): string | undefined` — read the active run's id from any code reachable from `agent.run()` (planner, executor, MCP `execute`, retry sleeps, …). Useful for correlating logs/metrics across concurrent runs on a single agent instance.
- `getCurrentRunSandbox(): string | undefined` — absolute path to the active run's sandbox directory. Native tools that need to spill binary output should write into this path so files are auto-cleaned when the run completes (set `keepSandbox: true` to retain). A run started inside another one (a helper, a subagent in either isolation, a graph node) works in the same directory, so its caller can read what it made; the directory is removed when the outer run ends, by that run's `keepSandbox`.
- `redactHeaders(headers)` — small helper for masking `Authorization`, `X-Api-Key`, `Cookie`, etc. when logging request headers (e.g. inside an `outputSanitizer` or your own MCP transport wrapper).
- `isAuthError(err): boolean` — whether an error is refused credentials: a `401` / `403` `statusCode` or `status` on the error or anywhere down its `cause` / `lastError` chain (the AI SDK's `RetryError` keeps the last attempt there). The test the agent itself uses to let such a failure through instead of degrading on it (a failed replanner, for one); a host that retries runs can use it to tell "the key is wrong" from "try again".
- `createSubagentTool(options)` — [subagents](docs/capabilities.md#subagents-worker_threads); `REMOTE_SUBAGENT_LIMITS` — what a [remote](docs/capabilities.md#remote-subagents-isolation-remote) child may send back.
- `RunLeaseError`, `RUN_LEASE_DEFAULT_TTL_MS`, `ModelCallRefusedError`, `isModelCallRefused(err)` — [the scale-out hooks](docs/capabilities.md#running-on-many-workers-scale-out-hooks) (`runLease`, `sharedLimits`).
- `deferResult({ note? })`, `isDeferredResult(value)`, `JournalError`, `JOURNAL_LIMITS` and the types `IRunJournal`, `IJournalEntry` (`IJournalModelEntry` / `IJournalToolEntry` / `IJournalPendingEntry` / `IJournalAnswerEntry`), `IParkedRun`, `ParkedItem`, `ParkAnswer`, `ToolApprovalAnswer`, `ToolResultAnswer` — [the call journal](docs/capabilities.md#the-call-journal-exact-resume) and [parking](docs/capabilities.md#parking-a-run-a-persons-answer-or-a-result-from-outside).
- `SPAWN_SUBAGENT_TOOL`, `SPAWN_INPUT_SCHEMA`, `SUBAGENT_DEFAULTS`, `SUBAGENT_MAX_DEPTH_LIMIT`, `resolveDynamicSubagents(subagents)`, `SubagentSpawnError`, `adoptSubagentEvent(event, parentId)` — [dynamic subagents](docs/capabilities.md#dynamic-subagents-helpers-the-model-starts-itself): the tool's name and input, the defaults, the validated settings, the refusal a model reads, and the rule that places a forwarded `subagent.start` in the tree.
- `createPipeline(definition, options)`, `nodeResolver(registries)`, `validatePipeline(definition)`, `normalizePipeline(definition)`, `testPipelineCondition(when, output)`, `renderPipelineNodeInput(input)`, `PIPELINE_LIMITS`, `PipelineNodeError`, `PipelineValidationError` — [pipelines](docs/capabilities.md#pipelines).
- `createTaskBoard(options)`, `renderTaskSummary(task)`, `TASK_MAX_ACTIONS`, `TASK_STEP_TITLE_CHARS`, `DEFAULT_MAX_CONCURRENT_TASKS`, `DEFAULT_MAX_QUEUED_TASKS`, `DEFAULT_KEEP_FINISHED_TASKS` and the types `TaskAgent`, `TaskBoard`, `TaskBoardOptions`, `TaskBoardLimits`, `TaskStartOptions`, `TaskInfo`, `TaskOutcome`, `TaskState`, `TaskProgress`, `TaskPending`, `TaskAction`, `TaskToolName` — [background tasks](docs/capabilities.md#background-tasks-a-board-of-runs).
- `createTaskDispatcher(options)`, `TASK_DISPATCHER_PROMPT`, `TASK_DISPATCHER_NOTE` and the types `TaskDispatcher`, `TaskDispatcherOptions`, `TaskDispatcherTool`, `TaskDispatcherResult`, `TaskDispatcherError`, `TaskDispatcherEvent`, `TaskReport`, `TaskTrouble`, `TaskCallDigest`, `TaskCallCounts` — [a dispatcher](docs/capabilities.md#a-dispatcher-a-fast-model-that-manages-the-tasks) for them.
- `createSchedules(options)`, `createMemoryScheduleStore()`, `readScheduleRecord(value)` and the types `Schedules`, `SchedulesOptions`, `ScheduleRecord`, `ScheduleEvent`, `ScheduleStore`, `ScheduleClock`, `ScheduleReport`, `ScheduleCaller`, `TaskDispatcherSchedules` — [schedules](docs/capabilities.md#schedules-reports-and-runs-at-a-time).
- `withUndo`, `toolUndoOf`, `renderTaskUndo`, `taskUndoQuestion`, `TASK_UNDO_WORDS` and the types `TaskDispatcherUndo`, `TaskUndoAnswer`, `TaskUndoOptions`, `TaskUndoPlan`, `TaskUndoReport`, `TaskUndoRequest`, `TaskUndoIrreversible`, `TaskUndoItem`, `TaskUndone`, `ToolUndo`, `UndoableChange`, `UndoCheck`, `UndoMade`, `UndoOutcome`, `UndoRecord`, `UndoRoom`, `UndoSubject`, `UndoWorkspace` — [undoing a task](docs/capabilities.md#undoing-what-a-task-did).
- `resolveThinking(setting)`, `mergeProviderOptions(...layers)` — [thinking](docs/capabilities.md#thinking-reasoning).
- `checkLimits(usage, limits)`, `resolveLimits(config)`, `normalizeUsage(sdkUsage)`, `addUsage(a, b)` — [token limits](docs/capabilities.md#token-limits-and-step-caps).
- `compactHistory(turns, model, opts)`, `compactionThresholdTokens(config)`, `estimateTokens(text)`, `withToolOutputLimit(tool, maxChars)`, `truncateToolModelOutput(output, maxChars)` — [compaction](docs/capabilities.md#compaction).
- `MemoryStore` and the types `ContextStore`, `StoredMessage` — [session memory](docs/capabilities.md#session-memory).
- `parseSkillMarkdown(markdown, files?)`, `defineSkill(skill)`, `loadSkillsFromDir(dir)` — [skills](docs/capabilities.md#skills).
- `markReadOnly(tool)`, `isReadOnlyTool(tool)`, `withApprovalSummary(tool, summarize)`, `approvalSummaryOf(tool)`, `APPROVAL_SUMMARY_CHARS`, `decideToolPermission(input)`, `matchToolRule(rules, name)`, `TOOL_APPROVAL_TIMEOUT_MS`, `ToolDeniedError`, `ToolBudgetError` — [tool approval](docs/capabilities.md#tool-approval-and-autopilot).
- `searchTools(catalog, query, opts)` — [tool search](docs/capabilities.md#large-mcp-catalogs).
- `resolvePromptCaching(setting)`, `buildInstructions(system, caching)` — [prompt caching](docs/capabilities.md#prompt-caching).
- From `@dudko.dev/agent/search`: `SearchEngine`, `tokenize`, `queryTerms`, `foldText`, `expandsAsPrefix`, `TOKENIZER_ID`, `TOKENIZER_VERSION`, `MAX_TOKEN_CHARS`, `chunkFile`, `chunkChat`, `SearchIndex`, `fuseRankings`, `topHits`, `textHash`, `semanticFloor`, `TEXT_EXTENSIONS` and their types — [searching files and past chats](docs/capabilities.md#searching-files-and-past-chats).
- From `@dudko.dev/agent/store-sqlite`: `openSqliteStore(options)`, `PortContextStore` ([session memory](docs/capabilities.md#session-memory) in the store), `StorageError`, `ErrorCode`, `legacyId(key)`, `SQLITE_STORE_MIN_NODE`, `DEFAULT_OWNER`, `SCHEMA_VERSION`, `STORAGE_PROTOCOL_VERSION` and the types `SqliteStore`, `SqliteStoreOptions`, `StorageBackend`, `StorageNotice` — [the SQLite store](docs/capabilities.md#storing-chats-and-files-the-sqlite-store).

### Closing the agent

`close()` defaults to **immediate** teardown; in-flight runs that touch MCP after that point will fail. Pass `{ waitForRuns: true, timeoutMs }` to drain first:

```ts
await agent.close({ waitForRuns: true, timeoutMs: 60_000 })
```

## Upgrading to the 2.x MCP SDK

This package moved from `@modelcontextprotocol/sdk` 1.x to `@modelcontextprotocol/client` 2.x in one step. Nothing changes on the wire, and nothing changes for you if you use `createNodeOAuthProvider` / `createEnterpriseOAuthProvider` and no SDK types of your own. If you do:

- **Types come from the new package.** `mcpServers[name].authProvider` is the `OAuthClientProvider` of `@modelcontextprotocol/client`, and `fetch` its `FetchLike`. Change the import (`@modelcontextprotocol/sdk/client/auth.js`, `.../shared/transport.js` → `@modelcontextprotocol/client`) and install that package instead of the old one; the member names are the same. A provider that is only structurally an `OAuthClientProvider` (no import) keeps compiling. A plain `fetch`-shaped function is still a `FetchLike`.
- **Your own `OAuthClientProvider`.** `tokens`, `saveTokens`, `clientInformation` and `saveClientInformation` get an optional last argument `ctx: { issuer }`; ignore it if you keep one credential set. The objects handed to the two `save*` methods carry an `issuer` field: store and return them **verbatim**, or the per-server binding is off and the SDK warns on every read. `invalidateCredentials` is called with `'client'` and then `'tokens'` on an `invalid_client` (it was `'all'`). When your provider implements `saveDiscoveryState`, `discoveryState()` must still return it when the code comes back, or the exchange is refused. A `saveTokens` that throws after a refresh now fails the request instead of starting a new authorization.
- **Errors.** Classes are the new package's: `UnauthorizedError`, `ProtocolError` (was `McpError`), `SdkError` / `SdkHttpError` (was `StreamableHTTPError`; the HTTP status is `.status`). An `instanceof` against a class imported from the 1.x package no longer matches. Messages lost the `MCP error <code>: ` prefix.
- **Zod.** The 2.x SDK needs `zod ^4.2`; this package already depends on zod 4.

## Behavior notes & limitations

- **Module formats.** ESM is the primary target; the CJS build (`dist/index.cjs`) is best-effort and depends on upstream deps (`ai`, `@ai-sdk/*`, `@modelcontextprotocol/client`) keeping their CJS fallbacks. If they go pure-ESM, CJS will break.
- **MCP connect failures.** By default `createAgent` is fail-tolerant: a server that can't connect is logged at `error` level and skipped. The agent still starts with whatever tools did mount. Set `failOnNoTools: true` to throw when **every** configured server failed. Servers connect concurrently, so one slow server does not delay the ones declared after it; tools still mount in declaration order.
- **MCP SDK.** The MCP client is the official 2.x SDK, `@modelcontextprotocol/client` (a dependency). By default it negotiates the 2025 protocol revisions with the `initialize` handshake; a server that speaks **only** the 2026-07-28 revision then fails to connect with `Unsupported protocol version: 2025-11-25` in `results[].error`. Set `protocol: 'auto'` or `'modern'` on a server to speak 2026-07-28 to it ([MCP protocol revision](#mcp-protocol-revision)). See [upgrading](#upgrading-to-the-2x-mcp-sdk) if you pass your own `authProvider` or `fetch`.
- **MCP tool errors.** A tool result carrying `isError: true` is surfaced as a **thrown** tool error, so the step records `ok: false` and `replanAfter: 'failure'` sees it. The error text the server returned becomes the error message (after `outputSanitizer`, if you set one). A JSON-RPC error answered to `tools/call` (what a 2.x server sends for an unknown tool, `-32602`) is a failed call too; its message is the server's - read `error.code` for the number. A result that only breaks the tool's declared `outputSchema` is **not** an error: it is passed on with a note (see [structured results](docs/capabilities.md#mcp-server-instructions-and-structured-results)).
- **MCP tool names.** Server and tool names are sanitized into `[a-zA-Z0-9_-]` (what OpenAI, Anthropic and Gemini accept) before being joined as `server__tool`, and a collision produced by that mapping gets a `_2` suffix rather than being dropped. `callTool` always uses the server's original name. If you pin `availableTools` / `excludedTools`, use the sanitized names.
- **Tool-output cap.** The model sees at most `compaction.maxToolOutputChars` (default 20 000) of each tool result; set it to `0` for no limit. The trace and events keep the full output.
- **Default tool strategy.** `toolSelectionStrategy` defaults to `'auto'`, which is `'all'` up to 40 tools; set `'all'` explicitly to keep every tool in every step regardless of catalogue size.
- **Blocker detection.** When the executor cannot complete a step it ends its reply with the literal `[BLOCKER]` token; the agent strips the token from the surfaced summary and sets `IStepResult.blocked = true`, which triggers the replanner. The detection is structural and language-independent — works regardless of the language the executor wrote in.
- **Retry duplicates in events.** Executor LLM retries (5xx / 429 / network) restart `streamText`, so consumers may observe `step.text-delta` / `step.tool-call` / `step.tool-result` events repeated for the same step. The `retry` event with `phase: 'execute'` precedes each repeat — UIs should clear any per-step buffers on it.
- **Mid-stream thought rewrites.** Some providers (notably Gemini structured outputs) rewrite `partialObjectStream.thought` from scratch instead of appending. The agent emits a single `log`-level warning and stops streaming `plan.thought-delta` for that run; the canonical thought still arrives in `plan.created`.
- **`ask_user` is opt-in and capped by design.** An agent that asks is an agent that waits: off by default, and without a handler there is no tool and no prompt note - the wire is the one without `askUser`. Three questions a run by default, because an agent must not nag; the person's own words go to the model only, never into a question event. The browser sibling's [`docs/design.md`](https://github.com/dudko-dev/agents/blob/main/packages/agent-web/docs/design.md) ("Asking the user") has the reasons; the rules are one file shared byte for byte by both packages (`src/ask-user-shared.ts`).
- **Of the browser sibling's API, not in this package.** `agent.decide`, one closed question outside a run (`decisionModel` answers the replanner's and a pipeline's route calls here, with no method of its own), and the self-settings tools (`createHostSettings` / `hostSettings` of `@dudko.dev/agent-web`, by which an app lets its agent change the app with consent every time).

## License

MIT. The sandbox's engine, `quickjs-emscripten`, is MIT too.
