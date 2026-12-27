import './common.ts'
import { z } from 'zod'
import { FAMILY_DATA } from '../../models/families.ts'
import { ProviderError } from '../errors.ts'
import { requestJson, type Fetch } from '../http.ts'
import {
  LOCAL_IMAGE_ID,
  LOCAL_SPEECH_ID,
  localAuthHeaders,
  localBaseUrlOf,
  localFactsOf,
  unreachableError,
} from '../local.ts'
import type { Credential, Listing, ModelInfo, ServerProviderId } from '../types.ts'
import { id, name, tokens } from './common.ts'

/**
 * `GET {base}/models` of the person's own OpenAI-compatible server. The four servers the help
 * names answer it in OpenAI's shape (`{ object: 'list', data: [{ id, … }] }`) with variants this
 * tolerates (read from their docs and sources, 2026-11-30):
 * - vLLM: `data[].max_model_len` - the window the server runs the model with.
 * - llama.cpp's `llama-server`: `data[].meta`, `null` while the model loads (`n_ctx_train`: the
 *   window the model was TRAINED with, not the one the server was started with - not used; its
 *   README documents no other window there), and a second list `models[]` (`name` / `model`)
 *   beside `data` (seen in its sources, not in its README).
 * - LM Studio, Ollama: ids only (Ollama's `GET /v1/models`; its native `/api/tags` is not read).
 * - Others: a bare array of models, `models[]` alone, a window as `context_length`,
 *   `context_window` or `max_context_length` (OpenRouter-style and LM Studio's native API names;
 *   not checked against a server of the four).
 * A model that does not fit is left out; a page with no list at all is `bad-response`.
 */
const Window = tokens.optional()
export const ListedModel = z.object({
  id: id.optional(),
  name: name.optional(),
  model: id.optional(),
  created: z.number().int().nonnegative().optional(),
  max_model_len: Window,
  context_length: Window,
  context_window: Window,
  max_context_length: Window,
  // What some listings say a model can do (OpenRouter-style gateways, LM Studio's native API).
  supported_parameters: z.array(z.string().max(64)).max(200).optional().catch(undefined),
  architecture: z
    .object({ output_modalities: z.array(z.string().max(32)).max(20).optional() })
    .optional()
    .catch(undefined),
  type: z.string().max(32).optional().catch(undefined),
})
export type RawModel = z.infer<typeof ListedModel>

/** At most this many models are kept (a server that lists more is not a person's own). */
export const MAX_LOCAL_MODELS = 5000

export const itemsOf = (body: unknown): unknown[] => {
  if (Array.isArray(body)) return body
  if (body && typeof body === 'object') {
    const o = body as Record<string, unknown>
    if (Array.isArray(o.data)) return o.data
    if (Array.isArray(o.models)) return o.models
  }
  throw new ProviderError('bad-response')
}

/** A listing's own word that the model takes no tools (`supported_parameters` without `tools`). */
export const saysNoTools = (m: RawModel): boolean =>
  m.supported_parameters !== undefined &&
  m.supported_parameters.length > 0 &&
  !m.supported_parameters.includes('tools')

/** A listing's own word that the model does not chat: a `type` of embeddings, or no text out. */
export const saysNonChat = (m: RawModel): boolean =>
  /^(embeddings?|rerank|tts|stt|asr|image|audio)$/i.test(m.type ?? '') ||
  (m.architecture?.output_modalities !== undefined &&
    m.architecture.output_modalities.length > 0 &&
    !m.architecture.output_modalities.includes('text'))

export const windowOf = (m: RawModel): number | undefined =>
  m.max_model_len ?? m.context_length ?? m.context_window ?? m.max_context_length ?? undefined

