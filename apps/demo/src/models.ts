import type { CloudProvider } from './cloud'

/** Where a model runs: a cloud API (your key) or this device. */
export type Runtime = 'cloud' | 'web-llm' | 'built-in'

export interface ModelOption {
  id: string
  /** Optgroup shown in the picker (provider family / runtime). */
  group: string
  /** Label within its group. */
  label: string
  runtime: Runtime
  /** For cloud models: the provider whose API is called. */
  provider?: CloudProvider
  /** The model id as the API / runtime expects it. */
  model: string
  /** OpenRouter's "any model": the id is typed by the user (`model` is the placeholder). */
  customModel?: boolean
  /** For cloud providers: the vault ref the key is stored under. */
  credentialRef?: string
  keyLabel?: string
  keyPlaceholder?: string
  keyUrl?: string
  /** What it is good at, what it costs (VRAM / download), and anything to know. */
  note: string
  /**
   * The context window, in tokens. For WebLLM models it is the window the
   * model is LOADED with (WebLLM's default is 4096; more costs KV-cache VRAM,
   * not a download). The agent fits its runs into it; unset = 128k.
   */
  contextWindow?: number
  /** Takes images, where the core can't tell from the model (built-in). */
  vision?: boolean
  /**
   * Where the model stands among its provider's models in this list: 1 = the light one, higher =
   * more capable (and dearer). It is what "auto" model tiers read: the lightest model below the
   * chosen one and the strongest above it, same provider, same key. Unset = never an auto tier.
   */
  rank?: number
}

// Shared per-provider key metadata (all models of a provider use one key).
const GOOGLE = {
  runtime: 'cloud',
  provider: 'google',
  credentialRef: 'google',
  keyLabel: 'Google AI Studio key',
  keyPlaceholder: 'AIza…',
  keyUrl: 'https://aistudio.google.com/apikey',
} as const
const ANTHROPIC = {
  runtime: 'cloud',
  provider: 'anthropic',
  credentialRef: 'anthropic',
  keyLabel: 'Anthropic API key',
  keyPlaceholder: 'sk-ant-…',
  keyUrl: 'https://console.anthropic.com/settings/keys',
} as const
const OPENAI = {
  runtime: 'cloud',
  provider: 'openai',
  credentialRef: 'openai',
  keyLabel: 'OpenAI API key',
  keyPlaceholder: 'sk-…',
  keyUrl: 'https://platform.openai.com/api-keys',
} as const
const KIMI = {
  runtime: 'cloud',
  provider: 'moonshotai',
  credentialRef: 'moonshot',
  keyLabel: 'Moonshot (Kimi) API key',
  keyPlaceholder: 'sk-…',
  keyUrl: 'https://platform.kimi.ai/',
} as const
const GROQ = {
  runtime: 'cloud',
  provider: 'groq',
  credentialRef: 'groq',
  keyLabel: 'Groq API key',
  keyPlaceholder: 'gsk_…',
  keyUrl: 'https://console.groq.com/keys',
} as const
const CEREBRAS = {
  runtime: 'cloud',
  provider: 'cerebras',
  credentialRef: 'cerebras',
  keyLabel: 'Cerebras API key',
  keyPlaceholder: 'csk-…',
  keyUrl: 'https://cloud.cerebras.ai/',
} as const
const MISTRAL = {
  runtime: 'cloud',
  provider: 'mistral',
  credentialRef: 'mistral',
  keyLabel: 'Mistral API key',
  keyPlaceholder: 'your Mistral key',
  keyUrl: 'https://console.mistral.ai/api-keys',
} as const
const OPENROUTER = {
  runtime: 'cloud',
  provider: 'openrouter',
  credentialRef: 'openrouter',
  keyLabel: 'OpenRouter API key',
  keyPlaceholder: 'sk-or-…',
  keyUrl: 'https://openrouter.ai/keys',
} as const
const WEBLLM = { group: 'Local · WebLLM (WebGPU, no key)', runtime: 'web-llm' } as const

