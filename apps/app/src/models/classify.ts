import { PROVIDERS } from '../providers/registry.ts'
import type { ModelInfo, ProviderId } from '../providers/types.ts'
import { unclassified, type Classified } from './families.ts'

/** A model in its provider's family table (`kind` undefined: no family the app knows). */
export const classify = (provider: ProviderId, model: ModelInfo): Classified => {
  const found = PROVIDERS[provider].classify(model)
  return found ? { model, ...found } : unclassified(model)
}

/** Whether a model is a chat model a person may pick for a tier (the override list). */
export const isChatModel = (provider: ProviderId, model: ModelInfo): boolean =>
  PROVIDERS[provider].isChat(model)
