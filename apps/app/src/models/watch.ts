import {
  APICallError,
  wrapLanguageModel,
  type LanguageModel,
  type LanguageModelMiddleware,
} from 'ai'
import type { ProviderId } from '../providers/types.ts'
import { describeFailure, isModelUnavailable } from '../providers/unavailable.ts'
import { providerMarker } from '../providers/user-error.ts'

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
        message: providerMarker(provider, err),
        url: err.url,
        requestBodyValues: {},
        ...(err.statusCode !== undefined ? { statusCode: err.statusCode } : {}),
        isRetryable: err.isRetryable,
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
