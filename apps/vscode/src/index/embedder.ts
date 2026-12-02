// The code index's embedding model, from the settings (`dudkoAgent.codeIndex.*`) and the same keys
// as the chat's models (`keys.ts`: SecretStorage). Only providers that HAVE an embeddings model:
// OpenAI, Google, an OpenAI-compatible server (OpenRouter, Ollama, LM Studio, vLLM…). Anthropic,
// DeepSeek and xAI have none - the index says so and the search tool falls back on symbols and
// ripgrep. The key goes to that provider only (its SDK, its base URL - `https://`, or `http://`
// on this machine, as for the chat). Or `device`: a model ON THIS COMPUTER (`device/`, e5 on
// WebAssembly in a worker thread) - no key, nothing of the code sent anywhere; only its weights are
// downloaded once from Hugging Face, after the person's yes.
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { embedMany } from 'ai'
import {
  PROVIDER_LABELS,
  SettingsError,
  checkBaseUrl,
  isProvider,
  keyOptional,
  type AgentSettings,
  type ProviderId,
} from '../providers.ts'
import type { Embedder } from './code-index.ts'
import { E5_MODEL, modelBytes, modelMegabytes } from './device/catalog.ts'

/** `dudkoAgent.codeIndex.*` as read. */
export interface IndexSettings {
  enabled: boolean
  /** '' = the chat's executor's provider. */
  provider: string
  /** '' = the provider's default embedding model. */
  model: string
  baseUrl: string
  maxFileKb: number
}

export const INDEX_FILE_KB = { default: 256, min: 8, max: 2048 } as const

/** The providers with an embeddings model, and their default model. */
export const EMBEDDING_DEFAULTS: Partial<Record<ProviderId, string>> = {
  openai: 'text-embedding-3-small',
  google: 'gemini-embedding-001',
  'openai-compatible': '',
}

export const hasEmbeddings = (p: ProviderId): boolean => p in EMBEDDING_DEFAULTS

/** A local server may take no key. */
export const keyOptionalFor = (p: ProviderId): boolean => keyOptional(p)

/** The provider configured has no embeddings model: the message says what to do. */
export class NoEmbeddingsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NoEmbeddingsError'
  }
}

/** `dudkoAgent.codeIndex.provider` for the model on this device. */
export const DEVICE_PROVIDER = 'device'

export interface EmbeddingSpec {
  provider: ProviderId | typeof DEVICE_PROVIDER
  modelId: string
  baseURL?: string
  /** `provider:model:baseURL` - the index's embedder id and the consent's key. */
  id: string
}

/**
 * The model on this device: its id names the revision AND the size the consent showed, so a
 * catalogue change (another download, of another size) is asked again. `model` / `baseUrl` do not
 * apply.
 */
export const deviceSpec = (): EmbeddingSpec => ({
  provider: DEVICE_PROVIDER,
  modelId: E5_MODEL.id,
  id: `${DEVICE_PROVIDER}:${E5_MODEL.id}@${E5_MODEL.revision}:${modelBytes(E5_MODEL)}`,
})

export const isDeviceSpec = (spec: EmbeddingSpec): boolean => spec.provider === DEVICE_PROVIDER

export const embeddingSpecOf = (agent: AgentSettings, s: IndexSettings): EmbeddingSpec => {
  if (s.provider.trim() === DEVICE_PROVIDER) return deviceSpec()
  const provider = s.provider.trim() || agent.model.provider
  if (!isProvider(provider)) {
    throw new SettingsError('dudkoAgent.codeIndex.provider is not a known provider')
  }
  if (!hasEmbeddings(provider)) {
    throw new NoEmbeddingsError(
      `${PROVIDER_LABELS[provider]} has no embeddings model: set dudkoAgent.codeIndex.provider to "On this device", OpenAI, Google or an OpenAI-compatible server to search by meaning. Until then search_code_semantic falls back on find_symbol and search_text.`,
    )
  }
  const sameAsChat = provider === agent.model.provider
  const baseURL =
    checkBaseUrl(s.baseUrl, 'dudkoAgent.codeIndex.baseUrl') ??
    (sameAsChat ? checkBaseUrl(agent.model.baseUrl, 'dudkoAgent.model.baseUrl') : undefined)
  if (provider === 'openai-compatible' && !baseURL) {
    throw new SettingsError(
      'An OpenAI-compatible embeddings server needs dudkoAgent.codeIndex.baseUrl',
    )
  }
  const modelId = s.model.trim() || EMBEDDING_DEFAULTS[provider] || ''
  if (!modelId) {
    throw new SettingsError(`Set the embeddings model: dudkoAgent.codeIndex.model (${provider})`)
  }
  return {
    provider,
    modelId,
    ...(baseURL ? { baseURL } : {}),
    id: `${provider}:${modelId}:${baseURL ?? ''}`,
  }
}

/** Who the code goes to, in words (the consent prompt, the status). */
export const describeSpec = (spec: EmbeddingSpec): string =>
  spec.provider === DEVICE_PROVIDER
    ? `this computer (${spec.modelId}, ${modelMegabytes(E5_MODEL)} downloaded once from huggingface.co)`
    : `${PROVIDER_LABELS[spec.provider]} (${spec.modelId}${spec.baseURL ? ` at ${new URL(spec.baseURL).host}` : ''})`

export const createEmbedder = (spec: EmbeddingSpec, apiKey: string | undefined): Embedder => {
  if (spec.provider === DEVICE_PROVIDER) {
    throw new Error('the model on this device has its own embedder (device/runtime.ts)')
  }
  const base = spec.baseURL ? { baseURL: spec.baseURL } : {}
  const key = apiKey ? { apiKey } : {}
  const model =
    spec.provider === 'openai'
      ? createOpenAI({ ...base, ...key }).embedding(spec.modelId)
      : spec.provider === 'google'
        ? createGoogleGenerativeAI({ ...base, ...key }).embedding(spec.modelId)
        : createOpenAICompatible({
            name: 'openai-compatible',
            baseURL: spec.baseURL!,
            ...key,
          }).embeddingModel(spec.modelId)
  return {
    id: spec.id,
    embed: async (texts, signal) => {
      // A provider's model takes the text as it is: `purpose` matters to e5 only.
      const { embeddings } = await embedMany({
        model,
        values: texts,
        maxRetries: 2,
        ...(signal ? { abortSignal: signal } : {}),
      })
      return embeddings
    },
  }
}
