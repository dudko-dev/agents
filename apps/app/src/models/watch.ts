import {
  APICallError,
  wrapLanguageModel,
  type LanguageModel,
  type LanguageModelMiddleware,
} from 'ai'
import type { MediaImageModel } from '@dudko.dev/agent-web'
import type { ProviderId } from '../providers/types.ts'
import { describeFailure, isModelUnavailable } from '../providers/unavailable.ts'
import { isOutOfBalance, providerMarker } from '../providers/user-error.ts'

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
  constructor(provider: ProviderId, modelId: string, failure: string) {
    super(`The model ${modelId} is not available with this key [provider ${provider} ${failure}].`)
    this.provider = provider
    this.modelId = modelId
  }
}

type Model = Parameters<typeof wrapLanguageModel>[0]['model']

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

/** Whether a failed call reads like a refusal of attached input (never true without a 4xx above). */
export const refusedInput = (err: unknown): boolean =>
  APICallError.isInstance(err) &&
  REFUSED_STATUS.has(err.statusCode ?? 0) &&
  ABOUT_INPUT.test(`${err.message} ${err.responseBody ?? ''}`)

/**
 * The model, watched: a call that fails because the key cannot use the model is reported
 * (`onUnavailable`) and rethrown as `ModelUnavailableError`; every other outcome passes as it was.
 */
export const watchModel = (
  model: LanguageModel,
  provider: ProviderId,
  modelId: string,
  onUnavailable: (modelId: string) => void,
): LanguageModel => {
  const seen = (err: unknown): unknown => {
    if (isModelUnavailable(provider, err)) {
      onUnavailable(modelId)
      return new ModelUnavailableError(provider, modelId, describeFailure(err))
    }
    // Any other provider error: the same error for the SDK (its status and whether it may be
    // retried), with the provider's text replaced by the marker - the run's error, shown and saved
    // with the chat, never quotes the provider (`providers/user-error.ts`).
    if (APICallError.isInstance(err)) {
      return new APICallError({
        message: refusedInput(err)
          ? `${providerMarker(provider, err)} ${INPUT_REFUSED}`
          : providerMarker(provider, err),
        url: err.url,
        requestBodyValues: {},
        ...(err.statusCode !== undefined ? { statusCode: err.statusCode } : {}),
        // An empty balance is not asked again (Kimi says it with a 429, which the SDK would retry).
        isRetryable: err.isRetryable && !isOutOfBalance(provider, err),
      })
    }
    return err
  }
  const middleware: LanguageModelMiddleware = {
    specificationVersion: 'v4',
    wrapGenerate: async ({ doGenerate }) => {
      try {
        return await doGenerate()
      } catch (err) {
        throw seen(err)
      }
    },
    wrapStream: async ({ doStream }) => {
      try {
        return await doStream()
      } catch (err) {
        throw seen(err)
      }
    },
  }
  return wrapLanguageModel({ model: model as Model, middleware })
}

/**
 * An image the provider refused to make (no quota on this key, a blocked prompt, an error). The
 * message is for the chat model, which is told not to ask again; it carries the marker
 * (`providerMarker`) and never the provider's own text.
 */
export class ImageRefusedError extends Error {
  override readonly name = 'ImageRefusedError'
  readonly marker: string
  constructor(marker: string) {
    super(
      `The image provider did not make the image ${marker}. Do not call generate_image again in this task: tell the user the image could not be made.`,
    )
    this.marker = marker
  }
}

/**
 * The image model, watched: a call the provider refused is reported (`onRefused`, with the
 * marker the chat says in the UI language) and rethrown as `ImageRefusedError`. Nothing is
 * retried (the core sends one request per call) and no other model is picked: the person decides.
 */
export const watchImageModel = <M extends MediaImageModel>(
  model: M,
  provider: ProviderId,
  onRefused: (marker: string) => void,
): M => {
  const generate = model.doGenerate as (this: M, options: unknown) => PromiseLike<unknown>
  const doGenerate = async (options: unknown): Promise<unknown> => {
    try {
      return await generate.call(model, options)
    } catch (err) {
      // Stopped by the user: not a refusal.
      if ((err as Error)?.name === 'AbortError') throw err
      const marker = providerMarker(provider, err)
      onRefused(marker)
      throw new ImageRefusedError(marker)
    }
  }
  // The model as it is (its version, provider, id, limits), with the one method watched.
  return new Proxy(model, {
    get: (target, property) =>
      property === 'doGenerate' ? doGenerate : Reflect.get(target, property, target),
  })
}
