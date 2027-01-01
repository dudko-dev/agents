import {
  useCallback,
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { stopDeviceImage, useDeviceImageProgress } from '../device-models/client.ts'
import { DEVICE_MODELS } from '../device-models/models.ts'
import { blockedSite } from '../agent/site-keys.ts'
import { deviceSpeakerOf } from '../agent/speaker.ts'
import type {
  AgentChatTurns,
  AgentChatVoice,
  ApprovalView,
  ComposerModelOption,
  HostSettingsHandle,
  McpAppsConnectionLike,
  SubagentNode,
  UseAgentReturn,
  UseChatHistoryReturn,
} from '@dudko.dev/agent-web-react'
import {
  AgentChat,
  MemoryCard,
  SubagentRow,
  createAudioSpeaker,
  createBrowserSpeaker,
  createRecordingRecognizer,
  speechSynthesisSupported,
} from '@dudko.dev/agent-web-react'
import { Markdown, isMarkdownPath } from '@dudko.dev/agent-web-react/markdown'
import type { McpElicitationResult, PendingElicitation } from '@dudko.dev/agent-web-react/mcp'
import { APP_SANDBOX } from '../mcp/app-sandbox.ts'
import {
  VoiceModelRefused,
  readingQueue,
  synthesizeWith,
  transcribeWith,
  withReadFallback,
} from '../agent/voice.ts'
import { MAKE_VOICE_TOOL, madeVoiceOf } from '../voice-clone/tool.ts'
import { transcribeOnDeviceWith } from '../device-models/adapters.ts'
import {
  lessonEventOf,
  lessonTextOf,
  lessonUndoStateOf,
  memoryEventOf,
  undoLesson,
  undoMemory,
  undoStateOf,
  type LessonEvent,
  type MemoryEvent,
} from '../memory/cards.ts'
import type { TaskRuns } from '../agent/runs.ts'
import type { Fact } from '../memory/facts.ts'
import type { LessonsSnapshot, LessonsStore } from '../memory/lesson-store.ts'
import type { FactsStore } from '../memory/store.ts'
import { readSettings } from '../state/settings.ts'
import { getCredential } from '../state/vault.ts'
import type { ChatVoice } from '../state/use-voice.ts'
import type { TalkSettings } from './settings/ConversationBlock.tsx'
import type { Pending } from '../capabilities/route.ts'
import { memoryProblem } from './settings/memory-text.ts'
import { HeldAttachments, createAttachConverter, keepSentAttachments } from '../files/attach.ts'
import { fileProblemMessage } from '../files/errors.ts'
import { FILE_LIMITS } from '../files/limits.ts'
import { ScanReadings } from '../files/scan-reading.ts'
import type { Workspace, WriteFailure } from '../files/workspace.ts'
import { useI18n } from '../i18n/react.tsx'
import type { HelperProfile } from '../agent/helpers.ts'
import type { ChatThinking } from '../agent/thinking-levels.ts'
import { thinkingWordOf } from '../i18n/agent-labels.ts'
import type { ThinkingChoice } from '@dudko.dev/agent-web-ui'
import { TIERS, type Tier } from '../models/families.ts'
import { QUICK, menuRows, parseQuickId, quickModelId } from '../models/quick.ts'
import type { ProviderListing, RolePicks } from '../models/rank.ts'
import { providersOf, runFacts, type RoleModel } from '../models/roles.ts'
import { UNFIT_TEXT, chatList, hiddenModels, unfitReason } from '../models/fitness.ts'
import { ModelPicker, PICKER_FROM, pickerModelsOf, usePickerLists } from './ModelPicker.tsx'
import type { UnavailableModel } from '../agent/use-unavailable.ts'
import type { SearchFailure } from '../agent/search.ts'
import type { MessageKey } from '../i18n/en.ts'
import { modelsStore, voiceModelsOf } from '../models/store.ts'
import { PROVIDERS } from '../providers/registry.ts'
import {
  isMarkerOnly,
  MARKER,
  toUserError,
  windowWords,
  type RunErrorContext,
} from '../providers/user-error.ts'
import { toRunError } from '../providers/run-error.ts'
import { historyFits, knownRunWindow, knownWindow } from '../agent/fit-history.ts'
import type { TuneFocus } from '../nav.ts'
import type { useFitHistory } from '../agent/use-fit-history.ts'
import { unwrittenClaims, writtenPaths } from '../agent/unwritten-claim.ts'
import {
  isOwnEndpoint,
  isServerProvider,
  type ModelInfo,
  type ProviderId,
} from '../providers/types.ts'
import { formatTokens, type Translate } from '../i18n/format.ts'
import { runWindow } from '../models/tiers.ts'
import type { useInstall } from '../pwa/use-install.ts'
import { host } from '#app-host'
import type { Conversation, TurnMode } from '../voice-chat/index.ts'
import { InstallButton } from './Install.tsx'
import { GearIcon, InfoIcon, Mark } from './Mark.tsx'
import { HTML_PREVIEW } from './html-preview.ts'
import { keepPanelPrefs, readPanelPrefs } from '../state/panel-prefs.ts'
import { SvgPicture } from './SvgPicture.tsx'
import { WorkspacePanel } from './WorkspacePanel.tsx'
import { openInStudio } from './open-in-studio.ts'
import { appearanceSkin, appearanceTheme, useAppearance } from './appearance.ts'
import { ChooseModelsNote, UnreadModelsNote } from './ModelsInUseNote.tsx'

// The graph sheet of an Orchestrator run: a chunk of its own, loaded when a graph is opened.
const GraphView = lazy(() => import('./GraphView.tsx'))

const SUGGESTIONS = ['chat.try1', 'chat.try2', 'chat.try3'] as const

/** Before the first message: a greeting, what the assistant is good at, three things to try. */
const EmptyState = ({
  onPick,
  disabled,
}: {
  onPick: (text: string) => void
  disabled: boolean
}) => {
  const { t } = useI18n()
  return (
    <div className="empty">
      <span className="empty__mark">
        <Mark size={40} />
      </span>
      <h2>{t('chat.emptyTitle')}</h2>
      <p>{t('chat.emptyLead')}</p>
      <ul className="empty__try" role="list">
        {SUGGESTIONS.map((key) => (
          <li key={key}>
            <button
              type="button"
              className="chip"
              disabled={disabled}
              onClick={() => onPick(t(key))}
            >
              {t(key)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Which field of a model's fine settings answers a run error: its window, or its output cap. */
const TUNE_FOR: Partial<Record<string, TuneFocus>> = {
  'err.runContext': 'window',
  'err.runContextNoSize': 'window',
  'err.runCutAssumed': 'window',
  'err.runCutOff': 'outputCap',
}

/**
 * A run's error in words of the catalog (`toUserError`) - never the provider's own text. One that
 * names the window or the output cap links straight to that model's fine settings, the field
 * focused.
 */
const RunError = ({
  content,
  run,
  model,
  onTune,
}: {
  content: string
  run: RunErrorContext | undefined
  /** The model the error names (the Smart role's). */
  model: { provider: ProviderId; id: string; label: string } | undefined
  onTune: (provider: ProviderId, model: string, focus?: TuneFocus) => void
}) => {
  const { t } = useI18n()
  const { key, params } = toRunError(content, run)
  const focus = TUNE_FOR[key]
  return (
    <>
      <p className="run-error">{t(key, params)}</p>
      {focus && model && (
        <button
          type="button"
          className="btn btn--small"
          data-testid="run-error-tune"
          onClick={() => onTune(model.provider, model.id, focus)}
        >
          {t('tune.openFor', { model: model.label })}
        </button>
      )}
    </>
  )
}

/** What a run's error names: the model that plans and answers, its window and server (`toUserError`). */
const runContextOf = (
  picks: RolePicks | undefined,
  overhead: number,
): Omit<RunErrorContext, 'firstTurn'> | undefined => {
  if (!picks) return undefined
  const { provider, model } = picks.smart
  const window = knownRunWindow(picks)
  return {
    model: model.label,
    ...(window ? { window } : {}),
    ...(model.windowAssumed ? { windowAssumed: true } : {}),
    ...(isOwnEndpoint(provider) ? { server: PROVIDERS[provider].label } : {}),
    overhead,
  }
}

/** A conversation fitted to a smaller window, or not: said above the composer until dismissed. */
const FitLine = ({ fit }: { fit: ReturnType<typeof useFitHistory> }) => {
  const { t } = useI18n()
  const notice = fit.notice
  if (!notice) return null
  const { outcome } = notice
  const window = windowWords(outcome.window)
  const text =
    outcome.kind === 'compacted'
      ? t('chat.fitDone', { model: notice.model, window, by: outcome.by })
      : outcome.kind === 'too-long'
        ? t('chat.fitTooLong', { model: notice.model, window, by: outcome.by })
        : outcome.kind === 'overhead'
          ? // The instructions and tools alone: not "too long", nothing to summarise.
            t(notice.onDevice ? 'chat.fitOverheadDevice' : 'chat.fitOverhead', {
              model: notice.model,
              window,
              tokens: windowWords(outcome.tokens),
            })
          : t('chat.fitNone', { model: notice.model, window })
  return (
    <p
      className="notice notice--bar"
      role="status"
      data-testid="fit-notice"
      data-kind={outcome.kind}
    >
      <InfoIcon />
      <span>{text}</span>
      <button type="button" className="btn btn--small" onClick={fit.dismiss}>
        {t('common.dismiss')}
      </button>
    </p>
  )
}

const UNAVAILABLE_TEXT = {
  unavailable: 'unavail.message',
  'no-balance': 'unavail.noBalance',
  refused: 'unavail.refused',
} as const

/**
 * A model that failed the run on its provider: which one, on which provider, its role (or the
 * helper it ran), why, and the way to Models to pick another. Never replaced silently.
 */
const Unavailable = ({
  models,
  onModels,
  named,
}: {
  models: UnavailableModel[]
  onModels: () => void
  /** Name the provider with the model (more than one is connected). */
  named: boolean
}) => {
  const { t } = useI18n()
  return (
    <div className="unavailable" role="alert">
      {models.map((m) => (
        <p key={`${m.provider}|${m.id}|${m.kind}`} className="notice" data-provider={m.provider}>
          <InfoIcon />
          <span>
            {t(UNAVAILABLE_TEXT[m.kind], {
              model: named ? `${m.label} · ${PROVIDERS[m.provider].label}` : m.label,
              provider: PROVIDERS[m.provider].label,
              tier:
                m.tiers.map((tier) => t(`tiers.${tier}`)).join(', ') ||
                m.helpers.map((h) => `${HELPER_NAME} ${h}`).join(', ') ||
                '—',
            })}
          </span>
        </p>
      ))}
      <button type="button" className="btn" onClick={onModels}>
        {t('unavail.action')}
      </button>
    </div>
  )
}

/** An image the provider refused to make: said in the UI's words (the marker's status), once. */
const ImageRefused = ({ markers }: { markers: string[] }) => {
  const { t } = useI18n()
  return (
    <div className="notices" role="alert">
      {markers.map((marker) => {
        const { key, params } = toUserError(marker)
        return (
          <p key={marker} className="notice">
            <InfoIcon />
            <span>{t('img.refused', { reason: t(key, params) })}</span>
          </p>
        )
      })}
    </div>
  )
}

/** Why a search did not run, in the catalog's words (the status where there was one). */
const searchReason = (f: SearchFailure): { key: MessageKey; params?: Record<string, string> } => {
  const status = f.status ? String(f.status) : ''
  switch (f.kind) {
    case 'quota':
      return { key: 'search.quota', params: { status: status || '429' } }
    case 'not-offered':
      return { key: 'search.notOffered', params: { status: status || '404' } }
    case 'disabled':
      return { key: 'search.disabled' }
    case 'refused':
      return { key: f.status === 403 ? 'err.forbidden' : 'err.unauthorized' }
    case 'no-balance':
      return { key: 'err.noBalance', params: { status: status || '402' } }
    case 'network':
      return { key: 'err.network' }
    case 'failed':
      return { key: 'err.server', params: { status: status || '—' } }
  }
}

/**
 * A web search of the run that did not run: with which model of which provider, why - a quota,
 * a model the key cannot use, the key, the account - and the way to Settings: Web search. The
 * answer went on without it; nothing is switched or retried by itself.
 */
const SearchFailed = ({
  failures,
  onSettings,
}: {
  failures: SearchFailure[]
  onSettings: () => void
}) => {
  const { t } = useI18n()
  return (
    <div className="unavailable" role="alert" data-testid="search-failed">
      {failures.map((f) => {
        const reason = searchReason(f)
        return (
          <p
            key={`${f.provider}|${f.model}|${f.kind}`}
            className="notice"
            data-provider={f.provider}
          >
            <InfoIcon />
            <span>
              {t('search.failed', {
                model: `${f.model} · ${PROVIDERS[f.provider].label}`,
                reason: t(reason.key, reason.params),
              })}
            </span>
          </p>
        )
      })}
      <button type="button" className="btn" onClick={onSettings}>
        {t('search.action')}
      </button>
    </div>
  )
}

/**
 * A voice backend Settings chose that is not ready (the capability registry's state): it never
 * runs - the chat says what is off until it is downloaded (or why it cannot run here), with the
 * way to Settings → Voice, where the download is the person's click. Dismissed for this page.
 */
const VoicePendingLine = ({
  pending,
  onSettings,
}: {
  pending: readonly Pending[]
  onSettings: () => void
}) => {
  const { t } = useI18n()
  const [dismissed, setDismissed] = useState<readonly string[]>([])
  const shown = pending.filter((p) => !dismissed.includes(`${p.capability}|${p.backend.id}`))
  if (!shown.length) return null
  return (
    <div className="unavailable" role="status" data-testid="voice-pending">
      {shown.map((p) => (
        <p
          key={`${p.capability}|${p.backend.id}`}
          className="notice"
          data-capability={p.capability}
          data-backend={p.backend.id}
          data-need={p.need}
        >
          <InfoIcon />
          <span>
            {p.need === 'setup'
              ? t('voice.pendingSetup', { model: p.backend.label })
              : t(p.capability === 'speech' ? 'voice.pendingRead' : 'voice.pendingStt', {
                  model: p.backend.label,
                })}
          </span>
        </p>
      ))}
      <button type="button" className="btn" onClick={onSettings}>
        {t('voice.pendingAction')}
      </button>
      <button
        type="button"
        className="btn btn--small"
        onClick={() =>
          setDismissed((d) => [...d, ...shown.map((p) => `${p.capability}|${p.backend.id}`)])
        }
      >
        {t('common.dismiss')}
      </button>
    </div>
  )
}

/**
 * A file the workspace could not keep (an attachment's copy, a file the assistant wrote): why, in
 * words - the size cap or the browser's storage - until dismissed.
 */
const WriteProblem = ({ files }: { files: Workspace }) => {
  const { t } = useI18n()
  const [failure, setFailure] = useState<WriteFailure | undefined>()
  useEffect(() => files.onWriteFailure(setFailure), [files])
  if (!failure) return null
  const said = fileProblemMessage(failure.problem, failure.path.split('/').pop() ?? failure.path)
  return (
    <p className="notice notice--bar" role="alert">
      <InfoIcon />
      <span>{t(said.key, said.params)}</span>
      <button type="button" className="btn btn--small" onClick={() => setFailure(undefined)}>
        {t('common.dismiss')}
      </button>
    </p>
  )
}

/**
 * A scan being read into the composer: "Reading the scan scan.pdf: page 3 of 20", and Stop - the
 * pages read so far go with the message, the note says which did not (`files/attach.ts`).
 */
/**
 * A picture being made on this device (`generate_image` "On this device", minutes, not seconds):
 * how far it is - the model loading, then the share of its image tokens made - with Stop, which
 * stops that picture only (its worker is terminated; the tool says it was stopped and the answer
 * goes on). The chat's own Stop stops it too.
 */
const DeviceImageLine = () => {
  const { t } = useI18n()
  const progress = useDeviceImageProgress()
  if (!progress) return null
  const percent = progress.total > 0 ? Math.floor((progress.done / progress.total) * 100) : 0
  return (
    <p className="notice notice--bar" role="status" data-testid="device-image-progress">
      <InfoIcon />
      <span>
        {progress.total > 0
          ? t('img.deviceMaking', { percent })
          : t('img.deviceLoading', { model: DEVICE_MODELS[progress.model].label })}
      </span>
      <button type="button" className="btn btn--small" onClick={() => stopDeviceImage()}>
        {t('od.stop')}
      </button>
    </p>
  )
}

const ScanReadingLine = ({ readings, chat }: { readings: ScanReadings; chat: string }) => {
  const { t } = useI18n()
  const snapshot = useCallback(() => readings.snapshot(chat), [readings, chat])
  const state = useSyncExternalStore(readings.subscribe, snapshot)
  if (!state) return null
  return (
    <p className="notice notice--bar" role="status" data-testid="scan-reading">
      <InfoIcon />
      <span>
        {t('pdf.scanReading', {
          name: state.name,
          page: Math.min(state.done + 1, state.total),
          total: state.total,
        })}
      </span>
      <button type="button" className="btn btn--small" onClick={() => readings.stop(chat)}>
        {t('pdf.scanStop')}
      </button>
    </p>
  )
}

/**
 * A fact the assistant saved, changed or forgot in an answer: the React package's card with its
 * text and Undo. Where it stands is read from the facts as stored (`undoStateOf`), so it holds after
 * a reload and follows another tab; an Undo that could not be done (a full memory) says why.
 */
const MemoryNote = ({
  event,
  facts,
  store,
}: {
  event: MemoryEvent
  facts: readonly Fact[]
  store: FactsStore
}) => {
  const { t, labels } = useI18n()
  const [problem, setProblem] = useState<string | undefined>()
  const state = undoStateOf(event, facts)
  return (
    <MemoryCard
      kind={event.kind}
      text={event.text}
      undone={state === 'undone'}
      labels={labels}
      {...(problem ? { problem } : {})}
      {...(state === 'can'
        ? {
            onUndo: async () => {
              setProblem(undefined)
              const result = await undoMemory(event, store).catch(() => undefined)
              if (!result) setProblem(t('mem.err.failed'))
              else if (!result.ok) {
                const said = memoryProblem(result.problem)
                setProblem(t(said.key, said.params))
              }
            },
          }
        : {})}
    />
  )
}

/**
 * A lesson the assistant wrote down, wrote again or forgot in an answer: the same card of the
 * React package as a note's, under the lessons' own labels ("Learned"), with its "when" and Undo.
 * Where it stands is read from the lesson store (`lessonUndoStateOf`); after an Undo the agent of
 * this tab reads its lessons again (another tab's hears the store's notice).
 */
const LessonNote = ({
  event,
  learned,
  store,
  onUndone,
}: {
  event: LessonEvent
  learned: LessonsSnapshot
  store: LessonsStore
  onUndone: () => void
}) => {
  const { t, labels } = useI18n()
  const [problem, setProblem] = useState<string | undefined>()
  const state = lessonUndoStateOf(event, learned)
  const lessonLabels = useMemo(
    () => ({
      ...labels,
      memorySaved: t('mem.lessonSaved'),
      memoryUpdated: t('mem.lessonUpdated'),
      memoryForgotten: t('mem.lessonForgotten'),
    }),
    [labels, t],
  )
  return (
    <MemoryCard
      kind={event.kind}
      text={lessonTextOf(event, learned)}
      undone={state === 'undone'}
      labels={lessonLabels}
      className="lesson-card"
      {...(problem ? { problem } : {})}
      {...(state === 'can'
        ? {
            onUndo: async () => {
              setProblem(undefined)
              const result = await undoLesson(event, store).catch(() => undefined)
              if (result?.ok) onUndone()
              else
                setProblem(
                  t(
                    result?.problem === 'full'
                      ? 'mem.err.lessonsFull'
                      : result?.problem === 'gone'
                        ? 'mem.err.lessonChanged'
                        : 'mem.err.failed',
                  ),
                )
            },
          }
        : {})}
    />
  )
}

/** How a helper is named where the tool's name is shown (`ask_model`). */
const HELPER_NAME = 'ask_model'

/**
 * The roles in a line, with the provider each runs on: "Claude Opus 5.5 · Gemini 3.8 Flash" for
 * one provider (as before), "Anthropic: Claude Opus 5.5 · Google AI: Gemini 3.8 Flash, Gemini 3.5
 * Flash Lite" when they are on several or several are connected.
 */
export const rolesLine = (picks: RolePicks, named: boolean): string => {
  if (!named) return [...new Set(TIERS.map((tier) => picks[tier].model.label))].join(' · ')
  return providersOf(picks)
    .map((provider) => {
      const models = [
        ...new Set(
          TIERS.filter((tier) => picks[tier].provider === provider).map(
            (tier) => picks[tier].model.label,
          ),
        ),
      ]
      return `${PROVIDERS[provider].label}: ${models.join(', ')}`
    })
    .join(' · ')
}

/** The model chip's menu: Auto, Auto across providers, each provider's models in a section, All models. */
const modelOptions = (input: {
  t: Translate
  operator: ProviderId
  connected: ProviderId[]
  listings: readonly ProviderListing[]
  autoPicks: RolePicks | undefined
  acrossPicks: RolePicks | undefined
  rolesInUse: RolePicks | undefined
  chatModel: RoleModel | undefined
  /** The conversation's estimated size and what every call carries besides it. */
  size: number
  overhead: number
  /** The share of the window a conversation may fill (Advanced; the core's 0.85 by default). */
  ratio: number
  /** "Show all models": the models that cannot run the agent too, with why. */
  showAll: boolean
  /** How many models the picker would list: past `PICKER_FROM`, the menu opens with "Search". */
  total: number
}): ComposerModelOption[] => {
  const { t } = input
  const several = input.connected.length > 1
  const order = [input.operator, ...input.connected.filter((p) => p !== input.operator)]
  let hidden = 0
  const providers = order.flatMap((provider) => {
    const listing = input.listings.find((l) => l.provider === provider)
    if (!listing) return []
    const keep = input.chatModel?.provider === provider ? [input.chatModel.id] : []
    const listed = chatList(provider, listing.models, { showAll: input.showAll, keep })
    hidden += hiddenModels(provider, listing.models).length
    return [{ provider, eligible: listed.map((l) => l.model) }]
  })
  const tierNames = (tiers: readonly Tier[]) => tiers.map((tier) => t(`tiers.${tier}`)).join(' · ')
  // What the app knows a model cannot do for this chat: its window too small for the conversation
  // (a window it knows - never a guess), tool calls only through instructions.
  const caveats = (provider: ProviderId, model: ModelInfo): string[] => {
    const window = knownWindow(model)
    const unfit = unfitReason(provider, model)
    return [
      ...(unfit ? [t(UNFIT_TEXT[unfit])] : []),
      ...(window && input.size > 0 && !historyFits(input.size, window, input.overhead, input.ratio)
        ? [t('chat.tooSmall')]
        : []),
      ...(!model.tools ? [t('chat.noToolCalls')] : []),
    ]
  }
  const search: ComposerModelOption[] =
    input.total > PICKER_FROM ? [{ id: QUICK.search, label: t('picker.open') }] : []
  const rows = menuRows({ providers, picks: input.rolesInUse, chosen: input.chatModel }).flatMap(
    (row): ComposerModelOption[] => {
      switch (row.kind) {
        case 'auto':
          return [
            {
              id: row.id,
              label: t('chat.auto'),
              ...(input.autoPicks ? { group: rolesLine(input.autoPicks, several) } : {}),
            },
          ]
        case 'across':
          return input.acrossPicks
            ? [
                {
                  id: row.id,
                  label: t('chat.autoAcross'),
                  group: rolesLine(input.acrossPicks, true),
                },
              ]
            : []
        case 'model': {
          const notes = [
            ...(row.tiers?.length ? [tierNames(row.tiers)] : []),
            ...caveats(row.provider!, row.model!),
          ]
          return [
            {
              id: row.id,
              label: row.model!.label,
              ...(notes.length ? { group: notes.join(' · ') } : {}),
              ...(several ? { section: PROVIDERS[row.provider!].label } : {}),
            },
          ]
        }
        case 'all':
          return [
            // Only with models hidden: show them (with why), or hide them again.
            ...(hidden > 0
              ? [
                  {
                    id: QUICK.showAll,
                    label: t(input.showAll ? 'models.hideUnfit' : 'models.showAll'),
                  },
                ]
              : []),
            { id: row.id, label: t('chat.allModels') },
          ]
      }
    },
  )
  return [...search, ...rows]
}

/**
 * The chat: the React package's `AgentChat`, configured - saved chats in the sidebar, the
 * transcript with plan, steps, tool calls, consent and usage (a helper on another provider's model
 * named with it), the composer with what answers as its model chip (Auto, Auto across providers,
 * or one model of any provider), the app's labels in the UI language; the workspace
 * (attachments by "+", paste and drop; the Files panel; the files and the pictures an answer made).
 */
export const ChatScreen = ({
  talk,
  covered = false,
  offerTalk = false,
  onTalkOffered,
  onTalking,
  taskRuns,
  tasksGo = false,
  onHiddenDrafts,
  voice,
  voicePending,
  onVoiceSettings,
  agent,
  files,
  workspace = true,
  runJs = true,
  chats,
  keeping = false,
  operator,
  connected,
  picks,
  autoPicks,
  acrossPicks,
  across,
  listings,
  helpers,
  chatModel,
  onChatModel,
  onAuto,
  run,
  fit,
  overhead,
  siteNotSaved,
  onDismissSiteNotSaved,
  unavailable,
  imageRefusals,
  searchFailures,
  onSearchSettings,
  onModels,
  onChooseModels,
  install,
  onSettings,
  facts,
  kept,
  lessons,
  learned,
  elicitations,
  onElicitationAnswer,
  mcpApps,
  hostSettings,
  onTune,
  thinking,
  onThinking,
  ratio,
}: {
  /** A conversation by voice (Settings: Voice), where the host offers it. */
  talk?: TalkSettings
  /** Another screen lies over the chat. */
  covered?: boolean
  /** The app was opened on `/app/voice`: the conversation is offered, once. */
  offerTalk?: boolean
  onTalkOffered?: () => void
  /** A conversation holds the microphone. */
  onTalking?: (talking: boolean) => void
  /** Where the runs of its background tasks are told, and whether one goes. */
  taskRuns: TaskRuns
  tasksGo?: boolean
  /** Something is typed or attached in a chat that is not shown. */
  onHiddenDrafts?: (held: boolean) => void
  /** Dictation, voice messages and read aloud (Settings: Voice). */
  voice: ChatVoice
  /** A chosen voice backend that cannot run yet (the registry): offered, never run. */
  voicePending: readonly Pending[]
  onVoiceSettings: () => void
  agent: UseAgentReturn
  /** The person's files: attachments are saved there, the assistant reads and writes it. */
  files: Workspace
  /**
   * The workspace on (Settings → Tools; default true). Off: no Files panel and no
   * button for it, attachments go to the model in the message and are NOT kept, no notice of a
   * file not kept - the pictures an answer made are still shown (they are the image model's).
   */
  workspace?: boolean
  /** run_js on (default true): how the model is told to read the rest of a long PDF. */
  runJs?: boolean
  chats: UseChatHistoryReturn
  /**
   * Another tab restored a backup and this window has a turn it still has to save before it loads
   * again: nothing new is started here.
   */
  keeping?: boolean
  operator: ProviderId
  connected: ProviderId[]
  /** The roles a run uses (Auto, Auto across providers, or one model in all three). */
  picks: RolePicks | undefined
  /** The roles as Auto has them, and as Auto across providers has them (with several providers). */
  autoPicks: RolePicks | undefined
  acrossPicks: RolePicks | undefined
  across: boolean
  /** The connected providers' models (the menu's sections). */
  listings: readonly ProviderListing[]
  /** The helpers the agent may ask (`ask_model`'s profiles), for their model's name. */
  helpers: readonly HelperProfile[]
  /** The one model chosen (or Auto). */
  chatModel: RoleModel | undefined
  onChatModel: (choice: RoleModel | undefined) => void
  onAuto: (across: boolean) => void
  /** How a message is run: the agent's run, watched for models the key cannot use. */
  run: UseAgentReturn['run']
  /** The conversation fitted to the run's window (`agent/use-fit-history.ts`). */
  fit: ReturnType<typeof useFitHistory>
  /** What every call carries besides the conversation (tokens, estimated). */
  overhead: number
  /** A site "Always" could not add to the list: said in the chat until dismissed. */
  siteNotSaved?: { host: string; full: boolean } | undefined
  onDismissSiteNotSaved?: (() => void) | undefined
  /** By assistant message id: the models its run could not use (`agent/use-unavailable.ts`). */
  unavailable: Record<string, UnavailableModel[]>
  /** By assistant message id: the images a provider refused to make (their markers). */
  imageRefusals: Record<string, string[]>
  /** By assistant message id: the web searches of its run that did not run. */
  searchFailures: Record<string, SearchFailure[]>
  /** Open Settings on Web search. */
  onSearchSettings: () => void
  /** Open Models for the operator. */
  onModels: () => void
  /** One of the person's servers' choice of models in use. */
  onChooseModels: (provider: ProviderId) => void
  install: ReturnType<typeof useInstall>
  onSettings: () => void
  /** The memory: what Undo on a fact's card changes. */
  facts: FactsStore
  /** The facts as stored now (newest first): where each card stands. */
  kept: readonly Fact[]
  /** The lessons: what Undo on a lesson's card changes, and where each card stands. */
  lessons: LessonsStore
  learned: LessonsSnapshot
  /** The questions the person's MCP servers wait on (forms), and where the answer goes. */
  elicitations: PendingElicitation[]
  onElicitationAnswer: ((id: string, result: McpElicitationResult) => boolean) | undefined
  /** The apps of the servers whose apps are on (none: no app is drawn). */
  mcpApps: McpAppsConnectionLike | undefined
  /** The app changes the assistant made: each with its Undo under the answer. */
  hostSettings: HostSettingsHandle
  /** One model's fine settings (a run error that names the window or the cap, the picker's row). */
  onTune: (provider: ProviderId, model: string, focus?: TuneFocus) => void
  /**
   * The thinking chip (`agent/thinking-levels.ts`' `chatThinkingOf`): the levels the run's roles
   * are offered (none: no chip), the run's level, and a stored level they are not offered.
   */
  thinking: ChatThinking
  /** A level picked in the chip (or by `/think`): saved, for every next run. */
  onThinking: (level: ThinkingChoice) => void
  /** The share of the window a conversation may fill (Advanced). */
  ratio: number
}) => {
  const { t, labels, locale } = useI18n()
  const appearance = useAppearance()
  // Read once: the chat holds what changes while it is up.
  const [panels] = useState(readPanelPrefs)
  const latest = useRef(agent)
  latest.current = agent
  const track = useCallback(async <T,>(go: () => Promise<T>): Promise<T> => {
    const now = latest.current
    // A chat being answered takes no second run: what is asked meanwhile is not counted as one.
    if (thisRun.current.get(now.sessionId)?.done === false) return go()
    const r = {
      before: new Set(now.messages.filter((m) => m.role === 'assistant').map((m) => m.id)),
      compactions: now.compactions.length,
      done: false,
    }
    thisRun.current.set(now.sessionId, r)
    try {
      return await go()
    } finally {
      r.done = true
      setRunEnded((n) => n + 1)
    }
  }, [])
  const tracked = useCallback<typeof run>(
    (goal, options) => track(() => run(goal, options)),
    [track, run],
  )
  // Nothing new is run by a tab that only stays to save: not what a stopped run left unsent either.
  const controller = useMemo(
    () => ({
      ...agent,
      run: tracked,
      sendUndelivered: keeping ? () => {} : () => track(async () => agent.sendUndelivered()),
    }),
    [agent, tracked, track, keeping],
  )
  // Dictation through the person's provider: the React package's recorder, then ONE call to that
  // provider's speech-to-text model with its key (decrypted at the call; a model it refuses
  // hands the recording to the next of its list, and is marked). The browser's own
  // service only when the person chose it (Settings: Voice).
  // On this device: the same recorder, the recording to the on-device Whisper (nothing sent).
  const dictating = voice.dictation?.engine === 'provider' ? voice.dictation.choice : undefined
  const dictatingHere = voice.dictation?.engine === 'device' ? voice.dictation.model : undefined
  const createRecognizer = useMemo(
    () =>
      dictating
        ? createRecordingRecognizer({
            transcribe: transcribeWith(dictating, {
              credential: getCredential,
              t,
              // Marked once the words are in the box: a change of the model in use makes a
              // new recorder, which drops the dictation under way.
              models: voiceModelsOf((provider, ids) =>
                setTimeout(() => void modelsStore.refused(provider, ids).catch(() => {})),
              ),
            }),
          })
        : dictatingHere
          ? createRecordingRecognizer({
              transcribe: transcribeOnDeviceWith(dictatingHere, locale, t),
            })
          : undefined,
    [dictating, dictatingHere, locale, t],
  )
  // Read aloud: the device's voices (the default), or the provider's (its key, at each Listen).
  // A provider with no speech model left reads by the device's voice, and it is said.
  const reading = voice.readAloud
  const voiceless = voice.voiceless
  // What a reading finds (a refused model) takes effect after it: never under it.
  const [aloud] = useState(readingQueue)
  const built = useMemo(() => {
    if (!reading) return undefined
    if (reading.engine === 'provider') {
      const { choice } = reading
      const cloud = createAudioSpeaker({
        synthesize: synthesizeWith(choice, {
          credential: getCredential,
          t,
          models: voiceModelsOf((provider, ids) =>
            aloud.later(() => void modelsStore.refused(provider, ids).catch(() => {})),
          ),
        }),
      })
      // The person's own server that does not answer, or a provider that takes the text with no
      // model of its list: the device's voice reads.
      return isServerProvider(choice.provider) || speechSynthesisSupported()
        ? withReadFallback(cloud, createBrowserSpeaker({ voice: reading.deviceVoice }), (why) =>
            why instanceof VoiceModelRefused
              ? setReadReplaced(choice.provider)
              : setReadFellBack(true),
          )
        : cloud
    }
    return deviceSpeakerOf(reading, { t, locale, onOtherLanguage: () => setReadOther(true) })
  }, [reading, t, locale, aloud])
  const speak = useMemo(
    () =>
      built &&
      aloud.track((text, options) => {
        if (voiceless) setReadReplaced(voiceless)
        return built(text, options)
      }),
    [built, voiceless, aloud],
  )
  const [readReplaced, setReadReplaced] = useState<ProviderId>()
  const [readOther, setReadOther] = useState(false)
  const [readFellBack, setReadFellBack] = useState(false)
  // A PDF becomes Markdown in a Web Worker (a lazy chunk, fetched with the first PDF); a file the
  // chat model cannot read is refused in the UI's words. The PDF is held in memory until its
  // message is sent: only then is it a file of the workspace.
  const [held] = useState(() => new HeldAttachments())
  useEffect(() => keepSentAttachments(files, held), [files, held])
  // The composer writes a message's attachments through this view, which NAMES them: placed
  // beside a file of the same name, never over it, or the very file when it is there already
  // (`Workspace.forComposer`'s `saveAttachment`); the composer names that path to the model.
  const composerFiles = useMemo(() => files.forComposer(), [files])
  // A scan's pages go as pictures only to a chat model that reads them - asked at each file,
  // from the roles the agent runs on now (`runFacts`: the AND of the three; unknown = it tries,
  // as the composer does for a picture). Read in a worker of their own, said above the composer
  // with Stop (`ScanReadingLine`); a reading left going when the chat goes away is stopped.
  const visionRef = useRef<boolean | undefined>(undefined)
  visionRef.current = picks ? runFacts(picks).images : undefined
  const [readings] = useState(() => new ScanReadings())
  useEffect(() => () => readings.stopAll(), [readings])
  // The two workers are the host's (`src/host/`): a host without them attaches a PDF as a file.
  // How the model reads the rest of a long PDF: nothing is kept with the workspace off.
  const readerRef = useRef<'run_js' | 'fs_read' | 'none'>('run_js')
  readerRef.current = !workspace ? 'none' : runJs ? 'run_js' : 'fs_read'
  const convertFile = useMemo(() => {
    const { pdf, scan } = host.workers
    return pdf && scan
      ? createAttachConverter({
          held,
          t,
          readings,
          reader: () => readerRef.current,
          readsImages: () => visionRef.current !== false,
          pdfWorker: pdf,
          scanWorker: scan,
        })
      : undefined
  }, [held, t, readings])
  // What goes with each message as quoted data, where the host has any (the Chrome extension:
  // the active tab, its selection, the focus - each a switch, off by default).
  const pageContext = host.usePageContext()
  const HostBar = host.ChatBar
  // "Show all models" in the menu: the models that cannot run the agent too (`models/fitness.ts`).
  const [showAll, setShowAll] = useState(false)
  // The model picker (`ModelPicker`): every model of every connected provider, searchable.
  const [picking, setPicking] = useState(false)
  const pickerLists = usePickerLists()
  const keepChosen = useMemo(() => (chatModel ? [chatModel] : []), [chatModel])
  const pickerModels = useMemo(
    () => pickerModelsOf(connected, listings, showAll, keepChosen),
    [connected, listings, showAll, keepChosen],
  )
  const hiddenCount = useMemo(
    () =>
      connected.reduce((n, p) => {
        const listing = listings.find((l) => l.provider === p)
        return n + (listing ? hiddenModels(p, listing.models).length : 0)
      }, 0),
    [connected, listings],
  )
  // The model chip's menu: Auto, Auto across providers (with several providers), then each
  // provider's models under its name (the chat provider's first), then "All models…".
  const modelMenu = useMemo(
    () =>
      modelOptions({
        t,
        operator,
        connected,
        listings,
        autoPicks,
        acrossPicks,
        rolesInUse: across && acrossPicks ? acrossPicks : autoPicks,
        chatModel,
        size: fit.size,
        overhead,
        ratio,
        showAll,
        total: pickerModels.length,
      }),
    [
      showAll,
      pickerModels.length,
      t,
      operator,
      connected,
      listings,
      autoPicks,
      acrossPicks,
      across,
      chatModel,
      fit.size,
      overhead,
      ratio,
    ],
  )
  // The thinking chip's levels in the chat package's words: 'auto' is its "Default", 'off' its
  // "No thinking"; a fallback says which stored level is not offered here.
  const thinkingChip = useMemo(() => {
    if (thinking.offered.length < 2) return undefined
    const word = thinkingWordOf(labels)
    return {
      value: thinking.level,
      options: thinking.offered.map((id) => ({
        id,
        label:
          id === 'auto' && thinking.fellBack
            ? t('chat.thinkingFallback', { level: word(thinking.fellBack) })
            : word(id),
      })),
      onChange: (value: string) => {
        if (thinking.offered.includes(value as ThinkingChoice)) onThinking(value as ThinkingChoice)
      },
    }
  }, [thinking, labels, t, onThinking])
  // What will answer: the one chosen model, Auto across providers, or Auto.
  const several = connected.length > 1
  // What a failed run's sentence names (the model that plans and answers, its window and server).
  const runContext = runContextOf(picks, overhead)
  // A step that ended in a failed call says it in the catalog's words too, never as the marker;
  // what else its summary says (the files it had already changed) stays.
  const chatLabels = {
    ...labels,
    blockedText: (summary: string) =>
      summary
        .split('\n')
        .map((line) => {
          if (!MARKER.test(line)) return line
          const { key, params } = toRunError(line, runContext)
          return t(key, params)
        })
        .join('\n'),
  }
  // Under a run's answer, beside its tokens: the window it fitted and whether it compacted (the
  // core's `context.compacted` during that run). Kept for this page only.
  const runWin = picks ? runWindow(picks) : undefined
  const [runCtx, setRunCtx] = useState<Record<string, { window: number; compacted: boolean }>>({})
  // By the chat and the answer: two chats count their messages alike. (A run's question and
  // answer share its id, so the message's own is part of the key.)
  const ctxKey = (m: { id: string; runId?: string }) =>
    `${agent.sessionId}|${m.runId ?? ''}|${m.id}`
  // A run of this page: the answers there were and the compactions counted when it began; once it
  // has ended, its answer gets the line.
  // (One per chat: several are answered at once.)
  const thisRun = useRef(
    new Map<string, { before: Set<string>; compactions: number; done: boolean }>(),
  )
  const [runEnded, setRunEnded] = useState(0)
  useEffect(() => {
    const r = thisRun.current.get(agent.sessionId)
    if (!r || !r.done || agent.isRunning || !runWin) return
    const answer = [...agent.messages]
      .reverse()
      .find((m) => m.role === 'assistant' && !m.pending && !r.before.has(m.id))
    if (!answer) return
    thisRun.current.delete(agent.sessionId)
    setRunCtx((c) => ({
      ...c,
      [ctxKey(answer)]: { window: runWin, compacted: agent.compactions.length > r.compactions },
    }))
    // The window is read when the answer is done.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent.sessionId, agent.messages, agent.isRunning, agent.compactions.length, runEnded])
  // A run's failed models, as the chat says them: "not available to this key" always; a refused
  // key or an empty balance per role only with several providers (with one, the run's own error
  // says it already, for the one provider there is).
  const failed = (id: string): UnavailableModel[] =>
    (unavailable[id] ?? []).filter((m) => m.kind === 'unavailable' || several)
  const answering = chatModel
    ? listings
        .find((l) => l.provider === chatModel.provider)
        ?.models.find((m) => m.id === chatModel.id)
    : undefined
  const acrossInUse = !answering && across && connected.length > 1
  const menuValue = answering ? quickModelId(chatModel) : acrossInUse ? QUICK.across : QUICK.auto
  // A helper's row names the model it ran on and its provider (its profile alone says "claude").
  const helperModel = useMemo(
    () =>
      new Map(helpers.map((h) => [h.name, `${h.model.label} · ${PROVIDERS[h.provider].label}`])),
    [helpers],
  )
  // A helper starts no helper of its own (`agent/helpers.ts`): its row has no children to keep.
  const renderSubagent = (node: SubagentNode, fallback: React.ReactNode) => {
    const model = node.profile ? helperModel.get(node.profile) : undefined
    return model && !node.model && node.children.length === 0 ? (
      <SubagentRow sub={{ ...node, model }} onStop={agent.stopSubagent} labels={labels} />
    ) : (
      fallback
    )
  }
  // The voice modes (the conversation, and turn by turn): their code is loaded with the chat, so
  // that a button is there only when a tap can start it at once. The conversation's stays for the
  // list of what still goes on when it is switched off.
  const talks = Boolean(talk && (talk.on || tasksGo))
  const loadModes = talk ? host.voiceConversation?.load : undefined
  const [Talk, setTalk] = useState<typeof Conversation>()
  const [Turns, setTurns] = useState<typeof TurnMode>()
  useEffect(() => {
    let live = true
    void loadModes?.().then(
      (m) => {
        if (!live) return
        setTalk(() => m.Conversation)
        setTurns(() => m.TurnMode)
      },
      // No connection, or an update took the file: offered at the next start.
      () => {},
    )
    return () => {
      live = false
    }
  }, [loadModes])
  const [turnsVoice, setTurnsVoice] = useState<AgentChatTurns>()
  const [talkVoice, setTalkVoice] = useState<AgentChatVoice>()
  // While one goes, nothing else reads aloud or records.
  const [talking, setTalking] = useState(false)
  // Either mode holding the microphone counts as running (no update loads the page under it).
  const microphones = useRef({ talk: false, turns: false })
  const talkActive = useCallback(
    (active: boolean) => {
      microphones.current.talk = active
      setTalking(active)
      onTalking?.(microphones.current.talk || microphones.current.turns)
    },
    [onTalking],
  )
  const [turning, setTurning] = useState(false)
  const turnsActive = useCallback(
    (active: boolean) => {
      setTurning(active)
      microphones.current.turns = active
      onTalking?.(microphones.current.talk || microphones.current.turns)
    },
    [onTalking],
  )
  const talkOffered = useCallback(() => onTalkOffered?.(), [onTalkOffered])
  // While a voice mode goes, a card the host leaves to a press says so on itself. (Where the host
  // has such cards, every card is drawn this way, mode or not: none is made anew as one starts.)
  const needsPress = host.voiceApprovals?.needsPress
  const voiceOn = talking || turning
  const renderApproval = useMemo(
    () =>
      needsPress
        ? (approval: ApprovalView, card: ReactNode) => (
            <>
              {card}
              {voiceOn && approval.status === 'pending' && needsPress(approval) && (
                <p className="needs-press" data-testid="needs-press">
                  {t('talk.needsPress')}
                </p>
              )}
            </>
          )
        : undefined,
    [needsPress, voiceOn, t],
  )
  const chatController = agent.agentController
  const chat = (
    <AgentChat
      {...(talks && talkVoice ? { voice: talkVoice } : {})}
      {...(turnsVoice ? { voiceTurns: turnsVoice } : {})}
      {...(renderApproval ? { renderApproval } : {})}
      controller={controller}
      files={composerFiles}
      components={{ FilesPanel: WorkspacePanel }}
      // The workspace off: no Files panel (nor its button); the chat still reads the pictures an
      // answer made from it.
      showFilesPanel={workspace}
      // The panels' widths, dragged or set by the keyboard, kept on this device.
      historyWidth={panels.historyWidth ?? null}
      filesWidth={panels.filesWidth ?? null}
      onHistoryWidthChange={(historyWidth) => keepPanelPrefs({ historyWidth })}
      onFilesWidthChange={(filesWidth) => keepPanelPrefs({ filesWidth })}
      // ...and which folders of the Files panel are open.
      openFolders={panels.openFolders}
      onOpenFoldersChange={(openFolders) => keepPanelPrefs({ openFolders })}
      // An HTML file - under an answer and in Files - is drawn in the sandboxed frame, scripts off.
      htmlPreview={HTML_PREVIEW}
      // The workspace files an answer names (an attachment, a picture of an earlier turn, what
      // `search_files` found) as chips under it, like the ones it wrote.
      showNamedFiles
      // Markdown as the answers are drawn; an SVG as a picture (an <img>: nothing in it runs).
      renderFileContent={(file, text) =>
        isMarkdownPath(file.path) ? (
          <Markdown text={text} className="md" />
        ) : /\.svg$/i.test(file.path) ? (
          <SvgPicture files={files} path={file.path} />
        ) : undefined
      }
      className="chat"
      // The app's look (Settings → Appearance): its scheme, and the glass skin for Glass.
      theme={appearanceTheme(appearance)}
      skin={appearanceSkin(appearance)}
      labels={chatLabels}
      history={chats}
      {...(onHiddenDrafts ? { onHiddenDrafts } : {})}
      // A host that draws its own title (Chrome's side panel names the extension) shows the mark
      // alone: one "Agent" on the screen, not two.
      title={
        <span className="brand">
          <Mark size={20} />
          {host.features.brand && (
            <span>
              Agent <b>App</b>
            </span>
          )}
        </span>
      }
      {...(pageContext ? { pageContext } : {})}
      emptyState={
        <EmptyState disabled={!agent.isReady || keeping} onPick={(text) => void tracked(text)} />
      }
      // The assistant writes Markdown; what a person typed stays as typed. A run that failed on
      // a model the key cannot use says so in the UI language instead of the core's error text.
      renderContent={(m) =>
        m.role !== 'assistant' ? (
          m.content
        ) : m.error && failed(m.id).some((f) => f.kind === 'unavailable') ? (
          <Unavailable models={failed(m.id)} onModels={onModels} named={several} />
        ) : m.error || isMarkerOnly(m.content) ? (
          <RunError
            onTune={onTune}
            model={
              picks && {
                provider: picks.smart.provider,
                id: picks.smart.model.id,
                label: picks.smart.model.label,
              }
            }
            content={m.content}
            run={
              runContext && {
                ...runContext,
                firstTurn: !agent.messages
                  .slice(
                    0,
                    agent.messages.findIndex((x) => x.id === m.id),
                  )
                  .some((x) => x.role === 'assistant'),
              }
            }
          />
        ) : !m.pending && unwrittenClaims(m.content, writtenPaths(m)).length > 0 ? (
          // It says it saved a file this answer never wrote (`agent/unwritten-claim.ts`).
          <>
            <Markdown text={m.content} streaming={m.pending} className="md" />
            <p className="note" data-testid="no-file-written">
              {t('chat.noFileWritten')}
            </p>
          </>
        ) : (
          <Markdown text={m.content} streaming={m.pending} className="md" />
        )
      }
      // Above the answer (or the run's error, when it said nothing of a model): the roles that
      // failed on their provider - also when the run went on and answered -, the pictures a
      // provider refused and the web searches that did not run.
      renderMessage={(m, shown) => {
        const ctx = runCtx[ctxKey(m)]
        const node = ctx ? (
          <>
            {shown}
            <p className="muted small run-window" data-testid="run-window">
              {t(ctx.compacted ? 'chat.runWindowCompacted' : 'chat.runWindow', {
                tokens: formatTokens(locale, ctx.window),
              })}
            </p>
          </>
        ) : (
          shown
        )
        const notes =
          failed(m.id).length > 0 &&
          !(m.error && failed(m.id).some((f) => f.kind === 'unavailable'))
        const searches = searchFailures[m.id]
        return notes || imageRefusals[m.id] || searches ? (
          <>
            {notes && (
              <div className="notices">
                <Unavailable models={failed(m.id)} onModels={onModels} named={several} />
              </div>
            )}
            {imageRefusals[m.id] && <ImageRefused markers={imageRefusals[m.id]} />}
            {searches && (
              <div className="notices">
                <SearchFailed failures={searches} onSettings={onSearchSettings} />
              </div>
            )}
            {node}
          </>
        ) : (
          node
        )
      }}
      showApprovalMode
      // A server's question during a tool call: the package's form, beside the consent cards. The
      // answer goes to the manager and on to that server - never into the chat or to the model.
      elicitations={elicitations}
      onElicitationAnswer={onElicitationAnswer}
      // A tool's app (MCP Apps, a server whose apps are on): the package's frame, on the sandbox
      // page's origin (`APP_SANDBOX`, the one `frame-src` of the CSP). Every tool it asks to run
      // goes through the agent's gate (`approveAppToolCall`: ask before changes at least); a link
      // or a message it offers waits for the person. Nothing else an app may ask for is on: no
      // full screen, no download, no call to the model (`appSampling`).
      mcpApps={mcpApps}
      // What the assistant changed in the app, after the person allowed it: the line with Undo.
      hostSettings={hostSettings}
      appSandbox={APP_SANDBOX}
      renderSubagent={renderSubagent}
      // A note saved, changed or forgotten, a lesson written down, rewritten or forgotten: a card
      // in the answer, with its text and Undo. (The activity's "learned: …" line is off: the card
      // says it, in the UI's language.)
      renderToolCard={(call) => {
        // A site with a key that the browser let nothing through of: said in the person's words.
        const blocked =
          call.name === 'web_fetch' && call.ok === false
            ? blockedSite(call, readSettings().siteKeys)
            : undefined
        if (blocked)
          return (
            <p className="notice site-blocked" role="status" data-testid="site-blocked">
              <InfoIcon />
              <span>
                {t(host.siteAccess ? 'chat.siteBlockedAccess' : 'chat.siteBlocked', {
                  host: blocked.host,
                })}
                {blocked.write ? ` ${t('chat.siteBlockedWrite')}` : ''}
              </span>
            </p>
          )
        // A voice made from the person's recording: the chat keeps the record of it.
        const voiceMade =
          call.name === MAKE_VOICE_TOOL && call.status === 'done' && call.ok !== false
            ? madeVoiceOf(call.output)
            : undefined
        if (voiceMade)
          return (
            <p className="notice voice-made" role="status" data-testid="voice-made">
              <InfoIcon />
              <span>
                {t('own.madeRecord', { name: voiceMade.voice, server: voiceMade.server })}
              </span>
            </p>
          )
        const event = memoryEventOf(call)
        if (event) return <MemoryNote event={event} facts={kept} store={facts} />
        const lesson = lessonEventOf(call)
        return lesson ? (
          <LessonNote
            event={lesson}
            learned={learned}
            store={lessons}
            onUndone={() => void agent.agent?.reloadLearnedSkills().catch(() => {})}
          />
        ) : null
      }}
      showLearned={false}
      readAloud={speak && !talking ? { speak, lang: locale } : undefined}
      // A run in the Orchestrator mode (`/orchestrate <task>`): its graph of agents in a sheet.
      renderGraph={(p) => (
        <Suspense fallback={null}>
          <GraphView
            {...p}
            labels={labels}
            {...(host.features.studio
              ? { onOpenInStudio: (definition, version) => void openInStudio(definition, version) }
              : {})}
          />
        </Suspense>
      )}
      composer={{
        ...(keeping ? { disabled: true } : {}),
        // `/orchestrate <task>`: this one run lays the task out as a graph of agents. It needs its
        // task: picked from the "/" menu it waits in the box for it, an empty Enter says what to
        // type - with an example of a task a graph is for, one click into the box (not sent).
        commands: [
          {
            name: 'orchestrate',
            description: t('chat.orchestrate'),
            kind: 'action',
            args: 'required',
            argsHint: t('chat.orchestrateHint'),
            examples: [t('chat.orchestrateExample')],
            run: (args) => void controller.run(args.trim(), { mode: 'orchestrator' }),
          },
        ],
        // The thinking of every role of the next run (`settings.thinking`), in the model chip's
        // menu: only the levels the run's models are offered, none when no model of the run can
        // think (a chat on this device). The words are the chat package's (`thinkingLevels`);
        // a stored level these models are not offered reads "Default (… not offered here)".
        ...(thinkingChip ? { thinking: thinkingChip } : {}),
        model: {
          // What will answer: the one chosen model, Auto across providers, or Auto (the three roles).
          label: !picks
            ? PROVIDERS[operator].label
            : answering && chatModel
              ? `${PROVIDERS[chatModel.provider].label} · ${answering.label}`
              : acrossInUse
                ? t('chat.autoAcross')
                : // Who answers, not whose Auto it is: a role can be chosen on another provider.
                  `${providersOf(picks)
                    .map((p) => PROVIDERS[p].label)
                    .join(', ')} · ${t('chat.auto')}`,
          // On a phone, when that does not fit: the model without its provider, "Auto", or "Auto ·
          // all" for Auto across providers (the full label stays the tooltip).
          ...(picks
            ? {
                shortLabel:
                  answering && chatModel
                    ? answering.label
                    : acrossInUse
                      ? t('chat.autoAcrossShort')
                      : t('chat.auto'),
              }
            : {}),
          options: modelMenu,
          value: menuValue,
          onSelect: (id) => {
            const choice = parseQuickId(id)
            if (!choice) return
            if (choice.kind === 'all') setPicking(true)
            else if (choice.kind === 'showAll') setShowAll((on) => !on)
            else if (choice.kind === 'search') setPicking(true)
            else if (choice.kind === 'auto') onAuto(false)
            else if (choice.kind === 'across') onAuto(true)
            else {
              pickerLists.used(choice.choice)
              onChatModel(choice.choice)
            }
          },
        },
        // "+", paste and drop. Images go at the size providers bill for (the composer's
        // `downscaleImage`); every PDF goes as Markdown (`convertFile`). The cap is on what goes:
        // a 13 MB photo is sent as a few hundred KB, a 30 MB PDF as its text - not refused. One
        // message: the package's 20 pictures and 20 MB.
        attachments: {
          maxBytes: FILE_LIMITS.maxFileBytes,
          maxSourceBytes: FILE_LIMITS.maxSourceBytes,
        },
        ...(convertFile ? { convertFile, convert: 'always' as const } : {}),
        // The box holds 4,000 characters; a longer paste is a .txt attachment of the WHOLE text,
        // saved in /attachments/ on send, and the model gets its beginning and the path (the
        // agent reads on with the core's fs_read over this workspace).
        longText: {
          maxInputChars: FILE_LIMITS.maxMessageChars,
          // Only with the workspace: the whole text is kept there (off, it goes whole).
          ...(workspace ? { excerptChars: FILE_LIMITS.maxMessageChars } : {}),
        },
        // The workspace off: the composer keeps nothing - attachments go in the message only.
        ...(workspace ? {} : { files: undefined }),
        // The mic only with an engine (Settings: Voice); the permission is asked at the tap. Not
        // while a conversation holds the microphone.
        speech:
          voice.dictation && !talking
            ? { lang: locale, ...(createRecognizer ? { createRecognizer } : {}) }
            : false,
        skillCommands: false,
        // The agents chip: the run's agents (helpers, a graph's nodes) with Stop, and its graph.
        showAgents: true,
      }}
      slots={{
        footerStart: (
          <>
            {HostBar && <HostBar chat={agent.sessionId} />}
            {/* Why nothing can be sent: the chat's server waits for its models to be chosen. */}
            {!picks && <ChooseModelsNote provider={operator} onChoose={onChooseModels} bar />}
            {!picks && <UnreadModelsNote provider={operator} />}
            <ScanReadingLine readings={readings} chat={agent.sessionId} />
            <FitLine fit={fit} />
            {picking && (
              <ModelPicker
                title={t('picker.title')}
                models={pickerModels}
                value={chatModel}
                pinned={pickerLists.pinned}
                recent={pickerLists.recent}
                showAll={showAll}
                hidden={hiddenCount}
                onShowAll={setShowAll}
                onPin={pickerLists.pin}
                onTune={(choice) => onTune(choice.provider, choice.id)}
                onPick={(choice) => {
                  pickerLists.used(choice)
                  setPicking(false)
                  onChatModel(choice)
                }}
                onClose={() => setPicking(false)}
              />
            )}
            <DeviceImageLine />
            <VoicePendingLine pending={voicePending} onSettings={onVoiceSettings} />
            {workspace && <WriteProblem files={files} />}
            {siteNotSaved && (
              <p className="notice notice--bar" role="status" data-testid="site-not-saved">
                <InfoIcon />
                <span>
                  {t(siteNotSaved.full ? 'set.siteListFull' : 'set.siteNotSaved', {
                    host: siteNotSaved.host,
                  })}
                </span>
                <button type="button" className="btn btn--small" onClick={onDismissSiteNotSaved}>
                  {t('common.dismiss')}
                </button>
              </p>
            )}
            {readOther && (
              <p className="notice notice--bar" role="status" data-testid="read-other-language">
                <InfoIcon />
                <span>
                  {reading?.engine === 'model' ||
                  (reading?.engine === 'clone' && DEVICE_MODELS[reading.model].languages)
                    ? t('voice.modelOther', { model: DEVICE_MODELS[reading.model].label })
                    : t('voice.cloneOther')}
                </span>
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => setReadOther(false)}
                >
                  {t('common.dismiss')}
                </button>
              </p>
            )}
            {readReplaced && (
              <p className="notice notice--bar" role="status" data-testid="read-replaced">
                <InfoIcon />
                <span>{t('voice.readReplaced', { provider: PROVIDERS[readReplaced].label })}</span>
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => setReadReplaced(undefined)}
                >
                  {t('common.dismiss')}
                </button>
              </p>
            )}
            {readFellBack && (
              <p className="notice notice--bar" role="status" data-testid="read-fallback">
                <InfoIcon />
                <span>{t('voice.readFallback')}</span>
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => setReadFellBack(false)}
                >
                  {t('common.dismiss')}
                </button>
              </p>
            )}
          </>
        ),
        headerEnd: (
          <>
            <InstallButton install={install} />
            <button
              type="button"
              className="awr-iconbtn"
              aria-label={t('chat.settings')}
              title={t('chat.settings')}
              onClick={onSettings}
            >
              <GearIcon />
            </button>
          </>
        ),
      }}
    />
  )
  return (
    <>
      {chat}
      {talk && talks && Talk && chatController && (
        <Talk
          controller={chatController}
          run={tracked}
          taskRuns={taskRuns}
          tasksAtOnce={host.features.chatsAtOnce}
          {...(host.microphoneHelp ? { microphoneHelp: host.microphoneHelp } : {})}
          {...(host.voiceApprovals ? { hostApprovals: host.voiceApprovals } : {})}
          talk={talk}
          mode={agent.approvalMode}
          labels={labels}
          questions={agent.pendingQuestions.length + elicitations.length}
          disabled={!talk.on || !agent.isReady || keeping}
          covered={covered}
          offer={offerTalk}
          onOffered={talkOffered}
          onNoWay={onVoiceSettings}
          onVoice={setTalkVoice}
          onActive={talkActive}
        />
      )}
      {talk && Turns && chatController && (
        <Turns
          controller={chatController}
          run={tracked}
          talk={talk}
          mode={agent.approvalMode}
          labels={labels}
          disabled={!agent.isReady || keeping}
          covered={covered}
          talking={talking}
          onSettings={onVoiceSettings}
          {...(host.microphoneHelp ? { microphoneHelp: host.microphoneHelp } : {})}
          {...(host.voiceApprovals ? { hostApprovals: host.voiceApprovals } : {})}
          onTurns={setTurnsVoice}
          onActive={turnsActive}
        />
      )}
    </>
  )
}
