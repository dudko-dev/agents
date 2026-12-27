import type { ModelInfo } from '../providers/types.ts'

/** The three roles a model plays in the agent: plans and answers / most steps / simple steps. */
export type Tier = 'smart' | 'medium' | 'cheap'
export const TIERS: readonly Tier[] = ['smart', 'medium', 'cheap']

/**
 * What a family stands for. `premium` (Claude Fable, GPT … Pro, o… Pro) is never picked on its own -
 * it costs several times a flagship - but stays in the list for a person to choose.
 */
export type FamilyKind = Tier | 'premium'

/** A model placed in a vendor's family table. */
export interface Classified {
  model: ModelInfo
  /** The role its family stands for; undefined: no family the app knows (ranked by price). */
  kind?: FamilyKind
  /** The family's name in the reasons ("newest Opus"). */
  family: string
  /** The family's identity across versions (vendor + family). */
  key: string
  /** Version numbers from the id, most significant first ([5, 5] for opus-5-5). */
  version: number[]
  /** A preview / experimental release. */
  preview: boolean
  /** A snapshot date in the id (YYYYMMDD), 0 for an alias without one. */
  date: number
  /** Order among the families of one tier: lower first (OpenAI's o-series after GPT). */
  priority: number
}

/** A family table's answer for one id. */
export type Found = Omit<Classified, 'model'>

/** The window when nothing says otherwise: what the core assumes for a cloud model. */
export const DEFAULT_WINDOW = 128_000

/**
 * The family tables, as data, with the day they were last checked against the providers' own
 * listings (tests/families.test.ts fails when a fixture's newest model is in no family: refresh
 * the fixture, then this). Ids are matched by the functions below; the tables say what each
 * family is for.
 */
