import {
  APICallError,
  extractReasoningMiddleware,
  wrapLanguageModel,
  type LanguageModel,
  type LanguageModelMiddleware,
} from 'ai'
import {
  contextOverflowOf,
  modelRunContextOf,
  type MediaImageModel,
  type MediaTranscriptionModel,
} from '@dudko.dev/agent-web'
import { isOwnEndpoint, type ProviderId } from '../providers/types.ts'
import {
  describeFailure,
  isModelGated,
  isModelGone,
  isModelUnavailable,
} from '../providers/unavailable.ts'
import {
  isOutOfBalance,
  noImageMarker,
  providerMarker,
  toUserError,
  CONTEXT_REFUSED,
  TOOLS_REFUSED,
} from '../providers/user-error.ts'

export { CONTEXT_REFUSED, TOOLS_REFUSED }

/**
 * A model call the provider answered "not available to this key". Thrown in place of the SDK's
 * error: it is not retried (the SDK retries only its own retryable errors - a 429 that means "no
 * quota at all" would only be asked again), and its message names the model and the provider's
 * status word, never the provider's text (which can quote the key).
 */
export class ModelUnavailableError extends Error {
  override readonly name = 'ModelUnavailableError'
  readonly provider: ProviderId
  readonly modelId: string
  /**
   * Auto leaves the model out from now on: the provider said it is retired or does not exist
   * (`ProviderDef.isGone`), or, of a model Auto picked, that it waits for the person
   * (`isGated`).
   */
  readonly gone: boolean
  /** A gated model's refusal as it is shown when no successor takes the call. */
  readonly otherwise: Error | undefined
  constructor(
    provider: ProviderId,
    modelId: string,
    failure: string,
    gone = false,
    otherwise?: Error,
  ) {
    super(`The model ${modelId} is not available with this key [provider ${provider} ${failure}].`)
    this.provider = provider
    this.modelId = modelId
    this.gone = gone
    this.otherwise = otherwise
  }
}

type Model = Parameters<typeof wrapLanguageModel>[0]['model']

/** Whether a call carried tools or asked for JSON (what a server without them may refuse). */
const carriesTools = (params: unknown): boolean => {
  const p = params as { tools?: unknown[]; responseFormat?: { type?: string } } | undefined
  return Boolean(p?.tools?.length) || p?.responseFormat?.type === 'json'
}

/**
 * The run a call belongs to, by the core's mark on the call's options (a helper's call: the run
 * that started the helper). A call made outside a run has none.
 */
const runOf = (options: unknown): string | undefined => modelRunContextOf(options)?.rootRunId

/**
 * What the marker says, after it, when the provider refused the request because of what was
 * attached (an image, a PDF, a file the model does not take). The provider's own text is still
 * gone - this is the app's sentence - and it is what lets the core end such a run with "this
 * model can't take images" (it looks for the word in the error of a run that has attachments).
 */
export const INPUT_REFUSED = 'the provider refused the image or file input'

// A request the provider calls malformed or unprocessable, whose answer talks about the input.
const REFUSED_STATUS = new Set([400, 415, 422])
const ABOUT_INPUT =
  /image|vision|multimodal|multi-modal|media.?type|mime.?type|\bpdf\b|document|inline_?data|file_?data|unsupported (file|content|part)/i

const SIZE_STATUS = new Set([400, 413, 422])
const ABOUT_TOOLS =
  /\btools?\b|tool_choice|function.?call|response_format|json_schema|json.?mode|structured/i

const answerText = (err: APICallError): string => `${err.message} ${err.responseBody ?? ''}`

/** Whether a failed call is the provider refusing the prompt for its length (the core's check). */
export const refusedForLength = (err: unknown): boolean =>
  APICallError.isInstance(err) &&
  SIZE_STATUS.has(err.statusCode ?? 0) &&
  contextOverflowOf(new Error(answerText(err)), undefined) !== undefined

/** Whether a failed call that carried tools or a JSON format was refused for them. */
export const refusedTools = (err: unknown, carried: boolean): boolean =>
  carried &&
  APICallError.isInstance(err) &&
  REFUSED_STATUS.has(err.statusCode ?? 0) &&
  ABOUT_TOOLS.test(answerText(err))

/** Whether a failed call reads like a refusal of attached input (never true without a 4xx above). */
export const refusedInput = (err: unknown): boolean =>
  APICallError.isInstance(err) &&
  REFUSED_STATUS.has(err.statusCode ?? 0) &&
  ABOUT_INPUT.test(`${err.message} ${err.responseBody ?? ''}`)

