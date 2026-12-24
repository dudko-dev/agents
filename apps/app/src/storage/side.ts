// The app's stores over one backend of the storage ports: what `state/side.ts` hands out once the
// start has chosen the ports. The names under which the tabs hear of changes are the old stores'
// (`storage.ts`), so what follows them follows these.
import { HOST_NOTICES, STORAGE } from '../storage.ts'
import { collectingBlobs } from './blobs.ts'
import { PortChatHistory } from './chats.ts'
import { PortVfsStore } from './files.ts'
import { PortFactsStore } from './memory.ts'
import { portModels } from './models.ts'
import { PortLessonFiles, PortSkillFiles } from './notebook.ts'
import type { PortBackend } from './ports.ts'
import { portSearchOff } from './search-off.ts'
import { PortSessionStore } from './sessions.ts'
import { PortSettings } from './settings.ts'
import { portClips } from './voices.ts'

export const portStores = (under: PortBackend) => {
  // The bytes of deleted files go at quiet moments (`blobs.ts`).
  const backend = collectingBlobs(under)
  const settings = new PortSettings(backend, {
    dbName: STORAGE.store,
    unwritten: typeof localStorage === 'undefined' ? undefined : localStorage,
  })
  return {
    chats: new PortChatHistory(backend, { dbName: STORAGE.chats }),
    sessions: new PortSessionStore(backend, { dbName: STORAGE.core }),
    facts: new PortFactsStore(backend, { dbName: HOST_NOTICES.memory.dbName }),
    lessons: new PortLessonFiles(backend, { dbName: STORAGE.lessons }),
    skills: new PortSkillFiles(backend, { dbName: STORAGE.skills }),
    // `workspace`: the name the move gives the files of `STORAGE.files`.
    workspace: new PortVfsStore(backend, { ns: 'workspace', dbName: STORAGE.files }),
    models: portModels(backend, { dbName: STORAGE.models }),
    clips: portClips(backend),
    settings,
    searchOff: portSearchOff(backend, settings),
  }
}

export type PortSide = ReturnType<typeof portStores>
