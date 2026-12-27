/**
 * The KINDS of provider the app can drive. Each is called straight from the page with the user's
 * key. Every kind is one provider except `local` - "Your server (OpenAI-compatible)" -, of which
 * the person may connect several, each a provider of its own: `local:<server id>`
 * (`providers/servers.ts`). The bare `local` is the kind (its template `ProviderDef`), never a
 * connected provider - an install from before several servers is moved to `local:main` when the
 * app opens (`state/servers-migrate.ts`).
 */
export const PROVIDER_KINDS = [
  'google',
  'anthropic',
  'openai',
  'openrouter',
  'deepseek',
  'qwen',
  'kimi',
  'cloudflare-gateway',
  'local',
  'webllm',
] as const
export type ProviderKind = (typeof PROVIDER_KINDS)[number]

/** The providers that are one of a kind (every kind but the person's own servers). */
export const PROVIDER_IDS = PROVIDER_KINDS.filter(
  (id): id is Exclude<ProviderKind, 'local'> => id !== 'local',
)
export type BuiltinProviderId = Exclude<ProviderKind, 'local'>

/** One of the person's own servers: `local:` and the server's id (`SERVER_ID`). */
export type ServerProviderId = `local:${string}`

/** A connected (or connectable) provider: a built-in one, or one of the person's servers. */
export type ProviderId = BuiltinProviderId | ServerProviderId

/** A server's own id: lowercase letters and digits - safe in a vault ref, a marker and a URL. */
export const SERVER_ID = /^[a-z0-9]{1,24}$/

/** Whether a value is one of the person's servers as a provider (`local:<id>`). */
export const isServerProvider = (value: unknown): value is ServerProviderId =>
  typeof value === 'string' && value.startsWith('local:') && SERVER_ID.test(value.slice(6))

/** The server's id of `local:<id>`. */
export const serverIdOf = (provider: ServerProviderId): string => provider.slice(6)

/** The provider of a server's id. */
export const serverProvider = (serverId: string): ServerProviderId => `local:${serverId}`

/** A provider's kind: its own id, or `local` for every one of the person's servers. */
export const kindOf = (provider: ProviderId): ProviderKind =>
  isServerProvider(provider) ? 'local' : (provider as BuiltinProviderId)

export const isProviderId = (value: unknown): value is ProviderId =>
  isServerProvider(value) ||
  (typeof value === 'string' && (PROVIDER_IDS as readonly string[]).includes(value))

/**
 * A gateway of the person's own in front of many vendors' models: "Cloudflare AI Gateway"
 * (`providers/cloudflare-gateway.ts`). A provider like any built-in one (one connection), with
 * three things in common with the person's own servers: its address is the person's, its listing
 * is long and mostly not servable (the models in use are chosen, `models/in-use.ts`), and what it
 * says of a refusal is shown.
 */
export const GATEWAY_PROVIDERS: readonly ProviderId[] = ['cloudflare-gateway']

export const isGatewayProvider = (id: unknown): id is BuiltinProviderId =>
  GATEWAY_PROVIDERS.includes(id as ProviderId)

/** An endpoint the person chose: one of their servers, or their gateway. */
export const isOwnEndpoint = (id: unknown): boolean => isServerProvider(id) || isGatewayProvider(id)

/**
 * Providers whose models run IN THIS BROWSER, on the device's GPU (no key; the model makes no
 * request): WebLLM on WebGPU (`providers/webllm.ts`, `device-chat/`). Not the "Local server"
 * (`local:<id>`, the person's own servers over HTTP). Ranked by `RANK_DATA.onDevice` (`models/rank.ts`:
 * free, not cloud, prompted-only - no Auto role while a cloud or native model is connected), one
 * model for every role (`pickTiers`), never a role's provider by being connected (`App.tsx`).
 */
export const ON_DEVICE_PROVIDERS: readonly ProviderId[] = ['webllm']

export const isOnDeviceProvider = (id: ProviderId): boolean => ON_DEVICE_PROVIDERS.includes(id)

/**
 * Providers the app once offered and no longer does. What an install still holds of one - its
 * credential in the vault, its model list, a role or a model choice in the settings - is removed
 * when the app opens (`forgetRemovedProviders`, `migrateSettings`). Cloudflare (Workers AI / AI
 * Gateway) went on 2026-11-28: neither of its endpoints answers a browser's preflight.
 */
