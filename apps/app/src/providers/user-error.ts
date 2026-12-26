import type { MessageKey } from '../i18n/en.ts'
import { PROVIDERS } from './registry.ts'
import { ProviderError, errorMessageKey, errorOfStatus, type ProviderErrorCode } from './errors.ts'
import { describeFailure, failedCallOf, failureWord, serverWords } from './unavailable.ts'
import { isOwnEndpoint, isProviderId, isServerProvider, type ProviderId } from './types.ts'
import { VoiceInputError } from './voice-error.ts'

/**
 * What a failed provider call may leave in the app: `[provider <id> <status> <code word>]` or
 * `[provider <id> no-answer]` - never the provider's own text, which can quote the key (Google's
 * can; OpenAI's 401 quotes a masked one) and would be shown, and SAVED with the chat. The one
 * exception is an endpoint of the person's OWN (their server, their gateway): a bare status says
 * nothing there (any program may be behind the address), so its message follows the marker,
 * ` [said "…"]`, with the key, the extra headers, the gateway's token and service token taken out
 * where the answer is read (`local.ts`' `withoutSecrets`).
 * `models/watch.ts` puts it in place of every provider error a model call throws.
 */
export const providerMarker = (provider: ProviderId, err: unknown): string => {
  // The app's own refusal of a recording (`voice-error.ts`): its reason word, no provider text.
  if (err instanceof VoiceInputError) return `[provider ${provider} voice ${err.reason}]`
  // The app's own refusal of a picture at another host than the person's server (`imageFetch`).
  if (err instanceof ProviderError && err.code === 'local-image-elsewhere')
    return `[provider ${provider} elsewhere]`
  const call = failedCallOf(err)
  if (!call) return `[provider ${provider} no-answer]`
  const marker = `[provider ${provider} ${describeFailure(err)}]`
  const said = isOwnEndpoint(provider) ? serverWords(call) : undefined
  return said ? `${marker} [said "${said}"]` : marker
}

/**
 * An image model's answer without an image: `[provider <id> no-image <reason word>]` (the
 * provider's own code word for why - Gemini's `finishReason` or `blockReason` - when it gave one).
 */
export const noImageMarker = (provider: ProviderId, reason: string | undefined): string =>
  reason && /^[\w.-]{1,64}$/.test(reason)
    ? `[provider ${provider} no-image ${reason}]`
    : `[provider ${provider} no-image]`

/** A reason word that means the provider's content policy refused the request. */
const POLICY_REASON = /SAFETY|PROHIBITED|BLOCK|RECITATION|SPII|content.?filter|moderation/i

export const MARKER =
  /\[provider ([a-z]+(?:-[a-z]+)*(?::[a-z0-9]{1,24})?) (?:(\d{3})(?: ([\w.-]+))?|no-answer|(elsewhere)|(no-image)(?: ([\w.-]+))?|voice (no-transcript|unreadable|too-long))\]/

/** What the person's server said, after its marker (`providerMarker`). */
const SAID = /\] \[said "(.*)"\]/

/**
 * Whether a text is a failed call's marker and nothing else: an answer the core once made of it,
 * kept in a chat, is said as the error it is.
 */
export const isMarkerOnly = (text: string): boolean =>
  new RegExp(`^(?:${MARKER.source}(?: \\[said ".*"\\])?\\s*)+$`).test(text.trim())

/**
 * A transcription on THIS device that failed (`device-models/adapters.ts`' `deviceMarker`): the
 * recording refused, the model not here, too slow, or not able to run.
 */
const DEVICE_MARKER = /\[device (too-long|unreadable|missing|timeout|failed)\]/

const DEVICE_KEYS = {
  'too-long': 'voice.tooLong',
  unreadable: 'voice.unreadable',
  missing: 'od.errMissing',
  timeout: 'od.errTimeout',
  failed: 'od.errFailed',
} as const satisfies Record<string, MessageKey>

/** A recording refused by the app's own speech-to-text step, in words (`voice-error.ts`). */
const VOICE_KEYS = {
  'no-transcript': 'voice.notTranscript',
  unreadable: 'voice.unreadable',
  'too-long': 'voice.tooLong',
} as const satisfies Record<string, MessageKey>

/**
 * What a provider's answer means, as a code: the provider's own reading of its status and code
 * word where the status alone does not say (`ProviderDef.explain`: Qwen's 400 `Arrearage` and
 * Kimi's 429 `exceeded_current_quota_error` are an empty balance, as DeepSeek's 402 is), else the status.
 */
export const codeOfAnswer = (
  provider: string,
  statusCode: number,
  word: string | undefined,
): ProviderErrorCode =>
  (isProviderId(provider) ? PROVIDERS[provider].explain?.(statusCode, word) : undefined) ??
  errorOfStatus(statusCode).code

/** Whether a failed model call is an empty balance: asking again only gets the same answer. */
export const isOutOfBalance = (provider: ProviderId, err: unknown): boolean => {
  const call = failedCallOf(err)
  return (
    call !== undefined &&
    codeOfAnswer(provider, call.statusCode, failureWord(call)) === 'no-balance'
  )
}

