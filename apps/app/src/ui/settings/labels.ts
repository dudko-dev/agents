/**
 * The words Settings and the assistant's own tools (`agent/self-settings.ts`) both show for a
 * choice: one table each, so the two never drift.
 */
import type { MessageKey } from '../../i18n/en.ts'
import type { ProviderId } from '../../providers/types.ts'
import type { Appearance, PictureChoice } from '../../state/settings.ts'

export const APPEARANCE_LABEL: Record<Appearance, MessageKey> = {
  standard: 'set.appearanceStandard',
  glass: 'set.appearanceGlass',
  paper: 'set.appearancePaper',
  contrast: 'set.appearanceContrast',
}

export const PICTURE_LABEL: Record<PictureChoice, MessageKey> = {
  ask: 'img.picturesAsk',
  generate: 'img.picturesGenerate',
  draw: 'img.picturesDraw',
}

/** What a search costs, per provider that searches (the catalog's sentence, dated in the docs). */
export const SEARCH_COST: Partial<Record<ProviderId, MessageKey>> = {
  google: 'search.costGoogle',
  anthropic: 'search.costAnthropic',
  openai: 'search.costOpenai',
  openrouter: 'search.costOpenrouter',
  kimi: 'search.costKimi',
  qwen: 'search.costQwen',
}
