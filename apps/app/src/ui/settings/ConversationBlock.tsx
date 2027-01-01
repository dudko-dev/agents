// Settings → Voice → Conversation: what each of the two voice modes runs on, the conversation's
// switch and way, and what both keep to (limits, autopilot, a strict yes).
import { host } from '#app-host'
import { speechSynthesisSupported, useLabels } from '@dudko.dev/agent-web-react'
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
  VOICE_TURNS_BARGE_IN,
  type VoiceTurnsBargeInSetting,
} from '../../state/settings.ts'
import { priceOf, wayOf, waysFor, type ChainRoute, type VoiceWay } from '../../voice-chat/logic.ts'
import {
  priceText,
  readSentence,
  soundSentence,
  turnEngines,
  wayTitle,
} from '../../voice-chat/words.ts'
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
  /** Voice turn by turn: what the person's voice does to a reading. */
  turnsBargeIn: VoiceTurnsBargeInSetting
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

/** The buttons that switch the modes on, as the message box draws them. */
const ModeIcon = ({ turns }: { turns?: boolean }) => (
  <svg
    className="talk__modeicon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {turns ? (
      <path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4" />
    ) : (
      <path d="M4 14v-2a8 8 0 0 1 16 0v2M3 14h4.5v6.5H3zM16.5 14H21v6.5h-4.5z" />
    )}
  </svg>
)

/** The words of each choice of "Interrupt the reading by voice". */
const BARGE_IN_WORDS = {
  off: { name: 'talk.bargeInOff', hint: 'talk.bargeInOffHint' },
  auto: { name: 'talk.bargeInAuto', hint: 'talk.bargeInAutoHint' },
  confirmed: { name: 'talk.bargeInAlways', hint: 'talk.bargeInAlwaysHint' },
} as const

const show = (selector: string) =>
  document.querySelector(selector)?.scrollIntoView({ block: 'start' })

export const ConversationBlock = ({ talk }: { talk: TalkSettings }) => {
  const { t, locale, labels } = useI18n()
  const words = useLabels(labels)
  const { chain, onChange } = talk
  const minutes = (count: number) => t('talk.minutes', { count })
  const ways = waysFor({
    googleKey: talk.googleKey,
    chain,
    canSpeak: speechSynthesisSupported(),
  })
  const way = wayOf(talk.way, ways)
  // Voice turn by turn needs speech to text and a voice to read with, whatever is switched on.
  const turns =
    chain.stt && chain.tts && (chain.tts.engine !== 'device' || speechSynthesisSupported())
      ? turnEngines(t, chain)
      : undefined
  const price = way ? priceOf(way, chain) : undefined
  // The card says what turn by turn costs, else where the sound goes.
  const turnPrice = turns ? priceOf('chain', chain) : undefined
  const mode = (
    id: 'conversation' | 'turns',
    title: string,
    lines: readonly string[],
    target: string,
  ) => (
    <li className="talk__mode" data-testid={`mode-${id}`}>
      <ModeIcon turns={id === 'turns'} />
      <span className="talk__modetext">
        <span className="talk__waytitle">{title}</span>
        {lines.filter(Boolean).map((line) => (
          <span key={line} className="muted small">
            {line}
          </span>
        ))}
      </span>
      <button
        type="button"
        className="linkbtn"
        aria-label={`${t('talk.change')}: ${title}`}
        onClick={() => show(target)}
      >
        {t('talk.change')}
      </button>
    </li>
  )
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
        <p className="muted small">{t('talk.modes')}</p>
        <ul className="talk__modes">
          {mode(
            'conversation',
            t('talk.title'),
            way ? [wayTitle(t, way), price ? priceText(t, price) : ''] : [],
            '[data-testid="talk"] .talk__switch',
          )}
          {mode(
            'turns',
            words.turns.title,
            turns
              ? [
                  words.turns.engines(turns.recognition, turns.voice),
                  turnPrice ? priceText(t, turnPrice) : soundSentence(t, 'chain', chain),
                ]
              : [words.turns.needsRecognition],
            '#set-voice',
          )}
        </ul>
        <p className="muted small">{t('talk.lead')}</p>
        {!way ? (
          <p className="note" data-testid="talk-none">
            {t('talk.none')}
          </p>
        ) : (
          <>
            <div className="across__row talk__switch">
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
              </>
            )}
          </>
        )}
        {/* The limits, autopilot and the strict yes are both modes'. */}
        {((way && talk.on) || turns) && (
          <>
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
          </>
        )}
        {way && talk.on && (
          <>
            {row(
              t('talk.tasks'),
              // A host that lets one run act at a time says so: the tasks wait their turn.
              t(host.features.chatsAtOnce === 1 ? 'talk.tasksHintOne' : 'talk.tasksHint'),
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
                  n ? t('talk.tokens', { tokens: formatTokens(locale, n) }) : t('talk.tokensNone')
                }
                hint={t('talk.taskTokensHint')}
                onValue={(voiceChatTaskTokens) => onChange({ voiceChatTaskTokens })}
              />
            )}
          </>
        )}
        {((way && talk.on) || turns) && (
          <>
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
        {turns && (
          <fieldset className="field choice" data-testid="talk-bargein">
            <legend>{t('talk.bargeIn')}</legend>
            <div className="choice__options">
              {VOICE_TURNS_BARGE_IN.map((value) => (
                <label key={value} className="choice__option">
                  <input
                    type="radio"
                    name="talk-bargein"
                    value={value}
                    checked={talk.turnsBargeIn === value}
                    // The old switch is written with it, for a release that knows only that.
                    onChange={() =>
                      onChange({
                        voiceTurnsBargeInMode: value,
                        voiceTurnsBargeIn: value === 'confirmed',
                      })
                    }
                  />
                  <span>{t(BARGE_IN_WORDS[value].name)}</span>
                </label>
              ))}
            </div>
            <span className="muted small">{t(BARGE_IN_WORDS[talk.turnsBargeIn].hint)}</span>
          </fieldset>
        )}
      </div>
    </div>
  )
}
