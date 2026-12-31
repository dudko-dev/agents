import type { DecisionChoice } from './agent/decision.ts'
import { decisionBackends } from './agent/decision-models.ts'
import { backendId, deviceBackendId } from './capabilities/registry.ts'
import { DEVICE_DECISION_MODEL } from './device-models/models.ts'
import type { DecisionRole } from './state/settings.ts'
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from 'react'
import { flushSync } from 'react-dom'
import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import type { ThinkingChoice } from '@dudko.dev/agent-web-ui'
import { useI18n } from './i18n/react.tsx'
import type { McpPrefill } from './agent/self-settings.ts'
import type { SelfSettings } from './agent/use-self-settings.ts'
import { readRecords } from './mcp/records.ts'
import { loadMcpManager } from './mcp/use-mcp.ts'
import { applyAppearance } from './ui/appearance.ts'
import type { Tier } from './models/families.ts'
import type { ImageChoice } from './agent/use-app-agent.ts'
import { deviceChoiceOf, deviceChoicePatch } from './models/device-choice.ts'
import { imagesTakeReferences, resolveImageSource } from './models/image.ts'
import { pickSearchModel, resolveSearchProvider } from './models/search.ts'
import { useVoice } from './state/use-voice.ts'
import type { TalkSettings } from './ui/settings/ConversationBlock.tsx'
import { usePublishRegistry } from './capabilities/use-publish.ts'
import { semanticFromRegistry } from './capabilities/route.ts'
import { useCapabilities } from './capabilities/store.ts'
import { useRoutedVoice } from './capabilities/use-route.ts'
import { effectivePicks } from './models/quick.ts'
import {
  acrossOn,
  legacyRoleModels,
  providersOf,
  resolveRoles,
  singleRolePicks,
  type RoleModel,
} from './models/roles.ts'
import { roleKey } from './models/rank.ts'
import { modelsStore, useListings, useModels } from './models/store.ts'
import { eligibleModels, pickTiers } from './models/tiers.ts'
import {
  modelOverridesOf,
  tunedListings,
  tuningOf,
  withPrefs,
  withRoleThinking,
  withTuning,
  withoutTuning,
  type AgentPrefs,
  type ThinkingRole,
  type TunePatch,
} from './agent/tuning.ts'
import { host } from '#app-host'
import { HOME, entryOf, hasUnsavedInput, type Entry, type Screen, type TuneFocus } from './nav.ts'
import { keepChat, parseAppPath } from './routes.ts'
import { PROVIDERS } from './providers/registry.ts'
import { serverKindName, serverName, type ModelUse } from './providers/servers.ts'
import {
  isGatewayProvider,
  isOwnEndpoint,
  isServerProvider,
  serverIdOf,
  type Credential,
  type ProviderId,
} from './providers/types.ts'
import { useInstall } from './pwa/use-install.ts'
import { useUpdate } from './pwa/use-update.ts'
import { isKeeping, restartKept, watchKeeping, type Replaced } from './state/other-tabs.ts'
import { holdReload, SAVE_GRACE_MS } from './state/reload-safety.ts'
import {
  followSettings,
  onSettingsWritten,
  readSettings,
  updateSettings,
  type AppSettings,
  type PictureChoice,
  type SemanticOff,
  type SettingsPatch,
} from './state/settings.ts'
import { useConnections } from './state/use-connections.ts'
import { deleteEverything } from './state/wipe.ts'
import { dropKnowledgeIndex, dropKnowledgeVectors } from './knowledge/drop.ts'
import { setSemanticChoice } from './knowledge/progress.ts'
import {
  resolveEmbeddingProvider,
  resolveDeviceSemantic,
  resolveSemantic,
  semanticOffOf,
} from './models/embeddings.ts'
import {
  deviceModelsBuilt,
  deviceModelsGpuBuilt,
  useDeviceModel,
  useWebgpu,
} from './device-models/client.ts'
import {
  DEVICE_MODELS,
  deviceEmbeddingModelOf,
  deviceImageModelOf,
  type DeviceModelId,
} from './device-models/models.ts'
import { KeyForm, ServerKeyForm } from './ui/KeyForm.tsx'
import { Mark } from './ui/Mark.tsx'
import { LegalLinks, OnboardingIntro, Page, ProviderPicker } from './ui/Onboarding.tsx'
import { ScreenHead } from './ui/ScreenHead.tsx'
import { SettingsScreen, type SettingsTab } from './ui/Settings.tsx'
import type { SemanticSettings } from './ui/settings/MemorySection.tsx'
import { ProviderModelsScreen, TiersScreen } from './ui/TiersScreen.tsx'
import { ChooseModelsNote, ModelsInUseCard } from './ui/ModelsInUseNote.tsx'
import { useOnline } from './ui/use-online.ts'
import type { ToolFeatures } from './agent/features.ts'
import { allowSite, egressHosts, keptChatSites } from './agent/egress.ts'

/** The chat and all it needs (core, AI SDK, zod, the React package's chat): a chunk of its own. */
const ChatRoute = lazy(() => import('./ui/ChatRoute.tsx'))
/** One model's fine settings: reads the core's caps - a chunk of its own. */
const ModelTuneScreen = lazy(() => import('./ui/ModelTuneScreen.tsx'))
const ModelsInUseScreen = lazy(() => import('./ui/ModelsInUseScreen.tsx'))
/** "Chat on this device": the catalogue, the consent, the download - a chunk of its own. */
// Through the host (`AppHost.deviceChat`): a host without it has no such screen in its build.
const OnDeviceSetup = lazy(() =>
  host.deviceChat ? host.deviceChat.Setup() : Promise.reject(new Error('not in this build')),
)
/** A new copy of the app starts here: "Restore from a backup" (the backup chunk, on demand). */
const RestoreStart = lazy(() =>
  import('./ui/settings/BackupSection.tsx').then((m) => ({ default: m.RestoreStart })),
)

const Splash = () => (
  <div className="splash" aria-busy="true">
    <Mark size={36} />
  </div>
)

/**
 * The app starting: the service bar where every screen has it (index.html's static shell drew
 * the same one before the script ran - no blank frame, no jump), the splash under it.
 */
const StartSplash = () => (
  <div className="page">
    <header className="page__bar">
      <span className="brand">
        <Mark size={22} />
        {host.features.brand && (
          <span>
            Agent <b>App</b>
          </span>
        )}
      </span>
    </header>
    <Splash />
  </div>
)

/**
 * The screen, kept in the browser's history: one entry per level above the chat, so the
 * browser's Back goes one level up exactly as the Back button does, and never out of the app
 * from a screen the app opened. `open` adds a level (or replaces the one shown), `back` leaves
 * one, `close` leaves them all - by going back that many entries, so none is left behind it.
 */
