import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LanguageModel } from 'ai'
import {
  createFileTools,
  createSubagentTool,
  fitReferenceInWorker,
  type BrowserAgentConfig,
  type AgentToolSet,
  type AgentEvent,
  type MediaImageModel,
  type MediaTranscriptionModel,
  type Skill,
  type ToolApprovalMode,
  type ToolPermission,
} from '@dudko.dev/agent-web'
import { useAgent, type AgentRunInfo } from '@dudko.dev/agent-web-react'
import { host } from '#app-host'
import { getWorkspace, readBytes } from '../files/workspace.ts'
import { TIERS, type Tier } from '../models/families.ts'
import { roleKey, type ProviderListing, type RolePicks } from '../models/rank.ts'
import { modelsStore, voiceModelsOf } from '../models/store.ts'
import { runFacts } from '../models/roles.ts'
import {
  watchImageModel,
  watchModel,
  watchTranscriptionModel,
  withSuccessor,
} from '../models/watch.ts'
import { servedTranscriptionModel } from './voice.ts'
import { deviceImageModel, deviceTranscriptionModel } from '../device-models/adapters.ts'
import type { Locale } from '../i18n/detect.ts'
import { speechLang } from '../voice-chat/logic.ts'
import {
  DEVICE_DECISION_MODEL,
  DEVICE_MODELS,
  IMAGE_BOUND_MS,
  type DeviceModelId,
} from '../device-models/models.ts'
import { isDeviceStt, type SttChoice } from '../state/use-voice.ts'
import { PROVIDERS, buildModel } from '../providers/registry.ts'
import { serverIdOf, type ProviderId, type ServerProviderId } from '../providers/types.ts'
import { mediaMakerOf, type MediaMaker } from '../models/maker.ts'
import { isFrozen, onFreeze } from '../state/other-tabs.ts'
import { siteHeadersOf, useSiteKeys } from '../state/site-keys.ts'
import type { SiteKeyRecord } from './site-keys.ts'
import { isEnding } from '../state/work.ts'
import { getCredential } from '../state/vault.ts'
import type { Credential } from '../providers/types.ts'
import { getSessions } from '../state/stores.ts'
import { buildKey, buildModels, slotKey, type ModelSlot } from './build.ts'
import { FittingStore, overheadTokens } from './fit-history.ts'
import {
  helpersPerRunOf,
  tuneConfig,
  type AgentPrefs,
  type ModelTunings,
  type RoleTuning,
} from './tuning.ts'
import {
  dynamicSubagents,
  helperDescription,
  HELPER_LIMITS,
  HELPER_TOOL,
  helperConfig,
  helperProfiles,
  limitPerRun,
  type HelperProfile,
} from './helpers.ts'
import type { ModelFailure } from './use-unavailable.ts'
import { appRuns, modeOfCall, ownRuns, type TaskRuns } from './runs.ts'
import { createDocTools } from '../tools/docs/tools.ts'
import { createSqlTools } from '../tools/sql/tools.ts'
import { agentRules } from './consent.ts'
import type { SelfTools } from './use-self-settings.ts'
import {
  ALL_FEATURES,
  excludedFor,
  featuresKey,
  withFeatures,
  type ToolFeatures,
} from './features.ts'
import { seesToolPictures, withHostInstruction, withHostRules } from '../host/merge.ts'
import type { PictureChoice } from '../state/settings.ts'
import {
  COMPACT_WINDOW,
  describeContext,
  systemInstruction,
  withoutConverters,
} from './instructions.ts'
import { decisionConfig, type DecisionChoice } from './decision.ts'
import { DEVICE_DECISION_THRESHOLD, deviceDecisionModel } from '../device-models/decision.ts'
import { searchConfig, type SearchChoice } from './search.ts'
import { onlyAdded } from './egress.ts'
import { webRun } from './web-run.ts'
import { shownStatus } from './starting.ts'
import { providerFetch } from '../providers/http.ts'
import type { Fact } from '../memory/facts.ts'
import { getFactsStore } from '../memory/store.ts'
import { createMemoryTools } from '../memory/tools.ts'
import { getLessonsStore } from '../memory/lesson-store.ts'
import { LESSON_LIMITS } from '../memory/lessons.ts'
import type { KnowledgeService } from '../knowledge/service.ts'
import type { ChatSource } from '../knowledge/sources.ts'
import { createKnowledgeTools } from '../knowledge/tools.ts'
import { createVoiceTools } from '../voice-clone/tool.ts'
import { getPersonClips } from '../voice-clone/person-clips.ts'
import { readSettings, updateSettings } from '../state/settings.ts'
import { defaultOf, deviceBackendId, type Backend } from '../capabilities/registry.ts'
import { registrySnapshot } from '../capabilities/store.ts'
import { createImageRouter, imageModelsNow } from './image-tool.ts'
import { createTranscribeRouter } from './transcribe-tool.ts'
import { voiceAndSearchNow } from '../capabilities/now.ts'
import { semanticChoice } from '../knowledge/progress.ts'
import { controllerThinking, modelLevelsAbove } from './thinking-levels.ts'
import type { ThinkingChoice } from '@dudko.dev/agent-web-ui'

/** run_js's limits: small programs, exact results (the core's bounds: see its sandbox docs). */
export const SANDBOX_LIMITS = {
  timeoutMs: 10_000,
  memoryLimitBytes: 64 * 1024 * 1024,
  maxOutputChars: 8_000,
  maxCodeChars: 20_000,
} as const

/**
 * Media calls one run may make (`media.maxCalls`): images made and recordings transcribed
 * together - each is paid for with the person's key. A run makes at most four images, fewer when
 * it had recordings to transcribe.
 */
export const MAX_IMAGES_PER_RUN = 4

/**
 * `media.fitReference`: a reference picture over the image provider's bounds is decoded, scaled
 * (4096 px at most on its longer side) and encoded in a Web Worker of its own - JPEG for a photo,
 * PNG kept when it fits - so the page never waits on an encode (on the page's thread a 4096 px
 * JPEG is a ~200 ms long task). The core asks only for a picture within its source bounds (50 MiB,
 * 200 MP, read from the header: nothing larger is ever decoded) and checks the copy again.
 */
export const FIT_REFERENCE = fitReferenceInWorker(
  () => new Worker(new URL('../fit-reference.worker.ts', import.meta.url), { type: 'module' }),
)

/** The image model in use: whose it is and which (`models/image.ts` picks it) - or the device's. */
export type ImageChoice = ProviderImageChoice | DeviceImageChoice

