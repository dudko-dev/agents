import { embedderFor } from '../agent/embed.ts'
import { deviceEmbedder } from '../device-models/adapters.ts'
import { deviceEmbeddingModelOf } from '../device-models/models.ts'
import { getWorkspace } from '../files/workspace.ts'
import { getCredential } from '../state/vault.ts'
import { isFrozen, onFreeze } from '../state/other-tabs.ts'
import { portSide } from '../state/side.ts'
import { openVersion } from '../state/versions.ts'
import { STORAGE, onOtherTabChange } from '../storage.ts'
import type { IndexSetup } from './db.ts'
import { registerIndex } from './drop.ts'
import {
  onSemanticChoice,
  publishProgress,
  registerSemanticControls,
  semanticChoice,
  type SemanticSetting,
} from './progress.ts'
import { KnowledgeService } from './service.ts'
import type { ChatSource } from './sources.ts'

let service: KnowledgeService | undefined

/**
 * The page's one search index, over the app's workspace and its saved chats (`chats`: the chat
 * route's `ChatHistoryStore`). Nothing starts until `setEnabled(true)` (`ui/ChatRoute.tsx`, by
 * the setting); a frozen tab stops it. "Search by meaning" follows the choice the app sets from
 * the settings (`progress.ts`); its progress goes back there for Settings.
 */
export const getKnowledge = (chats: ChatSource): KnowledgeService => {
  if (service) return service
  const created = new KnowledgeService({
    worker: () => {
      const worker = new Worker(new URL('./knowledge.worker.ts', import.meta.url), {
        type: 'module',
      })
      const setup: IndexSetup = {
        setup: portSide()
          ? { side: 'ports' }
          : { side: 'old', version: openVersion(STORAGE.knowledge) },
      }
      worker.postMessage(setup)
      return worker
    },
    files: getWorkspace(),
    chats,
    frozen: isFrozen,
    onOtherTab: (scope, listener) => onOtherTabChange(scope, listener),
    onProgress: publishProgress,
  })
  const follow = (choice: SemanticSetting) =>
    created.setSemantic(
      choice === 'unknown'
        ? 'unknown'
        : choice === 'off'
          ? undefined
          : choice.provider === 'device'
            ? deviceEmbedder(undefined, choice.key, deviceEmbeddingModelOf(choice.modelId))
            : embedderFor(choice, { credential: getCredential }),
    )
  follow(semanticChoice())
  onSemanticChoice(follow)
  registerSemanticControls({
    pause: () => created.pauseSemantic(),
    resume: () => created.resumeSemantic(),
    retry: () => created.retrySemantic(),
  })
  onFreeze(() => created.stop())
  registerIndex(created)
  service = created
  return created
}