/**
 * Why a provider refused a call in a way no retry and no other step fixes: the account's balance
 * is used up, or the key was not accepted (401 / 403). The run's role on that provider is said
 * in the chat (`agent/use-unavailable.ts`), whatever the run did next.
 */
export type ModelRefusal = 'no-balance' | 'refused'

export const refusalOf = (provider: ProviderId, err: unknown): ModelRefusal | undefined => {
  if (!APICallError.isInstance(err)) return undefined
  if (isOutOfBalance(provider, err)) return 'no-balance'
  return err.statusCode === 401 || err.statusCode === 403 ? 'refused' : undefined
}

/**
 * The model, watched: a call that fails because the key cannot use the model is reported
 * (`onUnavailable`, with whether the model is gone for good) and rethrown as
 * `ModelUnavailableError`; a refusal of the balance or the key
 * is reported (`onRefused`) and goes on as every other provider error; every other outcome
 * passes as it was. Each report names the run that made the call (`runId`, undefined outside a
 * run): one model serves every run. `auto`: a model Auto picked, with a successor to ask for
 * (`withSuccessor`) - one that waits for the person (`ProviderDef.isGated`) is then left like a
 * gone one.
 */
export const watchModel = (
  model: LanguageModel,
  provider: ProviderId,
  modelId: string,
  onUnavailable: (modelId: string, gone: boolean, runId?: string) => void,
  onRefused?: (refusal: ModelRefusal, runId?: string) => void,
  auto = false,
): LanguageModel => {
  // Any other provider error: the same error for the SDK (its status and whether it may be
  // retried), with the provider's text replaced by the marker - the run's error, shown and saved
  // with the chat, never quotes the provider (`providers/user-error.ts`).
  const marked = (err: APICallError, carried: boolean): APICallError => {
    const marker = providerMarker(provider, err)
    return new APICallError({
      message: refusedForLength(err)
        ? `${marker} ${CONTEXT_REFUSED}`
        : refusedInput(err)
          ? `${marker} ${INPUT_REFUSED}`
          : refusedTools(err, carried)
            ? `${marker} ${TOOLS_REFUSED}`
            : marker,
      url: err.url,
      requestBodyValues: {},
      ...(err.statusCode !== undefined ? { statusCode: err.statusCode } : {}),
      // An empty balance is not asked again (Kimi says it with a 429, which the SDK would retry).
      isRetryable: err.isRetryable && !isOutOfBalance(provider, err),
    })
  }
  const seen = (err: unknown, params: unknown): unknown => {
    const carried = carriesTools(params)
    const gated = auto && APICallError.isInstance(err) && isModelGated(provider, err)
    if (gated || isModelUnavailable(provider, err)) {
      const gone = gated || isModelGone(provider, err)
      onUnavailable(modelId, gone, runOf(params))
      return new ModelUnavailableError(
        provider,
        modelId,
        describeFailure(err),
        gone,
        gated ? marked(err as APICallError, carried) : undefined,
      )
    }
    const refusal = refusalOf(provider, err)
    if (refusal) onRefused?.(refusal, runOf(params))
    return APICallError.isInstance(err) ? marked(err, carried) : err
  }
  const middleware: LanguageModelMiddleware = {
    specificationVersion: 'v4',
    wrapGenerate: async ({ doGenerate, params }) => {
      try {
        return await doGenerate()
      } catch (err) {
        throw seen(err, params)
      }
    },
    wrapStream: async ({ doStream, params }) => {
      try {
        return await doStream()
      } catch (err) {
        throw seen(err, params)
      }
    },
  }
  const wrapped = wrapLanguageModel({
    model: model as Model,
    middleware: inlineReasoning(provider) ? [middleware, thinkTags()] : middleware,
  })
  // What the core reads of the model object itself: a WebLLM model's `config` - the window it is
  // loaded with (`webLLMContextWindow`). The wrapper has none, and the core would assume 4,096.
  const config = (model as { config?: unknown }).config
  return config === undefined ? wrapped : Object.assign(wrapped, { config })
}

/**
 * A model Auto picked, with a successor: when its provider says it is gone or gated
 * (`watchModel`'s `ModelUnavailableError.gone`), the call - and every later one of this model -
 * goes to the model `next` gives, so the run goes on. With none (`next` gives undefined), the
 * failure stands - a gated model's in the provider's words. Any other failure passes as it was.
 * `next` is asked once for every run; `none` hears of each call left without a successor, with
 * the run that made it.
 */
