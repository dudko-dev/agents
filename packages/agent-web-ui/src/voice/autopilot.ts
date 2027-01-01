/**
 * What a conversation on autopilot does with a call the agent asks about. A SECURITY BOUNDARY:
 * `'run'` for a call that is the agent's to make - also one that cannot be undone: that is what
 * autopilot is - and `'ask'` whenever a person has to decide. With `announce`, what cannot be
 * undone or is not known to is `'announce'`: said aloud, then run unless the owner speaks.
 */

import type { ApprovalView } from '../types.js'

export type VoiceAutopilotStep =
  /** Allowed at once. */
  | 'run'
  /** Said aloud, then allowed after a wait in which nobody spoke (only with `announce`). */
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
  /** Announce what cannot be undone before it runs (default false). */
  announce?: boolean
  /** The request takes a press of its card: nothing but a person answers it (default false). */
  needsPress?: boolean
}

/**
 * What a host narrows of a voice mode's own answering of requests (`createVoiceChat`,
 * `createVoiceTurns`). Neither widens anything; without them nothing changes.
 */
export interface VoiceApprovalLimits {
  /**
   * `true` (or a throw): only a press of its card allows this request - no spoken yes, no
   * autopilot. In a conversation it is still asked aloud and a spoken no refuses it; turn by turn
   * leaves it to its card. For what a sound that is not the person's must never answer.
   */
  needsPress?: (request: ApprovalView) => boolean
  /**
   * The autopilot runs only what the chat's own `'autopilot'` mode would: in `'ask-writes'` every
   * request is the person's, and one they were asked in it stays theirs. For a host whose chat
   * mode decides what is asked (default false).
   */
  autopilotFollowsChat?: boolean
}

/** `needsPress` of a request; a host's function that throws keeps the press. */
export const voiceNeedsPress = (limits: VoiceApprovalLimits, request: ApprovalView): boolean => {
  try {
    return limits.needsPress?.(request) === true
  } catch {
    return true
  }
}

export const voiceAutopilotStep = (
  request: ApprovalView,
  {
    autopilot,
    mode,
    undoable,
    earlier,
    announce = false,
    needsPress = false,
  }: VoiceAutopilotContext,
): VoiceAutopilotStep => {
  if (!autopilot || earlier || needsPress) return 'ask'
  if (mode !== 'autopilot' && mode !== 'ask-writes') return 'ask'
  // A change of the app, an app's own call, a server's skill, an explicit rule, code under a
  // server's skill, a tool outside what a schedule's run was allowed: each is a person's to
  // decide. A read asked about is one of these too.
  if (request.change || request.app || request.skill || request.rule) return 'ask'
  if (request.mcpSkills?.length || request.beyondGrant || request.readOnly) return 'ask'
  return undoable || !announce ? 'run' : 'announce'
}

/**
 * The tools of the workspace's files (the core's `createFileTools`): counted as undoable, they
 * change nothing outside the page. A host that means otherwise gives its own `undoable`.
 */
export const VOICE_UNDOABLE_TOOLS: readonly string[] = ['fs_write', 'fs_delete']
