import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LanguageModel } from 'ai'
import {
  IndexedDBStore,
  createFileTools,
  type BrowserAgentConfig,
  type AgentToolSet,
  type MediaImageModel,
  type Skill,
  type ToolApprovalMode,
} from '@dudko.dev/agent-web'
import { useAgent } from '@dudko.dev/agent-web-react'
import { getWorkspace } from '../files/workspace.ts'
import { readsImages } from '../models/image.ts'
import { watchImageModel, watchModel } from '../models/watch.ts'
import { PROVIDERS, buildModel } from '../providers/registry.ts'
import type { ProviderId } from '../providers/types.ts'
import { getCredential } from '../state/vault.ts'
import { runWindow, type TierPicks } from '../models/tiers.ts'
import { STORAGE } from '../storage.ts'
import { createDocTools } from '../tools/docs/tools.ts'
import { createSqlTools } from '../tools/sql/tools.ts'
import { CONSENT_RULES } from './consent.ts'
import type { PictureChoice } from '../state/settings.ts'
import { describeContext, systemInstruction } from './instructions.ts'

/** run_js's limits: small programs, exact results (the core's bounds: see its sandbox docs). */
export const SANDBOX_LIMITS = {
  timeoutMs: 10_000,
  memoryLimitBytes: 64 * 1024 * 1024,
  maxOutputChars: 8_000,
  maxCodeChars: 20_000,
} as const

/** Images one run may make (`media.maxCalls`): each is paid for with the person's key. */
export const MAX_IMAGES_PER_RUN = 4

/** The image model in use: whose it is and which (`models/image.ts` picks it). */
export interface ImageChoice {
  provider: ProviderId
  modelId: string
  /** Its name in the listing (what the instruction calls it); the id when there is none. */
  label?: string
  /** Changes when that provider's credential does. */
  credentialVersion: number
}

interface Built {
  key: string
  smart: LanguageModel
  medium: LanguageModel
  cheap: LanguageModel
  image?: MediaImageModel
}

/**
 * The agent: the operator's medium model by default, the smart one plans and answers, the executor
 * tiers are cheap (light) and smart (strong) with escalation on; the workspace (`fs_*` over the
 * person's files); run_js (QuickJS in a Web Worker, bound to the workspace) and run_sql (SQLite in
 * a Web Worker, with `sql_load_file`); PDF → Markdown and raster → SVG in workers of their own;
 * `generate_image` when a provider that makes images is chosen; the skills (built-in and the
 * person's own) and the tools of the person's MCP servers; the system
 * instruction; the consent gate in the user's mode (`consent.ts`: making a picture or a derived
 * file does not ask; code, writes, deletes do).
 */
