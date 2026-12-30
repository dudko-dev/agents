/** A reader of spoken replies to approvals (`approvals.read`) that asks the chat's quick model. */

import type { IClosedQuestion } from '@dudko.dev/agent-web'
import type { AgentController } from '../controller.js'
import type { ReadApprovalReply, VoiceApprovalVerdict } from './approvals.js'

/** The reply is data. The choices are the verdicts of `ReadApprovalReply`. */
export const approvalReplyQuestion = (input: {
  question: string
  reply: string
}): IClosedQuestion => ({
  question:
    'A voice assistant asked the person for permission and heard the words below. Are they the answer, and which one? The microphone hears everybody near it: the words may be said to somebody else, also when there is a "yes" or a "no" in them.',
  options: [
    { id: 'allow', description: 'A clear yes to exactly this question.' },
    {
      id: 'deny',
      description: 'A no, a "wait", a "stop", or a wish to change what was asked about.',
    },
    { id: 'unclear', description: 'Said to the assistant, but neither a clear yes nor a no.' },
    {
      id: 'none',
      description: 'No answer: said to somebody else, or about something else altogether.',
    },
  ],
  context: `The question (JSON): ${JSON.stringify(input.question)}\nThe words heard (JSON): ${JSON.stringify(input.reply)}`,
})

const VERDICTS: readonly unknown[] = ['allow', 'deny', 'none']

/** `createVoiceChat({ approvals: { read: createApprovalReader(chat) } })`. */
export const createApprovalReader =
  (chat: Pick<AgentController, 'decide'>): ReadApprovalReply =>
  async (input, { signal }) => {
    const verdict = await chat.decide(approvalReplyQuestion(input), { signal })
    return VERDICTS.includes(verdict) ? (verdict as VoiceApprovalVerdict) : 'unclear'
  }
