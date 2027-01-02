# @dudko.dev/agent-web-angular

[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web-angular.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-angular)
[![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-web-angular.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-angular)
[![license](https://img.shields.io/npm/l/@dudko.dev/agent-web-angular.svg)](https://github.com/dudko-dev/agents/blob/main/LICENSE)
[![last commit](https://img.shields.io/github/last-commit/dudko-dev/agents.svg?path=packages%2Fagent-web-angular)](https://github.com/dudko-dev/agents/commits/main/packages/agent-web-angular)
[![release](https://img.shields.io/github/v/release/dudko-dev/agents.svg?filter=agent-web-angular-v*&label=release)](https://github.com/dudko-dev/agents/releases)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/angular/) · [the ready-made chat](https://agent.dudko.dev/docs/element/) · [styling](https://agent.dudko.dev/docs/styling/) · [live demo](https://agent.dudko.dev/demo/) · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent-web-angular)

**Try it:** [the live demo](https://agent.dudko.dev/demo/) (the chat this state draws, with your own key) · [the app](https://agent.dudko.dev/app/) - a whole assistant built on it · [Pipeline Studio](https://agent.dudko.dev/studio/) - the pipeline editor

![A run as the ready-made chat draws it: a plan of two steps, a tool call that reads a file, an answer with a table](https://raw.githubusercontent.com/dudko-dev/agents/main/packages/agent-web-react/docs/media/chat-light.png)

What a run looks like in the ready-made chat, `<dd-agent-chat>` - this package gives you the same
state to draw your own way.

Angular bindings for [`@dudko.dev/agent-web`](https://www.npmjs.com/package/@dudko.dev/agent-web),
the in-browser LLM agent. One function, `injectAgent`: the agent's chat state as Angular
**signals**, plus its methods - run, stop, steer, consent, questions - tied to your component's
life.

It is headless: no component, no markup, no styles. You draw the chat your way. If you want the
whole chat ready-made, use [`<dd-agent-chat>`](#need-the-whole-chat) instead.

It is thin. Everything the agent does in a view - building it, folding its events into state,
consent and question queues, steering, other tabs, usage - is
[`@dudko.dev/agent-web-ui`](https://www.npmjs.com/package/@dudko.dev/agent-web-ui)'s
`createAgentController`. This package only makes its snapshot a signal and its life Angular's.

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
| **[`@dudko.dev/agent-web-angular`](https://agent.dudko.dev/docs/angular/)** (this package) | Angular: `injectAgent()`, the chat state as signals |
| [`@dudko.dev/agent-web-svelte`](https://agent.dudko.dev/docs/svelte/) | Svelte 4 and 5: `createAgent()`, the chat state as a store |
| [`@dudko.dev/agent-store-indexeddb`](https://agent.dudko.dev/docs/store-indexeddb/) | The agent's storage in a browser: chats, runs, files and settings in one IndexedDB database |
| [`@dudko.dev/agent-protocol`](https://agent.dudko.dev/docs/protocol/) | The HTTP + SSE API of an agent backend and the storage contract, with conformance runners |
| [`@dudko.dev/agent-audio-native`](https://agent.dudko.dev/docs/audio-native/) | Microphone, loudspeaker and echo cancellation for a Node or Electron host: a native module |
<!-- /family -->

## Install

```bash
npm install @dudko.dev/agent-web-angular @dudko.dev/agent-web
# and the model providers you use, e.g.
npm install @ai-sdk/google
```

- `@angular/core` **20 or newer** and `@dudko.dev/agent-web` are peers: your app's own
  copies.
- `@dudko.dev/agent-web-ui` comes with it (a regular dependency, imported, not bundled).
- **Plain ESM / CJS.** The package is a few plain functions over `@angular/core` (`inject`,
  `signal`, `computed`, `effect`, `DestroyRef`). No decorator, no `@Injectable`, no component - so
  there is nothing for the Angular compiler to do: it needs no partial compilation or linker. Any Angular build (the CLI's esbuild or webpack builder, Vite,
  Analog) imports it like any other ESM package.
- **Zone-less friendly.** The state is signals only. With `provideZonelessChangeDetection()` the
  view updates when a signal changes; with zone.js it updates as usual.

## Usage

```ts
import { Component } from '@angular/core'
import { VaultCredentialStore } from '@dudko.dev/agent-web'
import { injectAgent } from '@dudko.dev/agent-web-angular'

const credentials = new VaultCredentialStore() // keys encrypted at rest, in IndexedDB
// once, e.g. from a settings form: await credentials.setApiKey('google', key)

@Component({
  selector: 'app-assistant',
  standalone: true,
  template: `
    @for (m of agent.messages(); track m.id) {
      <p [class]="m.role">{{ m.content }}@if (m.pending) { … }</p>
    }

    @for (a of agent.pendingApprovals(); track a.id) {
      <div role="alertdialog">
        Run <code>{{ a.name }}</code>?
        <button (click)="agent.approve(a.id)">Allow</button>
        <button (click)="agent.approve(a.id, { remember: true })">Always</button>
        <button (click)="agent.deny(a.id)">Deny</button>
      </div>
    }

    @for (q of agent.pendingQuestions(); track q.id) {
      <fieldset>
        <legend>{{ q.question }}</legend>
        @for (o of q.options; track o.label) {
          <button (click)="agent.answerQuestion(q.id, { choice: [o.label] })">{{ o.label }}</button>
        }
        <button (click)="agent.answerQuestion(q.id, { declined: true })">Skip</button>
      </fieldset>
    }

    <form (submit)="send($event, box)">
      <input #box [disabled]="!agent.isReady() && !agent.isRunning()" />
      @if (agent.isRunning()) {
        <button type="button" (click)="agent.stop()">Stop</button>
      } @else {
        <button [disabled]="!agent.isReady()">Send</button>
      }
    </form>
    <small>{{ agent.status() }} · {{ agent.state().totalUsage.totalTokens }} tokens</small>
  `,
})
export class AssistantComponent {
  readonly agent = injectAgent({
    model: { providerType: 'google', model: 'gemini-3.5-flash', credentialRef: 'google' },
    credentials,
    toolApproval: { mode: 'ask-writes' }, // a tool that writes waits in pendingApprovals()
    askUser: true, // the model may ask; its questions wait in pendingQuestions()
  })

  send(event: Event, box: HTMLInputElement) {
    event.preventDefault()
    const text = box.value.trim()
    if (!text) return
    box.value = ''
    // While a run goes on, a message steers it (shown to the model at its next step);
    // otherwise it starts a new run.
    if (!this.agent.send(text)) void this.agent.run(text)
  }
}
```

## API

### `injectAgent(config, options?)`

Call it in an **injection context**: a field initializer or the constructor of a component,
directive or service, or inside `runInInjectionContext(injector, …)`. Elsewhere it throws
(`NG0203`), unless you pass `options.injector`.

- `config` - the agent's `BrowserAgentConfig` (`@dudko.dev/agent-web`), as a value **or a
  `Signal<BrowserAgentConfig>`**.
- `options` - the controller's options (`AgentControllerOptions` of
  `@dudko.dev/agent-web-ui/controller`), plus `injector`:

| Option | Default | What it does |
| --- | --- | --- |
| `injector` | the current injection context's | The injector whose life the agent shares (its `DestroyRef` and `PLATFORM_ID`). Lets you call `injectAgent` outside an injection context. |
| `autoStart` | `true` | Build the agent at once. `false`: wait for `reload()`. |
| `approvals` | `true` | Route tool-consent requests into `pendingApprovals` (when the config has no `toolApproval.onRequest` of its own). |
| `questions` | `true` | Route the model's questions (`askUser`) into `pendingQuestions` (when the config has no `onQuestion` of its own). |
| `followUp` | `true` | A message sent while the answer was being written, which the run never showed the model, is sent as the next message. |
| `watch` | `true` | Follow this conversation's run in another tab of the site (needs a shared `memory`, e.g. `IndexedDBStore`). |
| `maxEvents` | `200` | The raw event log's cap (`0`: no cap). |
| `onEvent` | - | Called for every raw agent event, after the state took it. |
| `onRunEvent` | - | The same with the run the event is of: `(event, run)`, `run` an `AgentRunInfo` (`runId`, and the `sessionId` the run writes). After `onEvent`. |
| `onRunEnd` | - | A run is over, however it ended (`(run)`), before a follow-up of it begins: where what you keep for one run is dropped. |
| `appToolGrants` | the page's | Where "always allow" for MCP Apps' tools is kept. |

### What it returns (`InjectedAgent`)

**Signals** (read-only):

| Signal | Type | |
| --- | --- | --- |
| `state` | `Signal<AgentControllerSnapshot>` | Everything: the `AgentUiState` (plan, steps, tool calls, subagents, the streamed answer, `totalUsage`, `events`, `queued`, `undelivered`, `remote`, …), `isReady`, `isRunning`, `pendingApprovals`, `pendingQuestions`, `approvalMode`, `sessionId`, `chats`, `backgroundRuns`. |
| `isReady` | `Signal<boolean>` | The agent is built and nothing runs (here, or for this conversation in another tab). |
| `isRunning` | `Signal<boolean>` | A run goes on: this tab's, or this conversation's in another tab. |
| `status` | `Signal<'idle' \| 'initializing' \| 'ready' \| 'running' \| 'error'>` | |
| `messages` | `Signal<ChatMessage[]>` | The transcript: `{ id, role, content, pending, steps?, attachments?, … }`. |
| `pendingApprovals` | `Signal<ApprovalView[]>` | Tool calls waiting for consent: `{ id, name, input, readOnly, … }`. |
| `pendingQuestions` | `Signal<PendingQuestion[]>` | The model's questions: `{ id, question, options, multiple, allowOther, expiresAt? }`. |
| `approvalMode` | `Signal<ToolApprovalMode>` | The consent policy in effect. |
| `thinking` | `Signal<ThinkingChoice>` | The thinking level the next run asks for: `'auto'` (default: nothing sent), `'off'`, `'low'`, `'medium'`, `'high'`, `'xhigh'`, `'max'` (the options `thinking` / `thinkingLevels`). |
| `thinkingLevels` | `Signal<ThinkingChoice[]>` | The levels offered, in menu order. |
| `agent` | `Signal<Agent \| undefined>` | The built agent, once ready. |

**Methods** - the controller's own functions (they keep their identity; pass them around freely):
`run(goal, { label?, images?, files?, attachments? })`, `stop()`, `stopChat(sessionId)`,
`stopAll()`, `runRefusal(of?)`, `followHiddenChats(follower)` (the four for `backgroundRuns`,
below), `send(text)` (steer the run in
flight; `false` when none), `approve(id, { remember? })`, `deny(id, reason?)`,
`answerQuestion(id, answer)` (`{ choice: [label] }`, `{ other: text }`, `{ declined: true }`),
`setApprovalMode(mode)`, `setThinking(level)` (the next run's thinking level; `false` for a level
not offered, and on the server), `setThinkingLevels(levels)` (other levels offered on the live chat
when the model or provider changes: nothing rebuilt, a level no longer offered becomes `'auto'`;
nothing on the server), `reset()`, `reload()`, `loadChat({ sessionId, messages?, totalUsage? })`,
`compact()`, `stopSubagent(id)`, `forgetSkill(name)`, `sendUndelivered()`,
`discardUndelivered()`, `sendRemote(text)`, `stopRemote()`, `approveAppToolCall(call, signal?)`,
`sampleForApp(request, approve, signal?)`. Each is documented on `AgentControllerMethods` in
[`@dudko.dev/agent-web-ui`](https://github.com/dudko-dev/agents/blob/main/packages/agent-web-ui/README.md#controller).

**Several chats at once** - with the option `backgroundRuns` (`true` or `{ maxRuns }`; off by
default) a chat goes on answering after `loadChat` shows another. `state().chats` says what goes on
in the others (`'working'`, `'waiting'`, `'unseen'`, `'failed'`); at most `maxRuns` (default 3)
chats are answered at once, and `runRefusal()` says why a run would be refused: ask before you
clear your box. `stopChat` and `stopAll` abort runs that are not on screen, and
`followHiddenChats` hands those chats to whoever saves them (the ui package's `ChatSaver`). More:
[Several chats at once](https://github.com/dudko-dev/agents/tree/main/packages/agent-web-ui#several-chats-at-once).

**`controller`** - the `AgentController` underneath (`undefined` on the server), for anything the
signals do not cover. Do not `dispose()` it yourself: the injector does.

### What is reactive, and how

- `state` is set from the controller's `subscribe`. The controller keeps the same snapshot object
  until something changes, and a signal skips a value it already holds - so `state` changes
  **exactly** when the agent's state does, never with the same value twice.
- `isReady`, `messages`, … are `computed` over `state`. Each keeps its value while its part is the
  same object: a template that reads only `messages()` is not re-checked when the mode changes.
- The write is `untracked`, so a method called inside your own `effect` or `computed` updates the
  signals (a `computed` may not write signals itself).

### A config that changes

Pass a `Signal` when the agent's config changes over time - another model, a new API key:

```ts
readonly model = signal<'gemini-3.5-flash' | 'gemini-3.5-pro'>('gemini-3.5-flash')
readonly config = computed(() => ({
  model: { providerType: 'google', model: this.model(), credentialRef: 'google' },
  credentials,
}))
readonly agent = injectAgent(this.config)
```

- A **new object** from the signal rebuilds the agent. The transcript stays.
- The **same object** never rebuilds. A `computed` gives a new object only when what it reads
  changed - keep it that way (do not build the config in a template or a getter).
- It is applied by an `effect`, so it happens when Angular runs effects (in change detection, or
  right after the signal changed when zone-less).
- A plain value is read once. To rebuild with the same config, call `reload()`.

### Lifecycle and teardown

- The controller is made at once, in `injectAgent` - in the browser. The agent starts building
  then (unless `autoStart: false`).
- When the injector is destroyed - the component goes away, or the service's injector - the
  controller is disposed: the run in flight is aborted, its consent requests are denied and its
  questions declined, the other-tab channels are closed, the timers cleared, the subscription
  dropped. The signals keep their last value; the methods do nothing from then on.
- In a service (`providedIn: 'root'`), the agent lives as long as the application.

### Server-side rendering

On the server (`PLATFORM_ID` is not `'browser'`) **no controller is made**: no agent is built, no
model is called, no IndexedDB or `BroadcastChannel` is touched. The signals hold the initial
snapshot (`status` `'idle'`, no messages) and the methods do nothing (`run` resolves `undefined`,
`send` returns `false`). In the browser the controller is made as usual.

With hydration, the browser's first value differs from the server's (`'initializing'`, not
`'idle'`). Keep markup that depends on the agent's status out of the server render, e.g. in
`@defer (on idle) { … }`, or render it the same way for both.

## The chat in 33 languages

The chat's strings, translated, come with `@dudko.dev/agent-web-ui` - one chunk per language,
loaded when asked for:

```ts
import { defaultLabels, mergeLabels, type AgentLabels } from '@dudko.dev/agent-web-ui'
import { loadAgentLabels } from '@dudko.dev/agent-web-ui/locales'

readonly labels = signal<AgentLabels>(defaultLabels)
constructor() {
  loadAgentLabels(navigator.language).then((l) => this.labels.set(mergeLabels(defaultLabels, l)))
}
// template: <button>{{ labels().send }}</button>
```

The languages and how a tag is matched:
[`@dudko.dev/agent-web-ui`'s "In your language"](https://github.com/dudko-dev/agents/blob/main/packages/agent-web-ui/README.md#in-your-language).

## Markdown

The model answers in Markdown. Never put it into `[innerHTML]`. `@dudko.dev/agent-web-ui/markdown`
parses it into a small tree that you draw as elements - raw HTML stays text, a link is only
`http(s)` or `mailto`, no picture is loaded:

```ts
import { Component, computed, input } from '@angular/core'
import { NgTemplateOutlet } from '@angular/common'
import { parseMarkdownCached } from '@dudko.dev/agent-web-ui/markdown'

@Component({
  selector: 'app-md',
  standalone: true,
  imports: [NgTemplateOutlet],
  template: `
    <ng-template #runs let-runs>
      @for (r of runs; track $index) {
        @switch (r.t) {
          @case ('text') { {{ r.v }} }
          @case ('br') { <br /> }
          @case ('code') { <code>{{ r.v }}</code> }
          @case ('strong') { <strong><ng-container *ngTemplateOutlet="runs; context: { $implicit: r.c }" /></strong> }
          @case ('em') { <em><ng-container *ngTemplateOutlet="runs; context: { $implicit: r.c }" /></em> }
          @case ('del') { <del><ng-container *ngTemplateOutlet="runs; context: { $implicit: r.c }" /></del> }
          @case ('link') { <a [href]="r.href" target="_blank" rel="noopener noreferrer"><ng-container *ngTemplateOutlet="runs; context: { $implicit: r.c }" /></a> }
          @case ('file') { <ng-container *ngTemplateOutlet="runs; context: { $implicit: r.c }" /> }
        }
      }
    </ng-template>
    @for (b of blocks(); track $index) {
      @switch (b.t) {
        @case ('p') { <p><ng-container *ngTemplateOutlet="runs; context: { $implicit: b.c }" /></p> }
        @case ('h') { <h4><ng-container *ngTemplateOutlet="runs; context: { $implicit: b.c }" /></h4> }
        @case ('code') { <pre><code>{{ b.v }}</code></pre> }
        @case ('hr') { <hr /> }
        @case ('list') {
          <ul>
            @for (i of b.items; track $index) {
              <li><ng-container *ngTemplateOutlet="runs; context: { $implicit: i.c }" /></li>
            }
          </ul>
        }
      }
    }
  `,
})
export class MarkdownComponent {
  readonly text = input.required<string>()
  readonly blocks = computed(() => parseMarkdownCached(this.text()))
}
```

Quotes, tables, nested lists and the parser for an answer still being written
(`parseMarkdownStreaming`) are in
[`@dudko.dev/agent-web-ui`'s "Markdown"](https://github.com/dudko-dev/agents/blob/main/packages/agent-web-ui/README.md#markdown).

## Pipelines: `injectPipeline`

A pipeline (the core's `createPipeline`: a graph of agents, a node's output handed along its
edges) as Angular signals - from its own entry, `@dudko.dev/agent-web-angular/pipeline`, so a chat
never carries the core's pipeline engine. It is the ui package's `createPipelineRunController`
(the same one React's `usePipeline` wraps), its snapshot as a signal, tied to the injector. The
editor is the web component `<dd-pipeline-editor>` (`@dudko.dev/agent-web-element/pipeline`,
`npm i @dudko.dev/agent-web-element`), rendered with `CUSTOM_ELEMENTS_SCHEMA`: this package adds
no component.

```ts
import { Component, CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core'
import '@dudko.dev/agent-web-element/pipeline' // defines <dd-pipeline-editor>
import { injectPipeline } from '@dudko.dev/agent-web-angular/pipeline'
import type { PipelineDefinition } from '@dudko.dev/agent-web'
import { base, tools, saved } from './pipeline-setup' // { model, credentials }, named tool sets, a definition

@Component({
  selector: 'app-pipeline',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <dd-pipeline-editor
      style="display: block; height: 600px"
      [value]="definition()"
      [controller]="pipeline.controller"
      (dd-pipeline-change)="definition.set($any($event).detail.value)"
    ></dd-pipeline-editor>
  `,
})
export class PipelineComponent {
  readonly definition = signal<PipelineDefinition>(saved)
  readonly pipeline = injectPipeline(this.definition, { base, tools })
}
```

Given the controller, the element has its run bar - the request and Run / Stop, Pause / Resume
with a note for the steps that start next ("Message to the run"), the run's status badge
(Running, Pausing, Paused before the held steps, Finished, Failed, Stopped) - the live cards (each
node's status, the edges that fired, what its agent is doing) and the results, in the design
system's styles, light and dark, down to a phone. There is nothing of the run to build yourself;
the signals and methods below are there for a view of your own around it. `dd-pipeline-change`
carries the edited definition; `dd-pipeline-select` the selection.
Its other properties (`models`, `skills`, `tools`, `mcpServers`, `labels`, `options`, `theme`,
`read-only`) are in
[its README](https://agent.dudko.dev/docs/element/#the-pipeline-editor-dd-pipeline-editor).

`injectPipeline(definition, options?)` - `definition` a value or a `Signal` (a NEW object is
checked again and the next run is built from it; the same object never); `options` the run
controller's (`PipelineRunControllerOptions`: the registries a definition's names resolve to -
`base`, `models`, `skills`, `tools`, `mcpServers`, `configure` -, or `resolveNode` / `runNode`,
`checkNode` / `checkRetries`, `onEvent`) and `injector` (to call it outside an injection
context). Keep them stable: the node agents live while they do.

| Field | What |
| --- | --- |
| `state` | `Signal<PipelineRunSnapshot>`: the reducer's `PipelineUiState` (per-node status and visits, the edges' decisions, outputs, usage, `text`, `error`) plus `paused`, `held`, `isRunning`, `validation`, `result` - what `<dd-pipeline-editor>`'s `state` takes. A new value on a change only |
| `status` | `'idle' \| 'running' \| 'done' \| 'failed' \| 'stopped'` |
| `isRunning`, `paused`, `held` | A run goes on; it is asked to hold before the next step; the nodes waiting at the pause |
| `validation` | The definition checked by the core (`ok`, `errors`, `warnings`) |
| `result` | What the last finished run returned |
| `run(input, { start }?)` | Run on a request (or from a node: `start`). Resolves with the result, or `undefined` when it could not start or a node failed (see `state().error`) |
| `stop()` | Abort the run: it ends `stoppedBy: 'aborted'` |
| `pause()` / `resume(note?)` | Hold before the next step; let it go, `note` under its request for that visit |
| `send(text, nodeId?)` | A message to the steps at work (or one node's); `false` when none took it |
| `reset()` | Forget the last run |
| `controller` | The `PipelineRunController` underneath (`undefined` on the server) - what `<dd-pipeline-editor>`'s `controller` takes |

The same rules as `injectAgent`: destroying the injector (the component) disposes it - the run
aborted, the node agents closed; off the browser no controller is made (the initial snapshot,
methods that do nothing). Needs the core 1.0.1 or later (`createPipelineControl`, `checkNode`). More on
pipelines: [the pipeline docs](https://agent.dudko.dev/docs/react/pipeline/).

## Need the whole chat?

Use [`@dudko.dev/agent-web-element`](https://www.npmjs.com/package/@dudko.dev/agent-web-element):
the complete chat (transcript, Markdown, tool calls, consent, questions, saved chats, workspace,
MCP Apps, voice, 33 languages) as one standard web component. Angular renders it with
`CUSTOM_ELEMENTS_SCHEMA`:

```ts
import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core'
import '@dudko.dev/agent-web-element'
import { config } from './agent'

@Component({
  selector: 'app-help',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `<dd-agent-chat [config]="config" lang="fr" (dd-agent-run-end)="onEnd($event)"></dd-agent-chat>`,
})
export class HelpComponent {
  config = config
  onEnd(e: Event) {
    console.log((e as CustomEvent).detail.result?.final)
  }
}
```

Its parts, look, words and agent are properties and attributes of the element:
[its reference](https://agent.dudko.dev/docs/element/#properties).

<!-- chat-configurator: angular -->

**Presets.** Seven complete looks - Graphite, Paper, Liquid glass, Frost, Terminal, High contrast,
Orchid - each a theme, a skin and a block of `--awr-*` tokens to copy: see
[Presets](https://agent.dudko.dev/docs/styling/#presets) (and Design → Presets in the configurator).

### Saved chats in your router's address

`injectAgent` is the agent; saved chats (and so which one is open) are `<dd-agent-chat>`'s. To keep
the open chat in your address, bind the element - opt-in, it never changes the address itself:
`chat` names the chat to open (one not saved in this browser is said in words, nothing created),
`dd-agent-chat-change` (`{ chatId, cause }`) tells you which is shown. With the router, the
fragment (`#chat=<id>`: not sent to your server, not in its logs):

```ts
template: `<dd-agent-chat [config]="config" [chat]="chatId()" (dd-agent-chat-change)="moved($event)"></dd-agent-chat>`,
// …
chatId = toSignal(inject(ActivatedRoute).fragment.pipe(map((f) => chatIdOfFragment(f ?? ''))))
moved(e: CustomEvent<{ chatId?: string; cause: string }>) {
  const fragment = chatFragment(e.detail.chatId).slice(1) || undefined
  this.router.navigate([], { fragment, replaceUrl: !['pick', 'new'].includes(e.detail.cause) })
}
```

(`chatIdOfFragment` / `chatFragment` from `@dudko.dev/agent-web-element`.) What a link opens, and
what to keep out of an address with `backend`: [Link a conversation to your page's address](https://agent.dudko.dev/docs/element/#link-a-conversation-to-your-pages-address).

## What it does not do

- No components, no markup, no CSS. (`<dd-agent-chat>` and `<dd-pipeline-editor>` have them.) Motion is the stylesheet's: soft by default; `motion="reduced" | "none"` on `<dd-agent-chat>`, or `data-awr-motion` on your own `.awr-chat` root with the ui package's `styles.css` (its README, "Motion"). Skins too: `skin="glass"` (or one of your own) on `<dd-agent-chat>`, switched at run time by setting the attribute or the `skin` property, or `data-awr-skin` on your own root (its README, "Skins"). Presets too: `<dd-agent-chat preset="paper" />` - a whole look (tokens, theme, skin) in one attribute, with your own `theme`, `skin` and `--awr-*` over it ([Presets](https://agent.dudko.dev/docs/styling/#presets)).
- No logic of its own. Whatever the agent does in a view is the controller's, in
  `@dudko.dev/agent-web-ui`; a fix there reaches React, the web component and this package alike.
- No `Observable`s. Need one? `toObservable(agent.state)` from `@angular/core/rxjs-interop`.

## License

MIT © [Siarhei Dudko](https://dudko.dev)
