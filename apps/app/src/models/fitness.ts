import { PROVIDERS } from '../providers/registry.ts'
import { isOnDeviceProvider, type ModelInfo, type ProviderId } from '../providers/types.ts'

/**
 * Which models the CHAT lists offer (the composer's menu, the roles in Settings → Models, Auto's
 * pool): only the ones that can run the agent. A model is left out - and shown, with the reason,
 * only under "Show all models" - when the app KNOWS it cannot:
 *
 * - `not-chat`: it is no chat model. Its listing says so (an image, speech or embedding model, a
 *   listing's `type` or output modalities), the provider's own rule says so (`ProviderDef.isChat`),
 *   or its id names a kind of model that never chats (`NON_CHAT_ID`: embedders, rerankers, speech,
 *   pictures, classifiers - names of a task, not guesses about quality).
 * - `no-tools`: its listing says it takes no tools (OpenRouter-style `supported_parameters` without
 *   `tools`, or a cloud listing's own flag).
 * - `too-small`: its id names a size under `AGENT_FLOOR_B` billion parameters (`1b`, `0.5b`,
 *   `270m`). The floor is the repository's MEASURED one: the Node agent's live-model test runs the
 *   whole loop on a real model, and 3B is the smallest that drove the tool there - a 1.5B answered
 *   from imagination and called it in 0 of 3 runs (`packages/agent/CLAUDE.md`, "CI quirks").
 *
 * A model the listing and its id say nothing about stays: nothing is hidden on a guess. A model
 * the person chose stays choosable whatever this says (`choosableModels`), with the reason shown.
 * "Chat on this device" is not filtered: its models were downloaded by the person, one by one,
 * from a screen that says what each can do.
 */
export type UnfitReason = 'not-chat' | 'no-tools' | 'too-small'

/** The smallest model that runs the agent, in billions of parameters (measured: see above). */
export const AGENT_FLOOR_B = 3

/**
 * Ids of models that are no chat model, by the task they name: text embedders and rerankers,
 * speech (to text and from it), pictures, moderation and safety classifiers, and the classic task
 * models of hosted catalogues (classification, translation, summarisation, turn detection).
 */
export const NON_CHAT_ID =
  /embed|rerank|\bbge-|\be5-|minilm|whisper|\btts\b|-tts|tts-|\bstt\b|speech|transcri|melotts|deepgram\/|\baura-|\bnova-\d|image|\bflux|sdxl|stable-diffusion|dreamshaper|\bdall-e|moderation|\bguard\b|-guard|guard-|resnet|distilbert|\bbart-large|m2m100|smart-turn|\bclip\b/i

/**
 * The size an id names, in billions of parameters: the largest `<n>b` / `<n>m` that stands on its
 * own (`gemma-3-1b-it` 1, `qwen2.5:0.5b` 0.5, `gemma-3-270m` 0.27, `qwen3-30b-a3b` 30); undefined
 * when it names none. A size after a letter (`e2b`, `a3b`, `8x7b`) is not one: it is an effective,
 * active or per-expert size, not the model's.
 */
export const parameterSizeOf = (id: string): number | undefined => {
  const name = id.split('/').pop() ?? id
  let size: number | undefined
  for (const m of name.matchAll(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)([bm])(?![a-z0-9])/gi)) {
    const n = Number(m[1]) / (m[2].toLowerCase() === 'm' ? 1000 : 1)
    if (Number.isFinite(n) && n > 0) size = Math.max(size ?? 0, n)
  }
  return size
}

/** Why a model cannot run the agent, as the app knows it; undefined: it can (or nothing says not). */
export const unfitReason = (provider: ProviderId, model: ModelInfo): UnfitReason | undefined => {
  if (isOnDeviceProvider(provider)) return undefined
  if (model.image || model.speech || model.embedding || model.listedNonChat) return 'not-chat'
  if (NON_CHAT_ID.test(model.id)) return 'not-chat'
  if (model.listedNoTools) return 'no-tools'
  if (!PROVIDERS[provider].isChat(model)) return model.tools ? 'not-chat' : 'no-tools'
  const size = parameterSizeOf(model.id)
  if (size !== undefined && size < AGENT_FLOOR_B) return 'too-small'
  return undefined
}

/** The chat lists: the models that can run the agent. */
export const agentModels = (provider: ProviderId, models: readonly ModelInfo[]): ModelInfo[] =>
  models.filter((m) => unfitReason(provider, m) === undefined)

/**
 * Whether a person may still choose a hidden model for a chat role: one too small for the agent,
 * or one whose listing says it takes no tools (it may still run through instructions) - never a
 * model that is no chat model at all (pictures, speech, embeddings, a classifier: those are their
 * own lists' - Settings → Images, Voice, Search by meaning).
 */
export const choosable = (provider: ProviderId, model: ModelInfo): boolean => {
  const reason = unfitReason(provider, model)
  return (
    reason === undefined ||
    reason === 'too-small' ||
    (reason === 'no-tools' && Boolean(model.listedNoTools))
  )
}

/** What "Show all models" adds: the hidden models a person may still choose, each with why. */
export const hiddenModels = (
  provider: ProviderId,
  models: readonly ModelInfo[],
): { model: ModelInfo; reason: UnfitReason }[] =>
  models.flatMap((model) => {
    const reason = unfitReason(provider, model)
    return reason && choosable(provider, model) ? [{ model, reason }] : []
  })

/** The models a choice of the person's may name: those that run the agent and the choosable hidden ones. */
export const choosableModels = (provider: ProviderId, models: readonly ModelInfo[]): ModelInfo[] =>
  models.filter((m) => choosable(provider, m))

/** A row of a chat list: a model, and why it cannot run the agent when it is one of the hidden. */
export interface ListedModel {
  model: ModelInfo
  reason?: UnfitReason
}

/**
 * A provider's chat list: the models that run the agent; with "Show all models" the hidden ones
 * too, each with why. A model the person chose (`keep`) is always there, with its reason - never
 * swapped for another without a word.
 */
export const chatList = (
  provider: ProviderId,
  models: readonly ModelInfo[],
  opts: { showAll: boolean; keep?: readonly string[] },
): ListedModel[] =>
  choosableModels(provider, models).flatMap((model): ListedModel[] => {
    const reason = unfitReason(provider, model)
    if (!reason) return [{ model }]
    return opts.showAll || opts.keep?.includes(model.id) ? [{ model, reason }] : []
  })

/** The catalog's words for a reason. */
export const UNFIT_TEXT = {
  'not-chat': 'models.whyNotChat',
  'no-tools': 'models.whyNoTools',
  'too-small': 'models.whyTooSmall',
} as const satisfies Record<UnfitReason, string>
