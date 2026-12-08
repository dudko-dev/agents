import { useSyncExternalStore } from 'react'
import { EMPTY_REGISTRY, type CapabilityRegistry } from './registry.ts'

/**
 * The page's ONE registry, observable. `App.tsx` computes it (`computeRegistry`) whenever its
 * inputs change and publishes it here; every reader - Settings, the agent's per-run instruction,
 * the tools - reads it from here, never builds a list of its own. A publish of the same content
 * (`version`) notifies nobody.
 */

let current: CapabilityRegistry = EMPTY_REGISTRY
const listeners = new Set<() => void>()

export const publishRegistry = (next: CapabilityRegistry): void => {
  if (next.version === current.version) return
  current = next
  for (const l of [...listeners]) l()
}

/** The registry now (outside React: a tool's call, the instruction of a run). */
export const registrySnapshot = (): CapabilityRegistry => current

export const subscribeRegistry = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The registry, for React. */
export const useCapabilities = (): CapabilityRegistry =>
  useSyncExternalStore(subscribeRegistry, registrySnapshot, registrySnapshot)
