/**
 * "Chat on this device"'s SHORT LIST as the capability registry lists it before the provider is
 * set up: ids, names, download sizes, windows and the graphics memory each needs - small static
 * data, no WebLLM code and none of the catalogue's library addresses. The web host hands it to the
 * page (`AppHost.deviceChat.shortlist`, `src/host/web.ts`), so the person can discover and choose
 * these models without the device-chat chunk (`index.ts`: the catalogue, the worker's client, the
 * model) ever loading (`e2e/device-chat.spec.ts`, `e2e/registry-media.spec.ts`).
 *
 * Held EQUAL to the catalogue (`catalogue.ts`' `registryEntries([])` and `catalogue-data.ts`' `vram`)
 * by `tests/capability-routing.test.ts`: change both, or that test fails.
 */

export interface DeviceChatListed {
  /** WebLLM's model id (the 16-bit build of the short list). */
  id: string
  label: string
  /** The window WebLLM loads it with (as the catalogue's `registryEntries` says). */
  window: number
  /** Its download, in bytes. */
  bytes: number
  /** The graphics memory it needs, in MB (WebLLM's `vram_required_MB`). */
  vramMB: number
}

export const DEVICE_CHAT_SHORTLIST: readonly DeviceChatListed[] = [
  { id: 'Qwen3-4B-q4f16_1-MLC', label: 'Qwen3 4B', window: 4096, bytes: 2262920192, vramMB: 3432 },
  {
    id: 'Phi-4-mini-instruct-q4f16_1-MLC',
    label: 'Phi 4 mini Instruct',
    window: 4096,
    bytes: 2158049280,
    vramMB: 3438,
  },
  {
    id: 'Qwen3.5-4B-q4f16_1-MLC',
    label: 'Qwen3.5 4B',
    window: 4096,
    bytes: 2367117312,
    vramMB: 3868,
  },
  {
    id: 'Llama-3.1-8B-Instruct-q4f16_1-MLC',
    label: 'Llama 3.1 8B Instruct',
    window: 4096,
    bytes: 4517404672,
    vramMB: 5001,
  },
  { id: 'Qwen3-8B-q4f16_1-MLC', label: 'Qwen3 8B', window: 4096, bytes: 4607731712, vramMB: 5696 },
  {
    id: 'Qwen3.5-9B-q4f16_1-MLC',
    label: 'Qwen3.5 9B',
    window: 4096,
    bytes: 5038040064,
    vramMB: 6433,
  },
]

/** What the page knows without asking the graphics chip anything (a LAZY check: no adapter). */
export interface QuickAbility {
  /** `navigator.gpu` exists. */
  webgpu: boolean
  /** `navigator.deviceMemory` in GB, where the browser says it. */
  memoryGB?: number
}

/**
 * Why a short-listed model cannot run here, when that is plain without asking the graphics chip;
 * undefined: it may (Settings judges the real fit, with the adapter, before a download). The same
 * words as the registry's other device models.
 */
export const quickUnfit = (m: DeviceChatListed, a: QuickAbility): string | undefined =>
  !a.webgpu
    ? 'it needs a graphics chip (WebGPU), which this browser does not offer'
    : a.memoryGB !== undefined && m.vramMB > (a.memoryGB * 1024) / 2
      ? "it is too large for this device's memory"
      : undefined

/** The browser's quick ability (no adapter requested). */
export const quickAbility = (): QuickAbility => {
  const nav = globalThis.navigator as (Navigator & { deviceMemory?: number }) | undefined
  return {
    webgpu: Boolean(nav && 'gpu' in nav && (nav as { gpu?: unknown }).gpu),
    ...(typeof nav?.deviceMemory === 'number' ? { memoryGB: nav.deviceMemory } : {}),
  }
}

/** The short list as the registry's entries (nothing downloaded: the provider is not set up). */
export const shortlistEntries = (
  a: QuickAbility,
): {
  id: string
  label: string
  window: number
  bytes: number
  downloaded: false
  unavailable?: string
}[] =>
  DEVICE_CHAT_SHORTLIST.map((m) => {
    const why = quickUnfit(m, a)
    return {
      id: m.id,
      label: m.label,
      window: m.window,
      bytes: m.bytes,
      downloaded: false as const,
      ...(why ? { unavailable: why } : {}),
    }
  })
