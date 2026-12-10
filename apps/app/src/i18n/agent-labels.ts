import type { AgentLabelsOverride } from '@dudko.dev/agent-web-react'
import type { ThinkingChoice } from '@dudko.dev/agent-web-ui'
import { loadAgentLabels } from '@dudko.dev/agent-web-ui/locales'
import { labels as english } from '@dudko.dev/agent-web-ui/locales/en'
import type { Locale } from './detect.ts'
import type { Translate } from './format.ts'

/**
 * The chat components' labels (`AgentLabels`) of a UI language: the package's own translation
 * (`@dudko.dev/agent-web-ui/locales/<tag>`, the same 33 tags, a chunk each), loaded with the
 * app's catalog. English is in the main bundle, as the app's own English is (`locales/en`: the
 * app's wording, which the translations were made from).
 */
export const loadChatLabels = async (locale: Locale): Promise<AgentLabelsOverride> =>
  locale === 'en' ? english : loadAgentLabels(locale)

/**
 * The labels the chat is given: the package's, plus what is genuinely the app's own - the empty
 * chat's title (`chat.emptyTitle`). Everything else the package's translation does not cover stays
 * the package's English.
 */
export const agentLabelsOf = (t: Translate, chat: AgentLabelsOverride): AgentLabelsOverride => ({
  ...chat,
  emptyState: t('chat.emptyTitle'),
})

/**
 * The words of the thinking levels as the chat chip shows them (the package's `thinkingLevels`,
 * its English for any it lacks): 'auto' reads as its "Default", 'off' as its "No thinking".
 */
export const thinkingWordOf =
  (chat: AgentLabelsOverride) =>
  (level: ThinkingChoice): string => {
    const words = { ...english.thinkingLevels, ...chat.thinkingLevels }
    const word = level === 'auto' ? words.off : level === 'off' ? words.none : words[level]
    return word ?? level
  }
