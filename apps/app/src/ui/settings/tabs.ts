import type { MessageKey } from '../../i18n/en.ts'
import { canSearch } from '../../models/search.ts'
import type { ProviderId } from '../../providers/types.ts'

/**
 * The tabs of Settings. Web search sits beside Images: like it, a capability with a provider, a
 * model and a cost of its own - and the text of what a search sends. It is shown only when a
 * connected provider can search (`visibleTabs`). Memory - what the assistant keeps about the
 * person - comes before what the person adds to it (skills, servers).
 */
export const SETTINGS_TABS = [
  'providers',
  'models',
  'images',
  'search',
  'memory',
  'skills',
  'mcp',
  'app',
] as const
export type SettingsTab = (typeof SETTINGS_TABS)[number]

export const TAB_LABEL: Record<SettingsTab, MessageKey> = {
  providers: 'set.providers',
  models: 'set.models',
  images: 'img.title',
  search: 'search.title',
  memory: 'mem.title',
  skills: 'sk.title',
  mcp: 'mcp.title',
  app: 'set.tabApp',
}

/** The tabs shown: Web search only when a connected provider can search. */
export const visibleTabs = (connected: readonly ProviderId[]): SettingsTab[] =>
  SETTINGS_TABS.filter((tab) => tab !== 'search' || connected.some(canSearch))