const useScreen = () => {
  const [entry, setEntry] = useState<Entry>({ screen: HOME, depth: 0 })
  const at = useRef(entry)
  // A screen gives way to the next with a short cross-fade (a same-document view transition,
  // app.css: the chat components' motion tokens) - not at the first screen, not with reduced
  // motion, not where the browser has none.
  const show = useCallback((next: Entry, animate = true) => {
    const same = at.current.screen === next.screen
    at.current = next
    const doc = document as Document & {
      startViewTransition?: (update: () => void) => unknown
    }
    if (
      !animate ||
      same ||
      typeof doc.startViewTransition !== 'function' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    )
      return setEntry(next)
    doc.startViewTransition(() => flushSync(() => setEntry(next)))
  }, [])
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const next = entryOf(e.state)
      if (next) show(next)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [show])
  const open = useCallback(
    (screen: Screen, replace = false) => {
      const next = { screen, depth: at.current.depth + (replace ? 0 : 1) }
      // The chat this screen is opened over stays in its entry (`routes.ts`: with no paths, the
      // state is where the chat is; with paths, the path stays too).
      window.history[replace ? 'replaceState' : 'pushState'](
        keepChat(next, window.history.state),
        '',
        window.location.pathname,
      )
      show(next)
    },
    [show],
  )
  /** The entry the page was loaded on (a reload keeps its place in the history) becomes `home`. */
  const start = useCallback(() => {
    const next = { screen: HOME, depth: entryOf(window.history.state)?.depth ?? 0 }
    window.history.replaceState(keepChat(next, window.history.state), '', window.location.pathname)
    show(next, false)
  }, [show])
  const back = useCallback(() => {
    if (at.current.depth > 0) window.history.back()
    else open(HOME, true)
  }, [open])
  const close = useCallback(() => {
    if (at.current.depth > 0) window.history.go(-at.current.depth)
    else open(HOME, true)
  }, [open])
  /** Leaving the screen shown now would drop what is typed on it (the chat keeps its draft). */
  const typing = useCallback(
    () => at.current.screen.name !== 'home' && hasUnsavedInput(document),
    [],
  )
  return { screen: entry.screen, open, start, back, close, typing }
}

/** The message field of the chat (the React package's composer). */
const COMPOSER = '.awr-composer2__input'

