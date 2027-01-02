import {
  voiceAssistantName,
  voiceCaption,
  voiceHintText,
  voicePhaseOf,
  voiceStatusText,
} from '@dudko.dev/agent-web-ui/voice-session'
import { forwardRef, useRef, type ReactNode } from 'react'
import { useLabels } from '../index.js'
import { XIcon } from '../components/icons.js'
import { motionOf } from '../components/flip.js'
import {
  MicControl,
  microphoneHelpOf,
  orbModeOf,
  Overheard,
  type VoiceViewProps,
} from './controls.js'
import { KeyboardIcon } from './icons.js'
import { Reserved } from './Reserved.js'
import { SettledButton } from './SettledButton.js'
import { VoiceApproval } from './VoiceApproval.js'
import { VoiceOrb } from './VoiceOrb.js'
import { cx, useIsoLayoutEffect } from './shared.js'

export interface VoiceScreenProps extends VoiceViewProps {
  /** The buttons of a request for approval. Without it the card is not shown. */
  onAnswer?: (id: string, decision: 'allow' | 'deny') => void
  /** The host's list (of tasks): in the room under the words, scrolling there. Whatever it
   * holds, the circle and the buttons stay. Not shown beside a request or a failure. */
  tasks?: ReactNode
}

interface Spot {
  x: number
  y: number
  size: number
  tall: boolean
}

