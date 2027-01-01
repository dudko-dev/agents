import {
  voicePhaseOf,
  voiceProblemOf,
  type VoicePhase,
  type VoiceViewState,
} from '@dudko.dev/agent-web-ui/voice-session'
import type { AgentLabels, AgentLabelsOverride } from '../index.js'
import { MicIcon } from '../components/icons.js'
import { MicOffIcon } from './icons.js'
import type { VoiceOrbMode, VoiceWaveMode } from './VoiceOrb.js'
import { SettledButton } from './SettledButton.js'
import { cx, type VoiceLevels, type VoiceMicrophoneHelp } from './shared.js'

/** What the bar and the screen both take. */
export interface VoiceViewProps {
  state: VoiceViewState
  /** End the conversation now. */
  onEnd: () => void
  /** Back to the message box; the conversation goes on. */
  onText?: () => void
  /** Turn the microphone off and on for a while, in a host that can. */
  onMute?: () => void
  /** After a failure: try again (from the tap), or put the failure away. */
  onRetry?: () => void
  onDismiss?: () => void
  /** Send what it overheard (`state.overheard`) after all. Without it the words are only shown. */
  onSendOverheard?: (id: string) => void
  levels?: VoiceLevels
  /** Offered when the conversation failed because the microphone was refused. */
  microphoneHelp?: VoiceMicrophoneHelp
  labels?: AgentLabelsOverride
  className?: string
}

/** The way to the microphone a view offers: only for a conversation that was refused it. */
export const microphoneHelpOf = (
  state: VoiceViewState,
  help: VoiceMicrophoneHelp | undefined,
): VoiceMicrophoneHelp | undefined =>
  help &&
  voicePhaseOf(state) === 'error' &&
  (state.problem ?? voiceProblemOf(state.error)) === 'not-allowed'
    ? help
    : undefined

/** Whether the microphone is open and listening to the person. */
export const micOpen = (state: VoiceViewState): boolean => state.microphone === 'on' && !state.muted

export const orbModeOf = (state: VoiceViewState): VoiceOrbMode => {
  const phase: VoicePhase = voicePhaseOf(state)
  if (phase === 'error') return 'error'
  if (phase === 'thinking') return 'thinking'
  if (phase === 'speaking' || (phase === 'closing' && state.status === 'speaking'))
    return 'speaking'
  if ((phase === 'listening' && !state.muted) || phase === 'waiting') return 'listening'
  return 'idle'
}

export const waveModeOf = (state: VoiceViewState): VoiceWaveMode => {
  const mode = orbModeOf(state)
  return mode === 'idle' || mode === 'error' ? 'flat' : mode
}

/** What it heard and did not take as said to it: one quiet line, with a way to send it. */
export const Overheard = ({
  words,
  onSend,
  L,
}: {
  words: NonNullable<VoiceViewState['overheard']>
  onSend: ((id: string) => void) | undefined
  L: AgentLabels
}) => (
  <div className="awr-voiceoverheard">
    {/* Isolated: the words may read the other way than the label. */}
    <span className="awr-voiceoverheard__words">
      {L.voice.notSent(`\u2068${words.text}\u2069`)}
    </span>
    {onSend && (
      <SettledButton key={words.id} className="awr-btn" onClick={() => onSend(words.id)}>
        {L.send}
      </SettledButton>
    )}
  </div>
)

/**
 * The microphone: lit while it is open - never dark while `microphone` is not `off`, unless the
 * person muted it. A button when the host can mute, else an indicator.
 */
export const MicControl = ({
  state,
  onMute,
  L,
  className,
  size,
  word,
}: {
  state: VoiceViewState
  onMute: (() => void) | undefined
  L: AgentLabels
  className: string
  size: number
  /** The words under it (the screen's controls). */
  word?: boolean
}) => {
  const names = cx(
    className,
    micOpen(state) && 'is-on',
    state.microphone === 'opening' && 'is-busy',
  )
  const content = (
    <>
      <span className="awr-voicectl__circle">
        {state.muted || state.microphone === 'off' ? (
          <MicOffIcon size={size} />
        ) : (
          <MicIcon size={size} />
        )}
      </span>
      {word && <span className="awr-voicectl__word">{L.microphone}</span>}
    </>
  )
  return onMute && state.microphone === 'on' ? (
    <button
      type="button"
      className={names}
      aria-label={L.microphone}
      aria-pressed={!state.muted}
      title={L.microphone}
      onClick={onMute}
    >
      {content}
    </button>
  ) : (
    <span
      className={names}
      role="img"
      aria-label={state.muted || state.microphone === 'off' ? L.voice.muted : L.microphone}
    >
      {content}
    </span>
  )
}
