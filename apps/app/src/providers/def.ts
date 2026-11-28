import type { LanguageModel } from 'ai'
import type { MediaImageModel } from '@dudko.dev/agent-web'
import type { Classified } from '../models/families.ts'
import type { Unreachable } from './errors.ts'
import type { Fetch } from './http.ts'
import type {
  Credential,
  CredentialField,
  Listing,
  ModelInfo,
  ProviderCapabilities,
  ProviderId,
} from './types.ts'
import type { FailedCall } from './unavailable.ts'

/**
 * Everything the app knows about one provider, in one module (`providers/<id>.ts`); the registry
 * is a record of these, so nothing else branches on the provider's name.
 */
export interface ProviderDef {
  id: ProviderId
  /** The provider's own name (not translated). */
  label: string
  /** Catalog key of its one-line description on the picker. */
  blurb: 'prov.google' | 'prov.anthropic' | 'prov.openai' | 'prov.openrouter' | 'prov.cloudflare'
  /** Where a person gets a key. */
  keyUrl: string
  fields: CredentialField[]
  capabilities: ProviderCapabilities
  /** How a request that got no answer is said (`errors.ts`). */
  unreachable: Unreachable
  /**
   * Read the models with the credential - which is how the key is checked. Its code (and zod) is
   * a lazy chunk, loaded at a key check or a refresh. Throws a ProviderError.
   */
  list: (credential: Credential, fetchImpl: Fetch, now?: number) => Promise<Listing>
  /** The chat model of an id: the provider's AI SDK package, a lazy chunk of its own. */
  chat: (modelId: string, credential: Credential) => Promise<LanguageModel>
  /** The model's family and the role it stands for (`models/families.ts`), or undefined. */
  classify: (model: ModelInfo) => Omit<Classified, 'model'> | undefined
  /** Whether a model is a chat model a tier may be picked from. */
  isChat: (model: ModelInfo) => boolean
  /** Whether a failed call means "this model is not available to this key" (`unavailable.ts`). */
  isUnavailable: (call: FailedCall) => boolean
  /**
   * Image generation, for a provider whose AI SDK package has an image model (with
   * `capabilities.imageGeneration`). Absent: the provider makes no images here, and the app says so.
   */
  image?: ProviderImages
  // Later phases add their factories here (speech, transcription, embeddings).
}

export interface ProviderImages {
  /** Whether a listed model makes images. */
  is: (model: ModelInfo) => boolean
  /**
   * How good a default a model is, as numbers compared left to right (higher first): the app
   * picks the best, a person may choose any (`models/image.ts`).
   */
  rank: (model: ModelInfo) => number[]
  /** The image model of an id: the provider's AI SDK package, a lazy chunk. */
  build: (modelId: string, credential: Credential) => Promise<MediaImageModel>
}

/** The first number of a model id as a version: `gemini-3.1-flash-image` → [3, 1]. */
export const versionOfId = (id: string): number[] => {
  const m = /(\d+)(?:\.(\d+))?/.exec(id.replace(/^.*\//, ''))
  return m ? [Number(m[1]), Number(m[2] ?? 0)] : [0, 0]
}

/** The one input most providers have: an API key. */
export const apiKeyField = (placeholder: string): CredentialField[] => [
  { name: 'apiKey', label: 'key.apiKey', secret: true, required: true, placeholder },
]

/** The JSON error body most providers answer with: `{ error: { … } }`. */
export const errorObjectOf = (body: unknown): Record<string, unknown> | undefined => {
  const o = body && typeof body === 'object' ? (body as Record<string, unknown>).error : undefined
  return o && typeof o === 'object' && !Array.isArray(o)
    ? (o as Record<string, unknown>)
    : undefined
}
