import { getWorkspace } from '../files/workspace.ts'
import { isFrozen, onFreeze } from '../state/other-tabs.ts'
import { onOtherTabChange } from '../storage.ts'
import { registerIndex } from './drop.ts'
import { KnowledgeService } from './service.ts'
import type { ChatSource } from './sources.ts'

let service: KnowledgeService | undefined

/**
 * The page's one search index, over the app's workspace and its saved chats (`chats`: the chat
 * route's `ChatHistoryStore`). Nothing starts until `setEnabled(true)` (`ui/ChatRoute.tsx`, by
 * the setting); a frozen tab stops it.
 */
export const getKnowledge = (chats: ChatSource): KnowledgeService => {
  if (service) return service
  const created = new KnowledgeService({
    worker: () =>
      new Worker(new URL('./knowledge.worker.ts', import.meta.url), { type: 'module' }),
    files: getWorkspace(),
    chats,
    frozen: isFrozen,
    onOtherTab: (scope, listener) => onOtherTabChange(scope, listener),
  })
  onFreeze(() => created.stop())
  registerIndex(created)
  service = created
  return created
}
