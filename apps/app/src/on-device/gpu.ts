import type { GpuInfo } from './catalogue.ts'

/**
 * Whether this browser can run a model on its GPU - from WebGPU itself, never the user agent:
 * `navigator.gpu`, an adapter (`requestAdapter()` answers null where WebGPU is off or the GPU is
 * blocked), WebLLM's own minimum limits, its `shader-f16` feature and `maxBufferSize`; the
 * device's memory from `navigator.deviceMemory` where the browser says it (Chrome, Edge - at most
 * 8 GB -; not Safari or Firefox). Nothing is downloaded to find out.
 */
export type GpuProbe =
  | { kind: 'ok'; gpu: GpuInfo }
  /** No `navigator.gpu`: this browser has no WebGPU (or not here: an insecure page). */
  | { kind: 'no-webgpu' }
  /** WebGPU, but no adapter: switched off, or the GPU is not supported. */
  | { kind: 'no-adapter' }
  /** An adapter under WebLLM's own minimums (`WEBLLM_MIN_LIMITS`): it would refuse to start. */
  | { kind: 'limits' }

/**
 * The limits below which WebLLM 0.2.89 refuses to start (its `detectGPUDevice`, read in the
 * installed package 2026-11-30): it checks them only AFTER it has fetched the model's config and
 * library, so the app checks them first and offers nothing.
 */
export const WEBLLM_MIN_LIMITS = {
  maxBufferSize: 256 * 1024 * 1024,
  maxStorageBufferBindingSize: 128 * 1024 * 1024,
  maxComputeWorkgroupStorageSize: 32 * 1024,
  maxStorageBuffersPerShaderStage: 10,
} as const

type Limit = keyof typeof WEBLLM_MIN_LIMITS

interface AdapterLike {
  features?: { has?: (name: string) => boolean }
  limits?: Partial<Record<Limit, number>>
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
  const limit = (name: Limit) => {
    const n = Number(adapter.limits?.[name] ?? 0)
    return Number.isFinite(n) ? n : 0
  }
  if ((Object.keys(WEBLLM_MIN_LIMITS) as Limit[]).some((n) => limit(n) < WEBLLM_MIN_LIMITS[n]))
    return { kind: 'limits' }
  const memory = nav.deviceMemory
  return {
    kind: 'ok',
    gpu: {
      f16: adapter.features?.has?.('shader-f16') === true,
      maxBufferSize: limit('maxBufferSize'),
      ...(typeof memory === 'number' && memory > 0 ? { memoryMB: memory * 1024 } : {}),
    },
  }
}
