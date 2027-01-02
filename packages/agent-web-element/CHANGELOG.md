# Unreleased

### :tada: Enhancements
- `<dd-agent-chat>` takes a `voice` property: `{ turns, conversation }` - voice turn by turn and a conversation by voice, the React package's `useVoiceTurns` / `useVoiceChat` on the chat's own controller, each with a `create` of the page's that makes the mode (`createVoiceTurns` / `createVoiceChat` of `@dudko.dev/agent-web-ui/voice-session`) on the page's microphone, speech to text and voice. Works with `backend` too. Its code is a chunk loaded when the property is first set: a page without it loads none of it. In the browser build React moved into a chunk the entry and that chunk share.

# 1.15.2 / 2027-01-01

### :bug: Fixes
- Built over `@dudko.dev/agent-web-ui` 1.19.0 and `@dudko.dev/agent-web-react` 1.17.0: the card of a voice conversation keeps the line breaks of code and text, and a voice mode that is refused the microphone can show the way to it (`microphoneHelp`).

# 1.15.1 / 2027-01-01

### :bug: Fixes
- Built over `@dudko.dev/agent-web-ui` 1.18.0 and `@dudko.dev/agent-web-react` 1.16.0: the dialog a voice mode starts with opens with nothing ringed, a voice spoken over dies away, and voice turn by turn closes the microphone while an answer is read

# 1.15.0 / 2026-12-31

### :boom: Changes
- `composer.voiceMessage` is gone, as in `@dudko.dev/agent-web-react`: the composer no longer records a voice message

# 1.14.0 / 2026-12-31