export const useAppAgent = (options: {
  provider: ProviderId | undefined
  /** Changes when the provider's credential does (the agent is keyed on it, never on the secret). */
  credentialVersion: number
  picks: TierPicks | undefined
  /** The model `generate_image` uses; undefined: the tool is not mounted. */
  image: ImageChoice | undefined
  /** The skills in use (built-in and the person's own, minus the ones off) and what changes with them. */
  skills: { list: Skill[]; key: string }
  /** The tools of the person's connected MCP servers, and what changes with them. */
  mcp: { tools: AgentToolSet; version: number }
  approvalMode: ToolApprovalMode
  /** When the person asks for a picture: ask, always generate, always draw (Settings: Images). */
  pictures: PictureChoice
  locale: string
  languageName: string
}) => {
  const { provider, picks, image } = options
  const key =
    provider && picks
      ? [
          provider,
          picks.smart.model.id,
          picks.medium.model.id,
          picks.cheap.model.id,
          `v${options.credentialVersion}`,
          image ? `image:${image.provider}:${image.modelId}:v${image.credentialVersion}` : '',
        ].join('|')
      : ''
  const [built, setBuilt] = useState<Built | undefined>()
  // The models found unavailable since the last `takeUnavailable`.
  const unavailable = useRef(new Set<string>())
  // The images a provider refused to make since the last `takeImageRefusals` (their markers).
  const imageRefusals = useRef<string[]>([])

  useEffect(() => {
    let active = true
    if (!key || !provider || !picks) {
      setBuilt(undefined)
      return
    }
    // One object per distinct model id; the credential decrypted for building them, not kept.
    const ids = [...new Set([picks.smart.model.id, picks.medium.model.id, picks.cheap.model.id])]
    const report = (id: string) => unavailable.current.add(id)
    void (async () => {
      const credential = await getCredential(provider)
      if (!credential) throw new Error('no credential')
      const models = await Promise.all(
        ids.map(async (id) =>
          watchModel(await buildModel(provider, id, credential), provider, id, report),
        ),
      )
      // The image model, with its own provider's credential. One that cannot be built (the key
      // is gone) leaves the chat as it is, without the tool.
      const imageModel = image
        ? await (async () => {
            const own =
              image.provider === provider ? credential : await getCredential(image.provider)
            const factory = PROVIDERS[image.provider].image
            if (!own || !factory) return undefined
            return watchImageModel(
              await factory.build(image.modelId, own),
              image.provider,
              (marker) => imageRefusals.current.push(marker),
            )
          })().catch(() => undefined)
        : undefined
      return { models, imageModel }
    })().then(
      ({ models, imageModel }) => {
        if (!active) return
        const of = (id: string) => models[ids.indexOf(id)]
        setBuilt({
          key,
          smart: of(picks.smart.model.id),
          medium: of(picks.medium.model.id),
          cheap: of(picks.cheap.model.id),
          ...(imageModel ? { image: imageModel } : {}),
        })
      },
      () => active && setBuilt(undefined),
    )
    return () => {
      active = false
    }
    // `key` stands for provider, the credential's version and picks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // The language and the date change between runs, not the agent: read at each run.
  const context = useRef({ locale: options.locale, languageName: options.languageName })
  context.current = { locale: options.locale, languageName: options.languageName }

  const files = getWorkspace()
  const [sql] = useState(() =>
    createSqlTools({
      worker: () =>
        new Worker(new URL('../tools/sql/sql.worker.ts', import.meta.url), { type: 'module' }),
      files,
    }),
  )
  const [tools] = useState(() => ({
    ...createFileTools(files),
    ...sql.tools,
    ...createDocTools({
      files,
      pdfWorker: () =>
        new Worker(new URL('../tools/docs/pdf.worker.ts', import.meta.url), { type: 'module' }),
      vectorizeWorker: () =>
        new Worker(new URL('../tools/docs/vectorize.worker.ts', import.meta.url), {
          type: 'module',
        }),
    }),
  }))
  const [memory] = useState(() => new IndexedDBStore({ dbName: STORAGE.core }))

  // What the person added - skills, MCP servers' tools - is part of the agent's config, and a
  // change of it rebuilds the agent. Never under a run: a server that connects, or a skill saved
  // in another window, while the assistant works is taken up when it has finished.
  const wanted = { skills: options.skills, mcp: options.mcp }
  const [extras, setExtras] = useState(wanted)
  const extrasKey = (e: typeof wanted) => `${e.skills.key}|${e.mcp.version}`

  const ready = built && built.key === key ? built : undefined
  // The picture rule of the setting, for the image model in use - one fixed sentence: the
  // instruction changes only when the setting or the model does (a rebuild), never between runs.
  const imageName = ready?.image ? (image?.label ?? image?.modelId) : undefined
  const instruction = systemInstruction(options.pictures, imageName)
  const vision = picks
    ? readsImages([picks.smart.model, picks.medium.model, picks.cheap.model])
    : undefined
  const config = useMemo<BrowserAgentConfig>(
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
      describeState: () =>
        describeContext(new Date(), context.current.locale, context.current.languageName),
      // The person's MCP servers' tools are named `<server>__<tool>`: none can take a name of the
      // app's own tools, which are spread last.
      tools: { ...extras.mcp.tools, ...tools },
      // Bound to the workspace through the file tools: `fs.readFile` / `fs.writeFile` in a program
      // pass the consent gate as fs_read / fs_write do.
      sandbox: {
        worker: () =>
          new Worker(new URL('../sandbox.worker.ts', import.meta.url), { type: 'module' }),
        ...SANDBOX_LIMITS,
      },
      // `generate_image`: only with an image model; the file goes to the workspace's /media.
      ...(ready?.image
        ? { media: { imageModel: ready.image, files, maxCalls: MAX_IMAGES_PER_RUN } }
        : {}),
      // What the listing says of the three models (OpenRouter's does): a model known not to read
      // images refuses an attached one in words, before a token is spent.
      ...(vision !== undefined ? { inputs: { images: vision } } : {}),
      skills: extras.skills.list,
      memory,
      // Every step fits the smallest window of the three models (the core's rule for tiers).
      compaction: { auto: true, contextWindowTokens: picks ? runWindow(picks) : undefined },
      // The mode decides, but for the tools that only add a file to the workspace (consent.ts).
      toolApproval: { mode: options.approvalMode, rules: { ...CONSENT_RULES } },
      // The model may ask the person ONE closed question with buttons (the core's ask_user; the
      // chat's card, `useAgent` answers it): what the instruction uses for "generate or draw?".
      // At most 3 a run, each waits five minutes (the core's defaults).
      askUser: true,
      clientName: 'agent.dudko.dev/app',
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, options.approvalMode, vision, extras, instruction],
  )

  const agent = useAgent(config, { deps: [ready?.key ?? '', extrasKey(extras), instruction] })
  const pending = extrasKey(wanted) !== extrasKey(extras)
  useEffect(() => {
    if (pending && !agent.isRunning) setExtras(wanted)
    // `pending` stands for `wanted`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, agent.isRunning])

  // A task's SQLite database lives as long as its run.
  useEffect(() => {
    if (!agent.isRunning) sql.closeAll()
  }, [agent.isRunning, sql])

  /** The models found unavailable since the last call (and forget them). */
  const takeUnavailable = useCallback((): string[] => {
    const ids = [...unavailable.current]
    unavailable.current.clear()
    return ids
  }, [])

  /** The markers of the images a provider refused since the last call (and forget them). */
  const takeImageRefusals = useCallback((): string[] => {
    const markers = imageRefusals.current
    imageRefusals.current = []
    return markers
  }, [])

  return {
    agent,
    files,
    takeUnavailable,
    takeImageRefusals,
    ready: Boolean(ready),
    building: Boolean(key) && !ready,
  }
}
