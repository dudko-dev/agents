/**
 * What `<AgentChat>` needs while several chats are answered at once (`backgroundRuns`).
 * @internal
 */
import type { ReactNode } from 'react'
import type { ElicitationPromptProps } from './ElicitationPrompt.js'
import type { UseAgentReturn } from '../hooks/use-agent.js'
import type { AgentLabels } from '../labels.js'
import type { AnsweringChat } from './RunRefusalNotice.js'

/**
 * The chats other than the shown one that are being answered, and those of them that wait for the
 * person. `title` names one.
 */
export const hiddenChatsOf = (
  agent: Partial<Pick<UseAgentReturn, 'chats'>>,
  title: (id: string) => string,
): { answering: AnsweringChat[]; waiting: AnsweringChat[] } => {
  const answering: AnsweringChat[] = []
  const waiting: AnsweringChat[] = []
  for (const [id, activity] of Object.entries(agent.chats ?? {})) {
    if (activity !== 'working' && activity !== 'waiting') continue
    const chat = { id, title: title(id) }
    answering.push(chat)
    if (activity === 'waiting') waiting.push(chat)
  }
  return { answering, waiting }
}

/** Said to a screen reader as a chat that is not shown starts to wait for the person. */
export const WaitingElsewhere = ({
  waiting,
  labels,
}: {
  waiting: AnsweringChat[]
  labels: AgentLabels
}) => (
  <span className="awr-find__sr awr-waiting-elsewhere" role="status">
    {waiting
      .map((c) => (c.title ? `${c.title}: ${labels.appWaiting}` : labels.appWaiting))
      .join('. ')}
  </span>
)

/**
 * The questions of the shown chat's run among all a connection's: one a run of another chat put
 * waits there. One without a run is the shown chat's.
 */
export const elicitationsOfChat = (
  elicitations: ElicitationPromptProps['elicitations'],
  agent: Partial<Pick<UseAgentReturn, 'elicitations' | 'messages'>>,
): ElicitationPromptProps['elicitations'] =>
  elicitations.filter(
    (asked) =>
      !asked.runId ||
      agent.elicitations?.some((known) => known.id === asked.id) ||
      agent.messages?.some((m) => m.runId === asked.runId),
  )

/**
 * The cards that ask the person, as one chat's: named after it, and drawn anew for another one, so
 * that a card never turns into the next chat's under the pointer.
 */
export const ChatCards = ({
  chat,
  title,
  children,
}: {
  chat: string
  /** The chat's name over the cards; none while nothing is asked. */
  title?: string
  children: ReactNode
}) => (
  <div key={chat} className="awr-cards">
    {title && (
      <div className="awr-cards__chat" dir="auto" title={title}>
        {title}
      </div>
    )}
    {children}
  </div>
)
