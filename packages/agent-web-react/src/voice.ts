// The screen of a conversation by voice. Its own entry, so a chat without it carries none of it:
// `<AgentChat voice={useVoiceChat({ state, onStart, onEnd, onAnswer })} />`. No audio and no agent
// here - the conversation itself is `@dudko.dev/agent-web-ui/voice-session`.
export {
  useVoiceChat,
  type UseVoiceChatOptions,
  type VoiceButtonPlace,
  type VoiceChat,
  type VoiceTasksPlace,
} from './voice/use-voice-chat.js'
// Voice turn by turn, in the ordinary chat: `<AgentChat voiceTurns={useVoiceTurns({ create })} />`.
export {
  useVoiceTurns,
  type UseVoiceTurnsOptions,
  type UseVoiceTurnsReturn,
  type VoiceTurnsChoice,
  type VoiceTurnsEngines,
} from './voice/use-voice-turns.js'
export {
  VoiceTurnsFace,
  VoiceTurnsSlot,
  voiceTurnsTitle,
  type VoiceTurnsFaceProps,
  type VoiceTurnsSlotProps,
} from './voice/VoiceTurnsFace.js'
export { TurnsWave, type TurnsWaveKind, type TurnsWaveProps } from './voice/TurnsWave.js'
export {
  VoiceTurnsSetupDialog,
  type VoiceTurnsSetupDialogProps,
} from './voice/VoiceTurnsDialogs.js'
export { VoiceButton, type VoiceButtonProps } from './voice/VoiceButton.js'
export {
  VoiceAutopilot,
  VoiceTimer,
  type VoiceAutopilotProps,
  type VoiceTimerProps,
} from './voice/VoiceHeader.js'
export { VoiceBar, type VoiceBarProps } from './voice/VoiceBar.js'
export { VoiceScreen, type VoiceScreenProps } from './voice/VoiceScreen.js'
export { VoiceStartDialog, type VoiceStartDialogProps } from './voice/VoiceStartDialog.js'
export { VoiceTasks, type VoiceTasksProps } from './voice/VoiceTasks.js'
export { VoiceApproval, type VoiceApprovalProps } from './voice/VoiceApproval.js'
export { SettledButton } from './voice/SettledButton.js'
export type { VoiceViewProps } from './voice/controls.js'
export type {
  VoiceLevels,
  VoiceLimits,
  VoiceMicrophoneHelp,
  VoiceStartChoice,
  VoiceWay,
} from './voice/shared.js'
export {
  formatVoiceClock,
  voicePhaseOf,
  voiceProblemOf,
  voiceViewStateOf,
  type VoiceChatTask,
  type VoicePhase,
  type VoiceProblem,
  type VoiceViewApproval,
  type VoiceViewState,
  type VoiceTurns,
  type VoiceTurnsSnapshot,
  type VoiceTurnsStatus,
} from '@dudko.dev/agent-web-ui/voice-session'
