import {
  voiceAssistantName,
  voiceHintText,
  voicePhaseOf,
  voiceStatusText,
} from '@dudko.dev/agent-web-ui/voice-session'
import { forwardRef } from 'react'
import { useLabels } from '../index.js'
import { MicIcon, XIcon } from '../components/icons.js'
import {
  MicControl,
  microphoneHelpOf,
  Overheard,
  waveModeOf,
  type VoiceViewProps,
} from './controls.js'
import { HeadphonesIcon, KeyboardIcon } from './icons.js'
import { Reserved } from './Reserved.js'
import { SettledButton } from './SettledButton.js'
import { VoiceWave } from './VoiceOrb.js'
import { cx } from './shared.js'

export interface VoiceBarProps extends VoiceViewProps {
  /** Shown above the message box: the way back to the voice view. */
  onVoice?: () => void
}

/** The conversation in the message box's place: the microphone, the state, the wave, the ways out. */
export const VoiceBar = forwardRef<HTMLDivElement, VoiceBarProps>(
  (
    {
      state,
      onEnd,
      onText,
      onVoice,
      onMute,
      onRetry,
      onDismiss,
      onSendOverheard,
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
    const help = microphoneHelpOf(state, microphoneHelp)
    const hint = failed ? (help?.text ?? voiceHintText(state, L)) : ''
    const name = voiceAssistantName(state, L)
    const overheard = !failed && phase !== 'closing' ? state.overheard : undefined
    const action = (
      name: 'text' | 'voice' | 'end' | 'retry' | 'close' | 'allow',
      word: string,
      onClick: () => void,
    ) => {
      // It opens the microphone, where End or Start was a moment ago.
      const Button = name === 'retry' || name === 'allow' ? SettledButton : 'button'
      return (
        <Button
          type="button"
          className={`awr-voicebar__action awr-voicebar__${name}`}
          aria-label={word}
          title={word}
          onClick={onClick}
        >
          {name === 'text' && <KeyboardIcon size={20} />}
          {name === 'voice' && <HeadphonesIcon size={20} />}
          {name === 'allow' && <MicIcon size={20} />}
          {name === 'end' && <XIcon size={20} />}
          <span className="awr-voicebar__word">{word}</span>
        </Button>
      )
    }
    return (
      <div
        ref={ref}
        className={cx('awr-voicebar', `is-${phase}`, help && 'has-help', className)}
        role="group"
        aria-label={L.voice.title}
        tabIndex={-1}
      >
        {overheard && <Overheard words={overheard} onSend={onSendOverheard} L={L} />}
        <div className="awr-voicebar__row">
          <MicControl state={state} onMute={onMute} L={L} className="awr-voicebar__mic" size={20} />
          <span className="awr-voicebar__copy">
            {!failed && (
              <span className="awr-voicebar__name" title={name}>
                <bdi>{name}</bdi>
              </span>
            )}
            <Reserved
              className="awr-voicebar__state"
              text={voiceStatusText(state, L)}
              all={[
                L.voice.listening,
                L.voice.thinking,
                L.voice.speaking,
                L.voice.working,
                L.voice.waiting,
              ]}
            />
            {hint && <span className="awr-voicebar__hint">{hint}</span>}
          </span>
          {!failed && <VoiceWave mode={waveModeOf(state)} level={state.level} levels={levels} />}
          <span className="awr-voicebar__actions">
            {failed ? (
              <>
                {help && action('allow', help.action, help.onAction)}
                {onRetry && action('retry', L.voice.retry, onRetry)}
                {onDismiss && action('close', L.close, onDismiss)}
              </>
            ) : (
              <>
                {onVoice && action('voice', L.voice.backToVoice, onVoice)}
                {onText && action('text', L.voice.text, onText)}
                {action('end', L.voice.end, onEnd)}
              </>
            )}
          </span>
        </div>
      </div>
    )
  },
)
VoiceBar.displayName = 'VoiceBar'