export const FAMILY_DATA = {
  asOf: '2026-12-15',
  anthropic: {
    families: {
      opus: ['smart', 'Opus'],
      sonnet: ['medium', 'Sonnet'],
      haiku: ['cheap', 'Haiku'],
      fable: ['premium', 'Fable'],
    } as Record<string, [FamilyKind, string]>,
    /** Families whose version 5 and later have a 1M-token window; the rest 200k. */
    millionFrom5: ['Opus', 'Sonnet', 'Fable', 'Haiku'],
  },
  google: {
    /**
     * Listed models looked at and left out of the families on purpose (a person can still pick
     * them). None on 2026-11-30: the four Gemini 4 code names are in `named` now.
     */
    reviewedOutside: [] as string[],
    families: {
      pro: ['smart', 'Gemini Pro'],
      flash: ['medium', 'Gemini Flash'],
      'flash-lite': ['cheap', 'Gemini Flash-Lite'],
    } as Record<string, [Tier, string]>,
    /**
     * Gemini 4: code names, not tiers - each id placed BY NAME, never by a pattern (a new code
     * name, or a `gemini-4.1-carbon`, is in no family until it is read about and added here).
     * Each entry: [tier, family, family key, version, priority]. Version 4 for all four (the
     * id's), so each ranks above every 3.x model of its tier (`tiers.ts`: Google's tiers order
     * their families by version, then by `priority`).
     * From Google's own pages, read 2026-11-30:
     * - aistudio.google.com/docs/models (ai.google.dev/gemini-api/docs/models redirects there) and
     *   each model's page (…/docs/models/gemini-4-<name>, "Latest update" October 2026 for Argon,
     *   November 2026 for the rest): Carbon "our strongest reasoning model" / "our most capable
     *   reasoning model"; Argon "our efficient Gemini 4 frontier reasoning model, delivering
     *   faster responses and lower token spend per turn compared to Gemini 4 Carbon"; Neon
     *   "frontier-level intelligence with fast end-to-end task completion"; Hydrogen "speed and
     *   efficiency for everyday coding and agentic workflows". Every one: text, image, video,
     *   audio and PDF in, text out; function calling, structured outputs, thinking; a 1,048,576
     *   token window shared with the output, 65,536 out by default (the listing says 32,768 for
     *   Argon and Carbon, 65,536 for Neon and Hydrogen).
     * - blog.google, "Introducing Gemini 4 Neon" (2026-11-18): "While Carbon tackles your
     *   hardest, long-horizon projects and Hydrogen handles fast everyday execution, Neon
     *   balances depth and efficiency."; "Gemini 4 Carbon is now available" (2026-11-10): "Argon
     *   remains the ideal choice for the majority of software engineering and knowledge work,
     *   while Carbon is built for tasks that test the limits of a model's intelligence".
     * So: Carbon smart; Argon smart after Carbon (`priority` 1: the frontier model one step
     * lighter - it plays Smart when a listing has no Carbon); Neon balanced; Hydrogen fast.
     * Prices are `RANK_DATA` (`rank.ts`). Windows come from the listing; the app keeps no output
     * cap of its own (the core's per-call caps stay under 8,192, none for a stage that thinks).
     */
    named: {
      'gemini-4-carbon': ['smart', 'Gemini Carbon', 'carbon', [4], 0],
      'gemini-4-argon': ['smart', 'Gemini Argon', 'argon', [4], 1],
      'gemini-4-neon': ['medium', 'Gemini Neon', 'neon', [4], 0],
      'gemini-4-hydrogen': ['cheap', 'Gemini Hydrogen', 'hydrogen', [4], 0],
    } as Record<string, [Tier, family: string, key: string, version: number[], priority: number]>,
    nonChat:
      /(tts|image|embedding|^aqa|live|lyria|genie|robotics|computer-use|transcribe|native-audio|banana|antigravity|deep-research|decision)/,
  },
  openai: {
    variants: {
      '': ['smart', 'GPT'],
      astra: ['smart', 'GPT Astra'],
      mini: ['medium', 'GPT mini'],
      sol: ['medium', 'GPT Sol'],
      terra: ['medium', 'GPT Terra'],
      nano: ['cheap', 'GPT nano'],
      luna: ['cheap', 'GPT Luna'],
    } as Record<string, [Tier, string]>,
    /**
     * Families of one tier ordered after another (0 when absent). GPT-6.1 Terra ("fast,
     * efficient", $1 / $5, developers.openai.com/api/docs/models/gpt-6.1-terra, read 2026-12-15)
     * is a Balanced model below Sol ($2 / $10): Sol plays Balanced, Terra only without it.
     */
    variantPriority: { terra: 1 } as Record<string, number>,
    nonChat:
      /(audio|realtime|tts|transcribe|whisper|embedding|image|dall-e|moderation|search|computer-use|babbage|davinci|sora|codex)/,
    /** Windows by GPT major version (the listing has none). */
    windows: { gpt6: 922_000, gpt5: 400_000, gpt41: 1_047_576, gpt: 128_000, o: 200_000 },
  },
  openrouter: {
    xai: { '': ['smart', 'Grok'], fast: ['medium', 'Grok Fast'], mini: ['cheap', 'Grok mini'] },
    deepseek: {
      pro: ['smart', 'DeepSeek Pro'],
      '': ['medium', 'DeepSeek'],
      flash: ['cheap', 'DeepSeek Flash'],
    },
    llama: { maverick: ['medium', 'Llama Maverick'], scout: ['cheap', 'Llama Scout'] },
    mistral: {
      large: ['smart', 'Mistral Large'],
      medium: ['medium', 'Mistral Medium'],
      small: ['cheap', 'Mistral Small'],
    },
  } as Record<string, Record<string, [Tier, string]>>,
  /**
   * DeepSeek's own API (api-docs.deepseek.com, "Models & Pricing", 2026-11-28): two models, both
   * with tool calls and a 1M window - `deepseek-v4-pro` and `deepseek-flash` (an alias of the
   * newest Flash). Flash is the everyday model, so it is "balanced" and also plays "fast".
   */
  deepseek: {
    families: {
      pro: ['smart', 'DeepSeek Pro'],
      flash: ['medium', 'DeepSeek Flash'],
    } as Record<string, [Tier, string]>,
    /** Legacy names the API still accepts but serves with the Flash model: never offered. */
    retired: ['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'],
  },
  /**
   * Qwen on Alibaba Cloud Model Studio (alibabacloud.com/help/en/model-studio: "Recommended
   * models", "Text Generation and Visual Understanding", 2026-11-28). The OpenAI-compatible
   * listing has ids only, so what a model can do comes from here.
   */
  qwen: {
    families: {
      max: ['smart', 'Qwen Max'],
      plus: ['medium', 'Qwen Plus'],
      flash: ['cheap', 'Qwen Flash'],
    } as Record<string, [Tier, string]>,
    /** Chat models of the listing: Qwen, and the other vendors' models Model Studio serves. */
    chat: /^(qwen|deepseek-|kimi-|glm-|MiniMax-)/,
    /**
     * Not for the agent's steps: no function calling (translation, long documents, role play),
     * or not a text chat model at all (omni, audio, OCR, images, embeddings, research, coder CLI).
     */
    nonChat:
      /(^qwen-mt|^qwen-long|character|omni|audio|asr|tts|ocr|image|embedding|rerank|realtime|-live|^qwen-doc|deep-research|-vl-)/,
    /** Input windows the docs publish; a model not here has none the app knows. */
    windows: [
      [/^qwen-max(?:-|$)/, 128_000],
      [/^qwen\d+(?:\.\d+)?-\d+b/, 256_000],
      [/^qwen(?:\d+(?:\.\d+)?)?-(?:max|plus|flash)(?:-|$)/, 1_000_000],
      [/^qwen\d+(?:\.\d+)?-coder-/, 1_000_000],
      [/^(?:deepseek-v|glm-|kimi-k)/, 1_000_000],
      [/^MiniMax-/, 200_000],
    ] as [RegExp, number][],
    /** The models the docs list image input for ("Image and video parameters", "Visual understanding"). */
    vision: [
      'qwen4-max',
      'qwen3.8-max',
      'qwen3.8-flash',
      'qwen3.7-plus',
      'qwen3.7-flash',
      'kimi-k3',
    ],
  },
  /**
   * Kimi on Moonshot AI's platform (platform.kimi.ai/docs "Model List", 2026-11-28): the K3
   * series only. `-highspeed` is the same model served faster - a person's choice, never a pick.
   */
  kimi: {
    families: {
      pro: ['smart', 'Kimi Pro'],
      '': ['medium', 'Kimi'],
    } as Record<string, [Tier, string]>,
    /** The docs' "Deprecated Models" (K2 leaves in December 2026): never offered. */
    retired: /^(kimi-k2|moonshot-v1|kimi-latest|kimi-thinking)/,
  },
  /**
   * The person's own server ("Local server"): any model of any name (`llama3.1:8b`,
   * `qwen2.5-coder-32b-instruct`, `meta-llama/Llama-3.3-70B-Instruct`), so no family table - a
   * model is placed by the size its id names (bigger first for Smart), and ranked across
   * providers as free and of unknown quality (`RANK_DATA.own`).
   */
  local: {
    /** Ids of models that do not chat (embeddings, rerankers, speech): listed, never a role. */
    nonChat: /(embed|rerank|whisper|tts|bge-|e5-|minilm|clip)/i,
  },
} as const

