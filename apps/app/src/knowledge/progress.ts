/**
 * "Search by meaning" between the screens: a light module (no worker, no provider, no AI SDK) so
 * the app's first script and Settings can use it without the chat's chunk.
 *
 * - The CHOICE: which provider and model embed, `'off'`, or `'unknown'` - not known yet
 *   (`setSemanticChoice`, from `App`, by the settings: the provider and the model SAVED when it
 *   was turned on, never another). The page's index (`app.ts`) follows it; nothing is sent while
 *   it is off or unknown, and only off clears the vectors.
 * - The PROGRESS: what the index holds of the vectors and what the work is doing, for Settings.
 * - The CONTROLS: Stop / Resume / Try again from Settings, to the page's index.
 *
 * Nothing here holds a key or a text: the choice names a provider, a model and the version of the
 * credential (what the agent is keyed on - never the secret).
 */

/** The embedding model chosen: whose, which, and the credential's version. */
export interface SemanticChoice {
  provider: string
  modelId: string
  /** What the vectors are stored under (`embeddingKey`: provider, model, size asked). */
  key: string
  credentialVersion: number
}

/**
 * Why the work stopped (in Settings' words, `ks.semFail.*`). `unusable`: the model's answer came
 * back but its vectors could not be kept - another length than the one asked for or than the
 * vectors kept, or not numbers; sending the same parts again would give the same, so the work
 * stops instead (`embedLoop`).
 */
export type EmbedFailureKind =
  | 'refused'
  | 'quota'
  | 'no-balance'
  | 'not-offered'
  | 'network'
  | 'unusable'
  | 'failed'
  /** On this device (`device-models/`): its model is not here any more / could not run. */
  | 'device-missing'
  | 'device-failed'

export type SemanticState =
  /** Off: nothing is sent, no vector is kept. */
  | 'off'
  /** On, the index not started on this page yet (no chat opened). */
  | 'starting'
  /** Vectors are being made. */
  | 'building'
  /** Waiting a minute after the provider's quota answer, to try again. */
  | 'waiting'
  /** Every chunk of the index has its vector. */
  | 'done'
  /** The person stopped it (Stop): nothing more is sent until Resume or the next start. */
  | 'paused'
  /** A request failed: search by words works as before; Try again sends again. */
  | 'failed'
  /** `maxVectors` reached: the rest of the index is searched by words only. */
  | 'full'

export interface SemanticProgress {
  state: SemanticState
  /** Chunks with a vector, of the index's chunks. */
  embedded: number
  chunks: number
  /** All the index's characters and tokens, and those still to send (an estimate's base). */
  chars: number
  tokens: number
  pendingChars: number
  pendingTokens: number
  /** Tokens sent on this page (the provider's count where it gives one, else an estimate). */
  sentTokens: number
  /** Whether `sentTokens` is partly an estimate (Gemini reports no count for embeddings). */
  estimated: boolean
  failure?: EmbedFailureKind
  /** The last search could not embed its query: it answered by words alone. */
  queryFailed?: boolean
}

export const OFF_PROGRESS: SemanticProgress = {
  state: 'off',
  embedded: 0,
  chunks: 0,
  chars: 0,
  tokens: 0,
  pendingChars: 0,
  pendingTokens: 0,
  sentTokens: 0,
  estimated: false,
}

/** What the settings say: a choice, an explicit off, or not known yet (nothing done either way). */
export type SemanticSetting = SemanticChoice | 'off' | 'unknown'

let choice: SemanticSetting = 'unknown'
const choiceListeners = new Set<(c: SemanticSetting) => void>()
let progress: SemanticProgress = OFF_PROGRESS
/** The index's numbers while "Search by meaning" is off (for the estimate before it is on). */
let indexSize: IndexSize | undefined
const progressListeners = new Set<() => void>()

export interface IndexSize {
  chunks: number
  chars: number
  tokens: number
}

const same = (a: SemanticSetting, b: SemanticSetting) =>
  typeof a === 'string' || typeof b === 'string'
    ? a === b
    : a.key === b.key && a.credentialVersion === b.credentialVersion

/** The choice, by the settings. Listeners hear a change only. */
export const setSemanticChoice = (next: SemanticSetting): void => {
  if (same(choice, next)) return
  choice = typeof next === 'string' ? next : { ...next }
  for (const l of [...choiceListeners]) l(choice)
}

export const semanticChoice = (): SemanticSetting => choice

export const onSemanticChoice = (listener: (c: SemanticSetting) => void): (() => void) => {
  choiceListeners.add(listener)
  return () => choiceListeners.delete(listener)
}

export const publishProgress = (next: SemanticProgress): void => {
  progress = next
  if (next.state !== 'off')
    indexSize = { chunks: next.chunks, chars: next.chars, tokens: next.tokens }
  for (const l of [...progressListeners]) l()
}

/** The index's size as last seen (off: from its own status), for the estimate. */
export const publishIndexSize = (size: IndexSize): void => {
  indexSize = size
  for (const l of [...progressListeners]) l()
}

export const currentProgress = (): SemanticProgress => progress
export const currentIndexSize = (): IndexSize | undefined => indexSize

export const onProgress = (listener: () => void): (() => void) => {
  progressListeners.add(listener)
  return () => progressListeners.delete(listener)
}

interface Controls {
  pause(): void
  resume(): void
  retry(): void
}
let controls: Controls | undefined

/** The page's index registers what Settings' buttons do. */
export const registerSemanticControls = (c: Controls): void => {
  controls = c
}

export const pauseSemantic = (): void => controls?.pause()
export const resumeSemantic = (): void => controls?.resume()
export const retrySemantic = (): void => controls?.retry()

/** For the tests: everything as at load. */
export const resetSemanticForTests = (): void => {
  choice = 'unknown'
  choiceListeners.clear()
  progress = OFF_PROGRESS
  indexSize = undefined
  progressListeners.clear()
  controls = undefined
}

/** What makes the vectors: the page's call to the person's provider (`agent/embed.ts`). */
export interface Embedder {
  /** What the vectors are stored under (the choice's `key`). */
  key: string
  /** Texts one request may carry, as the provider takes them (the app sends at most its own bound). */
  maxPerCall?: number
  /**
   * A model on THIS device (`device-models/`): nothing is sent, nothing costs, no quota - the
   * per-minute bounds do not apply (the device's CPU is the bound: small batches in a worker).
   */
  local?: boolean
  embed(
    texts: string[],
    purpose: 'document' | 'query',
    signal: AbortSignal,
  ): Promise<{ vectors: number[][]; tokens?: number }>
}

/** A failed embedding call, by kind only - never the provider's text. */
export class EmbedError extends Error {
  readonly kind: EmbedFailureKind
  constructor(kind: EmbedFailureKind) {
    super(`embedding failed: ${kind}`)
    this.name = 'EmbedError'
    this.kind = kind
  }
}
