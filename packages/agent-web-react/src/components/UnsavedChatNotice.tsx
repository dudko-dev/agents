import { chatAsText, saveFailureReason, type AgentLabels } from '@dudko.dev/agent-web-ui'
import type { ChatMessage } from '@dudko.dev/agent-web-ui'
import { useState } from 'react'
import type { UnsavedChat, UseChatHistoryReturn } from '../hooks/use-chat-history.js'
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
 * date, anything else), a copy of the text, and the way on. One chat: its own words, the open one
 * or one left for another. Several: how many, each with its copy and the way back to it. What
 * "Try again" and a copy did is said under it. A delete that failed, and one that left the
 * agent's memory of the chat behind, have their own lines.
 */
export const UnsavedChatNotice = ({ history, messages, labels: L }: UnsavedChatNoticeProps) => {
  // The messages that were copied: "Copied" stays only while they are what there is.
  const [copied, setCopied] = useState<ChatMessage[]>()
  const [trying, setTrying] = useState(false)
  // What the last press came to, when the line alone would not show it.
  const [said, setSaid] = useState<'still' | { file: string }>()
  const held = history.unsaved ?? []
  const open = held.find((chat) => chat.chatId === history.currentId)
  const first = open ?? held[0]
  const { notDeleted, notForgotten } = history
  if (!first && !notDeleted && !notForgotten) return null

  const reasons = held.map((chat) => saveFailureReason(chat.error))
  // Several: what asks for a reload first, then what asks for room.
  const reason =
    held.length > 1
      ? ((['outdated', 'full'] as const).find((r) => reasons.includes(r)) ?? 'other')
      : first && saveFailureReason(first.error)
  const textOf = (chat: UnsavedChat) =>
    chat.chatId === history.currentId ? messages : chat.messages
  const copy = async (chat: UnsavedChat) => {
    const shown = textOf(chat)
    const text = chatAsText(shown, L.chatCopySpeakers)
    setSaid(undefined)
    try {
      await navigator.clipboard.writeText(text)
      setCopied(shown)
    } catch {
      download(L.chatFileName, text)
      setSaid({ file: L.chatFileName })
    }
  }
  const retry = async () => {
    setSaid(undefined)
    setTrying(true)
    try {
      // Resolves `false` while anything is still unsaved.
      if ((await history.retrySave?.()) === false) setSaid('still')
    } finally {
      setTrying(false)
    }
  }
  const openButton = (chat: UnsavedChat) =>
    chat.chatId !== history.currentId && (
      <button type="button" className="awr-btn" onClick={() => void history.select(chat.chatId)}>
        {L.chatUnsavedOpen}
      </button>
    )
  const copyButton = (chat: UnsavedChat) => (
    <button type="button" className="awr-btn" onClick={() => void copy(chat)}>
      {copied && copied === textOf(chat) ? L.chatCopied : L.chatCopy}
    </button>
  )
  const onward =
    reason === 'outdated' ? (
      <button type="button" className="awr-btn" onClick={() => location.reload()}>
        {L.chatPageReload}
      </button>
    ) : history.retrySave ? (
      <button type="button" className="awr-btn" disabled={trying} onClick={() => void retry()}>
        {L.chatSaveRetry}
      </button>
    ) : null
  const status =
    said === 'still' && reason
      ? `${L.chatStillUnsaved} ${L.chatSaveReasons[reason]}`
      : said && said !== 'still'
        ? L.chatCopiedFile(said.file)
        : ''

  return (
    <>
      {first && reason && (
        <div className="awr-notice awr-notice--warn awr-unsaved" data-reason={reason}>
          <div className="awr-unsaved__text" role="alert">
            <p>
              {held.length > 1
                ? L.chatUnsavedMany(held.length)
                : open
                  ? L.chatUnsaved[reason]
                  : L.chatUnsavedElsewhere(first.title)}
            </p>
            {/* The open chat's own words say what to do; these are about chats not on screen. */}
            {(held.length > 1 || !open) && reason === 'outdated' && <p>{L.chatReloadLoses}</p>}
            {held.length > 1 && reason === 'full' && <p>{L.chatSaveReasons.full}</p>}
          </div>
          {held.length > 1 ? (
            <>
              <ul className="awr-unsaved__list">
                {held.map((chat) => (
                  <li key={chat.chatId}>
                    <span className="awr-unsaved__title">{chat.title}</span>
                    {openButton(chat)}
                    {copyButton(chat)}
                  </li>
                ))}
              </ul>
              <div className="awr-unsaved__actions">{onward}</div>
            </>
          ) : (
            <div className="awr-unsaved__actions">
              {openButton(first)}
              {copyButton(first)}
              {onward}
            </div>
          )}
          <p className="awr-unsaved__status" role="status">
            {status}
          </p>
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
      {notForgotten && (
        <div className="awr-notice awr-notice--warn awr-unsaved" role="alert">
          <p className="awr-unsaved__text">{L.chatNotForgotten(notForgotten.title)}</p>
          <button
            type="button"
            className="awr-iconbtn"
            aria-label={L.dismiss}
            title={L.dismiss}
            onClick={history.dismissNotForgotten}
          >
            <XIcon size={14} />
          </button>
        </div>
      )}
    </>
  )
}
