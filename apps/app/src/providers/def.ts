import type { LanguageModel } from 'ai'
import type { EmbeddingModel } from 'ai'
import type {
  MediaImageModel,
  MediaSpeechModel,
  MediaTranscriptionModel,
} from '@dudko.dev/agent-web'
import type { MessageKey } from '../i18n/en.ts'
import type { Classified } from '../models/families.ts'
import { ProviderError, type ProviderErrorCode } from './errors.ts'
import type { Fetch } from './http.ts'
import type {
  Credential,
  CredentialField,
  CredentialOption,
  Listing,
  ModelInfo,
  ProviderCapabilities,
  ProviderId,
} from './types.ts'
import type { FailedCall } from './unavailable.ts'
import type { SearchApi, SearchFailureKind } from './search/types.ts'

/**
 * Everything the app knows about one provider, in one module (`providers/<id>.ts`); the registry
 * is a record of these, so nothing else branches on the provider's name.
 */
export interface ProviderDef {
  id: ProviderId
  /** The provider's own name (not translated). */
  label: string
  /** Catalog key of its one-line description on the picker. */
  blurb:
    | 'prov.google'
    | 'prov.anthropic'
    | 'prov.openai'
    | 'prov.openrouter'
    | 'prov.deepseek'
    | 'prov.qwen'
    | 'prov.kimi'
    | 'prov.local'
    | 'prov.cloudflareGateway'
    | 'prov.webllm'
  /** Where a person gets a key. */
  keyUrl: string
  /**
   * A provider whose models run IN this browser, with no key (`ON_DEVICE_PROVIDERS`): connected by
   * downloading a model in its own setup screen (`ui/OnDeviceSetup.tsx`), never a key form.
   */
  onDevice?: true
  /** What else goes when the provider is removed (an on-device provider's downloaded models). */
  forget?: () => Promise<void>
  fields: CredentialField[]
  /**
   * The key form's extras: `test` - a "Test connection" button that lists the models and stores
   * nothing; `help` - which help it shows in place of "Where to get a key" (the local server's:
   * how to start each server and allow this page; the gateway's: which address a browser can
   * call); `shownAddress` - the address as the app will use it, which "Test connection" names.
   * Absent: the plain key form.
   */
  form?: {
    test: true
    help: 'local' | 'gateway'
    shownAddress: (credential: Credential) => string
  }
  capabilities: ProviderCapabilities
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
   * Whether a failed call says the model is gone for good - retired, or no such model - though
   * the provider's listing still names it. Such a model is not picked by Auto again, and a run
   * on Auto's pick goes on with the next one (`models/watch.ts`, `agent/use-app-agent.ts`). A
   * provider without it: nothing is replaced.
   */
  isGone?: (call: FailedCall) => boolean
  /**
   * A model refused until the person does something outside the app (Workers AI's 5016: a licence
   * to accept, which the app never does for them). Read where `isGone` is: unlike a gone model,
   * only one that Auto picked is left for the next; picked by hand, it is refused as any call is,
   * in the provider's words.
   */
  isGated?: (call: FailedCall) => boolean
  /**
   * What a failed call means when its status alone does not say (`errors.ts` reads the status):
   * from the status and the code word of the provider's error body (`describeFailure`), as the
   * provider documents them - an empty balance behind a 400 or a 429, a content filter. Undefined:
   * the status says it.
   */
  explain?: (statusCode: number, word: string | undefined) => ProviderErrorCode | undefined
  /**
   * The thinking levels above high a model of this provider takes (the AI SDK's portable
   * `reasoning`: `xhigh`, `max`), for the chat's thinking chip and the fine settings
   * (`agent/thinking-levels.ts`). Absent: none offered - a provider whose listing says nothing
   * of it, where the SDK would pass a level the model may refuse.
   */
  thinkingAbove?: (modelId: string) => readonly ('xhigh' | 'max')[]
  /**
   * Image generation, for a provider whose AI SDK package has an image model (with
   * `capabilities.imageGeneration`). Absent: the provider makes no images here, and the app says so.
   */
  image?: ProviderImages
  /**
   * Web search through the provider's own server-side search, for a provider that has one and
   * whose search endpoint answers a browser (with `capabilities.searchGrounding`). Absent: the
   * provider does not search here (DeepSeek has no web search).
   */
  search?: ProviderSearch
  /**
   * Speech to text (dictation, voice messages), for a provider whose AI SDK package has a
   * transcription model and whose endpoint answers a browser (with `capabilities.transcription`).
   */
  transcription?: ProviderTranscription
  /** Text to speech (read aloud with the provider's voice), likewise (`capabilities.speech`). */
  speech?: ProviderSpeech
  /**
   * Embeddings for "Search by meaning" (Settings → Memory), for a provider whose AI SDK package
   * has an embedding model and whose embeddings endpoint answers a browser (with
   * `capabilities.embeddings`). Absent: the provider embeds nothing here.
   */
  embeddings?: ProviderEmbeddings
}

/**
 * A provider's embedding models: which of its listing, the default, how many texts one request
 * may carry, the size of the vectors asked for, the price - and the model.
 */
