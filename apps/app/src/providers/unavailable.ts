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

/** True when the provider said the model is retired or does not exist (`ProviderDef.isGone`). */
export const isModelGone = (provider: ProviderId, err: unknown): boolean => {
  const call = failedCallOf(err)
  return call !== undefined && Boolean(PROVIDERS[provider].isGone?.(call))
}

/** True when the model waits for the person to do something first (`ProviderDef.isGated`). */
export const isModelGated = (provider: ProviderId, err: unknown): boolean => {
  const call = failedCallOf(err)
  return call !== undefined && Boolean(PROVIDERS[provider].isGated?.(call))
}

/** A code that says the model itself is not served any more. */
const RETIRED_CODE = /^model_(?:not_found|deprecated|decommissioned|retired)$/

/**
 * Whether a speech or speech-to-text call was refused because of its MODEL - retired, unknown, or
 * not this key's -, so that another listed model, or another voice, can take it: what
 * `isUnavailable` and `isGone` say, and an answer that names the model as the cause (its code, or
 * the `model` parameter). Never a wrong key, a rate limit or an overload; nothing is billed for
 * such an answer.
 */
export const isVoiceModelRefused = (provider: ProviderId, err: unknown): boolean => {
  if (isModelUnavailable(provider, err) || isModelGone(provider, err)) return true
  const call = failedCallOf(err)
  if (!call || ![400, 404, 410].includes(call.statusCode)) return false
  const error = asObject(asObject(call.body)?.error)
  return RETIRED_CODE.test(String(error?.code ?? '')) || error?.param === 'model'
}

/** The code word of a provider's error body (`error.status`, `.type` or `.code`): one word, never its message. */
export const failureWord = (call: FailedCall): string | undefined => {
  const error = asObject(asObject(call.body)?.error)
  return [error?.status, error?.type, error?.code].find(
    (w): w is string => typeof w === 'string' && /^[\w.-]{1,64}$/.test(w),
  )
}

/** How much of a server's own words is kept. */
const WORDS_LIMIT = 300

/**
 * What the person's OWN server said of a failed call, in one line: the message of its error body,
 * in the shapes OpenAI-compatible servers and gateways use (`error.message`, `error`, `message`,
 * `detail`, `errors[0].message`, a list of errors), or a short plain-text body. Undefined when it
 * said nothing readable (an HTML page, an empty body). The key and the server's extra headers are
 * already out of the body (`local.ts`' `withoutSecrets`).
 */
export const serverWords = (call: FailedCall): string | undefined => {
  const first = (v: unknown): unknown => (Array.isArray(v) ? v[0] : v)
  const body = first(call.body)
  const o = asObject(body)
  const said = o
    ? [o.error, o.errors, o.message, o.detail, o.msg].map((v) => {
        const one = first(v)
        const e = asObject(one)
        return e ? (e.message ?? e.msg ?? e.detail) : one
      })
    : [body]
  const text = said.find((w): w is string => typeof w === 'string' && w.trim() !== '')
  if (!text || /^\s*</.test(text)) return undefined
  // eslint-disable-next-line no-control-regex
  const line = text.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim()
  return line.length > WORDS_LIMIT ? `${line.slice(0, WORDS_LIMIT - 1).trimEnd()}…` : line
}

/** A short, key-free description of the provider's answer (never its message: Google's can quote the key). */
export const describeFailure = (err: unknown): string => {
  const call = failedCallOf(err)
  if (!call) return 'no answer'
  const word = failureWord(call)
  return word ? `${call.statusCode} ${word}` : String(call.statusCode)
}
