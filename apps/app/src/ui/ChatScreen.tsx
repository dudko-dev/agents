import { useEffect, useMemo, useState } from 'react'
import type { UseAgentReturn, UseChatHistoryReturn } from '@dudko.dev/agent-web-react'
import { AgentChat } from '@dudko.dev/agent-web-react'
import { HeldAttachments, createAttachConverter, keepSentAttachments } from '../files/attach.ts'
import { fileProblemMessage } from '../files/errors.ts'
import { FILE_LIMITS } from '../files/limits.ts'
import type { Workspace, WriteFailure } from '../files/workspace.ts'
import { useI18n } from '../i18n/react.tsx'
import { QUICK, quickModelId, quickModels } from '../models/quick.ts'
import type { TierPicks } from '../models/tiers.ts'
import type { UnavailableModel } from '../agent/use-unavailable.ts'
import { PROVIDERS } from '../providers/registry.ts'
import { toUserError } from '../providers/user-error.ts'
import type { ModelInfo, ProviderId } from '../providers/types.ts'
import type { useInstall } from '../pwa/use-install.ts'
import { InstallButton } from './Install.tsx'
import { GearIcon, InfoIcon, Mark } from './Mark.tsx'
import { Markdown } from './markdown/Markdown.tsx'
import { HTML_PREVIEW } from './HtmlFilePreview.tsx'
import { SvgPicture } from './SvgPicture.tsx'
import { WorkspacePanel } from './WorkspacePanel.tsx'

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

/** A run's error in words of the catalog (`toUserError`) - never the provider's own text. */
const RunError = ({ content }: { content: string }) => {
  const { t } = useI18n()
  const { key, params } = toUserError(content)
  return <p className="run-error">{t(key, params)}</p>
}

