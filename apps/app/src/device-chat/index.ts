/**
 * "Chat on this device" as the rest of the app reaches it: ONE lazy chunk, loaded through the host
 * (`AppHost.deviceChat.load`, `src/host/web.ts`). A host without it (the Chrome extension: WebLLM
 * downloads each model's library - code) has none of these modules - nor the catalogue, which
 * names those libraries' addresses - in its build.
 */
export { deleteAllDeviceModels, downloadedModels, pageCaches } from './cache.ts'
export { deviceModels, registryEntries } from './catalogue.ts'
export { stopWorker } from './client.ts'
export { createDeviceModel } from './model.ts'
export { syncChatRuntimeOffline } from './offline.ts'
export { chosenWindows, registryEntriesHere, windowOf } from './window.ts'