export const REMOVED_PROVIDERS: readonly string[] = ['cloudflare']

/** One model as a provider's listing describes it, normalised. */
export interface ModelInfo {
  /** The id the provider's API takes. */
  id: string
  /** What a person reads (the listing's display name, else the id). */
  label: string
  /** Input window in tokens, when the listing says (or the app knows it). */
  contextWindow?: number
  /**
   * `contextWindow` is the app's conservative guess, not the model's: the person's own server
   * whose listing says no window and whose form names none (`LOCAL_DEFAULT_WINDOW`). Sizes are
   * fitted to it, but nothing is said or done because of it (`knownWindow`).
   */
  windowAssumed?: true
  /**
   * The listing itself says the model takes no tools (an OpenRouter-style `supported_parameters`
   * without `tools`): it leaves the chat lists (`models/fitness.ts`).
   */
  listedNoTools?: true
  /**
   * The listing itself says it is no chat model (a `type` of embeddings, output modalities
   * without text): it leaves the chat lists.
   */
  listedNonChat?: true
  /** US dollars per million tokens, when the listing says. */
  price?: { input: number; output: number }
  /** When the model was published (ms since the epoch), when the listing says. */
  created?: number
  /** Whether it can call tools: from the listing where it says, else assumed for chat models. */
  tools: boolean
  /**
   * An embedding model, where the listing itself says so (Gemini's `embedContent`, OpenRouter's
   * `output_modalities: ["embeddings"]`): kept for "Search by meaning", never a chat model.
   */
  embedding?: true
  /**
   * It makes images, where the listing itself says so (OpenRouter's output modalities), or - on the
   * person's own server - where its id names an image model or the person named it in the form.
   */
  image?: true
  /**
   * An image model that also takes reference pictures (`POST /images/edits`): on the person's own
   * server only, where the person said so in the form (a server says nothing of it).
   */
  imageEdits?: true
  /** It reads text aloud: on the person's own server only, by its id or named in the form. */
  speech?: true
  /**
   * The person named it in their server's form (its image or speech model): a pick of theirs,
   * in use whatever their choice of the server's models says (`models/in-use.ts`). On a gateway
   * also the models the app itself calls natively (pictures, speech, transcription).
   */
  named?: true
  /** The app's pick before any other of its kind: the picture model typed in a gateway's form. */
  preferred?: true
  /**
   * A run found it gone or gated though the listing names it (`ModelsRecord.gone`): Auto picks it
   * only when there is no other; a choice of the person's may still name it.
   */
  gone?: true
  /** Whether it reads images, where the listing says (OpenRouter's input modalities). */
  vision?: boolean
  /**
   * It takes audio input and writes text, where the listing says (OpenRouter's input modalities):
   * the models that can transcribe there.
   */
  audio?: true
  /**
   * What its audio input costs, per million, where the listing says (OpenRouter's
   * `pricing.audio`): a model that bills audio hears it. Only on an `audio` model.
   */
  audioPrice?: number
}

/** What the app knows of a provider's models, and where that came from. */
export interface Listing {
  provider: ProviderId
  models: ModelInfo[]
  fetchedAt: number
  /** What the app kept of the listing when it was read (`LISTING_SCHEMA`); absent: 1. */
  schema?: number
  /**
   * The embedding models, a request of their own (OpenRouter's), could not be read this time and
   * none were kept from before (`keepEmbeddings`): which ones the provider has is NOT KNOWN -
   * "Search by meaning" on with it sends nothing and clears nothing (`resolveSemantic`), never
   * "the model is gone". The chat models of the same listing are read as usual.
   */
  embeddingsUnread?: true
}

/** The fields of a provider's credential (an API key; Qwen's and Kimi's also a region). */
export type Credential = Record<string, string>