/** A model the run could not use: which one, its tier, and the way to Models to pick another. */
const Unavailable = ({
  models,
  onModels,
}: {
  models: UnavailableModel[]
  onModels: () => void
}) => {
  const { t } = useI18n()
  return (
    <div className="unavailable" role="alert">
      {models.map((m) => (
        <p key={m.id} className="notice">
          <InfoIcon />
          <span>
            {t('unavail.message', {
              model: m.label,
              tier: m.tiers.map((tier) => t(`tiers.${tier}`)).join(', ') || '—',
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
        {t('awr.dismiss')}
      </button>
    </p>
  )
}

const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path)

/**
 * The chat: the React package's `AgentChat`, configured - saved chats in the sidebar, the
 * transcript with plan, steps, tool calls, consent and usage, the composer with the provider as
 * its model chip (switch the operator there), the app's labels in the UI language; the workspace
 * (attachments by "+", paste and drop; the Files panel; the files and the pictures an answer made).
 */
export const ChatScreen = ({
  agent,
  files,
  chats,
  operator,
  connected,
  picks,
  autoPicks,
  eligible,
  chatModel,
  onChatModel,
  run,
  unavailable,
  imageRefusals,
  onModels,
  install,
  onOperator,
  onSettings,
}: {
  agent: UseAgentReturn
  /** The person's files: attachments are saved there, the assistant reads and writes it. */
  files: Workspace
  chats: UseChatHistoryReturn
  operator: ProviderId
  connected: ProviderId[]
  picks: TierPicks | undefined
  /** The tiers as Auto has them; the models one can be chosen from; the one chosen (or Auto). */
  autoPicks: TierPicks | undefined
  eligible: ModelInfo[]
  chatModel: string | undefined
  onChatModel: (id: string | undefined) => void
  /** How a message is run: the agent's run, watched for models the key cannot use. */
  run: UseAgentReturn['run']
  /** By assistant message id: the models its run could not use (`agent/use-unavailable.ts`). */
  unavailable: Record<string, UnavailableModel[]>
  /** By assistant message id: the images a provider refused to make (their markers). */
  imageRefusals: Record<string, string[]>
  /** Open Models for the operator. */
  onModels: () => void
  install: ReturnType<typeof useInstall>
  onOperator: (id: ProviderId) => void
  onSettings: () => void
}) => {
  const { t, labels } = useI18n()
  const controller = useMemo(() => ({ ...agent, run }), [agent, run])
  // A PDF becomes Markdown in a Web Worker (a lazy chunk, fetched with the first PDF); a file the
  // chat model cannot read is refused in the UI's words. The PDF is held in memory until its
  // message is sent: only then is it a file of the workspace.
  const [held] = useState(() => new HeldAttachments())
  useEffect(() => keepSentAttachments(files, held), [files, held])
  // The composer writes a message's attachments through this view: placed beside a file of the
  // same name, never over it (`Workspace.forComposer`).
  const composerFiles = useMemo(() => files.forComposer(), [files])
  const convertFile = useMemo(
    () =>
      createAttachConverter({
        held,
        t,
        pdfWorker: () =>
          new Worker(new URL('../tools/docs/pdf.worker.ts', import.meta.url), { type: 'module' }),
      }),
    [held, t],
  )
  // The model chip's menu: one flat list (the composer's menu has one section and one checked
  // row) - the providers when there are several, then Auto, the provider's models, "All models…".
  const modelMenu = useMemo(() => {
    const providers =
      connected.length > 1
        ? connected.map((id) => ({
            id: `${QUICK.provider}${id}`,
            label: PROVIDERS[id].label,
            group: id === operator ? t('set.operator') : t('chat.provider'),
          }))
        : []
    if (!autoPicks) return providers
    const quick = quickModels(autoPicks, eligible, chatModel)
    const tierNames = (tiers: readonly ('smart' | 'medium' | 'cheap')[]) =>
      tiers.map((tier) => t(`tiers.${tier}`)).join(' · ')
    return [
      ...providers,
      {
        id: quickModelId(undefined),
        label: t('chat.auto'),
        group: [
          ...new Set(
            (['smart', 'medium', 'cheap'] as const).map((tier) => autoPicks[tier].model.label),
          ),
        ].join(' · '),
      },
      ...quick.models.map((q) => ({
        id: quickModelId(q.model.id),
        label: q.model.label,
        ...(q.tiers.length ? { group: tierNames(q.tiers) } : {}),
      })),
      { id: QUICK.all, label: t('chat.allModels') },
    ]
  }, [connected, operator, autoPicks, eligible, chatModel, t])
  const answering = eligible.find((m) => m.id === chatModel)
  return (
    <AgentChat
      controller={controller}
      files={composerFiles}
      components={{ FilesPanel: WorkspacePanel }}
      // An HTML file is drawn in the React package's sandboxed frame, scripts off (`HTML_PREVIEW`).
      htmlPreview={HTML_PREVIEW}
      // Markdown as the answers are drawn; an SVG as a picture (an <img>: nothing in it runs).
      renderFileContent={(file, text) =>
        isMarkdown(file.path) ? (
          <Markdown text={text} />
        ) : /\.svg$/i.test(file.path) ? (
          <SvgPicture files={files} path={file.path} />
        ) : undefined
      }
      className="chat"
      theme="dark"
      labels={labels}
      history={chats}
      title={
        <span className="brand">
          <Mark size={20} />
          <span>Agent</span>
        </span>
      }
      emptyState={<EmptyState disabled={!agent.isReady} onPick={(text) => void run(text)} />}
      // The assistant writes Markdown; what a person typed stays as typed. A run that failed on
      // a model the key cannot use says so in the UI language instead of the core's error text.
      renderContent={(m) =>
        m.role !== 'assistant' ? (
          m.content
        ) : unavailable[m.id] && m.error ? (
          <Unavailable models={unavailable[m.id]} onModels={onModels} />
        ) : m.error ? (
          <RunError content={m.content} />
        ) : (
          <Markdown text={m.content} streaming={m.pending} />
        )
      }
      renderMessage={(m, node) =>
        (unavailable[m.id] && !m.error) || imageRefusals[m.id] ? (
          <>
            {unavailable[m.id] && !m.error && (
              <div className="notices">
                <Unavailable models={unavailable[m.id]} onModels={onModels} />
              </div>
            )}
            {imageRefusals[m.id] && <ImageRefused markers={imageRefusals[m.id]} />}
            {node}
          </>
        ) : (
          node
        )
      }
      showApprovalMode
      composer={{
        model: {
          // What will answer: the one chosen model, or Auto (the three tiers).
          label: picks
            ? `${PROVIDERS[operator].label} · ${answering ? answering.label : t('chat.auto')}`
            : PROVIDERS[operator].label,
          options: modelMenu,
          value: quickModelId(answering?.id),
          onSelect: (id) => {
            if (id === QUICK.all) onModels()
            else if (id.startsWith(QUICK.provider))
              onOperator(id.slice(QUICK.provider.length) as ProviderId)
            else onChatModel(id.slice(QUICK.model.length) || undefined)
          },
        },
        // "+", paste and drop. Images go at the size providers bill for (the composer's
        // `downscaleImage`); every PDF goes as Markdown (`convertFile`).
        attachments: { maxBytes: FILE_LIMITS.maxFileBytes },
        convertFile,
        convert: 'always',
        speech: false,
        skillCommands: false,
        showAgents: false,
      }}
      slots={{
        footerStart: <WriteProblem files={files} />,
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
}
