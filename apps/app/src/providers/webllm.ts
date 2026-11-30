import type { Found } from '../models/families.ts'
import { ProviderError } from './errors.ts'
import type { ProviderDef } from './def.ts'
import { CHAT_ONLY } from './types.ts'

/**
 * "On this device": a chat model of WebLLM's catalogue (`@mlc-ai/web-llm`, Apache-2.0) running on
 * the device's GPU through WebGPU, in a Web Worker of the app's (`local/`). No key, no request
 * during a chat - the model was downloaded once, with the person's yes (`ui/LocalSetup.tsx`), from
 * Hugging Face and GitHub. Chat only: no images, no web search, no voice through it (its card says
 * so); tools through the core's prompted mode.
 *
 * Its listing is the models DOWNLOADED on this device (`local/cache.ts`), read from Cache Storage:
 * a run never downloads anything.
 */

/** Parameters (billions) of a model the id does not say them of. */
const PARAMS: [RegExp, number][] = [
  [/^Phi-(3|3\.5|4)-mini/i, 3.8],
  [/^phi-2/i, 2.7],
  [/^phi-1_5/i, 1.4],
]

/**
 * A local model's size class, from the parameters its id names (`Qwen3-1.7B`, `gemma-2-2b`,
 * `SmolLM2-360M`): 3B and more large (Smart), from 1.6B middle (Balanced), the rest small (Fast).
 * By the id, so the main bundle carries no catalogue (it is the setup's chunk).
 */
export const localClass = (id: string): Found => {
  const named = /(?:^|[-_])(\d+(?:[._]\d+)?)([bm])(?=[-_]|$)/i.exec(id)
  const billions = named
    ? Number(named[1].replace('_', '.')) / (named[2].toLowerCase() === 'm' ? 1000 : 1)
    : (PARAMS.find(([re]) => re.test(id))?.[1] ?? 2)
  const size = billions >= 3 ? 'large' : billions >= 1.6 ? 'medium' : 'small'
  return {
    kind: size === 'large' ? 'smart' : size === 'medium' ? 'medium' : 'cheap',
    family: `local ${size}`,
    key: `webllm:${size}`,
    version: [billions],
    preview: false,
    date: 0,
    priority: 0,
  }
}

export const webllm: ProviderDef = {
  id: 'webllm',
  label: 'On this device',
  labelKey: 'prov.webllmName',
  blurb: 'prov.webllm',
  keyUrl: 'https://webllm.mlc.ai/',
  fields: [],
  local: true,
  capabilities: CHAT_ONLY,
  list: async (_credential, _fetch, now = Date.now()) => {
    const [{ downloadedModels, pageCaches }, { localModels }] = await Promise.all([
      import('../local/cache.ts'),
      import('../local/catalogue.ts'),
    ])
    const models = localModels(await downloadedModels(pageCaches()))
    if (models.length === 0) throw new ProviderError('no-models')
    return { provider: 'webllm', models, fetchedAt: now }
  },
  chat: async (modelId) => (await import('../local/model.ts')).createLocalModel(modelId),
  classify: (m) => localClass(m.id),
  isChat: (m) => m.tools,
  // Nothing is "not available to a key" here: a missing file is the worker's `missing`.
  isUnavailable: () => false,
  forget: async () => {
    const [{ deleteAllLocalModels, pageCaches }, { stopWorker }] = await Promise.all([
      import('../local/cache.ts'),
      import('../local/client.ts'),
    ])
    stopWorker()
    await deleteAllLocalModels(pageCaches())
  },
}
