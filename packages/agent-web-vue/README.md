# @dudko.dev/agent-web-vue

[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web-vue.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-vue)
[![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-web-vue.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-vue)
[![license](https://img.shields.io/npm/l/@dudko.dev/agent-web-vue.svg)](https://github.com/dudko-dev/agents/blob/main/LICENSE)
[![last commit](https://img.shields.io/github/last-commit/dudko-dev/agents.svg?path=packages%2Fagent-web-vue)](https://github.com/dudko-dev/agents/commits/main/packages/agent-web-vue)
[![release](https://img.shields.io/github/v/release/dudko-dev/agents.svg?filter=agent-web-vue-v*&label=release)](https://github.com/dudko-dev/agents/releases)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/vue/) · [the ready-made chat](https://agent.dudko.dev/docs/element/) · [styling](https://agent.dudko.dev/docs/styling/) · [live demo](https://agent.dudko.dev/demo/) · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent-web-vue)

**Try it:** [the live demo](https://agent.dudko.dev/demo/) (the chat this state draws, with your own key) · [the app](https://agent.dudko.dev/app/) - a whole assistant built on it · [Pipeline Studio](https://agent.dudko.dev/studio/) - the pipeline editor

![A run as the ready-made chat draws it: a plan of two steps, a tool call that reads a file, an answer with a table](https://raw.githubusercontent.com/dudko-dev/agents/main/packages/agent-web-react/docs/media/chat-light.png)

What a run looks like in the ready-made chat, `<dd-agent-chat>` - this package gives you the same
state to draw your own way.

Vue 3 bindings for [`@dudko.dev/agent-web`](https://www.npmjs.com/package/@dudko.dev/agent-web),
the in-browser LLM agent. One composable, `useAgent()`, gives you the agent as Vue state - the
transcript, the status, tool calls waiting for consent, the model's questions - and the methods
to drive it: `run`, `stop`, `approve`, `deny`, `answerQuestion` and the rest. The agent lives as
long as your component (or effect scope) does.

It is **headless and thin**: no components, no styles, no logic of its own. Everything the agent
does in a view is
[`@dudko.dev/agent-web-ui`](https://www.npmjs.com/package/@dudko.dev/agent-web-ui)'s controller
(`createAgentController`) - the same one React's `useAgent` wraps. This package only turns it into
refs and ties it to Vue's lifecycle.

**Need the whole chat, ready-made?** Use `<dd-agent-chat>` from
[`@dudko.dev/agent-web-element`](https://www.npmjs.com/package/@dudko.dev/agent-web-element) - the
full chat (Markdown answers, tool calls, consent prompts, saved chats, files, MCP Apps, 33
languages) as a web component that works in a Vue template:

```vue
<script setup lang="ts">
import '@dudko.dev/agent-web-element'
import { config } from './agent' // { model, credentials, tools, … }
</script>

<template>
  <dd-agent-chat :config.prop="config" lang="de" />
</template>
```

(with `isCustomElement: (tag) => tag === 'dd-agent-chat'` in the Vue plugin's
`template.compilerOptions` - see its README). Use this package when you draw the chat yourself.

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
| **[`@dudko.dev/agent-web-vue`](https://agent.dudko.dev/docs/vue/)** (this package) | Vue 3: the `useAgent()` composable |
| [`@dudko.dev/agent-web-angular`](https://agent.dudko.dev/docs/angular/) | Angular: `injectAgent()`, the chat state as signals |
| [`@dudko.dev/agent-web-svelte`](https://agent.dudko.dev/docs/svelte/) | Svelte 4 and 5: `createAgent()`, the chat state as a store |
| [`@dudko.dev/agent-store-indexeddb`](https://agent.dudko.dev/docs/store-indexeddb/) | The agent's storage in a browser: chats, runs, files and settings in one IndexedDB database |
| [`@dudko.dev/agent-protocol`](https://agent.dudko.dev/docs/protocol/) | The HTTP + SSE API of an agent backend and the storage contract, with conformance runners |
| [`@dudko.dev/agent-audio-native`](https://agent.dudko.dev/docs/audio-native/) | Microphone, loudspeaker and echo cancellation for a Node or Electron host: a native module |
<!-- /family -->

## Install

```bash
npm i @dudko.dev/agent-web-vue @dudko.dev/agent-web vue
# and the provider(s) your config uses, e.g.
npm i @ai-sdk/google
```

`vue` (3.4 or later) and `@dudko.dev/agent-web` (the core, one per page) are peer dependencies.
`@dudko.dev/agent-web-ui` comes with this package.

## A chat in one component

```vue
<script setup lang="ts">
import { ref } from 'vue'
import { MemoryCredentialStore, type BrowserAgentConfig } from '@dudko.dev/agent-web'
import { useAgent } from '@dudko.dev/agent-web-vue'

// A constant (or a shallowRef you replace): a NEW object builds a new agent.
const config: BrowserAgentConfig = {
  model: { providerType: 'google', model: 'gemini-2.5-flash', credentialRef: 'google' },
  credentials: new MemoryCredentialStore({ google: import.meta.env.VITE_GOOGLE_KEY }),
  toolApproval: { mode: 'ask-writes' }, // writes wait for approve / deny
  askUser: true, // the model may ask the person (pendingQuestions)
}

const {
  status, isReady, isRunning, messages, pendingApprovals, pendingQuestions,
  run, stop, approve, deny, answerQuestion,
} = useAgent(config)

const draft = ref('')
const send = () => {
  const text = draft.value.trim()
  if (!text) return
  draft.value = ''
  void run(text)
}
</script>

<template>
  <p>{{ status }}</p>

  <ul>
    <li v-for="m in messages" :key="m.id" :class="m.role">
      {{ m.content }}<span v-if="m.pending">…</span>
    </li>
  </ul>

  <div v-for="a in pendingApprovals" :key="a.id">
    Allow <code>{{ a.name }}</code>?
    <button @click="approve(a.id)">Allow</button>
    <button @click="approve(a.id, { remember: true })">Always</button>
    <button @click="deny(a.id)">Deny</button>
  </div>

  <div v-for="q in pendingQuestions" :key="q.id">
    <p>{{ q.question }}</p>
    <button v-for="o in q.options" :key="o.label" @click="answerQuestion(q.id, { choice: [o.label] })">
      {{ o.label }}
    </button>
    <button @click="answerQuestion(q.id, { declined: true })">Skip</button>
  </div>

  <form @submit.prevent="send">
    <input v-model="draft" aria-label="Message" />
    <button v-if="isRunning" type="button" @click="stop">Stop</button>
    <button v-else :disabled="!isReady">Send</button>
  </form>
</template>
```

Model text is text: render it with `{{ }}` (or the Markdown tree below), never `v-html`.

## `useAgent(config, options?)`

Call it in a component's `setup` / `<script setup>`, or inside an `effectScope()` (a store, a
composable of your own). Called anywhere else it throws: nothing would dispose the agent.

| Argument  | Type                                    | What it does                                                                                                                                                                                                                                                                                  |
| --------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config`  | `MaybeRefOrGetter<BrowserAgentConfig>`  | The core's `createAgent` config: a value, a `Ref` or a getter. **A new object builds a new agent** (the transcript stays); the same object never does, however often a getter re-runs. Keep it stable - a constant, a `shallowRef` you replace, a `computed`. It is given to the core raw (`toRaw`): a `ref({...})` works too. |
| `options` | `MaybeRefOrGetter<UseAgentOptions>`     | The controller's options: `onEvent` (every raw event), `onRunEvent(event, run)` (the same with the run the event is of, `AgentRunInfo`: `runId`, `sessionId`), `onRunEnd(run)` (a run is over, however it ended), `autoStart` (default `true`; `false` waits for `reload()`), `maxEvents`, `approvals`, `questions`, `followUp`, `watch`, `appToolGrants`. A new value is handed over live, without a rebuild (a changed `autoStart` rebuilds).                                                     |

### What it returns

State - all read-only, all reactive:

| Field              | Type                                          | What it is                                                                                                                                                                                                                                                           |
| ------------------ | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`            | `Readonly<ShallowRef<AgentControllerSnapshot>>` | Everything: the `AgentUiState` (plan, steps and tool calls, `messages`, `totalUsage`, `subagents`, `questions`, `writtenFiles`, `undelivered`, `queued`, `error`, …) plus `isRunning`, `isReady`, `pendingApprovals`, `pendingQuestions`, `approvalMode`, `sessionId`, `chats`, `backgroundRuns`. |
| `status`           | `ComputedRef<'idle' \| 'initializing' \| 'ready' \| 'running' \| 'error'>` | Where the agent is.                                                                                                                                                                                                                       |
| `isReady`          | `ComputedRef<boolean>`                        | Built, and nothing runs.                                                                                                                                                                                                                                             |
| `isRunning`        | `ComputedRef<boolean>`                        | A run of this tab - or of this conversation in another tab - goes on.                                                                                                                                                                                               |
| `messages`         | `ComputedRef<ChatMessage[]>`                  | The transcript; an answer being written has `pending: true` and grows as it streams.                                                                                                                                                                                |
| `pendingApprovals` | `ComputedRef<ApprovalView[]>`                 | Tool calls waiting for consent (`id`, `name`, `input`, `readOnly`, …).                                                                                                                                                                                               |
| `pendingQuestions` | `ComputedRef<PendingQuestion[]>`              | The model's questions (`ask_user`, with `askUser` on): `id`, `question`, `options`, `multiple`, `allowOther`, `expiresAt`.                                                                                                                                         |
| `approvalMode`     | `ComputedRef<ToolApprovalMode>`               | The consent policy in effect.                                                                                                                                                                                                                                        |
| `thinking`         | `ComputedRef<ThinkingChoice>`                 | The thinking level the next run asks for: `'auto'` (default: nothing sent), `'off'`, `'low'`, `'medium'`, `'high'`, `'xhigh'`, `'max'` (the options `thinking` / `thinkingLevels`). |
| `thinkingLevels`   | `ComputedRef<ThinkingChoice[]>`               | The levels offered, in menu order. |
| `agent`            | `Readonly<ShallowRef<Agent \| undefined>>`     | The built core agent, once ready.                                                                                                                                                                                                                                    |
| `controller`       | `Readonly<ShallowRef<AgentController \| undefined>>` | The controller underneath, once made (`undefined` before the mount and on the server): for what the refs and methods do not cover (below). |

**How it is reactive.** The controller keeps one frozen snapshot and makes a new one on every
change; `useAgent` puts it into a `shallowRef` from the controller's `subscribe`. Nothing is deep:
the snapshot is not wrapped in proxies, and a change that changes nothing makes no update. The
computed refs read the snapshot, so a template that shows `isReady` re-renders only when
`isReady` changes.

Methods - plain functions, the same for the component's life (destructure them freely):

| Method                                                      | What it does                                                                                                                                       |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run(goal, { label?, images?, files?, attachments? })`      | Run a goal; resolves with the core's `RunResult`, or `undefined` when it could not start.                                                          |
| `stop()`                                                    | Abort the run of the chat on screen.                                                                                                               |
| `stopChat(sessionId)` / `stopAll()`                         | With `backgroundRuns`: abort one chat's run, shown or not / every chat's.                                                                          |
| `runRefusal(of?)`                                           | With `backgroundRuns`: why a limit would refuse a run now (`too-many-chats`, `device-busy`), else `undefined`. Ask before you clear your box.      |
| `followHiddenChats(follower)`                               | With `backgroundRuns`: hand the chats answered unseen to whoever saves them (the ui package's `ChatSaver`); returns the way to leave.              |
| `send(text)`                                                | Say something to the running agent (it reads it at the next boundary); `false` when nothing runs.                                                  |
| `approve(id, { remember? })` / `deny(id, reason?)`          | Answer a consent request; `remember` allows the tool for the rest of the agent's life.                                                             |
| `answerQuestion(id, answer)`                                | `{ choice: [label] }`, `{ other: text }` (with `allowOther`) or `{ declined: true }`; `false` when no such question waits.                          |
| `setApprovalMode(mode)`                                     | Switch the consent policy live.                                                                                                                    |
| `setThinking(level)`                                        | The thinking level of the NEXT run; `false` for a level not offered. Offer a model only its own levels (`thinkingLevels`): see the ui package's [Thinking](https://github.com/dudko-dev/agents/tree/main/packages/agent-web-ui#thinking). |
| `setThinkingLevels(levels)` | Offer other levels on the live chat (a model or provider switched): nothing rebuilt, a level no longer offered becomes `'auto'`. Before the controller exists: shown at once, handed to it once made. |
| `reset()` / `reload()`                                      | Clear the conversation (and the agent's memory of it) / build the agent again (after a new key).                                                   |
| `loadChat({ sessionId, messages?, totalUsage? })`           | Switch to another conversation.                                                                                                                    |
| `sendUndelivered()` / `discardUndelivered()`                | What a stopped run never showed the agent: send it now, or drop it.                                                                                |
| `stopSubagent(id)`, `forgetSkill(name)`, `compact()`        | Stop one helper; delete one of the agent's lessons; summarise the stored transcript.                                                               |
| `sendRemote(text)` / `stopRemote()`                         | Reach this conversation's run in another tab.                                                                                                      |
| `approveAppToolCall(call, signal?)`, `sampleForApp(…)`      | For a host of MCP Apps: an app's tool call through the agent's consent, an app's completion through the agent's model.                             |

Each is documented in full on the controller's types (`AgentControllerMethods`, re-exported here).

### A conversation by voice, and the rest of the controller

`controller.value` is the ui package's `AgentController`, the one these refs mirror. What a voice
conversation of your own needs is on it: `askAboutWrites()` (while held, the run asks before every
change; it returns the release), `record({ user, assistant })` (an exchange no run made, into the
transcript and the memory), `showSpoken(messageId, spoken)` (an answer cut at what was said aloud),
`markHeard(messageId, offset)` (where a reading aloud stopped, the text left whole) and
`decide(question)` (a closed question to a quick model of the agent's). For a message box of
your own, `followRefusals((refusal, words) => …)` tells of a run that was refused. Call them on the
controller you read then; the scope disposes it, so do not call `dispose` yourself.

With the option `backgroundRuns` (`true` or `{ maxRuns }`; off by default) a chat goes on answering
after `loadChat` shows another: `state.chats` says what goes on in the others (`'working'`,
`'waiting'`, `'unseen'`, `'failed'`), and at most `maxRuns` (default 3) are answered at once - see
the ui package's
[Several chats at once](https://github.com/dudko-dev/agents/tree/main/packages/agent-web-ui#several-chats-at-once).

### Lifecycle

- **Created** in `onBeforeMount` inside a component, at once inside an `effectScope`. Until then -
  in `setup`, during a server render - the state is `createInitialAgentSnapshot(config)` (status
  `'idle'`), and the calls that change the view or the agent to come (`loadChat`, `reset`,
  `reload`, `setApprovalMode`, `setThinking`, `setThinkingLevels`, `discardUndelivered`) wait for it and reach it in order; `run`
  resolves `undefined`.
- **Disposed** in `onScopeDispose`: the component unmounting, or `scope.stop()`. The run is
  aborted, its consent requests denied and questions declined, the other-tab channels closed;
  the state stays as it was and every method becomes a no-op.

### Server rendering (Nuxt, Vite SSR)

The agent is never created on the server. In a component that is Vue's own contract: mount hooks
do not run there, so the server renders the initial snapshot (`status: 'idle'`) and the browser
builds the agent after hydration. Outside a component (an `effectScope`, a Pinia setup store)
`useAgent` creates nothing where there is no `window`. If your store runs on both sides and you
would rather not call it on the server at all, guard it yourself:
`if (!import.meta.env.SSR) useAgent(config)` (Nuxt: `import.meta.client`). Keys belong in the
browser anyway: the core's vault (`VaultCredentialStore`) lives there.

## One agent for a subtree: `provideAgent` / `injectAgent`

A chat split into components (the transcript, the composer, the prompts) shares one agent:

```ts
// Chat.vue (the root)
const agent = provideAgent(config, options) // = useAgent(...), provided to descendants

// Composer.vue (anywhere below)
const { run, isReady } = injectAgent() // throws when no ancestor provided one
```

`AGENT_KEY` is the injection key, for your own `provide` / `inject`.

## Pipelines: `usePipeline`

A pipeline (the core's `createPipeline`: a graph of agents, a node's output handed along its
edges) as Vue state - from its own entry, `@dudko.dev/agent-web-vue/pipeline`, so a chat never
carries the core's pipeline engine. It is the ui package's `createPipelineRunController` (the
same one React's `usePipeline` wraps), its snapshot as refs. The editor is the web component
`<dd-pipeline-editor>` (`@dudko.dev/agent-web-element/pipeline`): this package adds no component.

```bash
npm i @dudko.dev/agent-web-element   # for <dd-pipeline-editor>
```

```vue
<script setup lang="ts">
import { shallowRef } from 'vue'
import '@dudko.dev/agent-web-element/pipeline' // defines <dd-pipeline-editor>
import { usePipeline } from '@dudko.dev/agent-web-vue/pipeline'
import type { PipelineDefinition } from '@dudko.dev/agent-web'
import { base, tools, saved } from './pipeline-setup' // { model, credentials }, named tool sets, a definition

const definition = shallowRef<PipelineDefinition>(saved)
const pipeline = usePipeline(definition, { base, tools })
</script>

<template>
  <dd-pipeline-editor
    style="height: 600px"
    :value.prop="definition"
    :controller.prop="pipeline.controller.value"
    @dd-pipeline-change="definition = $event.detail.value"
  />
</template>
```

(with `isCustomElement: (tag) => tag.startsWith('dd-')` in the Vue plugin's
`template.compilerOptions`). Bind `value` and `controller` as properties (`.prop`): they are
objects. Given the controller, the element has its run bar - the request and Run / Stop, Pause /
Resume with a note for the steps that start next ("Message to the run"), the run's status badge
(Running, Pausing, Paused before the held steps, Finished, Failed, Stopped) - the live cards (each
node's status, the edges that fired, what its agent is doing) and the results, in the design
system's styles, light and dark, down to a phone. There is nothing of the run to build yourself;
the refs and methods below are there for a view of your own around it. `dd-pipeline-change`
carries the edited definition; `dd-pipeline-select` the selection.
Its other properties (`models`, `skills`, `tools`, `mcpServers` - what the inspector offers -,
`labels`, `options`, `theme`, `read-only`) are in
[its README](https://agent.dudko.dev/docs/element/#the-pipeline-editor-dd-pipeline-editor).

`usePipeline(definition, options?)` - `definition` a value, a `Ref` or a getter (a NEW object is
checked again and the next run is built from it; the same object never); `options` the run
controller's (`PipelineRunControllerOptions`): the registries a definition's names resolve to
(`base`, `models`, `skills`, `tools`, `mcpServers`, `configure` - the core's `nodeResolver`), or
`resolveNode` / `runNode`, `checkNode` / `checkRetries`, `onEvent`. Keep them stable: the node
agents live while they do.

| Field | What |
| --- | --- |
| `state` | `ShallowRef<PipelineRunSnapshot>`: the reducer's `PipelineUiState` (per-node status and visits, the edges' decisions, outputs, usage, `text`, `error`) plus `paused`, `held`, `isRunning`, `validation`, `result`. A new frozen object on a change only - what `<dd-pipeline-editor>`'s `state` takes |
| `status` | `'idle' \| 'running' \| 'done' \| 'failed' \| 'stopped'` |
| `isRunning`, `paused`, `held` | A run goes on; it is asked to hold before the next step; the nodes waiting at the pause |
| `validation` | The definition checked by the core (`ok`, `errors`, `warnings`) |
| `result` | What the last finished run returned |
| `run(input, { start }?)` | Run on a request (or from a node: `start`). Resolves with the result, or `undefined` when it could not start or a node failed (see `state.error`) |
| `stop()` | Abort the run: it ends `stoppedBy: 'aborted'` |
| `pause()` / `resume(note?)` | Hold before the next step; let it go, `note` under its request for that visit |
| `send(text, nodeId?)` | A message to the steps at work (or one node's); `false` when none took it |
| `reset()` | Forget the last run |
| `controller` | `ShallowRef<PipelineRunController \| undefined>`: the controller underneath, once made (not on the server) - what `<dd-pipeline-editor>`'s `controller` takes |

The same lifecycle as `useAgent`: made in `onBeforeMount` (never on the server) or at once in an
`effectScope` with a `window`; until then the initial snapshot and methods that do nothing;
disposed with the scope - the run aborted, the node agents closed. `providePipeline` /
`injectPipeline` (`PIPELINE_KEY`) share one run with a subtree, as `provideAgent` does. The
entry also re-exports `createInitialPipelineRunSnapshot`, `pipelineNodeView` and the controller's
types. Needs the core 1.0.1 or later (`createPipelineControl`, `checkNode`). More on pipelines:
[the pipeline docs](https://agent.dudko.dev/docs/react/pipeline/).

## The chat in 33 languages

The chat's words in 33 languages are data in `@dudko.dev/agent-web-ui/locales` - each language a
chunk of its own, loaded on demand:

```ts
import { shallowRef } from 'vue'
import { defaultLabels, mergeLabels } from '@dudko.dev/agent-web-ui'
import { loadAgentLabels } from '@dudko.dev/agent-web-ui/locales'

const labels = shallowRef(defaultLabels)
loadAgentLabels(navigator.language).then((l) => (labels.value = mergeLabels(defaultLabels, l)))
// {{ labels.stop }}, {{ labels.approve }}, …
```

## Markdown answers

Answers are Markdown. `@dudko.dev/agent-web-ui/markdown` parses them into a safe tree (no HTML
from the model, only `http(s)` / `mailto` links), with a streaming parser for an answer still
being written. Draw the tree with `h()`:

```ts
import { h, type VNode } from 'vue'
import { parseMarkdownCached, type MarkdownBlock, type MarkdownInline } from '@dudko.dev/agent-web-ui/markdown'

const inline = (runs: MarkdownInline[]): (VNode | string)[] =>
  runs.map((r) => {
    switch (r.t) {
      case 'text': return r.v
      case 'br': return h('br')
      case 'code': return h('code', r.v)
      case 'link': return h('a', { href: r.href, target: '_blank', rel: 'noreferrer noopener' }, inline(r.c))
      case 'file': return h('span', inline(r.c))
      default: return h({ strong: 'strong', em: 'em', del: 'del' }[r.t], inline(r.c))
    }
  })
const block = (b: MarkdownBlock): VNode => {
  switch (b.t) {
    case 'p': return h('p', inline(b.c))
    case 'h': return h(`h${b.level}`, inline(b.c))
    case 'code': return h('pre', h('code', b.v))
    case 'quote': return h('blockquote', b.c.map(block))
    case 'hr': return h('hr')
    case 'list': return h(b.ordered ? 'ol' : 'ul', b.items.map((i) => h('li', [...inline(i.c), i.sub && block(i.sub)])))
    case 'table': return h('table', [
      h('thead', h('tr', b.head.map((c) => h('th', inline(c))))),
      h('tbody', b.rows.map((row) => h('tr', row.map((c) => h('td', inline(c)))))),
    ])
  }
}
export const Markdown = (props: { text: string }) => h('div', parseMarkdownCached(props.text).map(block))
```

For a message still streaming (`m.pending`), `parseMarkdownStreaming` keeps what was drawn stable
as the rest arrives.

## The ready-made chat, configured

`<dd-agent-chat>` takes its parts, look, words and agent as properties and attributes - in a Vue
template as `:name.prop="value"` and plain attributes: [the element's
reference](https://agent.dudko.dev/docs/element/#properties).

<!-- chat-configurator: vue -->

**Presets.** Seven complete looks - Graphite, Paper, Liquid glass, Frost, Terminal, High contrast,
Orchid - each a theme, a skin and a block of `--awr-*` tokens to copy: see
[Presets](https://agent.dudko.dev/docs/styling/#presets) (and Design → Presets in the configurator).

### Saved chats in your router's address

`useAgent` is the agent; saved chats (and so which one is open) are `<dd-agent-chat>`'s. To keep
the open chat in your address, bind the element - opt-in, it never changes the address itself:
`chat` names the chat to open (one not saved in this browser is said in words, nothing created),
`dd-agent-chat-change` (`{ chatId, cause }`) tells you which is shown. With Vue Router, the
fragment (`#chat=<id>`: not sent to your server, not in its logs):

```vue
<dd-agent-chat
  :config.prop="config"
  :chat.prop="chatIdOfFragment(route.hash)"
  @dd-agent-chat-change="(e) => router[e.detail.cause === 'pick' || e.detail.cause === 'new' ? 'push' : 'replace']({ hash: chatFragment(e.detail.chatId) })"
/>
```

(`chatIdOfFragment` / `chatFragment` from `@dudko.dev/agent-web-element`.) What a link opens, and
what to keep out of an address with `backend`: [Link a conversation to your page's address](https://agent.dudko.dev/docs/element/#link-a-conversation-to-your-pages-address).

## What this package does not do

- No components and no CSS (use `<dd-agent-chat>` and `<dd-pipeline-editor>`, or the ui package's `styles.css` with your own
  markup). Motion is the stylesheet's: soft by default; `motion="reduced" | "none"` on `<dd-agent-chat>`, or `data-awr-motion` on your own `.awr-chat` root with the ui package's `styles.css` (its README, "Motion"). Skins too: `skin="glass"` (or one of your own) on `<dd-agent-chat>`, switched at run time by setting the attribute or the `skin` property, or `data-awr-skin` on your own root (its README, "Skins"). Presets too: `<dd-agent-chat preset="paper" />` - a whole look (tokens, theme, skin) in one attribute, with your own `theme`, `skin` and `--awr-*` over it ([Presets](https://agent.dudko.dev/docs/styling/#presets)).
- No agent logic: building the agent, folding its events, consent, questions, other tabs - all of
  it is the ui package's controller. A change there reaches React, the web component and Vue alike.

## License

MIT - see [LICENSE](./LICENSE). Part of the [dudko-dev/agents](https://github.com/dudko-dev/agents)
monorepo.