/**
 * The core's own sentence for attachments a model cannot take (`AttachmentsNotSupportedError`:
 * "The model "…" can't take images / PDF files / file attachments…"), which ends such a run.
 */
const CANNOT_TAKE = /can't take (images|PDF files|file attachments)/

/**
 * What the marker says, after it, when the provider refused the prompt for its length - read by
 * the core's own check (`contextOverflowOf`) on the provider's answer, here where it is still
 * there. The core turns it into its `ContextWindowExceededError` (it matches the core's words), so
 * the chat says "too long for this model" instead of a bare 400.
 */
export const CONTEXT_REFUSED = 'the prompt is too long for the context window'

/**
 * What the marker says, after it, when the provider refused the TOOLS or the structured output a
 * call carried (a server or a model without function calling): the chat says that, with the way
 * to "Through instructions".
 */
export const TOOLS_REFUSED = 'the provider refused tool calls or structured output'

/** A sentence of the catalog, with its parameters. */
export interface UserError {
  key: MessageKey
  params?: Record<string, string | number>
}

/**
 * What the chat knows of the run a failure ended, to name it in the sentence: the model that plans
 * and answers (the Smart role's, or the one model chosen), its window, the person's server it runs
 * on, and whether the chat had earlier turns. Never anything of the provider's answer.
 */
export interface RunErrorContext {
  /** The model, as the chat names it. */
  model?: string
  /** Its window when the app knows it (the listing's, or the person's - `knownWindow`). */
  window?: number
  /** Its window is the app's guess: a server whose listing and form name none. */
  windowAssumed?: boolean
  /** The person's server it runs on (its card's name), when it is one. */
  server?: string
  /** The chat had no earlier turn: what did not fit is the instructions and tools alone. */
  firstTurn?: boolean
  /** The estimated size of the instructions and tools every call carries. */
  overhead?: number
  /** The reader of the core's own failures (`run-error.ts`' `runFailure`). */
  failure?: (text: string, run: RunErrorContext) => UserError | undefined
}

/** A window as the chat says it: "32k", "4,096". */
export const windowWords = (tokens: number): string =>
  tokens >= 10_000 ? `${Math.round(tokens / 1000)}k` : tokens.toLocaleString('en-US')

/**
 * Any error of a key check or a run, as a translated sentence (the key form and the chat both
 * say errors through this): a ProviderError by its code; a run's error by the marker in its text
 * (a status, no answer, or an image answer with no image in it); attachments the model cannot take; anything else as "the answer could
 * not be finished". The provider's
 * own text is never part of it.
 */
export const toUserError = (err: unknown, run?: RunErrorContext): UserError => {
  if (err instanceof ProviderError)
    return { key: errorMessageKey(err.code), params: { status: err.status ?? 0, ...err.detail } }
  const text = typeof err === 'string' ? err : err instanceof Error ? err.message : ''
  // First: such a run's error also quotes the marker of the call that was refused.
  const refused = CANNOT_TAKE.exec(text)
  if (refused) return { key: refused[1] === 'images' ? 'att.noImages' : 'att.noFiles' }
  // The core's own failures and a refusal of the tools: before the marker, which such a text may
  // also carry (the call that was refused). The reader is handed in by the chat
  // (`run-error.ts`): this module is in the first script (the key form), the core is not.
  const failure = run?.failure?.(text, run)
  if (failure) return failure
  const device = DEVICE_MARKER.exec(text)
  if (device) return { key: DEVICE_KEYS[device[1] as keyof typeof DEVICE_KEYS] }
  const m = MARKER.exec(text)
  if (m) {
    if (m[2]) {
      const code = codeOfAnswer(m[1], Number(m[2]), m[3])
      // The person's own server: what it said, when it said it.
      const said = isOwnEndpoint(m[1]) ? SAID.exec(text)?.[1] : undefined
      if (said)
        return {
          key: 'err.serverSaid',
          params: {
            server: run?.server ?? (isProviderId(m[1]) ? PROVIDERS[m[1]].label : '—'),
            status: Number(m[2]),
            message: said,
          },
        }
      return { key: errorMessageKey(code), params: { status: Number(m[2]) } }
    }
    if (m[7]) return { key: VOICE_KEYS[m[7] as keyof typeof VOICE_KEYS] }
    // A picture at another host than the person's own server: not fetched.
    if (m[4]) return { key: 'err.localImageElsewhere' }
    // No picture in the answer: the provider's policy refused it, or the model made none.
    if (m[5]) {
      return m[6] && POLICY_REASON.test(m[6])
        ? { key: errorMessageKey('content-filter'), params: { status: 200 } }
        : { key: errorMessageKey('bad-response') }
    }
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    // The person's own server did not answer a run's call: said as that (not "the provider").
    if (!offline && isServerProvider(m[1])) return { key: 'err.localRun' }
    return { key: errorMessageKey(offline ? 'offline' : 'network') }
  }
  return { key: 'err.run' }
}
