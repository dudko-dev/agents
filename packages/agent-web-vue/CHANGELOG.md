# Unreleased

### :tada: Enhancements
- `useAgent` has `setChatLanguage` and `getChatLanguage`: a chat's own language, as `@dudko.dev/agent-web-ui` keeps it (on its next version)

# 1.10.2 / 2027-01-01

### :bug: Fixes
- Built over `@dudko.dev/agent-web-ui` 1.19.0 and `@dudko.dev/agent-web-react` 1.17.0: the card of a voice conversation keeps the line breaks of code and text, and a voice mode that is refused the microphone can show the way to it (`microphoneHelp`).

# 1.10.1 / 2027-01-01

### :bug: Fixes
- Built over `@dudko.dev/agent-web-ui` 1.18.0 and `@dudko.dev/agent-web-react` 1.16.0: the dialog a voice mode starts with opens with nothing ringed, a voice spoken over dies away, and voice turn by turn closes the microphone while an answer is read

# 1.10.0 / 2026-12-31

### :tada: Enhancements
- The controller underneath also has `markHeard(messageId, offset)` of `@dudko.dev/agent-web-ui`: where a reading aloud of an answer stopped, its text left whole

# 1.9.0 / 2026-12-31

### :tada: Enhancements
- **The controller underneath is exposed:** `useAgent` returns `controller` (a ref), for what the methods do not cover - a voice conversation's `askAboutWrites`, `record`, `showSpoken` and `decide`; the types `AgentController` and `ChatExchange` are exported
- **Several chats answered at once:** `useAgent` takes `backgroundRuns` and has `runRefusal`, `stopChat`, `stopAll` and `followHiddenChats`; the types `RunRefusal`, `ChatActivity`, `HiddenChatFollower`, `ChatView`, `RunGoalOptions` and `AgentControllerMethods` are exported (on the next `@dudko.dev/agent-web-ui`)
- `useAgent` takes `onRunEvent(event, run)` (each event with the run it is of) and `onRunEnd(run)` (a run is over, however it ended), for what a page keeps per run; the type `AgentRunInfo` is exported (on the next `@dudko.dev/agent-web-ui`)

# 1.8.3 / 2026-12-27

### :tada: Enhancements
- On `@dudko.dev/agent-web-ui` 1.15.0: the label `blockedText`, for a page that draws the steps itself

# 1.8.2 / 2026-12-25

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.14.0: an attached file keeps its name in any script; `sendUndelivered` gives the promise of the run it starts

# 1.8.1 / 2026-12-25

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.13.0: a run stopped by `loadChat` or `reset` no longer writes into the chat switched to; a session a gateway forgot under a turn no longer leaves the chat running for good

# 1.8.0 / 2026-12-25

### :tada: Enhancements
- `useAgent`: `forgetSession(sessionId, { stillGone })` clears the agent's memory of one conversation, open or not - a deleted chat; the type `ForgetSessionOptions` is exported (on `@dudko.dev/agent-web-ui` 1.12.0)

# 1.7.1 / 2026-12-18

### :memo: Documentation
- README: a picture of the package at work, links to the live demo, the apps and the docs pages on agent.dudko.dev.

# 1.7.0 / 2026-12-10

