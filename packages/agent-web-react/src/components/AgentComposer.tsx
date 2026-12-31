import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  ClipboardEvent,
  ComponentType,
  CSSProperties,
  KeyboardEvent,
  MutableRefObject,
  ReactNode,
  RefObject,
} from 'react'
import type { RunFile, ToolApprovalMode, VirtualFileSystem } from '@dudko.dev/agent-web'
import {
  ATTACHMENT_BOUNDS,
  attachmentKindOf,
  attachmentOverLimit,
  attachmentRefusal,
  attachmentTransformOf,
  commandExampleTitle,
  commandNeedsTextNotice,
  commandWithExample,
  commandPickAction,
  commandSubmitIntent,
  messageOverLimit,
  filterCommands,
  formatClock,
  formatElapsed,
  menuSections,
  micProblemText,
  noticesOf,
  notReadyIntent,
  notReadyReason,
  parseSlash,
  steerIntent,
  waitingSendStep,
  voiceMessageName,
  withAttachments,
  type AttachmentOverLimit,
  type AttachmentTransform,
  type ComposerAttachment,
  type SlashCommand,
  inputCounterShown,
  isOneCharacter,
  longTextName,
  longTextRoute,
  overflowOf,
  saveAttachments,
  composedContains,
  eventTargetOf,
  isEventInside,
  listenScrollAround,
} from '@dudko.dev/agent-web-ui'
import {
  createPageContextCollector,
  pageContextRows,
  trackPageFocus,
  withoutAskOnSend,
  type PageContextCollector,
  type PageContextOptions,
} from '@dudko.dev/agent-web-ui'
import type { RunRefusal, UseAgentReturn } from '../hooks/use-agent.js'
import { useChatDrafts, type ChatDraft } from '../hooks/use-chat-drafts.js'
import { RunRefusalNotice, type AnsweringChat } from './RunRefusalNotice.js'
import { SubagentTree } from './SubagentTree.js'
import { useSpeechToText, type SpeechRecognizerLike } from '../hooks/use-speech-to-text.js'
import { useMenuKeys } from './menu-keys.js'
import { useAudioRecorder } from '../hooks/use-audio-recorder.js'
import { audioExtensionOf, type RecordedAudio } from '@dudko.dev/agent-web-ui'
import { downscaleImage, imageSizeOf } from '@dudko.dev/agent-web-ui'
import { useLabels, type AgentLabels, type AgentLabelsOverride } from '../labels.js'
import type { ChatAttachment } from '@dudko.dev/agent-web-ui'
import {
  AlertIcon,
  BoltIcon,
  BotIcon,
  CheckIcon,
  ClockIcon,
  EyeIcon,
  FileIcon,
  MicIcon,
  PlusIcon,
  SendIcon,
  ShieldIcon,
  SlashIcon,
  SpinnerIcon,
  StopAllIcon,
  StopIcon,
  WaveIcon,
  XIcon,
} from './icons.js'

/** One row of the model chip's menu. */
export interface ComposerModelOption {
  id: string
  label: string
  /** A short note at the end of the row (a family, the roles it plays...). */
  group?: string
  /**
   * The section the row is drawn in: consecutive rows with the same `section` go under one
   * heading (a `role="group"` named by it), in the order given - the arrow keys go the same way.
   * Rows without one are drawn without a heading.
   */
  section?: string
}

export interface ComposerModelChip {
  /** What the chip says, e.g. "Gemini 3.5 Flash". */
  label: string
  /**
   * What it says when `label` does not fit (a phone) - e.g. "Auto" for "Google AI · Auto". Taken
   * only while the full label would be cut; the full `label` stays its tooltip.
   */
  shortLabel?: string
  /** Models to switch to from the chip's menu (omit for a read-only label). */
  options?: ComposerModelOption[]
  value?: string
  onSelect?: (id: string) => void
}

export interface ComposerThinkingChip {
  /** Current level, e.g. 'off' | 'low' | 'medium' | 'high'. */
  value: string
  /** Offered levels (default: default / low / medium / high). */
  options?: { id: string; label: string }[]
  onChange: (value: string) => void
}

/** A file turned into text by the host (e.g. a PDF converted to Markdown). */
export interface ConvertedFile {
  text: string
  /** Name of the text attachment (default: the file's name + ".md"). */
  name?: string
  /** The attachment's note (default: `convertedFrom` - "converted from report.pdf"). */
  note?: string
  /**
   * Pictures that go with the text (e.g. the pages of a scanned PDF): each is attached as an
   * image the composer took itself - downscaled, counted against `maxImages` / `maxTotalBytes`,
   * saved under `/attachments/` - and only when the model reads images (otherwise the refusal is
   * said and the text goes alone).
   */
  images?: ConvertedImage[]
}

/** A picture a `convertFile` made (`ConvertedFile.images`). */
export interface ConvertedImage {
  /** Its attachment's name, e.g. "scan-page-1.jpg". */
  name: string
  /** The encoded picture; its `type` is the media type (an `image/*`). */
  blob: Blob
}

/**
 * The way into a conversation by voice from the message box (`useVoiceChat` of the `./voice` entry
 * makes it, `<AgentChat voice>` passes it): a button, and the "/voice" command.
 */
export interface ComposerVoiceEntry {
  /**
   * Where the button is. `'send'`: in Send's place while there is nothing to send (nothing typed
   * or attached, nothing running) - Send again as soon as there is. `'toolbar'`: a button of its
   * own beside the voice message button.
   */
  place: 'send' | 'toolbar'
  /**
   * Start the conversation, or open its dialog. Called inside the person's tap or Enter, so the
   * microphone may be opened from here; `from` is what held the tap (the button, or the box).
   */
  onStart: (from: HTMLElement | null) => void
  /** The button's name and tooltip. */
  label: string
  icon: ComponentType<{ size?: number }>
  /** `onStart` opens a dialog. */
  opensDialog?: boolean
  /** The button is off, and "/voice" is not offered. */
  disabled?: boolean
  /** Set to where the focus goes back after a conversation: the button, or one beside it while
   * the button is Send. */
  buttonRef?: MutableRefObject<HTMLElement | null>
}

export interface AgentComposerProps {
  /** The agent from `useAgent()` (or `useAgentContext()`). */
  controller: UseAgentReturn
  placeholder?: string
  /** Model chip (and switcher). */
  model?: ComposerModelChip
  /** Thinking level, shown next to the model and switchable from its menu. */
  thinking?: ComposerThinkingChip
  /** Override any text the composer renders (see `AgentLabels`). */
  labels?: AgentLabelsOverride
  /** Extra slash commands (merged after the built-ins and the agent's skills). */
  commands?: SlashCommand[]
  /**
   * Built-in commands: /compact /new /stop /autopilot /ask /ask-all /read-only /think, and /voice
   * with `voiceEntry` (default true).
   */
  builtinCommands?: boolean
  /** A conversation by voice can be started here: its button and "/voice" (`<AgentChat voice>`). */
  voiceEntry?: ComposerVoiceEntry
  /**
   * Where chats are saved: start a new, empty chat, as the chat list's "New chat" button does
   * (`useChatHistory().newChat`). "/new" then does this and is named "New chat"; the chat left
   * stays saved, with the agent's memory of it. Without it "/new" is the agent's `reset()`: the
   * conversation is cleared. `<AgentChat history>` sets it.
   */
  onNewChat?: () => void
  /**
   * While true, "/new" is not offered - where `onNewChat` is given and the button it stands for
   * is off. Default: while a run goes, as the chat list's button.
   */
  newChatDisabled?: boolean
  /** Offer the agent's skills as "/skill-name …" commands (default true). */
  skillCommands?: boolean
  /**
   * The "/" button that opens the commands (default true). It is also left out, whatever this
   * says, when there are no commands at all (`builtinCommands` and `skillCommands` off, or no
   * skills, and no `commands`). Typing "/" still opens the matching commands while there are any.
   */
  showCommands?: boolean
  /**
   * "+" button, paste (Ctrl+V) and drag & drop of files and images (default
   * true). Paste works in the message field and anywhere in the drop zone. Text files are inlined into the message; images, PDFs and other
   * files go to the model as attachments — when the model can take them.
   */
  attachments?:
    | boolean
    | {
        /** The file picker's `accept`. */
        accept?: string
        /**
         * Refuse larger files (default 20 MB) - judged on what is SENT: an image the composer
         * downscales by the result (a 13 MB photo goes as a few hundred KB), a file `convertFile`
         * turns into text by the text.
         */
        maxBytes?: number
        /**
         * Downscale images to this longest edge before sending (default 1568 —
         * what providers bill for; larger only costs upload). false = as is.
         */
        imageMaxDimension?: number | false
        /** …and to this many pixels (default 1 150 000). */
        imageMaxPixels?: number
        /**
         * The original of a file it downscales or converts may be this large (default 50 MB;
         * never below `maxBytes`): a larger one is refused before it is read.
         */
        maxSourceBytes?: number
        /**
         * The original of an image it downscales may have this many pixels, read from its header
         * before it is decoded (default 200 000 000 - a decoded picture takes ~4 bytes a pixel).
         * Formats whose header is not read: the bytes only.
         */
        imageMaxSourcePixels?: number
        /** Pictures in one message, those already attached included (default 20). */
        maxImages?: number
        /**
         * What one message's attachments carry together (default 20 MB): a picture as downscaled,
         * a converted file as its text. A file that would go over it is not added.
         */
        maxTotalBytes?: number
      }
  /**
   * Turn a file into text — e.g. PDF → Markdown with `@dudko.dev/pdf-to-md-core`.
   * Used for PDFs the model can't read (or every PDF with `convert: 'always'`)
   * and for files of a kind the model refuses. Return undefined to skip.
   */
  convertFile?: (
    file: File,
    /** `chat`: the chat whose box the file goes into, with several answered at once. */
    of?: { chat?: string },
  ) => Promise<ConvertedFile | undefined>
  /** When to use `convertFile` for PDFs (default 'when-needed'). */
  convert?: 'when-needed' | 'always'
  /** Save attachments into this virtual file system (under `/attachments/`). */
  files?: VirtualFileSystem
  /**
   * Where dropping files attaches them: the composer itself ('self', default),
   * the whole window ('window'), or any element (a ref — `<AgentChat>` passes
   * its own panel).
   */
  dropZone?: 'self' | 'window' | RefObject<HTMLElement | null>
  /**
   * Speech-to-text mic (default: on when supported): the browser's Web Speech API, or your own
   * recognizer - `createRecognizer` (keep it stable), e.g. `createRecordingRecognizer` with a
   * provider's transcription model: it records, and the words land in the box when the model has
   * answered. The microphone is asked for only when the mic is tapped.
   */
  speech?: boolean | { lang?: string; createRecognizer?: () => SpeechRecognizerLike }
  /**
   * A voice-message button beside "+" (default false): tap to record, then attach the recording
   * (or discard it); it is sent as an audio attachment - for an agent whose core transcribes audio
   * (`media.transcriptionModel`). Needs `attachments`. `maxMs`: the longest (default 5 min).
   */
  voiceMessage?: boolean | { maxMs?: number }
  /**
   * A text-only box (default false) - e.g. a public support widget, or an agent on a server
   * (`useRemoteAgent`), which takes text only: no "+" button, no paste or drop of files and
   * images, no mic (dictation), no voice message - whatever `attachments`, `speech` and
   * `voiceMessage` say. Text pasted or typed is the box's as ever (`longText` over its limit is
   * refused in words, as with `attachments` off).
   */
  textOnly?: boolean
  /** Run timer chip (default true). */
  showTimer?: boolean
  /** Running-subagents chip (default true). */
  showAgents?: boolean
  /**
   * The run's graph of agents (the Orchestrator mode): with it and a run that has one, the agents
   * chip is a button that opens the graph (`AgentChat` passes it with `renderGraph`).
   */
  onOpenGraph?: () => void
  /** Consent-mode chip — "⚡ Auto" for autopilot (default true). */
  showApprovalMode?: boolean
  /** Banners for limits, compaction and errors above the input (default true). */
  showNotices?: boolean
  /**
   * Let the user type to the agent while it works (default true): Enter sends the text
   * to the running agent, which sees it at its next boundary (see `useAgent().send`).
   * Off: the input does nothing while a run is going, as before.
   */
  steering?: boolean
  /** Messages waiting for the agent, and the ones a stopped run left undelivered (default true). */
  showQueued?: boolean
  /** Below this width (px) the toolbar chips show icons and numbers only (default 460). */
  compactWidth?: number
  /** Extra content in the toolbar, after the "/" button. */
  toolbarExtra?: ReactNode
  /** Extra content at the end of the toolbar, before the consent chip. */
  toolbarEnd?: ReactNode
  /** Render an attachment chip yourself (`remove` drops it). */
  renderAttachment?: (attachment: ComposerAttachment, remove: () => void) => ReactNode
  /**
   * Text to put in the message field as a draft - e.g. a message an MCP App asked to send that
   * the user accepted. Each new `id` appends its `text` (on a new line after what is there) and
   * focuses the field; it is never sent: the user sends it, or not.
   */
  draft?: { id: string; text: string }
  /**
   * The message box's limit (default off: no limit, every text attachment inlined whole, as
   * before). `maxInputChars` (UTF-16 code units, as the counter counts): ONE character typed into
   * a full box is not inserted - typing stops there; any longer text that would take the box over
   * it - a paste, a drop, a keyboard's clipboard chip or word, the phone's own dictation, an
   * IME's commit, the mic's dictation, a `draft` - is NOT inserted and never cut: the whole of it
   * becomes a text attachment (`pasted-<date-time>.txt`, "Pasted text · N characters"), under
   * the same bounds as any file (`maxBytes`, `maxTotalBytes`: over them it is refused in words).
   * With `attachments` off it is refused in words. No `maxLength` is set: it would cut.
   *
   * `excerptChars` (off unless given): a text attachment longer than this, saved in `files`,
   * goes to the model as its beginning, a note and the file's path - the whole text is the
   * workspace's, written when the message is sent. Only for an agent with the core's
   * `createFileTools` over the same `files`: the note names `readTool` (default `fs_read`; give
   * `${prefix}read` with another `prefix`).
   */
  longText?: false | { maxInputChars: number; excerptChars?: number; readTool?: string }
  /** The counter under the box from 90% of `longText.maxInputChars` on (default true). */
  showInputCounter?: boolean
  /**
   * What the person is looking at, read when a message is sent and passed with it (ALL collectors
   * off by default; see docs/chat.md, "Page context"). Without it the agent's own
   * (`useAgent(config, { pageContext })`, `useRemoteAgent({ pageContext })`) is used.
   */
  pageContext?: PageContextOptions
  /**
   * The "Sharing: …" chip over the box (default true): it opens to exactly what the next message
   * shares, with a switch to send this one without it. Shown only while something is shared.
   */
  showPageContext?: boolean
  disabled?: boolean
  /**
   * Set while the chat this box is for is still being opened - a saved one, read at the start: a
   * send waits for it and goes into it (`<AgentChat>` sets this). The number counts the person's
   * moves to another chat: a change of it takes the send back.
   */
  chatOpening?: number
  /**
   * The other chats being answered (`backgroundRuns`), by id and title: the notice of a refused
   * send names them, each a button that opens it (`onOpenChat`). `<AgentChat>` sets both.
   */
  answering?: AnsweringChat[]
  onOpenChat?: (id: string) => void
  /**
   * Something is typed or attached for a chat that is not shown (`backgroundRuns` keeps a box for
   * each, in memory only), or no longer is: for a host that must not reload the page over it.
   */
  onHiddenDrafts?: (held: boolean) => void
  /**
   * The chats there are (a history's list): what is typed and attached in one that left the list -
   * deleted - is let go of. `<AgentChat history>` gives it.
   */
  chatIds?: readonly string[]
  /**
   * "Stop all" beside Send while more than one chat is being answered (default true): Stop itself
   * stops the chat on screen only.
   */
  showStopAll?: boolean
  /**
   * Why a send was not made because a limit of chats answered at once refuses it (default true).
   * The message stays in the box either way.
   */
  showRunRefusal?: boolean
  /** Draw that notice yourself (`fallback`: the built-in one). */
  renderRunRefusal?: (refusal: RunRefusal, fallback: ReactNode) => ReactNode
  className?: string
}

