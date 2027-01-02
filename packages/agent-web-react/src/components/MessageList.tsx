import { memo, useMemo, useRef, useState, type ReactNode } from 'react'
import type { IUsage, VirtualFileSystem } from '@dudko.dev/agent-web'
import { defaultLabels, useLabels, type AgentLabels, type AgentLabelsOverride } from '../labels.js'
import type {
  AppView,
  ChatAttachment,
  ChatMessage,
  GraphView,
  MediaView,
  ReadAloudState,
  ToolCallView,
  WrittenFileView,
} from '@dudko.dev/agent-web-ui'
import {
  enteringMessageIds,
  formatDuration,
  formatTokens,
  splitAtHeard,
} from '@dudko.dev/agent-web-ui'
import {
  BookIcon,
  BotIcon,
  BrainIcon,
  FileIcon,
  GlobeIcon,
  PauseIcon,
  PlayIcon,
  SpeakerIcon,
  SpinnerIcon,
  StopIcon,
  WaveIcon,
} from './icons.js'
import { useReadAloud, type UseReadAloudReturn } from '../hooks/use-read-aloud.js'
import { speakableText, type SpeakText } from '@dudko.dev/agent-web-ui'
import { attachmentsText } from '@dudko.dev/agent-web-ui'
import { formatClock } from '@dudko.dev/agent-web-ui'
import { FileChips, NamedFileChips, type FileChipsProps } from './FileChips.js'
import { ImageThumb, ImageViewerProvider, type RenderImageViewer } from './ImageViewer.js'
import { WorkspaceListingProvider, type WorkspacePreviewSettings } from './WorkspaceListing.js'
import { GeneratedMedia, TranscriptBlock, mediaFamilyOf, useFileUrl } from './Media.js'
import { StepList, decisionNote, type RenderToolCall } from './StepList.js'
import type { RenderSubagent } from './SubagentTree.js'

/** Read the answers aloud: a Listen button on each finished answer (`<AgentChat readAloud>`). */
export interface ReadAloudOptions {
  /** The engine: `createBrowserSpeaker()` (the device's voices) or `createAudioSpeaker(...)`. Keep it stable. */
  speak: SpeakText
  /**
   * The interface's language (BCP-47), the first choice for a text in its script: each answer is
   * read in ITS language - the script of its letters decides (`languageOfText`: this, then the
   * browser's languages, then the script's usual one), so a Russian answer in an English
   * interface is read by a Russian voice.
   */
  lang?: string
  /** What is read of an answer. Default: its Markdown as words (`speakableText`, code left out). */
  textOf?: (message: ChatMessage) => string
}

/**
 * What voice turn by turn gives the transcript (`<AgentChat voiceTurns>` passes it): while the
 * mode is on Listen reads through it, and the answer it reads is marked.
 */
export interface ChatTurnsReading {
  /** The mode is on. */
  on: boolean
  /** The answer being read, and the offset it was begun at (above 0: read on from the mark). */
  current?: { messageId: string; from: number }
  /** Read an answer from its start. */
  read: (messageId: string) => void
  stop: () => void
  /** Read on from where the reading stopped. */
  finish: (messageId: string) => void
  /** "read up to here" (default true). */
  showReadMark?: boolean
  /** "Finish reading" (default true). */
  showFinishReading?: boolean
  /** The mark on the answer being read (default true). */
  showPlayingMark?: boolean
}

