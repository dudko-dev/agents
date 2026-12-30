import type { RunRefusal } from '../hooks/use-agent.js'
import type { AgentLabels } from '../labels.js'
import { XIcon } from './icons.js'

/** A chat that is being answered, as a notice names it. */
export interface AnsweringChat {
  id: string
  title: string
}

/**
 * Why no run may start now (`runRefusal()`), and what to do: the chats being answered, each a
 * button that opens it, to wait there or stop it.
 */
export const RunRefusalNotice = ({
  refusal,
  answering = [],
  onOpenChat,
  onDismiss,
  labels: L,
}: {
  refusal: RunRefusal
  answering?: AnsweringChat[]
  onOpenChat?: (id: string) => void
  onDismiss: () => void
  labels: AgentLabels
}) => (
  <div className="awr-notice awr-notice--warn awr-refusal" role="status">
    <span>
      {refusal.reason === 'device-busy'
        ? L.deviceModelBusy
        : refusal.reason === 'not-ready'
          ? L.notSentUnavailable
          : L.tooManyChatsAnswering(refusal.limit)}
      {onOpenChat && answering.length > 0 && (
        <span className="awr-notice__actions">
          {answering.map((chat) => (
            <button
              key={chat.id}
              type="button"
              className="awr-linkbtn awr-notice__action"
              onClick={() => onOpenChat(chat.id)}
            >
              {/* (One not listed yet, or with no saved chats, has no title.) */}
              {L.chatUnsavedOpen}: {chat.title || L.newChat}
            </button>
          ))}
        </span>
      )}
    </span>
    <button type="button" className="awr-iconbtn" aria-label={L.dismiss} onClick={onDismiss}>
      <XIcon size={14} />
    </button>
  </div>
)