const thinkingDefaults = (l: AgentLabels) => [
  { id: 'off', label: l.thinkingLevels.off },
  { id: 'none', label: l.thinkingLevels.none },
  { id: 'low', label: l.thinkingLevels.low },
  { id: 'medium', label: l.thinkingLevels.medium },
  { id: 'high', label: l.thinkingLevels.high },
]

const MODES: ToolApprovalMode[] = ['autopilot', 'ask-writes', 'ask-all', 'read-only']

const ModeIcon = ({ mode }: { mode: ToolApprovalMode }) =>
  mode === 'autopilot' ? (
    <BoltIcon size={14} />
  ) : mode === 'read-only' ? (
    <EyeIcon size={14} />
  ) : (
    <ShieldIcon size={14} />
  )

type Menu = 'commands' | 'model' | 'mode' | 'agents' | undefined

/** ArrowDown / ArrowUp on a closed chip opens its menu (the menu button's keys). */
const opensMenu = (key: string): boolean => key === 'ArrowDown' || key === 'ArrowUp'

/** How long a press on the conversation's button starts nothing, after Stop or Send was there. */
const VOICE_SETTLE_MS = 700

let attachSeq = 0

// useLayoutEffect warns during SSR; menus only exist in the browser anyway.
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/**
 * Where an open menu goes: fixed, next to its anchor — above it when there is
 * room (the composer sits at the bottom of a panel), below otherwise — so the
 * panel's `overflow` never clips it and it never leaves the viewport. Across,
 * it stays where it opened until the window changes: its anchor moves as the
 * chips beside it change their words (a timer, a count), and the menu must not
 * slide with it.
 */
const useMenuPlacement = (
  open: boolean,
  anchor: RefObject<HTMLElement | null>,
  align: 'left' | 'right' | 'stretch',
): CSSProperties | undefined => {
  const [style, setStyle] = useState<CSSProperties>()
  useIsoLayoutEffect(() => {
    if (!open) return
    let across: Pick<CSSProperties, 'left' | 'right' | 'width' | 'maxWidth'> | undefined
    const place = () => {
      const el = anchor.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight
      const above = r.top - 8
      const below = vh - r.bottom - 8
      const up = above >= 240 || above >= below
      // Inside the window's safe area too: a notch or a home bar takes a part of it.
      const inset = (side: 'top' | 'right' | 'bottom' | 'left') =>
        `env(safe-area-inset-${side}, 0px)`
      const s: CSSProperties = {
        maxHeight: `max(120px, calc(${(up ? above : below) - 6}px - ${inset(up ? 'top' : 'bottom')}))`,
        top: up ? 'auto' : r.bottom + 6,
        bottom: up ? vh - r.top + 6 : 'auto',
        maxWidth: `calc(${vw - 16}px - ${inset('left')} - ${inset('right')})`,
      }
      if (!across) {
        if (align === 'stretch')
          across = {
            left: `max(${Math.max(8, r.left)}px, ${inset('left')})`,
            width: Math.min(r.width, vw - 16),
          }
        else if (align === 'right')
          across = { left: 'auto', right: `max(${Math.max(8, vw - r.right)}px, ${inset('right')})` }
        else {
          // By the menu's own width: a wide one does not leave the window either.
          const width = el.querySelector<HTMLElement>('.awr-menu')?.offsetWidth || 240
          const last = vw - Math.min(width, vw - 16) - 8
          const left = `max(8px, ${inset('left')}, min(${r.left}px, calc(${last}px - ${inset('right')})))`
          // Where it goes it may be given more room than where it was measured: it stays
          // inside the window from there too.
          across = { left, maxWidth: `calc(${vw}px - ${left} - max(8px, ${inset('right')}))` }
        }
      }
      setStyle({ ...s, ...across })
    }
    const replace = () => {
      across = undefined
      place()
    }
    place()
    window.addEventListener('resize', replace)
    // Any scroller: in a shadow root a scroll never reaches the window, so its root hears it too.
    const unscroll = anchor.current
      ? listenScrollAround(anchor.current, place)
      : (window.addEventListener('scroll', place, true),
        () => window.removeEventListener('scroll', place, true))
    return () => {
      window.removeEventListener('resize', replace)
      unscroll()
    }
  }, [open, anchor, align])
  return open ? style : undefined
}

const readDataUrl = (file: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error ?? new Error('could not read the file'))
    r.readAsDataURL(file)
  })

/** The beginning of a pasted text, for its chip's tooltip (a line or two, never the whole). */
const chipPreview = (text: string): string => {
  const head = text.slice(0, 280).trimEnd()
  return text.length > 280 ? `${head}…` : head
}

/**
 * A send that waits: for this text, in this chat (`null`: the one still being opened, with the
 * person's moves as they were).
 */
interface Press {
  chat: string | null
  moves: number | undefined
  text: string
}

/** Which attachments are on a message, as one value to compare. */
const idsOf = (files: readonly ComposerAttachment[]): string => files.map((a) => a.id).join()

/**
 * How long the mic has listened, beside it (as the voice message's strip shows its time): mounted
 * only while it listens, so the clock - not the composer - is what renders twice a second, and
 * its timer is gone the moment the mic stops listening (while the words are on their way too).
 * Out of the layout (`position: absolute`): starting dictation never narrows the input.
 */
const DictationClock = () => {
  const [t0] = useState(() => Date.now())
  const [now, setNow] = useState(t0)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [])
  return (
    <span className="awr-mic__time" aria-hidden="true">
      {formatClock(now - t0)}
    </span>
  )
}

/**
 * A full chat composer for the agent — the input plus everything around it:
 *
 * - banners for a limit that stopped the run, a compaction, a start failure,
 *   or an attachment the model can't take;
 * - the "+" button, Ctrl+V and drag & drop: images (thumbnails), PDFs and text
 *   files — checked against the model's capabilities, optionally converted
 *   (PDF → Markdown) and saved to a virtual file system;
 * - slash commands: `/compact`, `/new`, `/stop`, the consent modes, `/think`,
 *   and the agent's skills as `/skill-name …`;
 * - a run timer, the number of running subagents, the model + thinking chip,
 *   the consent-mode chip ("⚡ Auto" = autopilot), a speech-to-text mic, and
 *   send / stop.
 *
 * Every piece can be switched off; `<AgentChat>` uses it as its footer.
 */
