/**
 * Which run a call the agent makes belongs to, for the host: its own model middleware, its image,
 * speech, transcription or decision model, its search engine. One model object may serve every run
 * and several calls at once, so the answer travels with each CALL's options - under a symbol, which
 * no provider reads and no serialiser writes (`JSON.stringify`, `structuredClone`): nothing of it
 * is ever part of a request.
 */
import { gateway, wrapLanguageModel, type LanguageModel } from 'ai'

/** The run a call belongs to (`modelRunContextOf`). */
export interface ModelRunContext {
  /** The run that made the call: a helper's (a subagent's, a graph node's) own id for its calls. */
  runId: string
  /**
   * The run the HOST started that the call belongs to: `runId`, unless a helper made the call -
   * then the run that started the helper (for a helper of a helper, the first one).
   */
  rootRunId: string
  /** The session (chat) of the run the host started. */
  sessionId: string
}

// `Symbol.for`: a host's copy of this file (a worker's bundle, ESM next to CJS) reads the mark
// another copy set.
const MODEL_RUN = Symbol.for('@dudko.dev/agent:model-run')

/**
 * The run of the call these options are of; undefined for a call made outside a run. Read it from
 * the call options of a model (a language model middleware's `params`, the options of an image,
 * speech or transcription model's `doGenerate`, of a decision model's `decide`) and from what web
 * search calls for a run (the `engine`'s options, the `init` of the provider's `fetch`).
 */
export const modelRunContextOf = (options: unknown): ModelRunContext | undefined =>
  (options as { [MODEL_RUN]?: ModelRunContext } | null | undefined)?.[MODEL_RUN]

/** `options` marked with the run: a copy, or `options` itself outside a run. */
export const withModelRun = <T extends object>(options: T, run: ModelRunContext | undefined): T =>
  run ? { ...options, [MODEL_RUN]: run } : options

/**
 * A language model for calls of one run: every call of it - a retry too - carries the run, and a
 * middleware of the host's around the model reads it. A model named by id is resolved as the AI
 * SDK resolves it (its default provider).
 */
export const runLanguageModel = (
  model: LanguageModel,
  run: ModelRunContext | undefined,
): LanguageModel => {
  if (!run) return model
  const object =
    typeof model === 'string'
      ? (globalThis.AI_SDK_DEFAULT_PROVIDER ?? gateway).languageModel(model)
      : model
  // Not a model the SDK runs: left as it is, for the call to say so.
  if (!['v2', 'v3', 'v4'].includes(object.specificationVersion)) return model
  return wrapLanguageModel({
    model: object,
    middleware: {
      specificationVersion: 'v4',
      transformParams: async ({ params }) => withModelRun(params, run),
    },
  })
}

// The model as it is (its version, provider, id, limits), with the one method's options marked.
const markedCalls = <M extends object>(
  model: M,
  method: string,
  mark: (args: unknown[]) => unknown[],
): M => {
  const call = (...args: unknown[]): unknown =>
    (Reflect.get(model, method) as (...a: unknown[]) => unknown).apply(model, mark(args))
  // Over a copy of its own properties, not over the model: a frozen model's method may not be
  // answered with another one. Everything is still read from the model itself.
  const own = Object.getOwnPropertyDescriptors(model) as Record<PropertyKey, PropertyDescriptor>
  for (const key of Reflect.ownKeys(own)) own[key as string]!.configurable = true
  return new Proxy(Object.create(Object.getPrototypeOf(model), own) as M, {
    get: (_, property) =>
      property === method ? call : (Reflect.get(model, property, model) as unknown),
  })
}

/** An image, speech or transcription model for calls of one run: `doGenerate`'s options marked. */
export const runMediaModel = <M extends object>(model: M, run: ModelRunContext | undefined): M =>
  run
    ? markedCalls(model, 'doGenerate', ([options]) => [withModelRun(options as object, run)])
    : model

/** An AI SDK decision model for a question of one run: `doDecide`'s options marked. */
export const runSdkDecisionModel = <M>(model: M, run: ModelRunContext | undefined): M =>
  run && typeof model === 'object' && model !== null
    ? markedCalls(model, 'doDecide', ([options]) => [withModelRun(options as object, run)])
    : model

/** A decision model for questions of one run: `decide`'s options marked. */
export const runDecisionModel = <M extends object>(
  model: M,
  run: ModelRunContext | undefined,
): M =>
  run
    ? markedCalls(model, 'decide', ([question, options]) => [
        question,
        withModelRun(options as object, run),
      ])
    : model
