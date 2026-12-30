import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ChatSearchHit, ChatSearchProvider, ChatSummary } from '@dudko.dev/agent-web-ui'
import type { ChatActivity } from '../hooks/use-agent.js'
import type { UseChatHistoryReturn } from '../hooks/use-chat-history.js'
import { useSearch } from '../hooks/use-search.js'
import { useLabels, type AgentLabelsOverride } from '../labels.js'
import { ChatActivityMark } from './ChatActivityMark.js'
import { PlusIcon, XIcon } from './icons.js'
import { SearchField } from './SearchField.js'
import { announcementOf, ChatSearchResults, useResultKeys } from './SearchResults.js'
import { useKept, useSearchSwap } from './SearchSwap.js'

export interface ChatHistoryListProps {
  /** From `useChatHistory(agent)`. */
  history: UseChatHistoryReturn
  title?: ReactNode
  /** Disable switching (e.g. while a run is in flight). */
  disabled?: boolean
  /**
   * Render an entry yourself; `fallback` is the built-in `<li>` — return it, or your own `<li>`.
   * `activity`: what goes on in the chat (`history.activity`).
   */
  renderChat?: (
    chat: ChatSummary,
    active: boolean,
    fallback: ReactNode,
    activity?: ChatActivity,
  ) => ReactNode
  /** Format an entry's time (default: locale date + time). */
  formatTime?: (ms: number) => string
  labels?: AgentLabelsOverride
  className?: string
  /**
   * Put at the end of the panel's header row, after "New chat". `<AgentChat>` passes the panel's
   * close button (×) here on a narrow chat; a component of your own that replaces this one
   * (`components.HistoryList`) receives it too.
   */
  headerEnd?: ReactNode
  /**
   * The search field at the top of the panel (default true). `false`: no field, no keys taken,
   * no chat read.
   */
  showChatSearch?: boolean
  /**
   * A search of your own in place of the built-in one (`history.search`, over the saved chats on
   * this device). Without either there is no field.
   */
  chatSearch?: ChatSearchProvider
  /**
   * A result of the search was opened: its chat is shown now (selected, or it was already).
   * `found`: the message it was found in and the words drawn marked, to bring into view -
   * `<AgentChat>` does. Absent for a chat found by its title.
   */
  onOpenResult?: (chatId: string, found?: { messageId: string; words?: string }) => void
  /**
   * Mark each chat by what goes on in it while several are answered (`history.activity`):
   * answering, waiting for you, a new answer, failed (default true). The open button says it to a
   * screen reader too.
   */
  showChatActivity?: boolean
  /** A shape of your own for a chat's mark, in the built-in's reserved place. */
  renderChatActivity?: (activity: ChatActivity, chat: ChatSummary) => ReactNode
  /**
   * Asked before a chat that is still being answered is deleted (default: `window.confirm` with
   * `labels.deleteAnsweringChat`). Resolve `false` to keep it.
   */
  confirmDeleteAnswering?: (chat: ChatSummary) => boolean | Promise<boolean>
}

const defaultTime = (ms: number): string => {
  const d = new Date(ms)
  const today = new Date().toDateString() === d.toDateString()
  return today
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString()
}

