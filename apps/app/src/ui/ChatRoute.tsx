import '../zod-config.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { entryOf, type TuneFocus } from '../nav.ts'
import {
  thresholdRatioOf,
  type AgentPrefs,
  type ModelTunings,
  type RoleTuning,
} from '../agent/tuning.ts'
import { chatThinkingOf } from '../agent/thinking-levels.ts'
import type { ThinkingChoice } from '@dudko.dev/agent-web-ui'
import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import { useChatHistory } from '@dudko.dev/agent-web-react'
import { useAppAgent, type ImageChoice } from '../agent/use-app-agent.ts'
import type { SiteRefusal } from '../agent/egress.ts'
import { createChatLanguage } from '../agent/chat-language.ts'
import { useSelfSettings, type SelfSettings } from '../agent/use-self-settings.ts'
import { useFitHistory } from '../agent/use-fit-history.ts'
import { knownRunWindow, thresholdShare } from '../agent/fit-history.ts'
import type { SearchChoice } from '../agent/search.ts'
import type { DecisionChoice } from '../agent/decision.ts'
import type { ChatVoice } from '../state/use-voice.ts'
import type { TalkSettings } from './settings/ConversationBlock.tsx'
import type { Pending } from '../capabilities/route.ts'
import { useUnavailableRun } from '../agent/use-unavailable.ts'
import { marksWithQuestions, questionsOf } from '../agent/runs.ts'
import { holdReload } from '../state/reload-safety.ts'
import { registerWork, until } from '../state/work.ts'
import { LOCALE_META } from '../i18n/meta.ts'
import { useI18n } from '../i18n/react.tsx'
import type { ProviderListing, RolePicks } from '../models/rank.ts'
import type { RoleModel } from '../models/roles.ts'
import {
  isFrozen,
  isKeeping,
  keepBeforeRestart,
  onDiscard,
  restartKept,
  watchKeeping,
} from '../state/other-tabs.ts'
import type { AppSettings, PictureChoice } from '../state/settings.ts'
import { setVoiceTaskBudget, voiceTasksGo, watchVoiceTasks } from '../state/voice-tasks.ts'
import { getChats, type AppChats } from '../state/stores.ts'
import { guardUnsavedChats } from '../state/unsaved-chats.ts'
import type { ProviderId } from '../providers/types.ts'
import type { useInstall } from '../pwa/use-install.ts'
import { refitViewport } from '../pwa/viewport.ts'
import { applyMoves } from '../files/moves.ts'
import { readBytes } from '../files/workspace.ts'
import { getPersonClips, isAudioType } from '../voice-clone/person-clips.ts'
import { useHasServers, useMcp } from '../mcp/use-mcp.ts'
import { BUILTIN_SKILLS } from '../skills/index.ts'
import { builtinSkillsFor, featuresKey, type ToolFeatures } from '../agent/features.ts'
import { activeSkills, getSkillsStore, useUserSkills } from '../skills/store.ts'
import { getFactsStore, useFacts } from '../memory/store.ts'
import { getLessonsStore, useLessons } from '../memory/lesson-store.ts'
import { getKnowledge } from '../knowledge/app.ts'
import { ChatScreen } from './ChatScreen.tsx'
import { host } from '#app-host'
import { chatAddress, type AppRoute } from '../routes.ts'

let guarded: AppChats | undefined
/**
 * The page's saved chats (`state/stores.ts`), guarded from the first ask for as long as the page
 * lives: a chat that could not be saved stays held while other screens are open, and leaving the
 * page from any of them asks first.
 */