const num = (s: string | undefined): number[] => (s ? s.split('.').map((n) => Number(n)) : [])

const ymd = (y?: string, m?: string, d?: string): number =>
  y && m && d ? Number(`${y}${m}${d}`) : 0

// ── Anthropic ───────────────────────────────────────────────────────────────

/** claude-opus-5-5, claude-sonnet-4-5-20250929, claude-3-7-sonnet-20250219, claude-opus-4.5 (OpenRouter). */
export const anthropicClass = (id: string, vendor = 'anthropic'): Found | undefined => {
  const m = /^claude-([a-z0-9.-]+)$/.exec(id)
  if (!m) return undefined
  const parts = m[1].split(/[-.]/)
  const CLAUDE = FAMILY_DATA.anthropic.families
  const name = parts.find((p) => p in CLAUDE)
  if (!name) return undefined
  const date = Number(parts.find((p) => /^\d{8}$/.test(p)) ?? 0)
  const version = parts.filter((p) => /^\d{1,2}$/.test(p)).map(Number)
  const [kind, family] = CLAUDE[name]
  return { kind, family, key: `${vendor}:${name}`, version, preview: false, date, priority: 0 }
}

// ── Google ──────────────────────────────────────────────────────────────────

/**
 * gemini-<version>-<pro|flash|flash-lite>, optionally -preview / -exp (with a date) or -001; and
 * the Gemini 4 code names, by their exact ids (`FAMILY_DATA.google.named`). Every other Gemini
 * model - image, speech, live, embedding, "omni", "customtools", a code name not in the table, the
 * `-latest` aliases - is not a family the tiers pick from.
 */