/** The model of pictures on this device (`device-models/`), run in its worker on the GPU. */
export interface DeviceImageChoice {
  device: DeviceModelId
}

export const isDeviceImage = (c: ImageChoice | undefined): c is DeviceImageChoice =>
  !!c && 'device' in c

export interface ProviderImageChoice {
  provider: ProviderId
  modelId: string
  /** Its name in the listing (what the instruction calls it); the id when there is none. */
  label?: string
  /**
   * It takes reference pictures with the prompt (`ProviderDef.image.references`): the core sends
   * the person's photo with `generate_image`'s `images` (`media.imageInputs`), and the instruction
   * says to pass it.
   */
  references: boolean
  /** Changes when that provider's credential does. */
  credentialVersion: number
}

interface Built {
  key: string
  smart: LanguageModel
  medium: LanguageModel
  cheap: LanguageModel
  image?: MediaImageModel
  /** The speech-to-text model attached audio is transcribed with, before planning. */
  transcription?: MediaTranscriptionModel
  /** The helpers' models, by profile name (with more than one provider connected). */
  helpers: { profile: HelperProfile; model: LanguageModel }[]
  /** The model the person chose to write the summaries (Advanced), when there is one. */
  summariser?: LanguageModel
}

/**
 * The agent: the balanced role's model by default, the smart one plans and answers, the executor
 * tiers are cheap (light) and smart (strong) with escalation on - each role a model of any
 * connected provider, built with that provider's own key; with more than one provider,
 * `ask_model` (helpers on other providers' models, `helpers.ts`); the workspace (`fs_*` over the
 * person's files); run_js (QuickJS in a Web Worker, bound to the workspace) and run_sql (SQLite in
 * a Web Worker, with `sql_load_file`); PDF → Markdown and raster → SVG in workers of their own;
 * `generate_image` when a provider that makes images is chosen; `web_search` when the person
 * turned search on (`search.ts`: the search provider's own server-side search); the skills (built-in and the
 * person's own) and the tools of the person's MCP servers; with memory on, the assistant's own
 * memory - its notes (in the instruction, as data) with `remember_fact` / `forget_fact`, and its
 * lessons (the core's `learning` on the app's lesson store: `save_skill` / `forget_skill`, each
 * lesson listed with the skills and read when picked); with the search of
 * the person's files and chats on, `search_files` / `search_chats` / `read_chat_excerpt` over the
 * local index (`knowledge/`: read-only, nothing sent anywhere); the system
 * instruction; the consent gate in the user's mode (`consent.ts`: making a picture or a derived
 * file does not ask; code, writes, deletes do).
 */
