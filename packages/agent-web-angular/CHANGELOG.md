# Unreleased

### :tada: Enhancements
- `injectAgent` has `setChatLanguage` and `getChatLanguage`: a chat's own language, as `@dudko.dev/agent-web-ui` keeps it (on its next version)

# 1.9.2 / 2027-01-01

### :bug: Fixes
- Built over `@dudko.dev/agent-web-ui` 1.19.0 and `@dudko.dev/agent-web-react` 1.17.0: the card of a voice conversation keeps the line breaks of code and text, and a voice mode that is refused the microphone can show the way to it (`microphoneHelp`).

# 1.9.1 / 2027-01-01

### :bug: Fixes
- Built over `@dudko.dev/agent-web-ui` 1.18.0 and `@dudko.dev/agent-web-react` 1.16.0: the dialog a voice mode starts with opens with nothing ringed, a voice spoken over dies away, and voice turn by turn closes the microphone while an answer is read

# 1.9.0 / 2026-12-31

### :tada: Enhancements
- **Several chats answered at once:** `injectAgent` takes `backgroundRuns` and has `runRefusal`, `stopChat`, `stopAll` and `followHiddenChats`; the types `RunRefusal`, `ChatActivity`, `HiddenChatFollower`, `ChatView`, `RunGoalOptions` and `AgentControllerMethods` are exported (on the next `@dudko.dev/agent-web-ui`)
- `injectAgent` takes `onRunEvent(event, run)` (each event with the run it is of) and `onRunEnd(run)` (a run is over, however it ended), for what a page keeps per run; the type `AgentRunInfo` is exported (on the next `@dudko.dev/agent-web-ui`)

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
- `injectAgent`: `forgetSession(sessionId, { stillGone })` clears the agent's memory of one conversation, open or not - a deleted chat; the type `ForgetSessionOptions` is exported (on `@dudko.dev/agent-web-ui` 1.12.0)

# 1.7.1 / 2026-12-18

### :memo: Documentation
- README: a picture of the package at work, links to the live demo, the apps and the docs pages on agent.dudko.dev.

# 1.7.0 / 2026-12-10

### :tada: Enhancements
- `setThinkingLevels` (on `@dudko.dev/agent-web-ui` 1.11.0) (#437)

# 1.6.0 / 2026-12-10

### :tada: Enhancements
- `injectAgent`: `thinking` and `thinkingLevels` signals and `setThinking` (on `@dudko.dev/agent-web-ui` 1.10.0) (#432)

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

# 1.3.1 / 2026-12-07

### :tada: Enhancements
- Depends on `@dudko.dev/agent-web-ui` 1.3.0: the `--awr-density` token (the chat's paddings and gaps, `1` by default) (#347)

# 1.3.0 / 2026-12-07

### :bug: Fixes
- **Angular 20 is now the minimum:** peer `@angular/core` `>=20` (was `>=17`). Angular 17-19 have unpatched XSS advisories in `@angular/core` (GHSA-jrmj-c5cx-3cw6, GHSA-prjf-86w9-mfqv, GHSA-g93w-mfhg-p222, GHSA-rgjc-h3x7-9mwg, GHSA-692r-grfm-v8x7, GHSA-f3m7-gqxr-g87x, GHSA-jj27-h5hq-8x99, GHSA-hh8m-fm6v-7cvg): none of them is fixed for 19.2.25 or older. Each one is fixed on 20, so use Angular 20.3.28 or newer. The tests run on Angular 20 (20.3.36) and the newest Angular (#344). The API is unchanged. An app still on Angular 17-19 can stay on 1.2.0, but should upgrade Angular.

# 1.2.0 / 2026-12-06

### :tada: Enhancements
- On ui 1.2.0: the Orchestrator mode - `run(goal, { mode })`, and the run's graph of agents in the state (`state().graph`, `messages()[].graph`); peer `@dudko.dev/agent-web` `>=1.2.0` (was `>=1.0.1`)

# 1.1.0 / 2026-12-06

### :tada: Enhancements
- `./pipeline`: `injectPipeline` - the ui package's run controller with its snapshot as signals, disposed with the injector; re-exports `pipelineNodeView` and the controller's types (#282)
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
- Docs: the README introduces the whole family - a table of the eight packages with their pages on agent.dudko.dev - and its header links this package's docs page (#200)

# 0.0.1 / 2026-11-30

### :tada: Enhancements
- First release: Angular bindings for `@dudko.dev/agent-web`, the in-browser agent. `injectAgent(config, options?)` - `@dudko.dev/agent-web-ui`'s `createAgentController` with its snapshot as a read-only `Signal` (`state`) and `computed` signals over it (`isReady`, `isRunning`, `status`, `messages`, `pendingApprovals`, `pendingQuestions`, `approvalMode`, `agent`), plus the controller's methods (`run`, `stop`, `send`, `approve`, `deny`, `answerQuestion`, `setApprovalMode`, `reset`, `reload`, `loadChat`, `compact`, …) and the controller itself. Called in an injection context (or with `options.injector`); the controller is disposed when that injector is destroyed. `config` may be a `Signal`: a new object rebuilds the agent (the transcript kept), the same object never does. No controller on the server (`PLATFORM_ID`). Plain functions over `@angular/core` - no decorators, no ng-packagr, plain ESM + CJS; zone-less friendly. Peers: `@angular/core` `>=17` (tested on 17 and 22), `@dudko.dev/agent-web` `>=0.0.46`
