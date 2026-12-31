import type { AgentLabels, PageContextOptions, ThinkingChoice } from '@dudko.dev/agent-web-ui'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ComponentType, CSSProperties, MouseEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { VirtualFileSystem } from '@dudko.dev/agent-web'
import {
  activeElementOf,
  CHAT_PANEL_LIMITS,
  ChatHistoryStore,
  isChatRecordStore,
  type ChatRecordStore,
  type ChatChange,
  chatPresetIdOf,
  chatPresetLook,
  chatPresetOf,
  motionAttribute,
  nothingFocused,
  panelWidthValue,
  rootOf,
  skinAttribute,
  type AgentMotion,
  type AgentSkin,
  type ChatPanelSide,
  chatTitle,
  type ChatPresetId,
} from '@dudko.dev/agent-web-ui'
import { useOptionalAgentContext } from '../context.js'
import type { UseAgentReturn } from '../hooks/use-agent.js'
import { useFollowScroll } from '../hooks/use-follow-scroll.js'
import { useRevealMessage } from '../hooks/use-reveal.js'
import { useChatHistory, type UseChatHistoryReturn } from '../hooks/use-chat-history.js'
import { useChatBinding } from '../hooks/use-chat-binding.js'
import {
  useMcpAppHost,
  type AppRequestView,
  type McpAppsConnectionLike,
} from '../hooks/use-mcp-app-host.js'
import type { McpAppSandboxOptions } from '@dudko.dev/agent-web-ui/mcp-app'
import type { AppView, ChatMessage, GraphView, HostSettingsHandle } from '@dudko.dev/agent-web-ui'
import { AppRequestPrompt } from './AppRequestPrompt.js'
import { ChatActivityMark } from './ChatActivityMark.js'
import { ChatCards, elicitationsOfChat, hiddenChatsOf, WaitingElsewhere } from './chat-lanes.js'
import { RunRefusalNotice } from './RunRefusalNotice.js'
import { McpAppFrame, McpAppLine } from './McpAppFrame.js'
import {
  AgentLabelsProvider,
  defaultLabels,
  useLabels,
  type AgentLabelsOverride,
} from '../labels.js'
import {
  AgentComposer,
  type AgentComposerProps,
  type ComposerThinkingChip,
  type ComposerVoiceEntry,
  type ComposerVoiceTurns,
} from './AgentComposer.js'
import { ChatHistoryList, type ChatHistoryListProps } from './ChatHistoryList.js'
import { ContextMeter } from './ContextMeter.js'
import { ElicitationPrompt, type ElicitationPromptProps } from './ElicitationPrompt.js'
import { FilesPanel, type FilesPanelProps } from './FilesPanel.js'
import { HostChangeNote } from './HostSettings.js'
import { AlertIcon, FileIcon, HistoryIcon, XIcon } from './icons.js'
import { ImageViewerProvider, type RenderImageViewer } from './ImageViewer.js'
import { MessageList, type ChatTurnsReading, type MessageListProps } from './MessageList.js'
import { ModelLoadBar } from './ModelLoadBar.js'
import { QuestionPrompt, type QuestionPromptProps } from './QuestionPrompt.js'
import { ResizeHandle } from './ResizeHandle.js'
import { decisionNote, type RenderToolCall } from './StepList.js'
import type { RenderSubagent } from './SubagentTree.js'
import { ToolApprovalPrompt, type ToolApprovalPromptProps } from './ToolApprovalPrompt.js'
import { UnsavedChatNotice } from './UnsavedChatNotice.js'
import { UsageBadge } from './UsageBadge.js'
import { useExitGhosts, usePresence } from './presence.js'

/** Places to put your own content in the panel. */
export interface AgentChatSlots {
  /** Replaces the whole header; `false` hides it. */
  header?: ReactNode | false
  /** In the header, before the title. */
  headerStart?: ReactNode
  /** In the header, after the usage badge. */
  headerEnd?: ReactNode
  /** In the body, above / below the transcript. */
  beforeMessages?: ReactNode
  afterMessages?: ReactNode
  /** Above the composer. */
  footerStart?: ReactNode
  /** Under the chat list in the history sidebar. */
  sidebar?: ReactNode
}

/** Swap any built-in part for your own component (same props). */
export interface AgentChatComponents {
  Composer?: ComponentType<AgentComposerProps>
  MessageList?: ComponentType<MessageListProps>
  HistoryList?: ComponentType<ChatHistoryListProps>
  FilesPanel?: ComponentType<FilesPanelProps>
  ApprovalPrompt?: ComponentType<ToolApprovalPromptProps>
  ElicitationPrompt?: ComponentType<ElicitationPromptProps>
  QuestionPrompt?: ComponentType<QuestionPromptProps>
}

/** Extra class names per part (added to the built-in `awr-` ones). */
export interface AgentChatClassNames {
  root?: string
  main?: string
  header?: string
  body?: string
  footer?: string
  sidebar?: string
  files?: string
  /** The shade beside an open side panel on a narrow chat (a tap on it closes the panel). */
  scrim?: string
}

/** What `voice` of `<AgentChat>` takes: `useVoiceChat` of the `./voice` entry makes it. */
export interface AgentChatVoice {
  parts: (shape: AgentChatVoiceShape) => AgentChatVoiceParts
}

export interface AgentChatVoiceShape {
  /** A narrow or low chat: a conversation takes its whole column. */
  compact: boolean
  /** The chat draws the message box: the way in can stand in it. */
  composer?: boolean
}

export interface AgentChatVoiceParts {
  /** The microphone of a conversation is on: the message box's own are put away. */
  active: boolean
  /** The request the view itself asks about: the transcript leaves its card out. */
  approvalId?: string
  /** In the header: the indicator, or the way in where it is not the message box's. */
  header: ReactNode
  /** The way in for the message box (`<AgentComposer voiceEntry>`): its button and "/voice". */
  entry?: ComposerVoiceEntry
  /** Over the transcript and the footer. */
  screen: ReactNode
  /** Right before the message box. */
  dock: ReactNode
  /** Beside the column: the dialog, what screen readers are told, the host's tasks. */
  extra: ReactNode
}

/** What `voiceTurns` of `<AgentChat>` takes: `useVoiceTurns` of the `./voice` entry makes it. */
export interface AgentChatTurns {
  parts: (shape: AgentChatTurnsShape) => AgentChatTurnsParts
}

export interface AgentChatTurnsShape {
  compact: boolean
  /** The chat shown (the mode asks before it is first switched on in one). */
  chatId: string
  /** The chat draws the message box: the mode's button and face can stand in it. */
  composer?: boolean
}

export interface AgentChatTurnsParts {
  /** The mode is on. */
  active: boolean
  /** In the header: the indicator. */
  header: ReactNode
  /** For the message box (`<AgentComposer voiceTurns>`). */
  composer?: ComposerVoiceTurns
  /** For the transcript (`<MessageList turns>`). */
  reading?: ChatTurnsReading
  /** Right before the message box. */
  dock: ReactNode
  /** Beside the column: the dialogs and what screen readers are told. */
  extra: ReactNode
}

export interface AgentChatProps {
  /**
   * An explicit controller from {@link useAgent}. If omitted, the component
   * reads the shared controller from an enclosing `<AgentProvider>`.
   */
  controller?: UseAgentReturn
  title?: ReactNode
  /** Content shown before the first message. */
  emptyState?: ReactNode
  /** @deprecated use `composer={{ placeholder }}` */
  placeholder?: string

