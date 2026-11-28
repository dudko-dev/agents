import '../zod-config.ts'
import { useEffect } from 'react'
import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import { ChatHistoryStore, useChatHistory } from '@dudko.dev/agent-web-react'
import { useAppAgent, type ImageChoice } from '../agent/use-app-agent.ts'
import { useUnavailableRun } from '../agent/use-unavailable.ts'
import { LOCALE_META } from '../i18n/meta.ts'
import { useI18n } from '../i18n/react.tsx'
import type { TierPicks } from '../models/tiers.ts'
import type { ProviderId } from '../providers/types.ts'
import type { useInstall } from '../pwa/use-install.ts'
import { STORAGE } from '../storage.ts'
import { ChatScreen } from './ChatScreen.tsx'

/** Saved chats: the app's own database (the demo on this origin keeps its own). */
const CHATS = new ChatHistoryStore({ dbName: STORAGE.chats })

/**
 * The chat, with everything only it needs - the core, the AI SDK, zod, the React package's chat -
 * in a chunk of its own, loaded after onboarding (App.tsx: `lazy`) and precached by the service
 * worker. The first screen a new visitor sees carries none of it.
 */
export default function ChatRoute(props: {
  operator: ProviderId
  connected: ProviderId[]
  /** Changes when the operator's credential does: the agent is rebuilt (never the secret itself). */
  credentialVersion: number
  picks: TierPicks | undefined
  /** The image model in use (Settings: Images), or undefined when the assistant makes none. */
  image: ImageChoice | undefined
  approvalMode: ToolApprovalMode
  onApprovalMode: (mode: ToolApprovalMode) => void
  onOperator: (id: ProviderId) => void
  onSettings: () => void
  onModels: () => void
  /** A run is going (the update notice waits for it). */
  onRunning: (running: boolean) => void
  install: ReturnType<typeof useInstall>
  /** What the page shows above the chat (offline, an update ready). */
  banner: React.ReactNode
}) {
  const { locale } = useI18n()
  const { agent, files, takeUnavailable, takeImageRefusals } = useAppAgent({
    provider: props.operator,
    credentialVersion: props.credentialVersion,
    picks: props.picks,
    image: props.image,
    approvalMode: props.approvalMode,
    locale,
    languageName: LOCALE_META[locale].name,
  })

  // The consent mode the user picks in the composer outlives the page.
  const { onApprovalMode, onRunning } = props
  useEffect(() => {
    if (agent.approvalMode !== props.approvalMode)
      onApprovalMode(agent.approvalMode as ToolApprovalMode)
  }, [agent.approvalMode, props.approvalMode, onApprovalMode])
  useEffect(() => onRunning(agent.isRunning), [agent.isRunning, onRunning])

  const chats = useChatHistory(agent, { store: CHATS, resumeLatest: true })
  // A model the key cannot use: said in the chat, with the way to Models.
  // ... and an image the provider refused to make: said under that answer.
  const unavailable = useUnavailableRun({
    agent,
    takeUnavailable,
    takeImageRefusals,
    picks: props.picks,
  })

  // The manifest's "New chat" shortcut: /app/?action=new-chat.
  useEffect(() => {
    if (chats.loading) return
    const params = new URLSearchParams(window.location.search)
    if (params.get('action') !== 'new-chat') return
    chats.newChat()
    window.history.replaceState(window.history.state, '', window.location.pathname)
  }, [chats])

  return (
    <div className="app">
      {props.banner}
      <ChatScreen
        agent={agent}
        files={files}
        chats={chats}
        operator={props.operator}
        connected={props.connected}
        picks={props.picks}
        run={unavailable.run}
        unavailable={unavailable.unavailable}
        imageRefusals={unavailable.imageRefusals}
        onModels={props.onModels}
        install={props.install}
        onOperator={props.onOperator}
        onSettings={props.onSettings}
      />
    </div>
  )
}
