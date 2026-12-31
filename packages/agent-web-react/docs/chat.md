# The chat panel

`<AgentChat>` is the drop-in UI: a transcript where every answer keeps its own
activity, a composer with everything around the input, and optional side
panels for saved chats and the agent's workspace. Every part can be switched
off, relabelled, rendered by you, or swapped for your own component — and
everything it does is also available as hooks and pure helpers for a fully
custom UI.

```tsx
import {
  AgentChat,
  ChatHistoryStore,
  VirtualFileSystem,
  createFileTools,
  useAgent,
} from '@dudko.dev/agent-web-react'
import '@dudko.dev/agent-web-react/styles.css'

const files = new VirtualFileSystem({ namespace: 'my-app' }) // IndexedDB
const history = new ChatHistoryStore() // IndexedDB

function Assistant() {
  const agent = useAgent({
    model,
    tools: { ...myTools, ...createFileTools(files) }, // the agent can use the workspace too
    memory: new IndexedDBStore(), // a reopened chat keeps its context
    toolApproval: { mode: 'ask-writes' },
  })
  return (
    <AgentChat
      controller={agent}
      title="Assistant"
      history={history}
      files={files}
      composer={{
        model: { label: 'Gemini 3.5 Flash', options: models, value, onSelect },
        thinking: { value: level, onChange: setLevel },
        convertFile: pdfToMarkdown, // PDFs the model can't read become Markdown
        dropZone: 'window',
      }}
      style={{ height: 640 }}
    />
  )
}
```

## Contents