  // ── what is shown ──────────────────────────────────────────────────────────
  /** Each answer's steps, thoughts, subagents, consent decisions (default true). */
  showActivity?: boolean
  /** Each tool call inside the activity (default true). */
  showToolCalls?: boolean
  /** Tokens per answer and per tool call (default true). */
  showUsage?: boolean
  /** Thoughts, when the model thinks (default true). */
  showThoughts?: boolean
  /** What you said while the agent worked, under the step it reached (default true). */
  showNotes?: boolean
  /** The lessons the agent wrote down during an answer, and the pages it fetched (default true). */
  showLearned?: boolean
  /**
   * Model tiers (`executorTiers`): the tier / model badge on a step, the "escalated" line and
   * the escalation count (default true; nothing shows when tiers are off).
   */
  showTiers?: boolean
  /** The "replanning failed, continuing with the plan" warning (default true). */
  showReplanFailed?: boolean
  /**
   * The decision model's note under the step it was asked after - "decision model: continue
   * (0.93)" (default true; nothing shows without `decisionModel`).
   */
  showDecisions?: boolean
  /** A `web_search` call's results as a short list under its row (default true). */
  showSearchResults?: boolean
  /**
   * The subagent tree - static subagents and the helpers the model started - under the step
   * that started them (default true).
   */
  showSubagents?: boolean
  /**
   * What a run generated (`config.media`): images inline in the answer, audio as a player, and
   * the transcripts of audio files, folded (default true). The bytes are read from `files`.
   */
  showMedia?: boolean
  /**
   * The files an answer wrote to the workspace (`files`), as chips under it: name, kind, size,
   * open (an inline preview - an `.html` file in a sandboxed frame) and download (default true).
   */
  showFileChips?: boolean
  /**
   * The workspace files a finished answer names in its text without having written them (a path
   * in an inline code span or a Markdown link that is a file of `files`), as chips under it -
   * "2 files in this answer"; a picture opens in the image viewer. Default: `showFileChips`.
   */
  showNamedFiles?: MessageListProps['showNamedFiles']
  /**
   * How an `.html` file is previewed: sandboxed, no network, scripts off by default;
   * `{ scripts: true }` lets its inline scripts run; `false` shows HTML as source only.
   */
  htmlPreview?: MessageListProps['htmlPreview']
  /** A stop button on each running subagent (default true). */
  stoppableSubagents?: boolean
  /** Conversation total in the header (default true). */
  showTotalUsage?: boolean
  /** Status dot in the header (default true). */
  showStatus?: boolean
  /** Consent-mode chip in the composer — "⚡ Auto" (default true). */
  showApprovalMode?: boolean
  // ── chats answered at once (`useAgent(config, { backgroundRuns: true })`) ──
  /**
   * In the list, what goes on in each chat (answering, waiting for you, a new answer, failed), and
   * on the list's button while a chat that is not shown waits for you (default true;
   * `<ChatHistoryList showChatActivity>`).
   */
  showChatActivity?: boolean
  /** Your own shape in a mark's place (`<ChatHistoryList renderChatActivity>`). */
  renderChatActivity?: ChatHistoryListProps['renderChatActivity']
  /** Your own question before a chat that is still being answered is deleted. */
  confirmDeleteAnswering?: ChatHistoryListProps['confirmDeleteAnswering']
  /** The chat's name over the cards that ask you something (default true). */
  showCardChat?: boolean
  /** "Stop all" beside Send while more than one chat is answered (default true). */
  showStopAll?: boolean
  /** Why a run was not started, when a limit of chats answered at once refuses it (default true). */
  showRunRefusal?: boolean
  /** Draw that notice yourself (`<AgentComposer renderRunRefusal>`). */
  renderRunRefusal?: AgentComposerProps['renderRunRefusal']
  /** A chat not shown holds typed text or files, or no longer does (`<AgentComposer>`). */
  onHiddenDrafts?: AgentComposerProps['onHiddenDrafts']
  /**
   * Context meter (tokens by kind, budget bar, Compact) above the composer
   * (default false). A number draws the bar against that budget.
   */
  showContext?: boolean | number
  /** Keep finished answers' activity expanded (default false). */
  activityOpen?: boolean
  /**
   * Questions MCP servers put to the user (MCP elicitation), beside the consent prompts
   * (default true). Shown once `elicitations` and `onElicitationAnswer` are given.
   */
  showElicitation?: boolean
  /**
   * The questions the agent's model puts to the person (`ask_user`, with `askUser` on in the
   * agent's config), where the consent cards are (default true): the question, its options as
   * buttons, Other… and Skip. In a tab that follows another tab's run, the question is shown
   * without buttons - it is answered there.
   */
  showQuestions?: boolean
  /**
   * In the consent card of an MCP server's skill: the collapsible preview of the instructions
   * the agent would read (default true; `<ToolApprovalPrompt showSkillPreview>`).
   */
  showSkillPreview?: boolean
  /**
   * On a consent card for a site the assistant asks to read: the line that says "Always" adds it
   * to the list in settings (default true; `<ToolApprovalPrompt showSiteNote>`). Turn it off
   * unless your `egress.onAllowHost` keeps the host.
   */
  showSiteNote?: boolean
  /**
   * What the person is looking at, read when a message is sent and passed with it - the
   * composer's `pageContext` (ALL collectors off by default; docs/chat.md, "Page context").
   * Without it the agent's own (`useAgent(config, { pageContext })`) is used.
   */
  pageContext?: PageContextOptions
  /** The composer's "Sharing: …" chip (default true; `<AgentComposer showPageContext>`). */
  showPageContext?: boolean
  /**
   * Notes about the site's other tabs above the composer (default true): the conversation is
   * running in another tab (followed here live), that run waits for an answer there, that tab
   * closed mid-run, or this tab's message waits for the other run to finish.
   */
  showOtherTabs?: boolean
  /**
   * The line above the composer while a saved chat could not be saved or deleted (default true):
   * why, a copy of the text, "Try again" or "Reload". A history of your own (`history` as a hook
   * result) says it through `unsaved` / `notDeleted`.
   */
  showUnsaved?: boolean

  // ── features ───────────────────────────────────────────────────────────────
  /**
   * Saved conversations in IndexedDB with a sidebar to switch between them:
   * `true` (default store), your own `ChatHistoryStore` (or any `ChatRecordStore`: a store of
   * your own), or the result of your own `useChatHistory()` (e.g. to render the list elsewhere).
   */
  history?: boolean | ChatRecordStore | UseChatHistoryReturn
  /**
   * Sidebar open at first (default: on a wide panel yes; on a narrow one —
   * under `narrowWidth` — it starts closed and opens over the chat).
   */
  defaultHistoryOpen?: boolean
  /**
   * The saved chat to show, named by the HOST (its own state, its address): set it to open that
   * chat - when it is not saved on this device the chat says so in words (`labels.chatNotHere`)
   * and nothing is opened or created. Only a chat id is taken (`isChatId`: a lower-case UUID, or
   * the `chat-…` of earlier versions); anything else is ignored. `undefined` after an id: a new
   * chat. Given at mount, that chat opens instead of the latest. Needs `history`; the chat never
   * changes the page's address by itself.
   */
  chatId?: string
  /**
   * Told which saved chat is shown whenever that changes: a chat picked in the list (`pick`), New
   * chat (`new`, `undefined`: not saved yet), the open chat deleted (`delete`), a new chat's first
   * save (`saved`), the latest opened at the start (`latest`), the chat shown instead of one not
   * on this device (`not-here`), anything else (`other`). Not called back for what `chatId` asked.
   */
  onChatChange?: (chatId: string | undefined, change: ChatChange) => void
  /** "This chat is not on this device" when `chatId` names a chat not saved here (default true). */
  showChatNotHere?: boolean
  /**
   * The workspace: attachments are saved here, and a Files panel shows it
   * (add `createFileTools(files)` to the agent's tools so it can use it too).
   */
  files?: VirtualFileSystem
  /**
   * The Files panel and its header button (default true). Off, `files` is still what the
   * transcript reads - the pictures and files an answer made, their chips - but the panel is not
   * offered; give `composer.files: undefined` too when attachments should not be saved there.
   */
  showFilesPanel?: boolean
  /** The Files panel's "⋯": download all as a ZIP, delete all (default true). */
  showFilesMenu?: boolean
  /** The Files panel's line saying that the files stay on this device (default true). */
  showFilesNote?: boolean
  /**
   * A handle on the inner edge of the chats panel (beside a wide chat) drags its width; arrow
   * keys step it, Home / End go to the bounds, a double click puts the default back
   * (default true). Bounds: `--awr-sidebar-min-width` / `-max-width` (200 - 480 px), and the
   * chat's column keeps `--awr-chat-min-width` (360 px).
   */
  resizableHistory?: boolean
  /** The same handle on the files panel (default true; `--awr-files-*-width`, 240 - 640 px). */
  resizableFiles?: boolean
  /** The chats panel's width a person chose before (your own store); null: the theme's. */
  historyWidth?: number | null
  /** The files panel's. */
  filesWidth?: number | null
  /** A person changed the chats panel's width (null: back to the default) - keep it. */
  onHistoryWidthChange?: (width: number | null) => void
  onFilesWidthChange?: (width: number | null) => void
  /**
   * The Files panel groups the files by their folders, each opening and closing (default true);
   * false: one list with each file's full path.
   */
  fileFolders?: boolean
  /** Folders a person opened or closed before, by path (your own store). */
  openFolders?: Readonly<Record<string, boolean>>
  /** A folder of the Files panel was opened or closed - keep these. */
  onOpenFoldersChange?: (openFolders: Record<string, boolean>) => void
  /**
   * The search field of the chats panel (default true): titles and what was said, over the saved
   * chats on this device; a result opens the chat at the message. Off: no field, no keys taken,
   * no chat read.
   */
  showChatSearch?: boolean
  /**
   * The search field of the Files panel (default true): paths and the text of text files, on this
   * device. Off: no field, no keys taken, no file read.
   */
  showFileSearch?: boolean
  /** A search of your own in place of the built-in search of the chats. */
  chatSearch?: ChatHistoryListProps['chatSearch']
  /** A search of your own in place of the built-in search of the files. */
  fileSearch?: FilesPanelProps['fileSearch']
  /** Files panel open at first (default false). */
  defaultFilesOpen?: boolean
  /** Below this width (px) side panels overlay the chat instead of sitting beside it (default 760). */
  narrowWidth?: number
  /**
   * The thinking chip in the composer (default false - opt-in, like the model chip and the
   * context meter: it changes what the agent is asked). On, it is drawn from the agent's own
   * `thinking` / `thinkingLevels` (`useAgent(config, { thinking, thinkingLevels })`) and switches
   * with `setThinking`, for the NEXT run; it needs two levels or more. Its words are the labels'
   * `thinking` / `thinkingLevels` ('auto' reads `thinkingLevels.off`, 'off' `thinkingLevels.none`).
   * `composer.thinking`, when given, replaces it whatever this says (a host's own chip).
   */
  showThinking?: boolean
  /** Composer options (model / thinking chips, commands, convertFile, speech…), or `false` to hide it. */
  composer?: Partial<Omit<AgentComposerProps, 'controller'>> | false
  /**
   * A text-only chat (default false): the composer's `textOnly` - no "+", no paste or drop of
   * files and images (on the panel either), no dictation, no voice message. `composer.textOnly`
   * wins when given. For a public widget, and for an agent on a server (`useRemoteAgent`).
   */
  textOnly?: boolean
  /**
   * Offer "Always allow" on consent requests (`<ToolApprovalPrompt allowRemember>`; default: its
   * own default). `false` for an agent on a server, where every call is decided on its own.
   */
  allowRemember?: ToolApprovalPromptProps['allowRemember']
  /**
   * The questions MCP servers are waiting on: `pendingElicitations` of `useMcp` /
   * `useMcpServers` (from `@dudko.dev/agent-web-react/mcp`, with their `elicitation` option on).
   */
  elicitations?: ElicitationPromptProps['elicitations']
  /** The user's answer to one of them: the hook's `answerElicitation`. */
  onElicitationAnswer?: ElicitationPromptProps['onAnswer']

