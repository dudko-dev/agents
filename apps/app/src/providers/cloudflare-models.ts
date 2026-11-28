import type { ModelInfo } from './types.ts'

/**
 * Workers AI models that call tools, for when no listing of them can be read from a browser
 * (Cloudflare's REST API answers a browser's CORS preflight with 405, so `ai/models/search` is out
 * of reach). Taken from Cloudflare's model catalog on 2026-11-28: text generation, "Function
 * calling: Yes", not deprecated. Windows and prices (USD per million tokens) as published there.
 * Through AI Gateway's OpenAI-compatible endpoint a model is named `workers-ai/<id>`.
 */
export const CLOUDFLARE_MODELS: ModelInfo[] = [
  {
    id: '@cf/zai-org/glm-5.3',
    label: 'GLM-5.3',
    contextWindow: 1_048_576,
    price: { input: 1.4, output: 4.4 },
    tools: true,
  },
  {
    id: '@cf/qwen/qwen3.8-27b',
    label: 'Qwen3.8 27B',
    contextWindow: 262_144,
    price: { input: 0.45, output: 3.2 },
    tools: true,
  },
  {
    id: '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
    label: 'DeepSeek V4.1 Flash',
    contextWindow: 1_048_576,
    price: { input: 0.3, output: 1.2 },
    tools: true,
  },
  {
    id: '@cf/thinkingmachines/inkling-2-small',
    label: 'Inkling 2 Small',
    contextWindow: 1_048_576,
    price: { input: 0.3, output: 1 },
    tools: true,
  },
  {
    id: '@cf/openai/gpt-oss-120b',
    label: 'GPT-OSS 120B',
    contextWindow: 128_000,
    price: { input: 0.35, output: 0.75 },
    tools: true,
  },
  {
    id: '@cf/meta/llama-4-scout-17b-16e-instruct',
    label: 'Llama 4 Scout',
    contextWindow: 131_000,
    price: { input: 0.27, output: 0.85 },
    tools: true,
  },
  {
    id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    label: 'Llama 3.3 70B',
    contextWindow: 24_000,
    price: { input: 0.293, output: 2.253 },
    tools: true,
  },
  {
    id: '@cf/mistralai/mistral-small-3.1-24b-instruct',
    label: 'Mistral Small 3.1 24B',
    contextWindow: 128_000,
    price: { input: 0.351, output: 0.555 },
    tools: true,
  },
  {
    id: '@cf/google/gemma-4-26b-a4b-it',
    label: 'Gemma 4 26B',
    contextWindow: 256_000,
    price: { input: 0.1, output: 0.3 },
    tools: true,
  },
  {
    id: '@cf/zai-org/glm-4.7-flash',
    label: 'GLM-4.7 Flash',
    contextWindow: 131_072,
    price: { input: 0.0605, output: 0.4 },
    tools: true,
  },
  {
    id: '@cf/openai/gpt-oss-20b',
    label: 'GPT-OSS 20B',
    contextWindow: 128_000,
    price: { input: 0.2, output: 0.3 },
    tools: true,
  },
  {
    id: '@cf/ibm-granite/granite-4.0-h-micro',
    label: 'Granite 4.0 Micro',
    contextWindow: 131_000,
    price: { input: 0.017, output: 0.112 },
    tools: true,
  },
]

/** The cheapest model of the list: what the key check spends one output token on. */
export const CLOUDFLARE_PROBE_MODEL = '@cf/ibm-granite/granite-4.0-h-micro'