export const withSuccessor = (
  model: LanguageModel,
  next: (failed: ModelUnavailableError) => Promise<LanguageModel | undefined>,
  none?: (failed: ModelUnavailableError, runId: string | undefined) => void,
): LanguageModel => {
  // What `wrapLanguageModel` gives: the model as the SDK calls it.
  type Wrapped = ReturnType<typeof wrapLanguageModel>
  let asked: Promise<Wrapped | undefined> | undefined
  let successor: Wrapped | undefined
  const after = async (err: unknown, params: unknown): Promise<Wrapped> => {
    if (!(err instanceof ModelUnavailableError) || !err.gone) throw err
    // Asked once: calls that failed together share the answer.
    asked ??= next(err).then(
      (m) => m as Wrapped | undefined,
      () => undefined,
    )
    successor = await asked
    if (!successor) {
      none?.(err, runOf(params))
      throw err.otherwise ?? err
    }
    return successor
  }
  const middleware: LanguageModelMiddleware = {
    specificationVersion: 'v4',
    wrapGenerate: async ({ doGenerate, params }) => {
      if (successor) return successor.doGenerate(params)
      try {
        return await doGenerate()
      } catch (err) {
        return (await after(err, params)).doGenerate(params)
      }
    },
    wrapStream: async ({ doStream, params }) => {
      if (successor) return successor.doStream(params)
      try {
        return await doStream()
      } catch (err) {
        return (await after(err, params)).doStream(params)
      }
    },
  }
  return wrapLanguageModel({ model: model as Model, middleware })
}

/**
 * Models whose reasoning comes inline in their text: a model on this device (Qwen3, Qwen3.5,
 * DeepSeek-R1 distills write `<think>…</think>`), the person's own servers (llama.cpp, LM
 * Studio, vLLM pass the tags through unless told to split them) and their gateway (open models on
 * Workers AI). Their thoughts become reasoning
 * - the thoughts the chat shows where they are shown, never the answer - and a block cut off before
 * its end (the output cap) stays reasoning to the end (the AI SDK's middleware; the core strips
 * what is left of one from a non-streamed answer too). A cloud provider sends reasoning apart.
 */
export const inlineReasoning = (provider: ProviderId): boolean =>
  provider === 'webllm' || isOwnEndpoint(provider)

/** `<think>` blocks as reasoning (the AI SDK's `extractReasoningMiddleware`). */
export const thinkTags = (): LanguageModelMiddleware =>
  extractReasoningMiddleware({ tagName: 'think' }) as LanguageModelMiddleware

/**
 * Why an image was not made, in a STABLE form for the chat model (which explains it to the user
 * in their language and decides what to do next): `refused: content policy (PROHIBITED_CONTENT)`,
 * `no quota`, `no image returned`, `not allowed`, `no answer`, `error`. Read from the marker the
 * same way the chat's own notice is (`toUserError`), so the two never disagree. A reason CODE of
 * the provider (one word) may be in it; the provider's own text never is.
 */
export const imageRefusalReason = (marker: string): string => {
  const code = /no-image ([\w.-]+)\]/.exec(marker)?.[1]
  switch (toUserError(marker).key) {
    case 'err.contentFilter':
      return code ? `refused: content policy (${code})` : 'refused: content policy'
    case 'err.rateLimited':
    case 'err.noBalance':
      return 'no quota'
    case 'err.unauthorized':
    case 'err.forbidden':
      return 'not allowed'
    case 'err.badResponse':
      return 'no image returned'
    case 'err.network':
    case 'err.offline':
      return 'no answer'
    default:
      return 'error'
  }
}

/** Whether a refusal is the provider's content policy: the one failure a reworded prompt can get past. */
export const isPolicyRefusal = (marker: string): boolean =>
  toUserError(marker).key === 'err.contentFilter'

const DRAW_INSTEAD =
  'Tell the user in one sentence why a generated picture could not be made; then, unless they asked for a photo or a generated image only, draw the picture yourself as an SVG file in /media, as your instructions say.'

/**
 * An image the provider refused to make (no quota on this key, a blocked prompt, an error). The
 * message is for the chat model: the reason in a stable form, whether one reworded attempt is
 * worth making (a content-policy refusal only) and what to do instead; it carries the marker
 * (`providerMarker`) and never the provider's own text.
 */