export interface MessageListProps {
  messages: ChatMessage[]
  /**
   * A run in the Orchestrator mode (`ChatMessage.graph`): the "Graph of agents" button under its
   * answer opens it - `AgentChat` draws the sheet with its `renderGraph`. Without a handler (or
   * with `showGraph={false}`) there is no button.
   */
  onOpenGraph?: (messageId: string, focus?: { nodeId: string; visit?: number }) => void
  /** The graph button (default true; nothing without `onOpenGraph`). */
  showGraph?: boolean
  /** Rendered when there are no messages yet. */
  empty?: ReactNode
  /** Each answer's steps, thoughts, subagents and consent decisions (default true). */
  showActivity?: boolean
  /** Each tool call inside the activity (default true). */
  showToolCalls?: boolean
  /** Tokens per answer and per tool call (default true). */
  showUsage?: boolean
  /** Thoughts (step + answer) when the model thinks (default true). */
  showThoughts?: boolean
  /** What the user said while the agent worked, under the step it reached (default true). */
  showNotes?: boolean
  /** The lessons the agent wrote down during the answer, and the pages it fetched (default true). */
  showLearned?: boolean
  /** Model tiers: the tier badges, escalation lines and the escalation count (default true). */
  showTiers?: boolean
  /** The "replanning failed, continuing with the plan" warning under a step (default true). */
  showReplanFailed?: boolean
  /** The decision model's note under a step (default true; nothing shows without one). */
  showDecisions?: boolean
  /** A `web_search` call's results as a list under its row (default true). */
  showSearchResults?: boolean
  /** The subagent tree under the step that started it (default true). */
  showSubagents?: boolean
  /**
   * What the run generated, in the answer: images inline, audio as a player - and the
   * transcripts of audio files, folded (default true). Needs `files` to show the bytes.
   */
  showMedia?: boolean
  /**
   * The files an answer wrote to the workspace, as chips under it - open (an inline preview;
   * an `.html` file in a sandboxed frame) and download (default true). Needs `files`.
   */
  showFileChips?: boolean
  /**
   * The workspace files a finished answer NAMES without having written them - a path in an
   * inline code span or a Markdown link (`pathsNamedIn`): an attachment, a picture of an earlier
   * turn, a file a search found - as chips under it, after the written ones ("2 files in this
   * answer"): only a path that is a file of `files` now, in the order named, at most 12; a
   * picture opens in the image viewer. Default: `showFileChips` (a host that hides file chips
   * gets no new ones). A file the answer wrote is left out only while its written chip is shown.
   * Needs `files`.
   */
  showNamedFiles?: boolean
  /** The workspace generated and written files are read from (the core's `VirtualFileSystem`). */
  files?: VirtualFileSystem
  /** How an `.html` file is previewed (see `FileChips`); `false` shows HTML as source only. */
  htmlPreview?: FileChipsProps['htmlPreview']
  /** Adds a "Show in Files" link above the chips; given those files' paths. */
  onShowFiles?: (paths: string[]) => void
  /** A file chip; `fallback` is the built-in one. */
  renderFile?: (file: WrittenFileView, message: ChatMessage, fallback: ReactNode) => ReactNode
  /** A text file rendered your way (Markdown through your renderer); `undefined` = as source. */
  renderFileContent?: FileChipsProps['renderFileContent']
  /** A generated file; `fallback` is the built-in image / player / chip. */
  renderMedia?: (media: MediaView, message: ChatMessage, fallback: ReactNode) => ReactNode
  /** A node of the subagent tree (gets the built-in `<li>` as `fallback`). */
  renderSubagent?: RenderSubagent
  /** Give a running subagent a stop button (`useAgent().stopSubagent`). */
  onStopSubagent?: (id: string) => void
  /** Open the activity of finished answers too (default: only while it runs). */
  activityOpen?: boolean
  /** Extra content under the latest assistant turn while it streams (plan thought, …). */
  liveExtra?: ReactNode
  /**
   * A message's text — e.g. through your markdown renderer. Default: plain
   * text, line breaks kept.
   */
  renderContent?: (message: ChatMessage) => ReactNode
  /** A whole message; `fallback` is the built-in one, to wrap or ignore. */
  renderMessage?: (message: ChatMessage, fallback: ReactNode) => ReactNode
  /** An attachment shown with a message (thumbnail / chip by default). */
  renderAttachment?: (attachment: ChatAttachment, message: ChatMessage) => ReactNode
  /**
   * A Listen button on each finished answer - one reading at a time, with Pause / Resume / Stop
   * (default: none).
   */
  readAloud?: ReadAloudOptions
  /** Voice turn by turn: its reading of the answers. */
  turns?: ChatTurnsReading
  /**
   * The controller's `markHeard`: "Finish reading" outside the mode reads the rest with `readAloud`
   * and takes the mark away (`ChatMessage.heardUpTo`). Without it the mark is only shown.
   */
  onHeard?: (messageId: string, offset: number | undefined) => void
  /** Tool calls inside the activity. */
  renderToolCall?: RenderToolCall
  /**
   * A tool call as a card in the answer itself - outside the folded activity, above the text -
   * for the calls the user should see without opening it (a fact remembered, an order placed):
   * return a node for those (`<MemoryCard>` is one), `null` / `undefined` for the rest. Called for
   * every tool call of an assistant turn, in order; nothing is drawn without it.
   */
  renderToolCard?: (call: ToolCallView, message: ChatMessage) => ReactNode
  /** Draw the tool cards (default true; needs `renderToolCard`). */
  showToolCards?: boolean
  /**
   * The MCP Apps an answer's tool calls came with (`message.apps`), drawn between its activity
   * and its text. `<AgentChat mcpApps>` passes `<McpAppFrame>`; without this prop none is drawn.
   */
  renderApp?: (app: AppView, message: ChatMessage) => ReactNode
  /** Draw the apps of an answer (default true; needs `renderApp`). */
  showApps?: boolean
  /**
   * How a picture (an attachment, a generated image, an image a tool returned) opens: in the
   * image viewer over the chat (default true), or - `false` - as a link in a new tab.
   */
  imageViewer?: boolean
  /** The viewer drawn your way; `fallback` is the built-in `<ImageViewer>`. */
  renderImageViewer?: RenderImageViewer
  labels?: AgentLabelsOverride
  className?: string
}

/** "in 12k · out 456 · think 120 · cached 9k · 4.2 s" for one answer, in the words of `labels`. */
export const usageLine = (
  usage: IUsage | undefined,
  durationMs?: number,
  labels: Pick<
    AgentLabels,
    'tokensIn' | 'tokensOut' | 'tokensThink' | 'tokensCached'
  > = defaultLabels,
): string => {
  const parts: string[] = []
  if (usage && usage.totalTokens > 0) {
    parts.push(
      `${labels.tokensIn} ${formatTokens(usage.inputTokens)}`,
      `${labels.tokensOut} ${formatTokens(usage.outputTokens)}`,
    )
    if (usage.reasoningTokens)
      parts.push(`${labels.tokensThink} ${formatTokens(usage.reasoningTokens)}`)
    if (usage.cachedInputTokens)
      parts.push(`${labels.tokensCached} ${formatTokens(usage.cachedInputTokens)}`)
  }
  if (durationMs !== undefined) parts.push(formatDuration(durationMs))
  return parts.join(' · ')
}