  // ── how it is rendered ─────────────────────────────────────────────────────
  /** A message's text — plug in your markdown renderer here. */
  renderContent?: MessageListProps['renderContent']
  renderMessage?: MessageListProps['renderMessage']
  renderAttachment?: MessageListProps['renderAttachment']
  /**
   * A Listen button on each finished answer (default: none): `{ speak, lang? }` with
   * `createBrowserSpeaker()` for the device's voices, or `createAudioSpeaker({ synthesize })` for
   * a provider's. One answer is read at a time.
   */
  readAloud?: MessageListProps['readAloud']
  renderToolCall?: RenderToolCall
  /** A tool call as a card in the answer, outside the activity (`<MemoryCard>`; see `MessageList`). */
  renderToolCard?: MessageListProps['renderToolCard']
  /** Draw the tool cards (default true; needs `renderToolCard` or `hostSettings`). */
  showToolCards?: boolean
  /**
   * What the assistant may change of the app (`createHostSettings`; add its `tools` to the agent
   * yourself). Each change made is then a line under the answer with what changed and "Undo"
   * (`<HostChangeNote>`). The consent card needs no prop: it comes with the request.
   */
  hostSettings?: HostSettingsHandle
  /** Draw those lines (default true; needs `hostSettings`). */
  showHostChanges?: boolean
  /** A node of the subagent tree. */
  renderSubagent?: RenderSubagent
  /** A generated image / audio file. */
  renderMedia?: MessageListProps['renderMedia']
  /** A file chip of an answer. */
  renderFile?: MessageListProps['renderFile']
  /** A written text file rendered your way (Markdown); `undefined` = shown as source. */
  renderFileContent?: MessageListProps['renderFileContent']
  renderApproval?: ToolApprovalPromptProps['renderApproval']
  /** A server's question (gets the built-in card as `fallback`, and `answer`). */
  renderElicitation?: ElicitationPromptProps['renderElicitation']
  /** A question of the agent's (gets the built-in card as `fallback`, and `answer`). */
  renderQuestion?: QuestionPromptProps['renderQuestion']
  slots?: AgentChatSlots
  /** A conversation by voice (off by default): `useVoiceChat` of the `./voice` entry. */
  voice?: AgentChatVoice
  /**
   * Voice turn by turn (off by default): `useVoiceTurns` of the `./voice` entry. The waveform
   * button of the message box switches it on in the ordinary chat: speech is sent as a message,
   * the answer is read aloud. Not with `composer.textOnly`.
   */
  voiceTurns?: AgentChatTurns
  /**
   * How a picture in the transcript opens: in the image viewer over the chat (default true),
   * or - `false` - as a link in a new tab, as it used to.
   */
  imageViewer?: boolean
  /** The image viewer drawn your way; `fallback` is the built-in `<ImageViewer>`. */
  renderImageViewer?: RenderImageViewer
  components?: AgentChatComponents
  /** Override any text (i18n); applies to every part inside. */
  labels?: AgentLabelsOverride
  /**
   * Force a colour scheme (default 'auto' = follow the OS; with a `preset`, the preset's). Given,
   * it wins over the preset's.
   */
  theme?: 'auto' | 'light' | 'dark'
  /**
   * How the chat moves (`data-awr-motion` on its root): `'auto'` (default) - soft transitions,
   * a short fade with no movement when the device asks for reduced motion; `'reduced'` - that
   * fade always; `'none'` - nothing moves. The `--awr-motion-*` tokens tune it.
   */
  motion?: AgentMotion
  /**
   * The chat's look as a whole (`data-awr-skin` on its root), switched at run time: `'default'`
   * (the look it always had), `'glass'` (translucent, blurred surfaces over a soft backdrop; opaque
   * where the device asks for less transparency or more contrast) or a name of your own whose
   * `[data-awr-skin='name']` rules your CSS brings (the ui package's README, "Skins"). With a
   * `preset`, the preset's unless given: given, it wins.
   */
  skin?: AgentSkin
  /**
   * A whole look in one word (`data-awr-preset` on the root): one of the ui package's
   * `CHAT_PRESETS` - `'graphite'`, `'paper'`, `'liquid'`, `'frost'`, `'terminal'`, `'contrast'`,
   * `'orchid'`. It sets the preset's tokens (the stylesheet's "Presets" section), and its `theme`
   * and `skin` unless those props are given. A base to tweak: your `style`, and your CSS on
   * `.awr-chat` after the chat's sheet, win over its tokens. An unknown id is ignored (a warning
   * in development).
   */
  preset?: ChatPresetId
  classNames?: AgentChatClassNames
  className?: string
  /** Inline styles on the root — handy for sizing (e.g. `{ height: 520 }`). */
  style?: CSSProperties

  // ── MCP Apps ───────────────────────────────────────────────────────────────
  /**
   * MCP Apps: the connection that reads an app and makes the calls it asks for -
   * `useMcpServers({ apps: true }).apps` (or `useMcp`'s, or the core's `ConnectedMcp.apps`).
   * With it, an answer whose tool call came with an app shows the app in a sandboxed frame under
   * the answer, and everything the app asks for - a tool call, a link, a message - is put to the
   * user here, labelled as the app's. Without it no app is drawn.
   */
  mcpApps?: McpAppsConnectionLike
  /** Draw MCP Apps (default true; needs `mcpApps`). */
  showApps?: boolean
  /**
   * Run apps on an origin of their own: `{ url }` of a sandbox page you serve on ANOTHER origin
   * (`@dudko.dev/agent-web-react/mcp-app-sandbox`), e.g.
   * `{ url: 'https://apps.example.com/sandbox/v1' }` - or `'https://{server}.apps.example.com/…'`
   * for one origin per server. Default: none - apps run in an opaque frame (no storage of their
   * own). A URL on this page's origin, or not https, is refused (opaque); so is a page that does
   * not answer in `timeoutMs`.
   */
  appSandbox?: McpAppSandboxOptions
  /**
   * Let an app be shown full screen (`ui/request-display-mode`): over the chat panel, or the
   * viewport on a phone, in the host's chrome with Exit full screen and Esc. Granted only to
   * an app that declared it, right after a click or a key inside its frame. Default false.
   */
  appFullscreen?: boolean
  /**
   * Let an app hand the user a file to save (`ui/download-file`): a prompt with its name, type
   * and size, saved by this page on "Save file". Programs, scripts and web pages are refused; a
   * linked file is read from the app's own server only. Default false.
   */
  appDownloads?: boolean
  /**
   * Let an app ask the agent's model for an answer (`sampling/createMessage`, no tools): a
   * prompt with exactly what the model would get; "Allow once", "Always for this app" (until a
   * reload) or "Deny". The answer goes to the app only; its tokens count in the total. Default
   * false. Needs a controller with `sampleForApp` (`useAgent`).
   */
  appSampling?: boolean
  /** Start every app folded to one line (default false). */
  appsCollapsed?: boolean
  /**
   * Where an app opened "in panel" goes: `'auto'` (default) - beside the chat when it is wide,
   * a bottom sheet when it is narrow (`narrowWidth`); `'sheet'` - always the sheet; an element -
   * rendered into it (a column of your page); `false` - no panel.
   */
  appPanel?: 'auto' | 'sheet' | HTMLElement | null | false
  /** Told when an app goes into the panel (`app`) or leaves it (`undefined`). */
  onAppPanel?: (app: AppView | undefined) => void
  /** An app yourself: `fallback` is the built-in frame. */
  renderApp?: (app: AppView, message: ChatMessage, fallback: ReactNode) => ReactNode
  /** A link / message an app asks for, yourself: `fallback` is the built-in card. */
  renderAppRequest?: (request: AppRequestView, fallback: ReactNode) => ReactNode
  /**
   * The graph of agents of a run in the Orchestrator mode, in a sheet: the pipeline entry's
   * `GraphSheet` (`renderGraph={(p) => <GraphSheet {...p} />}` - it is not in this entry, a chat
   * carries no canvas). With it, an answer with a graph has a "Graph of agents" button and the
   * composer's agents chip opens the live run's. Without it there are neither.
   */
  renderGraph?: (props: GraphSheetRenderProps) => ReactNode
  /** The graph's buttons (default true; nothing without `renderGraph`). */
  showGraph?: boolean
}

/** What `renderGraph` is given. */
export interface GraphSheetRenderProps {
  graph: GraphView
  onClose: () => void
  /** The answer whose graph it is (absent: the run under way). */
  message?: ChatMessage
  /** A node (and a visit) to open at once - a visit picked in the answer's activity. */
  focus?: { nodeId: string; visit?: number }
  /** A node's text as the chat draws an answer (`renderContent`, e.g. Markdown); absent: plain. */
  renderContent?: (text: string) => ReactNode
}

declare const process: { env: { NODE_ENV?: string } }

