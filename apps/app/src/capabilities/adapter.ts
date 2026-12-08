import type { DevicePhase, DeviceFitOf } from '../models/device-choice.ts'
import type { Backend, Capability } from './types.ts'

/**
 * TEMPORARY - delete when the capability registry lands (PR #361): one model on this device as
 * the registry's `Backend`, made from today's state reading (the page's cache,
 * `device-models/client.ts`) and fit rules (`deviceFit`). The pickers then read the real
 * registry's `of(useCapabilities(), capability)` instead. Unlike the registry, a model whose state
 * is not read yet carries the note `checking` (the picker never offers it as missing meanwhile),
 * and a reason is the pickers' code (`DeviceUnavailable`), which they say in the UI's language.
 */
export const deviceBackendOf = (input: {
  capability: Capability
  id: string
  label: string
  phase: DevicePhase
  fit: DeviceFitOf
  bytes: number
  /** How far its download is, 0-1. */
  progress?: number
  selected?: boolean
}): Backend => {
  const unavailable = input.fit !== 'ok' && input.fit !== 'heavy' && input.fit !== 'gpu-unsure'
  return {
    id: `device:${input.id}`,
    capability: input.capability,
    label: input.label,
    kind: 'device',
    billing: 'free',
    provider: 'device',
    modelId: input.id,
    note: !unavailable && input.phase === 'unknown' ? 'checking' : '',
    isDefault: input.selected === true,
    state: unavailable
      ? { s: 'unavailable', reason: input.fit }
      : input.phase === 'ready'
        ? { s: 'ready' }
        : input.phase === 'downloading'
          ? input.progress === undefined
            ? { s: 'downloading' }
            : { s: 'downloading', progress: input.progress }
          : { s: 'needs-download', bytes: input.bytes },
  }
}
