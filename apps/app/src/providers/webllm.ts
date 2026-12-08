import type { Found } from '../models/families.ts'
import { ProviderError } from './errors.ts'
import type { ProviderDef } from './def.ts'
import { CHAT_ONLY } from './types.ts'
import { host } from '#app-host'

/**
 * "Chat on this device": a chat model of WebLLM's catalogue (`@mlc-ai/web-llm`, Apache-2.0) running on
 * the device's GPU through WebGPU, in a Web Worker of the app's (`device-chat/`). NOT the "Local
 * server" (`local.ts`: the person's own server, which the page calls over HTTP): this one runs in
 * the browser itself. No key, and the model makes no request during a chat - it was downloaded
 * once, with the person's yes (`ui/OnDeviceSetup.tsx`), from Hugging Face and GitHub. What else
 * a run sends (other providers' models in other roles or as helpers, MCP servers, web search) is
 * the app's, as with any provider. Chat only: no images, no web search, no voice through it (its
 * card says so); tools through the core's prompted mode (`tools: false` in the listing).
 *
 * Its listing is the models DOWNLOADED on this device, each by its exact id (`device-chat/cache.ts`,
 * read from Cache Storage): a run never downloads anything.
 */

/** Parameters (billions) of a model the id does not say them of. */
const PARAMS: [RegExp, number][] = [
  [/^Phi-(3|3\.5|4)-mini/i, 3.8],
  [/^phi-2/i, 2.7],
  [/^phi-1_5/i, 1.4],
]

/**
 * An on-device model's size class, from the parameters its id names (`Qwen3-1.7B`, `gemma-2-2b`,
 * `SmolLM2-360M`): 3B and more large (Smart), from 1.6B middle (Balanced), the rest small (Fast).
 * By the id, so the main bundle carries no catalogue (it is the setup's chunk).
 */
export const onDeviceClass = (id: string): Found => {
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

/** The name in the UI ("Chat on this device"), in the UI's language: set by the i18n provider. */
let onDeviceName = 'Chat on this device'
export const setOnDeviceName = (name: string): void => {
  onDeviceName = name
}

/**
 * Its modules, through the host (`AppHost.deviceChat`: the web app's; a host without it - the
 * Chrome extension - has none of them in its build, and never offers this provider).
 */
const deviceChat = () => {
  const load = host.deviceChat?.load
  if (!load) throw new ProviderError('no-models')
  return load()
}

export const webllm: ProviderDef = {
  id: 'webllm',
  get label() {
    return onDeviceName
  },
  blurb: 'prov.webllm',
  keyUrl: 'https://webllm.mlc.ai/',
  fields: [],
  onDevice: true,
  capabilities: CHAT_ONLY,
  list: async (_credential, _fetch, now = Date.now()) => {
    const { chosenWindows, downloadedModels, pageCaches, deviceModels } = await deviceChat()
    const ids = await downloadedModels(pageCaches())
    // Each with the window it chats with here; one with none the agent can run in is left out.
    const models = deviceModels(ids, await chosenWindows(ids, pageCaches()))
    if (models.length === 0) throw new ProviderError('no-models')
    return { provider: 'webllm', models, fetchedAt: now }
  },
  chat: async (modelId) => {
    const { createDeviceModel, pageCaches, windowOf } = await deviceChat()
    return createDeviceModel(modelId, await windowOf(modelId, pageCaches()))
  },
  classify: (m) => onDeviceClass(m.id),
  // Every model of its listing chats (the catalogue is WebLLM's chat models); none has native
  // tool calls - `tools: false` is what makes a run with one prompted.
  isChat: () => true,
  // Nothing is "not available to a key" here: a missing file is the worker's `missing`.
  isUnavailable: () => false,
  forget: async () => {
    const { deleteAllDeviceModels, pageCaches, stopWorker, syncChatRuntimeOffline } =
      await deviceChat()
    stopWorker()
    await deleteAllDeviceModels(pageCaches())
    // No model left: the service worker takes the chat's worker out of its caches.
    void syncChatRuntimeOffline()
  },
}