export const googleClass = (id: string, vendor = 'google'): Found | undefined => {
  const named = Object.hasOwn(FAMILY_DATA.google.named, id)
    ? FAMILY_DATA.google.named[id]
    : undefined
  if (named) {
    const [kind, family, key, version, priority] = named
    return {
      kind,
      family,
      key: `${vendor}:${key}`,
      version: [...version],
      preview: false,
      date: 0,
      priority,
    }
  }
  const m =
    /^gemini-(\d+(?:\.\d+)?)-(pro|flash-lite|flash)(?:-(preview|exp)(?:-[\d-]+)?|-\d{3})?$/.exec(id)
  if (!m) return undefined
  const [kind, family] = FAMILY_DATA.google.families[m[2]]
  return {
    kind,
    family,
    key: `${vendor}:${m[2]}`,
    version: num(m[1]),
    preview: Boolean(m[3]),
    date: 0,
    priority: 0,
  }
}

// ── OpenAI ──────────────────────────────────────────────────────────────────

/**
 * gpt-<v>[o][-mini|-nano|-astra|-sol|-terra|-luna][-YYYY-MM-DD] (GPT-5's names and GPT-6's), the o-series
 * as smart candidates after GPT, and the "pro" models as premium.
 */
export const openaiClass = (id: string, vendor = 'openai'): Found | undefined => {
  const pro = /^(?:gpt-(\d+(?:\.\d+)?)|o(\d+))-pro(?:-(\d{4})-(\d{2})-(\d{2}))?$/.exec(id)
  if (pro) {
    return {
      kind: 'premium' as const,
      family: 'Pro',
      key: `${vendor}:pro`,
      version: num(pro[1] ?? pro[2]),
      preview: false,
      date: ymd(pro[3], pro[4], pro[5]),
      priority: 0,
    }
  }
  const gpt =
    /^gpt-(\d+(?:\.\d+)?)o?(?:-(mini|nano|astra|sol|terra|luna))?(?:-(\d{4})-(\d{2})-(\d{2}))?$/.exec(
      id,
    )
  if (gpt) {
    const [kind, family] = FAMILY_DATA.openai.variants[gpt[2] ?? '']
    return {
      kind,
      family,
      key: `${vendor}:gpt-${gpt[2] ?? ''}`,
      version: num(gpt[1]),
      preview: false,
      date: ymd(gpt[3], gpt[4], gpt[5]),
      priority: FAMILY_DATA.openai.variantPriority[gpt[2] ?? ''] ?? 0,
    }
  }
  const o = /^o(\d+)(-mini)?(?:-(\d{4})-(\d{2})-(\d{2}))?$/.exec(id)
  if (o) {
    // Smart candidates after GPT: the full o-model before its mini.
    return {
      kind: 'smart' as const,
      family: o[2] ? 'o-series mini' : 'o-series',
      key: `${vendor}:o${o[2] ?? ''}`,
      version: num(o[1]),
      preview: false,
      date: ymd(o[3], o[4], o[5]),
      priority: o[2] ? 2 : 1,
    }
  }
  return undefined
}

// ── Other vendors, as OpenRouter names them ─────────────────────────────────

const xaiClass = (id: string): Found | undefined => {
  const m = /^grok-(\d+(?:\.\d+)?)(?:-(fast|mini))?(?:-beta)?$/.exec(id)
  if (!m) return undefined
  const variant = m[2] ?? ''
  const [kind, family] = FAMILY_DATA.openrouter.xai[variant]
  return {
    kind,
    family,
    key: `x-ai:${variant}`,
    version: num(m[1]),
    preview: false,
    date: 0,
    priority: 0,
  }
}