/**
 * The models the demo can drive: cloud providers called straight from the
 * page with the user's key (every one sends CORS headers — checked October
 * 2026), and on-device models in two runtimes. Cloud ids are concrete
 * versions, current as of December 2026 (checked against each provider's own
 * model pages on 2026-12-15); the demo builds each model itself
 * (see `cloud.ts` and `local-engines.ts`).
 */
export const MODELS: ModelOption[] = [
  // ── Google (Gemini) — 1M window, images & PDFs ─────────────────────────────
  {
    id: 'google-flash-lite',
    rank: 1,
    group: 'Google · Gemini',
    label: 'Gemini 3.5 Flash-Lite — fast',
    model: 'gemini-3.5-flash-lite',
    ...GOOGLE,
    contextWindow: 1_048_576,
    note: 'Cheap and fast ($0.30 / $2.50 per 1M tokens), images and PDFs, a free tier.',
  },
  {
    id: 'google-flash',
    rank: 2,
    group: 'Google · Gemini',
    label: 'Gemini 3.8 Flash — balanced, cheaper',
    model: 'gemini-3.8-flash',
    ...GOOGLE,
    contextWindow: 1_048_576,
    note: 'The latest Flash and the demo’s default: tool use, images and PDFs, a free tier ($0.75 / $3.75 per 1M tokens through December 31, 2026, then $1.50 / $7.50).',
  },
  {
    id: 'google-hydrogen',
    rank: 3,
    group: 'Google · Gemini',
    label: 'Gemini 4 Hydrogen — balanced',
    model: 'gemini-4-hydrogen',
    ...GOOGLE,
    contextWindow: 1_048_576,
    note: 'Google’s everyday Gemini 4: stronger tool use, images and PDFs, a free tier ($1.50 / $7.50 per 1M tokens).',
  },
  {
    id: 'google-pro',
    rank: 4,
    group: 'Google · Gemini',
    label: 'Gemini 4 Carbon — smart',
    model: 'gemini-4-carbon',
    ...GOOGLE,
    contextWindow: 1_048_576,
    note: 'Google’s strongest reasoning model, images and PDFs ($4 / $20 per 1M tokens; no free tier).',
  },

  // ── Anthropic (Claude) ───────────────────────────────────────────────────────
  {
    id: 'anthropic-haiku',
    rank: 1,
    group: 'Anthropic · Claude',
    label: 'Claude Haiku 5.5 — fast',
    model: 'claude-haiku-5-5',
    ...ANTHROPIC,
    contextWindow: 1_000_000,
    note: 'The fastest, cheapest Claude: images and PDFs, a 1M window. Called from the page with the opt-in header Anthropic requires.',
  },
  {
    id: 'anthropic-sonnet',
    rank: 2,
    group: 'Anthropic · Claude',
    label: 'Claude Sonnet 5.5 — balanced',
    model: 'claude-sonnet-5-5',
    ...ANTHROPIC,
    contextWindow: 1_000_000,
    note: 'Balanced Claude: strong coding and tool use, images and PDFs, a 1M window.',
  },
  {
    id: 'anthropic-opus',
    rank: 3,
    group: 'Anthropic · Claude',
    label: 'Claude Opus 5.5 — smart',
    model: 'claude-opus-5-5',
    ...ANTHROPIC,
    contextWindow: 1_000_000,
    note: 'Anthropic’s recommended default for hard tasks, a 1M window.',
  },
  {
    id: 'anthropic-fable',
    rank: 4,
    group: 'Anthropic · Claude',
    label: 'Claude Fable 5.2 — top tier',
    model: 'claude-fable-5-2',
    ...ANTHROPIC,
    contextWindow: 1_000_000,
    note: 'The most capable Claude ($8 / $40 per 1M tokens), a 1M window.',
  },

  // ── OpenAI (GPT-6) ───────────────────────────────────────────────────────────
  {
    id: 'openai-luna',
    rank: 1,
    group: 'OpenAI · GPT',
    label: 'GPT-6 Luna — fast',
    model: 'gpt-6-luna',
    ...OPENAI,
    contextWindow: 922_000,
    note: 'The cheapest GPT-6 ($0.10 / $0.50 per 1M tokens), images.',
  },
  {
    id: 'openai-sol',
    rank: 2,
    group: 'OpenAI · GPT',
    label: 'GPT-6.2 Sol — balanced',
    model: 'gpt-6.2-sol',
    ...OPENAI,
    contextWindow: 922_000,
    note: 'OpenAI’s everyday model ($2 / $10 per 1M tokens), images (tools through the Responses API, which the AI SDK uses).',
  },
  {
    id: 'openai-astra',
    rank: 3,
    group: 'OpenAI · GPT',
    label: 'GPT-6.3 Astra — smart',
    model: 'gpt-6.3-astra',
    ...OPENAI,
    contextWindow: 922_000,
    note: 'OpenAI’s flagship, for complex coding and research ($8 / $40 per 1M tokens), images.',
  },

  // ── Moonshot (Kimi) ──────────────────────────────────────────────────────────
  {
    id: 'kimi-k3',
    rank: 1,
    group: 'Moonshot · Kimi',
    label: 'Kimi K3 — balanced',
    model: 'kimi-k3',
    ...KIMI,
    contextWindow: 1_048_576,
    note: 'Kimi’s previous flagship (open weights): always thinks, images and video, a 1M window.',
  },
  {
    id: 'kimi-k3_1-pro',
    rank: 2,
    group: 'Moonshot · Kimi',
    label: 'Kimi K3.1 Pro — smart',
    model: 'kimi-k3.1-pro',
    ...KIMI,
    contextWindow: 1_048_576,
    note: 'Kimi’s newest model (open weights, K3 with more training): always thinks, images and video, a 1M window.',
  },

  // ── Fast inference (Groq, Cerebras) ──────────────────────────────────────────
  {
    id: 'groq-oss-20b',
    rank: 1,
    group: 'Fast · Groq / Cerebras',
    label: 'GPT-OSS 20B on Groq — fastest',
    model: 'openai/gpt-oss-20b',
    ...GROQ,
    contextWindow: 131_072,
    note: 'Answers in a blink: Groq runs it at ~1000 tokens/s. Text only.',
  },
  {
    id: 'groq-oss-120b',
    rank: 2,
    group: 'Fast · Groq / Cerebras',
    label: 'GPT-OSS 120B on Groq',
    model: 'openai/gpt-oss-120b',
    ...GROQ,
    contextWindow: 131_072,
    note: 'The bigger open GPT, still very fast. Text only.',
  },
  {
    id: 'groq-qwen',
    group: 'Fast · Groq / Cerebras',
    label: 'Qwen3.8 27B on Groq — images',
    model: 'qwen/qwen3.8-27b',
    ...GROQ,
    contextWindow: 131_072,
    note: 'Fast and multimodal (a preview on Groq): images, tools, reasoning.',
  },
  {
    id: 'cerebras-oss-120b',
    group: 'Fast · Groq / Cerebras',
    label: 'GPT-OSS 120B on Cerebras',
    model: 'gpt-oss-120b',
    ...CEREBRAS,
    contextWindow: 65_536,
    note: 'Among the fastest inference there is. Cerebras answers errors without CORS headers, so a wrong key shows as a network error.',
  },

  // ── Mistral ──────────────────────────────────────────────────────────────────
  {
    id: 'mistral-small',
    rank: 1,
    group: 'Mistral',
    label: 'Mistral Small 4 — fast',
    model: 'mistral-small-2603',
    ...MISTRAL,
    contextWindow: 262_144,
    note: 'Cheap ($0.15 / $0.60 per 1M tokens) and quick, images.',
  },
  {
    id: 'mistral-large',
    rank: 2,
    group: 'Mistral',
    label: 'Mistral Large 4 — smart',
    model: 'mistral-large-4-0',
    ...MISTRAL,
    contextWindow: 1_000_000,
    note: 'Mistral’s most capable model ($0.70 / $2.10 per 1M tokens), images, a 1M window.',
  },

  // ── OpenRouter: one key, any model ───────────────────────────────────────────
  {
    id: 'openrouter-kimi',
    group: 'OpenRouter (any model)',
    label: 'Kimi K3.1 Pro via OpenRouter',
    model: 'moonshotai/kimi-k3.1-pro',
    ...OPENROUTER,
    contextWindow: 1_048_576,
    note: 'One OpenRouter key reaches every provider it lists.',
  },
  {
    id: 'openrouter-custom',
    group: 'OpenRouter (any model)',
    label: 'Any model — type its id',
    model: 'deepseek/deepseek-v4-pro',
    customModel: true,
    ...OPENROUTER,
    note: 'Type any OpenRouter model id (provider/model), e.g. deepseek/deepseek-v4-pro, zai-org/glm-5.3, qwen/qwen3.8-27b.',
  },

  // ── Local: WebLLM (WebGPU) — no key, nothing leaves the device ──────────────
  // About 4B parameters and up, and nothing smaller: a model below that did not call a tool
  // through the agent's loop when it was measured (`LOCAL_INTRO` says so in the picker).
  {
    id: 'local-phi4-mini',
    ...WEBLLM,
    label: 'Phi-4 mini 3.8B — ~2.5 GB',
    model: 'Phi-4-mini-instruct-q4f16_1-MLC',
    contextWindow: 8_192,
    note: 'Microsoft’s Phi-4 mini, the smallest model here. 8k window — ~3.9 GB of VRAM.',
  },
  {
    id: 'local-qwen-4b',
    ...WEBLLM,
    label: 'Qwen3.5 4B — ~2.7 GB',
    model: 'Qwen3.5-4B-q4f16_1-MLC',
    contextWindow: 16_384,
    note: 'Alibaba’s Qwen3.5 at 4B. 16k window — ~4.3 GB of VRAM.',
  },
  {
    id: 'local-phi-vision',
    ...WEBLLM,
    label: 'Phi-3.5 Vision 4B — images · ~2.4 GB',
    model: 'Phi-3.5-vision-instruct-q4f16_1-MLC',
    contextWindow: 8_192,
    note: 'A local multimodal model: paste, drop or attach an image and ask about it — it never leaves your device. 8k window (an image takes ~750 tokens) — ~5.5 GB of VRAM.',
  },
  {
    id: 'local-llama-8b',
    ...WEBLLM,
    label: 'Llama 3.1 8B — ~5 GB',
    model: 'Llama-3.1-8B-Instruct-q4f16_1-MLC',
    contextWindow: 8_192,
    note: 'Meta’s Llama 3.1 at 8B. 8k window — ~5.5 GB of VRAM.',
  },
  {
    id: 'local-qwen-9b',
    ...WEBLLM,
    label: 'Qwen3.5 9B — ~6 GB',
    model: 'Qwen3.5-9B-q4f16_1-MLC',
    contextWindow: 16_384,
    note: 'The largest local model here. 16k window — ~6.8 GB of VRAM.',
  },

  // ── Local: the browser's own model ───────────────────────────────────────────
  // Which model it is, and how big, is the browser's choice, not the demo's.
  {
    id: 'built-in-nano',
    group: 'Local · built into the browser',
    label: 'Gemini Nano (Chrome) — no download',
    runtime: 'built-in',
    model: 'gemini-nano',
    vision: true,
    note: 'Chrome’s built-in model (the Prompt API, Chrome 148+ on desktop): the page downloads nothing, it takes images. Which model that is, is the browser’s choice; whether it drives the agent’s tools is not measured here. Small window (a few thousand tokens) — keep chats short.',
  },
]

/**
 * What the picker says above a WebLLM model's own note: why the list starts where it does, and
 * what that costs. Measured in CI on 360M, 1.5B and 3.8B models: only the last called a tool.
 */
export const LOCAL_INTRO =
  'An agent needs a model of about 4B parameters or more to call tools, so nothing smaller is offered. The download is 2.5 GB and up, once.'

export const isLocal = (m: ModelOption): boolean => m.runtime !== 'cloud'
