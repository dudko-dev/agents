import type { GpuInfo } from './catalogue.ts'

/**
 * Whether this browser can run a model on its GPU - from WebGPU itself, never the user agent:
 * `navigator.gpu`, an adapter (`requestAdapter()` answers null where WebGPU is off or the GPU is
 * blocked), its `shader-f16` feature and `maxBufferSize`. Chrome and Edge on the desktop have it,
 * Android Chrome on most phones from 2024, Safari from 26 (macOS, iOS / iPadOS); Firefox on
 * Windows. Nothing is downloaded to find out.
 */
export type GpuProbe =
  | { kind: 'ok'; gpu: GpuInfo }
  /** No `navigator.gpu`: this browser has no WebGPU (or not here: an insecure page). */
  | { kind: 'no-webgpu' }
  /** WebGPU, but no adapter: switched off, or the GPU is not supported. */
  | { kind: 'no-adapter' }

interface AdapterLike {
  features?: { has?: (name: string) => boolean }
  limits?: { maxBufferSize?: number }
}

interface NavigatorLike {
  gpu?: { requestAdapter?: (options?: unknown) => Promise<AdapterLike | null> }
  deviceMemory?: number
}

export const probeGpu = async (nav: NavigatorLike | undefined): Promise<GpuProbe> => {
  const gpu = nav?.gpu
  if (!gpu || typeof gpu.requestAdapter !== 'function') return { kind: 'no-webgpu' }
  let adapter: AdapterLike | null = null
  try {
    adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' })
  } catch {
    adapter = null
  }
  if (!adapter) return { kind: 'no-adapter' }
  const maxBufferSize = Number(adapter.limits?.maxBufferSize ?? 0)
  const memory = nav.deviceMemory
  return {
    kind: 'ok',
    gpu: {
      f16: adapter.features?.has?.('shader-f16') === true,
      maxBufferSize: Number.isFinite(maxBufferSize) ? maxBufferSize : 0,
      ...(typeof memory === 'number' && memory > 0 ? { memoryMB: memory * 1024 } : {}),
    },
  }
}