export interface ProviderEmbeddings {
  /** Whether a listed model makes embeddings (from its docs, dated in the module). */
  is: (model: ModelInfo) => boolean
  /** How good a default a model is, as numbers compared left to right (higher first). */
  rank: (model: ModelInfo) => number[]
  /**
   * Whether a model may be the DEFAULT (the person may still pick any listed one); absent: any.
   * OpenRouter: only a documented multilingual model, not a free one, with a window for the
   * index's longest part (`openrouterDefaultable`). None of a listing: no default - Settings asks
   * the person to choose (`ks.semNoAuto`).
   */
  defaultable?: (model: ModelInfo) => boolean
  /** Texts one request may carry, as the provider documents it (the app sends at most its own bound). */
  maxPerCall: number
  /**
   * The size of the vectors asked for (`dimensions`), for a model that takes one; undefined: the
   * model's own. What comes back is what is stored - its length is part of the vectors' key.
   */
  dimensions: (modelId: string) => number | undefined
  /** The provider's options for a text of the index, or for a query (a task type). */
  options?: (
    modelId: string,
    purpose: 'document' | 'query',
  ) => Record<string, Record<string, string | number>> | undefined
  /**
   * US dollars per million input tokens, from the provider's price page (dated in the module) or
   * its listing (`model`, where the listing has the price: OpenRouter's).
   */
  price: (modelId: string, model?: ModelInfo) => number | undefined
  /** The AI SDK embedding model of an id (a lazy chunk), its calls through `providerFetch`. */
  build: (modelId: string, credential: Credential) => Promise<EmbeddingModel>
}

/** A provider's speech-to-text models: which of its listing, the default, the model. */
export interface ProviderTranscription {
  /** Whether a listed model transcribes (from its docs, dated in the module). */
  is: (model: ModelInfo) => boolean
  /** How good a default a model is, as numbers compared left to right (higher first). */
  rank: (model: ModelInfo) => number[]
  /** The AI SDK transcription model of an id (a lazy chunk), its calls through `providerFetch`. */
  build: (modelId: string, credential: Credential) => Promise<MediaTranscriptionModel>
  /** What it costs, in Settings (a dated sentence of the catalog). */
  cost: MessageKey
}

/** A provider's text-to-speech models and voices. */
export interface ProviderSpeech {
  /** It reads aloud only where its listing has a speech model (the local server; `ProviderImages`). */
  onlyListed?: true
  is: (model: ModelInfo) => boolean
  rank: (model: ModelInfo) => number[]
  /** The AI SDK speech model of an id (a lazy chunk), its calls through `providerFetch`. */
  build: (modelId: string, credential: Credential) => Promise<MediaSpeechModel>
  /** The provider's built-in voices (their ids, as its API takes them), and the default. */
  voices: readonly string[]
  defaultVoice: string
  /** The format asked for: one an `<audio>` element plays (`mp3`; Gemini's is WAV). */
  format?: string
  /**
   * Said before the text (the AI SDK's `instructions`) for a model that takes its input as a
   * prompt - an older Gemini TTS may answer an answer that ends in a question instead of reading
   * it. Undefined for a model that takes a transcript. Fixed text, never the person's or the model's.
   */
  instructions?: (modelId: string) => string | undefined
  cost: MessageKey
}

/**
 * How a provider searches the web: which of its models can, which one the app picks, and the
 * request - the core's built-in Google provider (`api` absent: Gemini grounding, `search.provider:
 * 'google'`), or an engine of the app's (`api`: a lazy chunk, `providers/search/<id>.ts`).
 */
export interface ProviderSearch {
  /** Whether a listed model can run the provider's search (from its docs, dated in the module). */
  is: (model: ModelInfo) => boolean
  /**
   * How good a default a model is, as numbers compared left to right (higher first): the
   * cheapest that searches. A person may choose any model `is` takes (Settings: Web search).
   */
  rank: (model: ModelInfo) => number[]
  /** The engine's request builder and parser; absent: the core's built-in `google` provider. */
  api?: () => Promise<SearchApi>
  /** What a failed search call means where the status alone does not say it (`models/search.ts`). */
  failure?: (call: FailedCall) => SearchFailureKind | undefined
}

export interface ProviderImages {
  /**
   * The provider makes images only where its listing has an image model (the local server: a
   * person's own server says nothing of what it can do - its image model is found by its id or
   * named in the form). Absent: wherever the provider is connected.
   */
  onlyListed?: true
  /** Whether a listed model makes images. */
  is: (model: ModelInfo) => boolean
  /**
   * How good a default a model is, as numbers compared left to right (higher first): the app
   * picks the best, a person may choose any (`models/image.ts`).
   */
  rank: (model: ModelInfo) => number[]
  /**
   * Whether the model takes reference pictures with the prompt (`generate_image`'s `images`: the
   * person's photo, "like this") - from the provider's docs, dated in the module. The app says it
   * to the core (`media.imageInputs`), whatever the AI SDK package declares for the id: a package
   * that does not know a new model's id says "unknown", and the core would send none.
   */
  references: (model: ModelInfo) => boolean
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

/** A region's endpoint and its name in the key form (the first is the default). */
export interface Region extends CredentialOption {
  baseUrl: string
}

/** The key form's region choice: keys are made per region, and work only there. */
export const regionField = (regions: readonly Region[]): CredentialField => ({
  name: 'region',
  label: 'key.region',
  secret: false,
  required: true,
  defaultValue: regions[0].value,
  hint: 'key.regionHint',
  options: regions.map(({ value, label }) => ({ value, label })),
})

/**
 * The endpoint of a credential's region - checked HERE, where the URL is made, not only in the
 * form: a stored region that is not one of the provider's never becomes a host a key is sent to.
 * No region stored: the first (the international one).
 */
export const regionBaseUrl = (regions: readonly Region[], credential: Credential): string => {
  const value = credential.region ?? regions[0].value
  const region = regions.find((r) => r.value === value)
  if (!region) throw new ProviderError('invalid-credential')
  return region.baseUrl
}