export const useAppAgent = (options: {
  /**
   * A counter per provider that changes when its credential does: the agent is keyed on the
   * version of every credential it uses, never on a secret.
   */
  versions: Partial<Record<ProviderId, number>>
  /** The three roles, each a model of any connected provider. */
  picks: RolePicks | undefined
  /** What is known of the connected providers' models: the helpers' profiles come from it. */
  listings: readonly ProviderListing[]
  /**
   * The roles as they would be with these models (`roleKey`s) gone: a run asks when its provider
   * says that a model Auto picked is retired or gated (`ProviderDef.isGone`, `isGated`), and goes
   * on with the role's next pick. Absent: nothing is replaced.
   */
  repick?: (gone: ReadonlySet<string>) => RolePicks | undefined
  /** The model `generate_image` uses; undefined: the tool is not mounted. */
  image: ImageChoice | undefined
  /**
   * The speech-to-text model attached audio is transcribed with before planning (Settings: Voice);
   * undefined: audio goes as a file.
   */
  transcription: SttChoice | undefined
  /** Who searches the web, with which model (Settings: Web search); undefined: no `web_search`. */
  search: SearchChoice | undefined
  /**
   * The Decisions role (Settings → Models): who answers the agent's closed questions; undefined -
   * off: no decision model, `planning` as before.
   */
  decision?: DecisionChoice | undefined
  /** The skills in use (built-in and the person's own, minus the ones off) and what changes with them. */
  skills: { list: Skill[]; key: string }
  /** The tools of the person's connected MCP servers, and what changes with them. */
  mcp: { tools: AgentToolSet; rules: Record<string, ToolPermission>; version: number }
  /**
   * Memory (Settings → Memory): the assistant's notes and what changes with them; undefined -
   * memory is off: no notes in the instruction, no `remember_fact` / `forget_fact`, and no
   * lessons (no `learning`: no `save_skill` / `forget_skill`, none listed).
   */
  facts: { list: readonly Fact[]; key: string } | undefined
  /**
   * The search of the person's files and chats (Settings → Memory, "Search my files and chats"):
   * the page's index and the saved chats; `on` false - no search tools, no sentence about them.
   */
  knowledge: { on: boolean; index: KnowledgeService; chats: ChatSource }
  approvalMode: ToolApprovalMode
  /** The person picked a consent mode in the chat: kept for the next time. */
  onApprovalMode: (mode: ToolApprovalMode) => void
  /** When the person asks for a picture: ask, always generate, always draw (Settings: Images). */
  pictures: PictureChoice
  locale: string
  /** Every event of a run, with the run's chat, besides what the app's own runs keep. */
  onRunEvent?: (event: AgentEvent, run: AgentRunInfo) => void
  languageName: string
  /**
   * The person's server a voice of their own is made on (`ownVoiceServer`): with one,
   * `make_voice` is mounted (a voice for read aloud from the person's own recording in this chat -
   * `voice-clone/tool.ts`), and it goes to THAT server with ITS key only.
   */
  ownServer?: ServerProviderId
  /** What Settings → Voice has on (the STATE says what voice can do now, from the registry). */
  voiceOn?: { readAloud: boolean }
  /**
   * The fine settings (`agent/tuning.ts`): each model's thinking and output cap (its window and
   * tool way are in `picks` already) and the agent's compaction, summariser and limits. Absent or
   * empty: the config as it always was.
   */
  tuning?: {
    models: ModelTunings | undefined
    roles: RoleTuning | undefined
    prefs: AgentPrefs | undefined
  }
  /**
   * The chat's thinking level for the next run (`thinking-levels.ts`' `chatThinkingOf`: already
   * one the roles' models are offered). 'auto' / absent: nothing is sent - each model's fine
   * setting or its provider's default, the config as it always was. Any other level is the run's
   * (`RunOptions.thinking`) for every role and helper, and the models' own fine thinking is left
   * out of the config (the core would keep a stage's `stageThinking` over the run's level).
   */
  thinking?: ThinkingChoice
  /**
   * Helpers the model starts itself (Settings → Models, `settings.subagents`): the core's
   * `spawn_subagent` with the app's limits (`helpers.ts`' `dynamicSubagents`) - never in a run
   * whose window is compact. Absent: off (the app passes the setting, on by default).
   */
  subagents?: boolean
  /**
   * The tools of Settings → Tools (`features.ts`): one switched off is not given
   * to the agent at all - nor to a helper -, the core gets no `sandbox` without `run_js`, the
   * consent rules and the instruction do not name it. Absent: all on.
   */
  features?: ToolFeatures
  /**
   * The hosts `web_fetch` reads without asking (Settings → Tools, `egress.ts`), another public
   * https site asked about in the chat; empty: any public https host. Absent: the switch is off.
   * Never given in a run whose window is compact.
   */
  egress?: readonly string[]
  /** "Always" on a site the chat asked about: adds it to the list; why not, when it could not. */
  onAllowSite?: (host: string) => string | undefined
  /**
   * The sites with a key (Settings → Tools, `site-keys.ts`): `web_fetch` reads each, listed or
   * not, with its headers, and changes data on those the person permitted. Nothing of them with
   * the switch off (`egress` absent).
   */
  siteKeys?: readonly SiteKeyRecord[] | undefined
  /**
   * Questions to the person (Settings → Tools): the core's `ask_user`. Off, the model is not
   * given it, and neither the instruction nor a tool of the app names it. Absent: on.
   */
  askUser?: boolean
  /** What `picks` are made of is still being read: the listings, the notes. */
  reading?: boolean
  /**
   * The assistant changing the app (`self-settings.ts`): its tools, each change asked whatever
   * the mode - never a helper's. Absent, or off: none of it in any request.
   */
  self?: Pick<SelfTools, 'tools' | 'key'>
}) => {
  const { picks, image, transcription, listings, versions } = options
  const features = options.features ?? ALL_FEATURES
  const asks = options.askUser !== false
  const featureKey = featuresKey(features)
  // The model the person chose to write the summaries (Advanced), built like the roles'.
  const summariserPick = options.tuning?.prefs?.summariser
  // The helpers' profiles: from the listings of more than one provider (none with one).
  const profiles = useMemo(() => helperProfiles(listings, (p) => PROVIDERS[p].label), [listings])
  // Every model of the run: the three roles', then the helpers'.
  const slots: ModelSlot[] = picks
    ? [
        ...TIERS.map((t) => ({ provider: picks[t].provider, id: picks[t].model.id })),
        ...profiles.map((p) => ({ provider: p.provider, id: p.model.id })),
        ...(summariserPick ? [summariserPick] : []),
      ]
    : []
  const key = picks
    ? [
        buildKey(slots, versions),
        `helpers:${profiles.map((p) => p.name).join(',')}`,
        summariserPick ? `summary:${slotKey(summariserPick)}` : '',
        isDeviceImage(image)
          ? `image:device:${image.device}`
          : image
            ? `image:${image.provider}:${image.modelId}:${image.references ? 'refs' : 'text'}:v${image.credentialVersion}`
            : '',
        isDeviceStt(transcription)
          ? `stt:device:${transcription.device}:${options.locale}`
          : transcription
            ? `stt:${transcription.provider}:${transcription.modelId}:v${transcription.credentialVersion}`
            : '',
      ].join('|')
    : ''
  const [built, setBuilt] = useState<Built | undefined>()
  // The models that could not be made (`key`), until the next try.
  const [failed, setFailed] = useState<string | undefined>()
  // What belongs to one run - the person's words and picks, the failures - is in `appRuns`.
  // The models a run found gone or gated (`ProviderDef.isGone`, `isGated`), by `roleKey`: a fact
  // of the listings, not of a chat, written to them once no run goes, so that Auto's picks - and
  // Settings - move on.
  const goneNow = useRef(new Map<string, { provider: ProviderId; id: string }>())
  const repick = useRef(options.repick)
  repick.current = options.repick
  // A speech-to-text model a run is refused: the next of the list takes the recording
  // (`servedTranscriptionModel`), and the refused one is left out once no run goes.
  const refusedNow = useRef<[ProviderId, readonly string[]][]>([])
  const [voiceModels] = useState(() =>
    voiceModelsOf((provider, ids) => void refusedNow.current.push([provider, ids])),
  )
  // `web_search` (Settings: Web search): the core's built-in Google provider or an engine of the
  // app's, each with ITS provider's key, read from the vault at each search (never held here).
  const searchKey = options.search ? `${options.search.provider}|${options.search.modelId}` : ''
  const searching = useMemo(
    () =>
      searchConfig(options.search, {
        credential: getCredential,
        fetch: providerFetch,
        report: (failure, runId) => appRuns.report({ of: 'search', failure }, runId),
      }),
    // `searchKey` stands for the choice; the key is read at each search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchKey],
  )

  // The Decisions role: its model (a provider's, its key read from the vault at each question; or
  // the classifier on this device), its threshold, and the triage it answers (`planning: 'auto'`).
  const decisionKey = !options.decision
    ? ''
    : options.decision.kind === 'device'
      ? 'device'
      : `${options.decision.provider}|${options.decision.modelId}|${options.decision.credentialVersion}`
  const deciding = useMemo(
    () =>
      decisionConfig(options.decision, {
        credential: getCredential,
        fetch: providerFetch as typeof fetch,
        device: deviceDecisionModel(),
        deviceThreshold: DEVICE_DECISION_THRESHOLD,
        deviceBackend: deviceBackendId(DEVICE_DECISION_MODEL),
        // The registry, read at each question: the backend in use, and ready.
        inUse: (id) => {
          const b = defaultOf(registrySnapshot(), 'decisions')
          return b?.id === id && b.state.s === 'ready'
        },
      }),
    // `decisionKey` stands for the choice; the key is read at each question.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [decisionKey],
  )

  useEffect(() => {
    let active = true
    setFailed(undefined)
    if (!key || !picks) {
      setBuilt(undefined)
      return
    }
    // Each failure names the run whose call it was; a call of no run is nobody's.
    const report = (failure: ModelFailure, runId: string | undefined) =>
      appRuns.report({ of: 'model', failure }, runId)
    void (async () => {
      // One model, watched. Where its provider can say a model is gone or gated, one that Auto
      // picked goes on with the role's next pick; what the person picked by hand (a role's model,
      // the menu's one, the summariser) is never replaced - its error is shown. No count bounds the
      // next picks: every one tried is marked and none is asked twice, so they end with the models.
      const build = async (
        provider: ProviderId,
        id: string,
        credential: Credential,
        // Set on a successor: the role whose pick it takes over (Auto's, whoever else uses it).
        takesOver?: Tier,
      ): Promise<LanguageModel> => {
        const name = roleKey({ provider, model: { id } })
        const roles = TIERS.filter((t) => roleKey(picks[t]) === name)
        const byHand =
          takesOver === undefined &&
          (roles.some((t) => picks[t].reason.code === 'override') ||
            (summariserPick !== undefined && slotKey(summariserPick) === name))
        const replaceable = !byHand && PROVIDERS[provider].isGone !== undefined
        const watched = watchModel(
          await buildModel(provider, id, credential),
          provider,
          id,
          (_, gone, runId) => {
            if (gone) goneNow.current.set(name, { provider, id })
            // With a successor to ask for, it is said only when there is none.
            if (!gone || !replaceable) report({ provider, id, kind: 'unavailable' }, runId)
          },
          (refusal, runId) => report({ provider, id, kind: refusal }, runId),
          replaceable,
        )
        if (!replaceable) return watched
        // A helper's own model (in no role) goes on with Balanced's.
        const role = takesOver ?? roles[0] ?? 'medium'
        return withSuccessor(
          watched,
          async () => {
            const next = repick.current?.(new Set(goneNow.current.keys()))?.[role]
            const own =
              next && !next.model.gone && !goneNow.current.has(roleKey(next))
                ? await getCredential(next.provider)
                : undefined
            const successor = own
              ? await build(next!.provider, next!.model.id, own, role).catch(() => undefined)
              : undefined
            return successor
            // With none, each run that called it is told; a gated model is said as the refusal it
            // is, in the provider's words.
          },
          (failed, runId) =>
            report({ provider, id, kind: failed.otherwise ? 'refused' : 'unavailable' }, runId),
        )
      }
      // One object per distinct model, each built with ITS provider's credential (decrypted for
      // this build, not kept): a key reaches only its own provider.
      const models = await buildModels(slots, {
        credential: getCredential,
        build: (provider, id, credential) => build(provider, id, credential),
      })
      // The image model, with its own provider's credential. One that cannot be built (the key
      // is gone) leaves the chat as it is, without the tool.
      const imageModel = isDeviceImage(image)
        ? deviceImageModel(image.device)
        : image
          ? await (async () => {
              const own = await getCredential(image.provider)
              const factory = PROVIDERS[image.provider].image
              if (!own || !factory) return undefined
              return watchImageModel(
                await factory.build(image.modelId, own),
                image.provider,
                (marker, runId) => appRuns.report({ of: 'image', marker }, runId),
              )
            })().catch(() => undefined)
          : undefined
      // The speech-to-text model, likewise with its own provider's credential (attached audio).
      const transcriptionModel = isDeviceStt(transcription)
        ? deviceTranscriptionModel(transcription.device, options.locale)
        : transcription
          ? await (async () => {
              const own = await getCredential(transcription.provider)
              const factory = PROVIDERS[transcription.provider].transcription
              if (!own || !factory) return undefined
              return watchTranscriptionModel(
                servedTranscriptionModel(
                  await factory.build(transcription.modelId, own),
                  transcription,
                  (id) => factory.build(id, own),
                  voiceModels,
                ),
                transcription.provider,
              )
            })().catch(() => undefined)
          : undefined
      return { models, imageModel, transcriptionModel }
    })().then(
      ({ models, imageModel, transcriptionModel }) => {
        if (!active) return
        const of = (t: (typeof TIERS)[number]) =>
          models.get(slotKey({ provider: picks[t].provider, id: picks[t].model.id }))!
        setBuilt({
          key,
          smart: of('smart'),
          medium: of('medium'),
          cheap: of('cheap'),
          ...(imageModel ? { image: imageModel } : {}),
          ...(transcriptionModel ? { transcription: transcriptionModel } : {}),
          ...(summariserPick ? { summariser: models.get(slotKey(summariserPick)) } : {}),
          helpers: profiles.map((profile) => ({
            profile,
            model: models.get(slotKey({ provider: profile.provider, id: profile.model.id }))!,
          })),
        })
      },
      () => {
        if (!active) return
        setBuilt(undefined)
        setFailed(key)
      },
    )
    return () => {
      active = false
    }
    // `key` stands for the picks, the helpers, the image model and the credentials' versions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // The language and the date change between runs, not the agent: read at each run.
  const context = useRef({ locale: options.locale, languageName: options.languageName })
  context.current = { locale: options.locale, languageName: options.languageName }
  // What voice and search have switched on, read at each run with the registry (`describeState`).
  const switches = useRef({ voiceOn: options.voiceOn, localSearch: options.knowledge.on })
  switches.current = { voiceOn: options.voiceOn, localSearch: options.knowledge.on }

  const files = getWorkspace()
  const [sql] = useState(() =>
    createSqlTools({
      worker: () =>
        new Worker(new URL('../tools/sql/sql.worker.ts', import.meta.url), { type: 'module' }),
      files,
    }),
  )
  // PDF → Markdown and raster → SVG only where the host names their workers (`src/host/`: the
  // web app; their licence covers agent.dudko.dev/app/ only).
  const [allTools] = useState(() => {
    const { pdf, vectorize } = host.workers
    return {
      ...createFileTools(files),
      ...sql.tools,
      ...(pdf && vectorize
        ? createDocTools({ files, pdfWorker: pdf, vectorizeWorker: vectorize })
        : {}),
    }
  })
  // Without the tools of the features the person switched off (`features.ts`).
  const tools = useMemo(
    () => withFeatures(allTools, features),
    // `featureKey` stands for the switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allTools, featureKey],
  )
  // The core's transcript, with the view `fit-history.ts` sets when the chat moves to a model
  // whose window cannot hold it (the whole transcript stays underneath).
  const [memory] = useState(() => new FittingStore(getSessions()))
  // The assistant's notes: its two tools, on the app's one store (`memory/`).
  const [memoryTools] = useState(() => createMemoryTools(getFactsStore()))
  // Its lessons: the core's notebook on the app's lesson store, with the app's caps (the core's
  // defaults, so Settings and a backup count the same). One object: the agent is not rebuilt
  // for a lesson - the core keeps them live.
  const [learning] = useState(() => ({
    store: getLessonsStore(),
    maxSkills: LESSON_LIMITS.maxLessons,
    maxSkillChars: LESSON_LIMITS.maxChars,
  }))
  // The search of the person's files and chats: its three tools, on the page's one index. The
  // chat a run is in (the call's session) is left out of `search_chats`.
  const [allKnowledgeTools] = useState(() =>
    createKnowledgeTools({
      index: options.knowledge.index,
      chats: options.knowledge.chats,
      chatOf: appRuns.chatOf,
    }),
  )
  // A voice of the person's own from THEIR recording in this chat, on their own server - only
  // a clip the person sent here (`getPersonClips`, filled by `ChatRoute`'s send), never a file a
  // tool, a page or an MCP server wrote (`voice-clone/tool.ts`).
  const ownServerRef = useRef(options.ownServer)
  ownServerRef.current = options.ownServer
  const [allVoiceTools] = useState(() =>
    createVoiceTools({
      chatOf: appRuns.chatOf,
      clips: getPersonClips(),
      read: (path) => readBytes(files, path),
      server: async () => {
        const server = ownServerRef.current
        const credential = server ? await getCredential(server) : undefined
        return server && credential ? { id: serverIdOf(server), credential } : undefined
      },
      api: () => readSettings().voiceApi,
      voices: () => readSettings().ownVoices,
      add: (voice) =>
        void updateSettings((stored) => ({
          ownVoices: [...stored.ownVoices.filter((v) => v.name !== voice.name), voice],
        })),
    }),
  )

  // The workspace off: no `search_files` (the person's files are not the agent's) and no
  // `make_voice` (the person's recording is not kept as a file to make a voice of).
  const knowledgeTools = useMemo(
    () => withFeatures(allKnowledgeTools, features),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allKnowledgeTools, featureKey],
  )
  const voiceTools = useMemo(
    () => withFeatures(allVoiceTools, features),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allVoiceTools, featureKey],
  )

  // The host's part of the run (`src/host/`: the browser's tabs and pages in the Chrome
  // extension; nothing on the web): its tools, their consent rules, a paragraph of the
  // instruction. They read the calling run's mode and the roles' providers at each call.
  const picksRef = useRef(picks)
  picksRef.current = picks
  const hosted = host.useRunTools({
    mode: modeOfCall,
    seesPictures: () => seesToolPictures(picksRef.current),
  })

  // What the person added - skills, MCP servers' tools, the facts of the memory - is part of the
  // agent's config, and a change of it rebuilds the agent. Not under the run of the chat shown: a
  // server that connects, a skill saved in another window, or a fact the assistant saves while it
  // works is taken up when it has finished. A chat answered unseen keeps the agent its run began
  // with (the controller's), so it does not hold the change back from the next run.
  const wanted = {
    skills: options.skills,
    mcp: options.mcp,
    facts: options.facts,
    localSearch: options.knowledge.on,
  }
  const [extras, setExtras] = useState(wanted)
  const extrasKey = (e: typeof wanted) =>
    `${e.skills.key}|${e.mcp.version}|${e.facts ? `memory:${e.facts.key}` : 'no-memory'}|${e.localSearch ? 'search' : 'no-search'}`

  const ready = built && built.key === key ? built : undefined
  // The picture rule of the setting, for the image model in use - one fixed sentence: the
  // instruction changes only when the setting or the model does (a rebuild), never between runs.
  const imageName = ready?.image
    ? isDeviceImage(image)
      ? DEVICE_MODELS[image.device].label
      : (image?.label ?? image?.modelId)
    : undefined
  // Who makes the pictures: what the rule says they cost (a key's quota, the gateway's account,
  // the person's own server, or nothing on this device).
  const imageMaker: MediaMaker = isDeviceImage(image)
    ? 'device'
    : ((image && mediaMakerOf(image.provider)) ?? 'provider')
  // The window every step fits (the smallest of the three) and whether a picture can be read
  // (the AND of the three).
  const facts = picks ? runFacts(picks) : undefined
  // A small window (a model on this device: 8k-32k): the compact instruction, and no notebook of
  // lessons (its rules and its two tools on every call) - the fixed part of every prompt was
  // about two thirds of an 8k window with both.
  const compact = facts?.window !== undefined && facts.window <= COMPACT_WINDOW
  // `web_fetch` costs its definition on every call, and a page it reads is thousands of tokens:
  // none in a small window, like the lessons.
  // "Always" on a site adds it to the list while the run that asked goes on - in this tab or in
  // another. A list that only grew is the next agent's, once the chat shown is not answered: the
  // agent going is not made again under its run. Any other change of the list is taken at once - also a site
  // "Always" saved that the person takes off again, which the agent going still reads.
  const wantedHosts = compact ? undefined : options.egress
  const saved = useRef(new Set<string>())
  const [builtHosts, setBuiltHosts] = useState(wantedHosts)
  const held = onlyAdded(builtHosts, wantedHosts)
  const readHosts = held ? builtHosts : wantedHosts
  const takenBack = wantedHosts?.length
    ? [...saved.current].filter((host) => !wantedHosts.includes(host))
    : []
  // A key whose values are not here is no key: the site is read as any other.
  const siteKeys = useSiteKeys(compact ? undefined : options.siteKeys).filter((k) => !k.missing)
  // Which hosts have one, and which may be changed: the rest is read at each request. A run that
  // goes keeps its agent, which `siteHeadersOf` holds to the settings as they are.
  const keyed = siteKeys.map((k) => `${k.host}${k.write ? '+write' : ''}`).join(' ')
  const readKey = readHosts
    ? `read:${readHosts.join(' ')}${takenBack.length ? ` not:${takenBack.join(' ')}` : ''}${
        keyed ? ` keys:${keyed}` : ''
      }`
    : ''
  const denyKey = hosted?.denyHosts?.join(' ') ?? ''
  const allowSiteRef = useRef(options.onAllowSite)
  allowSiteRef.current = options.onAllowSite
  /** A site "Always" could not add to the list: said in the chat that asked, until dismissed. */
  const [notSaved, setNotSaved] = useState<Record<string, { host: string; full: boolean }>>({})
  const onAllowHost = useCallback((host: string, from?: { sessionId?: string }) => {
    saved.current.add(host)
    const refused = allowSiteRef.current?.(host)
    if (!refused) return
    saved.current.delete(host)
    // (One that names no chat is said in whichever is shown.)
    const chat = from?.sessionId ?? ''
    setNotSaved((all) => ({ ...all, [chat]: { host, full: refused === 'full' } }))
  }, [])
  // What the run gets of the web: `web_search` and `web_fetch` (`egress.ts`).
  const web = useMemo(
    () =>
      webRun({
        hosts: readHosts,
        deny: hosted?.denyHosts,
        searching,
        onAllowHost,
        siteHeaders: siteKeys.map(siteHeadersOf),
      }),
    // `readKey` and `denyKey` stand for the lists.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searching, readKey, denyKey],
  )
  const appInstruction = systemInstruction(
    options.pictures,
    imageName,
    Boolean(searching),
    !isDeviceImage(image) && Boolean(image?.references),
    extras.facts?.list,
    extras.localSearch,
    imageMaker,
    compact,
    features,
    readHosts,
    facts?.window,
    asks,
  )
  // Without the converters (a host that names no worker for them) neither tool is named.
  const instruction = withHostInstruction(
    host.workers.pdf && host.workers.vectorize ? appInstruction : withoutConverters(appInstruction),
    hosted?.instruction,
  )
  const vision = facts?.images
  const prompted = Boolean(facts?.prompted)
  // Helpers on other providers' models (`agent/helpers.ts`): the run's tools as host tools, so
  // each of their calls goes through this run's consent gate; at most `perRun` per answer.
  const helpersPerRun = helpersPerRunOf(options.tuning?.prefs)
  const helperTool = useMemo(() => {
    if (!ready || ready.helpers.length === 0 || helpersPerRun === 0) return undefined
    const windowOf = (p: HelperProfile) => p.model.contextWindow
    const base = ready.helpers.find((h) => h.profile.name === 'fast') ?? ready.helpers[0]
    return limitPerRun(
      createSubagentTool({
        name: HELPER_TOOL,
        description: helperDescription(helpersPerRun),
        config: helperConfig(base.model, windowOf(base.profile), !base.profile.model.tools),
        profiles: Object.fromEntries(
          ready.helpers.map((h) => [
            h.profile.name,
            {
              description: h.profile.description,
              config: helperConfig(h.model, windowOf(h.profile), !h.profile.model.tools),
            },
          ]),
        ),
        tools: { ...extras.mcp.tools, ...tools },
        maxConcurrent: HELPER_LIMITS.maxConcurrent,
        timeoutMs: HELPER_LIMITS.timeoutMs,
        outputMaxChars: HELPER_LIMITS.outputMaxChars,
        // Starting one is not a write (as with the core's own helpers): what it DOES asks.
        readOnly: true,
      }),
      // The person's number (Settings → Models → Advanced); Auto: HELPER_LIMITS.perRun.
      helpersPerRun,
    )
  }, [ready, extras, tools, helpersPerRun])
  // `generate_image` over every image model that can run now (the capability registry), decided
  // per call by the policy - the person's words and picks, paid only as they allow (`image-tool.ts`).
  // Mounted with an image model of Settings (images on); the core's own tool of that name is
  // replaced by it (a host tool wins), the core's `media` still configures the picture's view.
  const imageRouter = useMemo(
    () =>
      ready?.image
        ? createImageRouter({
            registry: registrySnapshot,
            ledgerOf: appRuns.ledgerOf,
            build: async (b: Backend) => {
              if (b.provider === 'device') return deviceImageModel(b.modelId as DeviceModelId)
              const own = await getCredential(b.provider)
              const factory = PROVIDERS[b.provider].image
              if (!own || !factory) return undefined
              return watchImageModel(
                await factory.build(b.modelId, own),
                b.provider,
                (marker, runId) => appRuns.report({ of: 'image', marker }, runId),
              )
            },
            files,
            asks,
            fitReference: FIT_REFERENCE,
            maxCalls: MAX_IMAGES_PER_RUN,
            timeoutMs: (b) => (b.kind === 'device' ? IMAGE_BOUND_MS + 60_000 : undefined),
          })
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, asks],
  )
  // `transcribe_audio` likewise over every speech-to-text model that can run now
  // (`transcribe-tool.ts`): mounted with a speech-to-text model of Settings, the core's own tool
  // of that name replaced by it; the core still transcribes attached audio with
  // the Settings model (the registry's ready default).
  const transcribeRouter = useMemo(
    () =>
      // It reads audio files of the workspace: none with the workspace off.
      ready?.transcription && features.workspace
        ? createTranscribeRouter({
            registry: registrySnapshot,
            ledgerOf: appRuns.ledgerOf,
            build: async (b: Backend) => {
              if (b.provider === 'device')
                return deviceTranscriptionModel(b.modelId as DeviceModelId, context.current.locale)
              const own = await getCredential(b.provider)
              const factory = PROVIDERS[b.provider].transcription
              if (!own || !factory) return undefined
              return watchTranscriptionModel(
                servedTranscriptionModel(
                  await factory.build(b.modelId, own),
                  { provider: b.provider, modelId: b.modelId },
                  (id) => factory.build(id, own),
                  voiceModels,
                ),
                b.provider,
              )
            },
            files,
            asks,
            maxCalls: MAX_IMAGES_PER_RUN,
            timeoutMs: () => undefined,
          })
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, features.workspace, asks],
  )
  // The chip on a level: the roles' and models' own thinking stay out of the config (`tuneConfig`).
  const chatThinking = (options.thinking ?? 'auto') !== 'auto'
  const tuneKey = JSON.stringify([
    options.tuning?.models ?? null,
    options.tuning?.roles ?? null,
    options.tuning?.prefs ?? null,
    facts?.window ?? null,
    prompted,
  ])
  const base = useMemo<BrowserAgentConfig>(
    () => ({
      model: ready?.medium as LanguageModel,
      ...(ready
        ? {
            planner: ready.smart,
            synthesizer: ready.smart,
            ...(picks && picks.distinct > 1
              ? { executorTiers: { light: ready.cheap, strong: ready.smart }, escalation: true }
              : {}),
          }
        : {}),
      systemPrompt: instruction,
      // Read at every run (and every stage): the date, and the image models as they are NOW -
      // never what they were when the agent was built.
      describeState: () =>
        [
          describeContext(new Date(), context.current.locale, context.current.languageName),
          imageRouter ? imageModelsNow(registrySnapshot()) : '',
          // Voice, search by meaning and chat on this device as they are NOW (the registry).
          voiceAndSearchNow(registrySnapshot(), {
            readAloud: Boolean(switches.current.voiceOn?.readAloud),
            meaning: switches.current.localSearch && typeof semanticChoice() === 'object',
          }),
        ]
          .filter(Boolean)
          .join('\n'),
      // The person's MCP servers' tools are named `<server>__<tool>`: none can take a name of the
      // app's own tools, which are spread last.
      tools: {
        ...extras.mcp.tools,
        // The host's (tabs_*, page_*, …): never a name of the app's own, which are spread after.
        ...hosted?.tools,
        ...tools,
        ...(helperTool ? { [HELPER_TOOL]: helperTool } : {}),
        // The run's own: never among the helpers' (`helperTool` gets `tools` and the MCP ones).
        ...(extras.facts ? memoryTools : {}),
        // Read-only: the core's default lets them run without a card - not in CONSENT_RULES.
        ...(extras.localSearch ? knowledgeTools : {}),
        ...(options.ownServer ? voiceTools : {}),
        ...(imageRouter ? { generate_image: imageRouter } : {}),
        ...(transcribeRouter ? { transcribe_audio: transcribeRouter } : {}),
        // The app's own settings: the library asks before every change - not in CONSENT_RULES,
        // no rule could make one run by itself.
        ...options.self?.tools,
        // `web_search` beside `web_fetch` (`egress.ts`): never among the helpers'.
        ...web.tools,
      },
      // Bound to the workspace through the file tools: `fs.readFile` / `fs.writeFile` in a program
      // pass the consent gate as fs_read / fs_write do.
      // Without run_js (Settings → Tools) no sandbox at all: the core loads none of it.
      ...(features.runJs
        ? {
            sandbox: {
              worker: () =>
                new Worker(new URL('../sandbox.worker.ts', import.meta.url), { type: 'module' }),
              ...SANDBOX_LIMITS,
            },
          }
        : {}),
      // And the second lock: what the core would mount itself of a feature that is off (`run_js`;
      // its own `transcribe_audio` over the workspace's audio files).
      ...(excludedFor(features).length ? { excludedTools: excludedFor(features) } : {}),
      // `generate_image`: only with an image model; the file goes to the workspace's /media. A
      // model that takes reference pictures gets the person's (`images`: files of the workspace,
      // read by the core in the same call - no card of their own: they go to the image provider
      // the person chose, and the call still only adds a file); one that takes none makes the
      // picture from the text, and the tool's result says so.
      // Voice messages: with a speech-to-text model the core transcribes attached audio once,
      // before planning (the audio never reaches the language model), and mounts
      // `transcribe_audio` for audio files of the workspace (a write for consent: it asks).
      // A reference picture over what the image provider takes (a photo of the Files panel is
      // kept as it was, often 8000 px) goes as a smaller copy made in a Web Worker
      // (`FIT_REFERENCE`); the file in the workspace stays the original.
      ...(ready?.image || ready?.transcription
        ? {
            media: {
              ...(ready.image
                ? {
                    imageModel: ready.image,
                    // The person's pictures are files of the workspace: none with it off.
                    imageInputs:
                      features.workspace && !isDeviceImage(image) && Boolean(image?.references),
                    fitReference: FIT_REFERENCE,
                  }
                : {}),
              // A picture on this device takes minutes, not seconds (its worker has a bound of its
              // own, `IMAGE_BOUND_MS`, and stops itself there): the core waits that long.
              ...(isDeviceImage(image) ? { timeoutMs: IMAGE_BOUND_MS + 60_000 } : {}),
              ...(ready.transcription ? { transcriptionModel: ready.transcription } : {}),
              files,
              maxCalls: MAX_IMAGES_PER_RUN,
            },
          }
        : {}),
      // `web_search` only when the person turned it on: the query goes to the search provider,
      // nothing of the conversation. Read-only for the consent gate (the core's default: one
      // host, named here) - not in CONSENT_RULES. `web_fetch` (`egress`) runs without a card
      // only under a list of hosts (the core's rule). Helpers (`ask_model`) get neither.
      ...web.config,
      // The Decisions role: a decision model answers "does this need a plan?" first (the core's
      // `planning: 'auto'`) and the replanner's continue / finish; unsure, slow or failing, the
      // ordinary call runs. Never asked about consent. Helpers (`ask_model`) never get it.
      ...(deciding ?? {}),
      // What the listing says of the three models (OpenRouter's does): a model known not to read
      // images refuses an attached one in words, before a token is spent.
      ...(vision !== undefined ? { inputs: { images: vision } } : {}),
      skills: extras.skills.list,
      // The lessons go with the notes: memory on (the deferred `extras`, like the notes) - never
      // for a helper (`helperConfig` has no `learning`).
      ...(extras.facts && !compact ? { learning } : {}),
      // Helpers the model starts itself (`spawn_subagent`): with the setting on and a window that
      // is not compact; their calls pass this run's gate (the core's), and the tool itself is not
      // a write - NOT in CONSENT_RULES. `ask_model`'s helpers never get it (`helperConfig`).
      ...dynamicSubagents(Boolean(options.subagents), facts?.window),
      memory,
      // Every step fits the smallest window of the three models (the core's rule for tiers).
      compaction: { auto: true, contextWindowTokens: facts?.window },
      // A role on a model without native tool calls (a local server's, by default): every stage
      // asks for tools in the core's prompted JSON, which any model can write. One mode per run -
      // the core has no per-model switch from the host - so a mixed run is prompted throughout.
      ...(prompted ? { toolMode: 'prompted' as const } : {}),
      // The mode decides, but for the tools that only add a file to the workspace (consent.ts).
      // And the person's choices per MCP tool (Settings → MCP servers): exact `server__tool`
      // names only, never a built-in's (`agentRules`). A helper's calls pass this same gate.
      // The host's rules last: they win for its own tools (closing a tab asks every time).
      toolApproval: {
        mode: options.approvalMode,
        rules: withHostRules(
          agentRules(
            extras.mcp.rules,
            [
              ...Object.keys(tools),
              ...Object.keys(hosted?.tools ?? {}),
              HELPER_TOOL,
              ...Object.keys(memoryTools),
              ...Object.keys(knowledgeTools),
              ...Object.keys(voiceTools),
              ...Object.keys(options.self?.tools ?? {}),
            ],
            features,
          ),
          hosted?.rules,
        ),
      },
      // Work on a page takes several calls a step (read, act, read again): the host may say so.
      ...(hosted?.maxStepsPerTask ? { maxStepsPerTask: hosted.maxStepsPerTask } : {}),
      // The model may ask the person ONE closed question with buttons (the core's ask_user; the
      // chat's card, `useAgent` answers it): what the instruction uses for "generate or draw?".
      // At most 3 a run, each waits five minutes (the core's defaults). Off in Settings → Tools.
      askUser: asks,
      clientName: 'agent.dudko.dev/app',
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      ready,
      options.approvalMode,
      vision,
      prompted,
      extras,
      instruction,
      helperTool,
      imageRouter,
      transcribeRouter,
      web,
      deciding,
      memoryTools,
      learning,
      compact,
      facts?.window,
      options.subagents,
      knowledgeTools,
      hosted,
      options.ownServer,
      voiceTools,
      tools,
      featureKey,
      options.self?.key,
      asks,
    ],
  )
  // The person's fine settings over it: the same object when none is set (Auto is today's).
  const tuned = useMemo(
    () =>
      tuneConfig(base, {
        picks,
        tunings: options.tuning?.models,
        roleTuning: options.tuning?.roles,
        prefs: options.tuning?.prefs,
        window: facts?.window,
        ...(ready?.summariser ? { summariser: ready.summariser } : {}),
        chatThinking,
        levelsAbove: modelLevelsAbove,
      }),
    // `tuneKey` stands for the tuning, the picks' windows and tool ways.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base, tuneKey, ready, chatThinking],
  )
  const config = tuned.config

  // A run that is over: its record goes, and with it its SQLite databases (its helpers' have ids
  // of their own). `runsOver` wakes what waits until no run goes.
  const [owned] = useState(() => ownRuns(appRuns, sql))
  const [runsOver, setRunsOver] = useState(0)
  const onRunEnd = useCallback(
    (run: AgentRunInfo) => {
      owned.end(run)
      setRunsOver((n) => n + 1)
    },
    [owned],
  )

  const taskRuns = useMemo<TaskRuns>(
    () => ({ observe: owned.observe, end: onRunEnd }),
    [owned, onRunEnd],
  )

  // The chat's level is the app's (`settings.thinking`): the controller offers that one level
  // only, so it always holds it - 'auto' sends nothing, any other is the next run's
  // `RunOptions.thinking`. Changed without a rebuild (the run reads it when it starts).
  const agent = useAgent(config, {
    ...controllerThinking(options.thinking ?? 'auto'),
    // A chat left goes on answering; how many at once is the host's (`features.chatsAtOnce`).
    backgroundRuns: { maxRuns: host.features.chatsAtOnce },
    onRunEvent: (event, run) => {
      owned.observe(event, run)
      options.onRunEvent?.(event, run)
    },
    // What a chat speaks until it is given a language of its own (`chat_language`).
    appLanguage: () => speechLang(context.current.locale as Locale, navigator.languages, 'chain'),
    onRunEnd,
    // Only what the person picked: the mode of a chat shown again is that chat's, not a choice.
    onApprovalModeChosen: options.onApprovalMode,
    // While the answers are being ended (a key or a server removed, a restore), and in a tab
    // that is to start again: no new one; the message stays in the box.
    runsHeld: () => isEnding() || isFrozen(),
    deps: [
      ready?.key ?? '',
      extrasKey(extras),
      instruction,
      searchKey,
      // The sites `web_fetch` reads are the agent's policy, whatever the instruction says.
      readKey,
      decisionKey,
      options.ownServer ?? '',
      tuneKey,
      // The models' own thinking in the config (the chip on a level leaves it out): a new agent
      // only when it changes - none at all for a person with no fine thinking set.
      JSON.stringify(config.stageThinking ?? null),
      options.subagents ? 'spawn' : '',
      featureKey,
      options.self?.key ?? '',
    ],
  })
  // The controller goes with this view (`useAgent`'s effect disposes it, and was declared before
  // this one): what its runs still hold goes too.
  useEffect(() => () => owned.drop(), [owned])
  // Another tab deleted everything or restored a backup: this tab starts again, and its runs -
  // every chat's (`stopAll` never reaches another tab's) - are stopped first, so that they write
  // nothing more (`state/other-tabs.ts`).
  const stopRef = useRef(agent.stopAll)
  stopRef.current = agent.stopAll
  useEffect(() => onFreeze(() => stopRef.current()), [])
  const pending = extrasKey(wanted) !== extrasKey(extras)
  useEffect(() => {
    if (pending && !agent.isRunning) setExtras(wanted)
    // `pending` stands for `wanted`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, agent.isRunning, runsOver])
  useEffect(() => {
    if (builtHosts === wantedHosts) return
    if (!held || !agent.isRunning) setBuiltHosts(wantedHosts)
  }, [builtHosts, wantedHosts, held, agent.isRunning, runsOver])

  // What a run found gone goes to the listings once no run goes: the picks move on then, and
  // never under a run.
  useEffect(() => {
    if (agent.isRunning || !appRuns.idle()) return
    for (const [provider, ids] of refusedNow.current.splice(0))
      void modelsStore.refused(provider, ids).catch(() => {})
  }, [agent.isRunning, runsOver])
  useEffect(() => {
    if (agent.isRunning || !appRuns.idle() || goneNow.current.size === 0) return
    const marks = [...goneNow.current.values()]
    goneNow.current.clear()
    for (const provider of new Set(marks.map((m) => m.provider)))
      void modelsStore
        .markGone(
          provider,
          marks.filter((m) => m.provider === provider).map((m) => m.id),
        )
        .catch(() => {})
  }, [agent.isRunning, runsOver])

  /** One model built with its provider's credential, watched like the run's (a summary's writer). */
  const buildOne = useCallback(async (provider: ProviderId, id: string) => {
    const credential = await getCredential(provider)
    if (!credential) throw new Error(`no credential for ${provider}`)
    return watchModel(await buildModel(provider, id, credential), provider, id, () => {})
  }, [])

  const status = shownStatus(agent.status, {
    running: agent.isRunning,
    reading: options.reading ?? false,
    key,
    failed,
  })

  return {
    agent: status === agent.status ? agent : { ...agent, status },
    files,
    memory,
    buildOne,
    /** What every call carries besides the transcript (the core's base and the instruction). */
    overhead: overheadTokens(instruction),
    /** What each run leaves for its chat once it is over (`use-unavailable.ts`). */
    runs: appRuns,
    /** The agent's config, as tuned. */
    config,
    /** Runs of this agent beside the chat's own - background tasks - are kept here too. */
    taskRuns,
    /** What the run took instead of a fine setting the models cannot take (`tuneConfig`). */
    tuningNotes: tuned.notes,
    /** The window every step of a run fits. */
    window: facts?.window,
    /** The helpers' profiles in use (for their model's name in the chat). */
    helpers: ready?.helpers.map((h) => h.profile) ?? [],
    siteNotSaved: notSaved[agent.sessionId] ?? notSaved[''],
    dismissSiteNotSaved: () =>
      setNotSaved(({ [agent.sessionId]: _shown, '': _any, ...rest }) => rest),
    ready: Boolean(ready),
    building: Boolean(key) && !ready,
  }
}