export const AgentComposer = ({
  controller: agent,
  placeholder,
  model,
  thinking,
  labels: labelsOverride,
  commands = [],
  builtinCommands = true,
  voiceEntry,
  onNewChat,
  newChatDisabled,
  skillCommands = true,
  showCommands = true,
  attachments: attachmentsProp = true,
  convertFile,
  convert = 'when-needed',
  files: vfs,
  dropZone = 'self',
  speech: speechProp = true,
  voiceMessage: voiceMessageProp = false,
  textOnly = false,
  showTimer = true,
  showAgents = true,
  onOpenGraph,
  showApprovalMode = true,
  showNotices = true,
  steering = true,
  showQueued = true,
  compactWidth = 460,
  toolbarExtra,
  toolbarEnd,
  renderAttachment,
  draft,
  longText = false,
  showInputCounter = true,
  pageContext,
  showPageContext = true,
  disabled = false,
  chatOpening,
  answering,
  onOpenChat,
  onHiddenDrafts,
  chatIds,
  showStopAll = true,
  showRunRefusal = true,
  renderRunRefusal,
  className,
}: AgentComposerProps) => {
  // Text only: every way in for a file or a voice is off, whatever the props say.
  const attachments = textOnly ? false : attachmentsProp
  const speech = textOnly ? false : speechProp
  const voiceMessage = textOnly ? false : voiceMessageProp
  const L = useLabels(labelsOverride)
  const MODE_CHIP = L.modes
  const DEFAULT_THINKING = thinkingDefaults(L)
  const [text, setText] = useState('')
  // The box as it is now, also between a change and its render: two dictated phrases in one
  // result event both land (each reads what the one before it wrote).
  const textRef = useRef('')
  textRef.current = text
  const put = (next: string) => {
    textRef.current = next
    setText(next)
  }
  const inputMax = longText ? longText.maxInputChars : undefined
  const excerptChars = longText ? longText.excerptChars : undefined
  const readTool = longText ? longText.readTool : undefined
  // While an IME composes, the box is the IME's: what it commits is judged at its end.
  const composingRef = useRef<string | undefined>(undefined)
  // What was said last to a screen reader (a paste that became a file), until the next edit the
  // box keeps (or a send) - not on a take-back, which puts the box back and IS what was said;
  // `n` makes the same sentence a new one (two pastes of one length are two announcements).
  const [announced, setAnnouncedState] = useState<{ text: string; n: number } | undefined>()
  const setAnnounced = (said: string | undefined) =>
    setAnnouncedState((cur) =>
      said === undefined
        ? cur === undefined
          ? cur
          : undefined
        : { text: said, n: (cur?.n ?? 0) + 1 },
    )
  // The attachments are being written into `files` (the message goes once they are).
  const [saving, setSaving] = useState(false)
  const saveErrorRef = useRef<string | undefined>(undefined)
  const [pending, setPendingState] = useState<ComposerAttachment[]>([])
  // The attachments as they are now, also between a change and its render: a batch still being
  // read (a second drop, a slow downscale) counts against what the first one already added.
  const pendingRef = useRef<ComposerAttachment[]>([])
  const setPending = (
    next: ComposerAttachment[] | ((cur: ComposerAttachment[]) => ComposerAttachment[]),
  ) => {
    pendingRef.current = typeof next === 'function' ? next(pendingRef.current) : next
    setPendingState(pendingRef.current)
  }
  // Files being read into chips (a picture's bytes, its downscale, a host's conversion): a send
  // made meanwhile waits for them and goes with what they added - sent at once, it went without
  // the file the person had just picked (the chip came a moment after the message).
  const readingRef = useRef(0)
  const [reading, setReading] = useState(0)
  // The press, while they are read.
  const [sendAfterReading, setSendAfterReading] = useState<Press>()
  const [menu, setMenu] = useState<Menu>(undefined)
  const agentsRef = useRef<HTMLSpanElement>(null)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set())
  const [attachError, setAttachError] = useState<string | undefined>()
  const [dragging, setDragging] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  // ── the page context: read at send, shown in the chip ─────────────────────────
  // The composer's own collector when the host gives `pageContext`, else the agent's.
  const pageContextRef = useRef(pageContext)
  pageContextRef.current = pageContext
  const ownCollector = useMemo(() => createPageContextCollector(() => pageContextRef.current), [])
  const collector: PageContextCollector | undefined = pageContext
    ? ownCollector
    : agent.pageContextCollector?.()
  // The composer has the focus when a message goes: the focus and the selection are read OUTSIDE
  // the chat (the chat's element, else the composer's).
  useEffect(() => {
    const el = rootRef.current
    if (!collector || !el || typeof document === 'undefined') return
    const chat = (el.closest('.awr-chat') as Node | null) ?? el
    // Inside: the chat's nodes, and the nodes that hold it - in a shadow root the document's
    // selection and focus are retargeted to the host, which is not the page's own content.
    const tracker = trackPageFocus(
      document,
      (n) => !!n && (composedContains(chat, n as Node) || composedContains(n as Node, chat)),
    )
    collector.setTracker(tracker)
    return () => {
      collector.setTracker(undefined)
      tracker.stop()
    }
  }, [collector])
  // Per message: the person may send this one without it (back on after each send).
  const [shareContext, setShareContext] = useState(true)
  const [contextOpen, setContextOpen] = useState(false)
  // Read again when the chip is drawn after a change (typing, focus, opening it).
  const [, setContextTick] = useState(0)
  const contextPreview = showPageContext ? collector?.preview() : undefined
  const contextRows = pageContextRows(contextPreview, L.pageContextAskedOnSend)
  const contextChipId = useId()
  const modelRef = useRef<HTMLSpanElement>(null)
  const modeRef = useRef<HTMLSpanElement>(null)
  const modelChipRef = useRef<HTMLButtonElement>(null)
  const modeChipRef = useRef<HTMLButtonElement>(null)
  const modelMenuRef = useRef<HTMLDivElement>(null)
  const modeMenuRef = useRef<HTMLDivElement>(null)
  // Where the drop overlay goes: over the whole drop zone, not just the input.
  const [dropRect, setDropRect] = useState<CSSProperties>()
  // A narrow composer (a phone, a side panel) keeps one toolbar row by
  // dropping the chips' words — icons and numbers stay, words go to tooltips.
  const [compactBar, setCompactBar] = useState(false)
  const [barWidth, setBarWidth] = useState(0)
  useEffect(() => {
    const el = rootRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const width = el.getBoundingClientRect().width
      setCompactBar(width < compactWidth)
      setBarWidth(Math.round(width))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [compactWidth])
  const chipLabelRef = useRef<HTMLSpanElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const counterId = useId()
  // A draft handed in from outside (an app's accepted message): appended once per id.
  const draftId = draft?.id
  const draftText = draft?.text
  useEffect(() => {
    if (draftId === undefined || !draftText) return
    const t = textRef.current
    const sep = t.trim() ? '\n' : ''
    if (takeLongTextRef.current(draftText, sep, 'pasted'))
      put(t.trim() ? `${t.trimEnd()}\n${draftText}` : draftText)
    inputRef.current?.focus()
  }, [draftId, draftText])

  const busy = agent.isRunning
  // Following this conversation's run in another tab (not a run of this tab's own waiting for it):
  // writing and stopping go THERE, explicitly - `send` / `stop` only ever touch this tab's run.
  const following = !!agent.remote?.running && !agent.sessionBusy
  const steerTo = following ? agent.sendRemote : agent.send
  const stopIt = following ? agent.stopRemote : agent.stop
  const ready = agent.isReady && !disabled
  // The agent is starting: a send now is remembered and made when it is ready.
  const starting = agent.status === 'initializing' && !disabled
  const caps = agent.agent?.capabilities
  // A send made while the agent starts (one at a time; `n` names its notice). It is for what the
  // box held at that press, in that chat: an edit or another chat ends it, and only a new press
  // sends. And what was said of a send that could not go (never silent).
  const [waiting, setWaiting] = useState<(Press & { n: number; files: string }) | undefined>()
  // While the chat of the start is being opened another id holds its place, so the press is not
  // bound to that one: it is bound to the chat that comes, unless the person moves meanwhile.
  const opening = chatOpening !== undefined
  const pressed = (): Press => ({
    chat: opening ? null : agent.sessionId,
    moves: chatOpening,
    text,
  })
  const takenBack = (p: Press): boolean =>
    p.text !== text ||
    (p.chat !== null ? p.chat !== agent.sessionId : opening && chatOpening !== p.moves)
  const [notSent, setNotSent] = useState<{ n: number; text: string } | undefined>()
  // What a command that needs text wants typed after its name (picked from the menu, or Enter
  // with nothing after it): said in words, never a box cleared in silence.
  const [needsText, setNeedsText] = useState<
    { n: number; text: string; command: SlashCommand } | undefined
  >()
  const noteSeqRef = useRef(0)
  const notSentText = (reason: ReturnType<typeof notReadyReason>) =>
    reason === 'failed'
      ? L.notSentFailed
      : reason === 'disabled'
        ? L.notSentDisabled
        : L.notSentUnavailable

  // ── chats answered at once (`backgroundRuns`) ─────────────────────────────────
  // A send a limit refused: said until it could be made, in the chat where it was tried.
  const [refused, setRefused] = useState<
    { chat: string; of: 'run' | 'compact'; refusal: RunRefusal; text: string } | undefined
  >()
  const refuse = (refusal: RunRefusal, of: 'run' | 'compact' = 'run') => {
    // (The agent takes no run now: no other chat to wait for or stop, only the words to keep.)
    if (refusal.reason === 'not-ready') {
      return setNotSent({ n: ++noteSeqRef.current, text: L.notSentUnavailable })
    }
    setRefused({ chat: agent.sessionId, of, refusal, text: textRef.current })
  }
  // The command being run: should its run be refused, the line typed for it comes back.
  const commandRef = useRef<string | undefined>(undefined)
  const runCommand = (cmd: SlashCommand, args: string) => {
    put('')
    commandRef.current = args ? `/${cmd.name} ${args}` : `/${cmd.name}`
    try {
      // (A limit refuses before `run` returns, so the line is still known then.)
      void cmd.run?.(args)
    } finally {
      commandRef.current = undefined
    }
  }
  // A run refused with nobody asking: a command's, a suggestion's, a button of the host's. Its
  // words are put into the box and the refusal is said, as for a message sent from here.
  const onRefusedRunRef = useRef<(refusal: RunRefusal, words: string) => void>(() => {})
  onRefusedRunRef.current = (refusal, words) => {
    const back = commandRef.current ?? words
    const box = textRef.current
    if (back && !box.includes(back)) put(box ? `${back}\n${box}` : back)
    refuse(refusal)
  }
  const controller = agent.agentController
  useEffect(
    () => controller?.followRefusals((refusal, words) => onRefusedRunRef.current(refusal, words)),
    [controller],
  )
  // Asked again at each render: the notice goes once a run could start.
  const refusal = refused?.chat === agent.sessionId ? agent.runRefusal?.(refused.of) : undefined
  useEffect(() => {
    if (refused && !refusal) setRefused(undefined)
  }, [refused, refusal])
  // The box, its text and its chips, is each chat's own.
  const drafts = useChatDrafts<ComposerAttachment>({
    onHeld: onHiddenDrafts,
    chats: chatIds,
    chat: agent.backgroundRuns && chatOpening === undefined ? agent.sessionId : undefined,
    started: agent.messages?.length > 0,
    read: () => ({ text: textRef.current, items: pendingRef.current }),
    write: (draft) => {
      put(draft.text)
      setPending(draft.items)
    },
    onSwitch: (left) => {
      setAttachError(undefined)
      setAnnounced(undefined)
      setNeedsText(undefined)
      setNotSent(undefined)
      setMenu(undefined)
      // The words still on their way are the chat's they were said in.
      if (stt.listening) {
        dictatedIn.current = left
        stt.stop()
      }
      // And a recording ends here: it goes to the chat it was begun in.
      if (recorder.state !== 'idle')
        void recorder.stop().then((audio) => (audio ? addRecording(audio) : undefined))
    },
  })
  // The chat of a dictation that a switch stopped.
  const dictatedIn = useRef<string | undefined>(undefined)
  // The chat a voice recording was begun in.
  const recordedIn = useRef<string | undefined>(undefined)
  /** Change the box of the chat `of` (`undefined`: the one box). */
  const changeBox = (
    of: string | undefined,
    edit: (draft: ChatDraft<ComposerAttachment>) => ChatDraft<ComposerAttachment>,
  ) => {
    if (of !== undefined) return drafts.change(of, edit)
    const next = edit({ text: textRef.current, items: pendingRef.current })
    put(next.text)
    setPending(next.items)
  }

  // ── speech-to-text ──────────────────────────────────────────────────────────
  // Kept while `speech` is off: the dictation under way is then stopped by the recognizer it
  // started with, and its words still arrive.
  const speechRef = useRef(speech)
  if (speech !== false) speechRef.current = speech
  const spoken = typeof speechRef.current === 'object' ? speechRef.current : undefined
  const stt = useSpeechToText({
    lang: spoken?.lang,
    createRecognizer: spoken?.createRecognizer,
    onFinal: (heard) => {
      // The box they were said for: of a chat left since, that chat's.
      const of = dictatedIn.current
      const t = of === undefined ? textRef.current : drafts.of(of).text
      // The words go into the box when they fit there; else all of them as an attachment.
      // `put`, not a render later: the next phrase of the same event appends to this one.
      if (takeLongTextRef.current(heard, t.trim() ? ' ' : '', 'dictation', undefined, of))
        changeBox(of, (box) => ({
          ...box,
          text: box.text.trim() ? `${box.text.trimEnd()} ${heard}` : heard,
        }))
    },
  })
  const showMic = speech !== false && stt.supported
  // Listening, and not finishing yet (`stop` keeps `listening` until the recognizer ends).
  const micOn = stt.listening && !stt.finishing

  // ── voice message ───────────────────────────────────────────────────────────
  const recorder = useAudioRecorder({
    maxMs: typeof voiceMessage === 'object' ? voiceMessage.maxMs : undefined,
  })
  const showVoice = voiceMessage !== false && attachments !== false && recorder.supported
  const recordingOn = recorder.state !== 'idle'
  const [voiceNote, setVoiceNote] = useState<string | undefined>()
  // A button that is put away takes its microphone with it: nothing listens without its sign.
  useEffect(() => {
    if (!showMic && stt.listening) stt.stop()
  }, [showMic, stt.listening, stt.stop])
  useEffect(() => {
    if (!showVoice && recordingOn) recorder.cancel()
  }, [showVoice, recordingOn, recorder.state, recorder.cancel])

  // ── run timer ───────────────────────────────────────────────────────────────
  // With several chats answered each has its own clock: the run's own start once it has begun, so
  // that coming back to it does not count from zero.
  const timerChat = agent.backgroundRuns ? agent.sessionId : ''
  const since = agent.backgroundRuns && busy && !agent.submitted ? agent.runStartedAt : undefined
  const [timer, setTimer] = useState<{ chat: string; startedAt?: number; last?: number }>()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!busy) {
      setTimer((was) =>
        was?.chat !== timerChat
          ? undefined
          : {
              chat: timerChat,
              last: was.startedAt !== undefined ? Date.now() - was.startedAt : was.last,
            },
      )
      return
    }
    const t0 = since ?? Date.now()
    setTimer({ chat: timerChat, startedAt: t0 })
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [busy, timerChat, since])
  const timed = timer?.chat === timerChat ? timer : undefined
  const lastElapsed =
    timed?.last ??
    // A chat come back to: what its last answer took.
    (agent.backgroundRuns
      ? [...agent.messages].reverse().find((m) => m.role === 'assistant')?.durationMs
      : undefined)
  const elapsed =
    since !== undefined
      ? Math.max(0, now - since)
      : timed?.startedAt !== undefined
        ? now - timed.startedAt
        : busy
          ? undefined
          : lastElapsed

  // ── commands ────────────────────────────────────────────────────────────────
  // The way into a conversation by voice, as of the latest render: the host makes it anew each time.
  const voiceEntryRef = useRef(voiceEntry)
  voiceEntryRef.current = voiceEntry
  const offersVoice = Boolean(voiceEntry && !voiceEntry.disabled && !disabled)
  const startVoice = (from: HTMLElement | null) => voiceEntryRef.current?.onStart(from)
  const allCommands = useMemo<SlashCommand[]>(() => {
    const out: SlashCommand[] = []
    if (builtinCommands) {
      out.push(
        {
          name: 'compact',
          description: L.commandDescriptions.compact,
          group: L.commandGroups.commands,
          run: () => void agent.compact(),
        },
        // Where chats are saved "/new" is the "New chat" button: clearing the view alone left the
        // saved chat behind, to come back on a reload or be written over by the next message.
        ...(onNewChat && (newChatDisabled ?? (agent.isRunning && !agent.backgroundRuns))
          ? []
          : [
              {
                name: 'new',
                description: onNewChat ? L.newChat : L.commandDescriptions.new,
                group: L.commandGroups.commands,
                run: onNewChat ? () => onNewChat() : agent.reset,
              },
            ]),
        ...(offersVoice
          ? [
              {
                name: 'voice',
                description: L.commandDescriptions.voice,
                group: L.commandGroups.commands,
                // Called from the pick or the Enter itself: nothing may be awaited on the way.
                run: () => startVoice(inputRef.current),
              },
            ]
          : []),
        {
          name: 'stop',
          description: L.commandDescriptions.stop,
          group: L.commandGroups.commands,
          run: stopIt,
        },
        {
          name: 'autopilot',
          description: L.commandDescriptions.autopilot,
          group: L.commandGroups.consent,
          run: () => agent.setApprovalMode('autopilot'),
        },
        {
          name: 'ask',
          description: L.commandDescriptions.ask,
          group: L.commandGroups.consent,
          run: () => agent.setApprovalMode('ask-writes'),
        },
        {
          name: 'ask-all',
          description: L.commandDescriptions.askAll,
          group: L.commandGroups.consent,
          run: () => agent.setApprovalMode('ask-all'),
        },
        {
          name: 'read-only',
          description: L.commandDescriptions.readOnly,
          group: L.commandGroups.consent,
          run: () => agent.setApprovalMode('read-only'),
        },
      )
      if (thinking) {
        const levels = (thinking.options ?? DEFAULT_THINKING).map((o) => o.id)
        out.push({
          name: 'think',
          description: L.commandDescriptions.think(levels.join(' | ')),
          group: L.commandGroups.commands,
          args: 'required',
          accepts: (args) => levels.includes(args.trim().toLowerCase()),
          run: (args) => thinking.onChange(args.trim().toLowerCase()),
        })
      }
    }
    if (skillCommands) {
      for (const s of agent.agent?.skills ?? []) {
        out.push({
          name: s.name,
          description: s.description,
          group: L.commandGroups.skills,
          kind: 'prefix',
          transform: (args) => `Use the "${s.name}" skill. ${args}`.trim(),
        })
      }
    }
    return [...out, ...commands]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    agent,
    stopIt,
    builtinCommands,
    onNewChat,
    newChatDisabled,
    offersVoice,
    skillCommands,
    commands,
    thinking,
    L,
  ])

  const slash = parseSlash(text)
  const matches =
    slash && !/\s/.test(text.trimStart()) ? filterCommands(allCommands, slash.name) : []
  const palette = menu === 'commands' && !slash ? allCommands : matches
  // A refused command stays typed: its list would lie over the notice that says why.
  const overNotice = Boolean(refusal) && refused?.text === text && menu !== 'commands'
  const paletteOpen =
    !overNotice && palette.length > 0 && (menu === 'commands' || matches.length > 0)
  const commandsStyle = useMenuPlacement(paletteOpen, rootRef, 'stretch')
  const modelStyle = useMenuPlacement(menu === 'model', modelRef, 'left')
  const modeStyle = useMenuPlacement(menu === 'mode', modeRef, 'right')
  const agentsStyle = useMenuPlacement(menu === 'agents', agentsRef, 'left')
  const closeMenu = () => setMenu(undefined)
  const modelMenuKeys = useMenuKeys(menu === 'model', modelMenuRef, modelChipRef, closeMenu)
  const modeMenuKeys = useMenuKeys(menu === 'mode', modeMenuRef, modeChipRef, closeMenu)

  useEffect(() => setActive(0), [text, menu])

  // Close popovers on an outside click.
  useEffect(() => {
    if (!menu) return
    const onDown = (e: MouseEvent) => {
      // Inside, also from inside a shadow root (the document sees the host as the target).
      if (!isEventInside(e, rootRef.current)) setMenu(undefined)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menu])

  // "/compact" starts a run of its own: asked before the box is cleared.
  const compactRefused = (cmd: SlashCommand): boolean => {
    if (!builtinCommands || cmd.name !== 'compact') return false
    const why = agent.runRefusal?.('compact')
    if (why) refuse(why, 'compact')
    return Boolean(why)
  }
  const pick = (cmd: SlashCommand) => {
    setMenu(undefined)
    if (commandPickAction(cmd) === 'prefill') {
      // A command that needs text (a skill's prefix, an action with `args: 'required'`): its name
      // in the box, the caret after it - and what to write there said when the host gave a hint,
      // or when the whole name was already typed (Enter on "/name": a send with nothing to send).
      const typedWhole = parseSlash(text)?.name === cmd.name
      setText(`/${cmd.name} `)
      setNeedsText(
        cmd.argsHint !== undefined || typedWhole
          ? { n: ++noteSeqRef.current, text: commandNeedsTextNotice(cmd, L), command: cmd }
          : undefined,
      )
      inputRef.current?.focus()
      return
    }
    const args = parseSlash(text)?.args ?? ''
    setNeedsText(undefined)
    if (compactRefused(cmd)) return
    runCommand(cmd, args)
  }

  // ── attachments ─────────────────────────────────────────────────────────────
  const attachCfg = typeof attachments === 'object' ? attachments : {}
  const bounds = {
    maxBytes: attachCfg.maxBytes ?? ATTACHMENT_BOUNDS.maxBytes,
    maxSourceBytes: attachCfg.maxSourceBytes ?? ATTACHMENT_BOUNDS.maxSourceBytes,
    imageMaxSourcePixels: attachCfg.imageMaxSourcePixels ?? ATTACHMENT_BOUNDS.imageMaxSourcePixels,
    maxImages: attachCfg.maxImages ?? ATTACHMENT_BOUNDS.maxImages,
    maxTotalBytes: attachCfg.maxTotalBytes ?? ATTACHMENT_BOUNDS.maxTotalBytes,
  }
  const imageMax = attachCfg.imageMaxDimension ?? 1568
  const overLimitText = (name: string, over: AttachmentOverLimit) =>
    over.bound === 'pixels'
      ? L.tooManyPixels(name, Math.round(over.limit / 1_000_000))
      : L.tooLarge(name, Math.round(over.limit / 1024 / 1024))

  /** Counted in `reading` (the root's `data-reading`) until what is read is a chip. */
  const whileReading = async (read: () => Promise<void>) => {
    readingRef.current += 1
    setReading(readingRef.current)
    try {
      await read()
    } finally {
      readingRef.current -= 1
      setReading(readingRef.current)
    }
  }
  const addFiles = (list: File[]) => whileReading(() => readFiles(list))
  const readFiles = async (list: File[]) => {
    // A read takes a while: what it adds goes to the chat the files were picked in.
    const origin = drafts.chat()
    const held = () => (origin === undefined ? pendingRef.current : drafts.of(origin).items)
    let problem: string | undefined
    // Files the message has no room for: a picture past `maxImages`, anything past `maxTotalBytes`.
    const noRoom = { images: [] as string[], bytes: [] as string[] }
    /** Into the message - when it still fits there (counted with what it holds NOW). */
    const add = (name: string, a: ComposerAttachment) => {
      const full = messageOverLimit(held(), a, bounds)
      if (full) noRoom[full].push(name)
      else changeBox(origin, (box) => ({ ...box, items: [...box.items, a] }))
    }
    /**
     * A file as it goes: an image at the size providers bill for (not the camera's), anything else
     * as it is - also one the host did not convert after all - by its own size. Returns the
     * sentence when it cannot go.
     */
    const sendAs = async (
      name: string,
      f: Blob,
      kind: ComposerAttachment['kind'],
      mediaType: string,
      transform: AttachmentTransform,
      id: string,
    ): Promise<string | undefined> => {
      const blob =
        transform === 'downscale'
          ? await downscaleImage(f, {
              maxDimension: imageMax as number,
              maxPixels: attachCfg.imageMaxPixels,
            })
          : f
      const sentOver = attachmentOverLimit({ bytes: blob.size }, 'sent', transform, bounds)
      if (sentOver) return overLimitText(name, sentOver)
      add(name, {
        id,
        name,
        kind,
        mediaType: blob.type || mediaType,
        dataUrl: await readDataUrl(blob),
        bytes: blob.size,
        ...(blob !== f ? { note: L.downscaledFrom(L.bytes(f.size)) } : {}),
      })
      return undefined
    }
    /** A picture a converter made: the bounds of an image of "+" (pixels, count, size), then `sendAs`. */
    const addImage = async (name: string, blob: Blob, id: string): Promise<string | undefined> => {
      const mediaType = blob.type || 'image/jpeg'
      if (attachmentKindOf(mediaType, name) !== 'image') return L.binaryText(name)
      const transform = attachmentTransformOf({
        kind: 'image',
        mediaType,
        imageMaxDimension: imageMax,
        converts: false,
      })
      const size = transform === 'downscale' ? await imageSizeOf(blob) : undefined
      const over = attachmentOverLimit(
        { bytes: blob.size, pixels: size && size.width * size.height },
        'original',
        transform,
        bounds,
      )
      if (over) return overLimitText(name, over)
      if (messageOverLimit(held(), { kind: 'image', bytes: 0 }, bounds) === 'images') {
        noRoom.images.push(name)
        return undefined
      }
      return sendAs(name, blob, 'image', mediaType, transform, id)
    }
    for (const f of list) {
      const mediaType = f.type || 'application/octet-stream'
      const name = f.name || `pasted-${Date.now()}.${mediaType.split('/')[1] ?? 'bin'}`
      const kind = attachmentKindOf(mediaType, name)
      // A kind the model can't take is converted to text when the host can (and every PDF with
      // `convert: 'always'`); otherwise refused with a sentence the user can act on.
      const refusal = attachmentRefusal(kind, caps)
      const converts = Boolean(convertFile && (refusal || (kind === 'pdf' && convert === 'always')))
      // Downscaled or converted: `maxBytes` on what goes, the source bounds on the original.
      const transform = attachmentTransformOf({
        kind,
        mediaType,
        imageMaxDimension: imageMax,
        converts,
      })
      const size = transform === 'downscale' ? await imageSizeOf(f) : undefined
      const pixels = size && size.width * size.height
      const over = attachmentOverLimit({ bytes: f.size, pixels }, 'original', transform, bounds)
      if (over) {
        problem = overLimitText(name, over)
        continue
      }
      // A picture past the message's count is not even read.
      if (
        kind === 'image' &&
        transform !== 'convert' &&
        messageOverLimit(held(), { kind, bytes: 0 }, bounds) === 'images'
      ) {
        noRoom.images.push(name)
        continue
      }
      try {
        const id = `att-${(attachSeq += 1)}`
        if (kind === 'text') {
          const content = await f.text()
          if (content.includes('\u0000')) {
            problem = L.binaryText(name)
            continue
          }
          add(name, { id, name, kind, mediaType, text: content, bytes: f.size })
          continue
        }
        if (converts && convertFile) {
          const converted = await convertFile(f, origin === undefined ? {} : { chat: origin })
          if (converted) {
            const bytes = new Blob([converted.text]).size
            const sentOver = attachmentOverLimit({ bytes }, 'sent', transform, bounds)
            if (sentOver) {
              problem = overLimitText(name, sentOver)
              continue
            }
            add(name, {
              id,
              name: converted.name ?? `${name}.md`,
              kind: 'text',
              mediaType: 'text/markdown',
              text: converted.text,
              bytes,
              note: converted.note ?? L.convertedFrom(name),
              converted: true,
            })
            // Its pictures as pictures: the same bounds and downscale as an image of "+".
            const images = converted.images ?? []
            if (images.length > 0) {
              const imageRefusal = attachmentRefusal('image', caps)
              if (imageRefusal) problem = imageRefusal
              else
                for (const image of images) {
                  const said = await addImage(image.name, image.blob, `att-${(attachSeq += 1)}`)
                  if (said) problem = said
                }
            }
            continue
          }
        }
        if (refusal) {
          problem = refusal
          continue
        }
        const said = await sendAs(name, f, kind, mediaType, transform, id)
        if (said) problem = said
      } catch (err) {
        problem = `${name}: ${err instanceof Error ? err.message : String(err)}`
      }
    }
    const names = (list: string[]) =>
      list.length > 3 ? `${list.slice(0, 3).join(', ')}, …` : list.join(', ')
    const said = [
      problem,
      noRoom.images.length ? L.tooManyImages(names(noRoom.images), bounds.maxImages) : '',
      noRoom.bytes.length
        ? L.messageTooLarge(names(noRoom.bytes), Math.round(bounds.maxTotalBytes / 1024 / 1024))
        : '',
    ]
    setAttachError(said.filter(Boolean).join(' ') || undefined)
    if (fileRef.current) fileRef.current.value = ''
  }

  // A recording becomes an attachment like a file of "+", typed as what it is (no converter, no
  // refusal: the host turned voice messages on for an agent that transcribes them).
  const addRecording = (audio: RecordedAudio) => whileReading(() => readRecording(audio))
  const readRecording = async (audio: RecordedAudio) => {
    const origin = recordedIn.current
    if (audio.blob.size === 0) return
    const name = voiceMessageName(new Date(), audioExtensionOf(audio.mediaType))
    // The same bounds as any file sent as it is: its own size, then the message's total.
    const over = attachmentOverLimit({ bytes: audio.blob.size }, 'sent', 'none', bounds)
    if (over) {
      setAttachError(overLimitText(L.voiceMessage, over))
      return
    }
    const a: ComposerAttachment = {
      id: `att-${(attachSeq += 1)}`,
      name,
      kind: 'file',
      mediaType: audio.mediaType,
      dataUrl: await readDataUrl(audio.blob),
      bytes: audio.blob.size,
      durationMs: audio.durationMs,
      note: L.audioDuration(formatClock(audio.durationMs)),
    }
    const held = origin === undefined ? pendingRef.current : drafts.of(origin).items
    if (messageOverLimit(held, a, bounds) === 'bytes') {
      setAttachError(
        L.messageTooLarge(L.voiceMessage, Math.round(bounds.maxTotalBytes / 1024 / 1024)),
      )
      return
    }
    changeBox(origin, (box) => ({ ...box, items: [...box.items, a] }))
  }
  const finishRecording = async () => {
    const audio = await recorder.stop()
    if (audio) await addRecording(audio)
    inputRef.current?.focus()
  }
  // The longest recording was reached: it stopped by itself and is kept.
  const limited = recorder.limited
  useEffect(() => {
    if (!limited) return
    recorder.clear()
    setVoiceNote(L.recordingLimit)
    void addRecording(limited)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [limited])

  // ── a text too long for the box (`longText`) ──────────────────────────────────
  /**
   * The WHOLE of a text that would take the box over its limit, as a text attachment: never cut,
   * never half in the box. Over the attachment bounds it is refused in words. Nothing is written
   * anywhere: like any attachment, it is saved when the message is sent.
   */
  const addLongText = (content: string, kind: 'pasted' | 'dictation', of?: string) => {
    const held = of === undefined ? pendingRef.current : drafts.of(of).items
    const name = longTextName(
      new Date(),
      kind,
      held.map((a) => a.name),
    )
    const bytes = new Blob([content]).size
    const over = attachmentOverLimit({ bytes }, 'sent', 'none', bounds)
    if (over) {
      setAttachError(overLimitText(name, over))
      return
    }
    const a: ComposerAttachment = {
      id: `att-${(attachSeq += 1)}`,
      name,
      kind: 'text',
      mediaType: 'text/plain',
      text: content,
      bytes,
      note: kind === 'dictation' ? L.dictatedText(content.length) : L.pastedText(content.length),
    }
    if (messageOverLimit(held, a, bounds) === 'bytes') {
      setAttachError(L.messageTooLarge(name, Math.round(bounds.maxTotalBytes / 1024 / 1024)))
      return
    }
    setAttachError(undefined)
    if (of === undefined) setPending((cur) => [...cur, a])
    else changeBox(of, (box) => ({ ...box, items: [...box.items, a] }))
    // The box did not change: a screen reader hears where the text went.
    setAnnounced(
      kind === 'dictation' ? L.dictatedAsFile(content.length) : L.pastedAsFile(content.length),
    )
  }
  /**
   * Text arriving at the caret (`sep` goes before it): true = it fits, let it in; false = it was
   * taken care of - attached whole, refused in words, or (one character typed into a full box)
   * stopped - and must not be inserted. `at`: the box and its selection as the browser has them
   * (an edit of the box itself); without it, the end of the box as the composer has it (a
   * dictation, a draft). `of`: a dictation's chat, left since - its box, not the shown one.
   */
  const takeLongText = (
    inserted: string,
    sep: string,
    kind: 'pasted' | 'dictation',
    at?: { value: string; start: number; end: number },
    of?: string,
  ): boolean => {
    const current = at?.value ?? (of === undefined ? textRef.current : drafts.of(of).text)
    const route = longTextRoute({
      current,
      start: at?.start ?? current.length,
      end: at?.end ?? current.length,
      inserted: sep + inserted,
      max: inputMax,
      attachments: attachments !== false,
      fromBox: at !== undefined,
    })
    if (route === 'insert') return true
    if (route === 'attach') addLongText(inserted, kind, of)
    else if (route === 'refuse') setAttachError(L.longTextRefused(inputMax as number))
    return false
  }
  const takeLongTextRef = useRef(takeLongText)
  takeLongTextRef.current = takeLongText
  const editOf = (el: HTMLTextAreaElement) => ({
    value: el.value,
    start: el.selectionStart ?? el.value.length,
    end: el.selectionEnd ?? el.value.length,
  })

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = attachments === false ? [] : Array.from(e.clipboardData?.files ?? [])
    if (pasted.length === 0) {
      // Plain text: the textarea takes it when it fits; else it becomes an attachment, whole.
      const plain = e.clipboardData?.getData('text/plain') ?? ''
      if (!plain || takeLongText(plain, '', 'pasted', editOf(e.currentTarget))) return
      e.preventDefault()
      return
    }
    e.preventDefault()
    void addFiles(pasted)
  }

  /**
   * The box's limit, decided BEFORE the browser inserts - for every insertion it lets us cancel:
   * typing (one character into a full box stops), a paste or a drop without a `paste` event, a
   * keyboard's clipboard chip or suggested word and the phone's own dictation (`insertText`), a
   * kill-ring yank, a line break. A spelling fix (`insertReplacementText`: what it replaces is
   * not the selection), an IME's composition and anything not cancellable are judged after it,
   * by `onChange` / the composition's end (`overflowOf`). No `maxLength`: it cuts silently.
   */
  useEffect(() => {
    const el = inputRef.current
    if (!el || inputMax === undefined) return
    const ROUTED = new Set([
      'insertText',
      'insertFromPaste',
      'insertFromPasteAsQuotation',
      'insertFromDrop',
      'insertFromYank',
      'insertLineBreak',
      'insertParagraph',
    ])
    const onBeforeInput = (ev: Event) => {
      const e = ev as InputEvent
      if (!e.cancelable || e.isComposing || !ROUTED.has(e.inputType)) return
      const inserted =
        e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph'
          ? '\n'
          : (e.data ?? e.dataTransfer?.getData('text/plain') ?? '')
      if (!inserted || takeLongTextRef.current(inserted, '', 'pasted', editOf(el))) return
      e.preventDefault()
    }
    el.addEventListener('beforeinput', onBeforeInput)
    return () => el.removeEventListener('beforeinput', onBeforeInput)
  }, [inputMax])

  /**
   * What reached the box past `beforeinput` and took it over the limit is taken back out, whole:
   * the box goes back to `prev`, and the inserted part (`overflowOf`) is attached - or, one
   * character, dropped (typing stops). False: the edit stands.
   */
  const takeBackOverflow = (prev: string, next: string): boolean => {
    if (inputMax === undefined) return false
    const over = overflowOf(prev, next, inputMax)
    if (!over) return false
    if (!isOneCharacter(over.inserted)) {
      if (attachments !== false) addLongText(over.inserted, 'pasted')
      else setAttachError(L.longTextRefused(inputMax))
    }
    return true
  }
  // The value last taken back: an `input` that brings it again (Firefox's after the end of a
  // composition) is the same edit, not a second one.
  const takenBackRef = useRef<string | undefined>(undefined)
  const onBoxChange = (next: string) => {
    // A composition in progress is the IME's (taking text out of it breaks the IME): judged at
    // its end. Without a limit this is what it always was.
    if (inputMax === undefined || composingRef.current !== undefined) {
      put(next)
      return
    }
    // Not put: React gives the textarea back the value it had.
    if (next === takenBackRef.current) return
    if (takeBackOverflow(textRef.current, next)) {
      takenBackRef.current = next
      return
    }
    takenBackRef.current = undefined
    setAnnounced(undefined)
    put(next)
  }
  const onCompositionStart = () => {
    composingRef.current = textRef.current
  }
  const onCompositionEnd = (e: { currentTarget: HTMLTextAreaElement }) => {
    const before = composingRef.current
    composingRef.current = undefined
    if (before === undefined) return
    const next = e.currentTarget.value
    if (takeBackOverflow(before, next)) {
      takenBackRef.current = next
      put(before)
      return
    }
    setAnnounced(undefined)
    if (next !== textRef.current) put(next)
  }

  // Drag & drop onto the drop zone (the composer, a panel, or the window).
  const addFilesRef = useRef(addFiles)
  addFilesRef.current = addFiles
  useEffect(() => {
    if (attachments === false) return
    const target: EventTarget | null | undefined =
      dropZone === 'window'
        ? globalThis.window
        : dropZone === 'self'
          ? rootRef.current
          : dropZone.current
    if (!target) return
    let depth = 0
    const hasFiles = (e: Event) =>
      Array.from((e as globalThis.DragEvent).dataTransfer?.types ?? []).includes('Files')
    const onEnter = (e: Event) => {
      if (!hasFiles(e)) return
      depth += 1
      if (target === globalThis.window) setDropRect({ inset: 0 })
      else {
        const r = (target as HTMLElement).getBoundingClientRect()
        setDropRect({ left: r.left, top: r.top, width: r.width, height: r.height })
      }
      setDragging(true)
    }
    const onOver = (e: Event) => {
      if (hasFiles(e)) e.preventDefault() // allow the drop
    }
    const onLeave = () => {
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const onDropFiles = (e: Event) => {
      const dropped = (e as globalThis.DragEvent).dataTransfer?.files
      depth = 0
      setDragging(false)
      if (!dropped?.length) return
      e.preventDefault()
      void addFilesRef.current(Array.from(dropped))
    }
    const doc = globalThis.document
    let pointerInside = false
    const onPointer = (e: Event) => {
      // Inside, also from inside a shadow root (the document sees the host as the target).
      pointerInside =
        target !== globalThis.window &&
        e.target instanceof Node &&
        isEventInside(e, target as HTMLElement)
    }
    // Ctrl+V of files outside the textarea (which has its own handler and has
    // already taken the event by the time it gets here): anywhere inside the
    // drop zone (with nothing focused: when the zone is the window, or the last
    // click was inside it). A
    // paste into another field is that field's, and text is never touched.
    const onPasteFiles = (e: Event) => {
      if (e.defaultPrevented) return
      const pasted = (e as globalThis.ClipboardEvent).clipboardData?.files
      if (!pasted?.length) return
      // Where it really landed: inside a shadow root the document sees the host as the target.
      const deep = eventTargetOf(e)
      const at = deep instanceof Element ? deep : null
      if (at?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))
        return
      if (target !== globalThis.window) {
        const zone = target as HTMLElement
        // Nothing focusable was clicked (the transcript, say): the event lands on
        // the body, and the last click says whether the user is in this zone.
        const unfocused = !at || at === doc?.body || at === doc?.documentElement
        if (unfocused ? !pointerInside : !composedContains(zone, at)) return
      }
      e.preventDefault()
      void addFilesRef.current(Array.from(pasted))
    }
    target.addEventListener('dragenter', onEnter)
    target.addEventListener('dragover', onOver)
    target.addEventListener('dragleave', onLeave)
    target.addEventListener('drop', onDropFiles)
    doc?.addEventListener('paste', onPasteFiles)
    doc?.addEventListener('pointerdown', onPointer, true)
    return () => {
      target.removeEventListener('dragenter', onEnter)
      target.removeEventListener('dragover', onOver)
      target.removeEventListener('dragleave', onLeave)
      target.removeEventListener('drop', onDropFiles)
      doc?.removeEventListener('paste', onPasteFiles)
      doc?.removeEventListener('pointerdown', onPointer, true)
    }
  }, [attachments, dropZone])

  // ── submit ──────────────────────────────────────────────────────────────────
  const submit = () => {
    if (saving) return
    const raw = text.trim()
    // "/voice" opens a view and sends nothing: at once, inside this tap or Enter, also while the
    // agent works or files are read - later, the microphone could not be opened from here.
    if (builtinCommands && offersVoice && parseSlash(raw)?.name === 'voice') {
      put('')
      startVoice(inputRef.current)
      return
    }
    // While the agent works, text is said TO it; everything else waits for the next message.
    const intent = steerIntent({ raw, busy, steering, hasAttachments: pending.length > 0 })
    if (intent === 'steer') {
      // If the run ended a moment ago `send` refuses: the text stays, nothing is lost.
      const steerContext = shareContext ? (withoutAskOnSend(collector?.preview()) ?? false) : false
      const said = following ? steerTo(raw) : agent.send(raw, { context: steerContext })
      if (said) {
        setText('')
        setShareContext(true)
        setContextOpen(false)
      }
      return
    }
    if (intent === 'attachments') {
      setAttachError(L.noAttachmentsWhileBusy)
      return
    }
    if (intent === 'ignore') return
    if (readingRef.current > 0) {
      // Made once the files being read are chips (the effect below), with what they added.
      setSendAfterReading(pressed())
      return
    }
    const now = notReadyIntent({
      status: agent.status,
      ready: agent.isReady,
      disabled,
      hasContent: raw.length > 0 || pending.length > 0,
    })
    if (now === 'ignore') return
    if (now === 'wait' || (now === 'send' && opening)) {
      // The text and the chips stay, and stay editable: a change takes the press back.
      if (waiting === undefined)
        setWaiting({ ...pressed(), n: ++noteSeqRef.current, files: idsOf(pending) })
      setNotSent(undefined)
      return
    }
    if (now === 'refuse') {
      setWaiting(undefined)
      setNotSent({
        n: ++noteSeqRef.current,
        text: notSentText(notReadyReason({ status: agent.status, disabled })),
      })
      return
    }
    setWaiting(undefined)
    setNotSent(undefined)
    const parsed = parseSlash(raw)
    if (parsed) {
      const cmd = allCommands.find((c) => c.name === parsed.name)
      const does = commandSubmitIntent({
        command: cmd,
        args: parsed.args,
        hasAttachments: pending.length > 0,
      })
      if (!cmd || does === 'unknown') return
      if (does === 'needs-text') {
        // The box keeps "/name", the caret after it, and the words say what to type there.
        if (!parsed.args && !/\s$/.test(text)) put(`/${cmd.name} `)
        setNeedsText({
          n: ++noteSeqRef.current,
          text: commandNeedsTextNotice(cmd, L),
          command: cmd,
        })
        inputRef.current?.focus()
        return
      }
      setNeedsText(undefined)
      if (does === 'run') {
        if (compactRefused(cmd)) return
        runCommand(cmd, parsed.args)
        return
      }
      void send(cmd.transform ? cmd.transform(parsed.args) : parsed.args, raw)
      return
    }
    setNeedsText(undefined)
    if (!raw && pending.length === 0) return
    void send(raw, raw)
  }

  useEffect(() => {
    if (sendAfterReading === undefined) return
    const taken = takenBack(sendAfterReading)
    if (!taken && reading > 0) return
    setSendAfterReading(undefined)
    // `submit` of THIS render: the chips the reads added are in `pending` now.
    if (!taken) submit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendAfterReading, reading, agent.sessionId, text, chatOpening])

  // A message on its way: the box is already empty, the run not yet begun.
  const [handing, setHanding] = useState(0)
  const send = async (goal: string, shown: string) => {
    setHanding((n) => n + 1)
    try {
      await handOver(goal, shown)
    } finally {
      setHanding((n) => n - 1)
    }
  }
  const handOver = async (goal: string, shown: string) => {
    // Asked before anything is cleared or written: no run may start, so all stays as it is.
    const why = agent.runRefusal?.()
    if (why) return refuse(why)
    const chat = drafts.chat()
    // Another chat was opened while this message was made ready: nothing of it goes to that one.
    const left = () => chat !== undefined && agent.getSnapshot().sessionId !== chat
    if (stt.listening) stt.stop()
    const items = pending
    // The files written for this message: deleted again should it not go after all, so that
    // sending it again does not write them twice.
    const made: string[] = []
    const unwrite = () => {
      for (const a of items) if (a.path !== undefined && made.includes(a.path)) delete a.path
      for (const path of made.splice(0)) void vfs!.delete(path).catch(() => {})
    }
    // A copy of each attachment in the workspace, so the agent's fs_* tools can reach it - each a
    // NEW file, never over another. Written BEFORE the message goes: when a write fails nothing
    // goes and everything stays here (the text, the chips), said in words - a text attachment
    // must not reach the model whole, nor lose its file.
    if (vfs && items.some((a) => a.dataUrl !== undefined || a.text !== undefined)) {
      const sentText = textRef.current
      setSaving(true)
      let result: Awaited<ReturnType<typeof saveAttachments>>
      try {
        result = await saveAttachments(vfs, items, made)
      } catch {
        result = { saved: false, failed: items.map((a) => a.name) }
      } finally {
        setSaving(false)
      }
      if (!result.saved) {
        const said = L.attachmentSaveFailed(result.failed.join(', '))
        saveErrorRef.current = said
        setAttachError(said)
        return
      }
      // (It is in its chat's box still.)
      if (left()) return unwrite()
      // A refusal of an earlier try is over.
      setAttachError((e) => (e !== undefined && e === saveErrorRef.current ? undefined : e))
      // What came while the files were written (a dictation's last words) stays in the box.
      const now = textRef.current
      put(
        now === sentText ? '' : now.startsWith(sentText) ? now.slice(sentText.length).trim() : now,
      )
      setPending((cur) => cur.filter((a) => !items.includes(a)))
    } else {
      put('')
      setPending([])
    }
    setAnnounced(undefined)
    const toModel = (a: ComposerAttachment): RunFile => ({
      data: a.dataUrl as string,
      mediaType: a.mediaType,
      name: a.name,
    })
    const shownAttachments: ChatAttachment[] = items.map((a) => ({
      name: a.name,
      mediaType: a.mediaType,
      size: a.bytes,
      ...(a.kind === 'image' && a.dataUrl ? { dataUrl: a.dataUrl } : {}),
      ...(a.path ? { path: a.path } : {}),
      ...(a.durationMs !== undefined ? { durationMs: a.durationMs } : {}),
    }))
    const full = withAttachments(
      goal || L.seeAttachments,
      items,
      excerptChars !== undefined
        ? { excerptChars, ...(readTool !== undefined ? { readTool } : {}) }
        : {},
    )
    // The transcript shows the attachments as chips / thumbnails / players, not in the text; a
    // message of attachments only is them alone, with no text (`label: ''`).
    const label = shown
    // Read now - the location may ask the browser (its own prompt). Not shared: `false`, so the
    // agent does not read it either.
    const sharing = shareContext
    setShareContext(true)
    setContextOpen(false)
    const context =
      sharing && collector ? ((await collector.collect({ ask: true })) ?? false) : false
    // The box was emptied: a message that does not go after all is put back into its chat's.
    const giveBack = () => {
      unwrite()
      changeBox(chat, (box) => ({
        text: box.text && shown ? `${shown}\n${box.text}` : shown || box.text,
        items: [...items, ...box.items],
      }))
    }
    if (left()) return giveBack()
    void agent.run(full, {
      onRefused: (late) => {
        giveBack()
        refuse(late)
      },
      context,
      ...(full !== label ? { label } : {}),
      images: items.filter((a) => a.kind === 'image' && a.dataUrl).map(toModel),
      files: items.filter((a) => (a.kind === 'pdf' || a.kind === 'file') && a.dataUrl).map(toModel),
      attachments: shownAttachments,
    })
  }

  // The remembered send: made (by the same path as Enter) once the agent is ready, or ended - in
  // words - when it cannot be any more. The text stays in the box either way.
  useEffect(() => {
    if (waiting === undefined) return
    if (takenBack(waiting) || waiting.files !== idsOf(pending)) {
      setWaiting(undefined)
      return
    }
    if (opening) return
    if (waiting.chat === null) {
      setWaiting({ ...waiting, chat: agent.sessionId })
      return
    }
    const step = waitingSendStep({ status: agent.status, ready: agent.isReady, disabled })
    if (step === 'wait') return
    setWaiting(undefined)
    if (step === 'send') {
      submit()
      return
    }
    setNotSent({
      n: ++noteSeqRef.current,
      text:
        step === 'failed' ? L.notSentFailed : notSentText(disabled ? 'disabled' : 'unavailable'),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, agent.status, agent.isReady, disabled, agent.sessionId, text, pending, chatOpening])

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (paletteOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActive((i) => (i + 1) % palette.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActive((i) => (i - 1 + palette.length) % palette.length)
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && matches.length > 0)) {
        e.preventDefault()
        pick(palette[active] ?? palette[0])
        return
      }
      if (e.key === 'Escape') {
        setMenu(undefined)
        setText('')
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }

  // ── notices ────────────────────────────────────────────────────────────────
  const notices = showNotices
    ? [
        ...noticesOf(agent, L.notices),
        ...(attachError
          ? [{ id: `attach:${attachError}`, tone: 'warn' as const, text: attachError }]
          : []),
        ...(stt.error
          ? [
              {
                id: `stt:${stt.error}:${stt.errorMessage ?? ''}`,
                tone: 'warn' as const,
                text: micProblemText(stt.error, stt.errorMessage, L),
              },
            ]
          : []),
        ...(recorder.error
          ? [
              {
                id: `rec:${recorder.error}`,
                tone: 'warn' as const,
                text: micProblemText(recorder.error, undefined, L),
              },
            ]
          : []),
        ...(voiceNote
          ? [{ id: `voice:${voiceNote}`, tone: 'info' as const, text: voiceNote }]
          : []),
        ...(waiting !== undefined
          ? [
              {
                id: `wait:${waiting.n}`,
                tone: 'info' as const,
                text: L.sendWhenReady,
                dismissLabel: L.cancelSendWhenReady,
              },
            ]
          : []),
        ...(notSent
          ? [{ id: `notsent:${notSent.n}`, tone: 'warn' as const, text: notSent.text }]
          : []),
        ...(needsText
          ? [
              {
                id: `needs:${needsText.n}`,
                tone: 'info' as const,
                text: needsText.text,
                // A command's examples: each one click into the box - editable, not sent.
                actions: (needsText.command.examples ?? [])
                  .filter((x) => x.trim())
                  .map((example, i) => ({
                    key: `example:${i}`,
                    label: L.commandUseExample(commandExampleTitle(example)),
                    title: example.trim(),
                    onClick: () => {
                      put(commandWithExample(needsText.command, example))
                      setNeedsText(undefined)
                      inputRef.current?.focus()
                    },
                  })),
              },
            ]
          : []),
      ].filter((n) => !dismissed.has(n.id))
    : []

  const runningAgents = agent.subagents.filter((s) => s.status === 'running')
  const thinkingOptions = thinking?.options ?? DEFAULT_THINKING
  const thinkingLabel = thinking
    ? (thinkingOptions.find((o) => o.id === thinking.value)?.label ?? thinking.value)
    : undefined
  // The model chip keeps its name. When it would be cut, the rest of the toolbar gives way, a
  // step at a time, before the browser paints: its `shortLabel`, then the words beside it (as on
  // a narrow bar), then the run's clock, then the commands button (typing "/" opens its list).
  // Measured again whenever the width or the words change.
  const [squeeze, setSqueeze] = useState(0)
  useLayoutEffect(
    () => setSqueeze(0),
    [
      barWidth,
      model?.label,
      model?.shortLabel,
      thinkingLabel,
      MODE_CHIP[agent.approvalMode].label,
      L.agents(runningAgents.length),
      busy,
      elapsed === undefined,
      voiceEntry?.place,
    ],
  )
  // The last step, for a button of a conversation in the toolbar: it moves into Send's place, so
  // that the model's name is cut no more than without it.
  const lastSqueeze = voiceEntry?.place === 'toolbar' ? 5 : 4
  useLayoutEffect(() => {
    const el = chipLabelRef.current
    if (!el || squeeze >= lastSqueeze || el.scrollWidth <= el.clientWidth + 1) return
    setSqueeze(squeeze === 0 && !model?.shortLabel ? 2 : squeeze + 1)
  })
  const chipShort = squeeze >= 1
  const tight = compactBar || squeeze >= 2
  // While the agent starts, a send is accepted (and remembered): the button takes the click.
  const canSend =
    (ready || starting) && !recordingOn && !saving && (text.trim().length > 0 || pending.length > 0)
  const counterShown =
    inputMax !== undefined && showInputCounter && inputCounterShown(text.length, inputMax)
  const canSteer = busy && steering && text.trim().length > 0
  // In Send's place: while there is nothing to send and nothing on its way.
  const voiceInSend = voiceEntry !== undefined && (voiceEntry.place === 'send' || squeeze >= 5)
  const talks =
    voiceInSend &&
    !busy &&
    !text.trim() &&
    pending.length === 0 &&
    reading === 0 &&
    !saving &&
    handing === 0 &&
    waiting === undefined &&
    !recordingOn &&
    !stt.listening &&
    !stt.finishing
  const voiceOff = voiceEntry?.disabled || disabled
  const sendRef = useRef<HTMLButtonElement>(null)
  const voiceButtonRef = useRef<HTMLButtonElement>(null)
  // The spot changes under a person's finger (a run that ends by itself takes Stop away), and a
  // tap meant for Stop or Send must never open the microphone. `meant`: something a press may be
  // meant for was there since it was last the conversation's; `since`: when it became that again;
  // `pressedAt`: when the press now under way began.
  const spot = useRef({ meant: false, since: -Infinity })
  const pressedAt = useRef<number | undefined>(undefined)
  useIsoLayoutEffect(() => {
    // `busy` and `canSend` too: a conversation under way offers no button, but Stop is there.
    // And with no way in at all, a conversation's bar stood here.
    if (!talks) spot.current.meant ||= voiceInSend || busy || canSend || !voiceEntry
    else if (spot.current.meant) spot.current = { meant: false, since: performance.now() }
  })
  /** When the press behind this click began: now, for a click with none (a screen reader's). */
  const pressStart = (): number => {
    const at = pressedAt.current ?? performance.now()
    pressedAt.current = undefined
    return at
  }
  const pressDown = () => {
    pressedAt.current = performance.now()
  }
  const keyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    if (!e.repeat) pressDown()
    // A key held down presses over and over: none of that is a new press of the person's.
    else if (talks) e.preventDefault()
  }
  useLayoutEffect(() => {
    const ref = voiceEntry?.buttonRef
    if (!ref) return
    ref.current = !voiceInSend
      ? voiceButtonRef.current
      : talks
        ? sendRef.current
        : // Never Send: a second Enter there would send what is in the box.
          (rootRef.current?.querySelector<HTMLElement>('.awr-toolbar > button:not(.awr-sendbtn)') ??
          null)
  })
  // A spinner only while a send of the person's waits for the agent: the agent merely starting (a
  // cold first load builds for seconds) is no message on its way - a spinner in the Send button
  // then read as one being sent.
  const sendIcon = waiting !== undefined ? <SpinnerIcon size={16} /> : <SendIcon size={16} />
  // Chats being answered in this tab, the one on screen included.
  const answeringCount =
    Object.values(agent.chats ?? {}).filter((a) => a === 'working' || a === 'waiting').length +
    (busy && !agent.remote?.running ? 1 : 0)
  const refusalCard = refusal && (
    <RunRefusalNotice
      refusal={refusal}
      answering={answering}
      onOpenChat={onOpenChat}
      onDismiss={() => setRefused(undefined)}
      labels={L}
    />
  )
  const refusalNotice =
    refusal && showRunRefusal
      ? renderRunRefusal
        ? renderRunRefusal(refusal, refusalCard)
        : refusalCard
      : undefined
  const queuedStrip =
    showQueued && (agent.queued.length > 0 || agent.undelivered.length > 0) ? (
      <div className="awr-queued">
        {agent.queued.map((q) => (
          <div key={q.id} className="awr-queued__item" role="status">
            <ClockIcon size={13} className="awr-queued__icon" />
            <span className="awr-queued__text" dir="auto" title={q.text}>
              {q.text}
            </span>
            {q.origin === 'another-tab' && (
              <span className="awr-queued__origin">{L.fromAnotherTab}</span>
            )}
            <span className="awr-queued__state">
              {q.sentTo
                ? L.queuedForOtherTab
                : q.session
                  ? L.queuedForSession(q.session)
                  : L.queuedWaiting}
            </span>
          </div>
        ))}
        {agent.undelivered.length > 0 && (
          <div className="awr-queued__item awr-queued__item--undelivered" role="status">
            <AlertIcon size={13} className="awr-queued__icon" />
            <span className="awr-queued__text" title={agent.undelivered.join('\n\n')}>
              {L.undelivered(agent.undelivered.length)}: {agent.undelivered.join(' · ')}
            </span>
            <button
              type="button"
              className="awr-linkbtn"
              onClick={() => {
                const why = agent.runRefusal?.()
                if (why) refuse(why)
                else agent.sendUndelivered()
              }}
            >
              {L.sendUndelivered}
            </button>
            <button type="button" className="awr-linkbtn" onClick={agent.discardUndelivered}>
              {L.discardUndelivered}
            </button>
          </div>
        )}
      </div>
    ) : null

  return (
    <div
      className={[
        'awr-composer2',
        dragging ? 'is-dragging' : '',
        tight ? 'awr-composer2--compact' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      ref={rootRef}
      // There while files are read and not chips yet: a host that loads the page again looks here.
      data-reading={reading > 0 ? '' : undefined}
    >
      {dragging && (
        <div className="awr-dropnote" style={dropRect} aria-hidden="true">
          {L.dropHint}
        </div>
      )}
      {queuedStrip}
      {(notices.length > 0 || refusalNotice) && (
        <div className="awr-notices">
          {refusalNotice}
          {notices.map((n) => (
            <div key={n.id} className={`awr-notice awr-notice--${n.tone}`} role="status">
              <span>
                {n.text}
                {'actions' in n && n.actions && n.actions.length > 0 && (
                  <span className="awr-notice__actions">
                    {n.actions.map((a) => (
                      <button
                        key={a.key}
                        type="button"
                        className="awr-linkbtn awr-notice__action"
                        title={a.title}
                        onClick={a.onClick}
                      >
                        {a.label}
                      </button>
                    ))}
                  </span>
                )}
              </span>
              <button
                type="button"
                className="awr-iconbtn"
                aria-label={('dismissLabel' in n && n.dismissLabel) || L.dismiss}
                onClick={() => {
                  setDismissed((d) => new Set(d).add(n.id))
                  // Dismissing the remembered send cancels it; the text stays in the box.
                  if (n.id.startsWith('wait:')) setWaiting(undefined)
                  if (n.id.startsWith('notsent:')) setNotSent(undefined)
                  if (n.id.startsWith('needs:')) setNeedsText(undefined)
                  if (n.id.startsWith('attach:')) setAttachError(undefined)
                  if (n.id.startsWith('rec:')) recorder.clear()
                  if (n.id.startsWith('voice:')) setVoiceNote(undefined)
                }}
              >
                <XIcon size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      {paletteOpen && (
        <ul
          className="awr-menu awr-menu--commands"
          style={commandsStyle}
          role="listbox"
          aria-label={L.commands}
        >
          {palette.map((c, i) => (
            <li key={`${c.group}:${c.name}`}>
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                className={`awr-menu__item${i === active ? ' is-active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(c)}
              >
                <code>/{c.name}</code>
                <span className="awr-menu__desc">{c.description}</span>
                {c.group && <span className="awr-menu__group">{c.group}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}

      {pending.length > 0 && (
        <div className="awr-files">
          {pending.map((a) => {
            const remove = () => setPending((cur) => cur.filter((x) => x.id !== a.id))
            if (renderAttachment) return <span key={a.id}>{renderAttachment(a, remove)}</span>
            return (
              <span
                key={a.id}
                className="awr-chip awr-file"
                title={
                  a.kind === 'text' && a.text !== undefined && !a.converted && a.note
                    ? `${a.note}\n\n${chipPreview(a.text)}`
                    : (a.note ?? a.mediaType)
                }
              >
                {a.kind === 'image' && a.dataUrl ? (
                  <img className="awr-file__thumb" src={a.dataUrl} alt={a.name} />
                ) : a.mediaType.startsWith('audio/') ? (
                  <WaveIcon size={14} />
                ) : (
                  <FileIcon size={14} />
                )}
                {a.note ? (
                  <span className="awr-file__text">
                    <span className="awr-file__name">{a.name}</span>
                    <span className="awr-file__note">{a.note}</span>
                  </span>
                ) : (
                  <span className="awr-file__name">{a.name}</span>
                )}
                <button
                  type="button"
                  className="awr-iconbtn"
                  aria-label={L.remove(a.name)}
                  onClick={remove}
                >
                  <XIcon size={12} />
                </button>
              </span>
            )
          })}
        </div>
      )}

      {showVoice && recordingOn && (
        <div className="awr-recording" role="status" aria-live="polite">
          <span className="awr-recording__dot" aria-hidden="true" />
          <span className="awr-recording__time">
            {L.recording(formatClock(recorder.elapsedMs))}
          </span>
          <button
            type="button"
            className="awr-iconbtn"
            aria-label={L.recordingCancel}
            title={L.recordingCancel}
            onClick={recorder.cancel}
          >
            <XIcon size={16} />
          </button>
          <button
            type="button"
            className="awr-iconbtn awr-recording__done"
            aria-label={L.recordingDone}
            title={L.recordingDone}
            onClick={() => void finishRecording()}
            disabled={recorder.state !== 'recording'}
          >
            <CheckIcon size={16} />
          </button>
        </div>
      )}

      {contextRows.length > 0 && (
        <div className={`awr-pagectx${shareContext ? '' : ' is-off'}`}>
          <button
            type="button"
            className="awr-chip awr-pagectx__chip"
            aria-expanded={contextOpen}
            aria-controls={contextChipId}
            onClick={() => {
              setContextOpen((o) => !o)
              setContextTick((n) => n + 1)
            }}
          >
            {shareContext
              ? `${L.pageContextSharing}: ${contextRows.map((r) => r.key).join(', ')}`
              : L.pageContextNotSharing}
          </button>
          {contextOpen && (
            <div className="awr-pagectx__details" id={contextChipId}>
              <dl className="awr-pagectx__list">
                {contextRows.map((r) => (
                  <Fragment key={r.key}>
                    <dt>{r.key}</dt>
                    <dd>{r.value}</dd>
                  </Fragment>
                ))}
              </dl>
              <label className="awr-pagectx__off">
                <input
                  type="checkbox"
                  checked={!shareContext}
                  onChange={(e) => setShareContext(!e.target.checked)}
                />{' '}
                {L.pageContextDontShare}
              </label>
            </div>
          )}
        </div>
      )}

      <div className="awr-composer2__inputrow">
        <textarea
          ref={inputRef}
          className="awr-composer2__input"
          value={text}
          // Its own text's direction once there is some; the page's while it is empty.
          dir={text ? 'auto' : undefined}
          onChange={(e) => onBoxChange(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          {...(inputMax !== undefined ? { onCompositionStart, onCompositionEnd } : {})}
          placeholder={
            stt.finishing
              ? L.transcribing
              : stt.listening
                ? L.listening
                : busy && steering
                  ? L.placeholderBusy
                  : (placeholder ?? (attachments === false ? L.placeholderTextOnly : L.placeholder))
          }
          disabled={disabled}
          // The attachments are being written: what is in the box is what goes.
          {...(saving ? { readOnly: true, 'aria-busy': true } : {})}
          rows={2}
          aria-label={L.message}
          // No `maxLength`: the browser's cuts silently (a keyboard's chip, an IME, Safari's
          // graphemes) - the limit is the composer's own (`beforeinput`, `onBoxChange`).
          {...(counterShown ? { 'aria-describedby': counterId } : {})}
        />
        {showMic && (
          <span className={`awr-micbox${micOn ? ' is-on' : ''}${stt.finishing ? ' is-busy' : ''}`}>
            {/* The screen reader hears the button's name; the clock is for the eye. */}
            {micOn && <DictationClock />}
            {/* Not a toggle (no `aria-pressed`): its name says what it is doing and what a tap
                does - Dictate / Listening, tap to finish / Transcribing -, and the APG's rule is
                that a toggle's name never changes (a name that changes means no `aria-pressed`).
                It also has three states, which a pressed / not pressed toggle cannot say. */}
            <button
              type="button"
              className={`awr-iconbtn awr-mic${micOn ? ' is-on' : ''}${stt.finishing ? ' is-busy' : ''}`}
              aria-label={stt.finishing ? L.transcribing : micOn ? L.micListening : L.dictate}
              aria-busy={stt.finishing || undefined}
              title={micOn ? L.stopDictation : stt.finishing ? L.transcribing : L.dictateTitle}
              onClick={() => {
                dictatedIn.current = undefined
                stt.toggle()
              }}
              disabled={disabled || recordingOn || stt.finishing}
            >
              {/* Listening, a tap stops it: the stop square, as on the recorder of a phone. */}
              {stt.finishing ? (
                <SpinnerIcon size={18} />
              ) : micOn ? (
                <StopIcon size={16} />
              ) : (
                <MicIcon size={18} />
              )}
            </button>
          </span>
        )}
      </div>
      {inputMax !== undefined && (
        <>
          {counterShown && (
            <div
              id={counterId}
              className={`awr-composer2__count${text.length >= inputMax ? ' is-full' : ''}`}
              title={L.inputLimit(inputMax)}
            >
              {L.inputCount(text.length, inputMax)}
            </div>
          )}
          {/* Polite: where a long text went (the box did not change), or that the box is full -
              never every keystroke. */}
          <span className="awr-composer2__sr" role="status" aria-live="polite">
            {announced ? (
              <span key={announced.n}>{announced.text}</span>
            ) : showInputCounter && text.length >= inputMax ? (
              attachments === false ? (
                L.inputLimitFull(inputMax)
              ) : (
                L.inputLimitReached(inputMax)
              )
            ) : (
              ''
            )}
          </span>
        </>
      )}
      {stt.listening && stt.interim && <div className="awr-composer2__interim">{stt.interim}</div>}
      {stt.finishing && (
        <div className="awr-composer2__interim" role="status">
          {L.transcribing}
        </div>
      )}

      <div className={squeeze >= 4 ? 'awr-toolbar awr-toolbar--tight' : 'awr-toolbar'}>
        {attachments !== false && (
          <>
            <button
              type="button"
              className="awr-iconbtn"
              aria-label={L.attach}
              title={L.attachTitle}
              onClick={() => fileRef.current?.click()}
              disabled={disabled}
            >
              <PlusIcon size={18} />
            </button>
            {showVoice && (
              <button
                type="button"
                className={`awr-iconbtn awr-voicebtn${recordingOn ? ' is-on' : ''}`}
                aria-label={L.recordVoiceMessage}
                title={L.recordVoiceMessage}
                aria-pressed={recordingOn}
                onClick={() => {
                  setVoiceNote(undefined)
                  recordedIn.current = drafts.chat()
                  void recorder.start()
                }}
                disabled={disabled || recordingOn || stt.listening}
              >
                <WaveIcon size={18} />
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              accept={attachCfg.accept}
              onChange={(e) => void addFiles(Array.from(e.target.files ?? []))}
            />
          </>
        )}
        {voiceEntry?.place === 'toolbar' && !voiceInSend && (
          <button
            type="button"
            ref={voiceButtonRef}
            className="awr-iconbtn awr-voiceentry"
            aria-label={voiceEntry.label}
            title={voiceEntry.label}
            aria-haspopup={voiceEntry.opensDialog ? 'dialog' : undefined}
            disabled={voiceOff}
            onClick={(e) => voiceEntry.onStart(e.currentTarget)}
          >
            <voiceEntry.icon size={18} />
          </button>
        )}
        {/* The tightest bar gives up the commands button: typing "/" opens the same list. */}
        {showCommands && allCommands.length > 0 && squeeze < 4 && (
          <button
            type="button"
            className={`awr-iconbtn${menu === 'commands' ? ' is-on' : ''}`}
            aria-label={L.commands}
            title={L.commandsTitle}
            onClick={() => setMenu(menu === 'commands' ? undefined : 'commands')}
          >
            <SlashIcon size={18} />
          </button>
        )}
        {toolbarExtra}
        {/* On a narrow bar (a phone) the last run's time gives way when idle - each answer
            shows its own - so the model chip keeps its words; the running clock stays. */}
        {showTimer && elapsed !== undefined && (busy || !tight) && squeeze < 3 && (
          <span className="awr-tchip" title={busy ? L.timerRunning : L.timerLast}>
            <ClockIcon size={14} /> {formatElapsed(elapsed)}
          </span>
        )}
        {/* On a narrow bar (a phone) the chip shows once the run has agents: there its room is the
            model chip's words, and an empty menu tells nothing. */}
        {showAgents && (!tight || agent.subagents.length > 0 || Boolean(agent.graph)) && (
          <span
            className="awr-popwrap awr-popwrap--agents"
            ref={agentsRef}
            // On the wrapper: the focus stays on the chip when it opens the list.
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || menu !== 'agents') return
              e.preventDefault()
              e.stopPropagation()
              setMenu(undefined)
            }}
          >
            <button
              type="button"
              className={`awr-tchip awr-tchip--btn awr-agents${runningAgents.length ? ' is-busy' : ''}${tight ? ' awr-agents--compact' : ''}`}
              title={L.agentsTitle}
              aria-label={`${L.agentsTitle}: ${L.agents(runningAgents.length)}`}
              aria-haspopup="dialog"
              aria-expanded={menu === 'agents'}
              onClick={() => setMenu(menu === 'agents' ? undefined : 'agents')}
            >
              {/* On a narrow bar (a phone) an idle chip is its icon alone: the model chip keeps
                  its words. While agents run: the pulsing dot and their count. */}
              {(!tight || runningAgents.length > 0) && (
                <span className="awr-agents__dot" aria-hidden="true" />
              )}
              <BotIcon size={14} />
              {tight ? (
                runningAgents.length > 0 && <span aria-hidden="true">{runningAgents.length}</span>
              ) : (
                <span aria-hidden="true"> {L.agents(runningAgents.length)}</span>
              )}
            </button>
            {menu === 'agents' && (
              <div
                className="awr-menu awr-menu--pop awr-agentsmenu"
                style={agentsStyle}
                role="dialog"
                aria-label={L.agentsTitle}
              >
                <p className="awr-agentsmenu__head">{L.agentsTitle}</p>
                {onOpenGraph && agent.graph && (
                  <button
                    type="button"
                    className="awr-agentsmenu__graph"
                    onClick={() => {
                      setMenu(undefined)
                      onOpenGraph()
                    }}
                  >
                    <BotIcon size={14} /> {L.graphOpen} ·{' '}
                    {L.graphVersion(
                      agent.graph.versions[agent.graph.versions.length - 1]?.version ?? 1,
                    )}
                  </button>
                )}
                {agent.subagents.length ? (
                  <SubagentTree
                    subagents={agent.subagents}
                    onStop={(id) => void agent.stopSubagent(id)}
                    {...(labelsOverride ? { labels: labelsOverride } : {})}
                  />
                ) : (
                  <p className="awr-agentsmenu__none">{L.agentsNone}</p>
                )}
              </div>
            )}
          </span>
        )}
        {(model || thinking) && (
          <span className="awr-popwrap awr-popwrap--model" ref={modelRef}>
            <button
              type="button"
              ref={modelChipRef}
              className="awr-tchip awr-tchip--btn"
              onClick={() => setMenu(menu === 'model' ? undefined : 'model')}
              onKeyDown={(e) => {
                if (menu !== 'model' && opensMenu(e.key)) {
                  e.preventDefault()
                  setMenu('model')
                }
              }}
              aria-haspopup="menu"
              aria-expanded={menu === 'model'}
              title={[model?.label, thinkingLabel].filter(Boolean).join(' · ')}
            >
              <span className="awr-tchip__label" ref={chipLabelRef}>
                {model ? (chipShort && model.shortLabel) || model.label : L.thinking}
              </span>
              {thinkingLabel && !tight && <span className="awr-tchip__sub">{thinkingLabel}</span>}
            </button>
            {menu === 'model' && (
              <div
                className="awr-menu awr-menu--pop"
                style={modelStyle}
                role="menu"
                ref={modelMenuRef}
                onKeyDown={modelMenuKeys}
              >
                {thinking && (
                  <>
                    <div className="awr-menu__head">{L.thinking}</div>
                    {thinkingOptions.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={thinking.value === o.id}
                        className={`awr-menu__item${thinking.value === o.id ? ' is-active' : ''}`}
                        onClick={() => {
                          thinking.onChange(o.id)
                          setMenu(undefined)
                        }}
                      >
                        {o.label}
                      </button>
                    ))}
                  </>
                )}
                {model?.options?.length ? (
                  <>
                    <div className="awr-menu__head">{L.model}</div>
                    {menuSections(model.options).map((run, i, runs) => {
                      const rows = run.options.map((o) => (
                        <button
                          key={o.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={model.value === o.id}
                          className={`awr-menu__item${model.value === o.id ? ' is-active' : ''}`}
                          onClick={() => {
                            model.onSelect?.(o.id)
                            setMenu(undefined)
                          }}
                        >
                          {o.label}
                          {o.group && <span className="awr-menu__group">{o.group}</span>}
                        </button>
                      ))
                      if (run.section)
                        return (
                          <div
                            key={`s${i}`}
                            role="group"
                            aria-label={run.section}
                            className="awr-menu__section"
                          >
                            <div
                              className="awr-menu__head awr-menu__sectionhead"
                              aria-hidden="true"
                            >
                              {run.section}
                            </div>
                            {rows}
                          </div>
                        )
                      // Rows without a section after a section: set apart by a rule.
                      return runs[i - 1]?.section ? (
                        <div key={`s${i}`} className="awr-menu__section awr-menu__section--plain">
                          {rows}
                        </div>
                      ) : (
                        <Fragment key={`s${i}`}>{rows}</Fragment>
                      )
                    })}
                  </>
                ) : null}
              </div>
            )}
          </span>
        )}

        <span className="awr-toolbar__spacer" />
        {toolbarEnd}

        {showApprovalMode && (
          <span className="awr-popwrap" ref={modeRef}>
            <button
              type="button"
              ref={modeChipRef}
              className={`awr-tchip awr-tchip--btn awr-mode awr-mode--${agent.approvalMode}`}
              title={MODE_CHIP[agent.approvalMode].hint}
              onClick={() => setMenu(menu === 'mode' ? undefined : 'mode')}
              onKeyDown={(e) => {
                if (menu !== 'mode' && opensMenu(e.key)) {
                  e.preventDefault()
                  setMenu('mode')
                }
              }}
              aria-haspopup="menu"
              aria-expanded={menu === 'mode'}
              aria-label={`${L.toolConsent}: ${MODE_CHIP[agent.approvalMode].label}`}
            >
              <ModeIcon mode={agent.approvalMode} />
              {!tight && ` ${MODE_CHIP[agent.approvalMode].label}`}
            </button>
            {menu === 'mode' && (
              <div
                className="awr-menu awr-menu--pop"
                style={modeStyle}
                role="menu"
                ref={modeMenuRef}
                onKeyDown={modeMenuKeys}
              >
                <div className="awr-menu__head">{L.toolConsent}</div>
                {MODES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="menuitemradio"
                    aria-checked={agent.approvalMode === m}
                    className={`awr-menu__item${agent.approvalMode === m ? ' is-active' : ''}`}
                    onClick={() => {
                      agent.setApprovalMode(m)
                      setMenu(undefined)
                    }}
                  >
                    <ModeIcon mode={m} /> {MODE_CHIP[m].label}
                    <span className="awr-menu__desc">{MODE_CHIP[m].hint}</span>
                  </button>
                ))}
              </div>
            )}
          </span>
        )}

        {showStopAll && agent.backgroundRuns && answeringCount > 1 && (
          <button
            type="button"
            className="awr-tchip awr-tchip--btn awr-stopall"
            onClick={agent.stopAll}
            aria-label={L.stopAll}
            title={L.stopAll}
          >
            <StopAllIcon size={14} />
            {!tight && ` ${L.stopAll}`}
          </button>
        )}
        {canSteer && (
          <button type="button" className="awr-sendbtn" onClick={submit} aria-label={L.steer}>
            <SendIcon size={16} />
          </button>
        )}
        {busy ? (
          <button
            type="button"
            className="awr-sendbtn awr-sendbtn--stop"
            onClick={() => {
              pressStart()
              stopIt()
            }}
            onPointerDown={pressDown}
            onKeyDown={keyDown}
            aria-label={L.stop}
          >
            <StopIcon size={16} />
          </button>
        ) : (
          // One element whatever it is now: the focus stays on it when its look changes.
          <button
            type="button"
            ref={sendRef}
            className={talks ? 'awr-sendbtn awr-voiceentry' : 'awr-sendbtn'}
            onClick={(e) => {
              const began = pressStart()
              if (!talks) submit()
              else if (began - spot.current.since >= VOICE_SETTLE_MS)
                voiceEntry!.onStart(e.currentTarget)
            }}
            onPointerDown={pressDown}
            onKeyDown={keyDown}
            // While files are read it stays on (a press sends once they are chips, as Enter
            // does): a button that was the conversation's must not lose the focus by going off.
            disabled={talks ? voiceOff : !canSend && !(voiceInSend && reading > 0)}
            aria-label={talks ? voiceEntry!.label : starting ? L.sendWhenReadyButton : L.send}
            title={talks ? voiceEntry!.label : undefined}
            aria-haspopup={talks && voiceEntry!.opensDialog ? 'dialog' : undefined}
          >
            {voiceInSend ? (
              // Both icons stay, one over the other: they cross-fade and nothing moves.
              <span className={talks ? 'awr-sendswap is-talk' : 'awr-sendswap'}>
                <span className="awr-sendswap__send">{sendIcon}</span>
                <span className="awr-sendswap__talk">
                  <voiceEntry.icon size={17} />
                </span>
              </span>
            ) : (
              sendIcon
            )}
          </button>
        )}
      </div>
    </div>
  )
}