export class ImageRefusedError extends Error {
  override readonly name = 'ImageRefusedError'
  readonly marker: string
  constructor(marker: string) {
    const reason = imageRefusalReason(marker)
    super(
      isPolicyRefusal(marker)
        ? `generate_image failed - ${reason} ${marker}. Content filters often refuse a name, not the picture: you may call generate_image ONCE more in this task, with the prompt reworded to describe the subject without names of real people, brands or franchise characters and without violent wording - and tell the user that you reworded it and the prompt you used. If this already was the reworded attempt, do not call generate_image again. ${DRAW_INSTEAD}`
        : `generate_image failed - ${reason} ${marker}. Do not call generate_image again in this task: asking again gets the same answer. ${DRAW_INSTEAD}`,
    )
    this.marker = marker
  }
}

const record = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined

/** An image model's answer that carries no image at all. */
const isEmptyImageResult = (result: unknown): boolean => {
  const images = record(result)?.images
  return Array.isArray(images) && images.length === 0
}

/**
 * Why an answer has no image, as the provider's own code word (Gemini: the prompt's
 * `blockReason`, else the candidate's `finishReason` - `IMAGE_SAFETY`, `PROHIBITED_CONTENT`,
 * `NO_IMAGE`...), else undefined. `noImageMarker` lets only a single word into the marker.
 */
const noImageReason = (result: unknown): string | undefined => {
  const metadata = record(record(result)?.providerMetadata)
  for (const entry of Object.values(metadata ?? {})) {
    const m = record(entry)
    const reason = [record(m?.promptFeedback)?.blockReason, m?.finishReason].find(
      (w): w is string => typeof w === 'string',
    )
    if (reason) return reason
  }
  return undefined
}

/**
 * The image model, watched: a call the provider refused is reported (`onRefused`, with the
 * marker the chat says in the UI language and the run that made the call) and rethrown as `ImageRefusedError`; so is an answer
 * that came back without a picture (`[provider <id> no-image <reason>]`). Nothing is
 * retried (the core sends one request per call) and no other model is picked: the person decides.
 */
export const watchImageModel = <M extends MediaImageModel>(
  model: M,
  provider: ProviderId,
  onRefused: (marker: string, runId?: string) => void,
): M => {
  const generate = model.doGenerate as (this: M, options: unknown) => PromiseLike<unknown>
  const doGenerate = async (options: unknown): Promise<unknown> => {
    let result: unknown
    try {
      result = await generate.call(model, options)
    } catch (err) {
      // Stopped by the user: not a refusal.
      if ((err as Error)?.name === 'AbortError') throw err
      const marker = providerMarker(provider, err)
      onRefused(marker, runOf(options))
      throw new ImageRefusedError(marker)
    }
    // An answer with no picture in it (a prompt the provider's policy refused, or a model that
    // answered in words): the AI SDK would throw a bare "No image generated" AFTER this call,
    // where nothing here sees it - so it is a refusal here, with the provider's reason word.
    if (isEmptyImageResult(result)) {
      const marker = noImageMarker(provider, noImageReason(result))
      onRefused(marker, runOf(options))
      throw new ImageRefusedError(marker)
    }
    return result
  }
  // The model as it is (its version, provider, id, limits), with the one method watched.
  return new Proxy(model, {
    get: (target, property) =>
      property === 'doGenerate' ? doGenerate : Reflect.get(target, property, target),
  })
}

/**
 * A speech-to-text model given to the core (voice messages: `media.transcriptionModel`), watched
 * like a chat model: a failed call throws the call's marker in place of the provider's text (which
 * can quote the key) - the run then ends with that error, and the chat says it in the catalog's
 * words (`toUserError`). A stop is passed on as it is.
 */
export const watchTranscriptionModel = <M extends MediaTranscriptionModel>(
  model: M,
  provider: ProviderId,
): M => {
  const generate = model.doGenerate as (this: M, options: unknown) => PromiseLike<unknown>
  const doGenerate = async (options: unknown): Promise<unknown> => {
    try {
      return await generate.call(model, options)
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err
      throw new Error(`speech to text failed ${providerMarker(provider, err)}`)
    }
  }
  return new Proxy(model, {
    get: (target, property) =>
      property === 'doGenerate' ? doGenerate : Reflect.get(target, property, target),
  })
}