/** A recorded length worth showing: a number of milliseconds, under a day. */
const lengthOf = (ms: unknown): number | undefined =>
  typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && ms < 86_400_000 ? ms : undefined

/**
 * Chrome's recordings (WebM from `MediaRecorder`) carry no duration: the native player shows
 * 0:00 and cannot seek until the media was read to its end. Seeking far past the end makes the
 * browser read it and set the duration; then it goes back to the start. Only for such a file.
 */
export const settleAudioDuration = (el: HTMLAudioElement): void => {
  if (el.duration !== Infinity) return
  const back = () => {
    if (!Number.isFinite(el.duration)) return
    el.removeEventListener('durationchange', back)
    el.removeEventListener('timeupdate', back)
    el.currentTime = 0
  }
  el.addEventListener('durationchange', back)
  el.addEventListener('timeupdate', back)
  el.currentTime = Number.MAX_SAFE_INTEGER
}

/**
 * An attached audio file (a voice message) as a player, read from the workspace, with its length
 * as the recorder measured it (`audioDuration`).
 */
const AttachedAudio = ({
  attachment: a,
  files,
  labels,
}: {
  attachment: ChatAttachment
  files?: VirtualFileSystem
  labels?: AgentLabelsOverride
}) => {
  const L = useLabels(labels)
  const type = a.mediaType.toLowerCase().split(';')[0].trim()
  const url = useFileUrl(files, a.path ?? '', files && a.path ? type : undefined)
  const length = lengthOf(a.durationMs)
  const said = length !== undefined ? L.audioDuration(formatClock(length)) : undefined
  return url ? (
    <span className="awr-media awr-media--audio awr-msg__audio" title={a.path ?? a.name}>
      <audio
        className="awr-media__audio"
        controls
        preload="metadata"
        src={url}
        aria-label={said ? `${L.audioAttachment(a.name)} (${said})` : L.audioAttachment(a.name)}
        onLoadedMetadata={(e) => settleAudioDuration(e.currentTarget)}
      />
      {said && (
        <span className="awr-msg__audiolen" aria-hidden="true">
          {said}
        </span>
      )}
    </span>
  ) : (
    <span className="awr-chip awr-file" title={a.path ?? a.mediaType}>
      <WaveIcon size={13} /> {a.name}
      {said ? ` · ${said}` : ''}
    </span>
  )
}

/**
 * The built-in attachment: an image thumbnail (opens in the viewer), an audio file as a player
 * (with `files` and the file's workspace path: read into a `blob:` URL; else a chip with its
 * length), or a file chip.
 */
export const AttachmentView = ({
  attachment: a,
  files,
  labels,
}: {
  attachment: ChatAttachment
  files?: VirtualFileSystem
  labels?: AgentLabelsOverride
}) =>
  mediaFamilyOf(a.mediaType) === 'audio' ? (
    <AttachedAudio attachment={a} files={files} labels={labels} />
  ) : a.dataUrl && a.mediaType.startsWith('image/') ? (
    <ImageThumb
      src={a.dataUrl}
      name={a.path ?? a.name}
      alt={a.name}
      imgClassName="awr-thumb awr-thumb--msg"
      title={a.path ?? a.name}
    />
  ) : (
    <span className="awr-chip awr-file" title={a.path ?? a.mediaType}>
      <FileIcon size={13} /> {a.name}
    </span>
  )

type ToolCard = { key: string; node: ReactNode }

/** No card: one list for every answer without one, so that its row is not drawn again for it. */
const NO_CARDS: ToolCard[] = []

/** The cards the host draws for an answer's tool calls (`renderToolCard`): only what it returned. */
const toolCardsOf = (
  m: ChatMessage,
  render: (call: ToolCallView, message: ChatMessage) => ReactNode,
): ToolCard[] => {
  const cards = (m.steps ?? []).flatMap((step, s) =>
    step.toolCalls.flatMap((call, c) => {
      const node = render(call, m)
      return node === null || node === undefined || node === false
        ? []
        : [{ key: `${s}:${c}`, node }]
    }),
  )
  return cards.length > 0 ? cards : NO_CARDS
}

const toolCallCount = (m: ChatMessage): number =>
  (m.steps ?? []).reduce((n, s) => n + s.toolCalls.length, 0)

/**
 * A graph's visits in an answer's activity, in the order they ran: each a button that opens the
 * graph sheet at that visit (its input, steps, answer, route, error in full).
 */
