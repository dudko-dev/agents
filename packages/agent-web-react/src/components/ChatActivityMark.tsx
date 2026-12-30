import { useState } from 'react'
import type { ReactNode } from 'react'
import type { ChatActivity } from '../hooks/use-agent.js'
import type { AgentLabels } from '../labels.js'
import { AlertIcon, QuestionIcon, SpinnerIcon } from './icons.js'

/** A chat's mark in words. */
export const chatActivityText = (activity: ChatActivity, L: AgentLabels): string =>
  activity === 'working'
    ? L.status.running
    : activity === 'waiting'
      ? L.appWaiting
      : activity === 'unseen'
        ? L.chatNewAnswer
        : L.failed

/** Its shape says it apart from the others, not only its colour. */
const shapeOf = (activity: ChatActivity): ReactNode =>
  activity === 'working' ? (
    <SpinnerIcon size={14} />
  ) : activity === 'waiting' ? (
    <QuestionIcon size={14} />
  ) : activity === 'failed' ? (
    <AlertIcon size={14} />
  ) : (
    <span className="awr-chatmark__dot" />
  )

/**
 * The mark of a chat: a small shape for the eye, words for a screen reader. Its place is there
 * with or without it, so nothing moves as it comes and goes; a mark that goes fades as the shape
 * it was.
 */
export const ChatActivityMark = ({
  activity,
  labels,
  children,
}: {
  activity: ChatActivity | undefined
  labels: AgentLabels
  /** A shape of the host's own in the built-in's place. */
  children?: ReactNode
}) => {
  const [last, setLast] = useState(activity)
  if (activity && activity !== last) setLast(activity)
  const shown = activity ?? last
  const text = activity && chatActivityText(activity, labels)
  return (
    <span className="awr-chatmark" data-activity={activity} data-shape={shown} title={text}>
      {shown && <span aria-hidden="true">{children ?? shapeOf(shown)}</span>}
      {text && <span className="awr-find__sr">{text}</span>}
    </span>
  )
}