const deepseekClass = (id: string): Found | undefined => {
  const m = /^deepseek-v(\d+(?:\.\d+)?)(?:-(pro|flash))?$/.exec(id)
  if (!m) return undefined
  const variant = m[2] ?? ''
  const [kind, family] = FAMILY_DATA.openrouter.deepseek[variant]
  return {
    kind,
    family,
    key: `deepseek:${variant}`,
    version: num(m[1]),
    preview: false,
    date: 0,
    priority: 0,
  }
}

const llamaClass = (id: string): Found | undefined => {
  const m = /^llama-(\d+(?:\.\d+)?)-(maverick|scout)$/.exec(id)
  if (!m) return undefined
  const [kind, family] = FAMILY_DATA.openrouter.llama[m[2]]
  return {
    kind,
    family,
    key: `meta:${m[2]}`,
    version: num(m[1]),
    preview: false,
    date: 0,
    priority: 0,
  }
}

const mistralClass = (id: string): Found | undefined => {
  const m = /^mistral-(large|medium|small)(?:-(\d+\.\d+))?/.exec(id)
  if (!m) return undefined
  const [kind, family] = FAMILY_DATA.openrouter.mistral[m[1]]
  return {
    kind,
    family,
    key: `mistral:${m[1]}`,
    version: num(m[2]),
    preview: false,
    date: 0,
    priority: 0,
  }
}

/** OpenRouter's `vendor/model` ids, onto the same family tables. */
const OPENROUTER_VENDORS: Record<string, (name: string) => Found | undefined> = {
  anthropic: (n) => anthropicClass(n, 'anthropic'),
  google: (n) => googleClass(n, 'google'),
  openai: (n) => openaiClass(n, 'openai'),
  'x-ai': xaiClass,
  deepseek: deepseekClass,
  'meta-llama': llamaClass,
  mistralai: mistralClass,
}

// ── DeepSeek, Qwen and Kimi, on their own APIs ─────────────────────────────

/** deepseek-flash, deepseek-v4-pro, deepseek-v4.1-flash-1017 (a snapshot, as Model Studio names it). */
export const deepseekDirectClass = (id: string): Found | undefined => {
  const m = /^deepseek-(?:v(\d+(?:\.\d+)?)-)?(pro|flash)(?:-\d{4})?$/.exec(id)
  if (!m) return undefined
  const [kind, family] = FAMILY_DATA.deepseek.families[m[2]]
  return {
    kind,
    family,
    key: `deepseek:${m[2]}`,
    version: num(m[1]),
    preview: false,
    date: 0,
    priority: 0,
  }
}

/** qwen4-max, qwen3.7-plus, qwen3.8-flash; the unversioned aliases (qwen-plus) and their snapshots. */
export const qwenClass = (id: string): Found | undefined => {
  const m =
    /^qwen(\d+(?:\.\d+)?)?-(max|plus|flash)(?:-(latest|preview)|-(\d{4})-(\d{2})-(\d{2}))?$/.exec(
      id,
    )
  if (!m) return undefined
  const [kind, family] = FAMILY_DATA.qwen.families[m[2]]
  return {
    kind,
    family,
    key: `qwen:${m[2]}`,
    version: num(m[1]),
    preview: m[3] === 'preview',
    date: ymd(m[4], m[5], m[6]),
    priority: 0,
  }
}

/** What the docs say of a Model Studio model: the listing itself has ids only. */
export const qwenFacts = (
  id: string,
): { tools: boolean; contextWindow?: number; vision?: true } => {
  const q = FAMILY_DATA.qwen
  const contextWindow = q.windows.find(([re]) => re.test(id))?.[1]
  return {
    tools: q.chat.test(id) && !q.nonChat.test(id),
    ...(contextWindow ? { contextWindow } : {}),
    ...((q.vision as readonly string[]).includes(id) ? { vision: true as const } : {}),
  }
}