const GraphVisitRows = ({
  graph,
  onOpen,
  L,
}: {
  graph: GraphView
  onOpen?: (focus: { nodeId: string; visit: number }) => void
  L: AgentLabels
}) => {
  const definition = graph.versions[graph.versions.length - 1]?.definition
  const nameOf = (id: string) => definition?.nodes.find((n) => n.id === id)?.name || id
  if (!graph.run.visits.length) return null
  return (
    <ol className="awr-graphvisits">
      {graph.run.visits.map((v) => {
        const body = (
          <>
            <span className="awr-graphvisits__name">
              {L.graphVisitOf(nameOf(v.nodeId), v.visit)}
            </span>
            <span className={`awr-graphvisits__state awr-graphvisits__state--${v.status}`}>
              {L.graphRunStatus[v.status]}
            </span>
            {v.route && (
              <span className="awr-graphvisits__route">{L.graphVisitRoute(v.route)}</span>
            )}
            {v.error && <span className="awr-graphvisits__error">{v.error}</span>}
          </>
        )
        return (
          <li key={`${v.nodeId}#${v.visit}`}>
            {onOpen ? (
              <button
                type="button"
                className="awr-graphvisits__row"
                data-node={v.nodeId}
                data-visit={v.visit}
                onClick={() => onOpen({ nodeId: v.nodeId, visit: v.visit })}
              >
                {body}
              </button>
            ) : (
              <div className="awr-graphvisits__row">{body}</div>
            )}
          </li>
        )
      })}
    </ol>
  )
}

const activitySummary = (
  m: ChatMessage,
  showToolCalls: boolean,
  showLearned: boolean,
  showTiers: boolean,
  showFileChips: boolean,
  L: AgentLabels,
  showApps = false,
): string => {
  const steps = m.steps ?? []
  // A graph's run: its visits and the agents (nodes) that ran - its steps are theirs.
  const visits = m.graph?.run.visits
  const parts = visits
    ? [L.graphVisits(visits.length), L.agents(new Set(visits.map((v) => v.nodeId)).size)]
    : [L.steps(steps.length)]
  if (showToolCalls) {
    parts.push(
      L.toolCalls(
        toolCallCount(m) + (visits ?? []).reduce((n, v) => n + (v.tools?.length ?? 0), 0),
      ),
    )
  }
  const escalations = steps.reduce((n, s) => n + (s.escalations?.length ?? 0), 0)
  if (showTiers && escalations > 0) parts.push(L.escalations(escalations))
  if (m.subagents?.length && !visits) parts.push(L.subagents(m.subagents.length))
  if (m.skills?.length) parts.push(L.skillsUsed(m.skills.join(', ')))
  if (showLearned && m.learned?.length) parts.push(L.learnedNow(m.learned.join(', ')))
  if (showLearned && m.fetches?.length) parts.push(L.fetches(m.fetches.length))
  if (showFileChips && m.writtenFiles?.length) parts.push(L.filesCount(m.writtenFiles.length))
  if (showApps && m.apps?.length) parts.push(L.appsCount(m.apps.length))
  return parts.join(' · ')
}

/**
 * The messages that arrived live (a turn begun), which rise in (`awr-msg--enter`): never those
 * drawn at the first render or a saved chat opened (`enteringMessageIds`). Once given, the class
 * stays with its message - a later render never cuts its animation short or restarts it.
 */
const useEnteringMessages = (messages: readonly ChatMessage[]): ReadonlySet<string> => {
  const seen = useRef<readonly string[] | undefined>(undefined)
  const entered = useRef(new Set<string>())
  const ids = messages.map((m) => m.id)
  const before = seen.current
  if (!before || before.length !== ids.length || before.some((id, i) => id !== ids[i])) {
    const fresh = enteringMessageIds(before, messages)
    for (const id of entered.current) if (!ids.includes(id)) entered.current.delete(id)
    for (const id of fresh) entered.current.add(id)
    seen.current = ids
  }
  return entered.current
}

/** What the rows' Listen buttons call: one object for the list's life. */
type Listen = Pick<UseReadAloudReturn, 'start' | 'pause' | 'resume' | 'stop'> & {
  /** The words read of an answer (`ReadAloudOptions.textOf`), asked at the click. */
  textOf: (message: ChatMessage, L: AgentLabels) => string
}

/** The switches of the list a row reads, their defaults resolved by `MessageList`. */
type RowSwitch =
  | 'showGraph'
  | 'showActivity'
  | 'showToolCalls'
  | 'showUsage'
  | 'showThoughts'
  | 'showNotes'
  | 'showLearned'
  | 'showTiers'
  | 'showReplanFailed'
  | 'showDecisions'
  | 'showSearchResults'
  | 'showSubagents'
  | 'showMedia'
  | 'showFileChips'
  | 'showNamedFiles'
  | 'showApps'
  | 'activityOpen'

/** The list's props a row reads - each given only to a message that can use it. */
type RowProp =
  | 'files'
  | 'htmlPreview'
  | 'labels'
  | 'liveExtra'
  | 'onOpenGraph'
  | 'onShowFiles'
  | 'onStopSubagent'
  | 'renderApp'
  | 'renderAttachment'
  | 'renderContent'
  | 'renderFile'
  | 'renderFileContent'
  | 'renderMedia'
  | 'renderSubagent'
  | 'renderToolCall'

