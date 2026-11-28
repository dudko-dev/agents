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
  /** Cloudflare: how capable the family is, 0-100 (see `cloudflareClass`). */
  strength?: number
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
  asOf: '2026-11-28',
  anthropic: {
    families: {
      opus: ['smart', 'Opus'],
      sonnet: ['medium', 'Sonnet'],
      haiku: ['cheap', 'Haiku'],
      fable: ['premium', 'Fable'],
    } as Record<string, [FamilyKind, string]>,
    /** Families whose version 5 and later have a 1M-token window; the rest 200k. */
    millionFrom5: ['Opus', 'Sonnet', 'Fable'],
  },
  google: {
    /**
     * Listed models looked at and left out of the families on purpose (a person can still pick
     * them): code names with no published tier or price.
     */
    reviewedOutside: ['gemini-4-argon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-4-neon'],
    families: {
      pro: ['smart', 'Gemini Pro'],
      flash: ['medium', 'Gemini Flash'],
      'flash-lite': ['cheap', 'Gemini Flash-Lite'],
    } as Record<string, [Tier, string]>,
    nonChat:
      /(tts|image|embedding|^aqa|live|lyria|genie|robotics|computer-use|transcribe|native-audio|banana|antigravity|deep-research|decision)/,
  },
  openai: {
    variants: {
      '': ['smart', 'GPT'],
      astra: ['smart', 'GPT Astra'],
      mini: ['medium', 'GPT mini'],
      sol: ['medium', 'GPT Sol'],
      nano: ['cheap', 'GPT nano'],
      luna: ['cheap', 'GPT Luna'],
    } as Record<string, [Tier, string]>,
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
  cloudflare: {
    /**
     * How capable a Workers AI family is, 0-100, from what Cloudflare and the vendors publish
     * (size, class, price). A family not here is judged by the parameter count in its name.
     * 80 and up is smart, 55-79 balanced, 40-54 fast; below 40 too weak to drive an agent's step.
     */
    strength: [
      [/\/glm-\d+(?:\.\d+)?$/, 90, 'GLM'],
      [/\/deepseek-v[\d.]+-pro/, 88, 'DeepSeek Pro'],
      [/\/kimi-k\d/, 85, 'Kimi'],
      [/\/qwen\d(?:\.\d+)?-\d+b$/, 75, 'Qwen'],
      [/\/deepseek-v[\d.]+-flash/, 72, 'DeepSeek Flash'],
      [/\/gpt-oss-120b$/, 68, 'GPT-OSS 120B'],
      [/\/inkling-\d+-small$/, 66, 'Inkling'],
      [/\/nemotron/, 62, 'Nemotron'],
      [/\/llama-4-scout/, 58, 'Llama 4 Scout'],
      [/\/llama-3\.3-70b/, 55, 'Llama 3.3 70B'],
      [/\/mistral-small/, 50, 'Mistral Small'],
      [/\/gemma-4/, 50, 'Gemma 4'],
      [/\/glm-[\d.]+-flash$/, 45, 'GLM Flash'],
      [/\/gpt-oss-20b$/, 42, 'GPT-OSS 20B'],
      [/\/apertus/, 25, 'Apertus'],
      [/\/granite-.*-micro/, 15, 'Granite Micro'],
    ] as [RegExp, number, string][],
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
 * gemini-<version>-<pro|flash|flash-lite>, optionally -preview / -exp (with a date) or -001. Every
 * other Gemini model - image, speech, live, embedding, "omni", "customtools", code names, the
 * `-latest` aliases - is not a family the tiers pick from.
 */
export const googleClass = (id: string, vendor = 'google'): Found | undefined => {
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
 * gpt-<v>[o][-mini|-nano|-astra|-sol|-luna][-YYYY-MM-DD] (GPT-5's names and GPT-6's), the o-series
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
    /^gpt-(\d+(?:\.\d+)?)o?(?:-(mini|nano|astra|sol|luna))?(?:-(\d{4})-(\d{2})-(\d{2}))?$/.exec(id)
  if (gpt) {
    const [kind, family] = FAMILY_DATA.openai.variants[gpt[2] ?? '']
    return {
      kind,
      family,
      key: `${vendor}:gpt-${gpt[2] ?? ''}`,
      version: num(gpt[1]),
      preview: false,
      date: ymd(gpt[3], gpt[4], gpt[5]),
      priority: 0,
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

// ── Cloudflare Workers AI ───────────────────────────────────────────────────

const cfKind = (strength: number): Tier | undefined =>
  strength >= 80 ? 'smart' : strength >= 55 ? 'medium' : strength >= 40 ? 'cheap' : undefined

export const cloudflareClass = (id: string): Found | undefined => {
  const name = id.split('/').pop() ?? id
  const version = num(/\d+(?:\.\d+)?/.exec(name.replace(/\d+(?:\.\d+)?b\b/g, ''))?.[0])
  const known = FAMILY_DATA.cloudflare.strength.find(([re]) => re.test(id))
  let strength: number
  let family: string
  if (known) {
    strength = known[1]
    family = known[2]
  } else {
    const params = Number(/(\d+(?:\.\d+)?)b\b/.exec(name)?.[1] ?? 0)
    strength = params > 0 ? Math.min(79, Math.round(20 + 10 * Math.log2(params))) : 30
    family = name
  }
  return {
    kind: cfKind(strength),
    family,
    key: `cf:${family}`,
    version,
    preview: false,
    date: 0,
    priority: 0,
    strength,
  }
}

// ── per provider: what `providers/<id>.ts` hands the registry ────────────────

/** OpenRouter's `vendor/name` ids, onto the same family tables; a `:free` / `:thinking` variant is never picked on its own. */
export const openrouterClass = (id: string): Found | undefined => {
  if (id.includes(':')) return undefined
  const [vendor, name] = id.split('/', 2)
  return name ? OPENROUTER_VENDORS[vendor]?.(name) : undefined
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
