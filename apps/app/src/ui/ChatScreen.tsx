import { useMemo } from 'react'
import type { UseAgentReturn, UseChatHistoryReturn } from '@dudko.dev/agent-web-react'
import { AgentChat } from '@dudko.dev/agent-web-react'
import { useI18n } from '../i18n/react.tsx'
import type { TierPicks } from '../models/tiers.ts'
import type { UnavailableModel } from '../agent/use-unavailable.ts'
import { PROVIDERS } from '../providers/registry.ts'
import { toUserError } from '../providers/user-error.ts'
import type { ProviderId } from '../providers/types.ts'
import type { useInstall } from '../pwa/use-install.ts'
import { InstallButton } from './Install.tsx'
import { GearIcon, InfoIcon, Mark } from './Mark.tsx'
import { Markdown } from './markdown/Markdown.tsx'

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

/**
 * The chat: the React package's `AgentChat`, configured - saved chats in the sidebar, the
 * transcript with plan, steps, tool calls, consent and usage, the composer with the provider as
 * its model chip (switch the operator there), the app's labels in the UI language.
 */
export const ChatScreen = ({
  agent,
  chats,
  operator,
  connected,
  picks,
  run,
  unavailable,
  onModels,
  install,
  onOperator,
  onSettings,
}: {
  agent: UseAgentReturn
  chats: UseChatHistoryReturn
  operator: ProviderId
  connected: ProviderId[]
  picks: TierPicks | undefined
  /** How a message is run: the agent's run, watched for models the key cannot use. */
  run: UseAgentReturn['run']
  /** By assistant message id: the models its run could not use (`agent/use-unavailable.ts`). */
  unavailable: Record<string, UnavailableModel[]>
  /** Open Models for the operator. */
  onModels: () => void
  install: ReturnType<typeof useInstall>
  onOperator: (id: ProviderId) => void
  onSettings: () => void
}) => {
  const { t, labels } = useI18n()
  const controller = useMemo(() => ({ ...agent, run }), [agent, run])
  return (
    <AgentChat
      controller={controller}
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
          <Markdown text={m.content} />
        )
      }
      renderMessage={(m, node) =>
        unavailable[m.id] && !m.error ? (
          <>
            <div className="notices">
              <Unavailable models={unavailable[m.id]} onModels={onModels} />
            </div>
            {node}
          </>
        ) : (
          node
        )
      }
      showApprovalMode
      composer={{
        model: {
          label: picks
            ? `${PROVIDERS[operator].label} · ${picks.medium.model.label}`
            : PROVIDERS[operator].label,
          options: connected.map((id) => ({
            id,
            label: PROVIDERS[id].label,
            group: t('chat.provider'),
          })),
          value: operator,
          onSelect: (id) => onOperator(id as ProviderId),
        },
        attachments: false,
        speech: false,
        skillCommands: false,
        showAgents: false,
      }}
      slots={{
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
