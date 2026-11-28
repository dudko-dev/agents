import { PROVIDERS } from './registry.ts'
import type { ProviderId } from './types.ts'

/**
 * Whether a failed model call means "this model is not available to this key" - a model the
 * listing showed but the key cannot use (no access, no quota at all on its plan, gone) - as
 * opposed to an ordinary rate limit, a wrong key, an overloaded provider or a network failure.
 * Pure: it reads the AI SDK's `APICallError` (status and the raw response body) as each
 * provider documents its errors. A false "unavailable" would replace a model the key CAN use,
 * so every signal is specific; anything unclear is not unavailable.
 */

/** What a failed HTTP call left: its status and its body (parsed when it was JSON). */
export interface FailedCall {
  statusCode: number
  body: unknown
}

const asObject = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined

/**
 * The failed HTTP call inside an error: the error itself (an `APICallError`), or what it wraps
 * (`RetryError.lastError`, `cause`). Undefined for a call that never got an answer (network).
 */
export const failedCallOf = (err: unknown): FailedCall | undefined => {
  let e: unknown = err
  for (let depth = 0; e && depth < 5; depth++) {
    const o = asObject(e)
    if (!o) return undefined
    if (typeof o.statusCode === 'number') {
      let body: unknown = o.data
      if (typeof o.responseBody === 'string') {
        try {
          body = JSON.parse(o.responseBody)
        } catch {
          body = o.data ?? o.responseBody
        }
      }
      return { statusCode: o.statusCode, body }
    }
    e = o.lastError ?? o.cause
  }
  return undefined
}

/** True when the provider said the key cannot use this model (see the file comment). */
export const isModelUnavailable = (provider: ProviderId, err: unknown): boolean => {
  const call = failedCallOf(err)
  // No rule matches a 401 (a wrong key on every provider) or a call that got no answer.
  return call !== undefined && PROVIDERS[provider].isUnavailable(call)
}

/** The code word of a provider's error body (`error.status`, `.type` or `.code`): one word, never its message. */
export const failureWord = (call: FailedCall): string | undefined => {
  const error = asObject(asObject(call.body)?.error)
  return [error?.status, error?.type, error?.code].find(
    (w): w is string => typeof w === 'string' && /^[\w.-]{1,64}$/.test(w),
  )
}

/** A short, key-free description of the provider's answer (never its message: Google's can quote the key). */
export const describeFailure = (err: unknown): string => {
  const call = failedCallOf(err)
  if (!call) return 'no answer'
  const word = failureWord(call)
  return word ? `${call.statusCode} ${word}` : String(call.statusCode)
}
