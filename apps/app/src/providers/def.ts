import type { LanguageModel } from 'ai'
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
  // Later phases add their factories here (image, speech, transcription, embeddings).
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