### :tada: Enhancements
- `setThinkingLevels` (on `@dudko.dev/agent-web-ui` 1.11.0) (#437)

# 1.6.0 / 2026-12-10

### :tada: Enhancements
- `useAgent`: `thinking` and `thinkingLevels` refs and `setThinking` (on `@dudko.dev/agent-web-ui` 1.10.0) (#432)

# 1.5.2 / 2026-12-10

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.9.2: a sent message no longer vanishes and comes back when its turn starts on a server (#422)

# 1.5.1 / 2026-12-09

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.9.1: muted text at 4.5:1 contrast in the light theme (#401)

# 1.5.0 / 2026-12-09

### :tada: Enhancements
- README: bind a saved chat to your router through `<dd-agent-chat>`'s `chat` / `dd-agent-chat-change` (#398)

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.9.0: a new chat's id is a UUID, existing ids kept; the chats list ordered by its records' times (#391)

# 1.4.2 / 2026-12-09

### :tada: Enhancements
- On `@dudko.dev/agent-web-ui` 1.8.0: slash commands with examples, the orchestrator graph's visits and translated agent words (#386, #389)

# 1.4.1 / 2026-12-09

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.7.1: a chat on a server steers the running turn, answers the assistant's questions, shows one card per approval and checks the protocol version (#381)

# 1.4.0 / 2026-12-08

### :tada: Enhancements
- On `@dudko.dev/agent-web-ui` 1.4.0: new styling tokens (`--awr-icon`, `--awr-card-bg`, `--awr-composer-bg`, `--awr-user-bg`, radii, font size, shadow) and translucent glass parts (#349, #350)

# 1.3.0 / 2026-12-07

### :tada: Enhancements
- Depends on `@dudko.dev/agent-web-ui` 1.3.0: the `--awr-density` token (the chat's paddings and gaps, `1` by default) (#347)

# 1.2.0 / 2026-12-06

### :tada: Enhancements
- On ui 1.2.0: the Orchestrator mode - `run(goal, { mode })`, and the run's graph of agents in the state (`state.value.graph`, `state.value.messages[].graph`); peer `@dudko.dev/agent-web` `>=1.2.0` (was `>=1.0.1`)

# 1.1.0 / 2026-12-06

### :tada: Enhancements
- `./pipeline`: `usePipeline` (the ui package's run controller as refs, `.controller` for `<dd-pipeline-editor>`), `providePipeline` / `injectPipeline`; re-exports `createInitialPipelineRunSnapshot`, `pipelineNodeView` and the controller's types (#282)
- On ui 1.1.0; peer `@dudko.dev/agent-web` `>=1.0.1` (was `>=0.0.60`)

# 1.0.0 / 2026-12-04

### :tada: Enhancements
- The first stable version: the public API as it was, from here under semantic versioning
- On ui 1.0.0: a run without a planner (the core's `planning: false`, `@dudko.dev/agent-web` 1.0.0) shows its one step and no plan thought

# 0.0.5 / 2026-12-01

### :tada: Enhancements
- README: `skin` (`glass`) through the element (#247)
- On ui 0.0.11

# 0.0.4 / 2026-12-01

### :tada: Enhancements
- README: `data-awr-motion` on your `.awr-chat` root for the chat's motion (#237)
- On ui 0.0.10

# 0.0.3 / 2026-12-01

### :tada: Enhancements
- Page context: `send(text, { context })`, `previewPageContext`, `pageContextCollector` from the ui package's controller (#222)
- Depends on `@dudko.dev/agent-web-ui` 0.0.7

# 0.0.2 / 2026-11-30

### :tada: Enhancements
- No source maps in the package (#199). Depends on `@dudko.dev/agent-web-ui` 0.0.3
- Docs: the README introduces the whole family - a table of the eight packages with their pages on agent.dudko.dev - and its header links this package's docs page (#200). The core's vault is `VaultCredentialStore` (the README named a class that does not exist)

# 0.0.1 / 2026-11-30

### :tada: Enhancements
- `useAgent(config, options?)`: the in-browser agent as Vue 3 state - `@dudko.dev/agent-web-ui`'s controller (`createAgentController`) and Vue's reactivity, nothing else. The snapshot as a read-only `shallowRef` (`state`, a new frozen object on every change and no update without one), computed refs (`status`, `isReady`, `isRunning`, `messages`, `pendingApprovals`, `pendingQuestions`, `approvalMode`), the built `agent`, and the controller's methods as stable functions (`run`, `stop`, `send`, `approve`, `deny`, `answerQuestion`, `setApprovalMode`, `reset`, `reload`, `loadChat`, …)
- `config` and `options` as a value, a `Ref` or a getter: a NEW config object builds a new agent (the transcript stays), the same object never does; new options are handed over live. The config reaches the core raw (`toRaw`)
- Lifecycle: created in `onBeforeMount` in a component (never on the server: the initial snapshot is rendered there) and at once in an `effectScope` where there is a `window`; disposed in `onScopeDispose` (unmount, `scope.stop()`) - the run aborted, its requests answered, the other-tab channels closed. Calls made before it exists (`loadChat`, `reset`, `reload`, `setApprovalMode`, `discardUndelivered`) wait for it, in order. Outside a setup or a scope it throws
- `provideAgent` / `injectAgent` (and `AGENT_KEY`): one agent for a component subtree
- Headless: no components, no CSS; the whole chat for Vue is `<dd-agent-chat>` (`@dudko.dev/agent-web-element`). `vue` (>= 3.4) and `@dudko.dev/agent-web` are peers, `@dudko.dev/agent-web-ui` a dependency - none of them bundled