### :tada: Enhancements
- The `options` take `showFilesPanel`, `showChatNotHere`, `hostSettings` and `showHostChanges` of the React chat: a page can hide the Files panel or the note about a chat that is not here, and show each change the assistant made to the page's app with "Undo"
- **Several chats answered at once:** the property `backgroundRuns` and the attribute `background-runs` (off by default), the methods `stopAll`, `stopChat` and `runRefusal`, and the `options` `showChatActivity`, `showCardChat`, `showStopAll`, `showRunRefusal`, `confirmDeleteAnswering`. A run a limit refuses sends no `dd-agent-message`, and `dd-agent-run-end` is told once for each run, also of a chat that is not shown (on the next `@dudko.dev/agent-web-react` and `@dudko.dev/agent-web-ui`)
- `agentOptions` takes `onRunEvent(event, run)` and `onRunEnd(run, outcome)` of an agent in the page (on the next `@dudko.dev/agent-web-react` and `@dudko.dev/agent-web-ui`)
- `dd-agent-approval-requested` carries `siteWrite` for a change to a site with access set up, and the chat draws its card (on the next `@dudko.dev/agent-web-react` and `@dudko.dev/agent-web-ui`)
- `dd-agent-approval-requested` carries `site` for a site the assistant asks to read (the core's `egress.ask`), the element takes `showSiteNote`, and the chat draws its card (on the next `@dudko.dev/agent-web-react` and `@dudko.dev/agent-web-ui`)

### :zap: Performance
- **About 50 KB less to load:** the stylesheet inside the element no longer carries its comments

### :bug: Fixes
- **A low chat keeps the header and Send on the screen** (a phone on its side, a keyboard up, a small box on a page); the model's chip keeps its name; file names deep in folders stay readable; messages read in their own direction (the chat of `@dudko.dev/agent-web-react` and `@dudko.dev/agent-web-ui`)

# 1.13.0 / 2026-12-27

### :tada: Enhancements
- **A blocked step can be said in your words**: set `blockedText(summary)` in the element's `labels`, and it is drawn in place of the step's summary, which may be the raw error of the model's call (`@dudko.dev/agent-web-react` 1.13.0, `@dudko.dev/agent-web-ui` 1.15.0)

# 1.12.0 / 2026-12-25

### :bug: Fixes
- **An MCP app whose server connects after the chat is drawn is shown by itself**, for example after a reload of the page (`@dudko.dev/agent-web-react` 1.12.0)
- **The line under an answer ("in 12k · out 456") is in the chat's language**, not always in English
- **An attached file keeps its name in any script**; letters other than Latin became `_` (`@dudko.dev/agent-web-ui` 1.14.0)
- `/think` with a level the model does not have keeps the text and says which levels there are
- Esc closes "Agents of this run" while the focus is on its button

# 1.11.1 / 2026-12-25

### :bug: Fixes
- **A long chat no longer slows the streamed answer down**: only the message being written is drawn again (`@dudko.dev/agent-web-react` 1.11.1)
- **Markdown**: a nested list no longer loses lines, and parsing time grows with the length of the text (`@dudko.dev/agent-web-ui` 1.13.0)
- A run stopped by a change of chat no longer writes into the chat switched to; a session a gateway forgot under a turn no longer leaves the chat running for good

# 1.11.0 / 2026-12-25

### :tada: Enhancements
- **The chat is saved while it is answered**: the message as it is sent, at once what is sent or asked while the run works, finished steps at least 3 s apart; after a reload the turn is shown as interrupted and a message that had not reached the model is offered to send again
- **A chat that could not be saved is said**: a line above the message box with the reason, a copy of the text and "Try again" or "Reload" (`showUnsaved`, default true)
- The `history` property takes any `ChatRecordStore` (a store of the host's own), not only a `ChatHistoryStore`; the default is unchanged. `ChatRecordStore` is exported from the element

### :bug: Fixes
- **A send made while the agent was starting no longer goes with something else.** Editing or clearing the text, adding or removing a file, or going to another chat or a new one after the press takes the press back (before, whatever the box held when the agent was ready was sent). A send made while the saved chat is still being read at the start waits for it and goes into it (with a ready agent it began a new chat)
- **`/new` starts a new chat where chats are saved** (`history`): the chat left stays in the list, with the agent's memory of it. Before, it cleared the view and the memory but left the saved chat behind. The `composer` options take `onNewChat` / `newChatDisabled`; `reset()` does what it did and starts no new saved chat
- **Deleting a chat now clears the agent's memory of it** (before, only the saved chat was deleted); a memory that could not be cleared is said
- **A save no longer removes another window's turn when their clocks read the same, or one was set back**
- The Files panel says when a file could not be deleted

# 1.10.1 / 2026-12-18

### :memo: Documentation
- README: a picture of the package at work, links to the live demo, the apps and the docs pages on agent.dudko.dev.

# 1.10.0 / 2026-12-10

### :tada: Enhancements
- Setting `thinkingLevels` / `thinking-levels` on a live element applies at once - no remount, the draft kept - in local and `backend` mode (#437)

# 1.9.0 / 2026-12-10

### :tada: Enhancements
- Thinking levels: `thinking` / `thinkingLevels` properties and `thinking` / `thinking-levels` attributes, `options.showThinking` (off by default), the `dd-agent-thinking-change` event - local and `backend` mode (#432)

# 1.8.3 / 2026-12-10

### :bug: Fixes
- The chat inside is `@dudko.dev/agent-web-react` 1.8.3: on a page that opened on a kept session (`session-storage`), New chat and the first message no longer show the empty state until the answer (#425)

# 1.8.2 / 2026-12-10

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.9.2: a sent message no longer vanishes and comes back when its turn starts on a server (#422)

# 1.8.1 / 2026-12-09

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.9.1: muted text at 4.5:1 contrast in the light theme (#401)

# 1.8.0 / 2026-12-09

### :tada: Enhancements
- The `chat` attribute / property and the `dd-agent-chat-change` event (`{ chatId, cause }`): bind a saved chat to the page's address - the recipe recommends `#chat=<id>` (#398)

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.9.0: a new chat's id is a UUID, existing ids kept; the chats list ordered by its records' times (#391)

# 1.7.0 / 2026-12-09

### :tada: Enhancements
- The chat inside is `@dudko.dev/agent-web-react` 1.7.0: commands that need text with examples, an orchestrator run's agents and visits inspectable; on `@dudko.dev/agent-web-ui` 1.8.0 (#386, #389)

# 1.6.1 / 2026-12-09

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.7.1: a chat on a server steers the running turn, answers the assistant's questions, shows one card per approval and checks the protocol version (#381)

# 1.6.0 / 2026-12-08

### :tada: Enhancements
- The chat inside is `@dudko.dev/agent-web-react` 1.6.0: a run's decisions shown on the turn; on `@dudko.dev/agent-web-ui` 1.7.0 (#365)

# 1.5.0 / 2026-12-08

### :tada: Enhancements
- `<dd-agent-chat preset="paper">` (attribute and `preset` property, live in shadow and light DOM): a preset as the chat's base look; explicit `theme` / `skin` and the page's `--awr-*` win over it; on `@dudko.dev/agent-web-ui` 1.6.0 (#354)

# 1.4.0 / 2026-12-08

### :bug: Fixes
- Changing `lang` keeps the chat that is drawn and swaps its words when the language arrives, instead of drawing nothing and losing the agent's run and conversation (#349)
- On `@dudko.dev/agent-web-ui` 1.4.0: the new tokens and the glass fixes (#349, #350)

# 1.3.0 / 2026-12-07

### :tada: Enhancements
- Depends on `@dudko.dev/agent-web-ui` 1.3.0: the `--awr-density` token (the chat's paddings and gaps, `1` by default); the bundled chat takes it too (#347)

# 1.2.0 / 2026-12-06

### :tada: Enhancements
- `<dd-device-models>`: the `images` group (#298)
- The bundled chat is `@dudko.dev/agent-web-react` 1.2.0's; on ui 1.2.0 (the Orchestrator mode's graph in the state: `ChatMessage.graph`); peer `@dudko.dev/agent-web` `>=1.2.0` (was `>=1.0.1`)

# 1.1.0 / 2026-12-06

### :tada: Enhancements
- `<dd-device-models>` (`./device-models`, its own browser build `./browser/device-models`): the React package's "Models on this device" as a web component; the page keeps the engines and downloads only from the consent's confirm (#284, #287)
- `<dd-pipeline-editor>` takes `state` (a run's `PipelineUiState`, drawn on the cards) and `controller` (a ui `PipelineRunController` or a Svelte `createPipeline` store): its run bar - Run, Pause, Resume with a note, Stop - and results drive and show the run (#282)
- The bundled chat is `@dudko.dev/agent-web-react` 1.1.0's: a saved chat stays at its end while its pictures load (#286), no Send spinner while the agent starts (#279); on ui 1.1.0; peer `@dudko.dev/agent-web` `>=1.0.1` (was `>=0.0.60`)

# 1.0.0 / 2026-12-04

### :tada: Enhancements
- The first stable version: the public API as it was, from here under semantic versioning
- The bundled chat is `@dudko.dev/agent-web-react` 1.0.0's; on ui 1.0.0: a run without a planner (the core's `planning: false`, `@dudko.dev/agent-web` 1.0.0) shows its one step and no plan thought

# 0.0.12 / 2026-12-02

### :tada: Enhancements
- `<dd-pipeline-editor>` (`./pipeline`, its own browser build `dist/browser/pipeline-editor.js`): the React package's pipeline editor as a web component in a shadow root, tokens on the host, `dd-pipeline-change` / `dd-pipeline-select` (`null` when a selection is cleared) events
- The bundled chat is `@dudko.dev/agent-web-react` 0.0.55's; peer `@dudko.dev/agent-web` `>=0.0.60`; on ui 0.0.12

# 0.0.11 / 2026-12-01

### :tada: Enhancements
- `skin` attribute / property on `<dd-agent-chat>`; in a shadow root a skin's tokens reach the host through custom states (#247)
- The sheet's token-rule scan and `cssIdent` are linear; the selector escape covers `\\` (#247, #249)
- The bundled chat is `@dudko.dev/agent-web-react` 0.0.54's; on ui 0.0.11

# 0.0.10 / 2026-12-01

### :tada: Enhancements
- `motion` attribute / property on `<dd-agent-chat>` (the property wins); in a shadow root the motion modes live on the host (#237)
- The sheet is scanned by `indexOf`, never a backtracking pattern (linear on hostile CSS) (#237)
- On ui 0.0.10

# 0.0.9 / 2026-12-01

### :tada: Enhancements
- The bundled chat is `@dudko.dev/agent-web-react` 0.0.52's (the approval summary, the step position, the composer's file-read fix, the chat history's own session id); depends on `@dudko.dev/agent-web-ui` 0.0.9

# 0.0.8 / 2026-12-01

### :tada: Enhancements
- `pageContext` (property) and `page-context` (attribute: the collectors by name): the ui package's collectors, the "Sharing" chip (#222)
- `backendFetch` (property): the `fetch` used to reach the gateway; with `lang="en"` (or `en-*`) the element drew nothing - fixed (#221)
- The bundled chat is `@dudko.dev/agent-web-react` 0.0.51's; depends on `@dudko.dev/agent-web-ui` 0.0.7

# 0.0.7 / 2026-12-01

### :tada: Enhancements
- `dd-agent-tool-result` (`{ tool, callId, ok, output, live }`): a tool call of the agent ended - so a page can act on what its visitor's own message caused (the site's support chat opens the page the bot named), once, and not again on a reload or for another tab's turn (#218)
- The bundled chat is `@dudko.dev/agent-web-react` 0.0.50's; depends on `@dudko.dev/agent-web-ui` 0.0.6

# 0.0.6 / 2026-11-30

### :tada: Enhancements
- With `backend` the page fetches nothing of the core: the core is external without side effects in both builds, so no static import of it is left (a bundler leaves the AI SDK and zod out; the browser build never asks the import map for it). The site's support chat went from 1.35 MB (399 KB gzip) to 620 KB (182 KB gzip) on its first open (#214)
- The bundled chat is `@dudko.dev/agent-web-react` 0.0.49's; depends on `@dudko.dev/agent-web-ui` 0.0.5

# 0.0.5 / 2026-11-30

### :tada: Enhancements
- `session-persist` / `sessionPersist`: where a remote chat keeps its session's id - `tab` (sessionStorage, the default, as before) or `browser` (localStorage): one conversation in every tab of the site, followed across open tabs without a reload (a new chat in one is seen in the others) (#211)
- The bundled chat is `@dudko.dev/agent-web-react` 0.0.48's; depends on `@dudko.dev/agent-web-ui` 0.0.4

# 0.0.4 / 2026-11-30

### :tada: Enhancements
- The chat with an agent on a server: `backend`, `backendHeaders`, `backendCredentials`, `session`, `session-storage`; the `dd-agent-session` event (#205)
- `text-only`: no attachments, paste or drop of files, dictation or voice message (#205)
- `link-hosts` / `linkHosts`: links in answers only to these hosts, others shown as text (#206)
- `composer.showCommands`: hide the "/" commands button (#207)
- The bundled chat is `@dudko.dev/agent-web-react` 0.0.48's; depends on `@dudko.dev/agent-web-ui` 0.0.4

# 0.0.3 / 2026-11-30

### :tada: Enhancements
- No source maps in the npm build or in `dist/browser`: 7.6 MB -> 2.4 MB unpacked (#199). The bundled chat is `@dudko.dev/agent-web-react` 0.0.47's (no change of code); depends on `@dudko.dev/agent-web-ui` 0.0.3
- Docs: the README introduces the whole family - a table of the eight packages with their pages on agent.dudko.dev - and its header links this package's docs page (#200). `agentOptions` lists `followUp`, `options` lists `stoppableSubagents` and `activityOpen`; `dist/browser/agent-web-element.js` measured for this version: 594 KiB minified, 176 KiB gzip

# 0.0.2 / 2026-11-30

### :bug: Bug Fixes
- The npm build of 0.0.1 could not be loaded by a bundler: the bundled chat imports `notReadyIntent`, `notReadyReason` and `waitingSendStep` from `@dudko.dev/agent-web-ui`, and 0.0.1 pinned `@dudko.dev/agent-web-ui@0.0.1`, which does not have them. 0.0.2 pins `@dudko.dev/agent-web-ui@0.0.2`. The browser build (`dist/browser/`) was not affected. The release plan now holds a package back when a dependency's source changed since the version it pins (#196)

### :tada: Enhancements
- The chat in an open shadow root by default: the chat's stylesheet and the element's rules adopted by the shadow root; nothing of the page's CSS reaches in - tag, class and id rules and `!important` alike - and nothing of the chat's reaches out. The theme tokens are the host's: `dd-agent-chat { --awr-accent: … }` reaches every part; the `theme` property, the `theme` / `data-awr-theme` attributes and the device's scheme set them (custom states `:state(light|dark)` where the browser has them). Slots are real `<slot>`s: the page's nodes stay the element's children. Give the element `display: block` on a page whose reset makes everything inline (#192)
- The light DOM on request: `<dd-agent-chat light-dom>` for one element (read when it is first connected), `defineAgentChat(tag, { shadow: false })` for a tag - the scoped CSS of 0.0.1, for a page that styles the chat's parts with its own selectors (#192)
- The bundled chat is `@dudko.dev/agent-web-react` 0.0.46's: `useAgent` on the ui package's controller, and the StrictMode fix for questions (#191)
- `dist/browser/agent-web-element.js`: 592 KiB minified, 175 KiB gzip (#192)

# 0.0.1 / 2026-11-30

### :tada: Enhancements
- `<dd-agent-chat>`: the chat of `@dudko.dev/agent-web-react` as a standard web component, for a page on Vue, Angular, Svelte, Solid, Astro or plain HTML. It mounts the React package's `<AgentProvider>` and `<AgentChat>` in a custom element - no second chat. React, react-dom and the React package are inside it; the core `@dudko.dev/agent-web` is a peer (the page picks its version and providers), `@dudko.dev/agent-web-ui` a dependency
- Properties: `config` (the core's `createAgent` config; a NEW object builds a new agent, nothing else does), `agentOptions`, `labels`, `lang` (33 languages, loaded on demand, nothing drawn before they are), `theme`, `chatTitle`, `placeholder`, `markdown` (on by default), `emptyState`, `history` (saved chats on by default), `files`, `composer`, `options` (the data props of `<AgentChat>` only - `CHAT_OPTION_KEYS` / `COMPOSER_OPTION_KEYS`; render props, `components` and the like are not taken, with a warning), `renderToolCard` (a DOM node, or a string drawn as text). Read-only `agent`, `status`; methods `run`, `stop`, `reset`
- Attributes: `chat-title` (and `title`), `lang`, `theme` / `data-awr-theme`, `placeholder`, `markdown="off"`
- Slots: `empty`, `header`, `header-start`, `header-end`, `before-messages`, `after-messages`, `footer-start`, `sidebar` - the page's own nodes moved into the chat, and back when it is removed
- Events (bubbling, composed): `dd-agent-ready`, `dd-agent-message`, `dd-agent-run-start`, `dd-agent-run-end` (with the core's `RunResult`), `dd-agent-error` (phase `build` for a config the agent cannot be built from), `dd-agent-approval-requested`, `dd-agent-event` (every core event); `AGENT_EVENTS`
- Light DOM with scoped CSS (Shadow DOM broke the composer's menus and the arming of MCP Apps' consent buttons - the README says how): the chat's stylesheet and the element's rules are adopted by the document once; nothing of them styles the page, and a page's tag rules (`* { all: revert }`, `button { … }`, `svg { … }`) do not reach into the chat - its icons included. `defineAgentChat(tag, { styles: false })` leaves the styles to the page
- `@dudko.dev/agent-web-element` defines `dd-agent-chat`; `@dudko.dev/agent-web-element/element` defines nothing and exports `AgentChatElement`, `defineAgentChat(tagName?)` (a defined tag is never redefined), the pure helpers and `ChatHistoryStore`
- `dist/browser/agent-web-element.js`: the element for a `<script type="module">` without a bundler (587 KiB minified, 173 KiB gzip; a language a chunk beside it), with the core mapped by an import map