/**
 * The models of a listing, with what the person said of them (`localFactsOf`): whether tool calls
 * are native (`tools`), whether they read pictures (`vision`), and the window - the person's, else
 * the listing's, else the conservative default. The model that makes pictures (`image`, never a
 * chat model): the one the person named in the form - added when the listing does not name it
 * (a bridge may list nothing of the sort) - else every model whose id names an image model
 * (`LOCAL_IMAGE_ID`); `imageEdits` on it when the person said the server takes reference pictures.
 * The model that reads aloud (`speech`, never a chat model) likewise: named (`speechModel`), else
 * by its id (`LOCAL_SPEECH_ID`).
 */
export const parseLocalModels = (body: unknown, credential: Credential = {}): ModelInfo[] => {
  const facts = localFactsOf(credential)
  const seen = new Set<string>()
  const out: ModelInfo[] = []
  const isImage = (modelId: string): boolean =>
    facts.imageModel ? modelId === facts.imageModel : LOCAL_IMAGE_ID.test(modelId)
  const isSpeech = (modelId: string): boolean =>
    facts.speechModel ? modelId === facts.speechModel : LOCAL_SPEECH_ID.test(modelId)
  const imageFacts: Pick<ModelInfo, 'image' | 'imageEdits'> = facts.imageEdits
    ? { image: true, imageEdits: true }
    : { image: true }
  for (const raw of itemsOf(body)) {
    const one = ListedModel.safeParse(raw)
    if (!one.success) continue
    const m = one.data
    const modelId = m.id ?? m.model ?? m.name
    if (!modelId || seen.has(modelId)) continue
    seen.add(modelId)
    const listed = windowOf(m)
    out.push({
      id: modelId,
      label: m.name && m.name !== modelId && !m.id ? m.name : modelId,
      contextWindow: facts.window ?? listed ?? facts.defaultWindow,
      ...(facts.window === undefined && listed === undefined
        ? { windowAssumed: true as const }
        : {}),
      ...(saysNoTools(m) ? { listedNoTools: true as const } : {}),
      ...(saysNonChat(m) ? { listedNonChat: true as const } : {}),
      ...(m.created ? { created: m.created * 1000 } : {}),
      tools: facts.tools,
      vision: facts.vision,
      ...(isImage(modelId) ? imageFacts : isSpeech(modelId) ? ({ speech: true } as const) : {}),
      ...(modelId === facts.imageModel || modelId === facts.speechModel
        ? { named: true as const }
        : {}),
    })
    if (out.length >= MAX_LOCAL_MODELS) break
  }
  if (facts.imageModel && !seen.has(facts.imageModel)) {
    seen.add(facts.imageModel)
    out.push({
      id: facts.imageModel,
      label: facts.imageModel,
      tools: false,
      named: true,
      ...imageFacts,
    })
  }
  if (facts.speechModel && !seen.has(facts.speechModel))
    out.push({
      id: facts.speechModel,
      label: facts.speechModel,
      tools: false,
      speech: true,
      named: true,
    })
  return out
}

export const listLocal = async (
  provider: ServerProviderId,
  credential: Credential,
  fetchImpl: Fetch,
  now = Date.now(),
): Promise<Listing> => {
  const base = localBaseUrlOf(credential)
  // What the person typed is checked before any request (a window that is not a number).
  localFactsOf(credential)
  let body: unknown
  try {
    body = await requestJson(fetchImpl, `${base}/models`, { headers: localAuthHeaders(credential) })
  } catch (err) {
    // No answer at all: the browser does not say whether nothing listens there or the server
    // refused this page (CORS, the browser's local-network permission) - a second look tells.
    if (err instanceof ProviderError && (err.code === 'network' || err.code === 'offline'))
      throw await unreachableError(base, fetchImpl)
    throw err
  }
  const models = parseLocalModels(body, credential)
  // A server that answers but has no model loaded / pulled: said as that, not as a key problem.
  // A server of pictures only (ComfyUI / LocalAI behind a bridge) or of speech only (vLLM-Omni)
  // is one: each of the person's servers does what its listing has - chat, pictures, speech.
  if (!models.some((m) => m.image || m.speech || !FAMILY_DATA.local.nonChat.test(m.id)))
    throw new ProviderError('local-no-models')
  return { provider, models, fetchedAt: now }
}