/** One input of a provider's key form. */
export interface CredentialField {
  name: string
  /** Catalog key of its label. */
  label:
    | 'key.apiKey'
    | 'key.region'
    | 'key.baseUrl'
    | 'key.apiKeyOptional'
    | 'key.window'
    | 'key.tools'
    | 'key.images'
    | 'key.imageModel'
    | 'key.imageEdits'
    | 'key.speechModel'
    | 'key.headers'
    | 'cfg.address'
    | 'cfg.token'
    | 'cfg.accessId'
    | 'cfg.accessSecret'
    | 'cfg.imageModel'
  /** A password field, never shown unless the user asks. */
  secret: boolean
  required: boolean
  placeholder?: string
  defaultValue?: string
  /** Catalog key of a hint under the field. */
  hint?:
    | 'key.regionHint'
    | 'key.baseUrlHint'
    | 'key.apiKeyOptionalHint'
    | 'key.windowHint'
    | 'key.toolsHint'
    | 'key.imageModelHint'
    | 'key.speechModelHint'
    | 'key.headersHint'
    | 'cfg.addressHint'
    | 'cfg.tokenHint'
    | 'cfg.accessIdHint'
    | 'cfg.accessSecretHint'
    | 'cfg.imageModelHint'
  /**
   * Name → value pairs (a server's extra headers): kept as a JSON object in the one field, drawn
   * as rows of a name and a masked value.
   */
  headers?: true
  /** A number (a window in tokens): the phone shows its number pad. */
  numeric?: boolean
  /** A choice instead of a text input (a region): the values, each with the catalog key of its name. */
  options?: readonly CredentialOption[]
}

export interface CredentialOption {
  value: string
  label:
    | 'region.international'
    | 'region.singapore'
    | 'region.china'
    | 'region.beijing'
    | 'opt.toolsPrompted'
    | 'opt.toolsNative'
    | 'opt.imagesNo'
    | 'opt.imagesYes'
    | 'opt.editsNo'
    | 'opt.editsYes'
}

/**
 * What a provider can do besides chat, filled in by the phase that brings each capability; until
 * then `undefined`, and the app offers none of it. `chat` (the three tiers), `imageGeneration`
 * (where the provider's AI SDK package has an image model: `ProviderDef.image`),
 * `searchGrounding` (where the provider has a server-side web search that answers a browser:
 * `ProviderDef.search`), `transcription` and `speech` (where its AI SDK package has the model and
 * its audio endpoint answers a browser: `ProviderDef.transcription` / `ProviderDef.speech`) and
 * `embeddings` (where its package has an embedding model and its endpoint answers a browser:
 * `ProviderDef.embeddings`, "Search by meaning") are live.
 */
export interface ProviderCapabilities {
  /** Chat with tool calls: the smart / medium / cheap tiers (`models/tiers.ts`). */
  chat: true
  /** Image generation (`generate_image`): true where `ProviderDef.image` is given. */
  imageGeneration: true | undefined
  /** Text to speech (read aloud with the provider's voice): true where `ProviderDef.speech` is given. */
  speech: true | undefined
  /**
   * Speech to text (dictation, voice messages): true where `ProviderDef.transcription` is given.
   */
  transcription: true | undefined
  /**
   * Embeddings for the local knowledge index ("Search by meaning"): true where
   * `ProviderDef.embeddings` is given.
   */
  embeddings: true | undefined
  /** A decision model (Gemini Decision, `decisionModelFromAiSdk`): arrives with the decisions phase. */
  decision: undefined
  /**
   * Web search (`web_search`): true where `ProviderDef.search` is given - the provider's own
   * server-side search, a separate call with the query only (`providers/search/`).
   */
  searchGrounding: true | undefined
}

export const CHAT_ONLY: ProviderCapabilities = {
  chat: true,
  imageGeneration: undefined,
  speech: undefined,
  transcription: undefined,
  embeddings: undefined,
  decision: undefined,
  searchGrounding: undefined,
}

/** Chat, and images made by a model of the provider's own. */
export const CHAT_AND_IMAGES: ProviderCapabilities = { ...CHAT_ONLY, imageGeneration: true }

/** A provider's capabilities with web search (its `ProviderDef.search`). */
export const withSearch = (capabilities: ProviderCapabilities): ProviderCapabilities => ({
  ...capabilities,
  searchGrounding: true,
})

/** A provider's capabilities with speech to text only (`ProviderDef.transcription`; no speech). */
export const withTranscription = (capabilities: ProviderCapabilities): ProviderCapabilities => ({
  ...capabilities,
  transcription: true,
})

/** A provider's capabilities with its speech-to-text and text-to-speech models (`ProviderDef`'s). */
export const withVoice = (capabilities: ProviderCapabilities): ProviderCapabilities => ({
  ...capabilities,
  speech: true,
  transcription: true,
})

/** A provider's capabilities with its embedding models (`ProviderDef.embeddings`). */
export const withEmbeddings = (capabilities: ProviderCapabilities): ProviderCapabilities => ({
  ...capabilities,
  embeddings: true,
})
