import { embedMany } from 'ai'
import { EMBEDDING_LIMITS } from '../knowledge/limits.ts'
import { EmbedError, type EmbedFailureKind, type Embedder } from '../knowledge/progress.ts'
import { PROVIDERS } from '../providers/registry.ts'
import { codeOfAnswer } from '../providers/user-error.ts'
import { failedCallOf, failureWord, type FailedCall } from '../providers/unavailable.ts'
import { isProviderId, type Credential, type ProviderId } from '../providers/types.ts'

/**
 * "Search by meaning": the page's ONE call that makes vectors - the texts the index handed out
 * (or a search's query) to the person's embedding model, with THAT provider's key, decrypted at
 * the call and not kept (never in React state, a log, an error or the worker), to THAT provider's
 * host (the model is built with `providerFetch`: no redirect). One request a call (the texts are
 * at most the provider's bound), no retry - a retry is a second charge; the service decides what
 * a quota answer waits for. A failure is a kind (`EmbedError`) - never the provider's text, which
 * can quote the key.
 */

export interface EmbedderDeps {
  /** Decrypt the provider's credential for this call (`state/vault.ts`'s `getCredential`). */
  credential: (provider: ProviderId) => Promise<Credential | undefined>
}

/** What a failed call means for Settings: the provider's reading first, then the status. */
export const embedFailureOf = (
  provider: ProviderId,
  call: FailedCall | undefined,
): EmbedFailureKind => {
  if (!call) return 'network'
  // A key refused as a key where the status does not say so (Google answers 400
  // `API_KEY_INVALID`): the provider's own reading, the one its web search uses.
  if (PROVIDERS[provider].search?.failure?.(call) === 'refused') return 'refused'
  const code = codeOfAnswer(provider, call.statusCode, failureWord(call))
  if (code === 'no-balance' || call.statusCode === 402) return 'no-balance'
  if (call.statusCode === 404 || PROVIDERS[provider].isUnavailable(call)) return 'not-offered'
  if (call.statusCode === 429) return 'quota'
  if (call.statusCode === 401 || call.statusCode === 403 || code === 'unauthorized')
    return 'refused'
  return 'failed'
}

export const embedderFor = (
  choice: { provider: string; modelId: string; key: string },
  deps: EmbedderDeps,
): Embedder | undefined => {
  if (!isProviderId(choice.provider)) return undefined
  const provider = choice.provider
  const def = PROVIDERS[provider].embeddings
  if (!def) return undefined
  const dimensions = def.dimensions(choice.modelId)
  return {
    key: choice.key,
    maxPerCall: Math.min(def.maxPerCall, EMBEDDING_LIMITS.perRequest),
    embed: async (texts, purpose, signal) => {
      let credential: Credential | undefined = await deps.credential(provider)
      if (!credential) throw new EmbedError('refused')
      let model
      try {
        model = await def.build(choice.modelId, credential)
      } catch {
        throw new EmbedError('refused')
      } finally {
        credential = undefined
      }
      try {
        const options = def.options?.(choice.modelId, purpose)
        const { embeddings, usage } = await embedMany({
          model,
          values: texts.slice(0, def.maxPerCall),
          ...(dimensions ? { dimensions } : {}),
          ...(options ? { providerOptions: options } : {}),
          maxRetries: 0,
          maxParallelCalls: 1,
          abortSignal: signal,
        })
        // A size was asked for (`dimensions`, part of the vectors' key): a vector of another
        // length is not of this key - the answer is unusable, never stored or sent for again.
        if (dimensions && embeddings.some((v) => v.length !== dimensions))
          throw new EmbedError('unusable')
        const tokens = usage?.tokens
        return {
          vectors: embeddings,
          ...(typeof tokens === 'number' && Number.isFinite(tokens) && tokens > 0
            ? { tokens }
            : {}),
        }
      } catch (err) {
        if (signal.aborted || err instanceof EmbedError) throw err
        throw new EmbedError(embedFailureOf(provider, failedCallOf(err)))
      }
    },
  }
}
