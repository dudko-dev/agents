import type { MessageKey } from '../../i18n/en.ts'
import { canSearch } from '../../models/search.ts'
import type { ProviderId } from '../../providers/types.ts'

/**
 * The tabs of Settings. Web search sits beside Images: like it, a capability with a provider, a
 * model and a cost of its own - and the text of what a search sends. It is shown only when a
 * connected provider can search (`visibleTabs`). Voice comes after them, a tab of its own and
 * always shown: dictation, voice messages and read aloud are three switches with a provider, a
 * model, a voice and a cost each - too much for a corner of another tab -, and reading aloud with
 * the device's voices works with any provider (none needed).
 * Tools - what the assistant can do by itself, and when it asks first - follows Voice; then
 * Memory, what the assistant keeps about the person, and what the person adds to it (skills,
 * servers).
 * `host` is the host's own tab (`AppHost.settingsTab`: the Chrome extension's "Browser"), right
 * after Providers, and only where the host has one; its label is the host's.
 */
export const SETTINGS_TABS = [
  'providers',
  'host',
  'models',
  'images',
  'search',
  'voice',
  'tools',
  'memory',
  'skills',
  'mcp',
  'app',
] as const
export type SettingsTab = (typeof SETTINGS_TABS)[number]

export const TAB_LABEL: Record<Exclude<SettingsTab, 'host'>, MessageKey> = {
  providers: 'set.providers',
  models: 'set.models',
  images: 'img.title',
  search: 'search.title',
  voice: 'voice.title',
  tools: 'set.tools',
  memory: 'mem.title',
  skills: 'sk.title',
  mcp: 'mcp.title',
  app: 'set.tabApp',
}

/**
 * The tabs shown: Web search only when a connected provider can search; the host's only when it
 * has one.
 */
export const visibleTabs = (connected: readonly ProviderId[], hostTab = false): SettingsTab[] =>
  SETTINGS_TABS.filter(
    (tab) => (tab !== 'search' || connected.some(canSearch)) && (tab !== 'host' || hostTab),
  )
