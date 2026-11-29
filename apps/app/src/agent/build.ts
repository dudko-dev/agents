import type { Credential, ProviderId } from '../providers/types.ts'

/** One model a run uses: a role's, or a helper's. */
export interface ModelSlot {
  provider: ProviderId
  id: string
}

export const slotKey = (slot: ModelSlot): string => `${slot.provider}|${slot.id}`

/**
 * Build every model of a run, each with ITS OWN provider's credential: a key goes only to the
 * provider it belongs to (the SDK model built from it calls that provider's host and no other).
 * Each provider's credential is decrypted once, for this build, and not kept; a provider with no
 * credential fails the build (nothing is built with another's). One model per distinct slot.
 */
export const buildModels = async <M>(
  slots: readonly ModelSlot[],
  deps: {
    credential: (provider: ProviderId) => Promise<Credential | undefined>
    build: (provider: ProviderId, id: string, credential: Credential) => Promise<M>
  },
): Promise<Map<string, M>> => {
  const unique = [...new Map(slots.map((s) => [slotKey(s), s])).values()]
  const providers = [...new Set(unique.map((s) => s.provider))]
  const credentials = new Map<ProviderId, Credential>()
  for (const provider of providers) {
    const credential = await deps.credential(provider)
    if (!credential) throw new Error(`no credential for ${provider}`)
    credentials.set(provider, credential)
  }
  const built = await Promise.all(
    unique.map(
      async (slot) =>
        [
          slotKey(slot),
          await deps.build(slot.provider, slot.id, credentials.get(slot.provider)!),
        ] as const,
    ),
  )
  credentials.clear()
  return new Map(built)
}

/**
 * What the agent is keyed on: every model of the run with its provider and the VERSION of that
 * provider's credential (a new key is a new agent) - never a secret.
 */
export const buildKey = (
  slots: readonly ModelSlot[],
  versions: Partial<Record<ProviderId, number>>,
): string => slots.map((s) => `${slotKey(s)}:v${versions[s.provider] ?? 0}`).join(',')
