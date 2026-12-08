import '../zod-config.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { TuneFocus } from '../nav.ts'
import { thresholdRatioOf, type AgentPrefs, type ModelTunings } from '../agent/tuning.ts'
import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import { ChatHistoryStore, useChatHistory } from '@dudko.dev/agent-web-react'
import { useAppAgent, type ImageChoice } from '../agent/use-app-agent.ts'
import { useFitHistory } from '../agent/use-fit-history.ts'
import type { SearchChoice } from '../agent/search.ts'
import type { DecisionChoice } from '../agent/decision.ts'
import type { ChatVoice } from '../state/use-voice.ts'
import type { Pending } from '../capabilities/route.ts'
import { useUnavailableRun } from '../agent/use-unavailable.ts'
import { LOCALE_META } from '../i18n/meta.ts'
import { useI18n } from '../i18n/react.tsx'
import type { ProviderListing, RolePicks } from '../models/rank.ts'
import type { RoleModel } from '../models/roles.ts'
import { isFrozen } from '../state/other-tabs.ts'
import { approvalModeToSave, type PictureChoice } from '../state/settings.ts'
import type { ProviderId } from '../providers/types.ts'
import type { useInstall } from '../pwa/use-install.ts'
import { refitViewport } from '../pwa/viewport.ts'
import { applyMoves } from '../files/moves.ts'
import { readBytes } from '../files/workspace.ts'
import { getPersonClips, isAudioType } from '../voice-clone/person-clips.ts'
import { useHasServers, useMcp } from '../mcp/use-mcp.ts'
import { BUILTIN_SKILLS } from '../skills/index.ts'
import { activeSkills, getSkillsStore, useUserSkills } from '../skills/store.ts'
import { getFactsStore, useFacts } from '../memory/store.ts'
import { getLessonsStore, useLessons } from '../memory/lesson-store.ts'
import { getKnowledge } from '../knowledge/app.ts'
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
  /** A counter per provider that changes with its credential: the agent is rebuilt (never the secret). */
  versions: Partial<Record<ProviderId, number>>
  /** What is known of the connected providers' models (the menu's sections, the helpers). */
  listings: readonly ProviderListing[]
  /** What a run uses: the three roles (Auto), or one model in all three. */
  picks: RolePicks | undefined
  /** The roles as Auto has them, and as Auto across providers has them (with several providers). */
  autoPicks: RolePicks | undefined
  acrossPicks: RolePicks | undefined
  /** Auto picks across providers. */
  across: boolean
  /** The one model that answers, or undefined: Auto. */
  chatModel: RoleModel | undefined
  onChatModel: (choice: RoleModel | undefined) => void
  /** Auto chosen in the menu: across the providers or not. */
  onAuto: (across: boolean) => void
  /** The image model in use (Settings: Images), or undefined when the assistant makes none. */
  image: ImageChoice | undefined
  /** When the person asks for a picture: ask, always generate, always draw (Settings: Images). */
  pictures: PictureChoice
  /** Who searches the web and with which model (Settings: Web search), or undefined: search off. */
  search: SearchChoice | undefined
  /** The Decisions role (Settings → Models), or undefined: off. */
  decision?: DecisionChoice | undefined
  /** Dictation, voice messages and read aloud as Settings: Voice has them. */
  voice: ChatVoice
  /** A voice backend Settings chose that cannot run yet (the registry's state): the chat offers it. */
  voicePending: readonly Pending[]
  /** What Settings → Voice switched on (whatever can run now: the registry says that). */
  voiceOn: { speechToText: boolean; readAloud: boolean }
  /** Settings, on Voice (where a model not downloaded yet is downloaded). */
  onVoiceSettings: () => void
  /** The skills switched off in Settings, by name. */
  skillsOff: string[]
  /** Memory (Settings → Memory): the assistant keeps its notes and its lessons between chats. */
  memory: boolean
  /** Search my files and chats (Settings → Memory): the local index and its three tools. */
  localSearch: boolean
  approvalMode: ToolApprovalMode
  onApprovalMode: (mode: ToolApprovalMode) => void
  /** The fine settings: each model's (`settings.modelTuning`) and the agent's (`agentPrefs`). */
  tuning: { models: ModelTunings | undefined; prefs: AgentPrefs | undefined }
  /** One model's fine settings, a field focused (a run error, the picker's row). */
  onTune: (provider: ProviderId, model: string, focus?: TuneFocus) => void
  onSettings: () => void
  /** Settings, on Web search (a search that failed offers it). */
  onSearchSettings: () => void
  onModels: () => void
  /** A run is going (the update notice waits for it). */
  onRunning: (running: boolean) => void
  install: ReturnType<typeof useInstall>
  /** What the page shows above the chat (offline, an update ready). */
  banner: React.ReactNode
}) {
  const { locale, t } = useI18n()
  // The person's own skills (Settings: Skills), with the built-in ones, minus what is off.
  const [skillStore] = useState(() => getSkillsStore(BUILTIN_SKILLS.map((s) => s.name)))
  useEffect(() => void skillStore.load().catch(() => {}), [skillStore])
  const own = useUserSkills(skillStore)
  const off = props.skillsOff.join('\n')
  const skills = useMemo(
    () => ({
      list: activeSkills(BUILTIN_SKILLS, own.skills, off ? off.split('\n') : []),
      // Changes when the stored skills do (`rev`), when they are first read, and with what is off.
      key: `${own.rev}:${own.skills.map((s) => s.name).join(',')}|${off}`,
    }),
    [own.skills, own.rev, off],
  )
  // The assistant's notes (another tab's change is read again by the store); with memory off the
  // agent gets none of them, and no tool to keep one - nor its lessons.
  const [factStore] = useState(getFactsStore)
  useEffect(() => void factStore.load().catch(() => {}), [factStore])
  const kept = useFacts(factStore)
  const facts = useMemo(
    () =>
      props.memory && kept.loaded
        ? {
            list: kept.facts,
            // The facts themselves: what the instruction is made of.
            key: kept.facts.map((f) => `${f.id}:${f.text}`).join('\n'),
          }
        : undefined,
    [props.memory, kept],
  )
  // Its lessons (the core's notebook, `memory/lesson-store.ts`): the agent reads them itself when
  // it is built; here they are for the chat's cards - where each stands, and Undo.
  const [lessonStore] = useState(getLessonsStore)
  useEffect(() => void lessonStore.load().catch(() => {}), [lessonStore])
  const learned = useLessons(lessonStore)
  // The search over the person's files and chats: the page's one index (a Web Worker, started
  // only with the setting on, lazily), kept up to date with the workspace and the saved chats.
  const [knowledge] = useState(() => getKnowledge(CHATS))
  useEffect(
    () => knowledge.setEnabled(props.localSearch && !isFrozen()),
    [knowledge, props.localSearch],
  )
  // The person's MCP servers: the connector is loaded only when there is one to connect (one
  // added in another tab counts).
  const { state: mcp, manager: mcpManager } = useMcp(useHasServers())
  const {
    agent,
    files,
    memory,
    buildOne,
    overhead,
    takeUnavailable,
    takeImageRefusals,
    takeSearchFailures,
    helpers,
  } = useAppAgent({
    versions: props.versions,
    // With memory on, the agent is built once the facts were read: a first message sent at
    // once still has them.
    picks: props.memory && !kept.loaded ? undefined : props.picks,
    listings: props.listings,
    image: props.image,
    transcription: props.voice.voiceMessages,
    search: props.search,
    decision: props.decision,
    skills,
    mcp,
    facts,
    knowledge: { on: props.localSearch, index: knowledge, chats: CHATS },
    ownServer: props.voice.ownServer,
    voiceOn: props.voiceOn,
    approvalMode: props.approvalMode,
    tuning: props.tuning,
    pictures: props.pictures,
    locale,
    languageName: LOCALE_META[locale].name,
  })

  // The consent mode the user picks in the composer outlives the page. One changed in another tab
  // comes in through the settings (`props.approvalMode`) and is the agent's to take, not to undo.
  const { onApprovalMode, onRunning } = props
  const shownMode = useRef(agent.approvalMode as ToolApprovalMode)
  useEffect(() => {
    const now = agent.approvalMode as ToolApprovalMode
    const save = approvalModeToSave(shownMode.current, now, props.approvalMode)
    shownMode.current = now
    if (save) onApprovalMode(save)
  }, [agent.approvalMode, props.approvalMode, onApprovalMode])
  useEffect(() => onRunning(agent.isRunning), [agent.isRunning, onRunning])

  // Not once the tab is going away (`isFrozen`: another tab deleted everything or restored a
  // backup, or this one wipes): the run it stopped would be saved - and the chats' database,
  // which no longer waits for this tab to close (the libraries close on `versionchange`), would
  // be made again with it, or the restored chat overwritten. Read at each render: the one after
  // the stop already has it.
  // A chat begun by a voice message is titled by its transcript once the run has it, else
  // "Voice message" in the UI language (the React package's `chatTitle`).
  const voiceMessage = t('chat.voiceMessage')
  const titleLabels = useMemo(() => ({ voiceMessage }), [voiceMessage])
  const chats = useChatHistory(agent, {
    store: CHATS,
    resumeLatest: true,
    enabled: !isFrozen(),
    labels: titleLabels,
  })
  // A chat of this tab saved or deleted (the list is read again after each): the index looks.
  useEffect(() => knowledge.changed('chats'), [knowledge, chats.chats])
  // A model the key cannot use: said in the chat, with the way to Models.
  // ... and an image the provider refused to make: said under that answer.
  const unavailable = useUnavailableRun({
    agent,
    takeUnavailable,
    takeImageRefusals,
    takeSearchFailures,
    picks: props.picks,
    helpers,
  })

  // Where a file the app wrote after the send (a PDF, a long document's whole text) landed under
  // another name than was asked (another message's file had it), the message that goes says so.
  // The composer's own attachments are named where they are already (`forComposer`).
  // The conversation fitted to a smaller window the chat moved to (`agent/fit-history.ts`).
  const fit = useFitHistory({
    store: memory,
    sessionId: agent.sessionId,
    picks: props.picks,
    listings: props.listings,
    overhead,
    running: agent.isRunning,
    build: buildOne,
    ratio: thresholdRatioOf(props.tuning.prefs),
    summariser: props.tuning.prefs?.summariser,
    off: props.tuning.prefs?.compaction === false,
  })
  const prepareFit = fit.prepare
  const watchedRun = unavailable.run
  // The person's own recordings and audio files of this message, noted by their chat, path and
  // bytes as sent (`PersonClips`): the only clips `make_voice` may make a voice of - noted HERE,
  // from the person's message, never from anything a tool or the model wrote.
  const chatId = chats.currentId
  const run = useMemo<typeof watchedRun>(
    () => async (goal, options) => {
      const moved = applyMoves(goal, options?.attachments, files.takeMoves())
      const clips = getPersonClips()
      for (const a of moved.attachments ?? []) {
        if (!a.path || !isAudioType(a.mediaType)) continue
        const file = await readBytes(files, a.path).catch(() => undefined)
        if (file) await clips.note(chatId, a.path, file.bytes)
      }
      return watchedRun(
        moved.goal,
        moved.attachments ? { ...options, attachments: moved.attachments } : options,
      )
    },
    [watchedRun, files, chatId, prepareFit],
  )

  // The window fitted to the chat as it appears (before its first paint) and as it goes (once it
  // is out of the page): no resize tells `watchViewport` that the chat came or left.
  useLayoutEffect(() => refitViewport(), [])
  useEffect(() => () => refitViewport(), [])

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
        voice={props.voice}
        voicePending={props.voicePending}
        onVoiceSettings={props.onVoiceSettings}
        agent={agent}
        files={files}
        chats={chats}
        operator={props.operator}
        connected={props.connected}
        picks={props.picks}
        autoPicks={props.autoPicks}
        acrossPicks={props.acrossPicks}
        across={props.across}
        listings={props.listings}
        helpers={helpers}
        onTune={props.onTune}
        ratio={thresholdRatioOf(props.tuning.prefs)}
        chatModel={props.chatModel}
        onChatModel={props.onChatModel}
        onAuto={props.onAuto}
        run={run}
        fit={fit}
        overhead={overhead}
        unavailable={unavailable.unavailable}
        imageRefusals={unavailable.imageRefusals}
        searchFailures={unavailable.searchFailures}
        onSearchSettings={props.onSearchSettings}
        onModels={props.onModels}
        install={props.install}
        onSettings={props.onSettings}
        facts={factStore}
        kept={kept.facts}
        lessons={lessonStore}
        learned={learned}
        elicitations={mcp.elicitations}
        onElicitationAnswer={mcpManager?.answerElicitation}
        mcpApps={mcp.apps}
      />
    </div>
  )
}
