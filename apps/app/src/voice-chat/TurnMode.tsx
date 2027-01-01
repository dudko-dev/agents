// Voice turn by turn in the chat (the waveform button of the message box): the library's engine
// and React binding, with the app's microphone, speech to text and voice. It draws nothing of the
// chat itself: what `<AgentChat voiceTurns>` takes is handed up (`onTurns`). In the chunk of the
// conversation by voice, loaded before the button is offered, so that the start - and the
// microphone - happens inside the person's tap. It runs with the conversation's limits, autopilot
// and strictness (Settings → Voice), whether the conversation is switched on or not.
import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import type { AgentController } from '@dudko.dev/agent-web-ui/controller'
import { createVoiceTurns, type VoiceApprovalLimits } from '@dudko.dev/agent-web-ui/voice-session'
import {
  speechSynthesisSupported,
  type AgentChatTurns,
  type AgentLabelsOverride,
} from '@dudko.dev/agent-web-react'
import {
  useVoiceTurns,
  type VoiceMicrophoneHelp,
  type VoiceTurnsChoice,
} from '@dudko.dev/agent-web-react/voice'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/react.tsx'
import type { TalkSettings } from '../ui/settings/ConversationBlock.tsx'
import { useHeldMicrophone } from './held.ts'
import { AUTOPILOT_WARNING, autopilotFor, carries, soundTo, warnsAutopilot } from './logic.ts'
import { ProblemNotice } from './ProblemNotice.tsx'
import { turnsAudioOf, turnsChatOf } from './session.ts'
import { turnEngines, voiceWordsOf } from './words.ts'

export interface TurnModeProps {
  /** The chat's controller, and the run a typed message goes. */
  controller: AgentController
  run: AgentController['run']
  /** What it runs on (`chain`), with the conversation's limits and autopilot. */
  talk: TalkSettings
  /** The chat's approval mode now. */
  mode: ToolApprovalMode
  /** The app's words for the chat components. */
  labels: AgentLabelsOverride
  /** Nothing new may be started (no agent yet, or this window only stays to save). */
  disabled: boolean
  /** Another screen lies over the chat: the mode switches off, its indicator would be hidden. */
  covered: boolean
  /** A conversation by voice holds the microphone: one mode at a time. */
  talking: boolean
  /** Settings → Voice: what recognises speech and reads the answers. */
  onSettings: () => void
  /** The host's way to the microphone, where the page cannot ask for it. */
  microphoneHelp?: VoiceMicrophoneHelp
  /** What the host leaves to a press, and to the chat's own mode (`AppHost.voiceApprovals`). */
  hostApprovals?: VoiceApprovalLimits
  onTurns: (turns: AgentChatTurns | undefined) => void
  /** The mode holds the microphone. */
  onActive: (active: boolean) => void
}

export const TurnMode = memo(function TurnMode({
  controller,
  run,
  talk,
  mode,
  labels,
  disabled,
  covered,
  talking,
  onSettings,
  microphoneHelp,
  hostApprovals,
  onTurns,
  onActive,
}: TurnModeProps) {
  const { t, locale } = useI18n()
  /** A call for speech that failed, said in the app's words. */
  const [problem, setProblem] = useState<string>()
  const modeRef = useRef(mode)
  modeRef.current = mode
  const { chain } = talk
  const reads = Boolean(chain.tts && (chain.tts.engine !== 'device' || speechSynthesisSupported()))
  const followsChat = hostApprovals?.autopilotFollowsChat
  const warn = warnsAutopilot({
    setting: talk.autopilot,
    mode,
    seen: talk.autopilotSeen,
    followsChat,
  })

  /** Inside the person's tap: nothing is awaited before the microphone is asked for. */
  const create = (choice: VoiceTurnsChoice) => {
    setProblem(undefined)
    const autopilot = autopilotFor({
      setting: talk.autopilot,
      mode: modeRef.current,
      seen: talk.autopilotSeen,
      accepted: choice.autopilot,
      followsChat,
    })
    const turns = createVoiceTurns({
      chat: turnsChatOf(controller, run),
      ...turnsAudioOf({ chain, locale, t, onProblem: setProblem }),
      autopilot,
      ...hostApprovals,
      approvals: talk.strict ? 'card' : 'voice',
      words: voiceWordsOf(t),
      ...(choice.bargeIn ? { bargeIn: choice.bargeIn } : {}),
      silenceTimeoutMs: talk.silenceMinutes * 60_000,
      maxDurationMs: talk.maxMinutes * 60_000,
      ...(choice.send ? { send: choice.send } : {}),
    })
    // The warning is shown once: accepted, and the mode began.
    if (warn && autopilot) {
      const off = turns.subscribe(() => {
        if (turns.getSnapshot().status !== 'listening') return
        off()
        talk.onChange({ voiceChatAutopilotSeenVersion: AUTOPILOT_WARNING })
      })
    }
    return turns
  }

  const engines = chain.stt && reads ? turnEngines(t, chain) : undefined
  const turns = useVoiceTurns({
    create: engines ? create : undefined,
    ...(engines ? { engines } : {}),
    // Who hears is agreed to in the start dialog, and asked again when it changes.
    consentKey: chain.stt ? soundTo('chain', chain.stt).join() : '',
    onSettings,
    onSetUp: onSettings,
    limits: {
      silenceMinutes: talk.silenceMinutes,
      maxMinutes: talk.maxMinutes,
      inSettings: true,
    },
    // Over a loudspeaker the assistant hears itself: by voice only where the person said so.
    bargeIn: talk.turnsBargeIn ? 'confirmed' : 'off',
    warnAutopilot: warn,
    // A stricter mode of the chat keeps its cards: nothing runs by itself then.
    showAutopilot: carries(mode),
    // A browser that cannot read aloud has no such mode.
    showButton: reads || !chain.stt,
    disabled,
    labels,
    ...(microphoneHelp ? { microphoneHelp } : {}),
  })

  const active = turns.snapshot.status !== 'off'
  const stopRef = useRef(turns.stop)
  stopRef.current = turns.stop
  useEffect(() => {
    if (covered || talking) stopRef.current()
  }, [covered, talking])
  // Another controller: nothing goes on.
  useEffect(() => () => void stopRef.current(), [controller])
  useHeldMicrophone(active, () => void stopRef.current(), onActive)

  useLayoutEffect(() => {
    onTurns({
      parts: (shape) => {
        const parts = turns.parts(shape)
        return problem && active
          ? {
              ...parts,
              dock: (
                <>
                  <ProblemNotice words={problem} onDismiss={() => setProblem(undefined)} />
                  {parts.dock}
                </>
              ),
            }
          : parts
      },
    })
  })
  useLayoutEffect(() => () => onTurns(undefined), [onTurns])
  return null
})
