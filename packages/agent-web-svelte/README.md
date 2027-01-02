# @dudko.dev/agent-web-svelte

[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web-svelte.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-svelte)
[![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-web-svelte.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-svelte)
[![license](https://img.shields.io/npm/l/@dudko.dev/agent-web-svelte.svg)](https://github.com/dudko-dev/agents/blob/main/LICENSE)
[![last commit](https://img.shields.io/github/last-commit/dudko-dev/agents.svg?path=packages%2Fagent-web-svelte)](https://github.com/dudko-dev/agents/commits/main/packages/agent-web-svelte)
[![release](https://img.shields.io/github/v/release/dudko-dev/agents.svg?filter=agent-web-svelte-v*&label=release)](https://github.com/dudko-dev/agents/releases)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/svelte/) · [the ready-made chat](https://agent.dudko.dev/docs/element/) · [styling](https://agent.dudko.dev/docs/styling/) · [live demo](https://agent.dudko.dev/demo/) · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent-web-svelte)

**Try it:** [the live demo](https://agent.dudko.dev/demo/) (the chat this state draws, with your own key) · [the app](https://agent.dudko.dev/app/) - a whole assistant built on it · [Pipeline Studio](https://agent.dudko.dev/studio/) - the pipeline editor

![A run as the ready-made chat draws it: a plan of two steps, a tool call that reads a file, an answer with a table](https://raw.githubusercontent.com/dudko-dev/agents/main/packages/agent-web-react/docs/media/chat-light.png)

What a run looks like in the ready-made chat, `<dd-agent-chat>` - this package gives you the same
state to draw your own way.

Svelte bindings for [`@dudko.dev/agent-web`](https://www.npmjs.com/package/@dudko.dev/agent-web),
the in-browser LLM agent. One function, `createAgent`, gives you the agent as a **Svelte store**:
`$agent` is everything a view draws - the transcript, the status, the plan and steps, the tool
calls waiting for consent, the model's questions, token usage - and the store carries the agent's
methods: `run`, `stop`, `send`, `approve`, `deny`, `answerQuestion`, `reset`, …

```svelte
<script>
  import { createAgent } from '@dudko.dev/agent-web-svelte'
  const agent = createAgent(config)
</script>

{#each $agent.messages as m (m.id)}<p>{m.content}</p>{/each}
<button disabled={!$agent.isReady} onclick={() => agent.run('Hello')}>Ask</button>
```

It is **headless and thin**. It draws nothing - your components do - and it holds no logic of its
own: building the agent, folding its events into state, runs, steering, consent, questions, other
tabs are all `createAgentController` from
[`@dudko.dev/agent-web-ui/controller`](https://www.npmjs.com/package/@dudko.dev/agent-web-ui), the
same controller React's `useAgent` is made of. This package adds the store contract, derived
stores and the lifecycle.

It works in **Svelte 4 and Svelte 5** alike, through the store contract that both honour. There is
no `.svelte` file and no rune in it: it ships as plain ESM (and CommonJS) with types, so it needs no
Svelte compiler or preprocessor, and it imports nothing of `svelte` at run time.

**Need the whole chat, not the parts?** Use
[`<dd-agent-chat>`](https://www.npmjs.com/package/@dudko.dev/agent-web-element), the finished chat
as a web component - it works in a Svelte page as it is:

```svelte
<script>
  import '@dudko.dev/agent-web-element'
</script>

<dd-agent-chat {config} lang="es" />
```

<!-- family -->
## The family

One planning loop: two agents, the layers that put its chat on a page, the storage and server
contract behind them, and a native audio module for a desktop host. Every package has its page at
[agent.dudko.dev/docs](https://agent.dudko.dev/docs/). The
[live demo](https://agent.dudko.dev/demo/) and the [app](https://agent.dudko.dev/app/) are built
on them.

| Package | What it is |
| --- | --- |
| [`@dudko.dev/agent`](https://agent.dudko.dev/docs/node/) | The agent in Node: stdio and HTTP MCP servers, OAuth 2.1, a REPL CLI, persistence and resume |
| [`@dudko.dev/agent-web`](https://agent.dudko.dev/docs/browser/) | The same agent in a browser tab, with no backend: your own key or a local WebGPU model |
| [`@dudko.dev/agent-web-ui`](https://agent.dudko.dev/docs/ui/) | Its chat with no framework: the state, a controller, labels in 33 languages, Markdown |
| [`@dudko.dev/agent-web-react`](https://agent.dudko.dev/docs/react/) | React: the `useAgent` hook and a ready chat panel |
| [`@dudko.dev/agent-web-element`](https://agent.dudko.dev/docs/element/) | `<dd-agent-chat>`: the whole chat as a web component, for a page on any stack |
| [`@dudko.dev/agent-web-vue`](https://agent.dudko.dev/docs/vue/) | Vue 3: the `useAgent()` composable |
| [`@dudko.dev/agent-web-angular`](https://agent.dudko.dev/docs/angular/) | Angular: `injectAgent()`, the chat state as signals |
| **[`@dudko.dev/agent-web-svelte`](https://agent.dudko.dev/docs/svelte/)** (this package) | Svelte 4 and 5: `createAgent()`, the chat state as a store |
| [`@dudko.dev/agent-store-indexeddb`](https://agent.dudko.dev/docs/store-indexeddb/) | The agent's storage in a browser: chats, runs, files and settings in one IndexedDB database |
| [`@dudko.dev/agent-protocol`](https://agent.dudko.dev/docs/protocol/) | The HTTP + SSE API of an agent backend and the storage contract, with conformance runners |
| [`@dudko.dev/agent-audio-native`](https://agent.dudko.dev/docs/audio-native/) | Microphone, loudspeaker and echo cancellation for a Node or Electron host: a native module |
<!-- /family -->

## Install

```bash
npm install @dudko.dev/agent-web-svelte @dudko.dev/agent-web
# and the model providers you use, e.g.
npm install @ai-sdk/google
```

`@dudko.dev/agent-web` (the agent) and `svelte` (4 or 5) are peers: your app picks their versions,
and there is one core on the page. `@dudko.dev/agent-web-ui` comes with this package.

## A chat in Svelte 5

The config is the core's `createAgent` config (`BrowserAgentConfig`): see
[`@dudko.dev/agent-web`](https://agent.dudko.dev/docs/browser/).

```ts
// agent.ts
import { VaultCredentialStore } from '@dudko.dev/agent-web'

export const config = {
  model: { providerType: 'google', model: 'gemini-flash-latest', credentialRef: 'google' },
  credentials: new VaultCredentialStore(), // keys encrypted at rest, in IndexedDB
  toolApproval: { mode: 'ask-writes' }, // tool calls that write wait in pendingApprovals
  askUser: true, // the model may ask the person (pendingQuestions)
}
```

```svelte
<!-- Chat.svelte -->
<script>
  import { createAgent } from '@dudko.dev/agent-web-svelte'

  let { config } = $props()
  const agent = createAgent(config)
  const { messages, pendingApprovals, pendingQuestions } = agent
  // A new config object builds a new agent; the same one changes nothing.
  $effect(() => agent.update(config))
  let text = $state('')

  const send = (event) => {
    event.preventDefault()
    if (!text.trim()) return
    agent.run(text)
    text = ''
  }
</script>

<p class="status">{$agent.status}</p>
<ul>
  {#each $messages as m (m.id)}
    <li class="msg {m.role}">{m.content}</li>
  {/each}
</ul>
{#each $pendingApprovals as a (a.id)}
  <div class="approval">
    {a.name}
    <button onclick={() => agent.approve(a.id)}>Allow</button>
    <button onclick={() => agent.deny(a.id)}>Deny</button>
  </div>
{/each}
{#each $pendingQuestions as q (q.id)}
  <div class="question">
    {q.question}
    {#each q.options ?? [] as o (o.label)}
      <button onclick={() => agent.answerQuestion(q.id, { choice: [o.label] })}>{o.label}</button>
    {/each}
  </div>
{/each}
<form onsubmit={send}>
  <input bind:value={text} aria-label="Message" />
  <button disabled={!$agent.isReady}>Send</button>
  {#if $agent.isRunning}<button type="button" onclick={agent.stop}>Stop</button>{/if}
</form>
```

## The same in Svelte 4

```svelte
<!-- Chat.svelte -->
<script>
  import { createAgent } from '@dudko.dev/agent-web-svelte'

  export let config
  const agent = createAgent(config)
  const { messages, pendingApprovals, pendingQuestions } = agent
  // A new config object builds a new agent; the same one changes nothing.
  $: agent.update(config)
  let text = ''

  const send = () => {
    if (!text.trim()) return
    agent.run(text)
    text = ''
  }
</script>

<p class="status">{$agent.status}</p>
<ul>
  {#each $messages as m (m.id)}
    <li class="msg {m.role}">{m.content}</li>
  {/each}
</ul>
{#each $pendingApprovals as a (a.id)}
  <div class="approval">
    {a.name}
    <button on:click={() => agent.approve(a.id)}>Allow</button>
    <button on:click={() => agent.deny(a.id)}>Deny</button>
  </div>
{/each}
{#each $pendingQuestions as q (q.id)}
  <div class="question">
    {q.question}
    {#each q.options ?? [] as o (o.label)}
      <button on:click={() => agent.answerQuestion(q.id, { choice: [o.label] })}>{o.label}</button>
    {/each}
  </div>
{/each}
<form on:submit|preventDefault={send}>
  <input bind:value={text} aria-label="Message" />
  <button disabled={!$agent.isReady}>Send</button>
  {#if $agent.isRunning}<button type="button" on:click={agent.stop}>Stop</button>{/if}
</form>
```

## API

### `createAgent(config, options?)`

Returns an `AgentStore`. Nothing is built yet: the agent is built when the store gets its first
subscriber (see [Lifecycle](#lifecycle)).

- `config` — the core's `BrowserAgentConfig`.
- `options` — the controller's options (`AgentControllerOptions`):
  - `autoStart` (default `true`) — build at once; `false` waits for `reload()`.
  - `onEvent(event)` — every core event, as it happens.
  - `onRunEvent(event, run)` — the same with the run the event is of (`AgentRunInfo`: `runId`, and
    the `sessionId` the run writes); `onRunEnd(run)` — a run is over, however it ended, before a
    follow-up of it begins. What you keep for one run is kept and dropped by these.
  - `maxEvents` — how many raw events the state keeps.
  - `approvals`, `questions` (default `true`) — the store answers consent requests and the model's
    questions (`pendingApprovals`, `pendingQuestions`); `false` leaves them to your own handler.
  - `followUp`, `watch`, `appToolGrants` — see
    [the controller](https://agent.dudko.dev/docs/ui/#controller).

### The store

`AgentStore` is a Svelte readable store of the controller's snapshot (`AgentControllerSnapshot`):
`subscribe(run)` calls `run` at once with the current value, then after every change, and returns
the unsubscribe - so `$agent`, `get(agent)` and `derived(agent, …)` work as with any store.

`$agent` has every field of the UI state (`AgentUiState`: `status`, `messages`, `plan`, `steps`,
`approvals`, `questions`, `subagents`, `totalUsage`, `queued`, `undelivered`, `learned`, …) plus:

| field | |
| --- | --- |
| `isReady` | the agent is built and nothing runs |
| `isRunning` | a run is in flight (this tab's, or this conversation's in another tab) |
| `pendingApprovals` | tool calls waiting for the person's consent |
| `pendingQuestions` | the model's questions waiting for the person |
| `approvalMode` | the consent policy in effect |
| `sessionId` | the memory session runs use |
| `chats`, `backgroundRuns` | with the option `backgroundRuns` (`true` or `{ maxRuns }`, off by default) a chat goes on answering after `loadChat` shows another: what goes on in the others (`'working'`, `'waiting'`, `'unseen'`, `'failed'`) - see [Several chats at once](https://github.com/dudko-dev/agents/tree/main/packages/agent-web-ui#several-chats-at-once) |
| `thinking` / `thinkingLevels` | the thinking level the next run asks for (`'auto'` - the default, nothing sent -, `'off'`, `'low'`, `'medium'`, `'high'`, `'xhigh'`, `'max'`) and the levels offered (the options `thinking` / `thinkingLevels`) |

Each value is a new frozen object when something changed, and the same object while nothing did.
A subscriber is called on every change and never when nothing changed.

### Derived stores

On the store, each called only when its own value changes:

| store | value |
| --- | --- |
| `agent.isReady` | `boolean` |
| `agent.isRunning` | `boolean` |
| `agent.messages` | `ChatMessage[]` |
| `agent.pendingApprovals` | `ApprovalView[]` |
| `agent.pendingQuestions` | `PendingQuestion[]` |
| `agent.status` | `'idle' \| 'initializing' \| 'ready' \| 'running' \| 'error'` |
| `agent.thinking` | `ThinkingChoice` |
| `agent.select(pick)` | any part: `const plan = agent.select((s) => s.plan)` |

A store must be a top-level name for `$`: `const { messages } = agent`, then `$messages`. Equal
means `Object.is`, and an array is equal when its items are.

### Methods

The controller's, unchanged. They are plain functions: destructure them, pass them as handlers.

| method | |
| --- | --- |
| `run(goal, options?)` | run a goal; resolves with the core's `RunResult`, or `undefined` if it could not start. `options`: `label`, `images`, `files`, `attachments` |
| `stop()` | abort the run of the chat on screen |
| `stopChat(sessionId)` / `stopAll()` | with `backgroundRuns`: abort one chat's run, shown or not / every chat's |
| `runRefusal(of?)` | with `backgroundRuns`: why a limit would refuse a run now (`too-many-chats`, `device-busy`), else `undefined`; ask before you clear your box |
| `followHiddenChats(follower)` | with `backgroundRuns`: hand the chats answered unseen to whoever saves them (the ui package's `ChatSaver`); returns the way to leave |
| `send(text)` | say something to the running run (it reaches the model at its next boundary); `false` when nothing runs |
| `stopSubagent(id)` | stop one subagent |
| `approve(id, { remember? })` / `deny(id, reason?)` | answer one of `pendingApprovals` |
| `answerQuestion(id, answer)` | answer one of `pendingQuestions`: `{ choice: [label] }`, `{ other: text }` or `{ declined: true }` |
| `setApprovalMode(mode)` | switch the consent policy live |
| `setThinking(level)` | the thinking level of the NEXT run; `false` for a level not offered. A controller made again (`update`) keeps it. Offer a model only its own levels: the ui package's [Thinking](https://github.com/dudko-dev/agents/tree/main/packages/agent-web-ui#thinking) |
| `setThinkingLevels(levels)` | other levels offered on the live chat (a model or provider switched): nothing rebuilt, a level no longer offered becomes `'auto'`; kept, so a controller made again starts with them. `thinkingLevels` is its derived store |
| `reset()` | clear the conversation and the agent's memory of it |
| `reload()` | rebuild the agent now (a new API key) |
| `loadChat({ sessionId, messages?, totalUsage? })` | switch to a saved conversation |
| `compact()` | summarise the stored transcript |
| `sendUndelivered()` / `discardUndelivered()` | a stopped run's leftover messages |
| `sendRemote(text)` / `stopRemote()` | this conversation's run in another tab |
| `forgetSkill(name)` | delete one of the agent's lessons |
| `approveAppToolCall(call, signal?)`, `sampleForApp(…)` | MCP Apps: see the controller |

What changes the view or the next agent - `reset`, `reload`, `loadChat`, `setApprovalMode`,
`discardUndelivered` - waits for the agent when called before it is made (an `onMount` runs before
it); what needs an agent or a run answers as with none (`run` resolves `undefined`, `send` returns
`false`, `approveAppToolCall` throws).

### `agent.controller`: a conversation by voice, and the rest

`agent.controller` is the live controller underneath - the ui package's `AgentController` - or
`undefined` without one. What a voice conversation of your own needs is on it: `askAboutWrites()`
(while held, the run asks before every change; it returns the release),
`record({ user, assistant })` (an exchange no run made, into the transcript and the memory),
`showSpoken(messageId, spoken)` (an answer cut at what was said aloud),
`markHeard(messageId, offset)` (where a reading aloud stopped, the text left whole) and
`decide(question)` (a closed question to a quick model of the agent's). For a message box of your own,
`followRefusals((refusal, words) => …)` tells of a run that was refused. Read it where you use it (a new one is made after
the last subscriber left); the store disposes it, so do not call `dispose` yourself.

### `agent.update(config, options?)`

A new config. A **new object** builds a new agent from it - the transcript stays, as when the model
or the key changes; the **same object** only takes `options` (when given; they replace the old
ones). So calling it with the latest config every time it may have changed is cheap: `$effect(() =>
agent.update(config))` in Svelte 5, `$: agent.update(config)` in Svelte 4. Keep the config an
object you change on purpose, not one made anew on every render. Without a live agent, the next one
is built from it.

### `agent.agent`, `agent.destroy()`, `agent.destroyed`

`agent.agent` is the core's built `Agent` (`undefined` while building and without a live
controller). `destroy()` ends the store for good - see below.

## Lifecycle

The store owns a controller - the agent and the channels it uses to follow the same conversation in
other tabs - only while someone reads it:

- **Made a microtask after the first subscriber.** A component that reads `$agent` subscribes when
  it mounts; the agent is built then. `get(agent)` on a store nobody reads returns the initial
  snapshot and builds nothing.
- **Disposed a microtask after the last subscriber leaves.** The component unmounts: the run is
  aborted, its consent requests and questions are answered (denied, declined), the other-tab
  channels are closed, the timers cleared, every listener let go. Nothing is left behind.
- **A leave and a return in the same tick keep it** (a `{#key}` block re-creating its content, a
  `get()` while nothing else reads it).
- **A new subscriber after that gets a new controller**, from the latest config: a new agent and
  an empty transcript (the conversation itself is in the agent's `memory`, if you gave it one; load
  a saved one with `loadChat`).

So a store created **in a component** lives and dies with it - nothing to clean up. A store created
**in a module** (shared by several components) lives while any of them is mounted. To keep one
alive with no component on screen, hold a subscription (`const keep = agent.subscribe(() => {})`)
and end it with `destroy()`.

`destroy()` disposes the controller at once, lets go of every subscriber and makes every method a
no-op; a late subscriber gets the last value and nothing more.

## Server rendering (SvelteKit)

No controller is made on the server. A server render reads `$agent` by subscribing and
unsubscribing within the same synchronous render, so the store gives the initial snapshot (`status:
'idle'`, no messages) and the deferred creation never happens. The browser then builds the agent
when the component hydrates. Do not call `run` on the server, and do not keep a subscription there.
If your config needs browser APIs to be made (a `VaultCredentialStore`, `IndexedDBStore`), make it
in the browser (`import { browser } from '$app/environment'`, or in `onMount`) - or render the chat
client-side only.

## Pipelines: `createPipeline`

A pipeline (the core's `createPipeline`: a graph of agents, a node's output handed along its
edges) as a Svelte store - from its own entry, `@dudko.dev/agent-web-svelte/pipeline`, so a chat
never carries the core's pipeline engine. It is the ui package's `createPipelineRunController`
(the same one React's `usePipeline` wraps) with the same store contract and lifecycle as
`createAgent`. The editor is the web component `<dd-pipeline-editor>`
(`@dudko.dev/agent-web-element/pipeline`, `npm i @dudko.dev/agent-web-element`): this package adds
no component. In Svelte 5 (`definition`: a `PipelineDefinition`; `options`: `{ base, tools }` or
the other registries):

```svelte
<script>
  import '@dudko.dev/agent-web-element/pipeline'
  import { createPipeline } from '@dudko.dev/agent-web-svelte/pipeline'

  let { definition: initial, options } = $props()
  let definition = $state.raw(initial)
  const pipeline = createPipeline(definition, options)
  // A new definition object is checked again; the same one changes nothing.
  $effect(() => pipeline.update(definition))
</script>

<main>
  <h1>Svelte 5: createPipeline</h1>
  <!-- The editor's own run bar drives the run: Run / Stop, Pause / Resume with a note. -->
  <dd-pipeline-editor
    id="editor"
    value={definition}
    controller={pipeline}
    ondd-pipeline-change={(e) => (definition = e.detail.value)}
  ></dd-pipeline-editor>
</main>
```

The same in Svelte 4:

```svelte
<script>
  import '@dudko.dev/agent-web-element/pipeline'
  import { createPipeline } from '@dudko.dev/agent-web-svelte/pipeline'

  export let definition
  export let options
  const pipeline = createPipeline(definition, options)
  // A new definition object is checked again; the same one changes nothing.
  $: pipeline.update(definition)
</script>

<main>
  <h1>Svelte 4: createPipeline</h1>
  <!-- The editor's own run bar drives the run: Run / Stop, Pause / Resume with a note. -->
  <dd-pipeline-editor
    id="editor"
    value={definition}
    controller={pipeline}
    on:dd-pipeline-change={(e) => (definition = e.detail.value)}
  ></dd-pipeline-editor>
</main>
```

The store itself is the
element's `controller`: given it, the element has its run bar - the request and Run / Stop, Pause /
Resume with a note for the steps that start next ("Message to the run"), the run's status badge
(Running, Pausing, Paused before the held steps, Finished, Failed, Stopped) - the live cards (each
node's status, the edges that fired, what its agent is doing) and the results, in the design
system's styles, light and dark, down to a phone. There is nothing of the run to build yourself;
the stores and methods below are there for a view of your own around it. The element subscribes
to the store (that makes the controller) while it is on the page. Svelte sets `value` and
`controller` as properties (the element has them). `dd-pipeline-change` carries the edited definition;
`dd-pipeline-select` the selection. Its other properties (`models`, `skills`, `tools`,
`mcpServers`, `labels`, `options`, `theme`, `read-only`) are in
[its README](https://agent.dudko.dev/docs/element/#the-pipeline-editor-dd-pipeline-editor).

`createPipeline(definition, options?)` - `options` the run controller's
(`PipelineRunControllerOptions`: the registries a definition's names resolve to - `base`,
`models`, `skills`, `tools`, `mcpServers`, `configure` -, or `resolveNode` / `runNode`,
`checkNode` / `checkRetries`, `onEvent`). Keep them stable: the node agents live while they do.

| | What |
| --- | --- |
| `$pipeline` | The snapshot (`PipelineRunSnapshot`): the reducer's `PipelineUiState` (per-node status and visits, the edges' decisions, outputs, usage, `text`, `error`) plus `paused`, `held`, `isRunning`, `validation`, `result` - what `<dd-pipeline-editor>`'s `state` takes |
| `status`, `isRunning`, `paused`, `held`, `validation`, `result`, `select(pick)` | Derived stores, called only when their value changes |
| `run(input, { start }?)` | Run on a request (or from a node: `start`). Resolves with the result, or `undefined` when it could not start or a node failed (see `$pipeline.error`) |
| `stop()` | Abort the run: it ends `stoppedBy: 'aborted'` |
| `pause()` / `resume(note?)` | Hold before the next step; let it go, `note` under its request for that visit |
| `send(text, nodeId?)` | A message to the steps at work (or one node's); `false` when none took it |
| `reset()` | Forget the last run |
| `update(definition, options?)` | A NEW definition object is checked again and the next run is built from it; the same object only applies the options |
| `destroy()`, `destroyed` | End the store for good: the run aborted, the node agents closed |

The lifecycle is `createAgent`'s: the controller made a microtask after the first subscriber and
disposed a microtask after the last one leaves (the run aborted) - so the component that reads
`$pipeline` owns it; `get(pipeline)` and a server render make none; until there is one, `run`
resolves `undefined` and the other methods do nothing. Needs the core 1.0.1 or later
(`createPipelineControl`, `checkNode`). More on pipelines:
[the pipeline docs](https://agent.dudko.dev/docs/react/pipeline/).

## In your language

The chat's labels in 33 languages come with `@dudko.dev/agent-web-ui` - the strings for statuses,
buttons and notices, loaded on demand, one chunk per language:

```svelte
<script>
  import { defaultLabels, mergeLabels } from '@dudko.dev/agent-web-ui'
  import { loadAgentLabels } from '@dudko.dev/agent-web-ui/locales'

  let labels = $state(defaultLabels)
  loadAgentLabels(navigator.language).then((l) => (labels = mergeLabels(defaultLabels, l)))
</script>

<p>{labels.status[$agent.status]}</p>
```

`loadAgentLabels(tag)` picks the exact tag, then its language, then English. See
[In your language](https://agent.dudko.dev/docs/ui/#in-your-language).

## Markdown

A model answers in Markdown. `@dudko.dev/agent-web-ui/markdown` parses it into a small tree that a
component draws as elements - never as HTML (`{@html}` of a model's text is how a page gets
`<img onerror>`): raw HTML stays text, links go only to `http(s)` / `mailto`, no picture is loaded.

```svelte
<!-- Answer.svelte (Svelte 5): paragraphs, headings, code and lists; extend it to the rest -->
<script>
  import { parseMarkdownCached } from '@dudko.dev/agent-web-ui/markdown'
  import Inline from './Inline.svelte'
  let { text } = $props()
  const blocks = $derived(parseMarkdownCached(text))
</script>

{#each blocks as b}
  {#if b.t === 'p'}<p><Inline nodes={b.c} /></p>
  {:else if b.t === 'h'}<svelte:element this={'h' + b.level}><Inline nodes={b.c} /></svelte:element>
  {:else if b.t === 'code'}<pre><code>{b.v}</code></pre>
  {:else if b.t === 'list'}
    <svelte:element this={b.ordered ? 'ol' : 'ul'}>
      {#each b.items as item}<li><Inline nodes={item.c} /></li>{/each}
    </svelte:element>
  {/if}
{/each}
```

```svelte
<!-- Inline.svelte -->
<script>
  import Inline from './Inline.svelte'
  let { nodes } = $props()
</script>

{#each nodes as n}
  {#if n.t === 'text'}{n.v}
  {:else if n.t === 'br'}<br />
  {:else if n.t === 'code'}<code>{n.v}</code>
  {:else if n.t === 'strong'}<strong><Inline nodes={n.c} /></strong>
  {:else if n.t === 'em'}<em><Inline nodes={n.c} /></em>
  {:else if n.t === 'del'}<del><Inline nodes={n.c} /></del>
  {:else if n.t === 'link'}<a href={n.href} rel="noopener noreferrer" target="_blank"><Inline nodes={n.c} /></a>
  {:else}<Inline nodes={n.c} />
  {/if}
{/each}
```

For an answer still being written (`m.pending`), `parseMarkdownStreaming` keeps what is drawn from
changing its kind or getting shorter. Every node kind and rule:
[Markdown](https://agent.dudko.dev/docs/ui/#markdown).

## The ready-made chat, configured

`<dd-agent-chat>` takes its parts, look, words and agent as properties and attributes - in Svelte
as `{name}` and plain attributes: [the element's
reference](https://agent.dudko.dev/docs/element/#properties).

<!-- chat-configurator: svelte -->

**Presets.** Seven complete looks - Graphite, Paper, Liquid glass, Frost, Terminal, High contrast,
Orchid - each a theme, a skin and a block of `--awr-*` tokens to copy: see
[Presets](https://agent.dudko.dev/docs/styling/#presets) (and Design → Presets in the configurator).

### Saved chats in your router's address

`createAgent` is the agent; saved chats (and so which one is open) are `<dd-agent-chat>`'s. To keep
the open chat in your address, bind the element - opt-in, it never changes the address itself:
`chat` names the chat to open (one not saved in this browser is said in words, nothing created),
`dd-agent-chat-change` (`{ chatId, cause }`) tells you which is shown. With SvelteKit, the
fragment (`#chat=<id>`: not sent to your server, not in its logs):

```svelte
<dd-agent-chat
  {config}
  chat={chatIdOfFragment($page.url.hash)}
  on:dd-agent-chat-change={(e) => goto(chatFragment(e.detail.chatId) || '#', { replaceState: !['pick', 'new'].includes(e.detail.cause) })}
/>
```

(`chatIdOfFragment` / `chatFragment` from `@dudko.dev/agent-web-element`.) What a link opens, and
what to keep out of an address with `backend`: [Link a conversation to your page's address](https://agent.dudko.dev/docs/element/#link-a-conversation-to-your-pages-address).

## What it does not do

- **No components, no styles.** Your markup, your CSS. For a finished chat: `<dd-agent-chat>`; a pipeline editor: `<dd-pipeline-editor>`. Motion is the stylesheet's: soft by default; `motion="reduced" | "none"` on `<dd-agent-chat>`, or `data-awr-motion` on your own `.awr-chat` root with the ui package's `styles.css` (its README, "Motion"). Skins too: `skin="glass"` (or one of your own) on `<dd-agent-chat>`, switched at run time by setting the attribute or the `skin` property, or `data-awr-skin` on your own root (its README, "Skins"). Presets too: `<dd-agent-chat preset="paper" />` - a whole look (tokens, theme, skin) in one attribute, with your own `theme`, `skin` and `--awr-*` over it ([Presets](https://agent.dudko.dev/docs/styling/#presets)).
- **No logic of its own.** What the agent does in a view is the controller's
  (`@dudko.dev/agent-web-ui/controller`); a fix or a feature there reaches React, the web component
  and this package at once.
- **No runes, no Svelte compile step.** Use it from runes or legacy components, from `.svelte.js`
  modules or plain `.js`.

## License

MIT
