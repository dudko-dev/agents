import type { VoiceApprovalLimits } from '@dudko.dev/agent-web-ui/voice-session'
import { PAGE_TOOL_SPECS } from './page-tools.ts'
import { DESTRUCTIVE_RULES } from './tools.ts'

/**
 * What the extension's two voice modes leave to the person (`AppHost.voiceApprovals`).
 *
 * A page that is open can play sound, and what it says can be "yes". So three kinds of cards are
 * answered by a press of their button only, in both voice modes: typing into a password, card or
 * one-time-code field (`<tool>_secret@<site>`), running code in a page (`page_run_js`, not in the
 * store's build) and closing a tab or a window. Every other card takes a spoken answer as in the web
 * app, and a spoken "no" declines any of them.
 */
export const needsPress = ({ name }: { name: string }): boolean => {
  const at = name.indexOf('@')
  // The browser's own tools ask under their names: closing cannot be undone.
  if (at < 0) return Object.hasOwn(DESTRUCTIVE_RULES, name)
  // A page tool asks under `<tool>@<site>`, and `_secret` marks a field whose value is a secret.
  const tool = name.slice(0, at)
  const specs: Readonly<Record<string, { kind: string }>> = PAGE_TOOL_SPECS
  return tool.endsWith('_secret') || (Object.hasOwn(specs, tool) && specs[tool]!.kind === 'code')
}

/**
 * `autopilotFollowsChat`: what the panel asks about when the person types, it asks about in a voice
 * mode too. The voice modes' autopilot runs something only while the chat's own mode is Auto.
 */
export const VOICE_APPROVALS: VoiceApprovalLimits = {
  needsPress,
  autopilotFollowsChat: true,
}