type MessageColumnProps = Required<Pick<MessageListProps, RowSwitch>> &
  Pick<MessageListProps, RowProp> & {
    message: ChatMessage
    L: AgentLabels
    cards: ToolCard[]
    /** A finished answer that can be read aloud; the rest says where its reading is. */
    listen?: Listen
    mine: boolean
    readingState?: ReadAloudState
    readingFailed?: UseReadAloudReturn['failed']
    /** Where the answer is cut: its reading stopped there, or went on from there. */
    mark?: number
    /** Read on from the mark now. */
    resumed?: boolean
    /** This answer is the one the mode reads. */
    playing?: boolean
    onFinish?: (message: ChatMessage) => void
    /** The mode reads: there is no pause, only stop (and on from there). */
    noPause?: boolean
  }

/**
 * What is inside one message's element. Drawn again only when one of its props is another one: the
 * reducer keeps the object of a message that did not change, so a streamed token draws the answer
 * it belongs to and none of the earlier ones. (The element itself is the list's: a host's
 * `renderMessage` is asked for every message at every draw of the list, and gets it as before.)
 */
const MessageColumn = memo(
  ({
    message: m,
    L,
    cards,
    listen,
    mine,
    readingState,
    readingFailed,
    mark,
    resumed,
    playing,
    onFinish,
    noPause,
    files,
    htmlPreview,
    labels,
    liveExtra,
    onOpenGraph,
    onShowFiles,
    onStopSubagent,
    renderApp,
    renderAttachment,
    renderContent,
    renderFile,
    renderFileContent,
    renderMedia,
    renderSubagent,
    renderToolCall,
    showGraph,
    showActivity,
    showToolCalls,
    showUsage,
    showThoughts,
    showNotes,
    showLearned,
    showTiers,
    showReplanFailed,
    showDecisions,
    showSearchResults,
    showSubagents,
    showMedia,
    showFileChips,
    showNamedFiles,
    showApps,
    activityOpen,
  }: MessageColumnProps) => {
    const steps = m.steps ?? []
    const hasActivity =
      showActivity &&
      (steps.length > 0 ||
        (m.subagents?.length ?? 0) > 0 ||
        (m.graph?.run.visits.length ?? 0) > 0 ||
        (m.pending && !!liveExtra) ||
        (showDecisions && (m.decisions?.length ?? 0) > 0))
    const usage = showUsage ? usageLine(m.usage, m.durationMs, L) : ''
    const body = (content: string) =>
      renderContent ? renderContent(content === m.content ? m : { ...m, content }) : content
    // Where the reading stopped. The text is whole: only the voice stopped.
    const [read, unread] =
      mark !== undefined && m.content ? splitAtHeard(m.content, mark) : ['', '']
    return (
      <div className="awr-msg__col">
        {m.role === 'assistant' && m.graph && showGraph && onOpenGraph && (
          <button type="button" className="awr-graph-open" onClick={() => onOpenGraph(m.id)}>
            <BotIcon size={14} /> {L.graphOpen} ·{' '}
            {L.graphVersion(m.graph.versions[m.graph.versions.length - 1]?.version ?? 1)}
          </button>
        )}
        {m.role === 'assistant' && hasActivity && (
          <details className="awr-activity" open={m.pending || activityOpen}>
            <summary className="awr-activity__summary">
              {activitySummary(
                m,
                showToolCalls,
                showLearned,
                showTiers,
                showFileChips,
                L,
                showApps && Boolean(renderApp),
              )}
            </summary>
            {m.pending && liveExtra}
            {!m.pending &&
              showDecisions &&
              m.decisions?.map((d, i) => (
                <p
                  key={i}
                  className={`awr-step__decision${d.accepted ? '' : ' awr-step__decision--fallback'}`}
                >
                  {decisionNote(d, L)}
                </p>
              ))}
            {m.graph && (
              <GraphVisitRows
                graph={m.graph}
                L={L}
                {...(showGraph && onOpenGraph
                  ? { onOpen: (focus) => onOpenGraph(m.id, focus) }
                  : {})}
              />
            )}
            <StepList
              steps={steps}
              subagents={m.graph ? undefined : m.subagents}
              approvals={m.approvals}
              notes={m.notes}
              showNotes={showNotes}
              onStopSubagent={m.pending ? onStopSubagent : undefined}
              showToolCalls={showToolCalls}
              showUsage={showUsage}
              showThoughts={showThoughts}
              showTiers={showTiers}
              showReplanFailed={showReplanFailed}
              showDecisions={showDecisions}
              showSearchResults={showSearchResults}
              showSubagents={showSubagents}
              renderToolCall={renderToolCall}
              renderSubagent={renderSubagent}
              labels={labels}
            />
            {showLearned && m.fetches?.length ? (
              <ul className="awr-fetches">
                {m.fetches.map((f, i) => (
                  <li key={i} className={`awr-fetch${f.allowed ? '' : ' awr-fetch--refused'}`}>
                    <GlobeIcon size={12} /> <code>{f.url}</code>{' '}
                    <span className="awr-fetch__result">
                      {f.allowed ? (f.status ?? 'ok') : L.fetchRefused(f.reason ?? '')}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {showLearned && m.learned?.length ? (
              <p className="awr-learned">
                <BookIcon size={12} /> {L.learnedNow(m.learned.join(', '))}
              </p>
            ) : null}
            {showThoughts && m.reasoning?.trim() && (
              <details className="awr-thought">
                <summary>
                  <BrainIcon size={13} /> {L.answerThoughts}
                </summary>
                <p className="awr-thought__text">{m.reasoning.trim()}</p>
              </details>
            )}
          </details>
        )}
        {cards.length > 0 && (
          <div className="awr-msg__cards">
            {cards.map((card) => (
              <div key={card.key} className="awr-msg__card">
                {card.node}
              </div>
            ))}
          </div>
        )}
        {showApps && renderApp && m.role === 'assistant' && m.apps?.length ? (
          <div className="awr-msg__apps">
            {m.apps.map((app) => (
              <div key={app.id} className="awr-msg__app">
                {renderApp(app, m)}
              </div>
            ))}
          </div>
        ) : null}
        {showMedia && m.transcripts?.length ? (
          <div className="awr-msg__transcripts">
            {m.transcripts.map((t, i) => (
              <TranscriptBlock key={i} transcript={t} labels={labels} />
            ))}
          </div>
        ) : null}
        {(m.content || m.pending || !m.attachments?.length) && (
          <div className={`awr-msg__bubble${playing ? ' is-reading' : ''}`} dir="auto">
            {m.content ? (
              read && unread ? (
                <>
                  {body(read)}
                  <div className="awr-readmark">
                    {resumed ? L.turns.continuingFromHere : L.turns.readUpToHere}
                  </div>
                  <div className={resumed ? undefined : 'awr-unread'}>{body(unread)}</div>
                </>
              ) : (
                body(m.content)
              )
            ) : m.stopped && !m.pending ? (
              <span className="awr-msg__stopped">{L.answerStopped}</span>
            ) : null}
            {m.pending && !m.content && <SpinnerIcon size={14} className="awr-msg__pending" />}
            {m.interrupted && (
              <span className="awr-msg__stopped awr-msg__interrupted">{L.answerInterrupted}</span>
            )}
          </div>
        )}
        {/* Listen right under the text it reads - not under a picture, a file or an
          attachment of the answer, where it looked like theirs. */}
        {listen && (
          <ReadAloudControl
            id={m.id}
            lang={m.lang}
            text={() => listen.textOf(m, L)}
            mine={mine}
            state={readingState}
            failed={readingFailed}
            reader={listen}
            labels={L}
            noPause={noPause}
            {...(onFinish ? { onFinish: () => onFinish(m) } : {})}
          />
        )}
        {showMedia && m.media?.length ? (
          <div className="awr-msg__media">
            {m.media.map((item, i) => {
              const built = <GeneratedMedia key={i} media={item} files={files} labels={labels} />
              return renderMedia ? (
                <span key={i} className="awr-msg__mediaitem">
                  {renderMedia(item, m, built)}
                </span>
              ) : (
                built
              )
            })}
          </div>
        ) : null}
        {showFileChips && m.role === 'assistant' && m.writtenFiles?.length ? (
          <FileChips
            written={m.writtenFiles}
            files={files}
            htmlPreview={htmlPreview}
            onShowFiles={onShowFiles}
            renderFile={renderFile ? (f, fallback) => renderFile(f, m, fallback) : undefined}
            renderFileContent={renderFileContent}
            labels={labels}
          />
        ) : null}
        {showNamedFiles && files && m.role === 'assistant' && !m.pending && m.content ? (
          <NamedFileChips
            text={m.content}
            files={files}
            // Left out: what has a chip of its own here - the written files while their
            // chips are shown, the media while they are.
            exclude={[
              ...(showFileChips ? (m.writtenFiles ?? []).map((f) => f.path) : []),
              ...(showMedia ? (m.media ?? []).map((x) => x.path) : []),
            ]}
            htmlPreview={htmlPreview}
            renderFile={renderFile ? (f, fallback) => renderFile(f, m, fallback) : undefined}
            renderFileContent={renderFileContent}
            labels={labels}
          />
        ) : null}
        {m.attachments?.length ? (
          <div
            className="awr-msg__attachments"
            role="group"
            // A message of attachments only has no text: the group says what it is.
            aria-label={
              m.content.trim()
                ? L.attachments
                : attachmentsText(m.attachments, { voiceMessage: L.voiceMessage })
            }
          >
            {m.attachments.map((a, i) => (
              <span key={i} className="awr-msg__attachment">
                {renderAttachment ? (
                  renderAttachment(a, m)
                ) : (
                  <AttachmentView attachment={a} files={files} labels={labels} />
                )}
              </span>
            ))}
          </div>
        ) : null}
        {m.role === 'assistant' && usage && !m.pending && (
          <div className="awr-msg__usage" title={L.usageTitle}>
            {usage}
          </div>
        )}
      </div>
    )
  },
)
MessageColumn.displayName = 'MessageColumn'

/**
 * A host's handler under one identity for as long as there is one: a row only calls it on a click,
 * so a new closure of the host's need not draw the rows again - and the latest one is called.
 */
const useHandler = <A extends unknown[]>(
  handler: ((...args: A) => void) | undefined,
): ((...args: A) => void) | undefined => {
  const latest = useRef(handler)
  latest.current = handler
  const [stable] = useState(
    () =>
      (...args: A) =>
        latest.current?.(...args),
  )
  return handler ? stable : undefined
}

/** `value`, or the one before while it says the same (a `{ scripts: true }` written in place). */
const useSameValue = <T,>(value: T): T => {
  const last = useRef(value)
  const was = last.current as Record<string, unknown>
  const is = value as Record<string, unknown>
  const same =
    was === is ||
    (typeof was === 'object' &&
      typeof is === 'object' &&
      !!was &&
      !!is &&
      Object.keys(was).length === Object.keys(is).length &&
      Object.keys(is).every((k) => Object.is(was[k], is[k])))
  if (!same) last.current = value
  return last.current
}

/**
 * The chat transcript. User turns show their text and attachments (image
 * thumbnails, file chips); every assistant turn keeps its own activity — the
 * steps with each tool call (≈tokens, duration, returned images), thoughts,
 * subagents, consent decisions — and the tokens it spent by kind. Every part
 * can be hidden, relabelled or rendered by the host.
 */
export const MessageList = ({
  messages,
  onOpenGraph,
  showGraph = true,
  empty,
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
  files,
  htmlPreview,
  onShowFiles,
  renderFile,
  renderFileContent,
  renderMedia,
  renderSubagent,
  onStopSubagent,
  activityOpen = false,
  liveExtra,
  renderContent,
  renderMessage,
  renderAttachment,
  renderToolCall,
  renderToolCard,
  showToolCards = true,
  renderApp,
  showApps = true,
  imageViewer = true,
  renderImageViewer,
  readAloud,
  turns,
  onHeard,
  labels,
  className,
}: MessageListProps) => {
  const L = useLabels(labels)
  const reader = useReadAloud(readAloud?.speak, readAloud?.lang)
  const entering = useEnteringMessages(messages)
  const openGraph = useHandler(onOpenGraph)
  const showFiles = useHandler(onShowFiles)
  const stopSubagent = useHandler(onStopSubagent)
  const preview = useSameValue(htmlPreview)
  const readAloudRef = useRef(readAloud)
  readAloudRef.current = readAloud
  const listen = useMemo<Listen>(
    () => ({
      start: reader.start,
      pause: reader.pause,
      resume: reader.resume,
      stop: reader.stop,
      textOf: (m, L) =>
        readAloudRef.current?.textOf
          ? readAloudRef.current.textOf(m)
          : speakableText(m.content, { code: L.readAloudCode }),
    }),
    // `pause` / `resume` are new functions each render that do the same (they read a ref).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reader.start, reader.stop],
  )
  // While voice turn by turn is on, the answers are read by it: it listens meanwhile, and knows
  // how far it got.
  const inMode = turns?.on === true
  const readInMode = useHandler(turns?.read)
  const stopInMode = useHandler(turns?.stop)
  const listenInMode = useMemo<Listen>(
    () => ({
      start: (id) => readInMode?.(id),
      stop: () => stopInMode?.(),
      pause: () => {},
      resume: () => {},
      textOf: () => '',
    }),
    [readInMode, stopInMode],
  )
  const finish = useHandler((m: ChatMessage) => {
    if (turns?.on) return turns.finish(m.id)
    if (!readAloud || m.heardUpTo === undefined) return
    const rest = speakableText(m.content.slice(m.heardUpTo), { code: L.readAloudCode })
    reader.start(m.id, rest, m.lang)
    onHeard?.(m.id, undefined)
  })
  if (messages.length === 0) {
    return empty ? <div className="awr-messages__empty">{empty}</div> : null
  }
  return (
    <TranscriptContext
      imageViewer={imageViewer}
      renderImageViewer={renderImageViewer}
      // One listing of the workspace for every answer's chips, not one per answer.
      files={showFileChips || showNamedFiles ? files : undefined}
      // A link to a workspace file in an answer (`WorkspaceFileLink`) previews as the chips do.
      htmlPreview={preview}
      renderFileContent={renderFileContent}
    >
      <div className={['awr-messages', className].filter(Boolean).join(' ')}>
        {messages.map((m) => {
          const assistant = m.role === 'assistant'
          const calls = (m.steps ?? []).some((step) => step.toolCalls.length > 0)
          const readable = Boolean(
            (readAloud || inMode) && assistant && m.content && !m.pending && !m.error,
          )
          const playing = inMode && turns.current?.messageId === m.id
          const mine = readable && (inMode ? playing : reader.current === m.id)
          // The mark: where the reading stopped, or - read on now - where it went on from.
          const from = playing && turns.current!.from > 0 ? turns.current!.from : undefined
          const mark = turns?.showReadMark === false ? undefined : (from ?? m.heardUpTo)
          const canFinish =
            readable &&
            !mine &&
            m.heardUpTo !== undefined &&
            turns?.showFinishReading !== false &&
            (inMode || Boolean(onHeard))
          const column = (
            <MessageColumn
              message={m}
              L={L}
              labels={labels}
              files={files}
              // Asked at every draw of the list, as before: its cards may read what no prop says.
              cards={
                showToolCards && renderToolCard && assistant
                  ? toolCardsOf(m, renderToolCard)
                  : NO_CARDS
              }
              // A prop only some messages read goes to those: a host's new closure then draws
              // again the messages it can change, and no other.
              renderContent={m.content ? renderContent : undefined}
              renderAttachment={m.attachments?.length ? renderAttachment : undefined}
              renderMedia={m.media?.length ? renderMedia : undefined}
              renderApp={m.apps?.length ? renderApp : undefined}
              renderToolCall={calls ? renderToolCall : undefined}
              renderSubagent={m.subagents?.length ? renderSubagent : undefined}
              renderFile={assistant ? renderFile : undefined}
              renderFileContent={assistant ? renderFileContent : undefined}
              htmlPreview={assistant ? preview : undefined}
              onShowFiles={assistant ? showFiles : undefined}
              onOpenGraph={m.graph ? openGraph : undefined}
              onStopSubagent={m.pending ? stopSubagent : undefined}
              liveExtra={m.pending ? liveExtra : undefined}
              listen={readable ? (inMode ? listenInMode : listen) : undefined}
              mine={mine}
              readingState={mine ? (inMode ? 'playing' : reader.state) : undefined}
              readingFailed={
                readable && !inMode && reader.failed?.id === m.id ? reader.failed : undefined
              }
              mark={mark}
              resumed={from !== undefined}
              playing={playing && turns.showPlayingMark !== false}
              onFinish={canFinish ? finish : undefined}
              noPause={inMode}
              showGraph={showGraph}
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
              showApps={showApps}
              activityOpen={activityOpen}
            />
          )
          const node = (
            <div
              key={m.id}
              data-awr-message={m.id}
              className={`awr-msg awr-msg--${m.role}${m.error ? ' awr-msg--error' : ''}${m.pending ? ' is-pending' : ''}${m.interrupted ? ' awr-msg--interrupted' : ''}${entering.has(m.id) ? ' awr-msg--enter' : ''}`}
            >
              {column}
            </div>
          )
          return renderMessage ? (
            <div key={m.id} data-awr-message={m.id}>
              {renderMessage(m, node)}
            </div>
          ) : (
            node
          )
        })}
      </div>
    </TranscriptContext>
  )
}

/** What the transcript's parts share: how a picture opens, and ONE listing of the workspace. */
const TranscriptContext = ({
  imageViewer,
  renderImageViewer,
  files,
  htmlPreview,
  renderFileContent,
  children,
}: {
  imageViewer: boolean
  renderImageViewer?: RenderImageViewer
  files?: VirtualFileSystem
  children: ReactNode
} & WorkspacePreviewSettings) => (
  <ImageViewerProvider enabled={imageViewer} render={renderImageViewer}>
    <WorkspaceListingProvider
      files={files}
      htmlPreview={htmlPreview}
      renderFileContent={renderFileContent}
    >
      {children}
    </WorkspaceListingProvider>
  </ImageViewerProvider>
)

/** An answer's Listen button, and Pause / Resume / Stop while it is the one read. */
const ReadAloudControl = ({
  id,
  lang,
  text,
  mine,
  state,
  failed,
  reader,
  labels: L,
  onFinish,
  noPause,
}: {
  id: string
  /** The language the answer was written in, where the chat kept it. */
  lang?: string
  /** Read at the click, not at every render. */
  text: () => string
  /** This message is the one being read; `state`: where that is. */
  mine: boolean
  state: ReadAloudState | undefined
  failed: UseReadAloudReturn['failed']
  reader: Listen
  labels: AgentLabels
  /** "Finish reading", beside Listen. */
  onFinish?: () => void
  noPause?: boolean
}) => {
  return (
    <div className="awr-readaloud" data-state={mine ? state : 'idle'}>
      {!mine && onFinish && (
        <button type="button" className="awr-linkbtn awr-readaloud__btn" onClick={onFinish}>
          <PlayIcon size={14} /> {L.turns.finishReading}
        </button>
      )}
      {!mine ? (
        <button
          type="button"
          className="awr-linkbtn awr-readaloud__btn"
          onClick={() => reader.start(id, text(), lang)}
          aria-label={L.readAloud}
        >
          <SpeakerIcon size={14} /> {L.readAloud}
        </button>
      ) : (
        <>
          {noPause ? null : state === 'loading' ? (
            <span className="awr-readaloud__status" role="status">
              <SpinnerIcon size={14} /> {L.readAloudLoading}
            </span>
          ) : state === 'paused' ? (
            <button
              type="button"
              className="awr-linkbtn awr-readaloud__btn"
              onClick={reader.resume}
              aria-label={L.readAloudResume}
            >
              <PlayIcon size={14} /> {L.readAloudResume}
            </button>
          ) : (
            <button
              type="button"
              className="awr-linkbtn awr-readaloud__btn"
              onClick={reader.pause}
              aria-label={L.readAloudPause}
            >
              <PauseIcon size={14} /> {L.readAloudPause}
            </button>
          )}
          <button
            type="button"
            className="awr-linkbtn awr-readaloud__btn"
            onClick={reader.stop}
            aria-label={L.readAloudStop}
          >
            <StopIcon size={14} /> {L.readAloudStop}
          </button>
        </>
      )}
      {failed && (
        <span className="awr-readaloud__error" role="alert">
          {failed.message ?? L.readAloudFailed}
        </span>
      )}
    </div>
  )
}
