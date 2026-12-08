/**
 * TEMPORARY - delete when the capability registry lands (PR #361, `claude/app-image-choice`, which
 * owns `src/capabilities/`): the registry's `Backend` as its `registry.ts` defines it, so the
 * pickers (`ui/CapabilityPicker.tsx`) code against it today. Only what the pickers read is here.
 */

export type Capability = 'chat' | 'image' | 'transcription' | 'speech' | 'embeddings' | 'decisions'

export type BackendState =
  | { s: 'ready' }
  | { s: 'needs-download'; bytes: number }
  | { s: 'downloading'; progress?: number }
  | { s: 'unavailable'; reason: string }

/** One way to do a capability: a provider's model, a server's, or a model on this device. */
export interface Backend {
  /** `device:<deviceModelId>` or `<providerId>/<modelId>`. */
  id: string
  capability: Capability
  label: string
  kind: 'cloud' | 'server' | 'device'
  billing: 'paid' | 'free'
  state: BackendState
  provider: string
  modelId: string
  note: string
  isDefault: boolean
}