export const App = ({
  openMcp = false,
  replaced,
  StorageNote,
  openRestore = false,
}: {
  /** A sign-in to an MCP server has just come back: open Settings on its servers. */
  openMcp?: boolean
  /** This page was reloaded because another tab deleted everything or restored a backup. */
  replaced?: Replaced
  /** Why the data is still where it was, said above every screen (`switch/run.tsx`). */
  StorageNote?: ComponentType<{ inSettings: boolean }>
  /** "Restore a backup" was chosen before the app: its dialog is open on the empty app. */
  openRestore?: boolean
}) => {
  const { t, setLanguage, detected } = useI18n()
  const connections = useConnections()
  const install = useInstall()
  const online = useOnline()
  const [settings, setSettings] = useState<AppSettings>(readSettings)
  // A change goes over the settings as stored now (another tab may have changed them since this
  // one read them), and another tab's change is read back here: both tabs show the same.
  const update = useCallback((patch: SettingsPatch) => setSettings(updateSettings(patch)), [])
  useEffect(() => followSettings(setSettings), [])
  // A write of this tab's from elsewhere (an agent's tool: `make_voice`).
  useEffect(() => onSettingsWritten(setSettings), [])
  // The look follows the settings: a choice here, or another tab's (read back above).
  useEffect(() => applyAppearance(settings.appearance), [settings.appearance])
  const [note, setNote] = useState(replaced)
  const setChatProvider = useCallback(
    (id: ProviderId) => update((stored) => ({ roles: { ...stored.roles, chat: id } })),
    [update],
  )
  const setApprovalMode = useCallback(
    (approvalMode: ToolApprovalMode) => update({ approvalMode }),
    [update],
  )
  const { screen, open, start, back, close, typing } = useScreen()
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(openMcp ? 'mcp' : 'providers')
  const setSkillsOff = useCallback((skillsOff: string[]) => update({ skillsOff }), [update])
  const setMemory = useCallback((memory: boolean) => update({ memory }), [update])
  const setSubagents = useCallback((subagents: boolean) => update({ subagents }), [update])
  // Settings → Tools: each switch is a field of its own in the settings (absent = on).
  const features = useMemo<ToolFeatures>(
    () => ({ runJs: settings.runJs, runSql: settings.runSql, workspace: settings.workspace }),
    [settings.runJs, settings.runSql, settings.workspace],
  )
  const setFeatures = useCallback((patch: Partial<ToolFeatures>) => update(patch), [update])
  // Settings → Tools: what `web_fetch` may read, and the switch. Settings writes them, and
  // "Always" on a site a chat asked about (`allowSite`).
  const readHosts = useMemo(
    () => (settings.egress ? egressHosts(settings.egressAllow) : undefined),
    [settings.egress, settings.egressAllow],
  )
  const setEgress = useCallback(
    (patch: { egress?: boolean; egressAllow?: string }) =>
      update((stored) => {
        const next = patch.egressAllow
        if (next === undefined || !stored.egressFromChat) return patch
        const marks = keptChatSites(stored.egressFromChat, stored.egressAllow, next)
        return { ...patch, egressFromChat: marks }
      }),
    [update],
  )
  /** "Always" on a site a chat asked about; why it was not saved, when it was not. */
  const addAllowedSite = useCallback(
    (host: string) => {
      let refused: ReturnType<typeof allowSite>['refused']
      update((stored) => {
        const added = allowSite(stored, host)
        refused = added.refused
        return added.patch
      })
      return refused
    },
    [update],
  )
  const setAskUser = useCallback((askUser: boolean) => update({ askUser }), [update])
  // The chat's thinking chip: 'auto' is stored as nothing (a record without it is 'auto').
  const setThinking = useCallback(
    (level: ThinkingChoice) => update({ thinking: level === 'auto' ? undefined : level }),
    [update],
  )
  // Off: no search tools - and the index is no longer kept on this device (it can be built again).
  // Search by meaning goes with it: on again, it is asked for again (it sends the person's text).
  const setLocalSearch = useCallback(
    (localSearch: boolean) => {
      update(
        localSearch
          ? { localSearch }
          : { localSearch, semanticSearch: false, semanticOff: undefined },
      )
      if (!localSearch) void dropKnowledgeIndex()
    },
    [update],
  )

  const { connected } = connections
  // The listings of every connected provider: each role may be any of their models.
  const all = useListings(connected)
  // Every model as the person tuned it (its window, how it takes tools - `agent/tuning.ts`): the
  // roles, the chat's lists and the run all read these. Nothing tuned: the very listings.
  const listings = useMemo(
    () => tunedListings(all.listings, settings.modelTuning),
    [all.listings, settings.modelTuning],
  )
  // The providers that can chat: every one but a server of pictures or speech only (its listing,
  // once read, has no chat model) - such a server never answers in the chat. A server that could,
  // but not with the models in use (they are still to be chosen, `models/in-use.ts`), stays the
  // chat's while it is the person's choice - the chat says why nothing can be sent, and never
  // moves to another provider by itself - or while nothing else can chat.
  const chosen = settings.roles.chat
  const chatting = useMemo(() => {
    const can = (p: ProviderId, among: typeof listings) => {
      const listing = among.find((l) => l.provider === p)
      return !listing || Boolean(pickTiers(p, listing.models))
    }
    const now = connected.filter(
      (p) => !isOwnEndpoint(p) || can(p, listings) || (p === chosen && can(p, all.full)),
    )
    return now.length ? now : connected.filter((p) => can(p, all.full))
  }, [connected, listings, all.full, chosen])
  // The provider that answers in the chat: the user's choice while it is connected, else the first.
  const operator = chosen && chatting.includes(chosen) ? chosen : chatting[0]

  // Where to start, once the vault is read: the chat if a provider is connected.
  const [started, setStarted] = useState(false)
  // Opened on `/app/voice` (only a host with paths has it): the conversation is offered, or with
  // it switched off, its setting.
  const [offerTalk, setOfferTalk] = useState(
    () =>
      host.features.paths &&
      parseAppPath(window.location.pathname, import.meta.env.BASE_URL).kind === 'voice',
  )
  const talkOffered = useCallback(() => setOfferTalk(false), [])
  const talkOn = Boolean(host.voiceConversation) && settings.voiceChat
  useEffect(() => {
    if (!connections.loaded || started) return
    setStarted(true)
    start()
    if (openMcp) open({ name: 'settings' })
    else if (offerTalk && !talkOn) {
      setOfferTalk(false)
      setSettingsTab('voice')
      open({ name: 'settings' })
    }
  }, [connections.loaded, started, start, open, openMcp, offerTalk, talkOn])

  const operatorRecord = operator ? all.entries[connected.indexOf(operator)]?.record : undefined
  // The person's choice per role; before settings version 4, ids of the chat provider's own.
  const choices = useMemo(
    () => settings.roleModels ?? legacyRoleModels(operator, operatorRecord?.overrides),
    [settings.roleModels, operator, operatorRecord],
  )
  const across = acrossOn(settings.autoAcross, connected.length)
  // Auto (the chat provider's three) and Auto across providers, each with the choices on top:
  // the one in use, and the other for the composer's menu.
  const roles = useMemo(() => {
    const at = (acrossAll: boolean) =>
      all.loaded
        ? resolveRoles({ operator, connected, listings: listings, choices, across: acrossAll })
        : { picks: undefined, fallbacks: [] }
    const plain = at(false)
    const wide = connected.length > 1 ? at(true) : plain
    return { plain, wide, inUse: across ? wide : plain }
  }, [all.loaded, listings, operator, connected, choices, across])
  // The roles as they would be with these models gone: a run asks when its provider says that a
  // model Auto picked is retired or gated (`use-app-agent.ts`).
  const repick = useCallback(
    (gone: ReadonlySet<string>) => {
      const left = listings.map((l) => ({
        ...l,
        models: l.models.map((model) =>
          gone.has(roleKey({ provider: l.provider, model }))
            ? { ...model, gone: true as const }
            : model,
        ),
      }))
      return resolveRoles({ operator, connected, listings: left, choices, across }).picks
    },
    [listings, operator, connected, choices, across],
  )
  // What answers in the chat: the three roles (Auto), or the one model chosen in the composer.
  const answering = useMemo(
    () => effectivePicks(roles.inUse.picks, singleRolePicks(listings, settings.chatModel)),
    [roles.inUse.picks, listings, settings.chatModel],
  )
  // "The chat's own" provider, for what follows it while the person chose none (web search,
  // pictures, the voice): the one the chat is on, if it answers - else the one that plans and
  // answers (the roles, or the model chosen in the menu, may all be on another).
  const ownProvider =
    operator && answering.picks && !providersOf(answering.picks).includes(operator)
      ? answering.picks.smart.provider
      : operator
  const setChatModel = useCallback(
    (choice: RoleModel | undefined) => update({ chatModel: choice }),
    [update],
  )
  // Auto (or Auto across providers) chosen in the menu: no one model, and the switch as chosen.
  const setAuto = useCallback(
    (acrossAll: boolean) => update({ chatModel: undefined, autoAcross: acrossAll }),
    [update],
  )
  const setAcross = useCallback((on: boolean) => update({ autoAcross: on }), [update])
  // "Use for the chat" (Settings → Providers): this provider answers from now on, alone - no one
  // model or role on another provider, not Auto across providers.
  const useForChat = useCallback(
    (provider: ProviderId) => {
      setChatProvider(provider)
      update((stored) => ({
        chatModel: undefined,
        autoAcross: false,
        roleModels: Object.fromEntries(
          Object.entries(stored.roleModels ?? choices).filter(([, c]) => c?.provider === provider),
        ),
      }))
    },
    [setChatProvider, choices, update],
  )
  // Whose models answer: the roles' providers, or the one of the model chosen. A server with no
  // model in use that can chat (`models/in-use.ts`) answers nothing, though the chat is on it.
  const answeringProviders = useMemo<readonly ProviderId[]>(
    () =>
      answering.picks
        ? providersOf(answering.picks)
        : operator && !(all.loaded && isOwnEndpoint(operator))
          ? [operator]
          : [],
    [answering.picks, operator, all.loaded],
  )
  useEffect(() => {
    const seen = () => {
      if (document.visibilityState === 'visible') modelsStore.refreshOld()
    }
    document.addEventListener('visibilitychange', seen)
    window.addEventListener('online', seen)
    return () => {
      document.removeEventListener('visibilitychange', seen)
      window.removeEventListener('online', seen)
    }
  }, [])
  // A role's model (Settings → Models): written with the other choices - the first change since
  // version 4 writes down the earlier ones too.
  const setRoleModel = useCallback(
    (tier: Tier, choice: RoleModel | undefined) =>
      update((stored) => {
        const { [tier]: _drop, ...rest } = stored.roleModels ?? choices
        return { roleModels: choice ? { ...rest, [tier]: choice } : rest }
      }),
    [choices, update],
  )
  // Who makes images (Settings: Images), and with which model of its listing - or the model of
  // pictures on this device, only while it is here AND WebGPU gives an adapter (asked only once
  // the model is here: nothing is probed for a person who never downloaded it).
  // The model chosen (`settings.deviceImageModel`: Janus-Pro on the graphics chip, or LCM on the
  // processor - no adapter asked for it).
  const deviceImageId = deviceImageModelOf(settings.deviceImageModel)
  const deviceImageOnGpu = DEVICE_MODELS[deviceImageId].device === 'webgpu'
  const deviceImageState = useDeviceModel(deviceImageId).state
  const deviceImageHere =
    deviceImageState === 'ready' &&
    (deviceImageOnGpu ? deviceModelsGpuBuilt() : deviceModelsBuilt())
  const deviceImageGpu = useWebgpu(deviceImageHere && deviceImageOnGpu)
  const deviceImage =
    deviceImageHere && (!deviceImageOnGpu || deviceImageGpu === true) ? deviceImageId : undefined
  const imageSource = resolveImageSource({
    enabled: settings.imageGeneration,
    engine: settings.imageEngine,
    chosen: settings.roles.image,
    operator: ownProvider,
    connected,
    listings: listings,
    device: deviceImage,
  })
  const imageProvider = imageSource?.kind === 'provider' ? imageSource.provider : undefined
  const imageModels = useModels(imageProvider)
  const imageModelId = imageModels.imagePick?.model.id
  const imageLabel = imageModels.imagePick?.model.label
  // Whether that model takes the person's picture with the prompt (`ProviderDef.image.references`).
  const imageReferences = imagesTakeReferences(imageProvider, imageModels.imagePick?.model)
  const imageVersion = imageProvider ? (connections.versions[imageProvider] ?? 0) : 0
  const imageDevice = imageSource?.kind === 'device' ? imageSource.model : undefined
  const image = useMemo<ImageChoice | undefined>(
    () =>
      imageDevice
        ? { device: imageDevice }
        : imageProvider && imageModelId
          ? {
              provider: imageProvider,
              modelId: imageModelId,
              ...(imageLabel ? { label: imageLabel } : {}),
              references: imageReferences,
              credentialVersion: imageVersion,
            }
          : undefined,
    [imageDevice, imageProvider, imageModelId, imageLabel, imageReferences, imageVersion],
  )
  // A model of pictures on this device becomes the maker - the picker calls it only once the
  // model is here (`ui/CapabilityPicker.tsx`); the choice as `models/device-choice.ts` writes it.
  const pickDeviceImage = useCallback(
    (id: DeviceModelId) => update(deviceChoicePatch('image', deviceImageModelOf(id))),
    [update],
  )
  const deviceImageChosen = deviceChoiceOf(settings, 'image') !== undefined
  const imageDeviceSettings = useMemo(
    () => ({
      chosen: deviceImageChosen,
      model: deviceImageId,
      onPick: pickDeviceImage,
      ready: deviceImage,
      inUse: imageDevice !== undefined,
    }),
    [deviceImageChosen, deviceImageId, pickDeviceImage, deviceImage, imageDevice],
  )
  const setImageProvider = useCallback(
    (id: ProviderId | undefined) =>
      update((stored) =>
        id
          ? {
              imageGeneration: true,
              imageEngine: 'provider',
              roles: { ...stored.roles, image: id },
            }
          : { imageGeneration: false },
      ),
    [update],
  )
  const setPictures = useCallback((pictures: PictureChoice) => update({ pictures }), [update])
  // The Decisions role (Settings → Models, off by default): a connected provider's decision model
  // while that provider is connected - a server's while its listing still has the model - or the
  // classifier on this device while it is here. Anything else: off, and the choice is kept.
  const decisionRole = settings.decisionRole
  const decisionDevice = useDeviceModel(DEVICE_DECISION_MODEL).state === 'ready'
  const decisionProvider =
    decisionRole?.engine === 'provider' && connected.includes(decisionRole.model.provider)
      ? decisionRole.model
      : undefined
  const decisionListed =
    decisionProvider &&
    (!isServerProvider(decisionProvider.provider) ||
      all.listings
        .find((l) => l.provider === decisionProvider.provider)
        ?.models.some((m) => m.id === decisionProvider.id))
  const decisionVersion = decisionProvider
    ? (connections.versions[decisionProvider.provider] ?? 0)
    : 0
  const decision = useMemo<DecisionChoice | undefined>(
    () =>
      decisionRole?.engine === 'device'
        ? decisionDevice && deviceModelsBuilt()
          ? { kind: 'device' }
          : undefined
        : decisionProvider && decisionListed
          ? {
              kind: 'provider',
              provider: decisionProvider.provider,
              modelId: decisionProvider.id,
              credentialVersion: decisionVersion,
            }
          : undefined,
    [
      decisionRole?.engine,
      decisionDevice,
      decisionProvider?.provider,
      decisionProvider?.id,
      decisionListed,
      decisionVersion,
    ],
  )
  // The Decisions role in the registry: the providers' decision models (the device's classifier is
  // the registry's own device backend) and the one chosen - while it is here, as `decision` above.
  const decisionList = useMemo(
    () => decisionBackends(connected, all.listings),
    [connected, all.listings],
  )
  const decisionSelected = !decision
    ? undefined
    : decision.kind === 'device'
      ? deviceBackendId(DEVICE_DECISION_MODEL)
      : backendId(decision.provider, decision.modelId)
  const setDecisionRole = useCallback(
    (role: DecisionRole | undefined) =>
      update(() => (role ? { decisionRole: role } : { decisionRole: undefined })),
    [update],
  )
  const decisionSettings = useMemo(
    () => ({ value: settings.decisionRole, onChange: setDecisionRole }),
    [settings.decisionRole, setDecisionRole],
  )
  // Who searches the web (Settings: Web search) - or would, once it is on - and with which model
  // of its listing: the person's while that provider searches and lists it, else the app's pick.
  const searchCandidate = resolveSearchProvider({
    enabled: true,
    chosen: settings.roles.search,
    operator: ownProvider,
    connected,
  })
  const searchModels = useModels(searchCandidate)
  const searchOverride =
    settings.searchModel && settings.searchModel.provider === searchCandidate
      ? settings.searchModel.id
      : undefined
  const searchPick =
    searchCandidate && searchModels.record
      ? pickSearchModel(searchCandidate, searchModels.record.listing.models, searchOverride)
      : undefined
  const searchModelId = searchPick?.model.id
  const searchLabel = searchPick?.model.label
  const searchVersion = searchCandidate ? (connections.versions[searchCandidate] ?? 0) : 0
  const search = useMemo(
    () =>
      settings.webSearch && searchCandidate && searchModelId
        ? {
            provider: searchCandidate,
            modelId: searchModelId,
            ...(searchLabel ? { label: searchLabel } : {}),
            credentialVersion: searchVersion,
          }
        : undefined,
    [settings.webSearch, searchCandidate, searchModelId, searchLabel, searchVersion],
  )
  const setWebSearch = useCallback((webSearch: boolean) => update({ webSearch }), [update])
  const setSearchProvider = useCallback(
    (id: ProviderId) => update((stored) => ({ roles: { ...stored.roles, search: id } })),
    [update],
  )
  const setSearchModel = useCallback(
    (id: string | undefined) =>
      update({
        searchModel: id && searchCandidate ? { provider: searchCandidate, id } : undefined,
      }),
    [update, searchCandidate],
  )
  // Search by meaning (Settings → Memory, under the index). Off: Settings suggests a provider
  // (the person's pick, else the chat's, else the first that can). On: ONLY the provider and the
  // model saved when it was turned on (or the person switched to) - never the chat's provider or
  // a new connection. Not known yet (the vault or the listing not read): nothing sent, nothing
  // cleared. The saved one gone (its key removed, its model no longer listed): it turns itself
  // off - the vectors deleted, Settings says why - never a fallback.
  const semanticOn = settings.localSearch && settings.semanticSearch
  const embedSuggest = resolveEmbeddingProvider({
    chosen: settings.roles.embeddings,
    operator: ownProvider,
    connected,
  })
  const embedProvider = semanticOn ? settings.roles.embeddings : embedSuggest
  const embedModels = useModels(embedProvider)
  // On this device (saved at turn-on): on while the model is here - else it turns itself off.
  const semanticDevice = settings.semanticEngine === 'device'
  // Which model of this device embeds: the one saved (e5 by default).
  const deviceEmbedModel = deviceEmbeddingModelOf(settings.deviceEmbeddingModel)
  const deviceEmbed = useDeviceModel(deviceEmbedModel)
  const providerSemantic = resolveSemantic({
    on: semanticOn && !semanticDevice,
    provider: settings.roles.embeddings,
    model: settings.embeddingModel,
    connectionsKnown: connections.loaded && !connections.failed,
    connected,
    listing:
      embedModels.loaded && embedModels.record?.provider === settings.roles.embeddings
        ? embedModels.record?.listing
        : undefined,
    refreshing: embedModels.refreshing === true,
  })
  const semantic = semanticDevice
    ? resolveDeviceSemantic({ on: semanticOn, state: deviceEmbed.state })
    : providerSemantic
  const semanticOnProvider = semantic.kind === 'on' ? semantic.provider : undefined
  const semanticOnModel = semantic.kind === 'on' ? semantic.modelId : undefined
  // The embedder is the REGISTRY's embeddings backend (`route.ts`' `semanticFromRegistry`): the
  // one Settings saved, as the registry lists it now - only while it is ready; else nothing is
  // sent and nothing cleared (unknown), as before. Another backend means other vectors: the
  // index clears them and embeds again (its key), as before.
  const registry = useCapabilities()
  const savedEmbedder =
    semantic.kind === 'device'
      ? deviceBackendId(deviceEmbedModel)
      : semanticOnProvider && semanticOnModel
        ? backendId(semanticOnProvider, semanticOnModel)
        : undefined
  const embedChoice = semanticFromRegistry(
    registry,
    semantic.kind,
    savedEmbedder,
    connections.versions,
  )
  const embedChoiceKey = JSON.stringify(embedChoice)
  useEffect(
    () => setSemanticChoice(JSON.parse(embedChoiceKey) as Parameters<typeof setSemanticChoice>[0]),
    [embedChoiceKey],
  )
  // Why it turned itself off (`semanticOffOf`), as a string the effect can depend on - the
  // resolution is a new object at every render.
  const goneOff = semantic.kind === 'gone' ? JSON.stringify(semanticOffOf(semantic)) : undefined
  const saveModel = semantic.kind === 'save' ? semantic.modelId : undefined
  const saveProvider = semantic.kind === 'save' ? semantic.provider : undefined
  useEffect(() => {
    if (goneOff) {
      // Turned off by itself: nothing is sent anywhere else, the vectors are deleted, and
      // Settings says why - also when no provider was saved at all.
      const semanticOff = JSON.parse(goneOff) as SemanticOff
      update((stored) => (stored.semanticSearch ? { semanticSearch: false, semanticOff } : {}))
      void dropKnowledgeVectors()
    } else if (saveModel && saveProvider) {
      // On with a provider and no model of it saved (a record from before the model was saved):
      // the model Settings shows for it is saved before anything is sent.
      const provider = saveProvider
      update((stored) =>
        stored.semanticSearch &&
        stored.roles.embeddings === provider &&
        stored.embeddingModel?.provider !== provider
          ? { embeddingModel: { provider, id: saveModel } }
          : {},
      )
    }
  }, [goneOff, saveModel, saveProvider, update])
  const semanticSettings: SemanticSettings = {
    enabled: semanticOn,
    onEnabled: (on, chosen) => {
      if (!on) {
        update({ semanticSearch: false })
        void dropKnowledgeVectors()
        return
      }
      if (!chosen) return
      // On this device: that is saved - nothing goes to a provider, whatever is connected.
      if (chosen.provider === 'device') {
        update({
          semanticSearch: true,
          semanticEngine: 'device',
          deviceEmbeddingModel: deviceEmbeddingModelOf(chosen.model),
          semanticOff: undefined,
        })
        return
      }
      const embeds = chosen.provider
      // On: the provider and the model Settings showed are saved - and only they embed.
      update((stored) => ({
        semanticEngine: 'provider',
        semanticSearch: true,
        roles: { ...stored.roles, embeddings: embeds },
        embeddingModel: { provider: embeds, id: chosen.model },
        semanticOff: undefined,
      }))
    },
    provider: semanticDevice ? 'device' : embedProvider,
    model: semanticDevice
      ? deviceEmbedModel
      : settings.embeddingModel && settings.embeddingModel.provider === embedProvider
        ? settings.embeddingModel.id
        : undefined,
    onProvider: (id, model) =>
      id === 'device'
        ? update({
            semanticEngine: 'device',
            ...(model ? { deviceEmbeddingModel: deviceEmbeddingModelOf(model) } : {}),
          })
        : update((stored) => ({
            semanticEngine: 'provider',
            roles: { ...stored.roles, embeddings: id },
          })),
    // Off: the model shown - of the device's, the one the switch will turn on with.
    onModel: (id: string | undefined) =>
      semanticDevice
        ? update({ deviceEmbeddingModel: deviceEmbeddingModelOf(id) })
        : update({
            embeddingModel: id && embedProvider ? { provider: embedProvider, id } : undefined,
          }),
    onSwitch: (provider, model) => {
      // While on: the person switched - everything is embedded again with these (the worker
      // clears the vectors of the model before).
      update((stored) =>
        !stored.semanticSearch
          ? {}
          : provider === 'device'
            ? { semanticEngine: 'device', deviceEmbeddingModel: deviceEmbeddingModelOf(model) }
            : {
                semanticEngine: 'provider',
                roles: { ...stored.roles, embeddings: provider },
                embeddingModel: { provider, id: model },
              },
      )
    },
    stopped: semanticOn ? undefined : settings.semanticOff,
  }
  // Voice (Settings: Voice): who transcribes and who reads aloud, with which model and voice.
  const voice = useVoice({
    settings,
    operator: ownProvider,
    connected,
    versions: connections.versions,
    update,
  })
  // The chat's voice is the REGISTRY's (`route.ts`): its transcription and speech backends, each
  // only while ready; a chosen one that is not ready is `pending` - the chat offers its download.
  const routedVoice = useRoutedVoice(voice.switches)
  // A conversation by voice (Settings: Voice) needs speech to text and read aloud of its own,
  // whatever the chat's microphone and Listen switches say: routed as if both were on.
  const talkSwitches = useMemo(
    () => ({
      ...voice.switches,
      dictation: false,
      browserDictation: false,
      voiceMessages: true,
      readAloud: true,
    }),
    [voice.switches],
  )
  const talkRoute = useRoutedVoice(talkSwitches).voice
  const googleKey = connected.includes('google')
  const talk = useMemo<TalkSettings | undefined>(
    () =>
      host.voiceConversation && {
        on: settings.voiceChat,
        way: settings.voiceChatWay,
        name: settings.voiceChatName,
        silenceMinutes: settings.voiceChatSilenceMinutes,
        maxMinutes: settings.voiceChatMaxMinutes,
        strict: settings.voiceChatStrict,
        autopilot: settings.voiceChatAutopilot,
        autopilotSeen: settings.voiceChatAutopilotSeenVersion,
        consent: settings.voiceChatConsent,
        tasks: settings.voiceChatTasks,
        taskTokens: settings.voiceChatTaskTokens,
        googleKey,
        chain: { stt: talkRoute.voiceMessages, tts: talkRoute.readAloud },
        onChange: update,
      },
    [
      settings.voiceChat,
      settings.voiceChatWay,
      settings.voiceChatName,
      settings.voiceChatSilenceMinutes,
      settings.voiceChatMaxMinutes,
      settings.voiceChatStrict,
      settings.voiceChatAutopilot,
      settings.voiceChatAutopilotSeenVersion,
      settings.voiceChatConsent,
      settings.voiceChatTasks,
      settings.voiceChatTaskTokens,
      googleKey,
      talkRoute,
      update,
    ],
  )
  // THE capability registry (`capabilities/`): what can run now, for every capability - Settings,
  // the agent's per-run instruction and its tools read it from the store, never a list of their own.
  // A model's fine settings as the registry reads them: the window the run uses (a cloud model's
  // never above its listed one - the tuned listing has it) and the tool way.
  const overrides = useMemo(() => {
    const read = modelOverridesOf(settings.modelTuning)
    return (provider: ProviderId, id: string) => {
      const t = read(provider, id)
      if (t.window === undefined && t.tools === undefined) return undefined
      const tuned = listings.find((l) => l.provider === provider)?.models.find((m) => m.id === id)
      const window = t.window !== undefined ? (tuned?.contextWindow ?? t.window) : undefined
      return {
        ...(window !== undefined ? { window } : {}),
        ...(t.tools ? { tools: t.tools } : {}),
      }
    }
  }, [settings.modelTuning, listings])
  usePublishRegistry({
    connected,
    overrides,
    listings: all.listings,
    selections: {
      ...(settings.chatModel ? { chat: settings.chatModel } : {}),
      ...(image ? { image } : {}),
      ...voice.selected,
      ...(semantic.kind === 'device'
        ? { embeddings: { provider: 'device' as const, modelId: deviceEmbedModel } }
        : semanticOnProvider && semanticOnModel
          ? { embeddings: { provider: semanticOnProvider, modelId: semanticOnModel } }
          : {}),
      ...(decisionSelected ? { decisions: decisionSelected } : {}),
    },
    decisionBackends: decisionList,
  })
  const searchSettings = {
    enabled: settings.webSearch,
    onEnabled: setWebSearch,
    provider: searchCandidate,
    onProvider: setSearchProvider,
    model: searchOverride,
    onModel: setSearchModel,
  }
  // The assistant changing the app (`agent/self-settings.ts`): the very functions Settings
  // calls, and what Settings shows. Every change is asked in the chat before it is made.
  const [mcpPrefill, setMcpPrefill] = useState<McpPrefill | undefined>()
  const self: SelfSettings = {
    enabled: settings.selfSettings,
    off: settings.selfSettingsOff,
    controls: {
      stored: readSettings,
      connected,
      listings,
      roleChoices: choices,
      detected,
      setAppearance: (appearance) => update({ appearance }),
      setLanguage,
      setChatModel,
      setAuto,
      setRoleModel,
      imageProvider,
      deviceImage,
      setImageProvider,
      pickDeviceImage,
      setPictures,
      searchProvider: searchCandidate,
      setWebSearch,
      voice: voice.settings,
      setMemory,
      setSubagents,
      setFeatures,
      setSkillsOff,
      mcp: { records: readRecords, manager: loadMcpManager, oauth: host.features.mcpOAuth },
      hostTab: host.settingsTab,
      // The person may have gone on to a form meanwhile: what they typed there is theirs.
      openSettings: (tab) => {
        if (typing()) return false
        setSettingsTab(tab)
        open({ name: 'settings' })
        return true
      },
      openProvider: (provider) => {
        if (typing()) return false
        open({ name: 'connect', provider })
        return true
      },
      openMcpForm: (form) => {
        if (typing()) return false
        setMcpPrefill(form)
        setSettingsTab('mcp')
        open({ name: 'settings' })
        return true
      },
    },
  }
  // The provider a models screen is for (one no longer connected: the chat provider's roles).
  const viewed =
    screen.name === 'tiers' || screen.name === 'models'
      ? connected.includes(screen.provider)
        ? screen.provider
        : operator
      : undefined
  const viewedModels = useModels(viewed)
  // A provider's own models screen only with more than one provider: with one, its models ARE
  // the roles, and the roles screen is shown (no extra step).
  const ownModels = screen.name === 'models' && connected.length > 1 && viewed === screen.provider

  const [running, setRunning] = useState(false)
  // Something typed in a chat that is not shown (the chat keeps one box for each).
  const [hiddenDrafts, setHiddenDrafts] = useState(false)
  const updating = useUpdate(running)
  // Nor is this window loaded again by the service worker while an answer is written, or in the
  // seconds after, in which its chat is saved.
  useEffect(() => {
    if (!running) return
    const off = holdReload(() => true)
    return () => void setTimeout(off, SAVE_GRACE_MS)
  }, [running])

  // Fine settings: one model's (`tune`), and the agent's own (Models → Advanced).
  const setTuning = useCallback(
    (provider: ProviderId, id: string, patch: TunePatch | 'reset') =>
      update((stored) => ({
        modelTuning:
          patch === 'reset'
            ? withoutTuning(stored.modelTuning, provider, id)
            : withTuning(stored.modelTuning, provider, id, patch),
      })),
    [update],
  )
  const setPrefs = useCallback(
    (patch: Partial<Record<keyof AgentPrefs, unknown>> | 'reset') =>
      update((stored) => ({
        agentPrefs: patch === 'reset' ? undefined : withPrefs(stored.agentPrefs, patch),
      })),
    [update],
  )
  // A role's thinking level (its card in Models); '' is Auto.
  const setRoleThinking = useCallback(
    (role: ThinkingRole, level: string) =>
      update((stored) => ({ roleTuning: withRoleThinking(stored.roleTuning, role, level) })),
    [update],
  )
  const openTune = useCallback(
    (provider: ProviderId, model: string, focus?: TuneFocus) =>
      open({ name: 'tune', provider, model, ...(focus ? { focus } : {}) }),
    [open],
  )
  // Which of a server's (or the gateway's) models the app may use: the screen of the choice, and
  // the choice kept in the server's entry or the settings (made over what is stored: another tab
  // may have changed it).
  const openChoice = useCallback(
    (provider: ProviderId) => open({ name: 'inuse', provider }),
    [open],
  )
  const setModelUse = useCallback(
    (provider: ProviderId, change: (stored: ModelUse | undefined) => ModelUse) => {
      if (isGatewayProvider(provider)) {
        update((stored) => ({
          modelUse: { ...stored.modelUse, [provider]: change(stored.modelUse?.[provider]) },
        }))
        return
      }
      if (!isServerProvider(provider)) return
      const id = serverIdOf(provider)
      update((stored) => ({
        servers: stored.servers.some((s) => s.id === id)
          ? stored.servers.map((s) => (s.id === id ? { ...s, models: change(s.models) } : s))
          : [...stored.servers, { id, name: serverName(provider), models: change(undefined) }],
      }))
    },
    [update],
  )
  const tuningProps = useMemo(() => {
    // A summary model that is no longer in use writes nothing: Auto does (the choice is kept).
    const summary = settings.agentPrefs?.summariser
    const off =
      summary &&
      isOwnEndpoint(summary.provider) &&
      listings
        .find((l) => l.provider === summary.provider)
        ?.models.every((m) => m.id !== summary.id)
    return {
      models: settings.modelTuning,
      roles: settings.roleTuning,
      prefs: off ? { ...settings.agentPrefs, summariser: undefined } : settings.agentPrefs,
    }
  }, [settings.modelTuning, settings.roleTuning, settings.agentPrefs, listings])
  // Who may write the summaries: every connected chat model (the agent's Advanced).
  const summarisers = useMemo(
    () =>
      listings.flatMap((l) =>
        eligibleModels(l.provider, l.models).map((m) => ({
          provider: l.provider,
          id: m.id,
          label: connected.length > 1 ? `${m.label} · ${PROVIDERS[l.provider].label}` : m.label,
        })),
      ),
    [listings, connected.length],
  )

  // One of the person's servers named (added, or renamed in its form): its entry in the list.
  const nameServer = (provider: ProviderId, name: string) => {
    if (!isServerProvider(provider)) return
    const id = serverIdOf(provider)
    update((stored) => ({
      servers: stored.servers.some((s) => s.id === id)
        ? stored.servers.map((s) => (s.id === id ? { ...s, name } : s))
        : [...stored.servers, { id, name }],
    }))
  }

  const connect = async (provider: ProviderId, credential: Credential) => {
    await connections.connect(provider, credential)
    // Connecting "Chat on this device" is a download, not a choice: it becomes the chat's provider only
    // by the person's "Use for chat" (it answers anyway while nothing else is connected).
    if (!operator && !PROVIDERS[provider].onDevice) setChatProvider(provider)
    // In the key form's place: Back from the models does not show a form that is done.
    open({ name: 'tiers', provider }, true)
  }

  // Close: straight to the chat from any depth - offered whenever there is a chat (a provider is
  // connected). Text typed into a form and not saved (a key, a server's address) is not dropped
  // silently: Close and Esc ask once.
  const canClose = Boolean(operator) && screen.name !== 'home'
  const focusComposer = useRef(false)
  const leave = useCallback(() => {
    if (hasUnsavedInput(document) && !window.confirm(t('set.closeConfirm'))) return
    focusComposer.current = true
    close()
  }, [close, t])
  // Back in the chat after Close: the focus goes to the message field, once it is there.
  const inChat = screen.name === 'home' && Boolean(operator)
  // Whether the chat was left with a run going or a message half written (see `chat` below).
  const chatKept = useRef(false)
  const wasInChat = useRef(false)
  if (inChat !== wasInChat.current) {
    wasInChat.current = inChat
    chatKept.current =
      !inChat &&
      (running ||
        hiddenDrafts ||
        Boolean(document.querySelector<HTMLTextAreaElement>(COMPOSER)?.value.trim()) ||
        // Files attached to it, or a recording being made.
        Boolean(document.querySelector('.awr-composer2 :is(.awr-files, .awr-recording)')))
  }
  // Another tab restored a backup while a chat this one could not save is held, and no chat is on
  // screen to save it or to say so (`ChatRoute` does, in the chat): tried from here, else the
  // chat is opened. (With no provider there is no chat to open: the browser asks before the load.)
  const keeping = useSyncExternalStore(watchKeeping, isKeeping)
  useEffect(() => {
    // (A chat kept under the screen saves and starts again itself.)
    if (!keeping || inChat || chatKept.current) return
    void import('./state/unsaved-chats.ts')
      .then(({ saveHeldChats }) => saveHeldChats({ voiceMessage: t('chat.voiceMessage') }))
      .then((saved) => {
        if (saved || !operator) restartKept()
        else close()
      })
  }, [keeping, inChat, operator, close, t])
  useEffect(() => {
    if (!inChat || !focusComposer.current) return
    let frames = 0
    let frame = requestAnimationFrame(function look() {
      const field = document.querySelector<HTMLElement>(COMPOSER)
      if (field) {
        focusComposer.current = false
        field.focus()
      } else if (frames++ < 600) frame = requestAnimationFrame(look)
    })
    return () => cancelAnimationFrame(frame)
  }, [inChat])
  // Esc closes like Close - unless something of the screen is open and takes Esc itself (a
  // dialog, a menu, a choice list), or another handler already used the key.
  useEffect(() => {
    if (!canClose) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      if (e.target instanceof HTMLSelectElement) return
      const open = ['dialog[open]', '[role="dialog"]', '[role="menu"]', '[aria-modal="true"]']
      // (one of the chat kept under this screen is not on it)
      if (document.querySelector(open.map((s) => `${s}:not([hidden] *)`).join())) return
      e.preventDefault()
      leave()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [canClose, leave])
  const head = (title: string) => (
    <ScreenHead title={title} onBack={back} onClose={canClose ? leave : undefined} />
  )

  const banner = (
    <>
      {StorageNote && <StorageNote inSettings={screen.name === 'settings'} />}
      {note && (
        <p className="offline update" role="status" data-testid="replaced-note">
          <span>{t(note === 'wiped' ? 'tabs.wiped' : 'tabs.restored')}</span>
          <button type="button" className="btn btn--small" onClick={() => setNote(undefined)}>
            {t('common.dismiss')}
          </button>
        </p>
      )}
      {!online && (
        <p className="offline" role="status">
          {t('pwa.offline')}
        </p>
      )}
      {updating.offer && (
        <p className="offline update" role="status">
          <span>{t('pwa.updateReady')}</span>
          <button type="button" className="btn btn--small" onClick={updating.apply}>
            {t('pwa.reload')}
          </button>
        </p>
      )}
    </>
  )

  if (!connections.loaded || !started) return <StartSplash />

  // The chat stays mounted under another screen while it has something to lose: an answer being
  // written, in any chat (its agent lives there), or a message typed and not sent.
  const chat = operator && (inChat || chatKept.current) && (
    <Suspense fallback={<Splash />}>
      <ChatRoute
        operator={operator}
        connected={connected}
        versions={connections.versions}
        listings={listings}
        picks={answering.picks}
        repick={repick}
        listing={!all.loaded || all.entries.some((e) => e.refreshing && !e.record)}
        autoPicks={roles.plain.picks}
        acrossPicks={connected.length > 1 ? roles.wide.picks : undefined}
        across={across}
        chatModel={answering.single}
        onChatModel={setChatModel}
        onAuto={setAuto}
        image={image}
        pictures={settings.pictures}
        search={search}
        decision={decision}
        voice={routedVoice.voice}
        voicePending={routedVoice.pending}
        voiceOn={{
          speechToText: voice.switches.dictation || voice.switches.voiceMessages,
          readAloud: voice.switches.readAloud,
        }}
        onVoiceSettings={() => {
          setSettingsTab('voice')
          open({ name: 'settings' })
        }}
        skillsOff={settings.skillsOff}
        memory={settings.memory}
        subagents={settings.subagents}
        features={features}
        egress={readHosts}
        onAllowSite={addAllowedSite}
        siteKeys={settings.siteKeys}
        askUser={settings.askUser}
        localSearch={settings.localSearch}
        approvalMode={settings.approvalMode}
        onApprovalMode={setApprovalMode}
        tuning={tuningProps}
        onTune={openTune}
        thinking={settings.thinking}
        onThinking={setThinking}
        onSettings={() => open({ name: 'settings' })}
        onSearchSettings={() => {
          setSettingsTab('search')
          open({ name: 'settings' })
        }}
        onModels={() => open({ name: 'tiers', provider: operator })}
        onChooseModels={openChoice}
        onRunning={setRunning}
        onHiddenDrafts={setHiddenDrafts}
        covered={!inChat}
        install={install}
        {...(talk ? { talk } : {})}
        offerTalk={offerTalk}
        onTalkOffered={talkOffered}
        self={self}
        banner={inChat ? banner : null}
      />
    </Suspense>
  )

  // A models screen with no model for the roles: a server whose models are still to be chosen
  // says so here (else they are still being read).
  const noRoles = (provider: ProviderId | undefined): React.ReactNode =>
    all.loaded && provider && isOwnEndpoint(provider) && !roles.inUse.picks ? (
      <section className="tiers" aria-label={t('tiers.title')}>
        <ModelsInUseCard provider={provider} onChoose={openChoice} />
        {connected.map((id) =>
          id === provider ? null : (
            <ChooseModelsNote key={id} provider={id} onChoose={openChoice} />
          ),
        )}
      </section>
    ) : (
      <Splash />
    )

  const over = (): React.ReactNode => {
    if (screen.name === 'connect' && PROVIDERS[screen.provider].onDevice) {
      return (
        <Page install={install} head={head(t('device.title'))}>
          {banner}
          <Suspense fallback={<Splash />}>
            <OnDeviceSetup
              connected={connected.includes(screen.provider)}
              onReady={() => connections.connect(screen.provider, {})}
              onRecheck={() => connections.recheck(screen.provider)}
              onRemove={() => connections.remove(screen.provider)}
              onDone={() => open({ name: 'tiers', provider: screen.provider }, true)}
            />
          </Suspense>
        </Page>
      )
    }

    if (screen.name === 'connect') {
      return (
        <Page
          install={install}
          head={head(
            isServerProvider(screen.provider) && connected.includes(screen.provider)
              ? t('srv.editTitle', { server: PROVIDERS[screen.provider].label })
              : t('key.title', {
                  // A new server has no name yet: the kind's, without the id made for it.
                  provider: isServerProvider(screen.provider)
                    ? serverKindName()
                    : PROVIDERS[screen.provider].label,
                }),
          )}
        >
          {banner}
          {isServerProvider(screen.provider) ? (
            <ServerKeyForm
              key={screen.provider}
              provider={screen.provider}
              connected={connected.includes(screen.provider)}
              onConnect={(credential) => connect(screen.provider, credential)}
              onName={(name) => nameServer(screen.provider, name)}
            />
          ) : (
            <KeyForm
              provider={screen.provider}
              onConnect={(credential) => connect(screen.provider, credential)}
            />
          )}
        </Page>
      )
    }

    if (screen.name === 'models' && ownModels) {
      const m = viewedModels
      const { provider } = screen
      return (
        <Page
          install={install}
          wide
          head={head(t('tiers.providerTitle', { provider: PROVIDERS[provider].label }))}
        >
          {banner}
          {m.record && roles.inUse.picks ? (
            <ProviderModelsScreen
              provider={provider}
              picks={roles.inUse.picks}
              single={answering.single}
              fallbacks={roles.inUse.fallbacks}
              listings={listings}
              choices={choices}
              onChoice={setRoleModel}
              onRoles={() => open({ name: 'tiers', provider })}
              onContinue={leave}
              onTune={openTune}
              onChooseModels={openChoice}
            />
          ) : (
            noRoles(provider)
          )}
        </Page>
      )
    }

    if (screen.name === 'tiers' || screen.name === 'models') {
      const m = viewedModels
      return (
        <Page install={install} wide head={head(t('tiers.title'))}>
          {banner}
          {m.record && viewed && roles.inUse.picks ? (
            <TiersScreen
              provider={viewed}
              connected={connected}
              picks={roles.inUse.picks}
              single={answering.single}
              fallbacks={roles.inUse.fallbacks}
              listings={listings}
              choices={choices}
              onChoice={setRoleModel}
              across={across}
              onAcross={setAcross}
              onContinue={leave}
              onTune={openTune}
              onChooseModels={openChoice}
              roleTuning={settings.roleTuning}
              onThinking={setRoleThinking}
            />
          ) : (
            noRoles(viewed)
          )}
        </Page>
      )
    }

    if (screen.name === 'inuse') {
      const { provider } = screen
      return (
        <Page install={install} wide head={head(t('use.title'))}>
          {banner}
          {connected.includes(provider) ? (
            <Suspense fallback={<Splash />}>
              <ModelsInUseScreen
                key={provider}
                provider={provider}
                onChange={(change) => setModelUse(provider, change)}
              />
            </Suspense>
          ) : (
            <Splash />
          )}
        </Page>
      )
    }

    if (screen.name === 'tune') {
      const raw = all.listings
        .find((l) => l.provider === screen.provider)
        ?.models.find((m) => m.id === screen.model)
      return (
        <Page install={install} head={head(t('tune.title'))}>
          {banner}
          <Suspense fallback={<Splash />}>
            <ModelTuneScreen
              key={`${screen.provider}|${screen.model}`}
              provider={screen.provider}
              modelId={screen.model}
              model={raw}
              tuning={tuningOf(settings.modelTuning, screen.provider, screen.model)}
              focus={screen.focus}
              onTune={(patch) => setTuning(screen.provider, screen.model, patch)}
            />
          </Suspense>
        </Page>
      )
    }

    if (screen.name === 'settings') {
      return (
        <Page install={install} wide head={head(t('set.title'))}>
          {banner}
          <SettingsScreen
            tab={settingsTab}
            onTab={setSettingsTab}
            skillsOff={settings.skillsOff}
            onSkillsOff={setSkillsOff}
            approvalMode={settings.approvalMode}
            memory={settings.memory}
            onMemory={setMemory}
            subagents={settings.subagents}
            onSubagents={setSubagents}
            features={features}
            onFeatures={setFeatures}
            egress={settings.egress}
            egressAllow={settings.egressAllow}
            egressFromChat={settings.egressFromChat}
            siteKeys={settings.siteKeys}
            onEgress={setEgress}
            askUser={settings.askUser}
            onAskUser={setAskUser}
            onApprovalMode={setApprovalMode}
            localSearch={settings.localSearch}
            onLocalSearch={setLocalSearch}
            semantic={semanticSettings}
            single={answering.single}
            roles={roles.inUse}
            decision={decisionSettings}
            across={across}
            onAcross={setAcross}
            connected={connected}
            imageProvider={imageProvider}
            onImageProvider={setImageProvider}
            imageDevice={imageDeviceSettings}
            pictures={settings.pictures}
            onPictures={setPictures}
            appearance={settings.appearance}
            onAppearance={(appearance) => update({ appearance })}
            search={searchSettings}
            voice={voice.settings}
            {...(talk ? { talk } : {})}
            install={install}
            answering={answeringProviders}
            onUse={useForChat}
            onConnect={(id) => open({ name: 'connect', provider: id })}
            onRoles={() => operator && open({ name: 'tiers', provider: operator })}
            onModels={(id) => open({ name: 'models', provider: id })}
            onChooseModels={openChoice}
            onRecheck={connections.recheck}
            onRemove={connections.remove}
            onDeleteEverything={deleteEverything}
            advanced={{
              prefs: settings.agentPrefs ?? {},
              onPrefs: setPrefs,
              summarisers,
              answering: answering.picks?.smart.model.label,
            }}
            self={{
              enabled: settings.selfSettings,
              off: settings.selfSettingsOff,
              onEnabled: (selfSettings) => update({ selfSettings }),
              onOff: (selfSettingsOff) => update({ selfSettingsOff }),
              prefill: mcpPrefill,
              onPrefillUsed: () => setMcpPrefill(undefined),
            }}
          />
        </Page>
      )
    }

    if (operator) return null

    return (
      <Page install={install}>
        {banner}
        <OnboardingIntro />
        <ProviderPicker
          connected={connected}
          onPick={(provider) => open({ name: 'connect', provider })}
        />
        <p className="muted small">{t('onb.more')}</p>
        <Suspense fallback={null}>
          <RestoreStart open={openRestore} />
        </Suspense>
        <LegalLinks />
      </Page>
    )
  }

  return (
    <>
      {chat}
      {over()}
    </>
  )
}