/** The whole conversation on a phone, and on a phone on its side. */
export const VoiceScreen = forwardRef<HTMLDivElement, VoiceScreenProps>(
  (
    {
      state,
      onEnd,
      onText,
      onMute,
      onRetry,
      onDismiss,
      onSendOverheard,
      onAnswer,
      tasks,
      levels,
      microphoneHelp,
      labels,
      className,
    },
    ref,
  ) => {
    const L = useLabels(labels)
    const phase = voicePhaseOf(state)
    const failed = phase === 'error'
    const approval =
      onAnswer && !failed && phase !== 'closing' ? state.approval : (undefined as undefined)
    const card = Boolean(approval)
    const help = microphoneHelpOf(state, microphoneHelp)
    // A failure says how to put it right where the words stand: it is read whole.
    const caption = failed
      ? { text: help?.text ?? voiceHintText(state, L), interim: '' }
      : voiceCaption(state)
    // Words or a card that take what they need leave the circle less room.
    const tall = card || failed
    const name = voiceAssistantName(state, L)
    // Whose words the caption shows (`voiceCaption`).
    const theirs = phase === 'speaking' || phase === 'closing'
    const overheard = !failed && !card && phase !== 'closing' ? state.overheard : undefined

    // The newest words are the ones shown; what can be scrolled can be reached by keyboard.
    const captionRef = useRef<HTMLDivElement>(null)
    useIsoLayoutEffect(() => {
      const el = captionRef.current
      if (!el) return
      el.scrollTop = el.scrollHeight
      el.tabIndex = el.scrollHeight > el.clientHeight + 1 ? 0 : -1
    }, [caption.text, caption.interim, card, overheard?.id])

    // A new request on a screen that scrolls: its buttons come into reach, its title stays.
    const inRef = useRef<HTMLDivElement>(null)
    useIsoLayoutEffect(() => {
      const view = inRef.current?.parentElement
      const ask = view?.querySelector('.awr-voiceask')
      const under = view?.querySelector('.awr-voicescreen__controls')
      if (!view || !ask || !under || !approval) return
      const box = ask.getBoundingClientRect()
      const over = box.bottom + 8 - under.getBoundingClientRect().top
      const room = box.top - view.getBoundingClientRect().top
      if (over > 0 && room > 0) view.scrollTop += Math.min(over, room)
    }, [approval?.id])

    // The card takes room from the circle: it moves to its new place and size.
    const orbRef = useRef<HTMLDivElement>(null)
    const spot = useRef<Spot>(undefined)
    useIsoLayoutEffect(() => {
      const el = orbRef.current
      if (!el) return
      const size = el.offsetWidth
      const now = { x: el.offsetLeft + size / 2, y: el.offsetTop + el.offsetHeight / 2, size, tall }
      const was = spot.current
      spot.current = now
      if (!was || was.tall === tall || !size) return
      const motion = motionOf(el)
      if (!motion.move) return
      el.animate?.(
        [
          {
            transform: `translate(${was.x - now.x}px, ${was.y - now.y}px) scale(${was.size / size})`,
          },
          { transform: 'none' },
        ],
        { duration: motion.move, easing: motion.easing },
      )
    })

    const control = (name: 'text' | 'end', word: string, onClick: () => void) => (
      <button type="button" className={`awr-voicectl awr-voicectl--${name}`} onClick={onClick}>
        <span className="awr-voicectl__circle">
          {name === 'text' ? <KeyboardIcon size={24} /> : <XIcon size={24} />}
        </span>
        <span className="awr-voicectl__word">{word}</span>
      </button>
    )

    return (
      <div
        ref={ref}
        className={cx(
          'awr-voicescreen',
          `is-${phase}`,
          card && 'has-card',
          tasks !== undefined && 'has-tasks',
          className,
        )}
        role="region"
        aria-label={L.voice.title}
        tabIndex={-1}
      >
        <div className="awr-voicescreen__in" ref={inRef}>
          <div className="awr-voicescreen__stage">
            <div className="awr-voicescreen__orb" ref={orbRef}>
              <VoiceOrb mode={orbModeOf(state)} level={state.level} levels={levels} />
            </div>
            <div className="awr-voicescreen__copy">
              <div className="awr-voicescreen__head">
                {!failed && (
                  <div className="awr-voicescreen__name" title={name}>
                    <bdi>{name}</bdi>
                  </div>
                )}
                <div className="awr-voicescreen__state">{voiceStatusText(state, L)}</div>
              </div>
              <div
                ref={captionRef}
                className="awr-voicescreen__caption"
                role="group"
                aria-label={L.voice.title}
                dir="auto"
              >
                {theirs && caption.text && (
                  <>
                    <bdi className="awr-voicescreen__speaker">{L.voice.speakerLine(name)}</bdi>{' '}
                  </>
                )}
                {caption.text}
                {caption.interim && (
                  <span className="awr-voicescreen__interim"> {caption.interim}</span>
                )}
              </div>
              {overheard && <Overheard words={overheard} onSend={onSendOverheard} L={L} />}
            </div>
            {tasks !== undefined && <div className="awr-voicescreen__tasks">{tasks}</div>}
          </div>
          {approval && (
            <VoiceApproval
              key={approval.id}
              approval={approval}
              onAnswer={onAnswer!}
              labels={labels}
            />
          )}
          <Reserved
            className="awr-voicescreen__hint"
            text={failed ? '' : voiceHintText(state, L)}
            all={[
              L.voice.hintOpening,
              L.voice.hintListening,
              L.voice.hintThinking,
              L.voice.hintSpeaking,
              L.voice.hintSpeakingNoVoice,
              L.voice.hintReconnecting,
            ]}
          />
          <div className="awr-voicescreen__controls">
            {failed ? (
              <>
                {help && (
                  <SettledButton className="awr-btn awr-btn--primary" onClick={help.onAction}>
                    {help.action}
                  </SettledButton>
                )}
                {onRetry && (
                  <SettledButton
                    className={cx('awr-btn', !help && 'awr-btn--primary')}
                    onClick={onRetry}
                  >
                    {L.voice.retry}
                  </SettledButton>
                )}
                {onDismiss && (
                  <button type="button" className="awr-btn" onClick={onDismiss}>
                    {L.close}
                  </button>
                )}
              </>
            ) : (
              <>
                <MicControl
                  state={state}
                  onMute={onMute}
                  L={L}
                  className="awr-voicectl awr-voicectl--mic"
                  size={24}
                  word
                />
                {onText && control('text', L.voice.text, onText)}
                {control('end', L.voice.end, onEnd)}
              </>
            )}
          </div>
        </div>
      </div>
    )
  },
)
VoiceScreen.displayName = 'VoiceScreen'
