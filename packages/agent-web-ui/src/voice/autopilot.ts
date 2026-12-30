/**
 * What a conversation on autopilot does with a call the agent asks about. A SECURITY BOUNDARY:
 * `'run'` only for what can be undone, `'announce'` (said aloud, then run unless the owner speaks)
 * for what cannot or is not known to, and `'ask'` whenever a person has to decide.
 */

import type { ApprovalView } from '../types.js'

export type VoiceAutopilotStep =
  /** Allowed at once. */
  | 'run'
  /** Said aloud, then allowed after a wait in which nobody spoke. */
  | 'announce'
  /** A question: the card, and a spoken yes. */
  | 'ask'

export interface VoiceAutopilotContext {
  /** The conversation's autopilot. */
  autopilot: boolean
  /** The chat's own mode (`approvalMode`): a stricter one than "ask about writes" is kept. */
  mode: 'autopilot' | 'ask-writes' | 'ask-all' | 'read-only'
  /** The call can be undone. */
  undoable: boolean
  /** It was asked before the conversation began: the person has the card in front of them. */
  earlier: boolean
}

export const voiceAutopilotStep = (
  request: ApprovalView,
  { autopilot, mode, undoable, earlier }: VoiceAutopilotContext,
): VoiceAutopilotStep => {
  if (!autopilot || earlier) return 'ask'
  if (mode !== 'autopilot' && mode !== 'ask-writes') return 'ask'
  // A change of the app, an app's own call, a server's skill, an explicit rule, code under a
  // server's skill: each is a person's to decide. A read asked about is one of these too.
  if (request.change || request.app || request.skill || request.rule) return 'ask'
  if (request.mcpSkills?.length || request.readOnly) return 'ask'
  return undoable ? 'run' : 'announce'
}

/**
 * The tools of the workspace's files (the core's `createFileTools`): counted as undoable, they
 * change nothing outside the page. A host that means otherwise gives its own `undoable`.
 */
export const VOICE_UNDOABLE_TOOLS: readonly string[] = ['fs_write', 'fs_delete']