/** kimi-k3.1-pro, kimi-k3; `-highspeed` is premium (the same model, faster: never picked on its own). */
export const kimiClass = (id: string): Found | undefined => {
  const m = /^kimi-k(\d+(?:\.\d+)?)(-pro)?(-highspeed)?$/.exec(id)
  if (!m) return undefined
  const variant = m[2] ? 'pro' : ''
  const [kind, family] = FAMILY_DATA.kimi.families[variant]
  return {
    kind: m[3] ? ('premium' as const) : kind,
    family: m[3] ? `${family} Highspeed` : family,
    key: `kimi:${variant}${m[3] ?? ''}`,
    version: num(m[1]),
    preview: false,
    date: 0,
    priority: 0,
  }
}

// ── per provider: what `providers/<id>.ts` hands the registry ────────────────

/**
 * A model of the person's own server: no family (`kind` undefined), its version the parameter count
 * its id names (`llama3.1:70b` → [70], `Qwen2.5-7B-Instruct` → [7], `8x7b` → [56]) so the nearest
 * pick puts the biggest at Smart and the smallest at Fast; one id with no size → [].
 */
export const localClass = (id: string): Found => {
  const m = /(?:^|[^a-z0-9.])(?:(\d+)x)?(\d+(?:\.\d+)?)b(?![a-z])/i.exec(id)
  const size = m ? Number(m[2]) * (m[1] ? Number(m[1]) : 1) : undefined
  return {
    family: id,
    key: `local:${id}`,
    version: size !== undefined ? [size] : [],
    preview: false,
    date: 0,
    priority: 9,
  }
}

/** OpenRouter's `vendor/name` ids, onto the same family tables; a `:free` / `:thinking` variant is never picked on its own. */
export const openrouterClass = (id: string): Found | undefined => {
  if (id.includes(':')) return undefined
  const [vendor, name] = id.split('/', 2)
  return name ? OPENROUTER_VENDORS[vendor]?.(name) : undefined
}

/** A Cloudflare AI Gateway's names for vendors the family tables know under another. */
export const GATEWAY_VENDORS: Record<string, string> = {
  'google-ai-studio': 'google',
  grok: 'x-ai',
  mistral: 'mistralai',
}

/**
 * A Cloudflare AI Gateway's ids (`/compat/models`), `<provider>/<model>`: a known vendor's model
 * goes onto its family table as OpenRouter's do; a Workers AI model, and any other, is placed by
 * the size its id names, as on the person's own server.
 */
export const gatewayClass = (id: string): Found => {
  const slash = id.indexOf('/')
  const vendor = id.slice(0, slash)
  const found =
    slash > 0
      ? openrouterClass(`${GATEWAY_VENDORS[vendor] ?? vendor}/${id.slice(slash + 1)}`)
      : undefined
  return found ?? localClass(id)
}

/** A model in no family the app knows: ranked by price (`tiers.ts`). */
export const unclassified = (model: ModelInfo): Classified => ({
  model,
  family: model.label,
  key: `?:${model.id}`,
  version: [],
  preview: false,
  date: 0,
  priority: 9,
})

/** Anthropic's windows: what Anthropic publishes per family (the listing may say instead). */
export const anthropicWindow = (id: string): number => {
  const c = anthropicClass(id)
  if (!c) return 200_000
  return (FAMILY_DATA.anthropic.millionFrom5 as readonly string[]).includes(c.family) &&
    (c.version[0] ?? 0) >= 5
    ? 1_000_000
    : 200_000
}

/** OpenAI's windows: the listing has none. */
export const openaiWindow = (id: string): number | undefined => {
  const w = FAMILY_DATA.openai.windows
  const gpt = /^gpt-(\d+)(?:\.(\d+))?/.exec(id)
  if (gpt) {
    const major = Number(gpt[1])
    if (major >= 6) return w.gpt6
    if (major === 5) return w.gpt5
    if (id.startsWith('gpt-4.1')) return w.gpt41
    return w.gpt
  }
  if (/^o\d/.test(id)) return w.o
  return undefined
}

/** Compare two version arrays: positive when `a` is newer. */
export const compareVersions = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}
