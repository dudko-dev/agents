// Settings → Voice → Conversation: talking hands free, off until the person switches it on.
import { speechSynthesisSupported } from '@dudko.dev/agent-web-react'
import { cleanAssistantName } from '@dudko.dev/agent-web-ui/voice-session'
import { useState } from 'react'
import { formatTokens } from '../../i18n/format.ts'
import { useI18n } from '../../i18n/react.tsx'
import type { ProviderId } from '../../providers/types.ts'
import {
  VOICE_CHAT_MAX_MINUTES,
  VOICE_CHAT_NAME_CHARS,
  VOICE_CHAT_SILENCE_MINUTES,
  VOICE_CHAT_TASK_TOKENS,
  type SettingsPatch,
} from '../../state/settings.ts'
import { priceOf, wayOf, waysFor, type ChainRoute, type VoiceWay } from '../../voice-chat/logic.ts'
import { priceText, readSentence, soundSentence, wayTitle } from '../../voice-chat/words.ts'
import { Switch } from './Switch.tsx'

/** What the block shows and changes; only a host that offers conversations gives it. */
export interface TalkSettings {
  on: boolean
  way: VoiceWay | undefined
  name: string
  silenceMinutes: number
  maxMinutes: number
  strict: boolean
  autopilot: boolean
  /** The warning about autopilot was accepted once. */
  /** The autopilot warning that was accepted (`AUTOPILOT_WARNING`), 0 none. */
  autopilotSeen: number
  /** The providers the person agreed to send the sound to. */
  consent: readonly ProviderId[]
  /** Several things at once, and the tokens they may spend together (0: no limit). */
  tasks: boolean
  taskTokens: number
  /** A Google key is connected: the streamed way can work. */
  googleKey: boolean
  /** The routed speech to text and read aloud: the other way. */
  chain: ChainRoute
  onChange: (patch: SettingsPatch) => void
}

/** A limit; the value of a backup that the list lacks is listed too. */
const Limit = ({
  label,
  testId,
  value,
  offered,
  text,
  hint,
  onValue,
}: {
  label: string
  testId: string
  value: number
  offered: readonly number[]
  text: (value: number) => string
  hint?: string
  onValue: (value: number) => void
}) => {
  // (0, no limit, is the last.)
  const values = [...new Set([...offered, value])].sort((a, b) => (a || Infinity) - (b || Infinity))
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <select
        className="select"
        data-testid={testId}
        value={value}
        onChange={(e) => onValue(Number(e.target.value))}
      >
        {values.map((n) => (
          <option key={n} value={n}>
            {text(n)}
          </option>
        ))}
      </select>
      {hint && <span className="muted small">{hint}</span>}
    </label>
  )
}

export const ConversationBlock = ({ talk }: { talk: TalkSettings }) => {
  const { t, locale } = useI18n()
  const { chain, onChange } = talk
  const minutes = (count: number) => t('talk.minutes', { count })
  const ways = waysFor({
    googleKey: talk.googleKey,
    chain,
    canSpeak: speechSynthesisSupported(),
  })
  const way = wayOf(talk.way, ways)
  // What is typed; cleaned and saved when the field is left.
  const [typed, setTyped] = useState<string>()
  const saveName = () => {
    if (typed === undefined) return
    onChange({ voiceChatName: cleanAssistantName(typed) ?? '' })
    setTyped(undefined)
  }
  const row = (
    label: string,
    hint: string,
    checked: boolean,
    onSwitch: (on: boolean) => void,
    testId: string,
  ) => (
    <div data-testid={testId}>
      <div className="across__row">
        <span className="across__name">{label}</span>
        <Switch checked={checked} label={label} onChange={onSwitch} />
      </div>
      <p className="muted small">{hint}</p>
    </div>
  )
  return (
    <div data-testid="talk">
      <h3 className="subsection-title">{t('talk.title')}</h3>
      <div className="fields">
        <p className="muted small">{t('talk.lead')}</p>
        {!way ? (
          <p className="note" data-testid="talk-none">
            {t('talk.none')}
          </p>
        ) : (
          <>
            <div className="across__row">
              <span className="across__name">{t('talk.on')}</span>
              <Switch
                checked={talk.on}
                label={t('talk.on')}
                // Switched off: what was agreed to is asked again.
                onChange={(on) =>
                  onChange(on ? { voiceChat: true } : { voiceChat: false, voiceChatConsent: [] })
                }
              />
            </div>
            {talk.on && (
              <>
                <fieldset className="field choice" data-testid="talk-way">
                  <legend>{t('talk.way')}</legend>
                  <div className="choice__options talk__ways">
                    {ways.map((w) => {
                      const price = priceOf(w, chain)
                      return (
                        <label key={w} className="choice__option" data-way={w}>
                          <input
                            type="radio"
                            name="talk-way"
                            checked={w === way}
                            onChange={() => onChange({ voiceChatWay: w })}
                          />
                          <span className="talk__way">
                            <span className="talk__waytitle">{wayTitle(t, w)}</span>
                            {price && <span className="talk__price">{priceText(t, price)}</span>}
                            <span className="muted small">
                              {soundSentence(t, w, chain)} {readSentence(t, w, chain)}
                            </span>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
                <label className="field">
                  <span className="field__label">{t('talk.name')}</span>
                  <input
                    className="input"
                    data-testid="talk-name"
                    value={typed ?? talk.name}
                    maxLength={VOICE_CHAT_NAME_CHARS}
                    autoComplete="off"
                    onChange={(e) => setTyped(e.target.value)}
                    onBlur={saveName}
                    onKeyDown={(e) => e.key === 'Enter' && saveName()}
                  />
                  <span className="muted small">{t('talk.nameHint')}</span>
                </label>
                <Limit
                  label={t('talk.silence')}
                  testId="talk-silence"
                  value={talk.silenceMinutes}
                  offered={VOICE_CHAT_SILENCE_MINUTES}
                  text={minutes}
                  onValue={(voiceChatSilenceMinutes) => onChange({ voiceChatSilenceMinutes })}
                />
                <Limit
                  label={t('talk.max')}
                  testId="talk-max"
                  value={talk.maxMinutes}
                  offered={VOICE_CHAT_MAX_MINUTES}
                  text={minutes}
                  onValue={(voiceChatMaxMinutes) => onChange({ voiceChatMaxMinutes })}
                />
                {row(
                  t('talk.tasks'),
                  t('talk.tasksHint'),
                  talk.tasks,
                  (voiceChatTasks) => onChange({ voiceChatTasks }),
                  'talk-tasks',
                )}
                {talk.tasks && (
                  <Limit
                    label={t('talk.taskTokens')}
                    testId="talk-task-tokens"
                    value={talk.taskTokens}
                    offered={VOICE_CHAT_TASK_TOKENS}
                    text={(n) =>
                      n
                        ? t('talk.tokens', { tokens: formatTokens(locale, n) })
                        : t('talk.tokensNone')
                    }
                    hint={t('talk.taskTokensHint')}
                    onValue={(voiceChatTaskTokens) => onChange({ voiceChatTaskTokens })}
                  />
                )}
                {row(
                  t('talk.autopilot'),
                  t('talk.autopilotHint'),
                  talk.autopilot,
                  (voiceChatAutopilot) => onChange({ voiceChatAutopilot }),
                  'talk-autopilot',
                )}
                {row(
                  t('talk.strict'),
                  t('talk.strictHint'),
                  talk.strict,
                  (voiceChatStrict) => onChange({ voiceChatStrict }),
                  'talk-strict',
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