/** Development only (a bundler's `process.env.NODE_ENV`; no `process` at all counts as production). */
const inDevelopment = (): boolean => {
  try {
    return process.env.NODE_ENV !== 'production'
  } catch {
    return false
  }
}

/** A `preset` the chat does not know: said once per value, in development only. */
const warnedPresets = new Set<string>()
const useWarnUnknownPreset = (given: unknown, known: ChatPresetId | undefined): void => {
  useEffect(() => {
    if (given === undefined || given === null || known || !inDevelopment()) return
    const key = String(given)
    if (warnedPresets.has(key)) return
    warnedPresets.add(key)
    console.warn(`<AgentChat preset="${key}">: not a preset (CHAT_PRESETS); ignored`)
  }, [given, known])
}

/** Follows the OS colour scheme (for `theme="auto"`): what an app is told. */
const usePrefersDark = (): boolean => {
  const query = '(prefers-color-scheme: dark)'
  const [dark, setDark] = useState(
    () => typeof matchMedia === 'function' && matchMedia(query).matches,
  )
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const mq = matchMedia(query)
    const on = () => setDark(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return dark
}

const isHistoryHook = (h: AgentChatProps['history']): h is UseChatHistoryReturn =>
  typeof h === 'object' && h !== null && 'select' in h && 'chats' in h

const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ')

// useLayoutEffect warns during SSR; the panels only open in the browser anyway.
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** A low chat: under 430 px of its own height the header and the message box are compact; under
 *  240 px (a keyboard up on a phone on its side) they keep only what a message needs. A height of
 *  0 is a chat that is not shown: not known. */
type Lowness = 'short' | 'tiny' | undefined
const lownessOf = (height: number): Lowness =>
  height === 0 ? undefined : height < 240 ? 'tiny' : height < 430 ? 'short' : undefined

/** What a closed overlay may give the focus back to: a button, never a text field. */
const isButton = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLElement && (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button')

/**
 * The × in a side panel's header row. It says when it is on the page (`onDrawn`: +1 drawn, -1
 * gone), so a host's own panel that draws it gets no second one in the corner.
 */
const PanelClose = ({
  label,
  onClose,
  onDrawn,
}: {
  label: string
  onClose: () => void
  onDrawn: (change: 1 | -1) => void
}) => {
  useIsoLayoutEffect(() => {
    onDrawn(1)
    return () => onDrawn(-1)
  }, [onDrawn])
  return (
    <button
      type="button"
      className="awr-iconbtn awr-chat__closeside"
      aria-label={label}
      onClick={onClose}
    >
      ×
    </button>
  )
}

/**
 * A drop-in chat panel: transcript with every answer's activity (steps, tool
 * calls with their cost, thoughts, subagents, consent decisions) and tokens by
 * kind, live consent prompts, model-load progress, and the full composer
 * (attachments by "+", Ctrl+V and drag & drop; slash commands; timer; agents;
 * model + thinking; consent mode; dictation). Optional: saved chats in
 * IndexedDB (`history`) and a workspace panel (`files`).
 *
 * Everything is switchable (`show*`), relabelable (`labels`), replaceable
 * (`render*`, `slots`, `components`) and themable (`theme`, `--awr-*`
 * variables, `classNames`). Give it a `controller` from {@link useAgent}, or
 * wrap it in an {@link AgentProvider}.
 *
 * ```tsx
 * <AgentChat controller={agent} history files={vfs} composer={{ model: { label: 'Gemini' } }} />
 * ```
 */
export const AgentChat = (props: AgentChatProps) => (
  <AgentLabelsProvider labels={props.labels ?? NO_LABELS}>
    <AgentChatInner {...props} />
  </AgentLabelsProvider>
)

// The composer's thinking chip from the agent's own level (`thinking` / `thinkingLevels` /
// `setThinking`); none for a controller that has no levels (a host's own) or offers one only.
// 'auto' reads as the labels' "Default", 'off' as "No thinking".
const thinkingChipOf = (
  agent: Partial<Pick<UseAgentReturn, 'thinking' | 'thinkingLevels' | 'setThinking'>>,
  L: AgentLabels,
): ComposerThinkingChip | undefined => {
  const levels = agent.thinkingLevels
  const set = agent.setThinking
  if (!levels || levels.length < 2 || !set || !agent.thinking) return undefined
  const label = (id: ThinkingChoice): string =>
    id === 'auto'
      ? L.thinkingLevels.off
      : id === 'off'
        ? L.thinkingLevels.none
        : (L.thinkingLevels[id] ?? defaultLabels.thinkingLevels[id] ?? id)
  return {
    value: agent.thinking,
    options: levels.map((id) => ({ id, label: label(id) })),
    onChange: (value) => {
      set(value as ThinkingChoice)
    },
  }
}

const NO_LABELS: AgentLabelsOverride = {}

const AgentChatInner = ({
  controller,
  title,
  emptyState,
  placeholder,
  showActivity = true,
  showToolCalls = true,
  showUsage = true,
  showThoughts = true,
  showNotes = true,
  showLearned = true,
  showTiers = true,
  showReplanFailed = true,
  showDecisions = true,
  showSearchResults = true,
  showSubagents = true,
  showMedia = true,
  showFileChips = true,
  showNamedFiles = showFileChips,
  htmlPreview,
  stoppableSubagents = true,
  showTotalUsage = true,
  showStatus = true,
  showApprovalMode = true,
  showContext = false,
  showChatActivity = true,
  renderChatActivity,
  confirmDeleteAnswering,
  showCardChat = true,
  showStopAll = true,
  showRunRefusal = true,
  renderRunRefusal,
  onHiddenDrafts,
  activityOpen = false,
  showElicitation = true,
  showQuestions = true,
  showSkillPreview = true,
  showSiteNote = true,
  pageContext,
  showPageContext = true,
  textOnly = false,
  allowRemember,
  showOtherTabs = true,
  showUnsaved = true,
  elicitations,
  onElicitationAnswer,
  renderElicitation,
  renderQuestion,
  history,
  defaultHistoryOpen,
  chatId,
  onChatChange,
  showChatNotHere = true,
  files,
  showFilesPanel = true,
  showFilesMenu = true,
  showFilesNote = true,
  fileFolders = true,
  openFolders,
  onOpenFoldersChange,
  resizableHistory = true,
  resizableFiles = true,
  historyWidth,
  filesWidth,
  onHistoryWidthChange,
  onFilesWidthChange,
  showChatSearch = true,
  showFileSearch = true,
  chatSearch,
  fileSearch,
  defaultFilesOpen = false,
  narrowWidth = 760,
  composer,
  voice,
  voiceTurns,
  showThinking = false,
  renderContent,
  renderMessage,
  renderAttachment,
  readAloud,
  renderToolCall,
  renderToolCard: hostToolCard,
  showToolCards = true,
  hostSettings,
  showHostChanges = true,
  renderSubagent,
  renderMedia,
  renderFile,
  renderFileContent,
  renderApproval,
  slots = {},
  imageViewer = true,
  renderImageViewer,
  components = {},
  theme: themeProp,
  motion = 'auto',
  skin: skinProp,
  preset: presetProp,
  classNames = {},
  className,
  style,
  mcpApps,
  appSandbox,
  appFullscreen = false,
  appDownloads = false,
  appSampling = false,
  showApps = true,
  appsCollapsed = false,
  appPanel = 'auto',
  onAppPanel,
  renderApp,
  renderAppRequest,
  renderGraph,
  showGraph = true,
}: AgentChatProps) => {
  const ctx = useOptionalAgentContext()
  const agent = controller ?? ctx
  // The graph sheet: an answer's graph (its message id), or the run under way's ('live').
  const [graphOf, setGraphTarget] = useState<string | undefined>(undefined)
  const [graphFocus, setGraphFocus] = useState<{ nodeId: string; visit?: number } | undefined>()
  const setGraphOf = (id: string | undefined, focus?: { nodeId: string; visit?: number }) => {
    setGraphTarget(id)
    setGraphFocus(focus)
  }
  if (!agent) {
    throw new Error(
      '<AgentChat> needs a `controller` prop from useAgent(), or an enclosing <AgentProvider>.',
    )
  }
  const L = useLabels()
  // A change of the app the assistant made gets its line (and "Undo") under the answer; a card
  // the host draws for the same call wins.
  const renderToolCard = useMemo<MessageListProps['renderToolCard']>(() => {
    if (!hostSettings || !showHostChanges) return hostToolCard
    return (call, message) => {
      const own = hostToolCard?.(call, message)
      if (own !== null && own !== undefined && own !== false) return own
      const change = hostSettings.changeOf(call.name, call.output)
      return change ? <HostChangeNote change={change} hostSettings={hostSettings} /> : null
    }
  }, [hostToolCard, hostSettings, showHostChanges])
  const thinkingChip = thinkingChipOf(agent, L)
  const graphButtons = Boolean(renderGraph) && showGraph
  const graphShown: { graph: GraphView; message?: ChatMessage } | undefined = !graphOf
    ? undefined
    : graphOf === 'live'
      ? agent.graph
        ? { graph: agent.graph }
        : undefined
      : (() => {
          const message = agent.messages.find((m) => m.id === graphOf)
          return message?.graph ? { graph: message.graph, message } : undefined
        })()

  // History: an external hook result, or our own over the given / default store.
  const external = isHistoryHook(history) ? history : undefined
  const [ownStore] = useState(() => (isChatRecordStore(history) ? history : new ChatHistoryStore()))
  // A chat named by the host at mount opens instead of the latest one.
  const [named] = useState(() => chatId !== undefined)
  const own = useChatHistory(agent, {
    store: ownStore,
    enabled: Boolean(history) && !external,
    resumeLatest: !named,
    // A chat begun by a voice message is titled in the chat's language.
    labels: { voiceMessage: L.voiceMessage },
  })
  const chats = history ? (external ?? own) : undefined

  // The saved chat bound to the host (`chatId` / `onChatChange`): the ui package's binding.
  const bound = useChatBinding(chats, { chatId, onChatChange })
  // The person's moves to another chat from the list here (see `<AgentComposer chatOpening>`).
  const [picks, setPicks] = useState(0)
  const chatOpening = chats?.loading || bound.opening ? picks + (chats?.moves ?? 0) : undefined
  // A new chat, one way for the list's button and the composer's "/new".
  const startNewChat = chats
    ? () => {
        bound.intend('new')
        setPicks((n) => n + 1)
        chats.newChat()
      }
    : undefined

  // Narrow panel → the side panels overlay the chat (and start closed).
  const rootRef = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState<boolean | undefined>(undefined)
  // A low chat (its own height, not the window's): a compact header and message box.
  const [low, setLow] = useState<Lowness>(undefined)
  // Before the first paint: a low chat is compact from the start.
  useIsoLayoutEffect(() => {
    const el = rootRef.current
    if (!el || typeof ResizeObserver === 'undefined') return setNarrow(false)
    const measure = () => {
      setNarrow(el.getBoundingClientRect().width < narrowWidth)
      // `offsetHeight`, not the rectangle: a chat that arrives scaled is as high as it will be.
      setLow(lownessOf(el.offsetHeight))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [narrowWidth])
  // What is on the screen at the first paint does not animate: a panel opened once the layout
  // is known (a frame after the chat was measured) does (`usePresence`'s `appear`).
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (narrow === undefined || settled) return
    const frame = requestAnimationFrame(() => setSettled(true))
    return () => cancelAnimationFrame(frame)
  }, [narrow, settled])
  const [historyChoice, setHistoryOpen] = useState<boolean | undefined>(defaultHistoryOpen)
  const historyOpen = historyChoice ?? narrow === false
  // The panel's file system: none when the host hides the panel (`showFilesPanel`).
  const panelFiles = showFilesPanel ? files : undefined
  const [filesOpen, setFilesOpen] = useState(defaultFilesOpen)
  // The button that opened an overlay, given the focus back when it closes (Safari does not
  // focus a clicked button, so the active element would not name it).
  const openerRef = useRef<HTMLElement | null>(null)
  // On a narrow panel one overlay at a time.
  const toggleHistory = (e: MouseEvent<HTMLElement>) => {
    if (narrow && !historyOpen) openerRef.current = e.currentTarget
    setHistoryOpen(!historyOpen)
    if (narrow && !historyOpen) setFilesOpen(false)
  }
  const toggleFiles = (e: MouseEvent<HTMLElement>) => {
    if (narrow && !filesOpen) openerRef.current = e.currentTarget
    setFilesOpen((o) => !o)
    if (narrow && !filesOpen) setHistoryOpen(false)
  }

  const showFiles = (paths: string[]) => {
    const path = paths[0]
    if (path !== undefined) setFileAsked((last) => ({ path, n: (last?.n ?? 0) + 1 }))
    setFilesOpen(true)
    if (narrow) setHistoryOpen(false)
  }

  // On a narrow panel an open side panel lies over the chat: a tap beside it (on the scrim) or
  // Esc closes it, as the × does. A key something else already took (a dialog's Esc) is left be.
  const overlayOpen =
    narrow === true && ((Boolean(chats) && historyOpen) || (Boolean(panelFiles) && filesOpen))
  const closeOverlays = () => {
    setHistoryOpen(false)
    setFilesOpen(false)
  }
  useEffect(() => {
    if (!overlayOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      setHistoryOpen(false)
      setFilesOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [overlayOpen])

  const bodyRef = useRef<HTMLDivElement>(null)

  // MCP Apps: the host (reads, consent), the theme they are told, the one in the panel.
  const appHost = useMcpAppHost({
    connection: mcpApps,
    approve: agent.approveAppToolCall,
    approvals: agent.pendingApprovals,
    sandbox: appSandbox,
    downloads: appDownloads,
    sampling: appSampling,
    ...(agent.sampleForApp ? { sample: agent.sampleForApp } : {}),
  })
  // A preset: its tokens by its attribute, its theme and skin unless the props say otherwise.
  const presetId = chatPresetIdOf(presetProp)
  useWarnUnknownPreset(presetProp, presetId)
  const { theme, skin } = chatPresetLook(presetId ? chatPresetOf(presetId) : undefined, {
    theme: themeProp,
    skin: skinProp,
  })
  const prefersDark = usePrefersDark()
  const appTheme: 'light' | 'dark' = theme === 'auto' ? (prefersDark ? 'dark' : 'light') : theme
  const [panelApp, setPanelAppState] = useState<AppView | undefined>()
  const setPanelApp = (app: AppView | undefined) => {
    setPanelAppState(app)
    onAppPanel?.(app)
  }
  const appsOn = showApps && Boolean(mcpApps)
  // Apps shown full screen (by id): their prompts are drawn in that chrome, not the transcript.
  const [fullApps, setFullApps] = useState<Record<string, AppView>>({})
  const onAppDisplay = useCallback((app: AppView, mode: string) => {
    setFullApps((now) => {
      if (mode === 'fullscreen') return now[app.id] ? now : { ...now, [app.id]: app }
      if (!now[app.id]) return now
      const next = { ...now }
      delete next[app.id]
      return next
    })
  }, [])
  // The apps away from the transcript - in the panel / sheet, or full screen - and what they wait
  // for: drawn where the app is, and left out of the transcript (answered there = answered).
  const awayApps: AppView[] = appsOn
    ? [
        ...(panelApp ? [panelApp] : []),
        ...Object.values(fullApps).filter((a) => a.id !== panelApp?.id),
      ]
    : []
  const awayApprovalIds = new Set<string>()
  const awayAppIds = new Set<string>()
  for (const a of awayApps) {
    awayAppIds.add(a.id)
    for (const approval of appHost.pendingFor(a).approvals) awayApprovalIds.add(approval.id)
  }

  // The open overlay takes the focus and the chat behind the shade is `inert` (a keyboard or a
  // screen reader is in the panel, not behind it); when it closes, the focus goes back to the
  // button that opened it - never to a text field: on iOS a field focused that way raises the
  // keyboard. A layout effect: `before` is read before `inert` takes the focus from the chat,
  // and `inert` is gone before the button is focused again.
  const sidebarRef = useRef<HTMLElement>(null)
  const filesRef = useRef<HTMLElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  // The side panels' widths a person chose (null: the theme's), from the host's store too.
  const [historyChosen, setHistoryChosen] = useState(historyWidth ?? null)
  const [filesChosen, setFilesChosen] = useState(filesWidth ?? null)
  useEffect(() => setHistoryChosen(historyWidth ?? null), [historyWidth])
  useEffect(() => setFilesChosen(filesWidth ?? null), [filesWidth])
  // The Files panel's folders: kept here while the panel is closed and opened again.
  const [folderChoices, setFolderChoices] = useState<Record<string, boolean>>(() => ({
    ...openFolders,
  }))
  useEffect(() => {
    if (openFolders) setFolderChoices((made) => ({ ...openFolders, ...made }))
  }, [openFolders])
  // "Show in Files": the file the panel is to bring into view.
  const [fileAsked, setFileAsked] = useState<{ path: string; n: number }>()
  // A file asked for is shown once: a later opening of the panel is as the person left it.
  useEffect(() => {
    if (!filesOpen) setFileAsked(undefined)
  }, [filesOpen])
  const panelId = useId()
  // A chosen width is set on the panel itself, for the wide layout: a narrow one's panel is an
  // overlay of its own width.
  const sized = (side: ChatPanelSide, width: number | null): CSSProperties | undefined =>
    narrow || width === null
      ? undefined
      : ({ [CHAT_PANEL_LIMITS[side].width]: panelWidthValue(side, width) } as CSSProperties)
  const scrimRef = useRef<HTMLDivElement>(null)
  // The side panels and the shade stay drawn while they close (their exit animation).
  const historyShown = usePresence(Boolean(chats) && historyOpen, sidebarRef, settled)
  const filesShown = usePresence(Boolean(panelFiles) && filesOpen, filesRef, settled)
  const scrimShown = usePresence(overlayOpen, scrimRef, settled)
  const motionAttr = motionAttribute(motion)
  const skinAttr = skinAttribute(skin)
  // Menus, dialogs, the app's sheet, cards and notices leave softly too (a ghost plays the exit).
  useExitGhosts(rootRef)
  // Saved chats open the latest one at first, and a server's session is replayed from its stream:
  // until it is read (`loading`, `restoring`), the transcript is neither empty nor shown - the
  // empty state would flash before the conversation.
  const restoring =
    (Boolean(chats?.loading) || bound.opening || agent.restoring === true) &&
    agent.messages.length === 0 &&
    !agent.isRunning
  // Once a restore was shown, what replaces it fades in (`is-restored`: kept from then on).
  const [restored, setRestored] = useState(false)
  useEffect(() => {
    if (restoring && !restored) setRestored(true)
  }, [restoring, restored])
  // An app shown full screen lies over everything, the side panels too (a dialog layer of its
  // own, in the chat when it is an inline one): while one is, an open side panel neither takes
  // the focus nor makes the chat inert - the app stays usable -, and does both once it is back.
  const anyFullscreen = appsOn && Object.keys(fullApps).length > 0
  const overlay =
    !overlayOpen || anyFullscreen ? undefined : chats && historyOpen ? 'chats' : 'files'
  useIsoLayoutEffect(() => {
    if (!overlay) return
    const panel = (overlay === 'chats' ? sidebarRef : filesRef).current
    const main = mainRef.current
    if (!panel) return
    // The focus as the chat's root sees it: in a shadow root the document's is the HOST.
    const root = rootOf(panel)
    const doc = panel.ownerDocument
    const before = activeElementOf(root)
    const opener = openerRef.current ?? (isButton(before) ? before : undefined)
    openerRef.current = null
    main?.setAttribute('inert', '')
    if (!panel.contains(before)) panel.focus({ preventScroll: true })
    return () => {
      main?.removeAttribute('inert')
      const now = activeElementOf(root)
      // Only a focus the panel had (or lost with it) is given back.
      const lost = nothingFocused(doc) || (now !== null && panel.contains(now))
      if (!lost || !opener?.isConnected || panel.contains(opener)) return
      opener.focus({ preventScroll: true })
      // The panel stays drawn while it slides out (`usePresence`): React gives the focus back to
      // it after this commit (it had the focus before) - and it turns `inert`. Once more, then.
      queueMicrotask(() => {
        const after = activeElementOf(root)
        if (
          opener.isConnected &&
          (nothingFocused(doc) || (after !== null && panel.contains(after)))
        )
          opener.focus({ preventScroll: true })
      })
    }
  }, [overlay])

  // Follow the transcript while the user is at the end; leave them be when they moved up to
  // read (hooks/use-follow-scroll.ts). A message of their own takes the view to the end. While no
  // run is under way, a part that grows by itself (an app's frame, an activity they opened)
  // unfolds where it is.
  const arriving = agent.isRunning || agent.messages.some((m) => m.pending)
  // A conversation READ BACK onto the screen (a saved chat, a session replayed): its first
  // message is another one and no run of this view wrote it. Counted, so the transcript knows
  // that what it shows was opened, not written here (a new chat's first turn is not).
  const firstId = agent.messages[0]?.id
  const openedRef = useRef<{ first: string | undefined; count: number }>({
    first: undefined,
    count: 0,
  })
  if (openedRef.current.first !== firstId) {
    if (firstId !== undefined && !arriving) openedRef.current.count++
    openedRef.current.first = firstId
  }
  const followScroll = useFollowScroll(
    bodyRef,
    agent.messages.filter((m) => m.role === 'user').length,
    arriving,
    openedRef.current.count,
    agent.backgroundRuns ? agent.sessionId : undefined,
  )
  // A message the chats' search found: brought into view once its chat is the one shown.
  const reveal = useRevealMessage(bodyRef, chats?.currentId, agent.messages, followScroll.release)
  const panelAllowed = appPanel !== false && appPanel !== null
  const panelTarget = typeof appPanel === 'object' && appPanel ? appPanel : undefined
  const asSheet = !panelTarget && (appPanel === 'sheet' || Boolean(narrow))
  // An app whose message is gone (a new chat, a reset) leaves the panel.
  useEffect(() => {
    if (panelApp && !agent.messages.some((m) => m.apps?.some((a) => a.id === panelApp.id))) {
      setPanelAppState(undefined)
      onAppPanel?.(undefined)
    }
  }, [agent.messages, panelApp, onAppPanel])
  const Approvals = components.ApprovalPrompt ?? ToolApprovalPrompt
  // An app's prompts in its own chrome (panel, sheet, full screen): the same cards, renderers
  // and answers as the transcript's.
  const appPrompts = (app: AppView) => (): ReactNode => {
    const { approvals, requests } = appHost.pendingFor(app)
    if (approvals.length === 0 && requests.length === 0) return null
    return (
      <>
        {approvals.length > 0 && (
          <Approvals
            approvals={approvals}
            onApprove={agent.approve}
            onDeny={agent.deny}
            showSkillPreview={showSkillPreview}
            showSiteNote={showSiteNote}
            {...(allowRemember !== undefined ? { allowRemember } : {})}
            renderApproval={renderApproval}
          />
        )}
        {requests.length > 0 && (
          <AppRequestPrompt
            requests={requests}
            onAnswer={appHost.answer}
            renderRequest={renderAppRequest}
          />
        )}
      </>
    )
  }
  // Inline, the badge takes the focus to THIS app's card in the transcript (its frame's id is on
  // the card, `data-app`) - the card itself, never one of its buttons.
  const focusTranscriptPrompt = (app: AppView) => {
    const cards = bodyRef.current?.querySelectorAll<HTMLElement>('.awr-approval--app[data-app]')
    const card = [...(cards ?? [])].find((el) => el.dataset.app === app.id)
    card?.scrollIntoView?.({ block: 'nearest' })
    card?.focus()
  }
  const drawApp = (app: AppView, message: ChatMessage): ReactNode => {
    const built =
      panelApp?.id === app.id ? (
        <McpAppLine
          app={app}
          note={L.appInPanel}
          action={L.appBringBack}
          onAction={() => setPanelApp(undefined)}
        />
      ) : (
        <McpAppFrame
          app={app}
          host={appHost}
          theme={appTheme}
          defaultCollapsed={appsCollapsed}
          onOpenPanel={panelAllowed ? () => setPanelApp(app) : undefined}
          allowFullscreen={appFullscreen}
          renderPrompts={appPrompts(app)}
          onDisplayChange={(mode) => onAppDisplay(app, mode)}
          onFocusPrompt={() => focusTranscriptPrompt(app)}
        />
      )
    return renderApp ? renderApp(app, message, built) : built
  }
  const appPanelNode =
    appsOn && panelApp ? (
      <McpAppFrame
        key={panelApp.id}
        app={panelApp}
        host={appHost}
        theme={appTheme}
        variant="panel"
        onClosePanel={() => setPanelApp(undefined)}
        allowFullscreen={appFullscreen}
        renderPrompts={appPrompts(panelApp)}
        onDisplayChange={(mode) => onAppDisplay(panelApp, mode)}
      />
    ) : null

  // Each chat's own: another may be answering, or being compacted, meanwhile.
  const [compacting, setCompacting] = useState<ReadonlySet<string>>(() => new Set())
  const [compactRefused, setCompactRefused] = useState<string | undefined>()
  // Asked again at each render: the notice goes once a run could start.
  const compactRefusal =
    compactRefused === agent.sessionId ? agent.runRefusal?.('compact') : undefined
  useEffect(() => {
    if (compactRefused !== undefined && !compactRefusal) setCompactRefused(undefined)
  }, [compactRefused, compactRefusal])
  const compact = () => {
    const chat = agent.sessionId
    if (agent.runRefusal?.('compact')) return setCompactRefused(chat)
    const mark = (on: boolean) =>
      setCompacting((was) => {
        const next = new Set(was)
        if (on) next.add(chat)
        else next.delete(chat)
        return next
      })
    mark(true)
    void agent.compact().finally(() => mark(false))
  }

  // Chats answered at once: the others' names, and the list opened at one of them.
  const lanes = agent.backgroundRuns === true
  const chatName = (id: string): string => chats?.chats.find((c) => c.id === id)?.title ?? ''
  const elsewhere = lanes ? hiddenChatsOf(agent, chatName) : { answering: [], waiting: [] }
  const openChat = chats
    ? async (id: string) => {
        if (id !== chats.currentId) {
          bound.intend('pick', id)
          setPicks((n) => n + 1)
        }
        return chats.select(id)
      }
    : undefined
  // An answer's graph is one chat's: message ids repeat across chats.
  useEffect(() => {
    if (lanes) setGraphTarget(undefined)
  }, [lanes, agent.sessionId])

  // A side panel's ×, on a narrow chat only: in its header row (`headerEnd`). A host's own panel
  // (`components.HistoryList` / `FilesPanel`) that does not draw `headerEnd` gets it in the
  // corner instead - one × either way: the one in the row says so when it is drawn.
  const [historyCloses, setHistoryCloses] = useState(0)
  const [filesCloses, setFilesCloses] = useState(0)
  const historyDrawn = useCallback((change: 1 | -1) => setHistoryCloses((n) => n + change), [])
  const filesDrawn = useCallback((change: 1 | -1) => setFilesCloses((n) => n + change), [])
  const closeHistory = (
    <PanelClose label={L.close} onClose={() => setHistoryOpen(false)} onDrawn={historyDrawn} />
  )
  const closeFiles = (
    <PanelClose label={L.close} onClose={() => setFilesOpen(false)} onDrawn={filesDrawn} />
  )
  const cornerClose = (close: () => void) => (
    <button
      type="button"
      className="awr-iconbtn awr-chat__closeside awr-chat__closeside--corner"
      aria-label={L.close}
      onClick={close}
    >
      ×
    </button>
  )

  const Composer = components.Composer ?? AgentComposer
  const Messages = components.MessageList ?? MessageList
  const HistoryList = components.HistoryList ?? ChatHistoryList
  const Files = components.FilesPanel ?? FilesPanel
  const Elicitations = components.ElicitationPrompt ?? ElicitationPrompt
  const Questions = components.QuestionPrompt ?? QuestionPrompt

  // Another tab of the site runs this conversation, or this tab's run waits for one.
  const tabNotes = showOtherTabs
    ? [
        agent.remote?.running && L.remoteRunning,
        agent.remote?.running &&
          (agent.approvals.some((a) => a.remote && a.status === 'pending') ||
            (agent.questions ?? []).some((q) => q.remote && q.status === 'pending')) &&
          L.remoteWaitingConsent,
        agent.remote?.ended === 'gone' && L.remoteGone,
        agent.sessionBusy && L.sessionBusy(agent.sessionBusy.heldBy),
      ].filter((t): t is string => typeof t === 'string')
    : []

  const loading = agent.modelLoad && agent.modelLoad.progress < 1
  const showReplan = agent.replan && agent.replan.mode !== 'continue'
  // A replanner that failed before any step exists has no step to hang its warning on.
  const replanFailedEarly =
    showReplanFailed && agent.replan?.failed === true && agent.steps.length === 0
  // A decision made before any step exists has no step to sit under either.
  const earlyDecisions = showDecisions ? (agent.decisions ?? []) : []
  const liveExtra =
    agent.planThought.trim() || showReplan || replanFailedEarly || earlyDecisions.length > 0 ? (
      <>
        {agent.planThought.trim() && (
          <details className="awr-activity__plan">
            <summary>{L.planned}</summary>
            <p className="awr-activity__thought">{agent.planThought}</p>
          </details>
        )}
        {showReplan && (
          <div className="awr-activity__replan">
            {L.replanned(agent.replan!.mode, agent.replan!.reason)}
          </div>
        )}
        {replanFailedEarly && (
          <p className="awr-step__warn" title={agent.replan!.error}>
            <AlertIcon size={12} /> {L.replanFailed}
          </p>
        )}
        {earlyDecisions.map((d, i) => (
          <p
            key={i}
            className={`awr-step__decision${d.accepted ? '' : ' awr-step__decision--fallback'}`}
          >
            {decisionNote(d, L)}
          </p>
        ))}
      </>
    ) : undefined

  // A conversation by voice: its own entry draws it, these are the places.
  const talk = voice?.parts({
    compact: narrow === true || low !== undefined,
    // A message box of the host's own may not draw the button: it stays in the header then.
    composer: composer !== false && !components.Composer,
  })

  // Voice turn by turn: the same, for the mode that stays in the chat.
  const turns = voiceTurns?.parts({
    compact: narrow === true || low !== undefined,
    chatId: agent.sessionId,
    composer: composer !== false && !components.Composer && !textOnly,
  })
  const markHeard = agent.agentController?.markHeard
  // One microphone, one mode: while turn by turn is on, no way into a conversation.
  const talkHeader = turns?.active && !talk?.active ? null : talk?.header

  // Asked of the user, in this order: tool calls (the agent's and an app's), the model's own
  // questions, what an app asks besides (a link, a message), then a server's questions.
  // Not the request a conversation by voice asks about on its own card.
  const cardApprovals =
    awayApprovalIds.size > 0 || talk?.approvalId !== undefined
      ? agent.pendingApprovals.filter(
          (a) => !awayApprovalIds.has(a.id) && a.id !== talk?.approvalId,
        )
      : agent.pendingApprovals
  const cardRequests =
    awayAppIds.size > 0
      ? appHost.requests.filter((r) => !awayAppIds.has(r.appId))
      : appHost.requests
  const cardElicitations =
    elicitations && (lanes ? elicitationsOfChat(elicitations, agent) : elicitations)
  const asked =
    cardApprovals.length > 0 ||
    (showQuestions && (agent.pendingQuestions?.length ?? 0) > 0) ||
    (appsOn && cardRequests.length > 0) ||
    (showElicitation && onElicitationAnswer && (cardElicitations?.length ?? 0) > 0)
  const cardList = (
    <>
      <Approvals
        approvals={cardApprovals}
        onApprove={agent.approve}
        onDeny={agent.deny}
        showSkillPreview={showSkillPreview}
        showSiteNote={showSiteNote}
        {...(allowRemember !== undefined ? { allowRemember } : {})}
        renderApproval={renderApproval}
      />
      {showQuestions && (
        <Questions
          questions={agent.pendingQuestions ?? []}
          onAnswer={(id, answer) => agent.answerQuestion?.(id, answer)}
          outcomes={agent.questions}
          renderQuestion={renderQuestion}
        />
      )}
      {appsOn && (
        <AppRequestPrompt
          requests={cardRequests}
          onAnswer={appHost.answer}
          renderRequest={renderAppRequest}
          className="awr-chat__appprompts"
        />
      )}
      {showElicitation && cardElicitations && onElicitationAnswer && (
        <Elicitations
          elicitations={cardElicitations}
          onAnswer={onElicitationAnswer}
          outcomes={agent.elicitations}
          renderElicitation={renderElicitation}
        />
      )}
    </>
  )
  const cards = lanes ? (
    <ChatCards
      chat={agent.sessionId}
      {...(showCardChat && asked
        ? {
            title:
              chatName(agent.sessionId) ||
              chatTitle(agent.messages, { voiceMessage: L.voiceMessage }),
          }
        : {})}
    >
      {cardList}
    </ChatCards>
  ) : (
    cardList
  )

  // A chat that waits for the person, while the list that would say so is closed.
  const waitsBehind = showChatActivity && lanes && !historyOpen && elsewhere.waiting.length > 0
  const header =
    slots.header === false ? null : slots.header !== undefined ? (
      slots.header
    ) : (
      <div className={cx('awr-chat__header', classNames.header)}>
        {chats && (
          <button
            type="button"
            className={cx('awr-iconbtn', historyOpen && 'is-on', lanes && 'awr-chatbtn')}
            aria-label={waitsBehind ? `${L.showHistory}, ${L.appWaiting}` : L.showHistory}
            title={waitsBehind ? `${L.showHistory}, ${L.appWaiting}` : L.showHistory}
            aria-pressed={historyOpen}
            onClick={toggleHistory}
          >
            <HistoryIcon size={16} />
            {lanes && showChatActivity && (
              <ChatActivityMark activity={waitsBehind ? 'waiting' : undefined} labels={L} />
            )}
          </button>
        )}
        {chats && lanes && showChatActivity && (
          <WaitingElsewhere waiting={elsewhere.waiting} labels={L} />
        )}
        {slots.headerStart}
        <div className="awr-chat__title">{title}</div>
        {showStatus && (
          <span className={`awr-status awr-status--${agent.status}`} title={L.status[agent.status]}>
            <span className="awr-status__dot" />
            <span className="awr-status__text">{L.status[agent.status]}</span>
          </span>
        )}
        {showTotalUsage && (
          <span className="awr-chat__usage" title={L.totalUsage}>
            <UsageBadge usage={agent.totalUsage} compact={narrow !== false} />
          </span>
        )}
        {talkHeader}
        {turns?.header}
        {panelFiles && (
          <button
            type="button"
            className={cx('awr-iconbtn', filesOpen && 'is-on')}
            aria-label={L.showFiles}
            title={L.showFiles}
            aria-pressed={filesOpen}
            onClick={toggleFiles}
          >
            <FileIcon size={16} />
          </button>
        )}
        {slots.headerEnd}
      </div>
    )

  return (
    <div
      ref={rootRef}
      className={cx(
        'awr-chat',
        narrow && 'awr-chat--narrow',
        low && 'awr-chat--short',
        turns?.active && 'awr-chat--turns',
        low === 'tiny' && 'awr-chat--tiny',
        className,
        classNames.root,
      )}
      style={style}
      data-awr-theme={theme === 'auto' ? undefined : theme}
      data-awr-motion={motionAttr}
      data-awr-skin={skinAttr}
      data-awr-preset={presetId}
    >
      {scrimShown.shown && (
        <div
          ref={scrimRef}
          className={cx('awr-chat__scrim', scrimShown.className, classNames.scrim)}
          aria-hidden="true"
          onClick={scrimShown.closing ? undefined : closeOverlays}
        />
      )}
      {chats && historyShown.shown && (
        <aside
          ref={sidebarRef}
          id={`${panelId}-history`}
          style={sized('history', historyChosen)}
          className={cx('awr-chat__sidebar', historyShown.className, classNames.sidebar)}
          tabIndex={narrow ? -1 : undefined}
          aria-label={narrow ? L.history : undefined}
        >
          <HistoryList
            history={{
              ...chats,
              // Picking a chat on a narrow panel closes the overlay.
              select: async (id) => {
                const opened = await openChat!(id)
                if (narrow) setHistoryOpen(false)
                return opened
              },
              newChat: () => {
                startNewChat?.()
                if (narrow) setHistoryOpen(false)
              },
              remove: (id) => {
                bound.intend('delete', id)
                return chats.remove(id)
              },
            }}
            disabled={agent.isRunning && !lanes}
            {...(showChatActivity ? {} : { showChatActivity })}
            {...(renderChatActivity ? { renderChatActivity } : {})}
            {...(confirmDeleteAnswering ? { confirmDeleteAnswering } : {})}
            headerEnd={closeHistory}
            showChatSearch={showChatSearch}
            chatSearch={chatSearch}
            onOpenResult={(chatId, found) => {
              if (narrow) setHistoryOpen(false)
              if (found) reveal({ chatId, ...found })
            }}
          />
          {/* `display: contents`: the slot lays out as before, and a narrow panel's rules
              (the header bar, 44 px rows) leave what it holds alone. */}
          {slots.sidebar !== undefined && <div className="awr-chat__slot">{slots.sidebar}</div>}
          {components.HistoryList &&
            historyCloses === 0 &&
            cornerClose(() => setHistoryOpen(false))}
        </aside>
      )}
      {chats && historyShown.shown && !historyShown.closing && !narrow && resizableHistory && (
        <ResizeHandle
          side="history"
          panel={sidebarRef}
          controls={`${panelId}-history`}
          label={L.resizeHistory}
          onWidth={(width) => {
            setHistoryChosen(width)
            onHistoryWidthChange?.(width)
          }}
        />
      )}

      <div ref={mainRef} className={cx('awr-chat__main', classNames.main)}>
        {header}
        {/* A header of the host's own, or none: the indicator still has its row. */}
        {slots.header !== undefined && talkHeader}
        {slots.header !== undefined && turns?.header}
        {talk?.screen}

        <div
          className={cx('awr-chat__body', restored && 'is-restored', classNames.body)}
          ref={bodyRef}
          aria-busy={restoring || undefined}
        >
          {slots.beforeMessages}
          {showChatNotHere && bound.notHere && (
            <div className="awr-notice awr-notice--warn awr-chat__nothere" role="status">
              <span>{L.chatNotHere}</span>
              <button
                type="button"
                className="awr-iconbtn"
                aria-label={L.dismiss}
                title={L.dismiss}
                onClick={bound.dismiss}
              >
                <XIcon size={14} />
              </button>
            </div>
          )}
          {restoring ? (
            // The saved chat is being read: no empty state in between (it flashed before the
            // transcript), a quiet placeholder until the messages are in the state.
            <div className="awr-messages__restoring" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          ) : (
            <Messages
              // Another chat is another transcript: nothing of the one left stays, or reads on.
              {...(lanes ? { key: agent.sessionId } : {})}
              messages={agent.messages}
              {...(graphButtons
                ? {
                    onOpenGraph: (id: string, focus?: { nodeId: string; visit?: number }) =>
                      setGraphOf(id, focus),
                  }
                : {})}
              empty={emptyState ?? L.emptyState}
              showActivity={showActivity}
              showToolCalls={showToolCalls}
              showUsage={showUsage}
              showThoughts={showThoughts}
              showNotes={showNotes}
              showLearned={showLearned}
              showTiers={showTiers}
              showReplanFailed={showReplanFailed}
              showDecisions={showDecisions}
              showSearchResults={showSearchResults}
              showSubagents={showSubagents}
              showMedia={showMedia}
              showFileChips={showFileChips}
              showNamedFiles={showNamedFiles}
              files={files}
              htmlPreview={htmlPreview}
              onShowFiles={panelFiles ? showFiles : undefined}
              renderFile={renderFile}
              renderFileContent={renderFileContent}
              renderMedia={renderMedia}
              renderSubagent={renderSubagent}
              onStopSubagent={stoppableSubagents ? agent.stopSubagent : undefined}
              activityOpen={activityOpen}
              liveExtra={liveExtra}
              renderContent={renderContent}
              renderMessage={renderMessage}
              renderAttachment={renderAttachment}
              readAloud={readAloud}
              {...(turns?.reading ? { turns: turns.reading } : {})}
              {...(markHeard ? { onHeard: markHeard } : {})}
              renderToolCall={renderToolCall}
              renderToolCard={renderToolCard}
              showToolCards={showToolCards}
              showApps={appsOn}
              renderApp={appsOn ? drawApp : undefined}
              imageViewer={imageViewer}
              renderImageViewer={renderImageViewer}
            />
          )}
          {cards}
          {agent.modelLoad && loading && <ModelLoadBar load={agent.modelLoad} />}
          {slots.afterMessages}
        </div>

        <div className={cx('awr-chat__footer', classNames.footer)}>
          {slots.footerStart}
          {tabNotes.length > 0 && (
            <div className="awr-tabnote" role="status">
              {tabNotes.map((text) => (
                <p key={text} className="awr-tabnote__text">
                  {text}
                </p>
              ))}
            </div>
          )}
          {showUnsaved && chats && (
            <UnsavedChatNotice history={chats} messages={agent.messages} labels={L} />
          )}
          {compactRefusal && showRunRefusal && (
            <div className="awr-notices">
              {(() => {
                const built = (
                  <RunRefusalNotice
                    refusal={compactRefusal}
                    answering={elsewhere.answering}
                    onOpenChat={openChat && ((id) => void openChat(id))}
                    onDismiss={() => setCompactRefused(undefined)}
                    labels={L}
                  />
                )
                return renderRunRefusal ? renderRunRefusal(compactRefusal, built) : built
              })()}
            </div>
          )}
          {showContext !== false && (
            <ContextMeter
              usage={agent.usage}
              budgetTokens={typeof showContext === 'number' ? showContext : undefined}
              budget={agent.budget}
              compactions={agent.compactions}
              onCompact={agent.isRunning ? undefined : compact}
              compacting={compacting.has(agent.sessionId)}
            />
          )}
          {talk?.dock}
          {turns?.dock}
          {composer === false ? (
            agent.error &&
            agent.status === 'error' && (
              <div className="awr-chat__error">
                <AlertIcon size={14} /> {agent.error}
              </div>
            )
          ) : (
            <Composer
              controller={agent}
              {...(graphButtons ? { onOpenGraph: () => setGraphOf('live') } : {})}
              showApprovalMode={showApprovalMode}
              files={files}
              dropZone={rootRef}
              {...(appHost.draft ? { draft: appHost.draft } : {})}
              {...(placeholder ? { placeholder } : {})}
              {...(textOnly ? { textOnly } : {})}
              {...(pageContext ? { pageContext } : {})}
              {...(showPageContext ? {} : { showPageContext })}
              {...(showThinking && thinkingChip ? { thinking: thinkingChip } : {})}
              {...(chatOpening !== undefined ? { chatOpening } : {})}
              {...(startNewChat ? { onNewChat: startNewChat } : {})}
              {...(talk?.entry ? { voiceEntry: talk.entry } : {})}
              {...(turns?.composer && !talk?.active ? { voiceTurns: turns.composer } : {})}
              {...(lanes
                ? {
                    answering: elsewhere.answering,
                    ...(openChat ? { onOpenChat: (id: string) => void openChat(id) } : {}),
                    ...(showStopAll ? {} : { showStopAll }),
                    ...(showRunRefusal ? {} : { showRunRefusal }),
                    ...(renderRunRefusal ? { renderRunRefusal } : {}),
                    ...(onHiddenDrafts ? { onHiddenDrafts } : {}),
                    ...(chats && !chats.loading ? { chatIds: chats.chats.map((c) => c.id) } : {}),
                  }
                : {})}
              {...composer}
              {...(talk?.active ? { speech: false } : {})}
            />
          )}
        </div>
      </div>

      {appPanelNode &&
        (panelTarget ? (
          // Outside the chat: the theme tokens come with it.
          createPortal(
            <div
              className="awr-theme awr-apppanel"
              data-awr-theme={theme === 'auto' ? undefined : theme}
              data-awr-motion={motionAttr}
              data-awr-skin={skinAttr}
              data-awr-preset={presetId}
            >
              {appPanelNode}
            </div>,
            panelTarget,
          )
        ) : asSheet ? (
          <>
            <div className="awr-sheet__scrim" onClick={() => setPanelApp(undefined)} />
            <aside
              className="awr-chat__appsheet"
              role="dialog"
              aria-label={L.appFrom(panelApp!.server)}
            >
              <div className="awr-sheet__grab" />
              {appPanelNode}
            </aside>
          </>
        ) : (
          <aside className="awr-chat__apppanel">{appPanelNode}</aside>
        ))}

      {graphShown && renderGraph
        ? renderGraph({
            graph: graphShown.graph,
            onClose: () => setGraphOf(undefined),
            ...(graphShown.message ? { message: graphShown.message } : {}),
            ...(graphFocus ? { focus: graphFocus } : {}),
            ...(renderContent
              ? {
                  renderContent: (text: string) =>
                    renderContent({
                      id: `${graphShown.message?.id ?? 'live'}:graph`,
                      role: 'assistant',
                      content: text,
                      pending: false,
                    }),
                }
              : {}),
          })
        : null}

      {panelFiles && filesShown.shown && !filesShown.closing && !narrow && resizableFiles && (
        <ResizeHandle
          side="files"
          panel={filesRef}
          controls={`${panelId}-files`}
          label={L.resizeFiles}
          onWidth={(width) => {
            setFilesChosen(width)
            onFilesWidthChange?.(width)
          }}
        />
      )}
      {panelFiles && filesShown.shown && (
        <aside
          ref={filesRef}
          id={`${panelId}-files`}
          style={sized('files', filesChosen)}
          className={cx('awr-chat__files', filesShown.className, classNames.files)}
          tabIndex={narrow ? -1 : undefined}
          aria-label={narrow ? L.files : undefined}
        >
          {/* A picture previewed in Files opens the way the transcript's do. */}
          <ImageViewerProvider enabled={imageViewer} render={renderImageViewer}>
            <Files
              files={panelFiles}
              headerEnd={closeFiles}
              htmlPreview={htmlPreview}
              showMenu={showFilesMenu}
              showNote={showFilesNote}
              folders={fileFolders}
              openFolders={folderChoices}
              onOpenFoldersChange={(folders) => {
                setFolderChoices(folders)
                onOpenFoldersChange?.(folders)
              }}
              initialPath={fileAsked?.path}
              openRequest={fileAsked?.n}
              showFileSearch={showFileSearch}
              fileSearch={fileSearch}
            />
          </ImageViewerProvider>
          {components.FilesPanel && filesCloses === 0 && cornerClose(() => setFilesOpen(false))}
        </aside>
      )}
      {talk?.extra}
      {turns?.extra}
    </div>
  )
}