- [Transcript](#transcript)
- [Composer](#composer)
- [A conversation by voice](#a-conversation-by-voice)
- [Voice turn by turn](#voice-turn-by-turn)
- [Talking to the agent while it works](#talking-to-the-agent-while-it-works)
- [Several tabs](#several-tabs)
- [Subagents and helpers: the tree](#subagents-and-helpers-the-tree)
- [Pictures open in the page: the image viewer](#pictures-open-in-the-page-the-image-viewer)
- [Generated media and transcripts](#generated-media-and-transcripts)
- [Files written in a turn: chips, previews, the HTML frame](#files-written-in-a-turn-chips-previews-the-html-frame)
- [MCP Apps: a server's interface in the chat](#mcp-apps-a-servers-interface-in-the-chat)
- [The decision model's note](#the-decision-models-note)
- [Web search results](#web-search-results)
- [The agent's notebook, and what it fetched](#the-agents-notebook-and-what-it-fetched)
- [Tool cards: a call drawn in the answer](#tool-cards-a-call-drawn-in-the-answer)
- [Attachments: images, PDFs, files, URLs](#attachments-images-pdfs-files-urls)
  - [A limit on the message box: long pastes as files](#a-limit-on-the-message-box-long-pastes-as-files)
- [Saved chats (IndexedDB)](#saved-chats-indexeddb)
- [Several chats at once](#several-chats-at-once)
- [Workspace (virtual file system)](#workspace-virtual-file-system)
- [Search over chats and files](#search-over-chats-and-files)
- [Tool consent](#tool-consent)
- [An agent on a server (the swarm's gateway)](#an-agent-on-a-server-the-swarms-gateway)
- [Page context: what the person is looking at](#page-context-what-the-person-is-looking-at)
- [Questions from the agent (ask_user)](#questions-from-the-agent-ask_user)
- [Questions from MCP servers (elicitation)](#questions-from-mcp-servers-elicitation)
- [Markdown answers](#markdown-answers)
- [Models on this device](#models-on-this-device)
- [The graph of agents (the Orchestrator mode)](#the-graph-of-agents-the-orchestrator-mode)
- [Customising: show/hide, labels, render props, slots, components, theme](#customising)
- [Inside a shadow root](#inside-a-shadow-root)
- [Hooks and helpers for your own UI](#hooks-and-helpers-for-your-own-ui)
- [Label reference](#label-reference)

## Transcript

Each assistant message keeps **its own** activity after the next run starts —
the reducer mirrors the run onto the message:

- a collapsible summary ("2 steps · 3 tool calls · skills: …"), open while the
  answer is being produced;
- every step with its streamed text and thoughts, numbered against the plan as it is now ("1/2,
  2/2" once a replan added a step - every row, not only the new one; the counter keeps its line,
  the description wraps). A chat on the Node agent (`backend`) gets no plan length with its steps:
  the row shows the step's place alone ("1", "2"); a step without a usable number shows none;
- **every tool call** — name, arguments, status, ≈tokens of its arguments and
  of the result fed back to the model, its duration, and any images it
  returned (data URLs or `{ type: 'image' }` parts are shown as thumbnails);
- consent decisions and the [subagent tree](#subagents-and-helpers-the-tree) under the step that
  made them;
- what the run generated - images inline, audio as a player
  ([media](#generated-media-and-transcripts));
- the answer's thoughts (when the model thinks);
- a usage line with **tokens by kind**: `in 12k · out 456 · think 120 · cached 9k · 4.2 s`.

User messages show their text and attachments: image thumbnails (click to open them in the
[image viewer](#pictures-open-in-the-page-the-image-viewer)) and file chips. The header shows the conversation's total.

A run that was **stopped** keeps what it had written as its answer and is marked
`ChatMessage.stopped`; one stopped before it wrote anything has an empty `content`, and the chat
shows the `answerStopped` label ("Stopped.") in its place - the reducer stores the mark, never the
text, so the label follows the UI language (`answerStopped: ''` shows nothing).

**Saved while it is answered.** `useChatHistory` saves the open chat before its answer is done.
A page reloaded or closed meanwhile shows the turn as it was last saved, with
`ChatMessage.interrupted` and the `answerInterrupted` label under it; nothing spins. The save at the
run's end writes the same turn (`ChatMessage.runId`), and so does a tab that follows the run.

**The answer** is saved as soon as it is in, not once its run is over: a run may still write its
memory or compact a long conversation after the answer. The run's end saves again only when the save
failed or something changed since. The write takes a moment of its own: a page reloaded within it
still shows the turn as interrupted.

- **At once:** the message as it is sent (a new chat is in the list right away), a message sent
  while the run works, and a request that waits for the person's consent.
- **In their time:** finished steps, tool calls and answered requests - at least 3 s apart, further
  apart after a slow write (20 times what it took, at most 30 s), and never left unwritten after a
  pause.
- A draft is **not** a reason to read all the chats: the hook patches that one chat's line, tells
  the other tabs which chat it was (a `host` notice of the namespace `chat-draft`, not a `chats`
  one; a tab reads that one record once), and leaves `revision` as it is - so an index keyed on it
  does nothing until the run ends.
- A save of a settled chat reads one chat too: its line is made from the record written (and a
  notice from another tab reads the chat it names). The whole list is read at mount, after a
  clear, and when the number of saved chats is not the list's (chats put or deleted through the
  store in this tab, past the hook). A store of your own is asked for `list()`.

After a reload a message that was waiting is not in the transcript: the composer offers it as **not
delivered** (`agent.undelivered`), to send again or discard. A request that waited reads as **not
answered** (`consentUnanswered`) - the call it was for had not begun, so it has no row - and a tool
call that had no result as **not finished** (`toolUnfinished`). A message that has to wait because another tab has the conversation is saved
alone until its run begins, and leaves the saved chat if it is taken back. A chat deleted in another
tab while it is answered stays deleted; what the person says in it afterwards saves it again.

The agent's `memory` holds the question from the moment its run begins and the answer only once it
is complete: after an interruption the model sees what was asked, not the part of the answer the
screen still shows. Going on with an interrupted run is not offered.

`useChatHistory(agent, { drafts })` sets this: `false` - none; `true` - as above; `{ intervalMs }` -
as above with that least distance. The default is on for a `ChatHistoryStore` and **off** for a
store of your own, or a `ChatHistoryStore` subclass with its own `save`, which was not written to be
called while an answer is streaming (see below for what it has to honour). Without drafts, a chat
left while it is answered (the screen is about to show another one) is still written with its
question, without the answer being written.

**Scrolling.** While the view is at the end of the transcript it stays there as the answer
arrives - set before the browser paints, for every change of size (a piece of text, a picture that
loads, the activity folding, the on-screen keyboard), never animated. Once the person moves up -
by any distance - the view is theirs: nothing that arrives moves what they read (the chat keeps
the place itself, the same in every engine - Safari has no scroll anchoring), and it follows again
when they go back down to the end or send a message. With no run under way, a part that grows by
itself (an app's frame they click in, an activity they open) unfolds where it is - the view does not
move what is under their finger. The header keeps its height and the
transcript gives way, down to 120 px; then the message box does: what waits in it (attachments,
messages sent while a run goes, notices, a long draft) scrolls inside it, and Send stays on the
screen. A fling at the transcript's end stays in it (`overscroll-behavior: contain`). All of this
follows the chat's own height, not the window's: under 430 px the chat takes `awr-chat--short` (a
compact box, one line of attachments, a consent or question card no taller than the transcript; in a
window from 500 px wide a compact header too: on a phone held upright it keeps its size when the
keyboard opens) and under 240 px - a keyboard up on a phone on its side - `awr-chat--tiny` too. Give the chat a bounded height (`height: 100%` in a parent
as tall as the window, or a fixed one) and keep the page itself from scrolling: on a phone a
page that can move is moved, header and composer with it. For a transcript of your own:
[`useFollowScroll`](#hooks-and-helpers-for-your-own-ui).

| Prop                                         | Default                      |                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `showActivity`                               | `true`                       | the per-answer activity block                                                                                                                                                                                                                                                                                                                                                                                                 |
| `showToolCalls`                              | `true`                       | each tool call inside it                                                                                                                                                                                                                                                                                                                                                                                                      |
| `showUsage`                                  | `true`                       | per-answer and per-tool-call tokens                                                                                                                                                                                                                                                                                                                                                                                           |
| `showTotalUsage`                             | `true`                       | the conversation total in the header                                                                                                                                                                                                                                                                                                                                                                                          |
| `showThoughts`                               | `true`                       | step and answer thoughts                                                                                                                                                                                                                                                                                                                                                                                                      |
| `showSubagents`                              | `true`                       | the [subagent tree](#subagents-and-helpers-the-tree) under a step                                                                                                                                                                                                                                                                                                                                                             |
| `showMedia`                                  | `true`                       | generated images / audio and transcripts in an answer                                                                                                                                                                                                                                                                                                                                                                         |
| `showFileChips`                              | `true`                       | the [files an answer wrote](#files-written-in-a-turn-chips-previews-the-html-frame), as chips under it                                                                                                                                                                                                                                                                                                                        |
| `showNamedFiles`                             | the value of `showFileChips` | the [workspace files an answer names](#files-an-answer-names) without having written them, as chips under it                                                                                                                                                                                                                                                                                                                  |
| `htmlPreview`                                | `{}`                         | how a written `.html` file is previewed: `{ scripts?: boolean, height?: number }`, or `false` for source only                                                                                                                                                                                                                                                                                                                 |
| `showDecisions`                              | `true`                       | the decision model's note under a step                                                                                                                                                                                                                                                                                                                                                                                        |
| `showSearchResults`                          | `true`                       | a `web_search` call's results under its row                                                                                                                                                                                                                                                                                                                                                                                   |
| `showToolCards`                              | `true`                       | the [tool cards](#tool-cards-a-call-drawn-in-the-answer) a host draws in an answer (needs `renderToolCard`)                                                                                                                                                                                                                                                                                                                   |
| `showStatus`                                 | `true`                       | the status dot in the header                                                                                                                                                                                                                                                                                                                                                                                                  |
| `showContext`                                | `false`                      | context meter above the composer (`number` = budget bar)                                                                                                                                                                                                                                                                                                                                                                      |
| `showThinking`                               | `false`                      | the [thinking chip](#the-thinking-chip): the person picks the next run's thinking level from the agent's `thinkingLevels`; `composer.thinking` wins when given                                                                                                                                                                                                                                                                |
| `showQuestions`                              | `true`                       | a question the agent's model puts to the person (`ask_user`, with `askUser` on), where the consent cards are; see [below](#questions-from-the-agent-ask_user)                                                                                                                                                                                                                                                                 |
| `showElicitation`                            | `true`                       | a question an MCP server puts to the user, beside the consent cards (needs `elicitations` and `onElicitationAnswer`; see [below](#questions-from-mcp-servers-elicitation))                                                                                                                                                                                                                                                    |
| `textOnly`                                   | `false`                      | a text-only chat: the composer's `textOnly` (no "+", no paste or drop of files and images on the panel either, no mic, no voice turn by turn); `composer.textOnly` wins when given                                                                                                                                                                                                                                            |
| `voiceTurns`                                 | none                         | [voice turn by turn](#voice-turn-by-turn): `useVoiceTurns(...)` of the `./voice` entry                                                                                                                                                                                                                                                                                                                                        |
| `allowRemember`                              | the card's own               | `false`: no "Always allow" on consent cards (`<ToolApprovalPrompt allowRemember>`) - for [an agent on a server](#an-agent-on-a-server-the-swarms-gateway), where every call is decided on its own                                                                                                                                                                                                                             |
| `pageContext`                                | none                         | what the person is looking at, read when a message is sent and passed with it - every collector OFF unless switched on (see [Page context](#page-context-what-the-person-is-looking-at)); without it the agent's own (`useAgent(config, { pageContext })`)                                                                                                                                                                    |
| `showPageContext`                            | `true`                       | the composer's "Sharing: …" chip, shown while something is shared: it opens to exactly what the next message carries, with "Don't share with this message"                                                                                                                                                                                                                                                                    |
| `showSkillPreview`                           | `true`                       | in the consent card of an MCP server's skill, the collapsed preview of the text the agent would read (see [Tool consent](#tool-consent))                                                                                                                                                                                                                                                                                      |
| `showSiteNote`                               | `true`                       | in the card of a site the assistant asks to read, the line that says "Always" adds it to the list in settings (`false` unless your `egress.onAllowHost` keeps the host)                                                                                                                                                                                                                                                       |
| `showOtherTabs`                              | `true`                       | notes above the composer: the conversation runs in another tab of the site, it waits for an answer there, that tab closed mid-run, or this tab's run waits for it ([several tabs](#several-tabs))                                                                                                                                                                                                                             |
| `activityOpen`                               | `false`                      | keep finished answers' activity expanded                                                                                                                                                                                                                                                                                                                                                                                      |
| `emptyState`                                 | `labels.emptyState`          | what the transcript shows before the first message (any node)                                                                                                                                                                                                                                                                                                                                                                 |
| `defaultHistoryOpen`                         | wide panel: yes · narrow: no | whether the saved-chats sidebar starts open                                                                                                                                                                                                                                                                                                                                                                                   |
| `chatId`                                     | none                         | the saved chat to show, named by YOUR page (with `history`): opened when it is saved in this browser, "not on this device" said in words when it is not - nothing created; only a chat id is taken (`isChatId`), anything else is ignored; `undefined` after an id is a new chat; given at mount it opens instead of the latest. See [Link a conversation to your page's address](#link-a-conversation-to-your-pages-address) |
| `onChatChange`                               | none                         | `(chatId \| undefined, { cause })`: the saved chat shown changed - `pick`, `new` (`undefined`: not saved yet), `delete`, `saved` (a new chat's first save), `latest`, `not-here`, `other`. Not called back for what `chatId` asked                                                                                                                                                                                            |
| `showChatNotHere`                            | `true`                       | the "This chat is not on this device" notice (`labels.chatNotHere`, dismissible)                                                                                                                                                                                                                                                                                                                                              |
| `showUnsaved`                                | `true`                       | the line above the composer while a saved chat [could not be saved or deleted](#a-chat-that-could-not-be-saved) (`labels.chatUnsaved` and the labels beside it)                                                                                                                                                                                                                                                               |
| `showFilesPanel`                             | `true`                       | the Files panel and its header button; off, `files` still feeds the transcript (pictures, chips) - pass `composer={{ files: undefined }}` too so attachments are not saved                                                                                                                                                                                                                                                    |
| `fileFolders`                                | `true`                       | the Files panel groups the files by their folders ([Workspace](#workspace-virtual-file-system)); false: one list with full paths                                                                                                                                                                                                                                                                                              |
| `openFolders`, `onOpenFoldersChange`         | none                         | folders a person opened or closed (`{ '/reports': false }`): your store's, and what changed                                                                                                                                                                                                                                                                                                                                   |
| `showFilesMenu`                              | `true`                       | the Files panel's header "⋯": download all as a ZIP, delete all (asked first)                                                                                                                                                                                                                                                                                                                                                 |
| `showFilesNote`                              | `true`                       | the Files panel's line saying that the files stay on this device (`labels.filesNote`)                                                                                                                                                                                                                                                                                                                                         |
| `defaultFilesOpen`                           | `false`                      | whether the Files panel starts open                                                                                                                                                                                                                                                                                                                                                                                           |
| `resizableHistory`                           | `true`                       | a handle on the chats panel's inner edge drags its width ([Panel widths](#panel-widths))                                                                                                                                                                                                                                                                                                                                      |
| `resizableFiles`                             | `true`                       | the same on the Files panel                                                                                                                                                                                                                                                                                                                                                                                                   |
| `historyWidth`, `filesWidth`                 | the theme's                  | a width a person chose before, from your store (`null`: the theme's)                                                                                                                                                                                                                                                                                                                                                          |
| `onHistoryWidthChange`, `onFilesWidthChange` | none                         | `(width \| null)`: a person changed one - keep it (`null`: back to the default)                                                                                                                                                                                                                                                                                                                                               |
| `narrowWidth`                                | `760`                        | below this width (px) the side panels overlay the chat; a tap on the shaded chat beside an open one, or Esc, closes it                                                                                                                                                                                                                                                                                                        |

### Panel widths

On a wide chat each side panel has a handle on its inner edge (`role="separator"` with
`aria-valuenow` / `-min` / `-max`): drag it, or focus it and press the arrow keys (Shift: a
bigger step), Home / End (the bounds), Enter or a double click (the theme's width again). The
edge follows the pointer frame for frame; past a bound it gives a few pixels and stops. The
bounds are `--awr-sidebar-min-width` / `-max-width` (200 - 480 px) and `--awr-files-min-width` /
`-max-width` (240 - 640 px), and the chat's column keeps `--awr-chat-min-width` (360 px): when
the window is made narrower the panels give way before the chat does. Under `narrowWidth` the
panels are overlays with no handle. `resizableHistory={false}` / `resizableFiles={false}` turn a
handle off; to keep the widths across visits:

```tsx
<AgentChat
  history
  files={workspace}
  historyWidth={stored.history}
  filesWidth={stored.files}
  onHistoryWidthChange={(width) => store('history', width)}
  onFilesWidthChange={(width) => store('files', width)}
/>
```

## Composer

`<AgentComposer>` (the footer of `<AgentChat>`, usable on its own):

- **notices** above the input: a limit that stopped the run, a compaction, a
  start failure, an attachment the model can't take, a microphone error —
  dismissible;
- **"+"**, **Ctrl+V** and **drag & drop** for files and images;
- **"/" commands**: `/compact`, `/new` ([below](#what-new-does)), `/stop`, `/autopilot`, `/ask`,
  `/ask-all`, `/read-only`, `/think <level>`, `/voice` where the chat offers
  [a conversation by voice](#a-conversation-by-voice), and every skill as
  `/skill-name <goal>`; add your own with `commands`;
- **run timer**, **running subagents** ("2 agents"), the **model + thinking**
  chip (with a switcher), the **consent-mode** chip ("⚡ Auto"), a **mic**
  (speech to text with the browser's Web Speech API) and send / stop.

| Prop                                                            |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`                                                         | `{ label, shortLabel?, options?, value?, onSelect? }` — chip and switcher. `shortLabel` is what the chip says when `label` would be cut (a phone: "Auto" for "Google AI · Auto"), measured, never while the full one fits; the full `label` stays the tooltip. An option is `{ id, label, group?, section? }`: `group` is a note at the end of its row; consecutive options with the same `section` go under one heading (a `role="group"` named by it), in the order given - see [below](#the-model-menu-sections-and-keys)                                                                                                                                                                                              |
| `thinking`                                                      | `{ value, options?, onChange }` — shown next to the model; default levels `off` (the provider's default), `none` (thinking off), `low`, `medium`, `high`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `commands` / `builtinCommands` / `skillCommands`                | slash commands - your own are `SlashCommand`s ([below](#your-own-commands))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `onNewChat` / `newChatDisabled`                                 | where chats are saved: what `/new` does, and when it is not offered ([below](#what-new-does))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `showCommands`                                                  | the "/" button that opens them (default `true`). Left out by itself when there are no commands at all (`builtinCommands` and `skillCommands` off - or an agent without skills - and no `commands`): a button that opens an empty list is never drawn. Typing "/" still lists the commands while there are any                                                                                                                                                                                                                                                                                                                                                                                                             |
| `attachments`                                                   | `false`, or `{ accept, maxBytes, imageMaxDimension, imageMaxPixels, maxSourceBytes, imageMaxSourcePixels, maxImages, maxTotalBytes }`. `maxBytes` (default 20 MB) is the size of what is SENT: an image the composer downscales is judged after downscaling, a file `convertFile` turns into text by the text; the original of either by `maxSourceBytes` (default 50 MB, never below `maxBytes`), and an image's by `imageMaxSourcePixels` (default 200 000 000, read from the file's header before anything is decoded). ONE message holds at most `maxImages` pictures (default 20) and `maxTotalBytes` (default 20 MB) of attachments together, counted as they go - see [below](#attachments-images-pdfs-files-urls) |
| `convertFile` / `convert`                                       | file → text (e.g. PDF → Markdown), `'when-needed'` or `'always'`; the `ConvertedFile` may carry a `note` for the chip and `images` (`{ name, blob }[]`, e.g. a scan's pages) that go as pictures - [below](#attachments-images-pdfs-files-urls)                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `files`                                                         | save attachments into a `VirtualFileSystem` under `/attachments/`, each as a NEW file (`report-2.pdf` when `report.pdf` is there) and BEFORE the message goes: when a write fails the message is not sent, said in words (`attachmentSaveFailed`), and the text and the chips stay - [workspace](#workspace-virtual-file-system)                                                                                                                                                                                                                                                                                                                                                                                          |
| `dropZone`                                                      | `'self'` (default), `'window'`, or a ref (`<AgentChat>` passes its panel). Files dropped there are attached, and so are files pasted there with Ctrl+V - in the message field, on anything inside the zone, or with nothing focused when the zone is the window or the last click was inside it. A paste into another field, and pasted text, are left alone                                                                                                                                                                                                                                                                                                                                                              |
| `speech`                                                        | `false`, or `{ lang, createRecognizer }` - the mic: the browser's Web Speech API, or your recognizer ([voice](#voice-dictation-and-read-aloud))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `voiceTurns`                                                    | the waveform button and the box as the face of [voice turn by turn](#voice-turn-by-turn). `<AgentChat>` passes it from `voiceTurns={useVoiceTurns(...)}`; a composer of your own gets the same object                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `textOnly`                                                      | a text-only box (default `false`): no "+", no paste or drop of files and images, no mic, no voice turn by turn - whatever `attachments`, `speech` and `voiceTurns` say; the placeholder is `placeholderTextOnly` (it names no paste). For a public widget and for [an agent on a server](#an-agent-on-a-server-the-swarms-gateway)                                                                                                                                                                                                                                                                                                                                                                                        |
| `longText` / `showInputCounter`                                 | the message box's limit, `{ maxInputChars, excerptChars?, readTool? }` (default `false`: no limit): one character typed into a full box stops, a quiet counter from 90%; any longer text that would go over it - a paste, a drop, a keyboard's chip, an IME's commit, a dictation, a `draft` - becomes the WHOLE text as a `.txt` attachment. `excerptChars` (off unless given; needs `createFileTools` over `files`): a long text attachment reaches the model as its beginning and its path - [below](#a-limit-on-the-message-box-long-pastes-as-files)                                                                                                                                                                 |
| `steering` / `showQueued`                                       | typing to the agent while it works; the queue strips ([below](#talking-to-the-agent-while-it-works))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `showTimer` / `showAgents` / `showApprovalMode` / `showNotices` | toolbar parts. On a compact bar (under `compactWidth`) the timer shows only while a run goes: the last run's time gives way to the model chip (each answer shows its own). The model chip keeps its name: when it would be cut, it takes `shortLabel`, then the other chips lose their words, then the run's clock goes, then the "/" button (typing "/" still lists the commands)                                                                                                                                                                                                                                                                                                                                        |
| `toolbarExtra` / `toolbarEnd`                                   | your own toolbar content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `compactWidth`                                                  | below this width (px) the toolbar chips show icons and numbers only (default 460)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `renderAttachment`                                              | render a pending attachment chip yourself                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `labels`, `placeholder`, `disabled`, `className`                |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

### What `/new` does

- **Where chats are saved** (`<AgentChat history>`) `/new` is the chat list's **New chat**, and is
  named so in the "/" menu: a new, empty chat. The chat left stays in the list, whole, with the
  agent's memory of it; nothing is deleted. Like the button it is not offered while a run goes.
- **Without saved chats** `/new` clears the conversation and the agent's memory of it (the agent's
  `reset()`); with [an agent on a server](#an-agent-on-a-server-the-swarms-gateway) the next
  message starts a new session.

`<AgentChat>` wires this itself. A composer of your own beside chats you keep passes
`onNewChat` - for `useChatHistory`, `<AgentComposer onNewChat={history.newChat} />`.
`newChatDisabled` follows the button it stands for: by default true while a run goes; pass `false`
when your button works then too.

### Your own commands

`commands` adds your own "/" commands after the built-ins and the skills. A `SlashCommand` is
`{ name, description, group?, kind?, args?, argsHint?, examples?, run?, transform? }`:

- `kind: 'action'` (the default) calls `run(text)` with what follows the name. With `args:
'optional'` (the default) it runs at once - picked from the "/" menu, or on Enter - like
  `/compact`.
- `args: 'required'` is an action that needs its text (`/orchestrate <task>`): picked from the
  menu, it puts `/name ` in the box with the caret after it, as a skill does, and says what to
  write when it has an `argsHint`; Enter with nothing after the name keeps the box and says so in
  words (`commandNeedsText` and your `argsHint`, else its `description`) - never a box emptied in
  silence; Enter with text runs it and clears the box.
- `kind: 'prefix'` stays in the box and turns what is typed into the goal (`transform(text)`), as
  the skills do (`/skill-name <goal>`); Enter with nothing after the name (and no attachment) is
  answered the same way.
- `examples` (texts) are offered in that notice, a button each (`commandUseExample`, named by the
  example's first line): one click puts `/name ` and the example in the box, its lines kept -
  editable, NOT sent; Enter sends it as typed. For a command whose text is easier shown than said.

```tsx
<AgentChat
  controller={agent}
  composer={{
    commands: [
      {
        name: 'orchestrate',
        description: 'Run the task as a graph of agents',
        args: 'required',
        argsHint: 'Describe the task for the graph of agents.',
        examples: [
          'Compare three phones:\n1. Find their specs\n2. Score each in parallel\n3. A table',
        ],
        run: (task) => void agent.run(task, { mode: 'orchestrator' }),
      },
    ],
  }}
/>
```

The decisions are the ui package's pure helpers (`commandPickAction`, `commandSubmitIntent`,
`commandNeedsText`, `commandNeedsTextNotice`, `commandExampleTitle`, `commandWithExample`), for a
composer of your own. The examples' buttons are `.awr-notice__action` in `.awr-notice__actions`.

### The model menu: sections and keys

The model chip's menu draws its options in the order given. Give options a `section` and each run
of options that share one goes under its heading - a provider's models under its name, say:

```tsx
<AgentComposer
  model={{
    label: 'Auto',
    value,
    onSelect,
    options: [
      { id: 'auto', label: 'Auto', group: 'the three tiers' },
      { id: 'google|gemini-3.8-flash', label: 'Gemini 3.8 Flash', section: 'Google AI' },
      { id: 'anthropic|claude-opus-5-5', label: 'Claude Opus 5.5', section: 'Anthropic' },
      { id: 'all', label: 'All models…' },
    ],
  }}
/>
```

- A section is a `role="group"` named by its heading; options without one are drawn without a
  heading, set apart from a section before them by a rule. A section that comes back later in the
  list is drawn again where it is: options are never moved (`menuSections(options)` is the same
  grouping as a pure function).
- The keys, in both chip menus (model and consent): when the menu opens the checked row has the
  focus (else the first); ArrowDown / ArrowUp move to the next / previous row, through the
  sections and round at the ends, Home / End to the first / last (`menuKeyTarget`); Enter or Space
  picks the row; Escape closes the menu and gives the focus back to the chip; Tab still moves
  from row to row. ArrowDown or ArrowUp on the chip opens its menu.
- No label of the package is involved: the headings are the host's text.

Speech to text uses `SpeechRecognition` / `webkitSpeechRecognition` (Chrome,
Edge, Safari) unless you give `speech.createRecognizer`. In Chrome the audio is recognised by
Google's service, in Safari by Apple's - a third party your user did not pick; the mic button
only appears where the API (or your recognizer) exists. See [voice](#voice-dictation-and-read-aloud)
for a recognizer on your own model and for reading answers aloud.

### The thinking chip

`showThinking` (off by default, like the model chip and the context meter: it changes what the
agent is asked, so a page turns it on) draws a chip from the agent's own state - `useAgent` /
`useRemoteAgent` keep the level in `thinking`, the levels offered in `thinkingLevels`, and
`setThinking` changes it for the NEXT run (a run under way keeps its own):

```tsx
const agent = useAgent(config, { thinkingLevels: ['auto', 'off', 'low', 'high'] })
return <AgentChat controller={agent} showThinking />
```

- `'auto'` (the default) sends nothing: the agent's config decides, so a page that shows no chip
  and sets no level sends what it sent before. `'off'` is the core's `'none'`; the others go to
  the run as they are (`agent.run(goal, { thinking })` in the page, the message's `thinking` on a
  server).
- Offer a model only its own levels (`thinkingLevels`): the AI SDK maps a level a model lacks to
  the nearest one it has, with a warning, but a model it does not know (a new id, an
  OpenAI-compatible server) gets the level as it is and may refuse it.
- When the person switches the model or the provider, pass its levels as a new `thinkingLevels`
  (or call `setThinkingLevels(levels)`): the LIVE chat offers them - `useAgent` and
  `useRemoteAgent` keep their controller, the session and the composer's draft; a level no longer
  offered becomes `'auto'`, and nothing is sent until the next message. Never remount the chat
  (a `key`) for it: that loses what the person was typing.
- No chip with fewer than two levels offered. The labels: `thinking` (the chip's name when there
  is no model chip) and `thinkingLevels` (`off` is shown for `'auto'`, `none` for `'off'`, then
  `low`, `medium`, `high`, `xhigh`, `max`), in all 33 languages - override them through `labels`.
- `composer.thinking` (`{ value, options?, onChange }`) still draws a chip of your own and wins
  over `showThinking`: a host that keeps the level itself keeps doing so. `/think <level>` sets it
  as any chip would.

## Voice: dictation and read aloud

Three parts, each off unless you turn it on (the browser's mic is the composer's default, as
before). The microphone is asked for only when the person taps a button, and **every track is
stopped when the recording ends** - stopped, discarded, cut at its longest, failed or unmounted:
the browser's recording indicator goes away. Nothing is kept by the package: the audio goes to
your `transcribe` once.

**Dictation through your model.** `createRecordingRecognizer({ transcribe })` is a recognizer for
`speech.createRecognizer` that records (`MediaRecorder`: Opus in WebM, AAC in MP4 on Safari / iOS)
and, when the person taps the mic again, hands the audio to `transcribe(audio, { lang, signal })`

- your call to a speech-to-text model with your user's key. The words land in the message box to
  edit before sending; meanwhile the mic shows a spinner and "Transcribing…"
  (`useSpeechToText().finishing`). Keep the factory stable (`useMemo`): a new one ends a dictation.

**The mic while it listens** cannot be missed: a solid `--awr-danger` disc with a stop square (the
action a tap does now) in `--awr-danger-fg` (white on light, near-black on dark - set it with
`--awr-danger` when you theme), a ring that pulses out of it (transform / opacity only; with
`prefers-reduced-motion: reduce` a still ring) and the time it has listened beside it
(`.awr-mic__time`, `formatClock`; positioned over the input's end, out of the layout, so starting
dictation does not narrow the input). Its accessible name is `micListening` ("Listening — tap to
finish"), its title `stopDictation`. Finishing (`finishing`: the words on their way) is calm - a
quiet disc with a spinner, `aria-busy`, named `transcribing`. The button is not a toggle: no
`aria-pressed`, since its name changes with what it does (Dictate / Listening / Transcribing - the
WAI-ARIA APG's button pattern: a toggle's name must not change, and a button whose name changes
is not given `aria-pressed`). The rules carry `:hover`: a touch screen keeps a tapped button
hovered, and a hover rule must not paint the listening state away.

```tsx
const createRecognizer = useMemo(
  () =>
    createRecordingRecognizer({
      transcribe: async (audio, { signal }) => {
        const { text } = await transcribe({ model: openai.transcription('gpt-transcribe'),
          audio: new Uint8Array(await audio.blob.arrayBuffer()), abortSignal: signal })
        return text
      },
    }),
  [],
)
<AgentChat composer={{ speech: { lang: 'en-US', createRecognizer } }} />
```

A failure is said in words: a refused permission (`not-allowed`) as `micDenied` - how to allow it
again -, no microphone as `micMissing`, one held by another app as `micBusy`, no recording here
(an insecure page) as `micUnsupported`; an error your `transcribe` throws is shown with its
`message` as it is (say it in your user's language, and never put a key in it).

**An audio file** the person attaches is an attachment like any other: use a core that
transcribes it (`media.transcriptionModel`) and the transcript shows on the answer ("Transcript of
call.webm") and, with `files`, the user's message plays it from the workspace (`/attachments/…`, an
object URL - your CSP needs `media-src blob:`). Its length is shown beside its player when the
message carries one (`ChatAttachment.durationMs`, `audioDuration`, `formatClock`: "0:07").
Chrome's WebM recordings carry no duration, so the native player would show 0:00 and could not
seek; `settleAudioDuration` (run on `loadedmetadata`, only for a file whose duration is
`Infinity`) sends the player past the end once - the browser then reads the file and sets its
duration - and back to the start.

**A message of attachments only** has no text: the composer sends it with `label: ''`, and the
user's turn shows its attachments alone - no bubble - as a group named by `attachmentsText`
(`voiceMessage` for a recording, else the files' names). The model still gets the files and
`seeAttachments`. `chatTitle(messages, { voiceMessage })` titles a chat begun this way
by the transcript of its recording once the run has it (`message.transcripts` of the answer), else
by the same words; `useChatHistory(agent, { labels: { voiceMessage } })` passes yours, and
`<AgentChat>`'s own history uses its labels.

**Read aloud.** `<AgentChat readAloud={{ speak, lang }}>` (or `<MessageList readAloud>`) puts a
**Listen** button on each finished answer, right under its text (before its pictures and files):
one answer is read at a time (starting another stops the first), with **Pause** / **Resume** /
**Stop**. Each answer is read in ITS language, not the interface's: the script of its letters
decides (`languageOfText(text, [lang, ...navigator.languages])` - the first of those written in
that script, else the script's usual language), so a Russian answer in an English interface is
read by a Russian voice. Which language of ONE script (English or French) cannot be told from the
letters: the person's order decides. The answer's Markdown is read as words
(`speakableText`: no markers, a link as its text, a URL as its host, a table's cells in turn, and a
code block NOT read symbol by symbol - `readAloudCode` is said instead; `textOf` replaces it). Two
engines, one shape (`SpeakText`):

- `createBrowserSpeaker({ voice?, rate? })` - the browser's `speechSynthesis`: on the device, free,
  offline with a local voice; a voice of the text's language is picked (`voiceFor`: the person's
  `voiceURI` when it reads that language's script, else the exact language, else its base, a local
  voice first). `useSpeechVoices()` lists the
  browser's voices for a picker (`voicesOf(voices, lang)`).
- `createAudioSpeaker({ synthesize, maxChars? })` - any engine that makes audio, e.g. a provider's
  text-to-speech model: each piece of the text (`maxChars`, default 2000) is made by
  `synthesize(text, { lang, signal })` (a `Blob`), played from a `blob:` URL and revoked; the next
  piece is made while one plays; Stop aborts the call in flight. iOS Safari plays an element
  later only if it was played inside the tap, so a moment of silence is played on it at once
  (`unlock`, default `true`): call the speaker from the click, as the Listen button does.

A failure shows under the button: an error your `synthesize` throws with its message, an engine's
own (`SpeechOutputError`) as `readAloudFailed`. `useReadAloud(speak, lang)` is the one-at-a-time
logic on its own; `startRecording` / `useAudioRecorder` the recorder (`RecordedAudio`:
`{ blob, mediaType, durationMs }`), with `pickRecordingType`, `audioTypeOf`, `audioExtensionOf`,
`micProblemOf`, `micProblemText`.

## A conversation by voice

There are two ways to talk, apart from each other, each switched on and off by its own button:

|                     | Conversation (headphones)                                   | Turn by turn (waveform)                                                       |
| ------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Where               | its own session and screen, with a model that talks         | the ordinary chat: what you say is a message, the answer is the chat's answer |
| Who speaks          | both at once: it listens while it speaks and while it works | one at a time: the microphone is closed while the agent works                 |
| What is sent        | the conversation's turns                                    | the transcript, as your text message marked as said by voice                  |
| Models              | a live model, or speech to text + a model + text to speech  | your chat's model, speech to text, and a voice that reads                     |
| Tools and approvals | the conversation's                                          | the chat's own steps, cards and consent                                       |

This section is the conversation; [the next](#voice-turn-by-turn) is turn by turn.

The screen of a hands-free conversation: a headphones button in the message box and the `/voice`
command, a bar in the message box's place, a screen on a narrow or low chat and a dialog before a
start. It is its own entry,
`@dudko.dev/agent-web-react/voice`, and off unless you pass it: nothing of it is in the main entry.

The components draw a state and report taps. They open no microphone, play no sound and run no
agent: your store does, e.g. over `createVoiceSession` of `@dudko.dev/agent-web-ui/voice-session`.

```tsx
import { useVoiceChat, voiceViewStateOf } from '@dudko.dev/agent-web-react/voice'

const voice = useVoiceChat({
  state: voiceViewStateOf(snapshot, { elapsedSeconds, heard, said, level, autopilot }),
  onStart: ({ way, autopilot }) => store.start(way, autopilot), // inside the tap
  onEnd: () => store.stop(),
  onAnswer: (id, decision) => (decision === 'allow' ? chat.approve(id) : chat.deny(id)),
  onAutopilotOff: () => store.setAutopilot(false),
  ways: [{ id: 'live', title: 'Gemini Live', price: '≈ $0.02 / min' }],
  limits: { silenceMinutes: 3, maxMinutes: 30 },
  warnAutopilot: true,
})

<AgentChat voice={voice} />
```

| Option                              | What it does                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`                             | `VoiceViewState`: the session's snapshot (`status`, `working`, `microphone`, `reconnecting`, `hearing`, `approval`, `closing`, `error`) and `elapsedSeconds`, `heard`, `heardInterim`, `said`, `level` (0 to 1), `autopilot`, `muted`, `problem`, `assistantName`, `overheard` (`{ id, text }`)                                                                               |
| `onStart`                           | Called inside the tap (Start, Retry), so the microphone and the sound may be opened there                                                                                                                                                                                                                                                                                     |
| `onEnd`, `onAnswer`                 | End the conversation; the tap on a request for approval, answered through the chat (`chat.approve(id)` / `chat.deny(id)`): that also answers one of a task the voice is not asking about                                                                                                                                                                                      |
| `onMute`, `onAutopilotOff`          | Without them there is no such control                                                                                                                                                                                                                                                                                                                                         |
| `onSendOverheard`                   | `(id)`: "Send" beside `state.overheard`, words heard and not taken as said to the assistant. Without it they are only shown                                                                                                                                                                                                                                                   |
| `onRetry`, `onDismiss`              | After a failure; Retry is `onStart` with the last choice unless you say                                                                                                                                                                                                                                                                                                       |
| `ways`, `way`, `onWayChange`        | The ways to talk in the dialog, each with your `price` and `note` as text                                                                                                                                                                                                                                                                                                     |
| `limits`                            | `{ silenceMinutes, maxMinutes, inSettings }`: what the dialog says of the end                                                                                                                                                                                                                                                                                                 |
| `warnAutopilot`, `approvalModeName` | The dialog's autopilot warning, and the mode it names                                                                                                                                                                                                                                                                                                                         |
| `confirm`                           | `false`: the button starts at once (the autopilot warning is asked anyway)                                                                                                                                                                                                                                                                                                    |
| `needsChat`                         | Something in the transcript waits that the voice view does not show: the screen gives way to the chat. For the background tasks it does so by itself (below)                                                                                                                                                                                                                  |
| `levels`                            | `{ subscribe }` for the level, to move the circle and the wave without rendering                                                                                                                                                                                                                                                                                              |
| `tasks`, `onStopTask`               | The background tasks (`VoiceChatSnapshot.tasks`) and the tap on Stop (`voice.stopTask`). The list below is shown in the places of `renderTasks`, with nothing more to do                                                                                                                                                                                                      |
| `renderTasks`                       | `(place) => node`, your own list of background tasks, `null` when there is none: `'side'` is a column beside a wide chat, `'screen'` the room under the words, `'dock'` above the message box of a narrow chat. A running conversation keeps the place, so what you add moves neither the circle nor the buttons; with no conversation it is there while you return something |
| `buttonPlace`                       | Where the button stands. `'send'` (default): in Send's place while the message box is empty - no text, no file, nothing running; Send again as soon as something is typed or attached. `'toolbar'`: a button of its own in the message box's toolbar; on a bar where it would cut the model's name further, it stands in Send's place. `'header'`: in the chat's header       |
| `disabled`, `labels`                | The entry off; your words                                                                                                                                                                                                                                                                                                                                                     |

### Background tasks

```tsx
useVoiceChat({ ..., tasks: snapshot.tasks, onStopTask: (id) => voice.stopTask(id) })
```

A row for each task: its title on one line (a cut one opens with a tap or Enter), its state in
words, the steps done, and Stop, which acts at once and says "Stopping" until the task is over.
What waits for the person comes first, then what works, what is queued, and the ended ones, newest
first: after three they fold into "N more finished", but never one that failed or had problems. A
finished task with `trouble` is "Done with problems".

- Beside a wide chat and on the voice screen it is the full list; above the bar of a narrow chat
  one line ("2 working, 1 needs you") that opens it. With no tasks there is nothing.
- A request that the conversation asks about has one card, the voice view's, which names its task
  (by `approval.taskId`, else by the request's id). One that waits without being asked about aloud
  has a card in its row on the voice screen; beside the transcript it is the chat's own card.
- What a row cannot show brings the chat with its own card into view, and the voice screen comes
  back once it is answered: a task's question, a request about a site, a skill, an app or a change
  of the app, and one whose card does not fit whole (a low screen).
- After the conversation the list stays, says that the tasks go on, and Stop works. When all are
  over a button puts it away.
- A screen reader is told a change of state, not each step.

`<VoiceTasks tasks onStop>` is the same list for a `renderTasks` or a layout of your own:
`compact` (the one line), `ended`, `onAnswer` (draw a request's card in its row), `asking` (the
request shown elsewhere), `onNoRoom` (a card higher than the box the list scrolls in), `onDismiss`, `stopping`, `announce`.

The assistant is named by the state and before the words it says (`state.assistantName`, else the
`voice.assistantName` label), so the person knows what to call it.

What it keeps:

- While `state.microphone` is not `off` the header shows the indicator with the running time, and
  over a side panel a second one floats. It cannot be hidden.
- A conversation starts from a tap alone. Escape closes the dialog and nothing else.
- "Text" brings the message box back while the conversation goes on, the draft kept; the message
  box's own dictation is stopped and put away.
- A screen reader is told the state and a request for approval, not the words heard or said.
- `motion="reduced"`, `motion="none"` and `prefers-reduced-motion` stop what moves.

**Starting it.** The button, and `/voice` in the message box's "/" list, do the same: the dialog,
or the start itself with `confirm: false`, inside the person's own tap or Enter. The command is
offered only while the button is (not while a conversation goes), and is left out with
`builtinCommands: false`. Enter in an empty box starts nothing. With `composer={false}` or a
`components.Composer` of your own the button is in the header.

A custom `header` slot keeps the header's parts (the indicator, and the button where it is the
header's) on a row of their own. A layout of your own can use the parts: `VoiceButton`, `VoiceBar`, `VoiceScreen`, `VoiceStartDialog`,
`VoiceApproval`, `VoiceTasks`, `VoiceTimer`, `VoiceAutopilot`, and `SettledButton` (a button that takes no pointer's
press for a moment after it appears: for a consent of your own that opens under the tap that asked for it).

## Voice turn by turn

Hands-free, one turn at a time, in the ordinary chat. The microphone listens; a pause ends the
phrase; after a countdown ("Sending in 2 s", with Cancel, and "Send now" in Send's place) what was
said goes as your text message, marked `byVoice`, so the model is told it is your spoken request
and may be misheard. The agent works as in the chat, with the microphone closed. Its answer is
read aloud by itself (whatever Listen does outside), with the microphone open: speaking stops the
voice at once, the answer's text stays whole, "read up to here" marks where it stopped, and
"Finish reading" (or saying it) reads on from there. Where it stopped goes to the model with your
next message. An approval is the ordinary card, which a spoken yes (allow once) or no (decline) also
answers; "always allow" takes a press. Tapping the message box pauses the mode until you send or
press Continue. The screen is kept on where the browser can (`navigator.wakeLock`).

It is in two parts, both in the `./voice` entry's world: the mode (`createVoiceTurns` of
`@dudko.dev/agent-web-ui/voice-session`: microphone, pauses, transcription, voice) and the hook
that draws it.

```tsx
import { createVoiceTurns, createBrowserVoiceDetector } from '@dudko.dev/agent-web-ui/voice-session'
import { useVoiceTurns } from '@dudko.dev/agent-web-react/voice'

const turns = useVoiceTurns({
  create: ({ autopilot, send }) =>
    createVoiceTurns({
      chat: agent.agentController!,
      input: createBrowserVoiceDetector({ workletUrl }),
      transcribe, // your speech-to-text
      synthesize, // your text-to-speech, or `speak` with the browser's voices
      autopilot,
      send,
    }),
  engines: { recognition: 'gpt-transcribe', voice: 'gpt-tts' },
  warnAutopilot: true,
  onSettings: openVoiceSettings,
})

<AgentChat agent={agent} voiceTurns={turns} />
```

With nothing that can hear the person, pass `create: undefined`: the button stays and says what is
missing, with "Set up recognition" (`onSetUp`).

| Option                                                               | What it does                                                                                                                                                                               |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `create`                                                             | Makes the mode inside the tap; spread `choice` (`autopilot`, `send`) into `createVoiceTurns`. `send` is the message box's own way of sending: attachments, page context and refusals apply |
| `onSetUp`                                                            | With no `create`: the button of the dialog that says what is missing                                                                                                                       |
| `engines`                                                            | `{ recognition, voice, note? }`: what the start dialog names                                                                                                                               |
| `onSettings`                                                         | "Change in settings" of the start dialog                                                                                                                                                   |
| `limits`, `warnAutopilot`, `approvalModeName`, `confirm`             | As for the conversation's dialog; the dialog comes once per chat                                                                                                                           |
| `consentKey`                                                         | What the start dialog asks to agree to (say, who gets the sound): the dialog comes again in a chat when it changes                                                                         |
| `disabled`, `labels`                                                 | The entry off; your words (the `turns` group)                                                                                                                                              |
| `showButton`, `showFace`, `showWave`, `showTimer`, `showAutopilot`   | Hide the waveform button, the box as the mode's face, its wave, the header's indicator, its "Autopilot"                                                                                    |
| `showReadMark`, `showFinishReading`, `showPlayingMark`, `showClosed` | Hide "read up to here", "Finish reading", the mark on the answer being read, the line that says why it switched itself off                                                                 |
| `renderFace`                                                         | `(snapshot, built) => node`: your own face over the message box                                                                                                                            |

The hook returns what `<AgentChat voiceTurns>` takes, and `snapshot`, `toggle()` (call it from a
tap) and `stop()` (switch it off, for example when a conversation starts elsewhere; it gives back
the words not sent). Options of the mode itself: `lang`, `countdownMs`, `approvals: 'card'` (an
approval takes a press), `words` (your yes, no and stop phrases), `silenceTimeoutMs`,
`maxDurationMs`, `partials` of the input for words as they are said.

A phrase that means "finish reading" or "stop", and a yes or no to an approval, are recognised by
the chat's decision model when it has one (`chat.decide`); without one, by the yes, no and stop
phrases alone. Over loudspeakers the voice can reach the microphone: what comes back as the text
being read is dropped, and headphones work best.

The face draws three shapes: bars from the microphone's level while it listens, flowing lines while
the answer is read, running dots while the agent works; with reduced motion, a still one. Its
height is the same in every state. Parts for a layout of your own: `VoiceTurnsFace`,
`VoiceTurnsSlot`, `TurnsWave`, `VoiceTurnsSetupDialog`, `voiceTurnsTitle`.

## Talking to the agent while it works

The input stays live during a run. Text typed then is **said to the running agent** (the
send button, or Enter): it is shown to the model at the next boundary — between tool
calls, or when the step ends, where the replanner re-checks the plan against it. It never
cuts a tool call short. Needs `@dudko.dev/agent-web` with `createRunControl` (see the
core's [steering docs](https://github.com/dudko-dev/agents/blob/main/packages/agent-web/docs/capabilities.md)).

What the user sees:

- a message waiting for a boundary shows above the input as **queued** ("waiting for the
  agent's next step");
- once the agent has it, the queue entry becomes a **note** under the step it reached —
  "you said, between tool calls" / "after this step" / "before the answer". It is a note
  on that run, not a new turn, and it is saved with the chat;
- a message that arrives too late for the run (while the answer is being written) is
  **sent as the next message** when the run ends (`followUp`, default on);
- **Stop** does not send behind the user's back: whatever the run never showed the agent
  is offered above the input — "Not delivered (1 message)" with **Send now** / **Discard**;
- every running **subagent** gets a stop button (and shows its profile, when the parent
  chose one). Stopping one fails only that delegation — the parent model is told and
  routes around it; the run and its siblings go on. It then shows as "stopped".
- files cannot join a run that is going (they are sent with the next message) — the
  composer says so instead of dropping them.

```tsx
const agent = useAgent(config)
agent.send('use the staging database') // false: no run in flight (or empty) — use run()
agent.stopSubagent(agent.subagents.find((s) => s.status === 'running')!.id)
agent.queued // [{ id, text }] — sent, not yet shown to the model
agent.notes // [{ id, text, at: 'round' | 'step' | 'final', stepId? }] — shown, and where
agent.undelivered // string[] — a stopped run's leftovers; sendUndelivered() / discardUndelivered()
```

| Prop / option                                               |                                                            |
| ----------------------------------------------------------- | ---------------------------------------------------------- |
| `steering` (composer, default true)                         | off: the input does nothing during a run                   |
| `showQueued` (composer, default true)                       | the queue and "not delivered" strips                       |
| `showNotes` (chat / message list / step list, default true) | the notes under the steps                                  |
| `stoppableSubagents` (chat, default true)                   | the stop button on running subagents                       |
| `followUp` (`useAgent` option, default true)                | send what a run never showed the agent as the next message |
| `onStopSubagent` (message list / step list)                 | wire your own stop button (`useAgent().stopSubagent`)      |

Labels: `placeholderBusy`, `steer`, `noAttachmentsWhileBusy`, `queuedWaiting`, `noteAt`,
`undelivered`, `sendUndelivered`, `discardUndelivered`, `stopSubagent`, `subagentStopped`.
A replan caused by a message has `replan.byUser === true`.

### A send before the agent is ready

A send - Enter or the Send button - never does nothing in silence:

- **the agent is starting** (`status === 'initializing'`: the first build, a rebuild after a
  setting changed, a model loading on the device): the send is **remembered**. An info notice
  says "Sends when the agent is ready"; its close button ("Don't send") cancels it. The text and
  the chips stay in the box and stay editable, and when the agent is ready the composer sends
  them by the same path as Enter (slash commands, attachments written to the workspace, the
  long-text rule). **The press was for that message, in that chat:** editing or clearing the
  text, adding or removing a file, or going to another chat or a new one takes it back, and
  nothing goes without a new press. A press made while the saved chat of the start is still being
  read is for that chat: it waits for it, also with a ready agent, and goes into it
  (`<AgentChat>` tells the composer with `chatOpening`; a composer of your own over
  `useChatHistory` passes `chatOpening={chats.loading ? chats.moves : undefined}`). One send waits
  at a time: a second Enter keeps the notice and changes nothing. The Send button takes the click while the
  agent starts and is named "Send when the agent is ready"; it shows a spinner only while a send
  waits - the agent merely starting keeps the paper plane (a spinner there, for the seconds a
  cold first load builds, read as a message being sent: reported on an iPhone);
- **the agent could not start** (`status === 'error'`) while a send waited: the wait ends,
  nothing is sent, the text stays, and a notice says the message was not sent because the agent
  could not start (the error itself is the error notice);
- **any other state** (no agent, nothing being built, `disabled`): the send is not remembered; a
  notice says why it cannot go now, and the text stays.

A send made while files just picked, dropped or pasted are still being READ into chips (a
picture's bytes, its downscale, a host's `convertFile`) waits for those reads and then goes by the
same path, with the chips they added included (a change of the text or of the chat takes this
press back too). Sent at once, it would go
without the file the person had just picked: the chip comes a moment after the message. A read
that fails ends the wait the same way (its sentence is said). No notice and no label:
the wait is as long as the read.

A run that goes on is steering's (above), decided first. The decision is the ui package's pure
`notReadyIntent({ status, ready, disabled, hasContent })` (`'send' | 'wait' | 'refuse' |
'ignore'`), `notReadyReason` and `waitingSendStep` (what a remembered send does as the status
changes) - from `@dudko.dev/agent-web-ui`. The notices are the composer's notices row:
`showNotices={false}` hides them (the send is still remembered).

Labels: `sendWhenReady`, `sendWhenReadyButton`, `cancelSendWhenReady`, `notSentFailed`,
`notSentUnavailable`, `notSentDisabled`.

## Several tabs

An installed PWA window and a browser tab of the same site share the agent's IndexedDB: the vault,
the workspace, the agent's memory, the saved chats. With a `memory` the tabs share
(`new IndexedDBStore()`) and the chat history on, the hooks keep them in step (the core's
[several tabs](https://github.com/dudko-dev/agents/blob/main/packages/agent-web/docs/capabilities.md#several-tabs)):

- **A run of this conversation in another tab shows here live.** `useAgent` follows it (the core's
  `watchSession`): its user turn, steps, thoughts and the streamed answer fill the state as a run of
  this tab's would, and `remote` says whose it is. Meanwhile `isRunning` is true and `status` is
  `running` (only over `ready` / `idle`: a tab still building its agent, or in error, keeps saying
  so - `agentStatusOf(state)`), so the composer behaves as during any run: what you type is said to
  THAT run (`sendRemote`; the other tab shows it queued, marked "from another tab", and it reaches
  the model at its next boundary), Stop stops it (`stopRemote()`), the chat list is locked. Until
  the other tab answers, the text shows here as queued - "waiting for the other tab to pick it up"
  (`queuedForOtherTab`; its entry in `queued` carries `sentTo: 'another-tab'`) - with no time limit:
  a phone freezes every tab out of sight, and the other tab takes the message when it wakes (a
  timeout offered as "Not delivered" once handed one message to two runs). When it takes it, that
  run's own entry ("from another tab") takes this one's place - matched by its text, the oldest
  waiting one first, since the run there numbers its messages itself; shown once, not twice. A text
  the other tab refuses, or whose run ends without taking it (or whose tab closes), comes back as
  `undelivered`, to send again or drop. Switching to another conversation meanwhile offers nothing
  (the other tab may still take it). The
  other tab's MCP apps are not opened here (a frame would run that app a second time); its
  elicitation requests show marked `remote` and are answered there, and so do the model's
  questions (`questions[i].remote`): the card shows the question and its options without buttons
  ("Answered in the other tab, where the agent is running."). Its consent requests are shown - "It waits for an
  answer in the other tab" - and answered only there: `pendingApprovals` leaves them out, so no
  Allow / Deny buttons appear here. When the run ends, the chat is read again from what that tab
  saved. A tab that closes mid-run is noticed (its lock is freed): the answer is finished as it
  stood, marked as cut short, and the chat says so.
- **One run per conversation.** `run()` while the conversation runs elsewhere (or a second run in
  this tab) waits for it: `sessionBusy` (`{ heldBy: 'another-tab' | 'this-tab' }`) and "Waiting for
  the other tab to finish this conversation…" above the composer, and what you sent shows as queued
  (`sessionBusy.goal`) - "waiting for the other tab to finish" (`queuedForSession`; its entry in
  `queued` carries `session: heldBy`), not the steering "waiting for the agent's next step", and
  only while the wait lasts. Without a wait the sent turn shows at once anyway - a user message and a
  pending answer (`submitted`) - even before the run's `run.start`, which comes once the browser's
  lock manager has granted the session. It then goes, and reads the agent's memory only then - with the other run's
  turn in it. Stop ends the wait and nothing else: the run followed from the other tab goes on, and
  the text comes back to the composer. A saved chat keeps both turns in order: `useChatHistory`
  reads the stored record and writes the merged one in ONE IndexedDB transaction
  (`saveChat` / `ChatHistoryStore.putMerged`); when another tab saved the chat after this one read
  it, that record stays and this tab's own new messages go after it (`mergeChatRecord`) - told
  apart by identity, not by a count, so a reset or a trim here drops nothing there - each one
  BEFORE a stored turn that began after its own. That is the tab that saves late: a phone froze it
  once its run had given the session back but before its save, and the other tab ran the next turn
  and saved first; by when each turn began (`ChatMessage.startedAt`, the hook's clock at the run's
  `run.start` - one run of a conversation goes at a time, so the turn that began first is the
  earlier one) its turn keeps its place, and a reload shows them in the order they ran. A stored
  message without a time (a chat saved before it existed, a turn that failed before its run began)
  is never passed, nor one of the same time; nothing is dropped, doubled or moved among the stored
  ones. A turn this tab only followed from the other tab is never saved from here (it is marked
  `remote: true` on its `ChatMessage`s and that tab saves its own, unclipped); a turn of this tab's
  own is saved even when such a run reached this tab before its save began (a frozen tab, waking).
  A turn saved while it was answered is replaced later only while the stored message at its id is
  still that turn: ids count up in every tab, so a restored backup may hold another one there, and
  that one is kept.
  Reading the chat again never replaces this tab's own unsaved messages: when the other tab's save
  notice arrives, or a run this tab followed ends, while a turn of this tab's is in no saved record
  yet - even in the frame between its run's end and its save - that turn is saved first, merged
  onto the other tab's record, and the merged record is shown. The hook's reads and saves of the
  open chat go one at a time, each looking at the view as it is when its turn comes; nothing is
  saved while a run goes on here, nor while a record it read is still on its way to the screen.
- **What another tab changed appears without a reload:** a key stored or removed
  (`useCredentials().version` changes - re-query `hasKey`), a file written or deleted
  (`useVirtualFiles` re-reads its listing), a chat saved, deleted or cleared (`useChatHistory`
  refreshes the list and re-opens the open chat when it changed and nothing runs here), a lesson
  written or forgotten (`useAgent` calls `agent.reloadLearnedSkills()`; `learned` follows). A burst
  of changes there (a file per tool call) is one refresh here, ~100 ms after the last.

```tsx
const agent = useAgent({ model, memory: new IndexedDBStore(), credentials })
agent.remote // { running: true, runId } - the conversation's run in another tab
agent.isRunning // true meanwhile
agent.sendRemote('only the first chapter') // goes to that run (false: nothing to send it to)
agent.queued // [{ id, text, sentTo: 'another-tab' }] - until that tab answers (no time limit)
agent.stopRemote() // stops it
agent.send('...') // false - send / stop only ever touch THIS tab's run
agent.sessionBusy // { heldBy: 'another-tab', goal } - this tab's run waits for it
```

`stop()` and `send()` are local: they act on this tab's run (going, or waiting for the session) and
never on another tab's, so code that stops runs to clean up after itself - a panel the user left, a
model being unloaded - can call `stop()` safely. Reaching the other tab's run is explicit:
`stopRemote()` / `sendRemote(text)`. `<AgentComposer>` picks them while it follows a run of another
tab (and no run of this tab's waits): its send, Stop button and `/stop`. A run started with
`sessionRelay: false` in the core cannot be followed; with `sessionRelay: { control: false }` it can
be followed but not stopped or written to from another tab (`sendRemote` then comes back as
`undelivered`). The reducer's actions for it, for a host with a UI of its own: `remote-send` (`id`,
`text`) and `remote-answer` (`id`, `text`, `answer: 'taken' | 'refused' | 'unknown'`).

| Prop / option                             |                                                                                                                                                                       |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `watch` (`useAgent` option, default true) | follow the conversation's run in another tab; off: only a run of this tab's shows (a run started here still waits for the session - that is the core's `sessionLock`) |
| `showOtherTabs` (chat, default true)      | the notes above the composer: running in another tab, waiting for an answer there, that tab closed, this run waiting                                                  |

Nothing crosses without a `memory` the tabs share (a `MemoryStore` keeps each tab's conversations
apart), with the core's `sessionLock: 'off'`, or in a browser without `BroadcastChannel` / Web Locks.
The core's [security notes](https://github.com/dudko-dev/agents/blob/main/packages/agent-web/docs/security.md#several-tabs-what-crosses-and-who-can-post)
say what crosses between tabs and why consent does not.

**Another tab deletes or upgrades the database** (its "delete everything", a newer copy of the
site): the browser asks every open connection to close, and waits until each has. `ChatHistoryStore`
closes its connection at once, like the core's stores, so that tab is not held up; the next use opens
the database again - after a deletion a new, empty one (no chats; the next save starts it again),
after an upgrade by a newer copy an error until this page is reloaded. A page that must not write
again once another tab deleted everything stops its own saves (`useChatHistory({ enabled: false })`)
or reloads, as it would on that tab's notice.

Labels: `remoteRunning`, `remoteWaitingConsent`, `remoteGone`, `sessionBusy`, `queuedForSession`,
`queuedForOtherTab` (what this tab sent to the run in another tab, until that tab answers),
`fromAnotherTab` (the mark on a queued message, and on the note where it arrived, written from another
tab - `origin: 'another-tab'` on `QueuedMessageView` / `UserNoteView`).

## Model tiers, escalation and a replanner that failed

With `executorTiers` in the agent's config (core: a `light` and / or a `strong` executor model next
to the agent's own) each step runs on the model the planner rated it for, and a step that fails in
a way a stronger model could fix is retried on the next stronger one. The UI follows it:

- **A step** carries a quiet badge with its tier and model id (the badge's tooltip says why the
  step started there: planned, the default, or a fallback).
- **An escalation** is a line under the step - "Escalated: light → strong (reported a blocker)" -
  with what the failed attempt had written folded beneath it. The step's own text is the current
  attempt's only: the two are never joined.
- **Tool calls** of the attempt that was escalated stay in the step (they happened, and the
  stronger model continues from them), dimmed and tagged "attempt 1". A write the stronger model
  repeated and the core did not run a second time is tagged "not run again".
- **The summary** of the turn counts the escalations ("2 steps · 3 tool calls · 1 escalation").

Without tiers the core sends none of this and the UI shows none of it. `showTiers={false}`
(chat / message list / step list / tool call row) hides all of it.

**A replanner that failed** (the provider was down, or its answer did not parse) does not fail the
run: the core carries on with the plan it has. The step it ran after shows a warning -
"Replanning failed, continuing with the plan" (the provider's error is its tooltip) - and nothing
is put in `error`. `showReplanFailed={false}` (chat / message list / step list) hides it.

A step that ended **blocked** shows its summary, which may be the raw error of the model's call.
`labels.blockedText` (`(summary) => string`) puts it in your own words; left out, the summary is
shown as it is.

**A run that ended without an answer.** Two failures of the core come with a code next to the
text, in `agent.errorCode`: `'no-plan'` (the planner returned nothing readable - cut off by an
output cap, say) and `'no-answer'` (the model wrote no answer to a message that needed no tool).
The turn shows the core's English error text; a host that wants its own words (and language)
reads the code. A message that needs no tool is otherwise an ordinary streamed answer with no
plan above it.

```ts
step.tier // 'light' | 'standard' | 'strong' - where the step is now (undefined: tiers off)
step.model // that tier's model id
step.tierReason // 'planned' | 'default' | 'fallback' - why it STARTED where it did
step.escalations // [{ from, to, reason, model?, text? }] - text: what the failed attempt wrote
step.toolCalls[i].attempt // 1, 2, … on a call of an escalated attempt; none on the current one
step.toolCalls[i].replayed // true: not run again, answered from the earlier attempt
step.replanFailed // the replanner's error, when the call after this step failed
agent.replan // { mode, reason, byUser?, failed?, error? }
```

Labels: `tierNames`, `tierReasons`, `escalationReasons`, `escalated`, `escalatedAttemptText`,
`escalations`, `attemptTag`, `replayed`, `replayedTitle`, `replanFailed`.

## Subagents and helpers: the tree

A run can delegate: to a subagent the host defined (`createSubagentTool`, in-process or a Web
Worker) and, with `subagents: { dynamic: true }` in the agent's config, to **helpers the model
starts itself** (`spawn_subagent`) - which can start helpers of their own when `maxDepth` allows.
All of them are nodes of **one tree**, and the state holds it:

```ts
agent.subagents // SubagentView[] - every node of the run, at every depth, in start order
// each: { id, parentId?, depth, name, task, dynamic?, role?, tools?, profile?,
//         status: 'running' | 'done' | 'error' | 'stopped',
//         model?, tier?, usage, toolCalls, steps, activity, text, error?,
//         startedAt?, durationMs?, stepId? }
subagentTree(agent.subagents) // SubagentNode[] - the same nodes nested: { ...view, children }
```

- `parentId` is the subagent that started the node; the run's own subagents (depth 1) have none.
  The reducer reads it from the events alone: a subagent's own subagents arrive as nested
  `subagent.event` envelopes, and each level lands on its own node.
- `dynamic` marks a helper the model started; `role` is what the model wrote for it (model-written
  text - the components show it as plain text) and `tools` the tool names it was given.
- `usage` is everything spent **under** the node, its own helpers included: counted live from its
  `usage` events, then replaced by the total its end reports. `toolCalls` / `steps` are its own.
- `model` / `tier` are known when the child runs with model tiers (its steps say them).
- `startedAt` / `durationMs` need the hook's timestamps (it stamps every event).
- Events for an id whose start was never seen still give a node (with an empty `task`); a start
  that arrives late fills it in; a node whose parent is unknown is drawn at the top.
- Each assistant message keeps its own tree (`message.subagents`).

`<SubagentTree subagents onStop />` draws it as an indented list - under the step that delegated,
in `<AgentChat>` / `<MessageList>` / `<StepList>`. Each node shows who it is (a helper's role, a
static subagent's name and profile), its task, a status line - **status, model, tier, tokens, tool
calls, time** - what it is doing now (or its answer, or its error), the tools a helper was given,
and, while it runs, a **Stop** button (`useAgent().stopSubagent(id)`: only that node stops, its
parent is told and goes on). It wraps at phone width.

| Prop                             |                                                                            |
| -------------------------------- | -------------------------------------------------------------------------- |
| `subagents`                      | the flat list (`agent.subagents`, a message's)                             |
| `onStop`                         | a stop button on each running node                                         |
| `showUsage` (default true)       | the status line                                                            |
| `showTools` (default true)       | the tools each helper was given                                            |
| `renderSubagent(node, fallback)` | draw a node yourself (`node.children` are its subagents; return an `<li>`) |
| `labels`, `className`            |                                                                            |

`showSubagents={false}` (chat / message list / step list) hides the tree; `renderSubagent` is on all
three too. `<SubagentRow sub />` is one node on its own.

**A helper's consent request.** A helper asks through the run's own consent gate, so its request
is the user's to answer: it appears in `pendingApprovals` like any other, with
`subagent: { id, depth, name?, role? }`, and `<ToolApprovalPrompt>` says who is asking - "The
helper “researcher” wants to run …" (`showHelper={false}` shows the ordinary lead). A subagent
with a consent gate of its own is its host's business and is not lifted.

Without subagents the state and the markup are exactly what they were.

Labels: `subagentHelper`, `subagentStatus`, `subagentTokens`, `subagentTools`, `subagentNoTools`,
`approvalLeadHelper`, and `stopSubagent` / `subagentStopped` from the steering set.

## Pictures open in the page: the image viewer

A picture in the transcript - an attached image, a generated one, an image a tool returned - and
a picture previewed in the Files panel is a button. Click, Enter or Space opens it **over the chat, in the page**: fitted to the screen,
with the file's name, the other pictures of the same message one arrow away (← / →, the buttons,
a swipe on a touch screen; "2 of 5"), a click on the picture (or the Zoom button) to see it at
full size and pan it, and **Download** - a link with `download` and the file's name, so the
bytes are saved and nothing navigates. Esc, the close button or a click beside the picture
close it, and focus goes back to the thumbnail. It is a modal dialog (`role="dialog"`,
`aria-modal`, labelled by the file name): focus stays inside, the page behind does not scroll.
Nothing is opened in another window - no `target="_blank"`, no `window.open` - which matters in
an installed PWA (a new window is the browser, outside the app) and for `data:` URLs (a browser
may refuse one as a page). The picture is only ever an `<img>`: an SVG is never markup.

|                                                |                                                                                                                                                                       |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `imageViewer` (`<AgentChat>`, `<MessageList>`) | `true` (default); `false` keeps the old behaviour - a link that opens the picture in a new tab                                                                        |
| `renderImageViewer`                            | `(props: ImageViewerProps, fallback) => ReactNode` - the viewer your way; `fallback` is the built-in one                                                              |
| `<ImageViewer images index onIndex onClose>`   | the dialog itself (`ViewerImage` = `{ src, name, alt? }`), for a UI of your own; render it inside `.awr-chat` or an `.awr-theme` element for the tokens               |
| `<ImageThumb src name alt>`                    | the thumbnail button that opens it; it collects the pictures of the `.awr-msg` it is in. `<ImageViewerProvider enabled render>` sets how the thumbnails under it open |

Its motion is one short fade, off under `prefers-reduced-motion`. Classes `awr-imgbtn`,
`awr-viewer*`; the controls are 40 px. Labels: `imageOpen`, `imagePrevious`, `imageNext`,
`imageZoom`, `imageCount` (and `close`, `download`, `fileDownload`).

## Generated media and transcripts

With `media` in the agent's config (core: an image, a speech and / or a transcription model) the
run can write files and transcribe audio. The bytes are **never in the state**: a generated file
is in the workspace (`VirtualFileSystem`) at its `path`.

```ts
agent.media // MediaView[] | undefined - { kind: 'image' | 'speech', path, mediaType, bytes, model, references?, stepId? }
agent.transcripts // TranscriptView[] | undefined - { source, name, text, language?, durationInSeconds?, model }
message.media / message.transcripts // the same, kept on each assistant turn
step.media // the files that step's tool calls wrote
```

`<AgentChat files={vfs}>` shows them in the answer:

- **an image** inline (click to open it), **audio** as a native `<audio controls>` player. The
  file is read from `files` into an object URL that is revoked when the message goes away. Only
  the types the core generates are rendered (PNG, JPEG, GIF, WebP; its audio list) - anything
  else, **SVG included**, a file that is gone, or no `files` at all is a chip with the path;
- **a picture made with reference pictures** (`generate_image` with `images`: the person's photo,
  "like this") with a line under it that names them - "Reference: me.jpg" - or, when the image
  model takes none and made the picture from the text alone, "Not used - this image model takes
  no reference pictures: me.jpg". `media.references` is `{ used, count, paths }` (paths, never
  bytes; the full paths are the line's tooltip);
- **a transcript** as a folded "Transcript of memo.mp3" block, marked as what was said in the
  user's file: it is content, shown as plain text, never as markup.

`showMedia={false}` (chat / message list) hides both; `renderMedia(media, message, fallback)` draws
a file yourself. `<GeneratedMedia media files />` and `<TranscriptBlock transcript />` are the
parts on their own; `mediaFamilyOf(mediaType)` says `'image'`, `'audio'` or `undefined`.

**Usage.** A media call is not a token: `usage.mediaCalls` (and `imagesGenerated`,
`speechCharacters`, `transcriptionSeconds`) and `usage.decisionCalls` are carried through the
run's, the turn's and the conversation's usage, and `<UsageBadge>` shows "· 2 media calls · 1
decision call" when there were some (`showCalls={false}` hides them).

Labels: `mediaImage`, `mediaAudio`, `mediaFile`, `mediaReferences`, `mediaReferencesUnused`,
`transcriptOf`, `transcriptNote`, `usageMedia`, `usageDecisions`.

## Files written in a turn: chips, previews, the HTML frame

When the agent writes files (`createFileTools(files)`: `fs_write`; or `fs.writeFile` from the
sandbox), the answer shows them as **chips** under its text: name, kind, size, **open** and
**download**. Which files belong to a turn comes from the core's `file.written` / `file.deleted`
events, folded by the reducer:

```ts
agent.writtenFiles // WrittenFileView[] | undefined - { path, mediaType, bytes, writes, stepId?, by? }
message.writtenFiles // the same, kept on each assistant turn (and in a saved chat)
```

- a file written several times is **one chip** (`writes` counts them, the size is the last one);
- a file **deleted later in the turn has no chip**;
- a file a **subagent** or a helper wrote belongs to the parent's turn and says who wrote it
  (`by: { id, name, role? }`, shown as "by researcher");
- what the user uploads, an attachment, and a generated image (`media`, above) are not here:
  these are the files the run WROTE with the file tools.

The content is never in the state. A chip reads the file from `files` when it is opened; a file
that has since left the workspace keeps its chip, marked "no longer in the workspace", with
nothing to open. Without `files` the chips only name the files.

**Open** shows the file right there, one at a time:

- **text, Markdown, CSV, JSON, code** as source with line numbers - always text nodes, never
  markup. The first `previewChars` (20 000) characters; a longer file says it was cut. A long
  preview is folded with "Show the rest". Give `renderFileContent(file, text)` and a file you
  return something for gets a **Rendered / Source** switch - that is where your Markdown renderer
  goes (the package ships none); return `undefined` for the rest;
- **a picture** (PNG, JPEG, GIF, WebP - the types the core writes; **never SVG**, which is shown
  as its source) inline, and as the chip's thumbnail;
- **an `.html` file** in a sandboxed frame with a **Preview / Source** switch - see below;
- anything else (a PDF, a binary) has no preview, only the download.

```tsx
<AgentChat
  files={vfs}
  showFileChips // default true
  htmlPreview={{ scripts: false }} // the default; { scripts: true } | false
  renderFileContent={markdownFileContent} // from '@dudko.dev/agent-web-react/markdown'
  renderFile={(file, message, fallback) => fallback} // a whole chip
/>
```

`<FileChips written files />` is the part on its own (`showHeader`, `onShowFiles` for the "Show in
Files" link - `<AgentChat>` wires it to its Files panel -, `htmlPreview`, `renderFile`,
`renderFileContent`, `previewChars`, `defaultOpen`); `<FileChip>` is one chip, `<SourceView text
html? />` the numbered source, `fileKindOf(path, mediaType)` says `'html' | 'markdown' | 'csv' |
'json' | 'image' | 'code' | 'text' | 'file'`.

### The HTML preview is a security boundary

A page the agent wrote is **untrusted content**: the model may have been told what to write by a
web page it read, and your page's origin holds the key vault. So the preview never puts the file
into your document and never opens it by URL. `<SandboxedFrame>` draws it, and every line of the
following is a guard:

- **Sandbox, opaque origin.** `<iframe sandbox>` with `""` or `"allow-scripts"` - never
  `allow-same-origin`. The page cannot read your DOM, `localStorage`, `sessionStorage`, cookies or
  IndexedDB. No `allow-top-navigation` (it cannot navigate your tab; `<a target=_top>` does
  nothing), no `allow-popups` (`window.open` and `target=_blank` give nothing), no `allow-forms`,
  `allow-modals`, `allow-downloads`.
- **By `srcdoc`, not by URL.** A `blob:` URL made by your page carries your origin: opened
  outside the frame (a new tab) the same document would run as your application. `srcdoc` has no
  address to open. A page above 1 000 000 characters is not framed at all - source only.
- **No network.** A Content-Security-Policy with no network source: `default-src 'none'`, inline
  styles, `data:` / `blob:` images, `data:` fonts, and inline scripts only with `scripts: true`.
  `fetch`, XHR, `sendBeacon`, WebSocket, an `<img src=https://…>`, an external script or
  stylesheet, a form: none of them leaves.
- **The policy cannot be pre-empted.** It is given twice. Once as the first element of the
  document itself (right after a leading doctype, otherwise before everything - no `<meta>`,
  `<base>` or script of the document can come earlier, and a later policy of its own can only
  narrow ours). And once by inheritance: the document is not framed by your page directly but by
  a **shell document of ours** inside the outer frame, and a `srcdoc` document takes its parent's
  policy whatever its own markup says.
- **No self-navigation.** A frame may always navigate ITSELF - `location = …`, a clicked link,
  `<meta http-equiv=refresh>` - and neither the sandbox nor the document's own policy stops it;
  each is a request that can carry data in its URL. The shell's `frame-src 'none'` does: it is the
  embedding document's policy that governs where a frame may go. (The browser then shows its own
  error page inside the frame; nothing was requested.)
- **The host draws the chrome.** The label ("HTML written by the agent · sandboxed · no
  network"), the Preview / Source switch, the size button and the footer are in your document,
  outside the frame: the content cannot imitate or cover a control of the chat.
- **A fixed height.** `htmlPreview.height` (300, clamped to 120 - 800), doubled by the size
  button. The frame is never resized from inside: the component listens to no message.
- **Source is text.** Line by line, as text nodes.

**Scripts are off by default** (`htmlPreview={{ scripts: true }}` turns them on): a static render
is enough to look at a page, and the footer says which it is. With scripts on the page still has
an opaque origin and no network. `htmlPreview={false}` never renders HTML.

What it does **not** do, in this version:

- **Linked files are not loaded.** An `index.html` that refers to `style.css`, `app.js` or an
  image next to it is shown without them (the policy refuses anything that is not inline), and
  the footer names what was left out. One self-contained file previews fully.
- **A DNS lookup is not a request the policy sees.** A browser may resolve a host named in
  `<link rel=dns-prefetch>` without fetching anything. What could leak that way is only what the
  agent itself put into the page it wrote - never anything of your origin.

`<SandboxedFrame html scripts title label actions footer height>` is exported for anything else
untrusted you need to draw (the builders are too: `buildSandboxedDocument`, `sandboxedCsp`,
`sandboxTokens`, `withCspFirst`). Do not weaken it by adding sandbox tokens around it.

### Files an answer names

An answer that only NAMES files - "your photo is `/attachments/IMG_1756.png`", a search over the
workspace, a picture of an earlier turn - gets them as chips too, a group of its own under the
written ones ("2 files in this answer", label `filesNamed`): `showNamedFiles` (default: the value
of `showFileChips` - a host that hides file chips gets no new ones; needs `files`). What is read as
a path, exactly (`pathsNamedIn(text)`, pure):

- an inline code span whose whole content is an absolute path - `` `/attachments/a.png` `` (one
  or more backticks; the space inside each end dropped);
- a Markdown link or image destination - `[a](/media/a.jpg)`, `![a](/media/a.jpg "t")`,
  `[a](</notes/my notes.md>)` - percent-decoded.

Not read: a path in plain words, anything in a fenced code block (``` / ~~~: a command or an
example, not a file handed over), a URL (`https://…`, `//host/…`), a relative path. A path is one
line, at most 512 characters, no empty / `.` / `..` segment, no backslash or control character,
not a folder - and never normalised into another one. Each path then has to be a file of the
workspace's LISTING (`useVirtualFiles`: nothing is read or fetched to find out; `namedFilesOf`),
not one the answer wrote or a media file it made while those have their chips (a written file
whose chip is hidden - `showFileChips={false}` - is named like any other), in the order named,
each once, at most `NAMED_FILES_MAX` (12: a picture's chip reads its bytes for the thumbnail, and
an answer listing a folder of hundreds would read them all - the Files panel is the list; at most
`NAMED_FILES_SCAN_MAX`, 200, distinct paths are kept from one text). The scan is linear whatever
the text holds (one pass over the backticks; a link pattern that cannot backtrack across
brackets) and reads the first `NAMED_FILES_TEXT_MAX` (100,000) characters of an answer - about
25,000 tokens, more than an answer that hands files over is; past it the text is a dump, whose
paths are a listing. `<MessageList>` lists the workspace ONCE for all its answers' chips (the
written and the named), however many answers there are, and an answer's group is drawn only when
a path it names is in that listing. Nothing for an answer still being written or for the person's
message. A file shown and then deleted keeps its chip, as gone. A picture opens in the [image
viewer](#pictures-open-in-the-page-the-image-viewer) (with the other pictures of the answer) - or,
with `imageViewer={false}`, inline under the chips like any other preview; other kinds preview as
the written files do (SVG as source, HTML in the sandboxed frame); Download as today. `<NamedFileChips text files exclude max>` is the part on its
own; `<FileChips heading imagesInViewer>` what it draws with.

**A link in the answer itself.** `<WorkspaceFileLink path text>{words}</WorkspaceFileLink>` is
what a host's Markdown renderer (`renderContent`) draws for a link whose destination is a
workspace path (`workspacePathOf` of the percent-decoded destination - the same rules): the
link's words, link-styled (`.awr-filelink`), as a `<span role="button">` - focusable, opened with
a click, Enter or Space, and words that break across lines like the text around them (a
`<button>` is one box: a long link would move to the next line whole). Never an `<a href>`:
nothing is navigated to, no window opened, nothing fetched; a renderer should draw the words as
words - no link inside them (the package's `<Markdown>` makes none, [below](#markdown-answers)). Under `<MessageList files>` it reads
the transcript's ONE listing (no listing of its own per message; looked up by path in one map) -
which `<MessageList>` keeps only while `showFileChips` or `showNamedFiles` is on: with both off
there is no listing, and every link is its words. Only a file the listing has is a link - a path
it does not have, or no workspace, is the words as plain text. A click reads the file then: a
picture opens in the image viewer (in the dialog below while `imageViewer={false}`), any other
kind in the preview the chips use - HTML only in the sandboxed frame, text as text, SVG as its
source (or as your `renderFileContent` draws it, as the chips do) - in a modal dialog over the
chat (`.awr-filedialog`: Esc, the backdrop or Close; focus kept inside and returned to the link).
The dialog keeps the file it opened: one deleted meanwhile is said there (`fileGone`), and it
opens again only on a click; a picture that cannot be read opens the dialog saying so. A dialog
opened from inside another (a Markdown file in the preview linking another file) takes the keys
until it closes - Esc closes the top one only. Its accessible name is `fileLinkOpen(text, name)`

- the words and the file's name. `files`, `htmlPreview`, `renderFileContent` override what it
  takes from the transcript; the transcript's preview settings are read by an open dialog only,
  so a host's new `renderFileContent` each render does not draw the links again.

Labels: `filesWritten`, `filesNamed`, `filesCount`, `showInFiles`, `fileKinds`, `fileOpen`, `fileClose`, `fileLinkOpen`,
`fileDownload`, `fileBy`, `fileGone`, `fileNoPreview`, `fileCut`, `fileShowRest`, `fileShowLess`,
`fileRendered`, `fileSource`, `closePreview`, `fileLines`, `htmlFrameTitle`, `htmlSandboxed`,
`htmlNoNetwork`, `htmlSourceNote`, `htmlScripts`, `htmlLinkedFiles`, `htmlTooLarge`, `htmlTaller`,
`htmlShorter`, `htmlFrameName`.

## MCP Apps: a server's interface in the chat

With [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) (the stable extension
`io.modelcontextprotocol/ui`) a tool of an MCP server declares an HTML app that shows its result -
a list of flights to pick from, a chart, a form. The chat draws it **under the answer**, in a
sandboxed frame, and everything the app asks the host to do goes through the user.

```tsx
import { useMcpServers } from '@dudko.dev/agent-web-react/mcp'

const mcp = useMcpServers({ apps: true }) // declares the extension, reads the tools' apps
const agent = useAgent({ model, tools: mcp.tools }, { deps: [mcp.tools] })

<AgentChat controller={agent} mcpApps={mcp.apps} />
```

What the user sees:

- **The app, in host-drawn chrome.** "App from server “travel” · sandboxed" and the controls - open
  in panel, and a menu with Reload, Open in panel, Hide and a note on what the app cannot reach -
  are in your page, outside the frame. The app's tool call in the activity is tagged **app** and
  the summary counts it ("1 step · 1 tool call · 1 app"). Under the frame, a line lists what the
  app ran ("The app ran flights.refresh · flights.book (refused)").
- **Folded.** Hide leaves one line ("App from server “travel” · hidden" and **Show**).
  `appsCollapsed` starts every app folded.
- **In a panel.** On a wide chat the app moves beside it; on a narrow one (under `narrowWidth`) it
  is a bottom sheet; `appPanel={element}` renders it into a column of your page. The answer then
  says "open in the panel" with **Bring back**. Moving an app starts it again (a new frame).
- **What the app asks for, as the app's.** In the chat's consent area, beside the agent's own
  requests:
  - a **tool call** - "The app “travel” wants to run `flights.book`", its arguments, "Asked by
    the app, not by the agent. This tool changes data on the server “travel”." - **Allow once**,
    **Always allow**, **Deny**. It is the agent's own consent gate (`useAgent().approveAppToolCall`,
    the core's `approveAppToolCall`): the same rules and modes as the agent's own calls - under
    Auto (autopilot) nothing is asked, under Ask a write is, a per-tool rule (`'ask'` / `'deny'`)
    wins over every mode - and "Always allow" given to an app is the app's alone: that tool, that
    app (its resource), that connection of its server (`McpAppTool.serverId` - a server removed and
    another added under the same name inherits nothing), kept for the page's life (`useAgent`'s
    `appToolGrants`: a rebuilt agent or a remounted chat keeps it, a reload forgets it). It never
    outranks a refusal: a `'deny'` rule or Read-only added later still refuses. Read-only tools of
    its server run without a prompt. Denied, the app gets an
    error. While a request waits the frame says "waiting for you";
  - a **link** - "The app “travel” wants to open a link. Open it?" with the address, its **host
    highlighted**, and "Opens in a new tab, outside this chat." It opens only on **Open** (in a new
    tab, without an opener or a referrer); **Cancel** is an error for the app. Only `http(s)` links
    without credentials get that far;
  - a **message** - "The app “travel” wants to put a message in your message box", the text
    quoted. **Put in the message box** adds it to the message field as a draft: nothing is sent
    until the user sends it, and they can change it first. **Discard** is an error for the app;
  - a **file** (with `appDownloads`) - "The app “demo” wants to save a file to your device", the
    file's sanitized name highlighted, its type and size, and where the bytes came from (made in
    the app's frame, or read from its server). **Save file** saves it - this page does, through a
    `blob:` URL of its own and an `<a download>` it clicks once; **Cancel** saves nothing and the
    app is told (`isError`). Programs, scripts and web pages are refused before anyone is asked
    ([below](#what-an-app-may-ask-for-besides-a-tool-call));
  - a **request to the agent's model** (with `appSampling`) - "The app “demo” asks the agent’s
    model for an answer": the app's instructions and messages as plain text - exactly what the model
    would get, nothing of the chat - and "Up to 120 tokens." **Allow once**, **Always for this
    app** (its next requests are not asked about until the page is reloaded) or **Deny** (the app
    is told `-1`, MCP's "user rejected"). The answer goes to the app only: it is never in the
    transcript, the memory or the model's context; its tokens count in the header's total.

  **A prompt is drawn where the app is.** While the app is inline, its prompts are in the
  transcript, with the agent's. In the panel, the phone's sheet or full screen, they are drawn
  in THAT chrome - host-drawn, above the frame and outside its box (a flex item of the chrome's
  own, so the frame never covers it and it never scrolls away with the app's content; tall, it
  scrolls itself and the app keeps the rest) - and the transcript leaves them out: one card,
  answered where it is (the same buttons, the same queue, `renderApproval` / `renderAppRequest`
  apply there too). A request belongs to the FRAME that made it (`ApprovalView.app.frame`): two
  frames of one app each have their own. When a prompt appears in the chrome, the focus moves to
  its region (`appPromptsLabel`) - never to a button - and only when the person was in the app
  (its frame, its chrome) or nowhere: a prompt never takes the focus from the message box. Full
  screen stays full screen (Esc, Exit and the focus guards as before - the prompt is part of the
  dialog; full screen is one of the package's dialog layers, so Esc is its only while it is the
  topmost - a picture or a file opened over it takes the keys, one below it gets none). The "waiting for you" badge is a button that takes the focus to the prompt, wherever
  it is - the region, or this app's card in the transcript (`appWaitingFocus`).

  **An app's "yes" is armed.** The app chooses WHEN its request appears - while the person types,
  holds a key, or double-clicks something in the app - and its layout decides where. So every
  button that says yes to an app (a tool call's **Allow once** / **Always allow**, a link's
  **Open**, a file's **Save file**, sampling's **Allow once** / **Always for this app**, a
  message's **Put in the message box**) takes a press only once it has been on screen, uncovered
  and still for `PROMPT_ARM_MS` (500 ms), as a browser's own permission prompts do; until then it
  is `aria-disabled` and dimmed. It is disarmed again the moment it moves, is covered or leaves
  the screen, and the wait starts over. A click counts only when its press began after the
  arming (a pointerdown, or an Enter / Space keydown, on the button), a key repeat never counts,
  and a key that does not count is swallowed. The buttons that say no are plain - refusing is
  never delayed - and the agent's own consent cards are not affected. `<ArmedButton>` and the pure
  `createPromptArming` are exported for a host that draws its own cards.

  Guards: the prompt's box never meets the frame's, a pointer on it is the host's, never the
  app's; keys typed in the message box while an app asks on a timer, Space and Enter held, and a
  double-click on the app's top edge as the prompt appears approve nothing, and a real click after
  the arming does.

  One question per app at a time; an app cannot pile prompts up. The consent area keeps one
  order: tool calls (the agent's and the apps'), then what apps ask besides (links, messages),
  then the servers' [questions](#questions-from-mcp-servers-elicitation). An app's prompt does not
  stop the run's step clock: the run is not waiting for it. A question the server asks during an
  app's tool call (with `elicitation` on) is shown like any other. With `elicitation` on, a server
  on the 2025 revisions gets its calls one at a time (its question does not say which call it is
  about): an app's call the user allowed waits while a question of that server is open, and the
  app gets its answer once the question is settled; on 2026-07-28 it goes at once.

```ts
message.apps // AppView[] | undefined - { id, server, tool, toolName, resourceUri, input, result?, stepId?, by? }
agent.apps // the same, for the current run
step.toolCalls[i].app // the AppView id the call came with
approval.app // { server, tool, resourceUri } - an app asks, not the agent
```

| Prop (`<AgentChat>`)                  | Default  |                                                                                                                                                                                         |
| ------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mcpApps`                             | -        | the connection: `useMcpServers({ apps: true }).apps` (or `useMcp`'s, or the core's `ConnectedMcp.apps`). Without it no app is drawn                                                     |
| `showApps`                            | `true`   | draw the apps (chat / message list)                                                                                                                                                     |
| `appsCollapsed`                       | `false`  | start every app folded to one line                                                                                                                                                      |
| `appSandbox`                          | -        | `{ url, timeoutMs? }`: run apps on an origin of their own, behind your sandbox page on another origin ([below](#an-app-on-an-origin-of-its-own)). Without it, an opaque frame           |
| `appPanel`                            | `'auto'` | where "Open in panel" goes: `'auto'` (beside a wide chat, a sheet on a narrow one), `'sheet'`, an element of your page, or `false` (no panel)                                           |
| `appFullscreen`                       | `false`  | offer `fullscreen` besides `inline` (`hostContext.availableDisplayModes`): an app that declared it may ask for it right after a click or a key inside its frame ([below](#full-screen)) |
| `appDownloads`                        | `false`  | `ui/download-file` (`hostCapabilities.downloadFile`): a file the app hands the user, saved on **Save file**                                                                             |
| `appSampling`                         | `false`  | `sampling/createMessage` (`hostCapabilities.sampling`, never `sampling.tools`): the agent's model answers the app after the user allowed it (needs `useAgent().sampleForApp`)           |
| `onAppPanel`                          | -        | told when an app goes into the panel (`app`) or leaves it (`undefined`)                                                                                                                 |
| `renderApp(app, message, fallback)`   | -        | draw an app yourself                                                                                                                                                                    |
| `renderAppRequest(request, fallback)` | -        | draw a link / message / file / sampling request yourself                                                                                                                                |

The parts on their own: `<McpAppFrame app host variant? theme? defaultCollapsed? onOpenPanel?
onClosePanel? showCalls? allowFullscreen? renderPrompts? onDisplayChange? onFocusPrompt?>`
(`renderPrompts`: the app's pending prompts, drawn in its chrome while it is in the panel or full
screen - and with it a full-screen app stays full screen while it waits; `onDisplayChange(mode)`:
it went full screen or back inline; `onFocusPrompt`: the badge's click while the prompt is in the
transcript), `<McpAppLine app note action onAction>`,
`<AppRequestPrompt requests onAnswer(id, accept, { always? }) renderRequest?>`,
`useMcpAppHost({ connection, approve, approvals, sandbox?, downloads?, sampling?, sample? })` (what
`<AgentChat>` uses: `read`, `callTool`, `openLink`, `message`, `downloadFile` and `sample` (each
present only when on - absent, the app is not offered it), `requests`, `answer`, `draft`,
`isWaiting`, `pendingFor(app)` - its consent requests and other requests, what `renderPrompts`
draws -, `sandbox`; `isApprovalOfApp(approval, app)` is the match - by the frame a request
names, else by server and resource; `sample` is `useAgent().sampleForApp`), `<ArmedButton
onActivate armMs?>` and `createPromptArming(armMs?)` (an app's "yes", above; `PROMPT_ARM_MS`), and `<AgentComposer draft={{ id,
text }}>` (an accepted message, appended once per `id`, never sent). `<MessageList renderApp
showApps>` draws `message.apps`. A request is an `AppRequestView` - `kind: 'link' | 'message' |
'download' | 'sampling'`, with `link`, `text`, `download` (`AppDownloadView`: `{ name, mimeType?,
size, source }` - the bytes stay with the host) or `sampling` (the core's `AppSamplingView`: `{
server, resourceUri, messages: [{ role, text, images }], systemPrompt?, maxTokens,
requestedMaxTokens, temperature? }`).

**The frame's colour scheme.** An app is told the host's theme (`hostContext.theme`: `<AgentChat
theme>`, resolved for `"auto"`; `<McpAppFrame theme>`), and its frame is drawn in that scheme -
`light` or `dark`, fixed when the frame is drawn (a later theme reaches the app as
`ui/notifications/host-context-changed`; the frame is never reloaded for it). Every document of
ours between your page and the app declares that scheme - the frame element (`data-color-scheme`
and the stylesheet's `color-scheme`: light on white, dark on the chat's own `--awr-bg`),
the shell (`<meta name="color-scheme">`, `:root` and its frame) and, on an origin of its own, the
sandbox page (told by its URL's query, `?scheme=dark`; `frame-src` stays the path alone). A browser
paints an OPAQUE canvas behind a document whose scheme is not its frame element's, so without them
an app that is dark with a transparent body was drawn on a canvas that was not the chat's (white on
iOS). An app that declares no scheme still gets the browser's light canvas in a dark chat, so it
stays readable. `mcpAppColorScheme(value)` (only `light` / `dark`) and `MCP_APP_SCHEME_PARAM` are
exported; `buildMcpAppDocument(html, csp, scheme?)`, `buildMcpAppSandboxShell(url, scheme?)` and
`mcpAppSandboxPage(hosts, scheme?)` take it. Redeploy your sandbox page to get this: one that
reads no query draws a dark frame without the scheme.

**Apps of one server off.** `useMcpServers().add({ name, url, apps: false })` keeps that server's
apps off while the others' are shown (remembered with the server list, like `skills`;
`servers[i].apps`): nothing is declared to it, none of its apps is read or drawn, a tool it marks
for its app only is mounted for nobody, and its other tools are the model's, as plain tools.
`apps: true` turns them on for that server even when the hook's `apps` is off. The demo's add form
has "Show this server's apps" for it (the panel's switch is the default).

### An app is a security boundary

An app is third-party HTML **with scripts**, written by the server's author - not by the agent, and
not by you. Every line below is a guard:

- **Opaque origin** (the default; with `appSandbox`, [an origin of its own](#an-app-on-an-origin-of-its-own)
  instead). `<iframe sandbox="allow-scripts">`, never `allow-same-origin`, no navigation,
  popup, form, modal or download token, no `allow` attribute: the app cannot read your DOM,
  `localStorage`, `sessionStorage`, cookies or IndexedDB (the key vault), cannot navigate your tab,
  cannot open windows, and gets no camera, microphone, location or clipboard - whatever it asked
  for. By `srcdoc`, never by a URL of your origin.
- **Network only where its resource declared it.** The policy is built from the resource's
  metadata and nothing else: `connectDomains` for `fetch` / XHR / WebSocket, `resourceDomains` for
  scripts, styles, images, fonts, media. Nothing declared, nothing reached. Each origin is checked
  again here (`mcpAppOrigin`): a keyword, a scheme, a path, `*` or a `;` that would add a directive
  is dropped. Nested frames, workers, plugins, forms and `<base>` are refused whatever was declared.
- **WebAssembly compiles; code from strings does not.** The policy carries `'wasm-unsafe-eval'`
  (a tracer, a codec, a parser built to WebAssembly runs in the app's frame; the specification's
  default policy leaves it out, and a server cannot ask for it - it declares origins, not
  keywords). It adds no reach: a module calls only what the app's own script hands it, and the
  network is still `connect-src`. `eval`, `new Function` and string timers stay refused
  (`'unsafe-eval'` is never granted, declared or not).
- **No self-navigation, a policy it cannot pre-empt.** The app is framed by a shell document of
  ours: its policy is first in the app's own document AND inherited from the shell, and the shell's
  `frame-src 'none'` stops the app navigating itself (each navigation would be a request).
- **Messages from that frame only, through a relay of ours.** The shell relays between the app and
  your page by window, never the reserved `ui/notifications/sandbox-*` messages. Your page accepts
  only messages whose `event.source` is the frame it drew: an app writing to `window.top` directly
  is ignored.
- **An allow-list on the bridge.** `ui/initialize`, `ping`, `tools/call`, `ui/open-link`,
  `ui/message`, `ui/request-display-mode` (inline unless the host offers full screen - see below);
  size-changed and initialized notifications; and, only when the host turned them on,
  `ui/download-file` and `sampling/createMessage` (`MCP_APP_OPTIONAL_REQUESTS`). Everything else is
  "method not found" - no resource reads for the app, no model context. Nothing but `ping` before
  `ui/initialize`; the tool's input and result are sent once, after the app says it is
  initialized. Parameters are checked before the host sees them; at most `MCP_APP_MAX_IN_FLIGHT`
  (3) requests of an app wait at once. `hostCapabilities` says only what is on.
- **Consent for everything that acts** - tool calls through the agent's gate, links on the user's
  click, messages as a draft - labelled as the app's. A tool of another server, or one whose
  `visibility` leaves out `'app'`, is refused before anyone is asked.
- **The host draws the chrome; the host decides the height.** The label, the controls, the menu and
  every prompt are outside the frame - an app can paint a fake "Allow" inside its box, never on
  yours. Inline, its height is its whole wish (`ui/notifications/size-changed`): the frame has no
  scroller of its own, and the transcript is the ONE thing that scrolls - a finger over the app
  on a phone scrolls the chat. The wish is bounded by 120 px and a cap, `appHeightCap`: three
  heights of the chat's visible transcript (rounded down to 100 px), never less than 800 px and
  never more than 6000 - so a phone allows about 1800 px, a desktop window about 2400, and an app
  that grows forever stops there. The app is told the cap as `containerDimensions.maxHeight`
  (again in `host-context-changed` when the chat's size changes it, not on every pixel). While a
  frame is shown its cap only grows (`nextAppHeightCap`): a keyboard, a rotation or a relayout for
  a touch screen never gives an app that was drawn whole a scroller of its own; a new frame starts
  from the cap of its moment, and the app is told the cap again only when it grows. The
  chat's height is the smaller of the transcript's box and the window - a chat that is not given
  a height grows with its frames, and would otherwise raise the cap with each. An app's size
  reports are applied once per frame drawn (the last of them), so one that swings its height
  reflows the transcript at most once a frame. Only an app taller than the cap scrolls inside its
  frame, and the chrome then says so (`appTaller`) with **Open in panel** - and **Full screen**
  (`appFullscreenEnter`) where the host allows it (`appFullscreen`) and the app declared it.
  While a tall frame scrolls by, its head - the host's label and menu - sticks to the top of the
  transcript: an app cannot pass for the chat over several screens.

What it does **not** do, in this version:

- **The specification's dedicated origin, by default.** The 2026-01-26 revision asks a web host for
  a sandbox proxy on another origin with `allow-same-origin`; a library in your page has no second
  origin, and `allow-same-origin` on a `srcdoc` frame would be YOUR origin. So by default the app
  has an opaque origin: no storage, no cookies, and its requests carry `Origin: null` (its APIs
  must allow it). Serve the sandbox page on another origin and pass `appSandbox` to give it one
  ([below](#an-app-on-an-origin-of-its-own)). The resource's own `_meta.ui.domain` is not
  honoured either way: the host decides origins, a server does not.
- **WebRTC** is not governed by `connect-src` in Chromium: an app could reach a STUN server it
  names - with what it has (the tool's input and result, what the user typed into it), never
  anything of your page. Its CPU and memory are not limited.
- `ui/update-model-context`, `resources/read` for the app, picture-in-picture, tools in sampling
  (`sampling.tools`), the host's style variables. A teardown is announced to the app but not
  waited for.

### What an app may ask for besides a tool call

Three requests of the extension need the host to turn them on; each is off by default, each is a
consent boundary.

#### Full screen

`appFullscreen` offers `['inline', 'fullscreen']` in `hostContext.availableDisplayModes`
(`specification/2026-01-26/apps.mdx`, "Display Modes"). An app's `ui/request-display-mode` for
`fullscreen` is granted only when **all** of these hold, else it is answered with the mode it is
in (the specification: "Host MUST return the resulting mode (whether updated or not)"):

- the app declared it in `appCapabilities.availableDisplayModes` at `ui/initialize` (an app that
  declared nothing stays inline - the specification lets a host decline it);
- **the user just acted inside its frame**: the frame's element has the focus (a click or a key in
  a frame focuses it) and the page has transient user activation (`navigator.userActivation`; an
  activation inside a frame reaches the pages above it for a few seconds). The specification asks
  for no gesture; a browser asks the same of its own Fullscreen API, and an app taking over the
  chat unasked is an app that can dress up as the chat. `appGestureOf`;
- the app does not wait for the user (a prompt must never be under it).

Then the app fills the chat panel (the whole viewport on a window up to 640 px wide - a phone) in
the host's chrome: "App from server “demo” · sandboxed · full screen", and **Exit full screen**
(Esc). The focus moves to that button and stays inside the dialog (`role="dialog"`, `aria-modal`); its place
in the transcript is kept. Esc works while the focus is on the host's chrome - inside the app's
frame the keys are the app's, which the browser gives your page no way to see - so the button is
always there; the demo's board takes Esc back itself. `inline` is always granted (the way back
needs no gesture). Each change reaches the app as `ui/notifications/host-context-changed` -
`displayMode`, and `containerDimensions` (fixed `width` / `height` full screen, `maxHeight` the
inline cap, `appHeightCap`); a reload starts it inline again. **Picture-in-picture is not offered**: a frame that floats
over the chat while the user does something else is the easiest place for an app to pass for the
host's own interface - a fake prompt, a fake composer - and it would have to stay clear of the
prompts it may cause. An app asking for `pip` is answered with its current mode.

#### A file to save

`appDownloads` adds `downloadFile` to `hostCapabilities` (the draft revision's `ui/download-file`):
the app hands the host ONE file per request - an `EmbeddedResource` (`text` or base64 `blob`) or a
`ResourceLink` - and the user is asked. The guards (`appDownloadOf`, `appFileNameOf`,
`appDownloadRefusal`, `resolveAppDownload`, `saveAppFile`):

- **The name** is the last segment of `resource.uri` (a link: of its URI, else its `name`),
  percent-decoding undone and split again, without what cannot be seen (bidirectional overrides,
  zero-width), with `<>:"/\|?*` and control characters replaced, no leading dots (a hidden file),
  no trailing dots or spaces, not a Windows device name (`CON` → `_CON`), at most 100 characters
  with the extension kept; `download` when nothing is left. That is what the prompt shows and what
  the file is saved as.
- **Refused before anyone is asked:** programs, scripts, installers, shortcuts and disk images
  (`.exe .bat .cmd .msi .ps1 .vbs .js .jar .sh .app .dmg .deb .apk .lnk .reg .py …`,
  `MCP_APP_REFUSED_DOWNLOAD_EXTENSIONS`) and documents a browser runs scripts in when opened (HTML,
  SVG, XML) - by the name's extension AND by the declared type (`text/html`, `image/svg+xml`, any
  `…+xml`, `MCP_APP_REFUSED_DOWNLOAD_TYPES`). An SVG export is refused for that reason: offer PNG.
- **At most 20 MB** (`MCP_APP_MAX_DOWNLOAD_BYTES`), checked on the text and on the base64 before it
  is decoded.
- **A linked file is read through the connection**: `resources/read` on the app's OWN server (the
  core's `apps.readResource`), never a fetch of its URI - an `https://` link to elsewhere is asked
  of that server, which does not have it, and nothing leaves the page. The type the SERVER gives
  it is judged again. Read before the prompt, so the prompt shows the real size.
- **Saved by your page, on the click:** a `Blob` of type `application/octet-stream` (never
  rendered or sniffed as a page), a `blob:` URL of your page, an `<a download>` it makes and clicks
  once, the URL revoked a minute later - no navigation, no `data:` or `javascript:` URL. The app's
  frame has no download token and never gets one.
- Denied, or not saved: `{ isError: true }` (the SDK's `McpUiDownloadFileResult`); refused by the
  rules: a JSON-RPC error (`-32602`, "Policy violation: …").

#### An answer of the agent's model

`appSampling` adds `sampling: {}` (never `sampling.tools`) to `hostCapabilities`, and the app's
`sampling/createMessage` (MCP's `CreateMessageRequest`) is answered by the agent - the core's
`Agent.sampleForApp` (`useAgent().sampleForApp`), which holds the rules (docs of the core:
`docs/capabilities.md`, "An app asks the model"): text messages (images only for a model known to
read them), no tools, at most 16 000 characters, `maxTokens` lowered to 1024, 5 requests a minute
and 30 in all per app; checked and counted BEFORE the user is asked, so an app cannot stack
prompts. The prompt shows exactly what the model gets. **Always for this app** is kept by the page
(`useMcpAppHost`) until it is reloaded - under every approval mode, autopilot included, an app's
sampling asks unless the user chose it. The model's answer is returned to the app and is in no
message, no event and no memory; the tokens arrive as a `usage` event of phase `'app'`, which the
reducer adds to `totalUsage` only - never to a run's `usage` or an answer's.

### An app on an origin of its own

By default an app runs in the opaque frame above. Opt in, and it runs on an origin of its own -
`localStorage`, IndexedDB and cookies of its own, a real `Origin` on its requests that an API can
allow by name - behind a **sandbox page** you serve on ANOTHER origin: the specification's
"sandbox proxy" (`specification/2026-01-26/apps.mdx`, "Sandbox proxy").

```tsx
<AgentChat
  controller={agent}
  mcpApps={mcp.apps}
  appSandbox={{ url: 'https://apps.example.com/sandbox/v1' }} // timeoutMs?: 5000
/>
// The hook on its own: useMcpAppHost({ connection, approve, approvals, sandbox: { url } })
```

`url` is the base: an app's frame loads `<url>/<policy>`, where `<policy>` is the app's declared
origins (base64url, one path segment). `{server}` in the HOST NAME gives each server an origin of
its own - `https://{server}.apps.example.com/sandbox/v1`; the server's name (the key you gave it)
must then be a lowercase DNS label, and you need a wildcard certificate (`*.apps.example.com`).

**Serving the page.** `@dudko.dev/agent-web-react/mcp-app-sandbox` is a framework-free entry (no
React, no core, no import at all) for the server: `mcpAppSandboxResponse(request, { path, hosts })`
takes a `Request` and returns the `Response` - a Cloudflare Worker, Deno, Bun or Node 18+ serves it
as it is (the demo's `apps/app-sandbox` is a whole Worker around that one call). `hosts` are the origins of
the pages that may use it: exact origins (`https://chat.example.com`, `http://127.0.0.1:4173`) or
a pattern with ONE `*` in the first label (`https://*-preview.example.workers.dev`; the `*` is one
run of `[a-z0-9-]`, no dot), separated by spaces, commas or lines. An entry that is neither, or no
entry at all, makes every page a 503: a sandbox nobody may frame is a configuration error.

What it answers:

| Request                                                                                                                            | Answer                         |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `GET` / `HEAD <path>/<policy>`                                                                                                     | the page (`mcpAppSandboxPage`) |
| a `<policy>` that is not exactly what the host writes (another encoding, a key more, an entry that is not an origin, more than 32) | 400                            |
| another method                                                                                                                     | 405, `Allow: GET, HEAD`        |
| any other path (`<path>` itself included)                                                                                          | 404                            |

The page's headers (`mcpAppSandboxHeaders`) - serve them exactly, or the boundary is not there:

| Header                    | Value                                                                                                                                                                                                                                                                | Why                                                                                                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Security-Policy` | the app's policy (`default-src 'none'`, scripts / styles inline, WebAssembly (`'wasm-unsafe-eval'`, never `'unsafe-eval'`), its declared origins only, `frame-src 'none'`, `worker-src 'none'`, `form-action 'none'`, `base-uri 'none'`) + `frame-ancestors <hosts>` | the app's frame inherits it, and so does every document the app can reach on that origin; only your pages may frame it (a pattern is widened to `https://*.<rest>` here: CSP cannot say "one label"; the page's script holds it to one) |
| `X-Content-Type-Options`  | `nosniff`                                                                                                                                                                                                                                                            |                                                                                                                                                                                                                                         |
| `Cache-Control`           | `no-store`                                                                                                                                                                                                                                                           | a policy is never served from a stale copy                                                                                                                                                                                              |
| `Referrer-Policy`         | `no-referrer`                                                                                                                                                                                                                                                        |                                                                                                                                                                                                                                         |
| `X-Robots-Tag`            | `noindex, nofollow`                                                                                                                                                                                                                                                  |                                                                                                                                                                                                                                         |
| `Permissions-Policy`      | `camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=(), serial=(), midi=()`                                                                                                                                                               | no permission, whatever an app asks for                                                                                                                                                                                                 |

Add HSTS on a real domain. Do not add `X-Frame-Options` (`frame-ancestors` decides).

**How it is put together**, from your page down:

```
your page
└ <iframe sandbox="allow-scripts allow-same-origin" srcdoc=SHELL>       your origin; ours, no script
   SHELL: script-src 'none'; frame-src = the sandbox page's exact URL (the path)
   └ <iframe sandbox="allow-scripts allow-same-origin" src=<url>/<policy>?scheme=dark|light>
                                                                         the sandbox origin
      the page: its policy header; relays messages
      └ <iframe sandbox="allow-scripts allow-same-origin">                  the sandbox origin
         the app, written into it (document.write): it inherits the policy
```

The handshake is the specification's: the page sends `ui/notifications/sandbox-proxy-ready`
(content-free, to each window above it), yours answers once with
`ui/notifications/sandbox-resource-ready` (`{ html, csp }`), and from then on the page relays every
other message between your page and the app - never a `ui/notifications/sandbox-*` one. The page
takes the app only from a window above it on an allowed host origin, posts to that window's exact
origin and to its own, and ignores a `sandbox`, `csp` or `permissions` in the message: its header
is the policy, and nothing is granted.

**Why the guards are where they are.** The app is same-origin with the sandbox page, so it can
reach into it - run code there, add a link and click it. A frame may always navigate ITSELF, and
only the policy of the document that embeds it decides where to. So:

- the app's network policy is a HEADER of the sandbox page, built from the URL's PATH: the app's
  frame inherits it, the page's own realm has it (a `fetch` through the page is held the same),
  and a fresh copy of the page has it too. A query would not do - see the next point;
- your page frames the sandbox page through a shell of ours whose `frame-src` is that page's
  exact URL (a source with a path matches that path only, and ignores the query). Without it, a
  hostile app navigates the sandbox page to any address - a request to an origin it never
  declared (the shell refuses it; without the
  shell, Chromium sends it). With it, the only place it can send the page is the same URL - which
  loads the page again and sends a second `sandbox-proxy-ready`: your page takes that as the app
  having reloaded its frame, and stops it ("The app reloaded its frame, so it was stopped. Reload
  it to start again.");
- your page accepts a message only when it comes from the sandbox page's window (`event.source`)
  AND the sandbox origin (`event.origin`), and posts to that origin, never `*`;
- the frames' sandbox flags are drawn on YOUR side (the shell's frame, the page's frame), out of
  the app's reach: it can lift its own frame's `sandbox` attribute (same origin as its parent),
  and gets no more than the page has - scripts and an origin; no top navigation, popups, forms,
  modals, downloads.

**Refused, and the fallback.** A sandbox URL on your page's own origin (`allow-same-origin` would
hand the app your storage and the key vault), not `https://` (`http://` only on `localhost` /
`127.0.0.1`; CSP cannot name `[::1]`), with credentials, a query or a fragment, or a path a policy
cannot name; `{server}` outside the host name, twice, or for a server name that is not a DNS
label; a policy too long for a URL (more than 4096 characters of origins); a page without an
origin of its own. Each is said once in the console, and the app runs in the opaque frame. So it
does when the sandbox page does not answer the handshake within `timeoutMs` (default 5000 ms, or
1 s after its frame has loaded - an error page, a refused `frame-ancestors`): that origin is not
waited for again on this page (an app's **Reload** tries again). Falling back is safe - the opaque
frame is the stricter of the two - and visible: the header says "sandboxed", not "sandboxed on its
own origin", and the menu says why ("Not on an origin of its own (the sandbox page did not
answer): …"). An app that needs its storage may not work there.

**What one origin for all costs.** Apps on the same sandbox origin are same-origin with EACH
OTHER: they share storage, and while two are on screen one can reach into the other's document
(its frames are reachable through `window.top`) and act as it - including asking the user in its
name. With a single URL for every server, that is every app of every server. `{server}` gives each
server its own origin (two apps of the same server still share one). And the sandbox origin's
SITE: on a subdomain of your site (`apps.example.com` beside `chat.example.com`), cookies set for
the whole site (`Domain=example.com`) are the app's to read and to set. Use a domain of its own
when your site has such cookies.

Labels: `appFrom`, `appSandboxed`, `appSandboxedOrigin`, `appSandboxOrigin`, `appSandboxFallback`,
`appSandboxReasons`, `appSandboxBroken`, `appWaiting`, `appWaitingFocus`, `appPromptsLabel`, `appTag`, `appsCount`, `appLoading`, `appFailed`,
`appUnavailable`, `appHidden`, `appShow`, `appMenu`, `appReload`, `appOpenPanel`, `appTaller`, `appHide`,
`appServedBy`, `appInPanel`, `appBringBack`, `appClosePanel`, `appPanelNote`, `appFrameName`,
`appRan`, `appRefused`, `approvalLeadApp`, `approvalFromApp`, `appLinkLead`, `appLinkNote`,
`appLinkOpen`, `appCancel`, `appMessageLead`, `appMessageNote`, `appMessageAccept`,
`appMessageDiscard`, `appFullscreenBadge`, `appFullscreenExit`, `appFullscreenEnter`, `appFullscreenKey`,
`appDownloadLead`, `appDownloadType`, `appDownloadSize`, `appDownloadSource`, `appDownloadNote`,
`appDownloadSave`, `appSamplingLead`, `appSamplingSystem`, `appSamplingRole`, `appSamplingImages`,
`appSamplingTokens`, `appSamplingNote`, `appSamplingAllow`, `appSamplingAlways`, `appSamplingDeny`.

## The decision model's note

With `decisionModel` in the agent's config a small model answers the replanner's continue / finish.
Each question it was asked leaves a quiet line under the step it followed:

- "decision model: continue (0.93)" - its answer was used;
- "decision model fell back: low confidence (0.41 < 0.8)" - the ordinary model call ran instead
  (also: an answer that is not an option, a timeout, an error).

```ts
step.decisions // DecisionView[] | undefined - { point, accepted, choice?, confidence?, threshold, reason?, durationMs, model? }
agent.decisions // the ones asked before any step existed
agent.replan?.confidence // set when the decision model made the last replan decision
```

`showDecisions={false}` (chat / message list / step list) hides the lines; `decisionNote(view,
labels)` is the sentence itself. Labels: `decisionAccepted`, `decisionFellBack`, `decisionReasons`.

## Web search results

`web_search` (core: `search` in the config) is an ordinary tool call. Its row gets a readable
result under it: the query, then each result as **title + host** - the title a link that opens in
a new tab with `rel="noopener noreferrer"` - and its snippet. Titles and snippets are third-party
text: they are rendered as plain text, never as HTML or Markdown, and a result whose address is
not `http(s)` is left out. "2 left out by the web access policy" / "list cut short" follow when
the core says so. `showSearchResults={false}` (chat / message list / step list / tool call row)
keeps the plain row; `webSearchOf(output)` is the parser.

Labels: `searchQuery`, `searchNoResults`, `searchFiltered`, `searchTruncated`.

## The agent's notebook, and what it fetched

With `learning` in the agent's config (core: `learning: true`, or `{ store: new VfsSkillStore(files) }`
to keep lessons as `SKILL.md` in the workspace) the agent writes down what it figured out. The UI
follows it:

- **The turn** says what the agent learned in that answer ("learned: image-format-jpg") and, with
  `egress`, what it fetched - each request with its status, a refused one with the reason
  ("refused: not on the allow list"). Hide it with `showLearned={false}` (chat / message list).
- **`<LearnedSkills />`** is the notebook itself: each lesson with when it applies, its revision
  and where it came from (the sources it named, the pages it read), and a button to forget it.
  Place it anywhere - a settings panel, a sidebar (`slots.sidebar`). Props: `controller`
  (default: the provider's), `lessons` (to show your own list), `onForget` (default
  `controller.forgetSkill`; `false` = read-only), `showSources`, `hideTitle`, `empty`, `labels`.
- **State:** `learned` (the notebook, `LessonView[]`) belongs to the agent, not to a conversation -
  it survives `reset` and a chat switch, and the hook re-reads it whenever the agent is rebuilt (so
  a store that persists brings its lessons back). `learnedNow` / `fetches` are the current run's;
  each assistant message keeps its own `learned` / `fetches`. `useAgent().forgetSkill(name)`
  deletes one.

Labels: `learnedNow`, `fetches`, `fetchRefused`, `notebookTitle`, `notebookEmpty`, `notebookForget`,
`notebookRevision`, `notebookFrom`.

## Tool cards: a call drawn in the answer

Most tool calls belong in the activity, folded once the answer is done. A few the user should see
without opening it - a fact the app remembered about them, an order placed - each with a way to take
it back. `renderToolCard(call, message)` on `<AgentChat>` / `<MessageList>` draws them in the answer
itself, between the activity and the text (where MCP Apps go): it is called for every tool call of an
assistant turn, in order, and what it returns is drawn - `null` / `undefined` for the calls that get
no card. Nothing is drawn without it; `showToolCards={false}` hides them. A saved chat keeps its tool
calls (`message.steps`), so the cards come back with it.

`<MemoryCard>` is one such card, for an app that keeps facts about the user (its own store and tools:
the package keeps no memory) - what happened (`kind`: `saved`, `updated`, `forgotten`), the fact as
text (`text`, never markup), and Undo (`onUndo`; the host does the work). `undone` - which the host
knows from its store, so it holds after a reload and in another tab - puts "Undone" in place of the
button; `problem` says why an Undo did not go through. The button is 40 px tall on a phone.

```tsx
<AgentChat
  renderToolCard={(call) =>
    call.name === 'remember_fact' && call.ok !== false && call.status === 'done' ? (
      <MemoryCard
        kind="saved"
        text={(call.output as { fact: string }).fact}
        undone={!facts.has((call.output as { id: string }).id)}
        onUndo={() => facts.remove((call.output as { id: string }).id)}
      />
    ) : null
  }
/>
```

Labels: `memorySaved`, `memoryUpdated`, `memoryForgotten`, `memoryUndo`, `memoryUndone`.

## Attachments: images, PDFs, files, URLs

What the composer does with each file:

| Kind                            | Goes to the model as                                                                           | When the model can't take it                        |
| ------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| text (`.md`, `.json`, `.ts`, …) | inlined into the goal, fenced                                                                  | — (every model reads text)                          |
| image                           | a file part (downscaled to ≤ 1568 px / 1.15 MP first; the chip says "downscaled from 13.1 MB") | refused with a sentence the user can act on         |
| PDF                             | a file part                                                                                    | converted with `convertFile` if given, else refused |
| other                           | a file part                                                                                    | `convertFile`, else refused                         |

"Can't take it" comes from the core's `agent.capabilities` (`images`, `pdf`,
`files`: true / false / unknown). Unknown means _try_: if the provider refuses,
the run fails with an `AttachmentsNotSupportedError` naming the model and what
to do instead — never a raw provider error.

Images are downscaled because providers bill images by their pixel size and
resize anything larger themselves; a 12 MP phone photo costs the same tokens
as its 1.15 MP version but uploads ten times slower.

The size cap (`attachments.maxBytes`) is checked on what goes, so a photo larger than the cap is
downscaled and sent, and a PDF the host converts (`convertFile`) goes as its text - neither is
refused for the size of its original. Which bound applies when:

| What                                                                                                   | Judged before it is read                                                                                                                                                                            | Judged on what goes                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| an image the composer downscales (not GIF / SVG, `imageMaxDimension` not `false`)                      | its bytes by `maxSourceBytes` (50 MB; never below `maxBytes`), its pixels by `imageMaxSourcePixels` (200 MP) when its header says them (PNG, JPEG, WebP) - a decoded picture takes ~4 bytes a pixel | the result by `maxBytes`: a picture the browser could not decode goes on as it is and is held to the cap (a HEIC on a browser that has no decoder for it, say) |
| a file the host converts (`convertFile`: a PDF with `convert: 'always'`, a kind the model cannot take) | its bytes by `maxSourceBytes`                                                                                                                                                                       | the text by `maxBytes` (its UTF-8 bytes); one the host did not convert after all (`undefined`) goes as it is, by its own size                                  |
| everything else (text, PDF without a converter, other files, GIF, SVG, any image with downscaling off) | its bytes by `maxBytes`, as it is                                                                                                                                                                   | -                                                                                                                                                              |

One message has limits of its own, so that a batch never meets the provider's request-size
error: at most `maxImages` pictures (20) and `maxTotalBytes` (20 MB) of attachments together -
what they carry: a picture as downscaled, a converted file as its text, a text file as itself.
They count what the composer already holds plus each file as it is added ("+", paste or drop,
one batch after another); a file that does not fit is left out and said (`tooManyImages`,
`messageTooLarge`: its name, up to three), the others are kept, and nothing reaches the
provider. A picture past the count is not even read. A data part travels base64-encoded (a third
larger on the wire): a provider whose limit counts the encoded request (Gemini's 20 MB of inline
data) wants a `maxTotalBytes` of about 14 MB. `messageOverLimit(inMessage, next, bounds)` is the
rule.

What a host keeps of a converted file's original is the host's business: the composer hands it
to `convertFile` (with `{ chat }`, the chat whose box it goes into, when several are answered at
once) and attaches the text. A `ConvertedFile` may also say the chip's `note` (instead
of `convertedFrom`) and carry `images` - pictures that go with the text, such as the pages of a
scanned PDF, each `{ name, blob }` (the blob's `type` an `image/*`): every one is attached as if it
were an image of "+" - its pixels by `imageMaxSourcePixels`, downscaled to `imageMaxDimension` /
`imageMaxPixels`, counted against `maxImages` and `maxTotalBytes` (one past them is left out and
said), saved under `/attachments/` with the message. When the model cannot take pictures
(`capabilities.images === false`), none is attached and the refusal is said; the text goes alone -
so a host should say in the text what the pictures are, and decide before converting whether to
make them at all. A refusal is a sentence: `tooLarge` (with the bound that
was broken, in MB) or `tooManyPixels`. The defaults are `ATTACHMENT_BOUNDS`, and the decision is
`attachmentOverLimit(file, stage, transform, bounds)` with `attachmentTransformOf({ kind,
mediaType, imageMaxDimension, converts })`, and `messageOverLimit` - pure helpers, exported for
a composer of your own; `imageSizeOf(blob)` reads a picture's size from its header (a few small
reads, nothing decoded; `undefined` for other formats). A chip shows its attachment's note under
the name (`.awr-file__note`: `downscaledFrom`, `convertedFrom`); `renderAttachment` draws the
chip yourself. A picture re-encoded on the way loses its metadata (EXIF: the place, the camera);
one already within 1568 px / 1.15 MP goes as it is, byte for byte.

The core also takes URLs: `agent.run(goal, { files: [{ data: new
URL('https://…/report.pdf') }] })` — providers that accept links fetch them
themselves; for the rest the AI SDK downloads them (from a browser: subject to
CORS).

### A limit on the message box: long pastes as files

`longText: { maxInputChars: 4000 }` (composer, or `<AgentChat composer={{ longText }}>`; off by
default - a host that does not set it gets the box it had: no limit, no counter, nothing routed)
gives the box ONE limit, counted in UTF-16 code units (what the counter shows: a letter is 1, an
emoji 2, a line break 1 - a pasted CRLF becomes one LF, as a textarea holds it). The rule: **one
character typed into a full box is not inserted (typing stops); any longer text that would take the
box over the limit is never cut - the whole of it becomes a text attachment.** There is no
`maxLength`: the browser's cuts silently (an Android keyboard's clipboard chip, the phone's own
dictation, an IME's commit, a text expander), and Safari counts it in graphemes. What each way in
does:

- **Typing** (`beforeinput` `insertText` of one character, `insertLineBreak` / `insertParagraph`):
  stopped at the limit - cancelled, nothing else happens. One character is one grapheme
  (`isOneCharacter`: a letter, an emoji with its modifiers).
- **A paste** (Ctrl+V / Cmd+V, a context menu, a phone's paste): the `paste` event, then
  `beforeinput` `insertFromPaste`. One that fits - what is there, minus the selection it replaces,
  plus the paste (`insertionFits`) - is inserted; one that would go over is NOT inserted and never
  cut: the whole text becomes a text attachment `pasted-2026-11-30-140509.txt` (`longTextName`;
  `-2`, `-3`… when the message already holds that name), shown as "Pasted text · 12,345
  characters" (`pastedText`; its tooltip is the text's beginning) with the usual remove. The box
  stays as it was. A paste with files keeps the file path. `.txt`, not `.md`: it is plain text as
  it was given - a paste of code or a log is no document - and every reader of the workspace takes
  it as text.
- **Anything else the browser lets the composer cancel** - a drop (`insertFromDrop`), a keyboard's
  clipboard chip or suggested word and the phone's own dictation (`insertText` of more than one
  character), a yank (`insertFromYank`) - the same as a paste, decided in `beforeinput`: the box
  never holds it, not even for one event.
- **What cannot be cancelled** - an IME's composition (judged when it ends: while it composes the
  box is the IME's), a spelling fix (`insertReplacementText`: what it replaces is not the
  selection), a `beforeinput` that is not cancelable: judged after it, in `onChange` and at
  `compositionend`. When the box went over the limit, the part that was inserted (`overflowOf`:
  between the common start and end of the box before and after, never splitting an emoji) is
  taken back out - the box goes back to what it was - and attached whole; one character is just
  dropped. On a phone whose keyboard composes every word, a word typed into a full box therefore
  becomes a small file rather than being cut.
- **A dictation** (the composer's mic) whose words would take the box over the limit goes the same
  way, whole - even one word: `dictation-….txt`, "Dictated text · N characters" (`dictatedText`).
  So does a `draft` (an MCP app's message). Several final phrases in one recognizer event all land.
- **The bounds**: the attachment is held to `maxBytes` and the message's `maxTotalBytes` like any
  file; over them it is refused in words (`tooLarge`, `messageTooLarge`), never truncated. With
  `attachments={false}` a long text is refused in words (`longTextRefused`).
- **The counter**: from 90% of the limit (`INPUT_COUNTER_FROM`, `inputCounterShown`), "3,650 /
  4,000" (`inputCount`, titled `inputLimit`) under the end of the box, in the warning colour when
  full; the box is `aria-describedby` it only while it shows. `showInputCounter={false}` hides it.
- **The polite live region** (always there with a limit): "Pasted text attached as a file: N
  characters" (`pastedAsFile`, `dictatedAsFile`) when a text became a file - the box did not change,
  so nothing else would say it -, else `inputLimitReached` at the limit ("… A longer paste is
  attached as a file."), or `inputLimitFull` with attachments off (no file is promised). Never every
  keystroke.
- **What the model gets** - opt-in: `excerptChars` (the app and the demo set 4,000), and only for
  an agent with the core's `createFileTools` over the same `files` (the note names `readTool`,
  default `fs_read`; give `ws_read` for `createFileTools(vfs, { prefix: 'ws_' })`). Then
  `withAttachments(text, files, { excerptChars, readTool })`: a text attachment longer than
  `excerptChars` that was saved in `files` goes as its BEGINNING - cut at a line's end in the second
  half of the bound (`textExcerpt`) - a note (`excerptNote`: how many characters and lines of how
  many, counted as `fs_read` counts them - a last line break starts no line, `lineCountOf` - and
  "read on with fs_read from line N") and the file's path, named once in the block's heading;
  never the whole text. Without `excerptChars` every text attachment goes whole. Also
  with it, a "+" text or Markdown file is excerpted the same way; one the host converted
  (`convertFile`, `ComposerAttachment.converted`) goes as the host made it - the host decides how
  much of a document goes.
- **The file** is the workspace's, written under `/attachments/` when the message is SENT (a
  removed chip or an unsent draft writes nothing) - as a new file, and before the message goes: a
  failed write sends nothing ([workspace](#workspace-virtual-file-system)), so an excerpt always has
  its file and a long text never goes whole for want of one.

Why the bound is the box's own limit: the goal goes to every stage of a run (planner, executor,
answering) and is paid each time, and later turns see only a clip of it; a message carries at most
what a person could type, plus a few thousand characters of each long text - enough to know what it
is - and the agent reads on with its file tools when the answer needs it.

## Saved chats (IndexedDB)

`history` on `<AgentChat>`: `true` (a default `ChatHistoryStore`), your own
`ChatHistoryStore` - or any `ChatRecordStore`, a store of your own (see below) -, or the
result of your own `useChatHistory()` (to render the list elsewhere). Each chat stores the transcript **with** its tool calls, usage
and image attachments, and its id becomes the agent's memory session — use a
persistent `memory` (`IndexedDBStore`) and a reopened chat continues with the
model's context intact.

The sidebar sits beside a wide panel and overlays a narrow one (under
`narrowWidth`, default 760 px), where it starts closed. There the chat beside an open
panel is shaded (`--awr-scrim`), and a tap on it, Esc or the × closes the panel - the
files panel too. On a narrow chat (a phone) a side panel is `min(88%, 360px)` wide (a strip of the
shaded chat stays beside it), its head is a header bar - as tall as the chat's header row, on
`--awr-bg` with a line under it, the title at the chat's size, "New chat" and the × in that row,
each a 44 px target - that stays on top while the panel scrolls under it (the panel scrolls by
itself, never the page: `overscroll-behavior: contain`; a row the focus moves to is scrolled clear
of the header, `scroll-padding-top`); each chat row and its delete × are 44 px targets too, a gap
apart. The × is on a narrow chat only: a wide chat's panels lie beside the transcript and have none.

Opening a panel on a narrow chat moves the focus into it (the panel, named "Chats" / "Files") and
makes the chat behind the shade `inert` - Tab and a screen reader stay in the panel; closing it
gives the focus back to the button that opened it. Never to a text field: in Safari a tapped button
does not take the focus, so what had it may be the message box, and focusing that again would raise
the iPhone's keyboard over the chat just opened - the panel remembers the button it was opened with
instead, and gives the focus to nothing when it was opened some other way from a text field. An
MCP App shown full screen lies over everything, the side panels too: a panel cannot be opened over
it, and one that becomes an overlay under it (a wide chat turned narrow) neither takes the focus nor
makes the chat - where the app is - inert until the app is back in its place.

The × is handed to the panel as `headerEnd`: a panel of your own (`components.HistoryList` /
`FilesPanel`) that draws it gets it in its head row; one that does not gets it in its corner - one ×
either way. On a narrow chat the panel's own wrapper - `.awr-history` / `.awr-filespanel`, also
inside a component of your own - is `display: contents`, so its header sticks over the whole panel
(and over what your component draws around it): a box style you give that wrapper through
`className` (a padding, a border, a background) does not show on a narrow chat. What `slots.sidebar`
holds is drawn in a `.awr-chat__slot` wrapper that is `display: contents` everywhere: it lays out
as the panel's flex column's items, as on a wide chat, and the narrow panel's rules (the header bar,
the 44 px rows) leave it alone.

```ts
const store = new ChatHistoryStore({ dbName: 'my-app-chats' }) // or { memory: true }
const chats = useChatHistory(agent, { store, resumeLatest: true })
chats.chats // [{ id, title, createdAt, updatedAt, messageCount, totalUsage }], newest first
chats.select(id) // open one
chats.newChat() // start fresh
chats.remove(id)
```

`newChat()` - and not the agent's `reset()` - starts a new chat. `reset()` clears the view and the
agent's memory of the session, but keeps the session id and leaves the saved chat where it is:
what is sent next is saved into that same chat.

**A store of your own.** `ChatRecordStore` is the interface the hook and the chat take, and these are
all they ask of it: `list()` (newest first, no messages), `get(id)`, `save(view, base, texts?)` (the
save of a chat open in a window: read what is stored and write the merge - `mergeChatRecord` - as one
step, so that two windows saving at once lose no turn; resolves `{ record, merged }` once durable)
and `delete(id)`. Set `dbName` (the database the tabs share) on a store they share, and post a `chats`
notice with `postStorageChange(dbName, { kind: 'chats', op, key })` once a write is durable; leave it
out for a store nothing of which is shared. `ChatHistoryStore` is the one that ships and implements
it (it has `put` and `clear` besides), and takes `version` too (default 1) for a host that moves its
chats out of the database and wants the older copies of itself shut out of it.
`isChatRecordStore(value)` tells a store from a hook's result.

With `drafts: true` your `save` is also called while an answer is written, and has to:

- replace, not append, the messages an earlier draft of this view stored: `base.drafts` maps the
  view's message id to the stored one (`mergeChatRecord` does it);
- keep what is stored of a turn the view only follows from another tab (`remote: true`): it is that
  tab's to write, and a view's copy of it must not drop it;
- tell the other tabs of a draft - a view with a pending message of its own (`isDraft`) - with a
  `host` notice (`{ kind: 'host', namespace: CHAT_DRAFT_NOTICE, op: 'put', key: id }`), so that no
  tab reads every chat for each;
- answer quickly or not often: the hook spaces the drafts by what the last one took.

A store that keeps track of what each view has seen may answer a `mark` (an opaque string) with the
record of `get` and in the result of `save`. The hook keeps it with that view's base and gives it
back as `base.mark` in the next save. Give back the mark of the latest answer you took; an older
one stands for an older base. It is optional on both sides: save rightly without one, and
with one you no longer know. Never tell views apart by their messages or their times - two views
may share both. A host of your own that calls `save` itself does the same, or passes no mark.

A new chat's id (`newChatId()`) is a UUID in lower case (`crypto.randomUUID()`), so it can be
part of an address (`/chat/<id>`). A saved chat with an id of the form `chat-<time>-<random>`
opens too; nothing reads a time out of an id - the list is
ordered by the record's `updatedAt`, then `createdAt`.

On mount the hook opens a fresh chat at once (its own id - never the agent's default session),
reads the list and then opens the latest chat (`resumeLatest`, default true) - unless a message
was sent while the list was being read (the composer takes a send as soon as it shows): that
conversation stays the open chat under its fresh id, its run is not stopped and nothing is loaded
over it.

Chats are saved when an answer is in and when its run settles, not on every streamed token (the
[drafts](#transcript) of a running turn apart) - and not again when a chat is just
opened. The store tells the site's other tabs which chat changed once the write has committed
(a `chats` notice: the id, never a message; `store.dbName` is where): their lists follow, and an open
chat another tab saved is read again - after this tab's own unsaved turn, if it has one, is saved
(merged). Another tab deleting the database is never held up by this
one: the store closes its connection on `versionchange` and opens a new, empty database on its next
use. See [Several tabs](#several-tabs).

### A chat that could not be saved

A save can fail: the storage is full, a newer version of your page owns the database now, or the
store of your own refused. The chat says so for as long as it lasts, above the composer: why, "Copy
chat" (the text, to the clipboard - a `chat.txt` download where the clipboard refuses), and "Try
again", or "Reload" for a page that is out of date. A "Try again" that fails says "Still not
saved" and why. With several such chats the line says how many, with a copy of each and the way
back to it. `showUnsaved={false}` hides the line.

What could not be saved is held with the **store object**, not with the component: a chat screen
that is left and opened again with the same store has it, and two views of one store show the same.
The hook tries again on the chat's next change, once by itself 5 s after a failure, when it is
mounted, and after any other chat was saved - never in a loop. Opening such a chat shows what this
window has, not the older saved copy.

**Keep the store stable.** A store made anew on each render (`store: new ChatHistoryStore()`
inside a component) has nothing held for the one before: make it once, outside the component or
with `useState`.
Two `ChatHistoryStore`s belong in two databases (`dbName`): a tab notice names the database, not
the object store, so a `clear` of one would drop what the other holds.

A delete wins over what is held: a chat deleted with `remove`, or in another tab, is dropped, not
written back - also a held one that had been saved and is gone when its write is tried. The open
chat deleted in another tab stays on screen, and its next change saves it again. The hook deletes
nothing but what `remove` is asked to. With a `ChatHistoryStore` a save and a delete cannot cross:
the save asks inside its own transaction whether the chat was deleted. With a store of your own it
asks right before the write, so a write already under way when the chat is deleted may land after
it: the chat is then back in the list, and can be deleted again.

A deleted chat takes the agent's memory of it (the config's `memory`; the chat's id is the
session): `remove` clears it (`agent.forgetSession`), and once more when a run of that chat that was
under way here is over, since a run writes its turn as it ends. A chat deleted in another tab while
it is answered here has that turn cleared when the run ends. A chat that was brought back by then
(another tab saved it again) keeps what its memory holds: the store is asked right before that
second clear (`forgetSession(id, { stillGone })`), and an answer that fails keeps the memory. A chat
counts as back once it is saved: a turn written into its memory just before that save can still be
cleared. The
model then starts fresh: a window that still shows the deleted chat can save it again, with what is
on screen, but the agent does not remember what was said before the delete - nothing that was
deleted is sent to a model again. A memory that could not be cleared is said (`notForgotten`,
`onDeleteError`, a line above the composer); the chat stays deleted.

A window that deletes or replaces chats itself (a `clear`, a restore from a backup, "delete
everything") says so with `forgetUnsavedChats(store)`, before it does. It returns a function that
gives the held chats back, for when nothing was replaced after all - or when what was written was
merged with what is there, so that the held chats can be written after it.

A page that loads itself again from a screen with no chat on it calls `saveUnsavedChats(store)`
first: one more try for each held chat, `true` when none is left. From a screen with a chat on it,
it stops the run (`agent.stop()`) and calls `saveNow()`: what the screen shows is saved, the held
chats are tried, and `true` means nothing is left to save. An answer still being written is not
saved yet (`false`); a chat deleted elsewhere is not written back and holds nothing up. So a page
told that another window restored a backup can save first and load after: what it saves is merged
into the restored chats by the rules of [several tabs](#several-tabs).

A save that a delete or such a call overtook is not lost. While a delete is under way, the save waits
for how it ends (at most 4 s): made if it failed or did not end. One overtaken by
`forgetUnsavedChats` is made when what it returned is called.

A save that a store has not answered after 4 s is given up: it is said as any failure is
(`onSaveError`, with a `TimeoutError`), the chat is held, and its next write goes - so another chat
can be opened or deleted too. The store may still make it: a given-up write that lands after a newer
one is followed by the newer one again. Only words that no save has taken yet keep the screen until
one does.

A save is for the store it was asked of: with another `store` given before its turn comes, it is
still written to the first one, never to the next. A "Try again" asked of it waits until that store
is back.

All of it is in the window's memory: closing or reloading the page loses what was not saved. The
package asks nothing on leaving; `watchUnsavedChats` is for a page that does, whatever screen it
shows:

```ts
let off: (() => void) | undefined
const ask = (event: BeforeUnloadEvent) => event.preventDefault()
watchUnsavedChats(store, (unsaved) => {
  if (unsaved.length > 0 && !off) {
    window.addEventListener('beforeunload', ask)
    off = () => window.removeEventListener('beforeunload', ask)
  } else if (unsaved.length === 0) {
    off?.()
    off = undefined
  }
})
```

```ts
const chats = useChatHistory(agent, {
  store,
  onSaveError: (error, chatId) => report(error), // every attempt that fails
  onDeleteError: (error, chatId) => report(error),
})
chats.unsaved // [{ chatId, title, messages, error }], empty when all is saved
chats.retrySave?.() // try them again now; resolves false while any is unsaved
chats.saveNow?.() // the chat on screen and the held ones, now; false while any is unsaved
chats.notDeleted // the last chat that could not be deleted
chats.notForgotten // the last one deleted with the agent's memory of it left behind
```

`saveFailureReason(error)` reads `'full'`, `'outdated'` or `'other'` from a failure, and
`chatAsText(messages, speakers)` is the text "Copy chat" copies.

`<ChatHistoryList>` (the sidebar, usable on its own) also takes `renderChat(chat, active, fallback)`
to draw a row yourself, `formatTime(ms)` for the timestamps and `headerEnd` (a node at the end of
its header row, after "New chat").

### Link a conversation to your page's address

The chat never changes your page's address by itself. Your page can bind the open chat to it,
opt-in: `chatId` names the chat to show, `onChatChange` tells you which saved chat is shown and why.
Use the fragment, `#chat=<id>`: a fragment is not sent to your server, so it is in no server log and
in no `Referer` sent to other sites. `chatIdOfFragment` reads it (checked: anything that is not a
chat id names nothing), `chatFragment` writes it:

```tsx
import { AgentChat, chatFragment, chatIdOfFragment } from '@dudko.dev/agent-web-react'

const [chatId, setChatId] = useState(() => chatIdOfFragment(location.hash))
useEffect(() => {
  const back = () => setChatId(chatIdOfFragment(location.hash)) // Back / Forward
  addEventListener('hashchange', back)
  return () => removeEventListener('hashchange', back)
}, [])

<AgentChat
  controller={agent}
  history
  chatId={chatId}
  onChatChange={(id, { cause }) => {
    setChatId(id)
    const url = `${location.pathname}${location.search}${chatFragment(id)}`
    // A new history entry for the person's own move, the same entry for the rest.
    if (cause === 'pick' || cause === 'new') history.pushState(null, '', url)
    else history.replaceState(null, '', url)
  }}
/>
```

A path (`/chat/<id>`, your router's parameter) or a query (`?chat=<id>`) work the same way - pass
your router's value as `chatId` - but both are sent to your server with every load and land in its
logs (and a query in `Referer`); keep to the fragment unless your routes need the path.

What a link opens: saved chats are kept in THIS browser (IndexedDB) only. A link opened in another
browser, on another device or by another person opens nothing: the chat says "This chat is not on
this device" in words and starts a new chat - no data is read from anywhere else, and the link gives
nobody access to anything. Only a chat id (`isChatId`: a lower-case UUID, or a `chat-…` one)
is ever looked up. The person's own Back / Forward move between chats when you
push entries for `pick` / `new` as above.

For [an agent on a server](#an-agent-on-a-server-the-swarms-gateway) the conversation is the
gateway's session (`sessionId` / `onSessionId`), and isolation is the GATEWAY's: its auth (a
visitor token in `headers`, a cookie, a bearer, its `admit` hook) decides whose session it is.
Behind a gateway WITHOUT auth the session id IS the capability to read and continue that
conversation: never put it in an address then. The Temporal swarm cannot tie a session to its
visitor (it has no owner check - agent-protocol's
[known gaps](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol#known-gaps)): whoever
has the id reaches the session, so keep its session ids out of addresses.

`useChatBinding(chats, { chatId, onChatChange })` is the same for a chat history you draw yourself
(`useChatHistory()`): it returns `{ notHere, opening, dismiss, intend }` - call
`intend('pick', id)` / `intend('new')` / `intend('delete', id)` just before the person's move so the
change is reported with that cause. Without React: `createChatBinding` of `@dudko.dev/agent-web-ui`.

## Several chats at once

With `backgroundRuns` (`true`, or `{ maxRuns }`; off by default) a chat goes on answering after
the person opens another one:

```tsx
<AgentProvider config={config} backgroundRuns>
  <AgentChat history />
</AgentProvider>
```

- **The list stays in use while an answer comes**, and marks each chat: answering, waiting for you
  (a consent or a question), a new answer, or failed. Each mark has its own shape, not only a
  colour, and words for a screen reader; its place is kept with and without it, so nothing moves.
  While the list is closed and a chat that is not on screen waits for the person, the button that
  opens the list carries the mark and says so.
- **What asks you something is shown with its own chat.** A consent, a question, an app's request
  and an elicitation appear when their chat is on screen, with the chat's name over them, so no
  click meant for one chat answers another's. A hidden chat's consent waits as long as any other
  (`toolApproval.timeoutMs`, five minutes by default).
- **A limit refuses a run; nothing is queued.** At most `maxRuns` chats are answered at once
  (default 3; one that waits for you counts), and only one of them by a model on this device. The
  message and its attachments stay in the box, and a notice says why and which chats are
  answering, each a button that opens it. "Send now" is refused the same way. Compacting is not a
  run: `/compact` and the context meter's "Compact" are refused only while another chat is answered
  by the model on this device; an MCP App's sampling on that model is then refused as rate-limited.
  The run of a command, of a suggestion or of a button of yours that is refused puts its words into
  the box, and the notice says why (`followRefusals` of the controller, for a box of your own).
- **Each chat keeps its own** unsent text and attachments, its place in the transcript and the
  clock of its run. Dictated words go to the chat the dictation was started in, and a file still
  being read lands in the chat it was added to. Read aloud stops, the graph window closes and a
  voice recording ends when another chat is shown.
- **Stop** stops the chat on screen; **Stop all**, beside it while more than one chat is answered,
  stops every one.
- **Deleting a chat that is being answered** asks first, stops its run and keeps it deleted. The
  open chat cannot be deleted while its answer is written in another tab
  (`useChatHistory().answeredElsewhere`). What was typed in a deleted chat goes with it
  (`<AgentComposer chatIds>`; `<AgentChat history>` gives it).
- **Going back to a chat that is answering** shows the answer as far as it has come.

What the host can hide, replace or ask its own way:

| `<AgentChat>` prop                                      |                                                                                                                                              |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `showChatActivity`                                      | the marks in the list and on its button (default true)                                                                                       |
| `renderChatActivity(activity, chat)`                    | your own shape in a mark's reserved place (18 px; what is larger is cut)                                                                     |
| `confirmDeleteAnswering(chat)`                          | your own question before a chat being answered is deleted; `false` keeps it (default `window.confirm` with `labels.deleteAnsweringChat`)     |
| `showCardChat`                                          | the chat's name over the cards (default true)                                                                                                |
| `showStopAll`                                           | "Stop all" (default true)                                                                                                                    |
| `showRunRefusal`, `renderRunRefusal(refusal, fallback)` | the notice of a refused run; the message stays in the box either way                                                                         |
| `onHiddenDrafts(held)`                                  | told when a chat not on screen holds typed text or files (each chat keeps its own box, in memory only): a reload of the page would lose them |

A page in a sandboxed `<iframe>` without `allow-modals` gets `false` from `window.confirm` with
nothing shown, so there the delete of an answering chat does nothing: pass `confirmDeleteAnswering`
with a question of your own.

`<ChatHistoryList>` takes `showChatActivity`, `renderChatActivity` and `confirmDeleteAnswering`
too, and hands `renderChat` the chat's `activity`; `<AgentComposer>` takes `showStopAll`,
`showRunRefusal`, `renderRunRefusal`, `onHiddenDrafts` and `chatIds`. The minimal `<Composer>` keeps the text when its
`onSubmit` returns `false`.

In a UI of your own, `useAgent` gives `chats` (the chats not on screen: `'working'`, `'waiting'`,
`'unseen'`, `'failed'`), `runRefusal()` (ask it before you take the text from the person; `run`'s
`onRefused` says the same), `stopChat(sessionId)`, `stopAll()` and `followHiddenChats(follower)`;
`useChatHistory` saves the hidden chats by itself and gives `activity`; its `saveNow()` writes
what every answer under way has so far, the hidden ones included (call it as the page is hidden).

For a host that changes what the runs are on (a key removed, data restored): `useAgent`'s
`runsHeld` answers `true` while no run may start (`run` is refused with `{ reason: 'not-ready' }`,
and the message stays in the box), and `useChatHistory`'s `enabled` may be a function, asked at
every write, for a host that must stop writing at once. `onApprovalModeChosen` tells a mode the
person picked, apart from the mode of the chat shown changing: keep that one.
An agent on a server
(`useRemoteAgent`) has no hidden chats: leaving one closes its stream, and the server goes on.

## Workspace (virtual file system)

`files` takes the core's `VirtualFileSystem` (IndexedDB, browser only — in Node
use the real file system). The composer saves attachments into it under
`/attachments/` - each as a NEW file, never over another (`/attachments/report-2.pdf` when
`report.pdf` is there, or when the same message holds two of that name; `freeAttachmentPath`). A
host that names attachments itself gives the workspace a `saveAttachment(path, content, { mimeType,
encoding })` (`AttachmentFiles`): it is asked for `/attachments/<name>`, answers `{ path, created }`

- where the file is, never over another; `created: false` for the very same file already there -
  and the composer names THAT path to the model and writes nothing itself (the app keeps a file of
  the same bytes once this way). Either way, and
  before the message goes, all or nothing (`saveAttachments`): when one write fails - no room, over
  the workspace's `maxFileBytes`, any error - the files already written for it are deleted again, the
  message is NOT sent, the composer says so (`attachmentSaveFailed`) and keeps the text and the chips
  to send again; nothing reaches the model. The goal names the path each one got. Keep
  `attachments.maxBytes` at or below the workspace's `maxFileBytes` (the core's default is 10 MB, the
  composer's 20 MB): a file between the two is accepted as a chip and refused at send. The Files panel shows it live (preview text and images,
  download, delete, upload), and `createFileTools(files)` gives the agent
  `fs_list`, `fs_read` (read-only), `fs_write` and `fs_delete` over the same
  files — so "summarise the PDF I attached and save the summary next to it"
  works. The goal names where each saved picture or file is ("Also attached: - picture "me.jpg"
  (also saved as /attachments/me.jpg)"), so a tool can take the file itself by its path - the core's
  `generate_image` sends it to an image model that takes reference pictures ("a picture of me
  riding a dinosaur").

The files are grouped by their folders: each folder's header (name, how many files and their size
under it) opens and closes it; nested folders nest; files at the top are listed without one. A
row shows the file's name, cut in the middle where it does not fit (its beginning, end and
extension stay; a very narrow row keeps less of the end), with the full path in its tooltip and accessible name. With up to 12 files every folder starts
open, else the one with the newest file. A file that appears (written by the agent, attached,
uploaded) opens its folders; the list scrolls to it only while no preview is open and the person
is not in the list (no pointer over it, no focus in it, not scrolled by them away from its top) -
otherwise what is in view, or the open file's row, stays where it is on screen. "Show in Files"
always scrolls to its file. Heights open and close smoothly (at once with reduced motion).
`folders={false}` (`fileFolders` on `<AgentChat>`) is one list with each file's full path.

A file's preview opens right under its row, by its height (at once with reduced motion), and the
row clicked stays where it is: text as text, a picture as a picture, an `.html` page in the
sandboxed frame (`htmlPreview`, as under an answer; headed by the file's name here, and as wide
as the panel however deep its folder). The header has "+" (add files) and "⋯" with
"Download all (.zip)" (made in the browser) and "Delete all files" (asked first).

`<FilesPanel>` (usable on its own) props: `allowUpload` / `allowDelete` (both default true),
`uploadDir` (where uploads go, default `/uploads`), `onUpload(files)` to store picked files
yourself, `uploadInputProps` (the hidden file input's `accept` and the like), `showMenu` /
`showNote` (the "⋯" and the line under the list, default true), `folders` (default true),
`openFolders` / `onOpenFoldersChange`, `initialPath` / `openRequest` (bring a file into view), `htmlPreview`, `notice` (a
problem of your own, under the header), `onOpen(file)` (a row was clicked, in addition to the
preview), `removeErrorText(path, error)` (what to say when a delete failed; default: the error's
message), `renderFile(file, fallback)` to draw a row yourself, `headerEnd` (a node at the
end of its header row), `showFileSearch` (default true) and `fileSearch`
([search](#search-over-chats-and-files)). A picture's preview opens the
[image viewer](#pictures-open-in-the-page-the-image-viewer) when clicked (inside `<AgentChat>` it
follows `imageViewer` / `renderImageViewer`). The ZIP writer is `@dudko.dev/agent-web-ui/zip`
(`zipFiles(workspace)`).

## Search over chats and files

The chats panel and the Files panel each have a search field at their top. They are **two settings
of their own**, both on by default, on `<AgentChat>` and on the panel used alone:

| Prop                                                  | Default | Off means                                                                     |
| ----------------------------------------------------- | ------- | ----------------------------------------------------------------------------- |
| `showChatSearch` (`<AgentChat>`, `<ChatHistoryList>`) | `true`  | no field in the chats panel, no room kept for it, no keys taken, no chat read |
| `showFileSearch` (`<AgentChat>`, `<FilesPanel>`)      | `true`  | the same for the Files panel: no file read                                    |

```tsx
<AgentChat history files={vfs} showChatSearch={false} />          // files only
<AgentChat history files={vfs} showFileSearch={false} />          // chats only
<AgentChat history files={vfs} showChatSearch={false} showFileSearch={false} />
```

What is searched, all of it on this device - nothing is sent anywhere, and it is a search for the
words, not for the meaning:

- **Chats**: the title; what the person wrote and what the assistant answered, as read (not the
  Markdown marks or the addresses behind links), and the chat's notices. Not the model's hidden
  reasoning, not the arguments or results of tools, not keys. Results come in two groups, "In the
  title" and "In messages" (the text around the first match, the date, how many places). Opening one
  opens the chat and brings the message into view, marked for a moment.
- **Files**: names and paths ("By name", with download and delete as in the list), then the text of
  text files up to 1 MiB ("In the text"). A binary or a larger file is found by its name only.

While a file search is typed, its results take the folder list's place, each row naming its folder.
Pressing a result opens its preview right under it, as in the list - one at a time, and a second
press closes it. Clearing the search gives the list back as it was left: the same folders open, the
same preview, the same place in the scroll. A file written meanwhile (by the agent, or an upload)
moves nothing that is listed: it goes under the results, and the next change of the query lists all
of them in order. "Show in Files" from the transcript clears the search and shows the file. `renderFile` draws the
list's rows; the results draw their own.

Case, accents and full-width forms do not matter ("cafe" finds "Café", "елка" finds "ёлка"; "й" and
"и" stay different letters); several words must all be there (at most 16 are taken). Escape or the
× clears the field; the arrows move through the results, Enter opens the first one.

The chats are read one at a time, and results appear as they are found; typing again stops the
search before. A store that keeps a cache of the chats it read gives `peek(id)` beside `get(id)`
(`ChatRecordStore`): the search reads with `peek`, so it does not push the open chats out of it.
What could not be read is said under the results.

**A search of your own** (a server's index, another store) goes in place of the built-in one:
`chatSearch` and `fileSearch` take `(query, signal) => hits` (`ChatSearchProvider`,
`FileSearchProvider`) - an array, or an async iterable to show results as they come. The built-in
ones are exported too (`searchChats(store, query, signal)`, `searchFiles(vfs, query, signal)`), and
`useChatHistory()` returns `search` over its store. With `showChatSearch={false}` /
`showFileSearch={false}` a search of your own is not called either.

Motion follows the chat's [motion setting](#customising): the list and the results cross-fade, rows
that stay slide to their new place, a preview opens and closes by its height, and with reduced
motion or `motion="none"` nothing travels.

## Tool consent

With a `toolApproval` mode other than autopilot, consent requests appear as
cards in the transcript ("Allow once", "Always allow", "Deny"); the consent
chip in the composer and the `/autopilot`, `/ask`, `/ask-all`, `/read-only`
commands switch the mode live, even mid-run.

`<ToolApprovalPrompt>` (usable on its own) takes `approvals` (e.g. `useAgent().pendingApprovals`), `onApprove(id, { remember })` and
`onDeny(id, reason)` (wire them to `useAgent().approve` / `.deny`), `allowRemember` (default
true; false hides "Always allow" - and "Always for this server" on a skill's card; by default
a request an explicit `'ask'` rule asked - `approval.rule`, the rule's name or pattern - has no
"Always allow": the core asks it every time, and no remembered grant answers a rule; a function
`(approval) => boolean` decides per request, a rule's request included), `showHelper` (default true: a request made by a helper the
model started says which helper asks - see [the tree](#subagents-and-helpers-the-tree)),
`showSkillPreview` and `showSiteNote` (both default true; also on `<AgentChat>`).

**What a card says.** A request whose tool gave its own words about the call (the core's
`withApprovalSummary`: `approval.summary` - a write's path and line counts, a commit's message)
shows them as plain text (`.awr-approval__summary`, escaped, scrolled past 240px) in place of the
raw input; without one, the raw input.

**An MCP server's skill.** With `skills` on a server (`useMcp` / `useMcpServers`, experimental),
the core asks before a skill of that server enters the agent's context for the first time - the
same gate, the same `pendingApprovals`, a request whose `name` is `load_skill` and whose `skill`
(`SkillConsentView`) says what: `server`, `name` (`<server>/<skill>`), `skill`, `uri`,
`description`, `size` / `totalSize` (bytes), `files` / `fileCount`, `body` (the very text the model
would read, cleaned and capped - present only while the request is pending: once it is decided the
reducer drops it, so a saved conversation keeps who and what, not the server's instructions),
`byUri` (the agent asked for it by its address, not in the server's list), `nestedIn` (it sits in
another skill of that server, whose approval did not cover it), `dynamic` (a generated skill of a
server added with `skills: { dynamic: true }`: no checksums - the size, files and text are those of
the copy the core just read, and only that copy is used; the card says so in one line,
`skillConsentDynamic`), `noFileListing` (with `dynamic`: the server cannot list the skill's files,
the copy is its `SKILL.md` alone; `skillConsentNoFileListing`) and `consent` (`'once-per-skill'`:
a yes holds for the agent's life while the skill is unchanged; `'ask'`: for this task). The card
is its own: "The server “docs” offers the skill “pdf-processing”", the description and size, a
collapsed `<details>` with the text in a `<pre>` (text nodes only, never markup) and the files,
a note that it is the server's text, and **Allow once** (`approve(id)`), **Always for this
server** (`approve(id, { remember: true })`: that server's other skills for the agent's life,
nested ones excepted) and **Deny** (`deny(id)`: nothing of it enters; the agent is told). It is
asked whatever the approval mode - autopilot too - unless the server (or the agent's
`mcpSkills.consent`) says `consent: 'never'`. Replace it with `renderApproval` (the card is the
`fallback`) or hide the preview with `showSkillPreview={false}`.

**A site the assistant asks to read.** With the core's `egress.ask`, a `web_fetch` of a host that
is not on the `allow` list is put to the person
([the core's rules](https://github.com/dudko-dev/agents/blob/main/packages/agent-web/docs/capabilities.md#asking-about-a-site-that-is-not-on-the-list)):
a request with `approval.site`, `{ host, url }` from the validated URL. It has a card of its own -
"The assistant wants to read a site", the host, the whole address under it (plain text, never a
link; a very long one scrolls in its box) and:

| Button     | Sends                             | What the core does                                                                                                                               |
| ---------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Once**   | `approve(id)`                     | this call, this address                                                                                                                          |
| **Always** | `approve(id, { remember: true })` | exactly this host for the agent's life; your `egress.onAllowHost` is told. It is about the host: it never records "always allow" for `web_fetch` |
| **No**     | `deny(id)`                        | the model is told not to retry; the host is not asked about again in this run                                                                    |

Nothing on the card comes from the call's `input`. It is asked in every approval mode, autopilot
included. Under the buttons stands `siteAlwaysNote` ("“Always” adds the site to the list in
settings."). The library stores nothing, so keep the host in `onAllowHost`, or turn the line off
with `showSiteNote={false}` (or an empty `siteAlwaysNote` label). `allowRemember={false}` leaves
"Once" and "No": use it for an agent on a server, which takes no `remember`. A helper's question
carries the helper mark. The row in the activity names the host. Text of your own about a waiting
request - a notification, what a voice session asks aloud - should name `approval.site.host` too,
not `input`. Labels: `siteLead`, `siteOnce`, `siteAlways`, `siteNo`, `siteAlwaysNote`.

**A change to a site with access set up.** With the core's `egress.siteHeaders`, a `web_fetch`
that writes to a site you gave keys for (`write: true`) is put to the person as the chat's consent
rules say ([the core's rules](https://github.com/dudko-dev/agents/blob/main/packages/agent-web/docs/capabilities.md#a-sites-own-headers-keys-the-model-never-sees)):
a request with `approval.siteWrite`, `{ method, url, host, body?, contentType?, headers }`. Its
card says what is done in plain words with the method beside it, then the host, the whole
address, the body (JSON laid out on lines; a long one scrolls in its box, whole) and "With your
key:" with the names of the headers added - never a value - and:

| Button                 | Sends                             | What the core does                                                                                     |
| ---------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Allow once**         | `approve(id)`                     | this request                                                                                           |
| **Always on `<host>`** | `approve(id, { remember: true })` | the writes to exactly this host, for the agent's life. It never records "always allow" for `web_fetch` |
| **No**                 | `deny(id)`                        | nothing is sent                                                                                        |

A `DELETE` is drawn as a warning. Nothing on the card comes from the call's `input` or `summary`,
and the library stores nothing for "Always", so no line speaks of settings. `allowRemember={false}`
leaves "Allow once" and "No", and an agent on a server, which keeps no "Always", offers none. A
helper's question carries the helper mark. The row in the activity names the host and the method,
and the call's own row reads as `POST host/path`. Labels: `siteWritePost`, `siteWritePut`,
`siteWritePatch`, `siteWriteDelete`, `siteWriteBody` (names the body's box), `siteWriteKeys`,
`siteWriteAlways`, with `approve` and `siteNo`.

**A request nobody answers** is denied by the core after `toolApproval.timeoutMs` (default five
minutes; `0` or `Infinity`: it waits until the run is stopped). Its card turns into a denial (the
core's own event says why) and the hook drops it: the core hands `onRequest` a `signal` that
aborts when it stops waiting, and the queue lets the request go then - a late click on its card does
nothing. The queue is exported for a host that builds the core's agent itself:
`createApprovalQueue()` (`handler` as `toolApproval.onRequest`, `approve`, `deny`, `settleAll`,
`pending`).

`<ContextMeter>` shows tokens against `budgetTokens` and, with
`onCompact` (e.g. `agent.compact`), a "Compact" button — `compacting` disables it while it runs.

### The assistant changes your app, with consent every time

With the core's `createHostSettings` (`@dudko.dev/agent-web/host-settings`: you declare the
settings and actions) the assistant can switch a theme or connect a server when the person asks.
The chat draws the rest:

```tsx
const appSettings = createHostSettings(declaration, { off })
const agent = useAgent({ ...config, tools: { ...tools, ...appSettings.tools } })

<AgentChat agent={agent} hostSettings={appSettings} />
```

- **The consent card** needs no prop. A request with `change` shows your own name of the setting,
  "Now" and "Will be" (or an action's address with its host marked), your note, "Allow once" and
  "Deny". There is no "Always allow", whatever `allowRemember` says: every change is asked, also
  in autopilot.
- **The line under the answer** (`hostSettings`, `showHostChanges`): what changed, with "Undo"
  while the setting can still go back, "Undone" after, "Changed again since" when something else
  changed it. It reads how things stand from your `read()`, so it is right after a reload.
  `<HostChangeNote change hostSettings>` is the same line for your own transcript; a card your
  `renderToolCard` returns for that call wins.
- **`<HostSettingsCard>`** is the built-in "App settings" card for a settings page, beside your
  MCP servers: the switch of the feature and each tool with "Ask every time" or "Off" - never
  "Allow". You store the two values (`enabled`, `off`) and pass `off` to `createHostSettings`;
  with the switch off, do not add the tools.

```tsx
<HostSettingsCard
  entries={appSettings.entries}
  enabled={stored.enabled}
  onEnabledChange={(enabled) => save({ ...stored, enabled })}
  off={stored.off}
  onOffChange={(name, off) => save({ ...stored, off: toggle(stored.off, name, off) })}
/>
```

Labels: `approvalLeadSetting`, `approvalLeadAction`, `changeNow`, `changeNext`, `changeAddress`,
`valueOn`, `valueOff`, `changeMade`, `changeDone`, `changeSince`, `changeNextMessage` and the
`hostSettings…` set, in all 33 languages. What a host must never declare, and the threat model:
[the core's security notes](https://agent.dudko.dev/docs/browser/security/).

## An agent on a server (the swarm's gateway)

The chat can talk to an agent that runs on a SERVER instead of building one in the page: the
swarm's gateway ([`examples/swarm`](https://github.com/dudko-dev/agents/tree/main/examples/swarm),
on Temporal + Postgres, Cloudflare, Google Cloud or AWS - the same HTTP API on each). Nothing of
the agent is in the browser: no model, no key, no tool - a support widget on a public site, say.
`useRemoteAgent` returns what `useAgent` returns, so `<AgentChat>` draws it unchanged:

```tsx
import { AgentChat, useRemoteAgent } from '@dudko.dev/agent-web-react'

const agent = useRemoteAgent({
  baseUrl: 'https://support.example.com/agent',
  // Called before every request: a signed visitor token, a bearer. Or `credentials: 'include'`
  // for a cookie.
  headers: async () => ({ authorization: `Bearer ${await visitorToken()}` }),
  sessionId: sessionStorage.getItem('support-chat') ?? undefined,
  onSessionId: (id) =>
    id ? sessionStorage.setItem('support-chat', id) : sessionStorage.removeItem('support-chat'),
})
return <AgentChat controller={agent} textOnly showApprovalMode={false} allowRemember={false} />
```

Or share it with a subtree: `<RemoteAgentProvider baseUrl=… headers=…>` (then `useAgentContext`,
and `<AgentChat>` without `controller`). It is the ui package's `createRemoteAgentController`
(`@dudko.dev/agent-web-ui/controller`) and React, as `useAgent` is `createAgentController` and
React - a front end of another framework wraps that controller the same way.

| Option                  |                                                                                                                                                                                                                                                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `baseUrl`               | the gateway's base URL; the routes are appended (`<baseUrl>/sessions`, …)                                                                                                                                                                                                                                                    |
| `sessionId`             | a session to continue (one `onSessionId` gave before): its stream is replayed from the start, so the transcript comes back. Without it the first message starts a session. A session the gateway no longer knows (404) is forgotten; one that has ended (409 `session_ended`) is replaced by a new one with the next message |
| `headers`               | headers for every request: an object, or a function called before each request (a token can be refreshed). Nothing else is sent but `content-type`, `accept` and `last-event-id`                                                                                                                                             |
| `credentials`           | `fetch`'s `credentials` (default `'same-origin'`; `'include'` sends a cookie cross-site - the gateway must allow it)                                                                                                                                                                                                         |
| `onSessionId`           | told the session's id when it changes: a session started, forgotten (`undefined`), `reset` (`undefined`), `loadChat`                                                                                                                                                                                                         |
| `onEvent` / `maxEvents` | every event of the stream as it arrives, with `{ live, id? }` - `live` only for a turn a message sent through THIS controller started (never a replay of the session's log after a reload or `loadChat`, nor a turn another tab or client started), `id` the event's cursor on the stream - / the raw log's cap              |
| `reconnect`             | `{ minMs, maxMs }`: the wait before the stream is opened again after a drop - from `minMs` (default 1000, or the gateway's `retry:` if larger) doubled up to `maxMs` (default 30 000), reset by a frame                                                                                                                      |
| `fetch`                 | the `fetch` to use                                                                                                                                                                                                                                                                                                           |

What happens:

- **A message** - the first one `POST /sessions` (`{ message, id }`), every later one
  `POST /sessions/:id/messages` (`{ text, id }`; the id makes a retried POST harmless). It shows at
  once, as a local run's does; the turn's own start (`turn.started`) takes its place. A message
  typed while a turn runs STEERS that turn, as a local run's does: it is posted with
  `steer: true`, waits in `queued`, and moves into the turn (a note where it arrived) when the
  stream's `message.delivered` names it (`messageId`). A turn that ends before it took it, or a
  gateway that only queues, makes it the next turn; a gateway that refuses steering
  (`steer_not_allowed`) gets it again without `steer`. `run` resolves with the turn's result (`final`, `stopped`, `usage`), or
  `undefined` when it failed - the gateway's error is said (`error`) and the words come back in
  `undelivered`.
- **The stream** - `GET /sessions/:id/events` (SSE through `fetch`, so a header can carry the
  token), folded by the same reducer: the server's agent emits the core's events. The swarm's turn
  markers frame each turn (`turn.started` → the turn shown, `turn.ended` → its answer, a stop or a
  failure). A dropped stream is opened again with `Last-Event-ID` (the last cursor seen):
  nothing missed, nothing twice. Delivery is at-least-once: a step a crash interrupted runs again
  under the next attempt, and that copy replaces the earlier one (`remoteEventScope`: a step, the
  answer, the plan) - the transcript never shows a step twice.
- **Consent** - a call the server's policy asks about parks the turn: its request is in
  `pendingApprovals` as any (the core's `tool.approval-resolved` with `parked: true` is not a
  refusal), and `approve` / `deny` post `{ approved }` / `{ approved: false, reason }` to
  `POST /sessions/:id/answers/:requestId`. The card goes at once (not offered twice while the
  answer travels); the resumed turn says how it was decided. "Always allow" is not a server's -
  every call is decided on its own there: pass `allowRemember={false}` (`approve`'s `remember` is
  not sent). The resumed turn asks the same request again (the same id): one card, not two.
- **Questions** - the model's `ask_user` parks the turn on a `tool` item with the question's id:
  it is in `pendingQuestions` and the question card shows; `answerQuestion` posts
  `{ output: <the answer> }` to the same answers route. The card goes at once; the resumed turn's
  `user.question-answered` says how it was answered.
- **The protocol's version** - every answer of the gateway names it (`agent-protocol-version`); a
  server of another major version is refused, said as an error, and nothing more is sent to it
  (no header: taken as version 1).
- **Stop** - `POST /sessions/:id/stop`: the turn ends stopped; the messages waiting behind it are
  dropped there and come back in `undelivered`.
- **`reset`** forgets the session (the next message starts a new one); **`loadChat({ sessionId })`**
  opens another one (replayed); **`reload`** opens the stream again at once.
- **Not available** on a server, answered as before an agent exists: `agent` is `undefined`;
  `stopSubagent`, `sendRemote`, `forgetSkill` answer `false`; `compact` resolves
  `undefined`; `approveAppToolCall` / `sampleForApp` throw; `setApprovalMode`, `stopRemote` do
  nothing. `run` takes text only: images or files are refused in words - give the chat `textOnly`.
  Saved chats (`history`) are the page's IndexedDB, not the server's: leave them off.
- **`dispose`** (the hook's unmount) closes the stream and clears the reconnect timer.

The gateway's CORS must allow the page's origin (`CORS_ORIGINS`); `authorization`, `content-type`
and `last-event-id` are the headers it allows, plus the ones a deployment's own checks read and
list (`corsAllowHeaders` of the swarm's gateway - e.g. a captcha token in `cf-turnstile-response`
that `headers` sends while there is no session yet, as the support chat of agent.dudko.dev does).

Nothing of the core is loaded for a chat on a server: the chat imports no value of it, and the ui
package imports it (dynamically) only when `useAgent` builds an agent in the page - see
[the ui package](https://agent.dudko.dev/docs/ui/#the-core-loaded-when-needed).

## Page context: what the person is looking at

The agent can be told what the person is looking at - the page's address and title, the field
they are in, what they selected, where they are - with each message. It is OFF unless the host
turns it on, collector by collector: nothing is read and nothing is sent without a switch.

```tsx
<AgentChat
  agent={agent}
  pageContext={{
    collect: { path: true, title: true, selection: true, focus: true },
    extra: () => ({ plan: currentPlan }), // the host's own entries, merged on top
    exclude: ['referrer'],
    maxChars: 1500,
  }}
/>
// or on the agent: useAgent(config, { pageContext: { collect: { url: true } } })
// or for an agent on a server: useRemoteAgent({ baseUrl, pageContext: { collect: { path: true } } })
```

| Collector (`collect.*`)                                        | Keys sent                                                | What it reads                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`                                                          | `url`                                                    | the address WITHOUT its query and fragment (they can carry tokens)                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `path`                                                         | `path`                                                   | the path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `title`                                                        | `title`                                                  | the document's title                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `language`                                                     | `language`                                               | `<html lang>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `referrer`                                                     | `referrer`                                               | the page before, origin and path only                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `focus` (`true` or `{ includeValues }`)                        | `focus.role`, `focus.label`, `focus.type`, `focus.value` | the focused element OUTSIDE the chat: its role, accessible name, type; a field (an input, a textarea, a select, anything `contenteditable` - inherited too - or with the role `textbox` / `searchbox` / `combobox` / `spinbutton`) is named by its label, never by its content; its value (an editable region's text counts) only with `includeValues`, and NEVER for a password, a hidden field, an `autocomplete` `cc-*`, `one-time-code`, `current-password` or `new-password` field |
| `selection` (`true` or `{ maxChars }`)                         | `selection`                                              | the text selected outside the chat (default 500 characters)                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `geolocation` (`true` or `{ precision, maxAgeMs, timeoutMs }`) | `geo.latitude`, `geo.longitude`, `geo.accuracy`          | `navigator.geolocation`: the browser's own permission prompt, asked only when a message is SENT (never for the chip), rounded to `precision` decimals (default 2: about a kilometre - the accuracy never better than that), reused for `maxAgeMs` (default 10 minutes); after a refusal never asked again                                                                                                                                                                               |
| `viewport`                                                     | `viewport`                                               | the window's size, `390x844`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `scroll`                                                       | `scroll`                                                 | how far down the page is read                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `headings`                                                     | `headings`                                               | the h1-h3 in view                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `time`                                                         | `timeZone`, `localTime`                                  | the time zone and the local time                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `colorScheme`                                                  | `colorScheme`                                            | `dark` / `light`                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `device`                                                       | `device`                                                 | `phone` / `tablet` / `desktop`                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Read at SEND time: what goes is what the page shows then (a message typed while the agent works
carries it too, the location only if already known). `include` / `exclude` (exact key names) and
`maxChars` (keys and values together) narrow it; the agent's core cleans and caps it again
(`config.pageContext`). The chip over the box says what will go ("Sharing: path, title"); it
opens to the exact values, with **Don't share with this message** (back on after each send).
`showPageContext={false}` hides it; the labels are `pageContextSharing`, `pageContextNotSharing`,
`pageContextDontShare`, `pageContextAskedOnSend`.

What the agent does with it is the core's: the latest context goes into the USER prompt of the
planner, the executor, the replanner and the synthesizer, fenced and labelled as data the page supplied - never
instructions, never an input of approval, egress, tool choice or the sandbox. It is UNTRUSTED: a
page (or, on a public site, a visitor) writes every value, so a title or a selection can try to
talk to the model; the core's `docs/security.md` says what each collector can leak. The session
memory keeps one short line of it, `(page: <title or path>)`; events carry the keys, never the
values. An agent on a server gets it as `context` of the message; the gateway keeps only the keys
its operator allows (`contextKeys`).

Headless: `createPageContextCollector(() => options)` (`collect({ ask })`, `preview()`,
`setTracker(trackPageFocus(document, isInside))`) from `@dudko.dev/agent-web-ui`; the controller's
`run(goal, { context })` / `send(text, { context })` take one you collected (`false`: none), and
`previewPageContext()` / `pageContextCollector()` are what the chip reads.

## Questions from the agent (ask_user)

With the core's `askUser` on, the agent's **model** may ask the person ONE closed question - 2 to 6
options, optionally several picks (`multiple`) or an answer in their own words (`allowOther`) -
instead of guessing, through its built-in `ask_user` tool (off by default; the rules, the bounds and
the cap are the [core's](https://github.com/dudko-dev/agents/blob/main/packages/agent-web/docs/capabilities.md#asking-the-user-a-question-with-choices)).
`useAgent` answers it when the config turns it on without a handler of its own, and `<AgentChat>`
shows the question where the consent cards are:

```tsx
const agent = useAgent({ model, tools, askUser: true }) // or { timeoutMs, maxPerRun }
<AgentChat controller={agent} />
```

|                                          |                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useAgent().pendingQuestions`            | the questions waiting in this tab, oldest first (`PendingQuestion`: the core's `AskUserRequest` - `id`, `question`, `options: { label, description? }[]`, `multiple`, `allowOther`, `step?`, `subagent?` - plus `expiresAt` when the core has a time limit)                                                                            |
| `useAgent().answerQuestion(id, answer)`  | `{ choice: [label, ...] }`, `{ other: text }` or `{ declined: true }`; false when the question is no longer waiting                                                                                                                                                                                                                    |
| `useAgent().questions`                   | the run's questions as the reducer keeps them (`QuestionView[]`): `status` `'pending'` or how it ended (`'choice'` with the labels in `choice`, `'other'`, `'declined'`, `'timeout'`, `'stopped'`), `automatic`, `reason`, `remote`, `subagent` - never what was typed; absent until the first one, and not copied into the transcript |
| `useAgent(config, { questions: false })` | leave the questions to the host: `askUser` then needs its own `onQuestion`                                                                                                                                                                                                                                                             |
| `<AgentChat showQuestions={false}>`      | hide the card                                                                                                                                                                                                                                                                                                                          |
| `renderQuestion`                         | `(question, fallback, answer) => node` - draw a question yourself; `answer(answer)` decides it                                                                                                                                                                                                                                         |
| `components.QuestionPrompt`              | swap the whole prompt for your own (same props)                                                                                                                                                                                                                                                                                        |

**Who answers.** `askUser: true` - or `{ timeoutMs, maxPerRun }`, an object without
`onQuestion` - is "on, the handler comes later": the hook supplies `onQuestion` (its queue,
`createQuestionQueue`), and the questions land in `pendingQuestions`. A host's own
`askUser.onQuestion` wins: the hook adds nothing and `pendingQuestions` stays empty. Without
`askUser` nothing changes: the core mounts no tool, and every model call is what it was.
`askUserWith(askUser, handler)` is the rule as a pure function.

`<QuestionPrompt>` works on its own too: `questions`, `onAnswer(id, answer)`, `outcomes` (the run's
`useAgent().questions`: the questions the agent went on without, a helper's role, another tab's
questions), `showOutcomes`, `showExpiry`, `showHelper`, `showRemote`, `numberKeys` (all default
true), `renderQuestion`, `labels`, `className`.

What it shows, one question at a time (with "1 of 2" when several wait - a helper's included):

- **The host's line** - "The agent asks you", or "The helper “_role_” asks you" for a helper the
  model started (its role is text the model wrote, shortened).
- **The question** and **one button per option**, its description under its label. Everything the
  model wrote is plain text: markup in a question or an option is shown as characters. The card is
  a `role="group"` named by the question; options sit side by side while there is room and one
  under the other on a phone, every target at least 40 px tall, nothing wider than 320 px needs.
- **One choice**: the option's button answers. **Several** (`multiple`): the options are toggles
  (`aria-pressed`) and **Send** sends them, in the order they were offered. **Other…**
  (`allowOther`): a field for the person's own words with its own **Send** (Enter sends, Esc
  closes it). **Skip** declines: the model is told to go on with its best judgment and say what it
  assumed.
- **Keys** - Tab reaches every button, Enter presses it; while the focus is in the card, **1-6**
  pick an option (`numberKeys`; never while typing in the field). The number badges are hidden on
  a touch screen.
- **The time left** - "If you do not answer, the agent decides by itself in 4:59" (the core's
  `askUser.timeoutMs`, default five minutes; none with `0` / `Infinity`). The step's own limit stops
  while the person is asked. When nobody answers, the core tells the model so, the card goes, and a
  line says _"The agent went on without your answer: nobody answered in time."_ with the question
  and a Dismiss button - as for a handler that failed or an answer that did not fit. **Stop** ends
  the wait at once: the card goes (a stop is the person's own doing, so no line), and the run's end
  takes every question still open down.

What the person types stays in the card's own state and goes to `onAnswer` once. The hook passes
it to the core, which gives it to the model as the tool's result; the reducer takes it out of all
it keeps (`withoutOwnWords`: an `ask_user` result that is not known to hold labels only - a choice,
a decline, no answer in time - loses its `output` in `step.tool-result`, in `step.complete` and in a
helper's events), so it is not in the steps, the transcript, a saved chat or the event log, and the
core's `user.question-answered` never carries it. The raw events a host taps with `onEvent` are the
core's, words included. `questionChoiceOf(question, picked)` / `questionOtherOf(question, text)`
are the card's answers as pure functions, `askUserOutputKept(output, ok)` the rule of what is kept.

## Questions from MCP servers (elicitation)

An MCP server may ask the **user** something in the middle of a tool call - a form, or a page to
open. The MCP hooks collect the questions when their `elicitation` option is on (off by default:
then nothing is passed to the core and a server cannot ask); the chat shows them where the consent
cards are:

```tsx
import { useMcpServers } from '@dudko.dev/agent-web-react/mcp'

const mcp = useMcpServers({ elicitation: { url: true } })
const agent = useAgent({ model, tools: mcp.tools }, { deps: [mcp.tools] })

<AgentChat
  controller={agent}
  elicitations={mcp.pendingElicitations}
  onElicitationAnswer={mcp.answerElicitation}
/>
```

| Prop of `<AgentChat>`          |                                                                                                |
| ------------------------------ | ---------------------------------------------------------------------------------------------- |
| `elicitations`                 | the questions waiting (`useMcp().pendingElicitations` / `useMcpServers().pendingElicitations`) |
| `onElicitationAnswer`          | `(id, result)` - the hook's `answerElicitation`                                                |
| `showElicitation`              | default `true`; `false` hides the prompt                                                       |
| `renderElicitation`            | `(question, fallback, answer) => node` - draw a question yourself; `answer(result)` decides it |
| `components.ElicitationPrompt` | swap the whole prompt for your own (same props)                                                |

`<ElicitationPrompt>` works on its own too: `elicitations`, `onAnswer(id, result)`, `outcomes` (the
run's `useAgent().elicitations`, for the questions nobody answered), `showOutcomes` (default true),
`showExpiry` (default true: "Cancelled automatically in 4:05"), `showHelper` (default true: a
question from a helper's call says which helper), `renderElicitation`, `labels`, `className`.

What it shows:

- **The host's header** - which server asks, during which tool (its name as the model called it),
  and "1 of 3" when several are waiting. One question is shown at a time, oldest first.
- **The server's words** under a caption that says whose they are ("From the server
  “_server_”"), as plain text: markup in a message is shown as characters. The field titles,
  descriptions and option names are the server's text too, and sit in the same box.
- **A form** with exactly the fields the core lets through: text (plain, email, URL, date, date and
  time; length limits), numbers and whole numbers (bounds), a tick box, a select (plain options,
  titled `oneOf`, the older `enumNames`), a multi-select (`enum` or titled `anyOf` items, with a
  minimum and maximum). Required fields are marked, defaults are filled in. **Submit** checks the
  form by the core's rules first; a field that breaks one gets a message that names it (_"Seats must
  be 8 or less."_), the first one is focused, and nothing is sent until the form is fixed.
  **Decline** is a no, **Cancel** dismisses the question; both send nothing of what was typed. A
  date and time goes to the server in RFC 3339 with its offset.
- **A link**: the host it leads to, large; the whole address as text; **Open in a new tab**, which
  opens it only on the click (`noopener,noreferrer`), then **I have finished there** (the accept),
  **Decline** and **Cancel**. Nothing on the card is a link, and anything but https (or http on a
  loopback host) has no Open action at all.
- **The time left** - a question waits the core's `elicitation.timeoutMs` (default five minutes;
  `0` or `Infinity`: no countdown, it waits until the run is stopped). Its step does not cut it
  short: the core stops the step's clock (`chatTimeoutMs`) while a person is asked, and the step
  goes on with the time it had left. When nobody answers, the core cancels it, the tool
  call fails, and the prompt says so: _"A question from the MCP server "crm" was answered
  automatically, and its tool call did not finish: nobody answered in time."_ - with a Dismiss
  button. The same line appears for a question the core refused before it could be shown (a form
  it cannot draw, a link that is not https, a helper not allowed to ask, a cap) and for one still
  waiting when the run was stopped.

What the user types stays in the prompt's own state and goes to `onAnswer` once: it is not in
`AgentUiState` (`state.elicitations` keeps field names only), the events, the transcript or a
saved chat. The hook passes it to the core, which sends it to the server that asked - never to the
model.

The pure half is exported for a UI of your own: `elicitationFields(schema)` (each field with its
`control`: `text | email | url | date | datetime | number | checkbox | select | multiselect`, its
label, description, options), `elicitationInitialDraft(schema)`, `elicitationFormAnswer(schema,
draft)` (`{ ok: true, content }` or `{ ok: false, issues }`, an `ElicitationIssue` per field:
`kind` and `limit`, never the value), `elicitationLink(url)` (`host`, `href`, `openable`) and
`formatCountdown(ms)`. The queue behind the hooks is `createElicitationQueue` in
`@dudko.dev/agent-web-react/mcp`, for a host that calls the core's `connectMcpHttp` itself.

## Markdown answers

`<AgentChat>` draws a message as the plain text it is - a host that wants Markdown passes
`renderContent`. The package has a renderer for it, behind its own subpath (the main entry carries
none of it):

```tsx
import { AgentChat } from '@dudko.dev/agent-web-react'
import { markdownContent, markdownFileContent } from '@dudko.dev/agent-web-react/markdown'

;<AgentChat
  files={vfs}
  renderContent={markdownContent} // the assistant's answers as Markdown, streamed while written
  renderFileContent={markdownFileContent} // a .md file's preview: Rendered / Source
/>
```

- `markdownContent(message)` - an assistant's answer through `<Markdown>` (with `streaming` while
  `message.pending`); the person's own text, and a run's error, as the plain text they are.
- `markdownFileContent(file, text)` - a `.md` / `.markdown` file through `<Markdown>`, any other
  `undefined` (its source is shown). `isMarkdownPath(path)` is the test.
- `<Markdown text streaming? className? linkAllowed?>` - the renderer itself, for your own
  `renderContent` (an error drawn your way, a model's answer elsewhere) or anywhere outside the
  chat. A `<div class="awr-md">` of elements; `className` is added to it.
- `markdownContentWith({ linkAllowed })` - `markdownContent` with a link policy: a public chat
  that should send people only to its own sites. `linkAllowed(href)` decides per link; a link it
  refuses is drawn as its words and its address, both text (nothing to click). Build one from a
  list of hosts with `linkPolicyOf(['example.com', 'github.com/your-org'])` (the ui package's
  `linkHostAllowed`: `http(s)` only, the host exactly - no subdomain -, no user or port, a path
  entry a prefix by whole segments). `<dd-agent-chat link-hosts="…">` is the same.

What it draws: paragraphs with their line breaks, headings (`#` as `<h3>`, `##` as `<h4>`… - an
answer's headings sit under the chat's own), lists (nested), code blocks (`data-lang`), quotes,
rules, tables (in a box that scrolls sideways, `.awr-md__table`; a cell of a sentence wraps,
`.awr-md__cell--long`), bold, italic, struck text, inline code and links. Its look is the `awr-md`
block of `styles.css`: every rule under `:where()`, so any rule of yours for the same elements wins.
While an answer is written nothing already on the screen changes its kind or gets shorter (a
heading is not a paragraph first, a table's header waits for its rule, `**` never shows), and only
the last block is parsed again; the finished answer takes over the same elements. Parses of
finished texts are cached by their text (64).

It is a security boundary - the text is the model's:

- **No markup from the text**: raw HTML is shown as text; the elements and their attributes are the
  renderer's own (no `dangerouslySetInnerHTML` anywhere in it).
- **A link only to `http(s)` or `mailto`** (`safeHref`), opened in a new tab with
  `rel="noreferrer noopener"`; `javascript:`, `data:`, `vbscript:`, `//host`, relative addresses
  and their obfuscated forms (entities, percent-encoding, blanks inside, case) stay text.
- **A link to a workspace file** (its destination a workspace path, percent-decoded first; or a
  code span that is one) is a [`<WorkspaceFileLink>`](#files-an-answer-names): a control that opens
  the file in the page, never an `<a href>` - only inside a transcript with `files` whose listing
  has the file; anywhere else, its words. Nothing inside a link's words is a link or a control.
- **No picture is loaded from an answer**: `![a](https://…)` is `!` and a link.
- **Linear on any text** - hostile runs of `*`, `_`, `[`, backticks, `>`, `|` or ever-deeper lists
  cost what plain text does.

The tree itself is `@dudko.dev/agent-web-ui/markdown` (re-exported here: `parseMarkdown`,
`parseMarkdownStreaming`, `safeHref`, the `Markdown*` types…) - a renderer of another front end
draws the same tree.

## Models on this device

`<DeviceModels>` lists the models a host can run IN the browser - a chat model on WebGPU (WebLLM),
an embeddings or speech model on WebAssembly (transformers.js) - with each one's size, licence and
fit for this device, what is on the device now, and the total. The ENGINES are the host's: this
package imports neither WebLLM nor transformers.js. The host describes the catalogue
(`DeviceModelInfo`: `id`, `name`, `bytes`, `memoryBytes?`, `licence?` - `name`, `url`, `linkText`,
`commercial: 'no' | 'limited'` -, `fit?`, `fitNote?`, `notes?`, `more?` for the rows behind "Show
all", `group?` - `chat` / `images` / `speech-to-text` / `text-to-speech` / `embeddings`, a section each in that
order, headed when there is more than one (`showGroupTitles`), each with its own "Show all" -,
`consentNote?` - the host's own words for that model's consent), reads what is on the device (`statuses`: `DeviceModelStatus` by id - `phase` `absent` /
`partial` / `downloading` / `stopped` / `failed` / `ready` / `unknown`, `loaded` / `total` or
`progress`, `error`, `persistence` `kept` / `may-evict`), and runs the downloads.

```tsx
import { DeviceModels } from '@dudko.dev/agent-web-react'

;<DeviceModels
  models={catalogue}
  statuses={statuses}
  hosts={['huggingface.co']}
  onDownload={(id) => engine.download(id)} // only ever from the consent's confirm button
  onStop={(id) => engine.stop(id)}
  onDelete={(id) => engine.delete(id)} // asked first, in the row
/>
```

What it guarantees: **nothing downloads before the person's yes.** Download opens a consent in the
row - the size, where from, the licence (and its commercial limit), the fit, and, when the models
on the device would then take more than 5 GB, the warning - and only its confirm button calls
`onDownload` (with the `DeviceModelConsent`: the bytes shown, the total after). A host's own guards
stay where they are (the app's worker refuses a download without its consent object; WebLLM's
fetch stays closed until the yes): the component only decides when the host is asked.

The rest: one download at a time (every other Download waits), the progress with Stop, a model on
the device with Delete (a question in the row first), what the browser answered to keeping the
files, and the total under the heading with a clear warning past 5 GB (`limitBytes`, default
`DEVICE_MODELS_WARN_BYTES` = 5 GiB; `selected` and `extraBytes` - another feature's models - count
too). A model that does not fit (`too-big`) or cannot run (`unsupported`) is listed, not offered;
`heavy` and `unknown` are offered with a note. A host with no fit rule of its own may use
`deviceModelFitOf(model, { supported, memoryBytes })`.

Where the consent opens: `consent="inline"` (the default) in the model's row, for a list with
room; `consent="dialog"` in a modal `<dialog>` over the page (the page inert behind it, the focus
kept in it, Esc closes it - nothing downloaded - and the focus goes back to the Download that
opened it), for a narrow list such as a sidebar (Pipeline Studio). Either way it is the same
consent markup, and only its confirm calls `onDownload`.

A host's own model picker can open a model's consent without its Download being pressed:
`consentFor` (the model's id - the person chose a model that is not on the device yet). It is the
same question, and still only its confirm calls `onDownload`; a model on the device, or one that
cannot be downloaded, opens none. `onConsentCancel(id)` says the person answered no (Cancel, or Esc
in the dialog), so the picker keeps what was chosen before.

Props: `consent`, `consentFor`, `onConsentCancel`, `showGroupTitles`, `selected`, `statusesRead` (until true, nothing is offered as missing), `onConsentOpen`
(read the room the browser states, say), `canConfirm` (false: the confirm is disabled - no room),
`hosts`, `extraBytes`, `limitBytes`, `labels`, `headingLevel`, `showTitle`, `showTotals`,
`showLicence`, `showSize`, `showFit`, `showPersistence`, `showAll`, `lead`, `notice`, `renderGroupNote` (under a section's heading: the host's note on that group),
`renderRowExtra`, `renderRowActions`, `renderConsentExtra` (the host's own lines in a consent),
`theme`, `className`. The view model behind it is the ui package's (`deviceModelsView`,
`deviceModelConsent`, `deviceModelsReducer` for a host that keeps the statuses with it). Test ids:
`device-models`, `device-shortlist` / `device-all`, a row `device-model-<id>` (`data-device-model`,
`data-phase`, `data-fit`), `device-download`, `device-consent`, `device-consent-ok`,
`device-consent-over-limit`, `device-progress`, `device-stop`, `device-ready`, `device-delete`,
`device-delete-dialog`, `device-delete-confirm`, `device-models-over-limit`, `device-group-<group>`,
`device-consent-dialog`, `device-consent-note`. Its look is the
`.awr-dm` block of `styles.css` (the chat's tokens). For a page without React it is
`<dd-device-models>` (`@dudko.dev/agent-web-element/device-models`).

## The graph of agents (the Orchestrator mode)

A run in the core's Orchestrator mode (`mode: 'orchestrator'`, or `'auto'` when the triage chose a
graph) lays the work out as a graph of agents and runs it on the pipeline engine. The state folds
it into `AgentUiState.graph` and the run's `ChatMessage.graph` (`GraphView`: `versions` - the
planner's graph, then each applied edit with its `reason`, `trigger` and `diff` -, `edits` - the
ones refused or waiting for the person -, and `run`, the graph's run as `pipelineStateReducer`
folds it: the nodes' status and visits, the edges that fired). A node's agent speaks as a helper
(`subagent.*` with `nodeId`): the transcript shows the nodes as helpers, as ever. `useAgent`'s
`run(goal, { mode: 'orchestrator' })` runs one turn in the mode - a command such as
`/orchestrate <task>` (an action with `args: 'required'`, [your own commands](#your-own-commands))
lets the person ask for it from the message box. A graph costs more model calls than a plan: the
orchestrator's, one or more per node and visit, and the answer's.

The sheet is the pipeline entry's `GraphSheet` - not in the chat's entry (a chat carries no
canvas) - handed to `<AgentChat renderGraph>`:

```tsx
import { GraphSheet } from '@dudko.dev/agent-web-react/pipeline'
import '@dudko.dev/agent-web-react/pipeline.css'

;<AgentChat
  controller={agent}
  renderGraph={(p) => (
    <GraphSheet
      {...p}
      onOpenInStudio={(definition, version) => openInStudio(definition, version)}
    />
  )}
/>
```

With it, an answer that has a graph shows a "Graph of agents · v2" button above its activity, and
the composer's agents chip opens the graph of the run under way (`showGraph={false}` hides both;
`MessageList`'s `onOpenGraph` / `showGraph`, `AgentComposer`'s `onOpenGraph`). `GraphSheet`: the
pipeline editor read-only (`staticPipelineController(graph)`: the statuses, no Run / Stop), a
timeline of versions under it (`showTimeline`, `renderTimeline`) - picking one draws it with what
changed: added nodes ringed (`.awr-graph__node.is-added`), changed ones (`is-changed`), removed
ones as ghosts (`is-removed`) -, the refused / waiting edits as chips, "Open in Studio" (only with
`onOpenInStudio`; the ui package's `writeStudioHandoffById` / `takeStudioHandoffById` hand a
document to Pipeline Studio through the origin's shared storage under an id of its own
(`newStudioHandoffId`, a UUID: one slot per handoff, so two never take each other's place; Studio
opens it at `/studio/import/<id>`), taken once, validated, within 10 minutes - the single slot of
`writeStudioHandoff` / `takeStudioHandoff` stays readable for older pages) and
"Download JSON" (`showDownload`: the version as a pipeline document). Esc and × close it. Beside the canvas, a read-only
summary for a viewer (no field to edit): the nodes, the connections, the limits (visits per node,
runs in total, the edits the editor may make - `graph.maxEdits`, from the core's
`orchestrator.graph`), the visits so far and the version's note (the edit's reason, or the
planner's thought). The canvas fits the graph on open, up to 1.5× its size. Under 760 px the sheet
fills the screen, the graph opens readable at its first node, and the summary is under the canvas,
folded. Labels: `graphOpen`,
`graphVersion`, `graphByPlanner`, `graphByEditor`, `graphTriggers`, `graphEditRefused`,
`graphEditPending`, `graphOpenStudio`, `graphDownload`, `graphSummary`, `graphNodes`, `graphConnections`, `graphVisitsPerNode`, `graphTotalRuns`, `graphMaxEdits`, `graphVisitsUsed`, `graphNote`,
`graphVisits` _(fn: n)_, `graphRunStatus` _(map: running, done, failed, stopped)_, `graphNotRun`,
`graphVisitOf` _(fn: name, visit)_, `graphVisitTask`, `graphVisitGot`, `graphVisitDid`,
`graphVisitAnswer`, `graphVisitFailed`, `graphVisitRoute` _(fn: route)_, `graphVisitWhy`,
`graphPickNode`.

What each agent did is in the sheet. A click on a node (or `focus: { nodeId, visit? }`) shows its
visits beside the canvas (under it on a phone): the node's task, and for each visit its status and
route, the outputs it was handed (a reviewer's notes on a revise among them), its agent's steps
(`PipelineVisitView.steps`: what each was and what it said) and tool calls, its answer
(`renderContent` - `<AgentChat>` passes its own, so the app's Markdown draws it), the route and why,
its tokens and time, and a failure's error in full. The version chip of the newest version says the
run's state (`graphRunStatus`: never "planned" after the run ended - the ui package settles the
graph's run when its run ends), and a node the run never reached is marked `graphNotRun`
(`.awr-graph__node.is-notrun`). In the transcript, an answer with a graph counts its visits and the
agents that ran (`graphVisits`, `agents`) in its activity line, and its activity lists the visits
(`.awr-graphvisits`): each opens the sheet at that visit (`onOpenGraph(messageId, focus)`,
`GraphSheetRenderProps.focus`).

The composer's agents chip (`showAgents`, on by default; the pulsing dot and the count of the agents
running; on a narrow bar - a phone - its icon alone, and only once the run has agents, so the model
chip keeps its words) opens a menu of the run's agents (`agentsTitle`, `agentsNone`): `SubagentTree` with a Stop
for a running one (`stopSubagent`), and with `renderGraph` a "Graph of agents" button.

## Customising

Colours, type, skins and motion in one place, with a palette for light and dark:
[Styling the chat](../../agent-web-ui/docs/styling.md).

**Show / hide** — the `show*` props above, `composer={false}`, `history`,
`files`.

**Labels (i18n)** — every string is a label, counted phrases are functions so
plurals work in any language:

```tsx
<AgentChat
  labels={{ send: 'Senden', steps: (n) => `${n} ${n === 1 ? 'Schritt' : 'Schritte'}` }}
/>
// or for a whole tree:
<AgentLabelsProvider labels={deLabels}>…</AgentLabelsProvider>
```

See `defaultLabels` for the full list (the demo ships complete Spanish and German sets in
`apps/demo/src/i18n.ts`).

### In your language

The labels the chat shows are translated into 33 languages in `@dudko.dev/agent-web-ui/locales` -
the translations of the app at https://agent.dudko.dev/app/: `en`, `ru`, `uk`, `be`, `pl`, `cs`,
`sk`, `hr`, `sr`, `sr-Latn`, `bg`, `ro`, `hu`, `de`, `fr`, `it`, `es`, `pt`, `nl`, `da`, `sv`,
`nb`, `fi`, `el`, `sq`, `ca`, `tr`, `es-419`, `pt-BR`, `fr-CA`, `ht`, `qu`, `gn`. The package comes
with this one (it is its dependency); with pnpm, add `@dudko.dev/agent-web-ui` to your own
dependencies to import it.

```tsx
import { loadAgentLabels } from '@dudko.dev/agent-web-ui/locales'

// Before the first render…
const labels = await loadAgentLabels('ru')
root.render(
  <AgentLabelsProvider labels={labels}>
    <AgentChat />
  </AgentLabelsProvider>,
)

// …or when the person picks another language (keep the previous labels until it is there):
const [labels, setLabels] = useState<AgentLabelsOverride>({})
useEffect(() => {
  let live = true
  void loadAgentLabels(language).then((l) => live && setLabels(l))
  return () => {
    live = false
  }
}, [language])
return <AgentChat labels={labels} />
```

- `loadAgentLabels(tag)` takes any BCP 47 tag: the exact tag, then language and script
  (`sr-Latn-RS` → `sr-Latn`), then language (`de-AT` → `de`, `es-MX` → `es`), then English.
  `agentLabelLocaleOf(tag)` says which it picks, `AGENT_LABEL_LOCALES` lists them.
- Each language is a chunk of its own (`import()` per language): a page in Russian downloads
  Russian only. To put one in your main bundle, import it:
  `import { labels } from '@dudko.dev/agent-web-ui/locales/de'`.
- What a language does not cover stays `defaultLabels`' English, merged key by key (nested groups
  too) - as any `labels` you pass. `emptyState` is not translated: it is your app's words; add it
  (`{ ...labels, emptyState: '…' }`), and any other wording of your own the same way.
- Counted phrases use the language's plural rules (`Intl.PluralRules`) and its number format
  (`Intl.NumberFormat`): "21 шаг", "5 шагов"; "1 234" in Russian, "1.234" in German.
- `ht` (Kreyòl ayisyen), `qu` (Runa Simi) and `gn` (Avañe'ẽ) are machine translations.
- Your own wording or another language: `labelsFromCatalog(tag, { ...catalog, send: '…' })`, with
  `catalog` from `@dudko.dev/agent-web-ui/locales/<tag>` (or English's to translate).

There is no React hook for this on purpose: loading is one `await`, and when to show the new
language (wait, or keep the old labels until it arrives) is the host's call - the app waits for
its catalog and the labels together, in one `Promise.all`.

**Render props** — take over a part and keep the rest; each gets the built-in
rendering as `fallback`:

```tsx
<AgentChat
  renderContent={markdownContent} // or your own: (m) => <MyMarkdown text={m.content} />
  renderToolCall={(call, fallback) =>
    call.name === 'make_move' ? (
      <li>
        <ChessMove move={call.input} />
      </li>
    ) : (
      fallback
    )
  }
  renderToolCard={(call, message) =>
    call.name === 'place_order' ? <OrderCard call={call} /> : null
  }
  renderAttachment={(a) => <MyThumb attachment={a} />}
  renderMessage={(m, fallback) => <Animated key={m.id}>{fallback}</Animated>}
  renderApproval={(req, fallback) => fallback}
  renderElicitation={(question, fallback, answer) => fallback}
  renderQuestion={(question, fallback, answer) => fallback}
  renderSubagent={(node, fallback) => fallback}
  renderMedia={(media, message, fallback) => fallback}
  renderFile={(file, message, fallback) => fallback}
  renderFileContent={(file, text) => undefined}
/>
```

**When a message is drawn again** — `<MessageList>` keeps what it drew of a message until the
message is another object (the agent's state makes a new one for a message that changed) or a prop
it can use is another one, so a streamed answer does not redraw a long transcript. A render prop
that closes over changing state is a new function then, and its messages are drawn again - a
`useCallback` is not needed to be up to date, it only saves the redraw. What a render prop reads
from outside React (a mutable object, a ref) is not noticed: close over state, or give the function
a new identity. `renderMessage` is asked for every message and `renderToolCard` for every tool
call, at every draw of the list.

**Slots** — `slots={{ header, headerStart, headerEnd, beforeMessages,
afterMessages, footerStart, sidebar }}` (`header: false` hides it).

**Components** — swap whole parts with your own (same props):
`components={{ Composer, MessageList, HistoryList, FilesPanel, ApprovalPrompt, ElicitationPrompt, QuestionPrompt }}`.

**Theme** — `theme="auto" | "light" | "dark"`, the `--awr-*` custom properties
(colours, radius, fonts, `--awr-sidebar-width`, `--awr-files-width`, `--awr-scrim` - the
shade beside an open side panel on a narrow chat; `transparent` hides it, a tap still closes),
`classNames={{ root, main, header, body, footer, sidebar, files, scrim }}` and
`className` / `style`. Components used outside `<AgentChat>` get the theme
tokens inside an element with class `awr-theme`.

**Motion** — `motion="auto" | "reduced" | "none"` (`data-awr-motion` on the root; default
`"auto"`). Built in and soft by default: the side panels slide in and out (over the chat on a
narrow one, under a fading shade), menus and popovers, dialogs, consent / question cards and
notices ease in, a message of a turn just begun rises in (never what is there at the first paint
or a saved chat opened), each new step and tool call of the answer being written settles in,
disclosures (the activity, a thought, a plan) unfold by height and close at once (the browser's
`::details-content`; at once where that is not supported), and a saved chat being read (or a server's session being replayed:
the snapshot's `restoring`) shows a quiet placeholder - never the empty state - then fades in. Only `transform` and `opacity` move.
`"reduced"` keeps a short fade and drops every movement - what `"auto"` does when the device asks
for reduced motion (`prefers-reduced-motion`); `"none"` turns it all off. The tokens, on
`.awr-chat` (or any ancestor): `--awr-motion-duration-fast` / `-base` / `-slow` (150 / 220 /
320 ms), `--awr-motion-duration-exit` (160 ms: what leaves goes faster than it came; 0 for all of
them turns motion off), `--awr-motion-ease-out` / `-ease-in-out` / `-ease-in`, and how far a part
travels: `--awr-motion-rise` (6px), `--awr-motion-shift` (16px), `--awr-motion-sheet` (100%),
`--awr-motion-scale` (0.97). A closing side panel stays drawn for its exit, `inert`. Menus,
dialogs, the app's sheet, consent / question cards and notices leave softly too: when React removes
one, `<AgentChat>` puts back a copy of it (`inert`, `aria-hidden`, no ids or roles, `is-leaving`)
that plays the exit - a menu shrinks, a dialog fades, the sheet slides down, a card folds away by
height - and goes (at once with `"none"`). An MCP App's consent (armed: it counts a press only once
it has been shown, uncovered and still) only fades in, is never copied, and while one is on the
screen nothing leaves by folding.

**Skin** — `skin="default" | "glass" | "<your own>"` (`data-awr-skin` on the root; default
`"default"`, no attribute: the look above, unchanged). Switched at run time - the run, the cards
and the open panels stay. `"glass"`: translucent surfaces (the header, the message box, the side
panels, menus, dialogs, consent / question cards) that blur what is behind them, with a specular
edge and a soft shadow, over a soft backdrop behind the chat (`--awr-glass-backdrop`: set it to
your page's picture, or `transparent` to show the page), light and dark. Every text stays WCAG AA
over any page (no fill clearer than about 80%); one layer of blur at a time; opaque where
`backdrop-filter` is missing, the device asks for less transparency or more contrast (edges
drawn), or forced colours are on. Tune it with the `--awr-glass-*` tokens (`--awr-glass-blur`,
`--awr-glass-saturate`, `--awr-glass-fill`, …). A skin of your own is a block of `--awr-*`
overrides (and any rules) under `[data-awr-skin='your-name']` - the ui package's README, "Skins".

**Preset** — `preset="graphite" | "paper" | "liquid" | "frost" | "terminal" | "contrast" |
"orchid"` (`ChatPresetId`; `data-awr-preset` on the root): a whole look in one word - the preset's
`--awr-*` tokens (the stylesheet's "Presets" section), and its theme and skin. A base to tweak:
`theme` / `skin` given win over the preset's; your inline `style` and your CSS on `.awr-chat`
after the chat's sheet win over its tokens (`<AgentChat preset="paper" style={{ '--awr-accent':
'#0a7f5a' }}>`). Switched at run time like the skin. An unknown id is ignored, with a warning in
development. The looks: [Presets](https://agent.dudko.dev/docs/styling/#presets).

## Inside a shadow root

The chat works the same when it is mounted inside a shadow root - a web component's, as
`@dudko.dev/agent-web-element`'s `<dd-agent-chat>` does by default. Adopt `styles.css` into that
root (`shadowRoot.adoptedStyleSheets`, or a `<style>` in it): a stylesheet of the document does not
reach inside.

Seen from the document, everything inside a shadow root is its host: `document.activeElement` is
the host, a click inside comes from the host, and `document.elementFromPoint` over a button answers
the host. So the components never ask the document - they ask the root they live in
(`@dudko.dev/agent-web-ui`'s `rootOf`, `activeElementOf`, `isEventInside`, `eventTargetOf`,
`deepElementFromPoint`, `composedContains`, `listenScrollAround`, `portalHostOf`):

| Where                                                                | It read                                           | It reads now                                                                                         |
| -------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| the composer's menus (model, consent mode): close on a click outside | `event.target` of a `mousedown` on the document   | `isEventInside`: the event's composed path                                                           |
| the menus' arrow keys                                                | `document.activeElement`                          | `activeElementOf(menu)`: the menu's root                                                             |
| the menus' place, an app's full screen: follow a scroll              | `scroll` on the window                            | the window and every shadow root around (`listenScrollAround`) - a scroll never leaves a shadow root |
| files pasted outside the message box                                 | the paste's and the last click's `event.target`   | the innermost target (`eventTargetOf`, `isEventInside`)                                              |
| the armed "yes" buttons of MCP Apps: uncovered?                      | `document.elementFromPoint`                       | `deepElementFromPoint`: the page's top element, then down through open shadow roots                  |
| an app's full screen: the person acted in its frame?                 | `document.activeElement === frame`                | the focus followed through open shadow roots                                                         |
| an app's prompts take the focus; the focus back after full screen    | `document.activeElement`                          | the frame's root (nothing focused: the document's body)                                              |
| an app's menu: close on a click outside                              | `event.target` of a `pointerdown` on the document | `isEventInside`                                                                                      |
| the image viewer's and the file dialog's focus traps                 | `document.activeElement`                          | `activeElementOf(dialog)`                                                                            |
| where the viewer and the file dialog are drawn                       | `.awr-chat` / `.awr-theme`, else `document.body`  | the same, else the shadow root (its styles apply there)                                              |
| a side panel on a phone: the focus in and back                       | `document.activeElement`                          | the panel's root; nothing focused: the document's body                                               |
| a server's question: the first field with a problem                  | `document.getElementById`                         | the form's root `getElementById`                                                                     |
| the transcript keeps its place while content arrives                 | `document.elementFromPoint`                       | `deepElementFromPoint`, `composedContains`                                                           |

In the light DOM each of these answers exactly what the document's own does. The dialogs over each other
(a file previewed from a preview, the viewer over a dialog, an app's full screen) are one stack for
the page, wherever each lives: the topmost takes the keys. The consent guards among these - the
armed buttons, the full-screen gesture, the dialogs' "topmost takes the keys" - hold in a
shadow root as well as in the light DOM.

## Hooks and helpers for your own UI

|                                                                                                                                                                                                          |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useAgent`                                                                                                                                                                                               | the agent, its UI state, `run(goal, { images, files, attachments, label })`, `send` / `stopSubagent` (steer a running agent), `forgetSkill` (the notebook), consent, the model's questions (`pendingQuestions`, `answerQuestion`), `compact`, `sessionId`, `loadChat`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `createAgentController` (`@dudko.dev/agent-web-ui/controller`)                                                                                                                                           | what `useAgent` is made of, without React: a store (`getSnapshot` - frozen, a new object on every change -, `subscribe`, the same methods, `update(config, { options, rebuild })`, `dispose()`); `useAgent` is this controller and `useSyncExternalStore`. For a front end of another framework, or none (the ui package's README, "Controller")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `useChatHistory`                                                                                                                                                                                         | saved chats over a `ChatHistoryStore` or any `ChatRecordStore` (follows the other tabs' saves; [several tabs](#several-tabs)); `labels: { voiceMessage }` - the title of a chat begun by attachments only (`chatTitle`, `attachmentsText`); `select(id)` resolves `false` when no chat of that id is saved here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `useChatBinding` / `createChatBinding`, `isChatId`, `chatIdOf`, `chatIdOfFragment`, `chatFragment`                                                                                                       | the saved chat bound to your page ([above](#link-a-conversation-to-your-pages-address)): `<AgentChat chatId onChatChange>` is this hook; the chat-id rule and `#chat=<id>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `mergeChatRecord(view, stored, base)`                                                                                                                                                                    | what `useChatHistory` saves when another tab saved the chat since this tab read it: the stored record, with this tab's own new messages - those not in `base.known`, by identity - after it, each one before a stored turn that began later (`ChatMessage.startedAt`; a stored message without a time is never passed) (pure; `base: ChatBase` = `{ known: Set<ChatMessage>, updatedAt }`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `saveChat(store, view, base)`                                                                                                                                                                            | the save `useChatHistory` does: the store's `save` - on `ChatHistoryStore`, `mergeChatRecord` inside one readwrite transaction (`putMerged(id, merge)`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `unchangedSince(messages, base)`                                                                                                                                                                         | the transcript is the very messages read or written - nothing to save                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `lessonsOf`                                                                                                                                                                                              | the agent's own skills (`agent.listLearnedSkills()`) as `LessonView[]` - what the hook seeds the notebook with                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `useVirtualFiles`                                                                                                                                                                                        | a live listing of a `VirtualFileSystem` + upload / remove / read (re-read on another tab's `files` notice too)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `useSpeechToText`                                                                                                                                                                                        | Web Speech API, or `createRecognizer`: `{ supported, listening, finishing, interim, error, errorMessage, start, stop, toggle }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `createRecordingRecognizer`                                                                                                                                                                              | a recognizer that records and hands the audio to your `transcribe` ([voice](#voice-dictation-and-read-aloud))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `useAudioRecorder` / `startRecording`                                                                                                                                                                    | record from the microphone: `{ supported, state, elapsedMs, error, limited, start, stop, cancel, clear }`; every track stopped when it ends                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `useReadAloud` / `createBrowserSpeaker` / `createAudioSpeaker` / `useSpeechVoices`                                                                                                                       | read answers aloud: one at a time, the device's voices or an engine that makes audio, in each answer's own language; `speakableText`, `splitForSpeech`, `voiceFor`, `voicesOf`, `languageOfText`, `scriptOfText`, `scriptOfLanguage` (type `SpeechScript`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `useFollowScroll(ref, turn?, live?, opened?)`                                                                                                                                                            | what `<AgentChat>` does with its transcript's scroll position: `ref` is the scrolling element, whose children are the transcript's parts in normal flow; it stays at the end while content arrives, leaves the person where they read once they moved up, and goes to the end when `turn` changes (pass a value that changes when the person sends a message). `live` (default `true`): whether content is arriving - while it is not, a part that grows by itself without a render (an app's frame, a `<details>` opened) unfolds where it is instead of being followed. `opened` (a fourth argument, optional): a value that changes when a conversation is read back onto the screen (a saved chat, a replayed session) - it is shown at its end and stays there while its parts come in after the first drawing (a picture read from the workspace, the chips of the files it names), until the person touches the transcript or 10 s pass. It turns the browser's own scroll anchoring off for that element (`overflow-anchor: none`) and keeps the place itself, the same in every engine. `followsAfterScroll(following, before, now)` / `followsAfterResize(…)` are its rule as pure functions over `ScrollMeasure`s (`{ scrollTop, scrollHeight, clientHeight }`), with `FOLLOW_LEAVE_PX` / `FOLLOW_REJOIN_PX`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `useMcp` / `useMcpServers`                                                                                                                                                                               | one or several MCP servers, merged tools — import from `@dudko.dev/agent-web-react/mcp`. With `apps: true` they declare MCP Apps and return `apps` for `<AgentChat mcpApps>`. `instructions` (on `useMcp`, and on each of `useMcpServers().servers`) is what the server told the agent in its handshake - third-party text that goes into the agent's prompt: show it to the user as the server's words. `protocol` (`useMcp`) / `servers[i].protocol` and `protocols` (`useMcpServers`) are the negotiated MCP revisions; a server is connected with `protocol: 'legacy' \| 'auto' \| 'modern'` (`connect` / `add`) and, experimentally, `skills: true` or `{ consent, dynamic }` (its MCP skills join the agent's catalog as `<server>/<skill>`, so the run's skills - `message.skills` - name the server; `servers[i].skills`; a skill is let into the agent's context only once a person allowed it, see [consent](#tool-consent)) and `apps: false` (that server's apps off, the hook's `apps` the default; `servers[i].apps`). `pendingElicitations` / `answerElicitation` are the servers' [questions to the user](#questions-from-mcp-servers-elicitation). Options: `clientName`, `clientMetadataUrl` (a client ID metadata document, CIMD, used as the OAuth `client_id` where the authorization server supports it; per server through `oauth.clientMetadataUrl`; `oauth.registration: 'auto' \| 'cimd' \| 'dcr'` per server - whichever the server supports, the document only, or dynamic registration only - and `oauthRegistration` / `servers[i].oauthRegistration` say which way was taken), `redirectUrl` (where every sign-in comes back to; default this page; per server through `oauth.redirectUrl`), `onLog`, `elicitation` (`true` or the core's settings; off by default), `apps` (off by default) — see the README |
| `createQuestionQueue`, `askUserWith`, `questionTimeoutOf`, `questionChoiceOf`, `questionOtherOf`, `withoutOwnWords`, `askUserOutputKept`                                                                 | the model's questions: the queue behind `useAgent`'s (the controller's) `answerQuestion` (`handler` as `askUser.onQuestion`; a question whose `signal` aborts leaves it; `answer`, `cancel`, `dispose`, `pending`), the hook's rule for `askUser`, the time limit, the card's answers and what of a question's result a view keeps ([above](#questions-from-the-agent-ask_user))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `elicitationFields`, `elicitationInitialDraft`, `elicitationFormAnswer`, `elicitationLink`, `formatCountdown`                                                                                            | the elicitation prompt's pure logic ([above](#questions-from-mcp-servers-elicitation))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `mcpOAuthProviderOptions`                                                                                                                                                                                | the options the MCP hooks hand the core's OAuth provider for one server (pure; same subpath)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `useMcpAppHost`                                                                                                                                                                                          | MCP Apps: reads an app from its server, puts its tool calls through the agent's gate, holds its link / message / file / sampling requests ([above](#mcp-apps-a-servers-interface-in-the-chat)); `sandbox: { url, timeoutMs? }` runs apps on an origin of their own ([above](#an-app-on-an-origin-of-its-own)); `downloads`, `sampling` + `sample` turn on what an app may ask for besides ([above](#what-an-app-may-ask-for-besides-a-tool-call)). `mcpAppsRouter` (`./mcp`) is the stable `apps` the MCP hooks return                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `McpAppBridge`, `buildMcpAppDocument`, `mcpAppCsp`, `appLinkOf`, `appMessageTextOf`, `clampAppHeight`, `appHeightCap`, `nextAppHeightCap` (`APP_MAX_HEIGHT`, `APP_HEIGHT_SCREENS`, `APP_HEIGHT_CEILING`) | the frame's security core, pure: the bridge without a DOM, the shell, the policy, the link and message checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `createPromptArming`, `PROMPT_ARM_MS`                                                                                                                                                                    | an app's "yes" button's input protection, pure: armed after 500 ms shown and still, disarmed by a move; a press from before the arming or a key repeat never counts (`<ArmedButton>` reads the screen for it)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `agentStateReducer`                                                                                                                                                                                      | the pure event → UI reducer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `agentStatusOf(state)`                                                                                                                                                                                   | the status `useAgent` returns: `running` while another tab runs the conversation and this one is `ready` / `idle`, else its own                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `pendingApprovalsOf(state)`                                                                                                                                                                              | the consent requests this tab can answer: pending, and not another tab's (`ApprovalView.remote`) - `useAgent`'s `pendingApprovals`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `subagentTree`                                                                                                                                                                                           | `agent.subagents` (flat) as nested `SubagentNode[]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `webSearchOf`, `mediaFamilyOf`, `decisionNote`                                                                                                                                                           | a `web_search` result as a view, the family a generated file may be shown as, the decision model's sentence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `useAgentContext` / `useOptionalAgentContext`                                                                                                                                                            | the controller of the enclosing `<AgentProvider>` (the first throws outside one, the second returns `undefined`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `useLabels` / `mergeLabels` / `defaultLabels`                                                                                                                                                            | the labels in effect, merged over a base, and the English defaults ([below](#label-reference))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `parseSlash`, `filterCommands`, `attachmentKindOf`, `withAttachments`, `attachmentRefusal`, `noticesOf`, `formatElapsed`, `usageLine`                                                                    | the composer's and transcript's pure logic                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `ATTACHMENT_BOUNDS`, `attachmentOverLimit`, `attachmentTransformOf`, `messageOverLimit`                                                                                                                  | the attachment size bounds and which applies when; the limits of one message ([above](#attachments-images-pdfs-files-urls))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `downscaleImage`, `imageSizeOf`                                                                                                                                                                          | the image downscaler; a picture's size from its file's header (PNG, JPEG, WebP; nothing decoded)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## Label reference

Every string the components show is a key of `AgentLabels`. Pass a partial object as `labels` (to a
component or `<AgentLabelsProvider>`); whatever you leave out falls back to `defaultLabels`. Keys marked
_(fn)_ are functions, so plurals work in any language; _(map)_ keys are objects keyed by something.

- **Frame and transcript:** `emptyState`, `status` _(map by status)_, `history`, `newChat`, `files`,
  `totalUsage`, `showHistory`, `showFiles`, `close`, `steps` _(fn: n)_, `toolCalls` _(fn: n)_,
  `subagents` _(fn: n)_, `skillsUsed` _(fn: names)_, `answerThoughts`, `answerStopped` (in place of
  the answer of a run stopped before it wrote any), `answerInterrupted` (under an answer whose run
  was cut off while it was written), `stepThoughts`, `usageTitle`,
  `tokensIn`, `tokensOut`, `tokensThink`, `tokensCached` (the words of an answer's usage line),
  `attachments`, `planned`, `replanned` _(fn: mode, reason)_, `failed`, `toolUnfinished` (a tool
  call of such an answer that had no result), `toolCostTitle`.
- **A chat that could not be saved:** `chatUnsaved` _(map by `full` / `outdated` / `other`)_,
  `chatUnsavedElsewhere` _(fn: title)_, `chatUnsavedOpen`, `chatCopy`, `chatCopied`,
  `chatCopySpeakers` _(map by role)_, `chatSaveRetry`, `chatPageReload`, `chatNotDeleted` _(fn: title)_,
  `chatNotForgotten` _(fn: title)_, `chatUnsavedMany` _(fn: count)_, `chatReloadLoses`, `chatStillUnsaved`, `chatSaveReasons` _(map by
  `full` / `outdated` / `other`)_, `chatCopiedFile` _(fn: name)_, `chatFileName`.
- **Model tiers:** `tierNames` _(map by tier: `light` / `standard` / `strong`)_, `tierReasons` _(map by
  `planned` / `default` / `fallback`)_, `escalationReasons` _(map by `blocked` / `empty-result` /
  `tool-arguments` / `output-cut` / `error`)_, `escalated` _(fn: from, to, reason)_,
  `escalatedAttemptText`, `escalations` _(fn: n)_, `attemptTag` _(fn: n)_, `replayed`, `replayedTitle`,
  `replanFailed`.
- **Notebook and fetches:** `learnedNow` _(fn: names)_, `fetches` _(fn: n)_, `fetchRefused` _(fn: reason)_,
  `notebookTitle`, `notebookEmpty`, `notebookForget`, `notebookRevision` _(fn: n)_, `notebookFrom`.
- **Memory cards:** `memorySaved`, `memoryUpdated`, `memoryForgotten`, `memoryUndo`, `memoryUndone`.
- **A change of the app:** `approvalLeadSetting`, `approvalLeadAction`, `changeNow`, `changeNext`,
  `changeAddress`, `valueOn`, `valueOff` (the consent card); `changeMade`, `changeDone`,
  `changeSince`, `changeNextMessage` (the line under the answer); `hostSettingsTitle`,
  `hostSettingsBuiltIn`, `hostSettingsLead`, `hostSettingsSwitch`, `hostSettingsNote`,
  `hostSettingsAsk`, `hostSettingsReads`, `hostSettingsLook`, `hostSettingsLookText`,
  `hostSettingsSet`, `hostSettingsSetText`, `hostSettingsPermission` _(fn: name)_ (the settings card).
- **A site the assistant asks to read** (`ApprovalView.site`): `siteLead`, `siteOnce`,
  `siteAlways`, `siteNo`, `siteAlwaysNote`.
- **Composer:** `placeholder`, `placeholderTextOnly`, `listening`, `message`, `dropHint`, `attach`, `attachTitle`, `commands`,
  `commandsTitle`, `send`, `stop`, `dismiss`, `remove` _(fn: name)_, `dictate`, `dictateTitle`,
  `stopDictation`, `micListening`, `microphone`, `model`, `thinking`, `toolConsent`, `modes` _(map by approval mode:
  `{ label, hint }`)_, `timerRunning`, `timerLast`, `agents` _(fn: n)_, `agentsTitle`, `agentsNone`, `notices` _(map
  of notice texts)_, `attachmentsOnly` (not shown: a message of attachments only is its
  attachments), `seeAttachments`, `tooLarge` _(fn: name, mb)_, `tooManyPixels`
  _(fn: name, megapixels)_, `binaryText` _(fn: name)_, `downscaledFrom` _(fn: size - the original's,
  as `bytes` writes it)_, `convertedFrom` _(fn: name)_, `tooManyImages` _(fn: names, max)_,
  `messageTooLarge` _(fn: names, mb)_, `pastedText` _(fn: chars)_, `dictatedText` _(fn: chars)_,
  `inputCount` _(fn: count, max)_, `inputLimit` _(fn: max)_, `inputLimitReached` _(fn: max)_,
  `inputLimitFull` _(fn: max)_, `pastedAsFile` _(fn: chars)_, `dictatedAsFile` _(fn: chars)_,
  `longTextRefused` _(fn: max)_ ([long pastes](#a-limit-on-the-message-box-long-pastes-as-files)),
  `attachmentSaveFailed` _(fn: names)_ ([workspace](#workspace-virtual-file-system)), `commandGroups` _(map)_, `commandNeedsText` _(fn: name - a command that needs text, [your own commands](#your-own-commands))_, `commandUseExample` _(fn: title - a command's example)_, `commandDescriptions` _(map)_, `thinkingLevels` _(map)_.
- **Voice** ([above](#voice-dictation-and-read-aloud)): `transcribing`, `micDenied`,
  `micMissing`, `micBusy`, `micUnsupported`, `dictationFailed`,
  `voiceMessage` (a recording in words: the title of a chat it starts until its transcript is
  there, the name of a message that is only a recording), `audioAttachment` _(fn: name)_,
  `audioDuration` _(fn: clock - a recording's length beside its player, `formatClock`)_,
  `readAloud`, `readAloudPause`, `readAloudResume`, `readAloudStop`, `readAloudLoading`,
  `readAloudCode` (said in place of a code block; `''` skips it silently), `readAloudFailed`.
- **A conversation by voice** ([above](#a-conversation-by-voice)): `microphone` and the `voice` group:
  `title`, `lead`, `ways`, `endsBoth` _(fn: silence, time)_, `endsOne` _(fn: when)_, `afterSilence`
  _(fn: minutes)_, `afterTime` _(fn: minutes)_, `bothInSettings`, `oneInSettings`, `headphones`,
  `autopilotWarning`, `autopilotWarningNote` _(fn: mode)_, `begin`, `beginAsking`, `cancel`,
  `conversation`, `opening`, `listening`, `thinking`, `speaking`, `working`, `waiting`,
  `reconnecting`, `muted`, `closing`, `closingSilence`, `closingTime`, `hintOpening`,
  `hintListening`, `hintThinking`, `hintSpeaking`, `hintReconnecting`, `text`, `backToVoice`, `end`,
  `ended`, `autopilot`, `autopilotOff`, `showScreen`, `showChat`, `errorPermission`,
  `errorMicrophone`, `errorLost`, `errorNetwork`, `errorUnknown`, `networkHint`, `retry`,
  `allowTitle`, `allow`, `sayYesOrNo`, `say` _(fn: allow, deny)_, `sayCode`, `buttonOnly`.
- **Voice turn by turn** ([above](#voice-turn-by-turn)): the `turns` group: `title`, `lead`,
  `engines` _(fn: recognition, voice)_, `settings`, `autopilotWarning`, `autopilotWarningNote`
  _(fn: mode)_, `sendingIn` _(fn: seconds)_, `working`, `reading`, `readingOn`, `hintListening`,
  `hintUnfinished`, `hintWorking`, `hintCard`, `hintQuestion`, `hintAsking`, `hintReading`,
  `hintResumed`, `problemTranscribe`, `problemSpeech`, `sendNow`, `paused`, `pausedHint`, `resume`,
  `finishReading`, `readUpToHere`, `continuingFromHere`, `closedSilence`, `closedTime`,
  `closedError`, `ended`, `needsRecognition`, `needsRecognitionHint`, `setUp`.
- **Steering:** `placeholderBusy`, `steer`, `noAttachmentsWhileBusy`, `queuedWaiting`, `noteAt` _(map by
  `round` / `step` / `final`)_, `undelivered` _(fn: n)_, `sendUndelivered`, `discardUndelivered`,
  `stopSubagent`, `subagentStopped`.
- **A send before the agent is ready:** `sendWhenReady`, `sendWhenReadyButton`,
  `cancelSendWhenReady`, `notSentFailed`, `notSentUnavailable`, `notSentDisabled`.
- **Other tabs:** `remoteRunning`, `remoteWaitingConsent`, `remoteGone`, `sessionBusy` _(fn: heldBy
  `'another-tab'` / `'this-tab'`)_, `queuedForSession` _(fn: heldBy; what was sent, queued while this
  tab's run waits for the session)_, `queuedForOtherTab` (what was sent to another tab's run, until
  that tab answers), `fromAnotherTab`.
- **Several chats at once** (`backgroundRuns`): `tooManyChatsAnswering` _(fn: the limit)_ and
  `deviceModelBusy` (why a run was not started), `chatNewAnswer` (the mark of an answer not looked
  at yet), `deleteAnsweringChat` (asked before a chat still being answered is deleted), `stopAll`
  (beside Send while more than one chat is answered).
- **Files and saved chats:** `filesEmpty`, `upload`, `download`, `delete`, `preview`, `bytes` _(fn: n)_,
  `historyEmpty`, `deleteChat`, `messagesCount` _(fn: n)_, `chatNotHere` (the chat `chatId` names is
  not saved in this browser).
- **Search over chats and files:** `searchChats`, `searchFiles`, `searchClear`, `searching`,
  `searchNothing`, `searchUnread`, `searchInTitle` _(fn: n)_, `searchInMessages` _(fn: n)_,
  `searchByName` _(fn: n)_, `searchInText` _(fn: n)_, `searchMatches` _(fn: n)_, `searchResults`
  _(fn: n - said to a screen reader)_.
- **Subagent tree:** `subagentHelper`, `subagentStatus` _(map by `running` / `done` / `error` /
  `stopped`)_, `subagentTokens` _(fn: tokens)_, `subagentTools` _(fn: names)_, `subagentNoTools`,
  `subagentStarting`, `subagentStep` _(fn: place, step)_, `subagentWriting` (what a running one is
  doing), `approvalLeadHelper` _(fn: role?, depth)_.
- **Graph node cards** (the graph window; a `PipelineLabelsProvider` above the chat wins):
  `graphEntry`, `graphDefaultModel`, `graphPlanning`, `graphReplanning`, `graphAnswering`,
  `graphUsingTool` _(fn: name)_, `graphSkippedBy` _(map by `maxRuns` / `maxNodeVisits`)_.
- **Files panel menu:** `filesMenu`, `filesDownloadAll`, `filesDeleteAll`,
  `filesDeleteAllConfirm`, `filesZipTooLarge` _(fn: mb)_, `filesZipFailed`, `filesDeleteFailed`,
  `filesNote`.
- **Side panels' resize handles:** `resizeHistory`, `resizeFiles`.
- **Image viewer:** `imageOpen` _(fn: name)_, `imagePrevious`, `imageNext`, `imageZoom`, `imageCount` _(fn: index, total)_ (it also uses `close`, `download`, `fileDownload`).
- **Media, decisions, search:** `mediaImage` _(fn: path)_, `mediaAudio` _(fn: path)_, `mediaFile`
  _(fn: path)_, `mediaReferences` _(fn: names)_, `mediaReferencesUnused` _(fn: names)_,
  `transcriptOf` _(fn: name)_, `transcriptNote`, `usageMedia` _(fn: calls, made - `calls` counts failed ones too; "pictures made" is `made.imagesGenerated`; `''` hides it)_,
  `usageDecisions` _(fn: n)_, `decisionAccepted` _(fn: choice, confidence)_, `decisionFellBack`
  _(fn: reason, detail)_, `decisionReasons` _(map by `low-confidence` / `invalid-choice` /
  `invalid-confidence` / `error` / `timeout` / `needs-model`)_, `searchQuery`, `searchNoResults`,
  `searchFiltered` _(fn: n)_, `searchTruncated`.
- **Files of a turn:** `filesWritten` _(fn: n)_, `filesNamed` _(fn: n)_, `filesCount` _(fn: n)_, `showInFiles`, `fileKinds`
  _(map by `html` / `markdown` / `csv` / `json` / `image` / `code` / `text` / `file`)_, `fileOpen`
  _(fn: name)_, `fileClose` _(fn: name)_, `fileLinkOpen` _(fn: text, name - a link to a
  workspace file in an answer, `WorkspaceFileLink`)_, `fileDownload` _(fn: name)_, `fileBy` _(fn: name)_,
  `fileGone`, `fileNoPreview`, `fileCut` _(fn: chars)_, `fileShowRest`, `fileShowLess`,
  `fileRendered`, `fileSource`, `closePreview`, `fileLines` _(fn: n)_.
- **HTML preview:** `htmlFrameTitle`, `htmlSandboxed`, `htmlNoNetwork`, `htmlSourceNote`,
  `htmlScripts` _(fn: on)_, `htmlLinkedFiles` _(fn: names)_, `htmlTooLarge`, `htmlTaller`,
  `htmlShorter`, `htmlFrameName` _(fn: path)_.
- **Consent:** `approvalLead`, `approve`, `alwaysAllow`, `deny`, `declinedReason`, `readOnlyTool`,
  `consentWaiting`, `consentAllowed`, `consentDenied` _(fn: reason?)_, `consentUnanswered` (a request
  still waiting in a chat read again).
- **An MCP server's skill (its consent card):** `skillConsentLead` _(fn: server, skill)_,
  `skillConsentSize` _(fn: bytes, files)_, `skillConsentByUri`, `skillConsentNested`
  _(fn: enclosing)_, `skillConsentDynamic` (a generated skill: no checksums, the copy read is
  what is approved), `skillConsentNoFileListing` (its server cannot list its files),
  `skillConsentPreview`, `skillConsentFiles` _(fn: paths, more)_, `skillConsentNote`
  _(fn: server, consent)_, `skillConsentAllow`, `skillConsentAlways`, `skillConsentDeny`,
  `skillConsentDeclined`.
- **Questions from the agent (ask_user):** `questionLead`, `questionLeadHelper` _(fn: role?, depth)_,
  `questionCount` _(fn: index, total)_, `questionSeveral` (under a question that takes several
  options), `questionSend`, `questionOther`, `questionOtherLabel` (the own-words field's label),
  `questionSkip`, `questionExpiresIn` _(fn: time)_, `questionRemote` (another tab's question),
  `questionAutomatic` _(fn: reason)_, `questionReasons` _(map by `timeout` / `stopped` /
  `handler-error` / `invalid-answer` / `cannot-park`)_, `questionDismiss`.
- **Page context (the composer's chip):** `pageContextSharing` ("Sharing", before the keys),
  `pageContextNotSharing` (turned off for this message), `pageContextDontShare` (the switch),
  `pageContextAskedOnSend` (in place of the location before a send).
- **Questions from MCP servers:** `elicitationTitle` (the prompt's accessible name),
  `elicitationLead` _(fn: server)_, `elicitationLeadHelper` _(fn: server, role?)_, `elicitationDuring`,
  `elicitationCount` _(fn: index, total)_, `elicitationFrom` _(fn: server; the caption over the
  server's words)_, `elicitationRequired`, `elicitationChoose` (a select's empty choice),
  `elicitationSubmit`, `elicitationDecline`, `elicitationCancel`, `elicitationErrors` _(map by
  `required` / `tooShort` / `tooLong` / `email` / `uri` / `date` / `dateTime` / `notNumber` /
  `notInteger` / `belowMinimum` / `aboveMaximum` / `notAnOption` / `tooFew` / `tooMany`: fn: field,
  limit?)_, `elicitationFix` _(fn: n)_, `elicitationUrlLead` _(fn: server)_, `elicitationUrlFull`,
  `elicitationOpen`, `elicitationOpened`, `elicitationUrlDone`, `elicitationUrlRefused`,
  `elicitationExpiresIn` _(fn: time)_, `elicitationExpires`, `elicitationAutomatic` _(fn: server,
  reason)_, `elicitationReasons` _(map by the core's reason: `timeout` / `step-timeout` / `aborted` /
  `stopped` / `cap-per-call` / `cap-per-run` / `unsupported-schema` / `unsupported-mode` /
  `insecure-url` / `invalid-request` / `subagent` / `handler-error` / `invalid-answer` /
  `after-failure` / `no-tool-call`)_, `elicitationDismiss`.
- **MCP Apps:** `appFrom` _(fn: server)_, `appSandboxed`, `appWaiting`, `appWaitingFocus`, `appPromptsLabel` _(fn: server)_, `appTag`, `appsCount`
  _(fn: n)_, `appLoading`, `appFailed` _(fn: reason)_, `appUnavailable` _(fn: server)_, `appHidden`,
  `appShow`, `appMenu`, `appReload`, `appOpenPanel`, `appTaller`, `appHide`, `appServedBy` _(fn: server, uri)_,
  `appInPanel`, `appBringBack`, `appClosePanel`, `appPanelNote` _(fn: server)_, `appFrameName`
  _(fn: server)_, `appRan` _(fn: names)_, `appRefused`, `approvalLeadApp` _(fn: server)_,
  `approvalFromApp` _(fn: server, readOnly)_, `appLinkLead` _(fn: server)_, `appLinkNote`,
  `appLinkOpen`, `appCancel`, `appMessageLead` _(fn: server)_, `appMessageNote`,
  `appMessageAccept`, `appMessageDiscard`, `appFullscreenBadge`, `appFullscreenExit`, `appFullscreenEnter`,
  `appFullscreenKey`, `appDownloadLead` _(fn: server)_, `appDownloadType` _(fn: mimeType)_,
  `appDownloadSize` _(fn: bytes)_, `appDownloadSource` _(fn: source, server)_, `appDownloadNote`,
  `appDownloadSave`, `appSamplingLead` _(fn: server)_, `appSamplingSystem`, `appSamplingRole`
  _(fn: role)_, `appSamplingImages` _(fn: n)_, `appSamplingTokens` _(fn: tokens, asked)_,
  `appSamplingNote`, `appSamplingAllow`, `appSamplingAlways`, `appSamplingDeny`.
- **Models on this device** (`<DeviceModels>`, `<dd-device-models>`): `deviceModels` _(group, merged
  key by key)_ - `title`, `bytes` _(fn: n - how every size is written)_, `size` _(fn: size)_,
  `sizeMemory` _(fn: size, memory)_, `onDevice`, `partial`, `selected`, `licence`, `licenceOnCard`,
  `nonCommercial`, `commercialLimited`, `fitHeavy`, `fitUnknown`, `fitTooBig`, `fitUnsupported`,
  `download`, `resume`, `stop`, `delete`, `cancel`, `progress` _(fn: percent)_, `progressBytes`
  _(fn: loaded, total)_, `stopped`, `failed`, `ready` _(fn: model, size)_, `kept`, `mayEvict`,
  `consentTitle` _(fn: model)_, `consentText` _(fn: size)_, `consentFrom` _(fn: hosts)_,
  `consentLicence`, `consentOk` _(fn: size)_, `deleteAsk` _(fn: model, size)_, `total` _(fn: size)_,
  `overLimit` _(fn: total, limit)_, `overLimitAfter` _(fn: total, limit)_, `showAll`, `showFewer`,
  `groupChat`, `groupImages`, `groupSpeechToText`, `groupTextToSpeech`, `groupEmbeddings`, `groupOther` (the
  sections' headings).
