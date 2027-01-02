import { useMemo, useRef } from 'react'
import { createHostSettings, type HostSettings } from '@dudko.dev/agent-web/host-settings'
import type { AgentToolSet } from '@dudko.dev/agent-web'
import { useSpeechVoices, voiceFor, voicesOf } from '@dudko.dev/agent-web-react'
import { useI18n } from '../i18n/react.tsx'
import type { ChatLanguage } from './chat-language.ts'
import { selfDeclaration, type SelfControls } from './self-settings.ts'
import { speechLang } from '../voice-chat/logic.ts'

/** What App hands the chat and Settings: the controls, the switch and what of it is off. */
export interface SelfSettings {
  controls: SelfControls
  enabled: boolean
  off: readonly string[]
}

export interface SelfTools {
  /** For the chat's "Undo" lines: there whether or not the feature is on. */
  host: HostSettings
  /** The agent's tools; none while the person has it off. */
  tools: AgentToolSet
  /** Changes when the tools do: the agent is built again. */
  key: string
}

/** The assistant's tools for changing the app (`self-settings.ts`), for the chat. */
export const useSelfSettings = (
  self: SelfSettings,
  skills: readonly string[],
  chatLanguage: ChatLanguage,
): SelfTools => {
  const { t, locale } = useI18n()
  const controls = useRef(self.controls)
  controls.current = self.controls
  const browserVoices = useSpeechVoices()
  const voices = useRef({ browserVoices, locale })
  voices.current = { browserVoices, locale }
  const skillsKey = skills.join('\n')
  const offKey = self.off.join('\n')
  const host = useMemo(
    () =>
      createHostSettings(
        selfDeclaration(t, () => controls.current, {
          skills: skillsKey ? skillsKey.split('\n') : [],
          chatLanguage: {
            read: chatLanguage.read,
            write: chatLanguage.write,
            app: () => speechLang(voices.current.locale, navigator.languages, 'chain'),
            locale,
          },
          deviceVoices: () => {
            const { browserVoices: all, locale: language } = voices.current
            return {
              auto: voiceFor(all, language)?.name,
              list: voicesOf(all, language).map((v) => ({ value: v.voiceURI, label: v.name })),
            }
          },
        }),
        { off: offKey ? offKey.split('\n') : [] },
      ),
    [t, skillsKey, offKey, chatLanguage, locale],
  )
  return useMemo(
    () => ({
      host,
      tools: self.enabled ? host.tools : {},
      key: self.enabled ? `on|${locale}|${skillsKey}|${offKey}` : 'off',
    }),
    [host, self.enabled, locale, skillsKey, offKey],
  )
}
