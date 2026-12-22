import { chatAsText, saveFailureReason, type AgentLabels } from '@dudko.dev/agent-web-ui'
import type { ChatMessage } from '@dudko.dev/agent-web-ui'
import { useState } from 'react'
import type { UseChatHistoryReturn } from '../hooks/use-chat-history.js'
import { XIcon } from './icons.js'

/** The chat's text as a file, where the clipboard refuses (or there is none). */
const download = (name: string, text: string): void => {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export interface UnsavedChatNoticeProps {
  history: UseChatHistoryReturn
  /** What the chat shows now - newer than the held copy of the open chat. */
  messages: ChatMessage[]
  labels: AgentLabels
}

/**
 * What a chat that could not be saved says, for as long as it is not: why (no room, a page out of
 * date, anything else), a copy of the text, and the way on. The open chat first, else one left for
 * another. A delete that failed is said under it.
 */
export const UnsavedChatNotice = ({ history, messages, labels: L }: UnsavedChatNoticeProps) => {
  // The messages that were copied: "Copied" stays only while they are what there is.
  const [copied, setCopied] = useState<ChatMessage[]>()
  const [trying, setTrying] = useState(false)
  const open = history.unsaved?.find((chat) => chat.chatId === history.currentId)
  const chat = open ?? history.unsaved?.[0]
  const { notDeleted } = history
  if (!chat && !notDeleted) return null

  const reason = chat && saveFailureReason(chat.error)
  const shown = open ? messages : chat?.messages
  const copy = async () => {
    if (!shown) return
    const text = chatAsText(shown, L.chatCopySpeakers)
    try {
      await navigator.clipboard.writeText(text)
      setCopied(shown)
    } catch {
      download('chat.txt', text)
    }
  }
  const retry = async () => {
    setTrying(true)
    try {
      await history.retrySave?.()
    } finally {
      setTrying(false)
    }
  }

  return (
    <>
      {chat && reason && (
        <div className="awr-notice awr-notice--warn awr-unsaved" role="alert" data-reason={reason}>
          <p className="awr-unsaved__text">
            {open ? L.chatUnsaved[reason] : L.chatUnsavedElsewhere(chat.title)}
          </p>
          <div className="awr-unsaved__actions">
            {!open && (
              <button
                type="button"
                className="awr-btn"
                onClick={() => void history.select(chat.chatId)}
              >
                {L.chatUnsavedOpen}
              </button>
            )}
            <button type="button" className="awr-btn" onClick={() => void copy()}>
              {copied && copied === shown ? L.chatCopied : L.chatCopy}
            </button>
            {reason === 'outdated' ? (
              <button type="button" className="awr-btn" onClick={() => location.reload()}>
                {L.chatPageReload}
              </button>
            ) : (
              <button
                type="button"
                className="awr-btn"
                disabled={trying}
                onClick={() => void retry()}
              >
                {L.chatSaveRetry}
              </button>
            )}
          </div>
        </div>
      )}
      {notDeleted && (
        <div className="awr-notice awr-notice--warn awr-unsaved" role="alert">
          <p className="awr-unsaved__text">{L.chatNotDeleted(notDeleted.title)}</p>
          <button
            type="button"
            className="awr-iconbtn"
            aria-label={L.dismiss}
            title={L.dismiss}
            onClick={history.dismissNotDeleted}
          >
            <XIcon size={14} />
          </button>
        </div>
      )}
    </>
  )
}