/** The saved conversations: a "New chat" button, then one row per chat (newest first). */
export const ChatHistoryList = ({
  history,
  title,
  disabled,
  renderChat,
  formatTime = defaultTime,
  labels,
  className,
  headerEnd,
  showChatSearch = true,
  chatSearch,
  onOpenResult,
  showChatActivity = true,
  renderChatActivity,
  confirmDeleteAnswering,
}: ChatHistoryListProps) => {
  const L = useLabels(labels)
  const activity = history.activity
  // Read at the click: asking says the newest, and a row is not drawn again for it.
  const confirmRef = useRef(confirmDeleteAnswering)
  useEffect(() => {
    confirmRef.current = confirmDeleteAnswering
  })
  const provider = showChatSearch ? (chatSearch ?? history.search) : undefined
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const found = useSearch(query, provider, history.revision ?? history.chats)
  // The built-in search reads the store: a chat this list no longer has goes at once.
  const run = useMemo(() => {
    if (chatSearch || !found.hits.length) return found
    const listed = new Set(history.chats.map((c) => c.id))
    return { ...found, hits: found.hits.filter((h) => listed.has(h.id)) }
  }, [found, chatSearch, history.chats])
  const searching = Boolean(provider && query.trim() && (run.query || run.slow))
  const swap = useSearchSwap(searching, inputRef)
  const drawn = useKept(run, searching)
  const keys = useResultKeys(swap.resultsRef, inputRef, () => setQuery(''))

  // The list itself is not drawn again for a letter typed into the search above it.
  const rows = useMemo(
    () => (
      <ul className="awr-history__list">
        {history.chats.map((c) => {
          const active = c.id === history.currentId
          const goesOn = activity?.[c.id]
          const marked = showChatActivity && activity !== undefined
          const answering = goesOn === 'working' || goesOn === 'waiting'
          const row = (
            <li key={c.id} className={`awr-history__item${active ? ' is-active' : ''}`}>
              <button
                type="button"
                className={`awr-history__open${marked ? ' has-mark' : ''}`}
                onClick={() => void history.select(c.id)}
                disabled={disabled || active}
                aria-current={active ? 'true' : undefined}
              >
                <span className="awr-history__title">{c.title}</span>
                <span className="awr-history__meta">
                  {formatTime(c.updatedAt)} · {L.messagesCount(c.messageCount)}
                </span>
                {marked && (
                  <ChatActivityMark activity={goesOn} labels={L}>
                    {goesOn ? renderChatActivity?.(goesOn, c) : undefined}
                  </ChatActivityMark>
                )}
              </button>
              <button
                type="button"
                className="awr-iconbtn awr-history__delete"
                aria-label={`${L.deleteChat}: ${c.title}`}
                title={L.deleteChat}
                onClick={() => {
                  if (!answering) return void history.remove(c.id)
                  const ask =
                    confirmRef.current ??
                    (() => window.confirm(`${c.title}\n\n${L.deleteAnsweringChat}`))
                  void Promise.resolve(ask(c)).then((yes) =>
                    yes ? history.remove(c.id) : undefined,
                  )
                }}
                // (Written in another tab now: deleted here, its next save would bring it back.)
                disabled={disabled || c.id === history.answeredElsewhere}
              >
                <XIcon size={14} />
              </button>
            </li>
          )
          return renderChat ? (
            <Fragment key={c.id}>{renderChat(c, active, row, goesOn)}</Fragment>
          ) : (
            row
          )
        })}
      </ul>
    ),
    [
      history.chats,
      history.currentId,
      history.select,
      history.remove,
      history.answeredElsewhere,
      disabled,
      renderChat,
      formatTime,
      L,
      activity,
      showChatActivity,
      renderChatActivity,
    ],
  )

  const openResult = async (hit: ChatSearchHit) => {
    // The open chat is not read again: it is what is on the screen.
    if (hit.id !== history.currentId && (await history.select(hit.id)) === false) return
    const words = hit.snippet?.ranges.map(([s, e]) => hit.snippet!.text.slice(s, e)).join(' ')
    onOpenResult?.(
      hit.id,
      hit.messageId === undefined ? undefined : { messageId: hit.messageId, words },
    )
  }

  return (
    <div className={['awr-history', className].filter(Boolean).join(' ')}>
      <div className="awr-panel__head">
        <span className="awr-panel__title">{title ?? L.history}</span>
        <button
          type="button"
          className="awr-btn awr-btn--ghost awr-history__new"
          onClick={history.newChat}
          disabled={disabled}
        >
          <PlusIcon size={14} /> {L.newChat}
        </button>
        {headerEnd}
      </div>
      {provider && (
        <>
          <SearchField
            value={query}
            onChange={setQuery}
            label={L.searchChats}
            clearLabel={L.searchClear}
            inputRef={inputRef}
            onArrowDown={keys.focusFirst}
            onEnter={keys.openFirst}
          />
          <span className="awr-find__sr" role="status" aria-live="polite">
            {searching ? announcementOf(run, L) : ''}
          </span>
        </>
      )}
      <div className="awr-find__swap">
        <div ref={swap.listRef} className={swap.list.className} hidden={swap.list.hidden}>
          {!history.loading && history.chats.length === 0 && (
            <div className="awr-panel__empty">{L.historyEmpty}</div>
          )}
          {rows}
        </div>
        {swap.results && (
          <div ref={swap.resultsRef} className={swap.results.className} onKeyDown={keys.onKeyDown}>
            <ChatSearchResults
              run={drawn}
              currentId={history.currentId}
              disabled={disabled}
              formatTime={formatTime}
              onOpen={(hit) => void openResult(hit)}
              labels={L}
            />
          </div>
        )}
      </div>
    </div>
  )
}
