// The recovery pass after the storage move, run by hand on one person's profile: built to one file
// (`pnpm --filter app run build:recovery`) and pasted into the console of the app's page. The
// plan it belongs to: MAINTAINERS.md, "Recovering data after the storage move".
import { IndexedDbStorage } from '@dudko.dev/agent-store-indexeddb'
import {
  findLacking,
  restoreLacking,
  type RecoverOptions,
} from '@dudko.dev/agent-store-indexeddb/move'
import { parseSkillMarkdown } from '@dudko.dev/agent-web'
import { STORAGE } from '../src/storage.ts'

const over = async <T>(act: (o: RecoverOptions) => Promise<T>): Promise<T> => {
  const backend = await IndexedDbStorage.open(STORAGE.store)
  try {
    return await act({ backend, parseSkill: parseSkillMarkdown })
  } finally {
    await backend.close()
  }
}

Object.assign(window, {
  agentAppRecovery: {
    list: () => over(findLacking),
    restore: (ids: string[]) => over((o) => restoreLacking(o, ids)),
  },
})
