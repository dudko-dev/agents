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
- [Saved chats (IndexedDB)](#saved-chats-indexeddb)
- [Workspace (virtual file system)](#workspace-virtual-file-system)
- [Tool consent](#tool-consent)
- [Questions from the agent (ask_user)](#questions-from-the-agent-ask_user)
- [Questions from MCP servers (elicitation)](#questions-from-mcp-servers-elicitation)
- [Customising: show/hide, labels, render props, slots, components, theme](#customising)
- [Hooks and helpers for your own UI](#hooks-and-helpers-for-your-own-ui)
- [Label reference](#label-reference)

## Transcript

Each assistant message keeps **its own** activity after the next run starts —
the reducer mirrors the run onto the message:

- a collapsible summary ("2 steps · 3 tool calls · skills: …"), open while the
  answer is being produced;
- every step with its streamed text and thoughts, numbered against the plan as it is now ("1/2,
  2/2" once a replan added a step - every row, not only the new one; the counter keeps its line,
  the description wraps);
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
text, so the label follows the UI language (`answerStopped: ''` shows nothing). A chat saved before
the mark existed has "Stopped." as its content and shows it as it was.

**Scrolling.** While the view is at the end of the transcript it stays there as the answer
arrives - set before the browser paints, for every change of size (a piece of text, a picture that
loads, the activity folding, the on-screen keyboard), never animated. Once the person moves up -
by any distance - the view is theirs: nothing that arrives moves what they read (the chat keeps
the place itself, the same in every engine - Safari has no scroll anchoring), and it follows again
when they go back down to the end or send a message. With no run under way, a part that grows by
itself (an app's frame they click in, an activity they open) unfolds where it is - the view does not
move what is under their finger. The header and the composer keep their
height; only the transcript between them gives way, and a fling at its end stays in it
(`overscroll-behavior: contain`). Give the chat a bounded height (`height: 100%` in a parent
as tall as the window, or a fixed one) and keep the page itself from scrolling: on a phone a
page that can move is moved, header and composer with it. For a transcript of your own:
[`useFollowScroll`](#hooks-and-helpers-for-your-own-ui).

| Prop                 | Default                      |                                                                                                                                                                                                   |
| -------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `showActivity`       | `true`                       | the per-answer activity block                                                                                                                                                                     |
| `showToolCalls`      | `true`                       | each tool call inside it                                                                                                                                                                          |
| `showUsage`          | `true`                       | per-answer and per-tool-call tokens                                                                                                                                                               |
| `showTotalUsage`     | `true`                       | the conversation total in the header                                                                                                                                                              |
| `showThoughts`       | `true`                       | step and answer thoughts                                                                                                                                                                          |
| `showSubagents`      | `true`                       | the [subagent tree](#subagents-and-helpers-the-tree) under a step                                                                                                                                 |
| `showMedia`          | `true`                       | generated images / audio and transcripts in an answer                                                                                                                                             |
| `showFileChips`      | `true`                       | the [files an answer wrote](#files-written-in-a-turn-chips-previews-the-html-frame), as chips under it                                                                                            |
| `showNamedFiles`     | the value of `showFileChips` | the [workspace files an answer names](#files-an-answer-names) without having written them, as chips under it                                                                                      |
| `htmlPreview`        | `{}`                         | how a written `.html` file is previewed: `{ scripts?: boolean, height?: number }`, or `false` for source only                                                                                     |
| `showDecisions`      | `true`                       | the decision model's note under a step                                                                                                                                                            |
| `showSearchResults`  | `true`                       | a `web_search` call's results under its row                                                                                                                                                       |
| `showToolCards`      | `true`                       | the [tool cards](#tool-cards-a-call-drawn-in-the-answer) a host draws in an answer (needs `renderToolCard`)                                                                                       |
| `showStatus`         | `true`                       | the status dot in the header                                                                                                                                                                      |
| `showContext`        | `false`                      | context meter above the composer (`number` = budget bar)                                                                                                                                          |
| `showQuestions`      | `true`                       | a question the agent's model puts to the person (`ask_user`, with `askUser` on), where the consent cards are; see [below](#questions-from-the-agent-ask_user)                                     |
| `showElicitation`    | `true`                       | a question an MCP server puts to the user, beside the consent cards (needs `elicitations` and `onElicitationAnswer`; see [below](#questions-from-mcp-servers-elicitation))                        |
| `showSkillPreview`   | `true`                       | in the consent card of an MCP server's skill, the collapsed preview of the text the agent would read (see [Tool consent](#tool-consent))                                                          |
| `showOtherTabs`      | `true`                       | notes above the composer: the conversation runs in another tab of the site, it waits for an answer there, that tab closed mid-run, or this tab's run waits for it ([several tabs](#several-tabs)) |
| `activityOpen`       | `false`                      | keep finished answers' activity expanded                                                                                                                                                          |
| `emptyState`         | `labels.emptyState`          | what the transcript shows before the first message (any node)                                                                                                                                     |
| `defaultHistoryOpen` | wide panel: yes · narrow: no | whether the saved-chats sidebar starts open                                                                                                                                                       |
| `defaultFilesOpen`   | `false`                      | whether the Files panel starts open                                                                                                                                                               |
| `narrowWidth`        | `760`                        | below this width (px) the side panels overlay the chat; a tap on the shaded chat beside an open one, or Esc, closes it                                                                            |

## Composer

`<AgentComposer>` (the footer of `<AgentChat>`, usable on its own):

- **notices** above the input: a limit that stopped the run, a compaction, a
  start failure, an attachment the model can't take, a microphone error —
  dismissible;
- **"+"**, **Ctrl+V** and **drag & drop** for files and images;
- **"/" commands**: `/compact`, `/new`, `/stop`, `/autopilot`, `/ask`,
  `/ask-all`, `/read-only`, `/think <level>`, and every skill as
  `/skill-name <goal>`; add your own with `commands`;
- **run timer**, **running subagents** ("2 agents"), the **model + thinking**
  chip (with a switcher), the **consent-mode** chip ("⚡ Auto"), a **mic**
  (speech to text with the browser's Web Speech API) and send / stop.

| Prop                                                            |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`                                                         | `{ label, shortLabel?, options?, value?, onSelect? }` — chip and switcher. `shortLabel` is what the chip says when `label` would be cut (a phone: "Auto" for "Google AI · Auto"), measured, never while the full one fits; the full `label` stays the tooltip. An option is `{ id, label, group?, section? }`: `group` is a note at the end of its row; consecutive options with the same `section` go under one heading (a `role="group"` named by it), in the order given - see [below](#the-model-menu-sections-and-keys)                                                                                                                                                                                              |
| `thinking`                                                      | `{ value, options?, onChange }` — shown next to the model; default levels `off` (the provider's default), `none` (thinking off), `low`, `medium`, `high`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `commands` / `builtinCommands` / `skillCommands`                | slash commands                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `attachments`                                                   | `false`, or `{ accept, maxBytes, imageMaxDimension, imageMaxPixels, maxSourceBytes, imageMaxSourcePixels, maxImages, maxTotalBytes }`. `maxBytes` (default 20 MB) is the size of what is SENT: an image the composer downscales is judged after downscaling, a file `convertFile` turns into text by the text; the original of either by `maxSourceBytes` (default 50 MB, never below `maxBytes`), and an image's by `imageMaxSourcePixels` (default 200 000 000, read from the file's header before anything is decoded). ONE message holds at most `maxImages` pictures (default 20) and `maxTotalBytes` (default 20 MB) of attachments together, counted as they go - see [below](#attachments-images-pdfs-files-urls) |
| `convertFile` / `convert`                                       | file → text (e.g. PDF → Markdown), `'when-needed'` or `'always'`; the `ConvertedFile` may carry a `note` for the chip and `images` (`{ name, blob }[]`, e.g. a scan's pages) that go as pictures - [below](#attachments-images-pdfs-files-urls)                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `files`                                                         | save attachments into a `VirtualFileSystem` under `/attachments/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `dropZone`                                                      | `'self'` (default), `'window'`, or a ref (`<AgentChat>` passes its panel). Files dropped there are attached, and so are files pasted there with Ctrl+V - in the message field, on anything inside the zone, or with nothing focused when the zone is the window or the last click was inside it. A paste into another field, and pasted text, are left alone                                                                                                                                                                                                                                                                                                                                                              |
| `speech`                                                        | `false`, or `{ lang, createRecognizer }` - the mic: the browser's Web Speech API, or your recognizer ([voice](#voice-dictation-voice-messages-read-aloud))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `voiceMessage`                                                  | `true` or `{ maxMs }`: a button beside "+" that records a voice message and attaches it (default `false`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `steering` / `showQueued`                                       | typing to the agent while it works; the queue strips ([below](#talking-to-the-agent-while-it-works))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `showTimer` / `showAgents` / `showApprovalMode` / `showNotices` | toolbar parts. On a compact bar (under `compactWidth`) the timer shows only while a run goes: the last run's time gives way to the model chip (each answer shows its own)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `toolbarExtra` / `toolbarEnd`                                   | your own toolbar content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `compactWidth`                                                  | below this width (px) the toolbar chips show icons and numbers only (default 460)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `renderAttachment`                                              | render a pending attachment chip yourself                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `labels`, `placeholder`, `disabled`, `className`                |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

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
only appears where the API (or your recognizer) exists. See [voice](#voice-dictation-voice-messages-read-aloud)
for a recognizer on your own model, voice messages and reading answers aloud.

## Voice: dictation, voice messages, read aloud

Three parts, each off unless you turn it on (the browser's mic is the composer's default, as
before). The microphone is asked for only when the person taps a button, and **every track is
stopped when the recording ends** - stopped, discarded, cut at its longest, failed or unmounted:
the browser's recording indicator goes away. Nothing is kept by the package: the audio goes to
your `transcribe` once, or becomes an attachment.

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
        const { text } = await transcribe({ model: openai.transcription('gpt-4o-mini-transcribe'),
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

**Voice messages.** `voiceMessage` (composer) adds a button (`recordVoiceMessage`) beside "+": tap it to record - a strip
with the time, **Discard** and **Attach** -; the recording becomes an attachment
(`voice-2026-11-29-105207.webm`, typed by its container) sent with the next message as a file. Use
it with a core that transcribes audio attachments (`media.transcriptionModel`): the transcript
then shows on the answer ("Transcript of voice-…webm") and, with `files`, the user's message plays
the audio from the workspace (`/attachments/…`, an object URL - your CSP needs `media-src blob:`).
`maxMs` is the longest (default 5 minutes); a recording that reaches it is stopped and attached
(`recordingLimit`). Send is off while recording. A recording counts against the same limits as a
file sent as it is (`maxBytes`, `maxTotalBytes`).

The recording keeps the length the recorder measured (`ChatAttachment.durationMs`, saved with the
chat): its chip and its player show it (`audioDuration`, `formatClock`: "0:07"). Chrome's WebM
recordings carry no duration, so the native player would show 0:00 and could not seek;
`settleAudioDuration` (run on `loadedmetadata`, only for a file whose duration is `Infinity`) sends
the player past the end once - the browser then reads the file and sets its duration - and back
to the start. Both: the measured length is right at once and in every browser; the fix makes the
player's own time and seeking work.

**A message of attachments only** has no text: the composer sends it with `label: ''`, and the
user's turn shows its attachments alone - no bubble - as a group named by `attachmentsText`
(`voiceMessage` for a recording, else the files' names). The model still gets the files and
`seeAttachments`, as before. `chatTitle(messages, { voiceMessage })` titles a chat begun this way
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
| `steering` (composer, default true)                         | off: the input does nothing during a run, as before        |
| `showQueued` (composer, default true)                       | the queue and "not delivered" strips                       |
| `showNotes` (chat / message list / step list, default true) | the notes under the steps                                  |
| `stoppableSubagents` (chat, default true)                   | the stop button on running subagents                       |
| `followUp` (`useAgent` option, default true)                | send what a run never showed the agent as the next message |
| `onStopSubagent` (message list / step list)                 | wire your own stop button (`useAgent().stopSubagent`)      |

Labels: `placeholderBusy`, `steer`, `noAttachmentsWhileBusy`, `queuedWaiting`, `noteAt`,
`undelivered`, `sendUndelivered`, `discardUndelivered`, `stopSubagent`, `subagentStopped`.
A replan caused by a message has `replan.byUser === true`.

## Several tabs

An installed PWA window and a browser tab of the same site share the agent's IndexedDB: the vault,
the workspace, the agent's memory, the saved chats. With a `memory` the tabs share
(`new IndexedDBStore()`) and the chat history on, the hooks keep them in step (the core's
[several tabs](https://github.com/dudko-dev/agents/blob/main/packages/agent-web/docs/capabilities.md#several-tabs);
needs the `@dudko.dev/agent-web` release after 0.0.43 - on an older core these parts stay off):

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

Without tiers the core sends none of this and the UI is exactly what it was. `showTiers={false}`
(chat / message list / step list / tool call row) hides all of it.

**A replanner that failed** (the provider was down, or its answer did not parse) does not fail the
run: the core carries on with the plan it has. The step it ran after shows a warning -
"Replanning failed, continuing with the plan" (the provider's error is its tooltip) - and nothing
is put in `error`. `showReplanFailed={false}` (chat / message list / step list) hides it.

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
  renderFileContent={(file, text) =>
    /\.md$/i.test(file.path) ? <Markdown text={text} /> : undefined
  }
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
following is a guard with a test (`tests/files.test.ts`, and in a real browser
`e2e/files.spec.ts`):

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
- The guards are verified in Chromium (the browser tests). Firefox and Safari implement the same
  standards but are not in the test run.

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
link's words, link-styled (`.awr-filelink`), as a BUTTON - never an `<a href>`: nothing is
navigated to, no window opened, nothing fetched. Under `<MessageList files>` it reads the
transcript's ONE listing (no listing of its own per message) and the chips' `htmlPreview` /
`renderFileContent`; only a file the listing has is a button - a path it does not have, or no
workspace, is the words as plain text. A click reads the file then: a picture opens in the image
viewer (in the dialog below while `imageViewer={false}`), any other kind in the preview the chips
use (SVG as source, HTML only in the sandboxed frame, text as text) in a modal dialog over the chat
(`.awr-filedialog`: Esc, the backdrop or Close; focus kept inside and returned). Its accessible
name is `fileLinkOpen(text, name)` - the words and the file's name. `files`, `htmlPreview`,
`renderFileContent` override what it takes from the transcript.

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
    the core's `approveAppToolCall`): the same rules and modes, except that an app never writes
    silently - under autopilot its writes still ask - and "Always allow" given to an app is the
    app's alone. Read-only tools of its server run without a prompt. Denied, the app gets an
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

  While an app shown full screen waits for the user, it goes back inline: a prompt is never under
  an app.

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
onClosePanel? showCalls? allowFullscreen?>`, `<McpAppLine app note action onAction>`,
`<AppRequestPrompt requests onAnswer(id, accept, { always? }) renderRequest?>`,
`useMcpAppHost({ connection, approve, approvals, sandbox?, downloads?, sampling?, sample? })` (what
`<AgentChat>` uses: `read`, `callTool`, `openLink`, `message`, `downloadFile` and `sample` (each
present only when on - absent, the app is not offered it), `requests`, `answer`, `draft`,
`isWaiting`, `sandbox`; `sample` is `useAgent().sampleForApp`), and `<AgentComposer draft={{ id,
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
and the stylesheet's `color-scheme`: light on white as before, dark on the chat's own `--awr-bg`),
the shell (`<meta name="color-scheme">`, `:root` and its frame) and, on an origin of its own, the
sandbox page (told by its URL's query, `?scheme=dark`; `frame-src` stays the path alone). A browser
paints an OPAQUE canvas behind a document whose scheme is not its frame element's, so without them
an app that is dark with a transparent body was drawn on a canvas that was not the chat's (white on
iOS). An app that declares no scheme still gets the browser's light canvas in a dark chat, so it
stays readable. `mcpAppColorScheme(value)` (only `light` / `dark`) and `MCP_APP_SCHEME_PARAM` are
exported; `buildMcpAppDocument(html, csp, scheme?)`, `buildMcpAppSandboxShell(url, scheme?)` and
`mcpAppSandboxPage(hosts, scheme?)` take it. A sandbox page deployed before this reads no query: a
dark frame through it is drawn as before.

**Apps of one server off.** `useMcpServers().add({ name, url, apps: false })` keeps that server's
apps off while the others' are shown (remembered with the server list, like `skills`;
`servers[i].apps`): nothing is declared to it, none of its apps is read or drawn, a tool it marks
for its app only is mounted for nobody, and its other tools are the model's, as plain tools.
`apps: true` turns them on for that server even when the hook's `apps` is off. The demo's add form
has "Show this server's apps" for it (the panel's switch is the default).

### An app is a security boundary

An app is third-party HTML **with scripts**, written by the server's author - not by the agent, and
not by you. Every line below is a guard with a test (`tests/apps.test.ts`; in a real browser against
a hostile app, `e2e/apps.spec.ts`):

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
  yours. Its size is its wish, clamped to 120 - 800 px.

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
consent boundary with a test for every guard (`tests/apps-features.test.ts`, and in a real browser
`e2e/demo-server-app.spec.ts` / `e2e/apps.spec.ts`).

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
`displayMode`, and `containerDimensions` (fixed `width` / `height` full screen, `maxHeight` 800
inline); a reload starts it inline again. **Picture-in-picture is not offered**: a frame that floats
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
  declared (the browser test `e2e/apps-sandbox.spec.ts` shows the shell refusing it; without the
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
`appSandboxReasons`, `appSandboxBroken`, `appWaiting`, `appTag`, `appsCount`, `appLoading`, `appFailed`,
`appUnavailable`, `appHidden`, `appShow`, `appMenu`, `appReload`, `appOpenPanel`, `appHide`,
`appServedBy`, `appInPanel`, `appBringBack`, `appClosePanel`, `appPanelNote`, `appFrameName`,
`appRan`, `appRefused`, `approvalLeadApp`, `approvalFromApp`, `appLinkLead`, `appLinkNote`,
`appLinkOpen`, `appCancel`, `appMessageLead`, `appMessageNote`, `appMessageAccept`,
`appMessageDiscard`, `appFullscreenBadge`, `appFullscreenExit`, `appFullscreenKey`,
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
to `convertFile` and attaches the text. A `ConvertedFile` may also say the chip's `note` (instead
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

## Saved chats (IndexedDB)

`history` on `<AgentChat>`: `true` (a default `ChatHistoryStore`), your own
`ChatHistoryStore`, or the result of your own `useChatHistory()` (to render the
list elsewhere). Each chat stores the transcript **with** its tool calls, usage
and image attachments, and its id becomes the agent's memory session — use a
persistent `memory` (`IndexedDBStore`) and a reopened chat continues with the
model's context intact.

The sidebar sits beside a wide panel and overlays a narrow one (under
`narrowWidth`, default 760 px), where it starts closed. There the chat beside an open
panel is shaded (`--awr-scrim`), and a tap on it, Esc or the × closes the panel - the
files panel too.

```ts
const store = new ChatHistoryStore({ dbName: 'my-app-chats' }) // or { memory: true }
const chats = useChatHistory(agent, { store, resumeLatest: true })
chats.chats // [{ id, title, createdAt, updatedAt, messageCount, totalUsage }]
chats.select(id) // open one
chats.newChat() // start fresh
chats.remove(id)
```

Chats are saved when a run settles, not on every streamed token - and not again when a chat is
just opened. The store tells the site's other tabs which chat changed once the write has committed
(a `chats` notice: the id, never a message; `store.dbName` is where): their lists follow, and an open
chat another tab saved is read again - after this tab's own unsaved turn, if it has one, is saved
(merged). Another tab deleting the database is never held up by this
one: the store closes its connection on `versionchange` and opens a new, empty database on its next
use. See [Several tabs](#several-tabs).

`<ChatHistoryList>` (the sidebar, usable on its own) also takes `renderChat(chat, active, fallback)`
to draw a row yourself and `formatTime(ms)` for the timestamps.

## Workspace (virtual file system)

`files` takes the core's `VirtualFileSystem` (IndexedDB, browser only — in Node
use the real file system). The composer saves attachments into it under
`/attachments/`, the Files panel shows it live (preview text and images,
download, delete, upload), and `createFileTools(files)` gives the agent
`fs_list`, `fs_read` (read-only), `fs_write` and `fs_delete` over the same
files — so "summarise the PDF I attached and save the summary next to it"
works. The goal names where each saved picture or file is ("Also attached: - picture "me.jpg"
(also saved as /attachments/me.jpg)"), so a tool can take the file itself by its path - the core's
`generate_image` sends it to an image model that takes reference pictures ("a picture of me
riding a dinosaur").

`<FilesPanel>` (usable on its own) props: `allowUpload` / `allowDelete` (both default true),
`uploadDir` (where uploads go, default `/uploads`), `onOpen(file)` (a row was clicked, in addition to
the preview) and `renderFile(file, fallback)` to draw a row yourself. A picture's preview opens the
[image viewer](#pictures-open-in-the-page-the-image-viewer) when clicked (inside `<AgentChat>` it
follows `imageViewer` / `renderImageViewer`).

## Tool consent

With a `toolApproval` mode other than autopilot, consent requests appear as
cards in the transcript ("Allow once", "Always allow", "Deny"); the consent
chip in the composer and the `/autopilot`, `/ask`, `/ask-all`, `/read-only`
commands switch the mode live, even mid-run.

`<ToolApprovalPrompt>` (usable on its own) takes `approvals` (e.g. `useAgent().pendingApprovals`), `onApprove(id, { remember })` and
`onDeny(id, reason)` (wire them to `useAgent().approve` / `.deny`), `allowRemember` (default
true; false hides "Always allow" - and "Always for this server" on a skill's card), `showHelper` (default true: a request made by a helper the
model started says which helper asks - see [the tree](#subagents-and-helpers-the-tree)) and
`showSkillPreview` (default true; also on `<AgentChat>`).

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

**A request nobody answers** is denied by the core after `toolApproval.timeoutMs` (default five
minutes; `0` or `Infinity`: it waits until the run is stopped). Its card turns into a denial (the
core's own event says why) and the hook drops it: the core hands `onRequest` a `signal` that
aborts when it stops waiting, and the queue lets the request go then - a late click on its card does
nothing. The queue is exported for a host that builds the core's agent itself:
`createApprovalQueue()` (`handler` as `toolApproval.onRequest`, `approve`, `deny`, `settleAll`,
`pending`).

`<ContextMeter>` shows tokens against `budgetTokens` and, with
`onCompact` (e.g. `agent.compact`), a "Compact" button — `compacting` disables it while it runs.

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
are the card's answers as pure functions (`tests/questions.test.ts` holds them to the core's
`checkAskUserAnswer`), `askUserOutputKept(output, ok)` the rule of what is kept.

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

## Customising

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

**Render props** — take over a part and keep the rest; each gets the built-in
rendering as `fallback`:

```tsx
<AgentChat
  renderContent={(m) => <Markdown>{m.content}</Markdown>}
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

## Hooks and helpers for your own UI

|                                                                                                                                          |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `useAgent`                                                                                                                               | the agent, its UI state, `run(goal, { images, files, attachments, label })`, `send` / `stopSubagent` (steer a running agent), `forgetSkill` (the notebook), consent, the model's questions (`pendingQuestions`, `answerQuestion`), `compact`, `sessionId`, `loadChat`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `useChatHistory`                                                                                                                         | saved chats over a `ChatHistoryStore` (follows the other tabs' saves; [several tabs](#several-tabs)); `labels: { voiceMessage }` - the title of a chat begun by attachments only (`chatTitle`, `attachmentsText`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `mergeChatRecord(view, stored, base)`                                                                                                    | what `useChatHistory` saves when another tab saved the chat since this tab read it: the stored record, with this tab's own new messages - those not in `base.known`, by identity - after it, each one before a stored turn that began later (`ChatMessage.startedAt`; a stored message without a time is never passed) (pure; `base: ChatBase` = `{ known: Set<ChatMessage>, updatedAt }`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `saveChat(store, view, base)`                                                                                                            | the save `useChatHistory` does: `mergeChatRecord` inside one readwrite transaction (`ChatHistoryStore.putMerged(id, merge)`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `unchangedSince(messages, base)`                                                                                                         | the transcript is the very messages read or written - nothing to save                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `lessonsOf`                                                                                                                              | the agent's own skills (`agent.listLearnedSkills()`) as `LessonView[]` - what the hook seeds the notebook with                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `useVirtualFiles`                                                                                                                        | a live listing of a `VirtualFileSystem` + upload / remove / read (re-read on another tab's `files` notice too)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `useSpeechToText`                                                                                                                        | Web Speech API, or `createRecognizer`: `{ supported, listening, finishing, interim, error, errorMessage, start, stop, toggle }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `createRecordingRecognizer`                                                                                                              | a recognizer that records and hands the audio to your `transcribe` ([voice](#voice-dictation-voice-messages-read-aloud))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `useAudioRecorder` / `startRecording`                                                                                                    | record from the microphone: `{ supported, state, elapsedMs, error, limited, start, stop, cancel, clear }`; every track stopped when it ends                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `useReadAloud` / `createBrowserSpeaker` / `createAudioSpeaker` / `useSpeechVoices`                                                       | read answers aloud: one at a time, the device's voices or an engine that makes audio, in each answer's own language; `speakableText`, `splitForSpeech`, `voiceFor`, `voicesOf`, `languageOfText`, `scriptOfText`, `scriptOfLanguage` (type `SpeechScript`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `useFollowScroll(ref, turn?, live?)`                                                                                                     | what `<AgentChat>` does with its transcript's scroll position: `ref` is the scrolling element, whose children are the transcript's parts in normal flow; it stays at the end while content arrives, leaves the person where they read once they moved up, and goes to the end when `turn` changes (pass a value that changes when the person sends a message). `live` (default `true`): whether content is arriving - while it is not, a part that grows by itself without a render (an app's frame, a `<details>` opened) unfolds where it is instead of being followed. It turns the browser's own scroll anchoring off for that element (`overflow-anchor: none`) and keeps the place itself, the same in every engine. `followsAfterScroll(following, before, now)` / `followsAfterResize(…)` are its rule as pure functions over `ScrollMeasure`s (`{ scrollTop, scrollHeight, clientHeight }`), with `FOLLOW_LEAVE_PX` / `FOLLOW_REJOIN_PX`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `useMcp` / `useMcpServers`                                                                                                               | one or several MCP servers, merged tools — import from `@dudko.dev/agent-web-react/mcp`. With `apps: true` they declare MCP Apps and return `apps` for `<AgentChat mcpApps>`. `instructions` (on `useMcp`, and on each of `useMcpServers().servers`) is what the server told the agent in its handshake - third-party text that goes into the agent's prompt: show it to the user as the server's words. `protocol` (`useMcp`) / `servers[i].protocol` and `protocols` (`useMcpServers`) are the negotiated MCP revisions; a server is connected with `protocol: 'legacy' \| 'auto' \| 'modern'` (`connect` / `add`) and, experimentally, `skills: true` or `{ consent, dynamic }` (its MCP skills join the agent's catalog as `<server>/<skill>`, so the run's skills - `message.skills` - name the server; `servers[i].skills`; a skill is let into the agent's context only once a person allowed it, see [consent](#tool-consent)) and `apps: false` (that server's apps off, the hook's `apps` the default; `servers[i].apps`). `pendingElicitations` / `answerElicitation` are the servers' [questions to the user](#questions-from-mcp-servers-elicitation). Options: `clientName`, `clientMetadataUrl` (a client ID metadata document, CIMD, used as the OAuth `client_id` where the authorization server supports it; per server through `oauth.clientMetadataUrl`; `oauth.registration: 'auto' \| 'cimd' \| 'dcr'` per server - whichever the server supports, the document only, or dynamic registration only - and `oauthRegistration` / `servers[i].oauthRegistration` say which way was taken), `onLog`, `elicitation` (`true` or the core's settings; off by default), `apps` (off by default) — see the README |
| `createQuestionQueue`, `askUserWith`, `questionTimeoutOf`, `questionChoiceOf`, `questionOtherOf`, `withoutOwnWords`, `askUserOutputKept` | the model's questions: the queue behind `useAgent`'s `answerQuestion` (`handler` as `askUser.onQuestion`; a question whose `signal` aborts leaves it; `answer`, `cancel`, `dispose`, `pending`), the hook's rule for `askUser`, the time limit, the card's answers and what of a question's result a view keeps ([above](#questions-from-the-agent-ask_user))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `elicitationFields`, `elicitationInitialDraft`, `elicitationFormAnswer`, `elicitationLink`, `formatCountdown`                            | the elicitation prompt's pure logic ([above](#questions-from-mcp-servers-elicitation))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `mcpOAuthProviderOptions`                                                                                                                | the options the MCP hooks hand the core's OAuth provider for one server (pure; same subpath)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `useMcpAppHost`                                                                                                                          | MCP Apps: reads an app from its server, puts its tool calls through the agent's gate, holds its link / message / file / sampling requests ([above](#mcp-apps-a-servers-interface-in-the-chat)); `sandbox: { url, timeoutMs? }` runs apps on an origin of their own ([above](#an-app-on-an-origin-of-its-own)); `downloads`, `sampling` + `sample` turn on what an app may ask for besides ([above](#what-an-app-may-ask-for-besides-a-tool-call)). `mcpAppsRouter` (`./mcp`) is the stable `apps` the MCP hooks return                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `McpAppBridge`, `buildMcpAppDocument`, `mcpAppCsp`, `appLinkOf`, `appMessageTextOf`, `clampAppHeight`                                    | the frame's security core, pure: the bridge without a DOM, the shell, the policy, the link and message checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `agentStateReducer`                                                                                                                      | the pure event → UI reducer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `agentStatusOf(state)`                                                                                                                   | the status `useAgent` returns: `running` while another tab runs the conversation and this one is `ready` / `idle`, else its own                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pendingApprovalsOf(state)`                                                                                                              | the consent requests this tab can answer: pending, and not another tab's (`ApprovalView.remote`) - `useAgent`'s `pendingApprovals`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `subagentTree`                                                                                                                           | `agent.subagents` (flat) as nested `SubagentNode[]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `webSearchOf`, `mediaFamilyOf`, `decisionNote`                                                                                           | a `web_search` result as a view, the family a generated file may be shown as, the decision model's sentence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `useAgentContext` / `useOptionalAgentContext`                                                                                            | the controller of the enclosing `<AgentProvider>` (the first throws outside one, the second returns `undefined`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `useLabels` / `mergeLabels` / `defaultLabels`                                                                                            | the labels in effect, merged over a base, and the English defaults ([below](#label-reference))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `parseSlash`, `filterCommands`, `attachmentKindOf`, `withAttachments`, `attachmentRefusal`, `noticesOf`, `formatElapsed`, `usageLine`    | the composer's and transcript's pure logic                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `ATTACHMENT_BOUNDS`, `attachmentOverLimit`, `attachmentTransformOf`, `messageOverLimit`                                                  | the attachment size bounds and which applies when; the limits of one message ([above](#attachments-images-pdfs-files-urls))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `downscaleImage`, `imageSizeOf`                                                                                                          | the image downscaler; a picture's size from its file's header (PNG, JPEG, WebP; nothing decoded)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

## Label reference

Every string the components show is a key of `AgentLabels`. Pass a partial object as `labels` (to a
component or `<AgentLabelsProvider>`); whatever you leave out falls back to `defaultLabels`. Keys marked
_(fn)_ are functions, so plurals work in any language; _(map)_ keys are objects keyed by something.

- **Frame and transcript:** `emptyState`, `status` _(map by status)_, `history`, `newChat`, `files`,
  `totalUsage`, `showHistory`, `showFiles`, `close`, `steps` _(fn: n)_, `toolCalls` _(fn: n)_,
  `subagents` _(fn: n)_, `skillsUsed` _(fn: names)_, `answerThoughts`, `answerStopped` (in place of
  the answer of a run stopped before it wrote any), `stepThoughts`, `usageTitle`,
  `attachments`, `planned`, `replanned` _(fn: mode, reason)_, `failed`, `toolCostTitle`.
- **Model tiers:** `tierNames` _(map by tier: `light` / `standard` / `strong`)_, `tierReasons` _(map by
  `planned` / `default` / `fallback`)_, `escalationReasons` _(map by `blocked` / `empty-result` /
  `tool-arguments` / `output-cut` / `error`)_, `escalated` _(fn: from, to, reason)_,
  `escalatedAttemptText`, `escalations` _(fn: n)_, `attemptTag` _(fn: n)_, `replayed`, `replayedTitle`,
  `replanFailed`.
- **Notebook and fetches:** `learnedNow` _(fn: names)_, `fetches` _(fn: n)_, `fetchRefused` _(fn: reason)_,
  `notebookTitle`, `notebookEmpty`, `notebookForget`, `notebookRevision` _(fn: n)_, `notebookFrom`.
- **Memory cards:** `memorySaved`, `memoryUpdated`, `memoryForgotten`, `memoryUndo`, `memoryUndone`.
- **Composer:** `placeholder`, `listening`, `message`, `dropHint`, `attach`, `attachTitle`, `commands`,
  `commandsTitle`, `send`, `stop`, `dismiss`, `remove` _(fn: name)_, `dictate`, `dictateTitle`,
  `stopDictation`, `micListening`, `microphone`, `model`, `thinking`, `toolConsent`, `modes` _(map by approval mode:
  `{ label, hint }`)_, `timerRunning`, `timerLast`, `agents` _(fn: n)_, `agentsTitle`, `notices` _(map
  of notice texts)_, `attachmentsOnly` (no longer shown: a message of attachments only is its
  attachments), `seeAttachments`, `tooLarge` _(fn: name, mb)_, `tooManyPixels`
  _(fn: name, megapixels)_, `binaryText` _(fn: name)_, `downscaledFrom` _(fn: size - the original's,
  as `bytes` writes it)_, `convertedFrom` _(fn: name)_, `tooManyImages` _(fn: names, max)_,
  `messageTooLarge` _(fn: names, mb)_, `commandGroups` _(map)_, `commandDescriptions` _(map)_, `thinkingLevels` _(map)_.
- **Voice** ([below](#voice-dictation-voice-messages-read-aloud)): `transcribing`, `micDenied`,
  `micMissing`, `micBusy`, `micUnsupported`, `dictationFailed`, `recordVoiceMessage` (the button),
  `voiceMessage` (a recording in words: the title of a chat it starts until its transcript is
  there, the name of a message that is only a recording), `recording` _(fn: elapsed)_,
  `recordingDone`, `recordingCancel`, `recordingLimit`, `audioAttachment` _(fn: name)_,
  `audioDuration` _(fn: clock - a recording's length beside its player, `formatClock`)_,
  `readAloud`, `readAloudPause`, `readAloudResume`, `readAloudStop`, `readAloudLoading`,
  `readAloudCode` (said in place of a code block; `''` skips it silently), `readAloudFailed`.
- **Steering:** `placeholderBusy`, `steer`, `noAttachmentsWhileBusy`, `queuedWaiting`, `noteAt` _(map by
  `round` / `step` / `final`)_, `undelivered` _(fn: n)_, `sendUndelivered`, `discardUndelivered`,
  `stopSubagent`, `subagentStopped`.
- **Other tabs:** `remoteRunning`, `remoteWaitingConsent`, `remoteGone`, `sessionBusy` _(fn: heldBy
  `'another-tab'` / `'this-tab'`)_, `queuedForSession` _(fn: heldBy; what was sent, queued while this
  tab's run waits for the session)_, `queuedForOtherTab` (what was sent to another tab's run, until
  that tab answers), `fromAnotherTab`.
- **Files and saved chats:** `filesEmpty`, `upload`, `download`, `delete`, `preview`, `bytes` _(fn: n)_,
  `historyEmpty`, `deleteChat`, `messagesCount` _(fn: n)_.
- **Subagent tree:** `subagentHelper`, `subagentStatus` _(map by `running` / `done` / `error` /
  `stopped`)_, `subagentTokens` _(fn: tokens)_, `subagentTools` _(fn: names)_, `subagentNoTools`,
  `approvalLeadHelper` _(fn: role?, depth)_.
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
  `consentWaiting`, `consentAllowed`, `consentDenied` _(fn: reason?)_.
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
- **MCP Apps:** `appFrom` _(fn: server)_, `appSandboxed`, `appWaiting`, `appTag`, `appsCount`
  _(fn: n)_, `appLoading`, `appFailed` _(fn: reason)_, `appUnavailable` _(fn: server)_, `appHidden`,
  `appShow`, `appMenu`, `appReload`, `appOpenPanel`, `appHide`, `appServedBy` _(fn: server, uri)_,
  `appInPanel`, `appBringBack`, `appClosePanel`, `appPanelNote` _(fn: server)_, `appFrameName`
  _(fn: server)_, `appRan` _(fn: names)_, `appRefused`, `approvalLeadApp` _(fn: server)_,
  `approvalFromApp` _(fn: server, readOnly)_, `appLinkLead` _(fn: server)_, `appLinkNote`,
  `appLinkOpen`, `appCancel`, `appMessageLead` _(fn: server)_, `appMessageNote`,
  `appMessageAccept`, `appMessageDiscard`, `appFullscreenBadge`, `appFullscreenExit`,
  `appFullscreenKey`, `appDownloadLead` _(fn: server)_, `appDownloadType` _(fn: mimeType)_,
  `appDownloadSize` _(fn: bytes)_, `appDownloadSource` _(fn: source, server)_, `appDownloadNote`,
  `appDownloadSave`, `appSamplingLead` _(fn: server)_, `appSamplingSystem`, `appSamplingRole`
  _(fn: role)_, `appSamplingImages` _(fn: n)_, `appSamplingTokens` _(fn: tokens, asked)_,
  `appSamplingNote`, `appSamplingAllow`, `appSamplingAlways`, `appSamplingDeny`.

`tests/chat.test.ts` fails if a key is added to `AgentLabels` and not listed here.