const savedChats = (): AppChats => {
  if (!guarded) guardUnsavedChats((guarded = getChats()))
  return guarded
}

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
  /** The roles with these models gone (`use-app-agent.ts`). */
  repick: (gone: ReadonlySet<string>) => RolePicks | undefined
  /** The listings are still being read: `picks` are not there yet. */
  listing: boolean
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
  /** Dictation, speech to text and read aloud as Settings: Voice has them. */
  voice: ChatVoice
  /** A voice backend Settings chose that cannot run yet (the registry's state): the chat offers it. */
  voicePending: readonly Pending[]
  /** What Settings → Voice switched on (whatever can run now: the registry says that). */
  voiceOn: { readAloud: boolean }
  /** Settings, on Voice (where a model not downloaded yet is downloaded). */
  onVoiceSettings: () => void
  /** The skills switched off in Settings, by name. */
  skillsOff: string[]
  /** Memory (Settings → Memory): the assistant keeps its notes and its lessons between chats. */
  memory: boolean
  /** Helper agents (Settings → Models): the model may start helpers itself (`spawn_subagent`). */
  subagents: boolean
  /** Search my files and chats (Settings → Memory): the local index and its three tools. */
  localSearch: boolean
  /** run_js, SQL and the workspace (Settings → Tools): each on or off. */
  features: ToolFeatures
  /** The hosts `web_fetch` may read (`agent/egress.ts`); undefined: the switch is off. */
  egress: readonly string[] | undefined
  /** "Always" on a site the chat asked about: adds it to the list; why not, when it could not. */
  onAllowSite: (host: string) => Exclude<SiteRefusal, 'duplicate'> | undefined
  /** The sites with a key (Settings → Tools): names and permissions, never a value. */
  siteKeys?: AppSettings['siteKeys']
  /** Questions to the person (`ask_user`), on or off. */
  askUser: boolean
  approvalMode: ToolApprovalMode
  onApprovalMode: (mode: ToolApprovalMode) => void
  /** The chat's thinking level (`settings.thinking`; absent: 'auto'), and where a pick goes. */
  thinking: ThinkingChoice | undefined
  onThinking: (level: ThinkingChoice) => void
  /**
   * The fine settings: each model's (`settings.modelTuning`), the roles' thinking (`roleTuning`)
   * and the agent's (`agentPrefs`).
   */
  tuning: {
    models: ModelTunings | undefined
    roles: RoleTuning | undefined
    prefs: AgentPrefs | undefined
  }
  /** One model's fine settings, a field focused (a run error, the picker's row). */
  onTune: (provider: ProviderId, model: string, focus?: TuneFocus) => void
  onSettings: () => void
  /** Settings, on Web search (a search that failed offers it). */
  onSearchSettings: () => void
  onModels: () => void
  /** One of the person's servers' choice of models in use. */
  onChooseModels: (provider: ProviderId) => void
  /** An answer in any chat, or a conversation by voice, goes on (the update notice waits for it). */
  onRunning: (running: boolean) => void
  /** Something is typed or attached in a chat that is not shown: only this page holds it. */
  onHiddenDrafts: (held: boolean) => void
  /**
   * Another screen (Settings, the models) is over the chat, which is kept under it: a run goes on
   * and a draft stays. Nothing of it is shown, and the address is the screen's.
   */
  covered: boolean
  install: ReturnType<typeof useInstall>
  /** A conversation by voice (Settings: Voice), where the host offers it. */
  talk?: TalkSettings
  /** The app was opened on `/app/voice`: the conversation is offered, once. */
  offerTalk: boolean
  onTalkOffered: () => void
  /** The assistant changing the app (`agent/self-settings.ts`): what it may call, and the switch. */
  self: SelfSettings
  /** What the page shows above the chat (offline, an update ready). */
  banner: React.ReactNode
}) {
  const { locale, t } = useI18n()
  // The person's own skills (Settings: Skills), with the built-in ones, minus what is off.
  const [skillStore] = useState(() => getSkillsStore(BUILTIN_SKILLS.map((s) => s.name)))
  useEffect(() => void skillStore.load().catch(() => {}), [skillStore])
  const own = useUserSkills(skillStore)
  const off = props.skillsOff.join('\n')
  // A built-in skill of a tool switched off (Settings → Tools) is not offered.
  const featureKey = featuresKey(props.features)
  const skills = useMemo(
    () => ({
      list: activeSkills(
        builtinSkillsFor(BUILTIN_SKILLS, props.features),
        own.skills,
        off ? off.split('\n') : [],
      ),
      // Changes when the stored skills do (`rev`), when they are first read, with what is off and
      // with the tools' switches.
      key: `${own.rev}:${own.skills.map((s) => s.name).join(',')}|${off}|${featureKey}`,
    }),
    // `featureKey` stands for the switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [own.skills, own.rev, off, featureKey],
  )
  // The skills the assistant may switch on or off: every one offered now, the ones off too.
  const skillNames = useMemo(
    () => [...builtinSkillsFor(BUILTIN_SKILLS, props.features), ...own.skills].map((s) => s.name),
    // `featureKey` stands for the switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [own.skills, featureKey],
  )
  // The chat's own language: the assistant's setting `chat_language`, and what voice modes take.
  const [chatLanguage] = useState(createChatLanguage)
  const self = useSelfSettings(props.self, skillNames, chatLanguage)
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
  const [knowledge] = useState(() => getKnowledge(savedChats()))
  useEffect(
    () => knowledge.setEnabled(props.localSearch && !isFrozen()),
    [knowledge, props.localSearch],
  )
  // The person's MCP servers: the connector is loaded only when there is one to connect (one
  // added in another tab counts).
  const { state: mcp, manager: mcpManager } = useMcp(useHasServers())
  // The thinking chip: the levels the run's roles are offered, and the level the run is given (a
  // stored one they are not offered: 'auto', and the chip says so).
  const thinking = useMemo(
    () => chatThinkingOf(props.picks, props.thinking),
    [props.picks, props.thinking],
  )
  const {
    agent,
    files,
    memory,
    buildOne,
    overhead,
    runs,
    taskRuns,
    helpers,
    siteNotSaved,
    dismissSiteNotSaved,
    config: runConfig,
  } = useAppAgent({
    versions: props.versions,
    // With memory on, the agent is built once the facts were read: a first message sent at
    // once still has them.
    picks: props.memory && !kept.loaded ? undefined : props.picks,
    reading: props.listing || (props.memory && !kept.loaded),
    listings: props.listings,
    repick: props.repick,
    image: props.image,
    transcription: props.voice.transcription,
    search: props.search,
    decision: props.decision,
    skills,
    mcp,
    facts,
    knowledge: { on: props.localSearch, index: knowledge, chats: savedChats() },
    ownServer: props.voice.ownServer,
    voiceOn: props.voiceOn,
    approvalMode: props.approvalMode,
    onApprovalMode: props.onApprovalMode,
    tuning: props.tuning,
    thinking: thinking.level,
    subagents: props.subagents,
    features: props.features,
    egress: props.egress,
    onAllowSite: props.onAllowSite,
    siteKeys: props.siteKeys,
    askUser: props.askUser,
    pictures: props.pictures,
    self,
    locale,
    languageName: LOCALE_META[locale].name,
    onRunEvent: chatLanguage.observe,
  })
  chatLanguage.follow(agent.agentController)

  const { onRunning, onHiddenDrafts, covered } = props
  // Answers of THIS tab under way: the chat shown - a run of another tab followed here is not
  // this tab's - and those answered while another chat is shown (`backgroundRuns`).
  const mine =
    agent.isRunning && (agent.remote?.running !== true || agent.sessionBusy !== undefined)
  const unseen = Object.values(agent.chats).some((c) => c === 'working' || c === 'waiting')
  const answering = mine || unseen
  // A conversation by voice is work going on, as a run is: no update loads the page under it.
  const [talking, setTalking] = useState(false)
  // Nor under what it started in the background, which goes on without it.
  const working = useSyncExternalStore(watchVoiceTasks, voiceTasksGo)
  useEffect(
    () => onRunning(agent.isRunning || unseen || talking || working),
    [agent.isRunning, unseen, talking, working, onRunning],
  )
  useEffect(() => () => onRunning(false), [onRunning])
  const taskTokens = props.talk?.taskTokens
  useEffect(() => {
    if (taskTokens !== undefined) setVoiceTaskBudget(taskTokens)
  }, [taskTokens])
  // What is typed in a chat not shown is only in this page: no update loads the page over it.
  const [drafts, setDrafts] = useState(false)
  useEffect(() => onHiddenDrafts(drafts), [drafts, onHiddenDrafts])
  useEffect(() => () => onHiddenDrafts(false), [onHiddenDrafts])
  useEffect(() => (drafts ? holdReload(() => true) : undefined), [drafts])

  // Not once the tab is going away (`isFrozen`: another tab deleted everything or restored a
  // backup, or this one wipes): a write of what this tab read before would bring it back - and the
  // chats' database, which no longer waits for this tab to close (the libraries close on
  // `versionchange`), would be made again with it. But for a restore with something unsaved here
  // (`keeping`): the chats' saves go on, merged into the restored chats like another tab's, until
  // the page may load again.
  const keeping = useSyncExternalStore(watchKeeping, isKeeping)
  // A chat begun by a voice message is titled by its transcript once the run has it, else
  // "Voice message" in the UI language (the React package's `chatTitle`).
  const voiceMessage = t('chat.voiceMessage')
  const titleLabels = useMemo(() => ({ voiceMessage }), [voiceMessage])
  // ── The address: this tab's open chat (`routes.ts`) ─────────────────────────
  // The path (or, in a host without paths, the history state) names the chat a tab shows: each
  // tab follows its own address, whatever another tab opened. Read when the chat mounts - a page
  // load, or back from a screen opened over it - and on Back / Forward.
  const address = useMemo(() => chatAddress(host.features.paths, import.meta.env.BASE_URL), [])
  const [startAt] = useState<AppRoute>(() => address.read())
  const chats0 = useChatHistory(agent, {
    store: savedChats(),
    // Only the app's own address (and the voice one) opens the latest chat; one that names a chat
    // opens that one.
    resumeLatest: startAt.kind === 'home' || startAt.kind === 'voice',
    // Asked at every write: shut as the tab freezes, before the next render.
    enabled: () => !isFrozen() || isKeeping(),
    labels: titleLabels,
    // Saved while it is answered, whichever store the chats are in.
    drafts: true,
  })
  // The chat the address named, being opened (the transcript says "restoring" meanwhile).
  const [opening, setOpening] = useState<string | undefined>(
    startAt.kind === 'chat' ? startAt.id : undefined,
  )
  // An address that names a chat not on this device (or nothing at all): said in words.
  const [notHere, setNotHere] = useState(startAt.kind === 'unknown')
  // What the person asked for (a chat picked, a new chat, the open chat deleted): how the
  // address follows - a new history entry, or in place of this one.
  const intent = useRef<{ to: string | 'new'; how: 'push' | 'replace' } | undefined>(undefined)
  const chatsRef = useRef(chats0)
  chatsRef.current = chats0
  // ── A restore in another tab ────────────────────────────────────────────────
  // This window loads again only once its turn is saved. A message that has not begun yet (it
  // waits to be read, or for another tab) is not waited for: the stop would take it off the chat,
  // while the save made when it was sent keeps it.
  const agentRef = useRef(agent)
  agentRef.current = agent
  const unseenRef = useRef(unseen)
  unseenRef.current = unseen
  useEffect(
    () =>
      keepBeforeRestart(() => {
        const { submitted, sessionBusy } = agentRef.current
        return !chatsRef.current.loading && ((!submitted && !sessionBusy) || unseenRef.current)
      }),
    [],
  )
  // Stopped, its turn and the chats held are written, and the page starts again. What cannot be
  // written stays on screen, said by the chat (Try again, Copy); once it is saved, this comes back.
  const unsavedCount = chats0.unsaved?.length ?? 0
  useEffect(() => {
    if (!keeping || chats0.loading) return
    void chatsRef.current.saveNow?.().then((saved) => {
      if (saved) restartKept()
    })
  }, [keeping, chats0.loading, chats0.revision, unsavedCount, agent.messages, agent.chats])
  // ── What ends the answers ───────────────────────────────────────────────────
  // Whatever would end them asks first, then stops them all and has each chat saved
  // (`state/work.ts`: a key or a server removed, a sign-out, a restore).
  const answeringRef = useRef(answering)
  answeringRef.current = answering
  useEffect(
    () =>
      registerWork({
        working: () => answeringRef.current,
        stop: async () => {
          agentRef.current.stopAll()
          await until(() => !answeringRef.current)
          await chatsRef.current.saveNow?.()
        },
        save: async () => chatsRef.current.saveNow?.(),
      }),
    [],
  )
  // The device's data deleted, here or in another tab: nothing of this page is the person's to
  // keep, and nothing is asked before it goes.
  const discarded = useRef(false)
  useEffect(() => onDiscard(() => (discarded.current = true)), [])
  // Closing or reloading the page ends the answers, and loses what is typed in a chat not shown:
  // the browser asks first. A tab that is to start again (another tab restored a backup) has
  // stopped its answers, and asks only for those words.
  useEffect(() => {
    if (!answering && !drafts) return
    const ask = (event: BeforeUnloadEvent) => {
      if (discarded.current || (isFrozen() && !drafts)) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [answering, drafts])
  // The page hidden or going: what has been answered so far is saved at once, in every chat. A
  // draft otherwise waits its turn, and a page a phone ends waits for nothing.
  useEffect(() => {
    const save = () => {
      // (Nothing is written by a tab that is to start again, except what it keeps for a restore.)
      if (isFrozen() && !isKeeping()) return
      void chatsRef.current.saveNow?.()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') save()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', save)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', save)
    }
  }, [])
  /** Open a saved chat this address named; false when it is not on this device. */
  const openNamed = async (id: string): Promise<boolean> => {
    const c = chatsRef.current
    if (!c.chats.some((x) => x.id === id)) return false
    if (c.currentId !== id) await c.select(id)
    return true
  }
  useEffect(() => {
    if (chats0.loading || opening === undefined) return
    const id = opening
    void openNamed(id).then((found) => {
      setOpening(undefined)
      if (!found) {
        setNotHere(true)
        // The address says what is shown: a new chat.
        address.write(undefined, 'replace')
        leftAt.current = undefined
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chats0.loading, opening])
  // A move of the person's by Back / Forward, counted with the chat's own (`chats.moves`).
  const [popped, setPopped] = useState(0)
  // The screen over the chat being left by this very Back: its entry named the chat as it was when
  // the screen opened - the app's own address, for a chat that was saved only since.
  const uncovering = useRef(covered)
  useEffect(() => {
    if (covered) {
      uncovering.current = true
      return
    }
    const timer = setTimeout(() => (uncovering.current = false))
    return () => clearTimeout(timer)
  }, [covered])
  const runningRef = useRef(agent.isRunning)
  runningRef.current = agent.isRunning
  // The address as the effect below left it; undefined once something else may have moved it.
  const leftAt = useRef<string | undefined>(undefined)
  // Back / Forward between chats (the screens' entries are App's).
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      leftAt.current = undefined
      // To a screen over the chat, not to a chat.
      if ((entryOf(e.state)?.screen.name ?? 'home') !== 'home') return
      const c = chatsRef.current
      // An answer is on its way and leaving its chat would stop it (no `backgroundRuns`): the list
      // and "New chat" are off then, and this Back would stop it too. The address goes back to the
      // chat that is shown.
      if (runningRef.current && !uncovering.current && !agentRef.current.backgroundRuns) {
        const now = address.read()
        const saved = c.chats.some((x) => x.id === c.currentId) ? c.currentId : undefined
        if (now.kind === 'unknown' || (now.kind === 'chat' ? now.id : undefined) !== saved)
          address.write(saved, 'push')
        return
      }
      setPopped((n) => n + 1)
      const at = address.read()
      if (at.kind === 'chat') {
        if (at.id === c.currentId) return
        intent.current = undefined
        void openNamed(at.id).then((found) => {
          setNotHere(!found)
          if (!found)
            address.write(
              c.chats.some((x) => x.id === c.currentId) ? c.currentId : undefined,
              'replace',
            )
        })
        return
      }
      if (at.kind === 'home' || at.kind === 'voice') {
        if (uncovering.current) return
        // The app's own address is a new chat: shown unless one is shown already.
        if (c.chats.some((x) => x.id === c.currentId)) {
          intent.current = { to: 'new', how: 'replace' }
          c.newChat()
        }
        return
      }
      setNotHere(true)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address])
  // The address follows the open chat: a saved chat by its id, a new one (not saved yet) by the
  // app's own address. A new entry only for what the person did; anything else (the first save
  // of a new chat, the latest opened at the start, a chat another tab deleted) in place.
  const savedHere = chats0.chats.some((x) => x.id === chats0.currentId)
  const shownId = savedHere ? chats0.currentId : undefined
  useEffect(() => {
    if (covered) leftAt.current = undefined
    if (covered || chats0.loading || opening !== undefined) return
    const now = address.read()
    // A Back on its way: the browser has changed the address and `onPop` is still to be told.
    // Written now (a chat saved at this moment), it would take the place of the chat Back went to.
    const at = now.kind === 'chat' ? now.id : now.kind
    if (leftAt.current !== undefined && leftAt.current !== at) return
    leftAt.current = at
    const nowId = now.kind === 'chat' ? now.id : undefined
    const asked = intent.current
    intent.current = undefined
    if (now.kind !== 'unknown' && nowId === shownId) return
    // `/app/voice` stays until something is done here: a reload of it offers the conversation
    // again, also once the latest chat is opened under it.
    if (now.kind === 'voice' && !asked && !talking && !agent.isRunning) return
    const how = asked && asked.to === (shownId ?? 'new') ? asked.how : 'replace'
    address.write(shownId, how)
    leftAt.current = shownId ?? 'home'
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownId, chats0.loading, opening, covered, talking, agent.isRunning])
  // What the chat screen gets: the hook's chats, with the person's own moves noted for the
  // address, and "restoring" while the chat the address named is read.
  const chats = useMemo(
    () => ({
      ...chats0,
      loading: chats0.loading || opening !== undefined,
      moves: (chats0.moves ?? 0) + popped,
      select: async (id: string) => {
        intent.current = id === chatsRef.current.currentId ? undefined : { to: id, how: 'push' }
        setNotHere(false)
        await chats0.select(id)
      },
      newChat: () => {
        intent.current = { to: 'new', how: 'push' }
        setNotHere(false)
        chats0.newChat()
      },
      remove: async (id: string) => {
        if (id === chatsRef.current.currentId) intent.current = { to: 'new', how: 'replace' }
        await chats0.remove(id)
      },
    }),
    [chats0, opening, popped],
  )
  // A chat of this tab saved or deleted (the list is read again after each, not after a draft):
  // the index looks. A turn that was cut off is taken up at the next start.
  useEffect(() => knowledge.changed('chats'), [knowledge, chats.revision])
  // A model the key cannot use: said in the chat, with the way to Models.
  // ... and an image the provider refused to make: said under that answer.
  const unavailable = useUnavailableRun({ agent, runs, picks: props.picks, helpers })

  // Where a file the app wrote after the send (a PDF, a long document's whole text) landed under
  // another name than was asked (another message's file had it), the message that goes says so.
  // The composer's own attachments are named where they are already (`forComposer`).
  // The conversation fitted to a smaller window the chat moved to (`agent/fit-history.ts`).
  const ratio = thresholdShare(
    runConfig,
    knownRunWindow(props.picks),
    thinking.level,
    thresholdRatioOf(props.tuning.prefs),
    overhead,
  )
  const fit = useFitHistory({
    store: memory,
    sessionId: agent.sessionId,
    picks: props.picks,
    listings: props.listings,
    overhead,
    running: agent.isRunning,
    build: buildOne,
    ratio,
    summariser: props.tuning.prefs?.summariser,
    off: props.tuning.prefs?.compaction === false,
  })
  // A server's question is shown in the chat whose run asked it.
  const questions = useMemo(
    () => questionsOf(mcp.elicitations, agent.sessionId),
    [mcp.elicitations, agent.sessionId],
  )
  // A chat not shown whose server asks is marked as waiting, as one with a consent card.
  const marks = useMemo(
    () => marksWithQuestions(agent.chats, mcp.elicitations),
    [agent.chats, mcp.elicitations],
  )
  const prepareFit = fit.prepare
  const agentRun = agent.run
  // The person's own recordings and audio files of this message, noted by their chat, path and
  // bytes as sent (`PersonClips`): the only clips `make_voice` may make a voice of - noted HERE,
  // from the person's message, never from anything a tool or the model wrote.
  const chatId = chats.currentId
  const run = useMemo<typeof agentRun>(
    () => async (goal, options) => {
      const paths = (options?.attachments ?? []).flatMap((a) => (a.path ? [a.path] : []))
      const moved = applyMoves(goal, options?.attachments, files.takeMoves(paths))
      const clips = getPersonClips()
      // Noted beside the run, not before it: a wait here would let the message go to a chat
      // opened meanwhile.
      void (async () => {
        for (const a of moved.attachments ?? []) {
          if (!a.path || !isAudioType(a.mediaType)) continue
          const file = await readBytes(files, a.path).catch(() => undefined)
          if (file) await clips.note(chatId, a.path, file.bytes)
        }
      })().catch((err: unknown) => console.error(err))
      // A message right after a switch of models waits for the conversation to be fitted to the
      // run's window - shown, and held for the chat it was written in (the controller's `before`).
      return agentRun(moved.goal, {
        ...options,
        ...(moved.attachments ? { attachments: moved.attachments } : {}),
        before: prepareFit,
      })
    },
    [agentRun, files, chatId, prepareFit],
  )

  // The window fitted to the chat as it appears (before its first paint) and as it goes (once it
  // is out of the page or under a screen): no resize tells `watchViewport` that it came or left.
  useLayoutEffect(() => refitViewport(), [covered])
  useEffect(() => () => refitViewport(), [])

  // The manifest's "New chat" shortcut: /app/?action=new-chat.
  useEffect(() => {
    if (chats.loading) return
    const params = new URLSearchParams(window.location.search)
    if (params.get('action') !== 'new-chat') return
    chats0.newChat()
    window.history.replaceState(window.history.state, '', window.location.pathname)
  }, [chats0])

  return (
    <div className={covered ? 'app-covered' : 'app'} hidden={covered}>
      {props.banner}
      {notHere && (
        <p className="offline update" role="status" data-testid="chat-not-here">
          <span>{t('chat.notHere')}</span>
          <button type="button" className="btn btn--small" onClick={() => setNotHere(false)}>
            {t('common.dismiss')}
          </button>
        </p>
      )}
      <ChatScreen
        {...(props.talk ? { talk: props.talk } : {})}
        covered={covered}
        offerTalk={props.offerTalk}
        onTalkOffered={props.onTalkOffered}
        onTalking={setTalking}
        taskRuns={taskRuns}
        tasksGo={working}
        onHiddenDrafts={setDrafts}
        voice={props.voice}
        voicePending={props.voicePending}
        onVoiceSettings={props.onVoiceSettings}
        agent={marks === agent.chats ? agent : { ...agent, chats: marks }}
        files={files}
        workspace={props.features.workspace}
        runJs={props.features.runJs}
        chats={chats}
        keeping={keeping}
        operator={props.operator}
        connected={props.connected}
        picks={props.picks}
        autoPicks={props.autoPicks}
        acrossPicks={props.acrossPicks}
        across={props.across}
        listings={props.listings}
        helpers={helpers}
        onTune={props.onTune}
        thinking={thinking}
        onThinking={props.onThinking}
        ratio={ratio}
        chatModel={props.chatModel}
        onChatModel={props.onChatModel}
        onAuto={props.onAuto}
        run={run}
        fit={fit}
        overhead={overhead}
        siteNotSaved={siteNotSaved}
        onDismissSiteNotSaved={dismissSiteNotSaved}
        unavailable={unavailable.unavailable}
        imageRefusals={unavailable.imageRefusals}
        searchFailures={unavailable.searchFailures}
        onSearchSettings={props.onSearchSettings}
        onModels={props.onModels}
        onChooseModels={props.onChooseModels}
        install={props.install}
        onSettings={props.onSettings}
        facts={factStore}
        kept={kept.facts}
        lessons={lessonStore}
        learned={learned}
        elicitations={questions}
        onElicitationAnswer={mcpManager?.answerElicitation}
        mcpApps={mcp.apps}
        hostSettings={self.host}
      />
    </div>
  )
}
