// The Flutter web build's page side of "Chat on this device" (WebLLM's catalogue): the web app's
// OWN code for what the page does without WebLLM - the WebGPU probe (apps/app/src/device-chat/gpu.ts)
// and the models in Cache Storage (cache.ts: what is downloaded or partly, the record of a download
// and its window, a model's delete) - imported, not copied. Bundled by tool/device_chat_worker.mjs
// into web/device-chat/ (git-ignored) as a module the app imports only when the connect screen of
// "Chat on this device" first opens (lib/device_chat/web_chat_web.dart); the worker
// (device-chat-worker.js, WebLLM's 6 MB) only at a download or a chat.
//
// Its caches are the FLUTTER app's (`STORAGE.deviceChatModels` is tool/device_chat_worker.mjs'
// `PREFIX` here, never the web app's `agent-app-device-chat-`): the two apps share the origin,
// and neither deletes or claims the other's models.
import { STORAGE } from '../../../app/src/storage.ts'
import {
  askPersistence,
  deleteDeviceModel,
  deviceStates,
  markDownloaded,
  pageCaches,
  recordedWindows,
} from '../../../app/src/device-chat/cache.ts'
import { recordOf } from '../../../app/src/device-chat/catalogue.ts'
import { probeGpu } from '../../../app/src/device-chat/gpu.ts'

/** The names the worker keeps WebLLM's caches under (its `init` message). */
export const prefix: string = STORAGE.deviceChatModels

/** What the graphics chip offers (`GpuProbe`): asked of WebGPU, nothing downloaded. */
export const probe = () =>
  probeGpu(typeof navigator === 'undefined' ? undefined : (navigator as never))

/** Each model of the catalogue on the device: `{ id: 'downloaded' | 'partial' }`. */
export const states = async (): Promise<Record<string, string>> =>
  Object.fromEntries(await deviceStates(pageCaches()))

/** The window each downloaded model was recorded with: `{ id: tokens }`. */
export const windows = async (): Promise<Record<string, number>> =>
  Object.fromEntries(await recordedWindows(pageCaches()))

/** The record that THIS model's download ended well, with its window. */
export const mark = (id: string, window?: number): Promise<void> =>
  markDownloaded(pageCaches(), id, window)

/** Deletes a model of the catalogue (its record, and its files no other downloaded model shares). */
export const remove = async (id: string): Promise<void> => {
  const record = recordOf(id)
  if (record) await deleteDeviceModel(pageCaches(), record)
}

/** Asks the browser to keep what this origin stores: 'kept' | 'may-evict' | 'unknown'. */
export const persist = (): Promise<string> =>
  askPersistence(typeof navigator === 'undefined' ? undefined : navigator.storage)
