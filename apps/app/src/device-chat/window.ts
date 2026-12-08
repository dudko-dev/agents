import { downloadedModels, recordedWindows } from './cache.ts'
import { recordOf, registryEntries, windowFor } from './catalogue.ts'
import { probeGpu, type GpuProbe } from './gpu.ts'

/** The browser's GPU, as `probeGpu` reads it (an adapter asked; nothing downloaded). */
const probeHere = (): Promise<GpuProbe> =>
  probeGpu(
    typeof navigator === 'undefined' ? undefined : (navigator as Parameters<typeof probeGpu>[0]),
  )

/**
 * The window each downloaded model chats with on this device: the one recorded with its download
 * (`markDownloaded`: `windowFor` on this GPU, the window it was loaded with) - else, for a model
 * downloaded before windows were recorded, `windowFor` again from the GPU now; where WebGPU
 * says nothing, the catalogue's default (which is under what the agent needs: such a model is
 * not offered for chat, `deviceModels`). The listing's `contextWindow` and the window the
 * worker loads it with (`model.ts`) are this one number.
 */
export const chosenWindows = async (
  ids: readonly string[],
  caches: Parameters<typeof recordedWindows>[0],
  probe: () => Promise<GpuProbe> = probeHere,
): Promise<Map<string, number>> => {
  const out = await recordedWindows(caches).catch(() => new Map<string, number>())
  const missing = ids.filter((id) => !out.has(id) && recordOf(id))
  if (missing.length === 0) return out
  const gpu = await probe().catch((): GpuProbe => ({ kind: 'no-webgpu' }))
  for (const id of missing) {
    const record = recordOf(id)!
    const choice = gpu.kind === 'ok' ? windowFor(record, gpu.gpu) : undefined
    out.set(id, choice?.kind === 'ok' ? choice.window : record.window)
  }
  return out
}

/** One model's window (`chosenWindows`). */
export const windowOf = async (
  id: string,
  caches: Parameters<typeof recordedWindows>[0],
): Promise<number> => {
  const windows = await chosenWindows([id], caches)
  return windows.get(id) ?? recordOf(id)?.window ?? 4096
}

/**
 * The capability registry's entries for "Chat on this device" once it is set up, each with the
 * window the app runs it with (`registryEntries`): the downloads with their recorded windows
 * (`chosenWindows`), the others with the window this GPU would get them (`deviceChatWindow`). The
 * GPU is asked ONCE here (the provider is set up: Settings asked it before the download already).
 */
export const registryEntriesHere = async (
  caches: Parameters<typeof recordedWindows>[0],
  probe: () => Promise<GpuProbe> = probeHere,
): Promise<ReturnType<typeof registryEntries>> => {
  const downloaded = await downloadedModels(caches)
  const gpu = await probe().catch((): GpuProbe => ({ kind: 'no-webgpu' }))
  const windows = await chosenWindows(downloaded, caches, async () => gpu)
  return registryEntries(downloaded, windows, gpu.kind === 'ok' ? gpu.gpu : undefined)
}
