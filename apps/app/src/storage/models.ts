// The model records on the storage ports: what `state/models-db.ts` does with its own database, as
// `kv` namespace `models`, one key per provider (where the move puts them).
import { encodeStored, unplain } from '@dudko.dev/agent-store-indexeddb'
import { REMOVED_PROVIDERS, type ProviderId } from '../providers/types.ts'
import type { ModelsRecord } from '../state/models-db.ts'
import { isFrozen } from '../state/other-tabs.ts'
import { HOST_NOTICES, tellStoreChange } from '../storage.ts'
import { asObject, keyOf, turns, type PortBackend } from './ports.ts'

const NS = 'models'

export const portModels = (backend: PortBackend, options: { dbName?: string } = {}) => {
  const turn = turns()
  const memory = new Map<ProviderId, ModelsRecord>()
  const at = (provider: ProviderId) => ({ ns: NS, key: keyOf(provider).id })
  const tell = (op: 'put' | 'delete') => {
    const { namespace } = HOST_NOTICES.models
    tellStoreChange(options.dbName, { kind: 'host', op, namespace })
  }
  const remove = (provider: ProviderId) => backend.call('kv.delete', at(provider))

  return {
    /** The record of a provider; where the store cannot be read, what this page last kept. */
    getModels: async (provider: ProviderId): Promise<ModelsRecord | undefined> => {
      try {
        const row = asObject(await turn.read(() => backend.call('kv.get', at(provider))))
        return row === null ? undefined : (unplain(row.json) as ModelsRecord)
      } catch {
        return memory.get(provider)
      }
    },

    putModels: async (record: ModelsRecord): Promise<void> => {
      if (isFrozen()) return
      memory.set(record.provider, record)
      try {
        await turn.write(async () => {
          const json = await encodeStored(record)
          await backend.call('kv.put', { ...at(record.provider), json })
        })
        tell('put')
      } catch {
        /* kept in memory */
      }
    },

    deleteModels: async (provider: ProviderId): Promise<void> => {
      if (isFrozen()) return
      memory.delete(provider)
      try {
        await turn.write(() => remove(provider))
        tell('delete')
      } catch {
        /* nothing stored */
      }
    },

    deleteRemovedModels: async (): Promise<void> => {
      try {
        await turn.write(async () => {
          for (const provider of REMOVED_PROVIDERS) await remove(provider as ProviderId)
        })
      } catch {
        /* nothing stored */
      }
    },
  }
}
