/**
 * The results of the panels' searches. Everything shown here - a title, a message's line, a file's
 * name - is untrusted text and is drawn as text: the marks are elements made here, never markup of
 * the text.
 */
import {
  Fragment,
  memo,
  useCallback,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import {
  highlightParts,
  rangesWithin,
  rootOf,
  type AgentLabels,
  type ChatSearchHit,
  type FileSearchHit,
  type SearchSnippet,
  type TextRange,
} from '@dudko.dev/agent-web-ui'
import { BeforeFiles } from './BeforeFiles.js'
import { createNameCutter, CutName, type NameCutter } from './CutName.js'
import { useFlip } from './flip.js'
import { DownloadIcon, FileIcon, XIcon } from './icons.js'
import type { SearchRun } from '../hooks/use-search.js'

/** `text` with the found places marked. */
export const Highlighted = ({ text, ranges }: { text: string; ranges: readonly TextRange[] }) => (
  <>
    {highlightParts(text, ranges).map((part, i) =>
      part.mark ? (
        <mark key={i} className="awr-find__mark">
          {part.text}
        </mark>
      ) : (
        part.text
      ),
    )}
  </>
)

const Snippet = ({ snippet }: { snippet: SearchSnippet }) => (
  <span className="awr-find__snippet">
    <Highlighted text={snippet.text} ranges={snippet.ranges} />
  </span>
)

const rowsOf = (root: HTMLElement | null): HTMLElement[] =>
  root ? [...root.querySelectorAll<HTMLElement>('li:not([data-awr-ghost]) [data-search-nav]')] : []

/**
 * The keys of a list of results: ↓ / ↑ between the rows, ↑ on the first and Esc back to the
 * field (Esc clears it). Returns what the field needs to get here.
 */
export const useResultKeys = (
  ref: RefObject<HTMLDivElement | null>,
  inputRef: RefObject<HTMLInputElement | null>,
  clear: () => void,
) => {
  const focusFirst = () => rowsOf(ref.current)[0]?.focus()
  const openFirst = () => rowsOf(ref.current)[0]?.click()
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      clear()
      inputRef.current?.focus({ preventScroll: true })
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const rows = rowsOf(ref.current)
    const active = ref.current && rootOf(ref.current).activeElement
    const at = rows.indexOf(active as HTMLElement)
    if (at < 0) return
    e.preventDefault()
    const next = at + (e.key === 'ArrowDown' ? 1 : -1)
    if (next < 0) inputRef.current?.focus()
    else rows[Math.min(next, rows.length - 1)]!.focus()
  }
  return { focusFirst, openFirst, onKeyDown }
}

/** What a screen reader is told of a search: how many, or that there is nothing - once it ended. */
export const announcementOf = (run: SearchRun<unknown>, L: AgentLabels): string => {
  if (!run.done) return run.slow ? L.searching : ''
  const found = run.hits.length
    ? L.searchResults(run.hits.length)
    : run.unread
      ? ''
      : L.searchNothing
  return [found, run.unread ? L.searchUnread : ''].filter(Boolean).join('. ')
}

/** The line under the results: searching, nothing found, not all read. */
const Status = ({ run, L }: { run: SearchRun<unknown>; L: AgentLabels }) => {
  const [key, text] =
    !run.done && run.slow
      ? ['searching', L.searching]
      : run.done && run.unread
        ? ['unread', L.searchUnread]
        : run.done && !run.hits.length
          ? ['nothing', L.searchNothing]
          : []
  return key ? (
    <div
      key={key}
      className={`awr-find__status awr-find__status--${key}`}
      data-flip={`status:${key}`}
    >
      {text}
    </div>
  ) : null
}

const Section = ({
  id,
  title,
  files,
  children,
}: {
  id: string
  title: string
  files?: boolean
  children: ReactNode
}) => (
  <>
    <div className="awr-find__section" data-flip={`section:${id}`}>
      {title}
    </div>
    <ul className={`awr-find__rows${files ? ' awr-find__rows--files' : ''}`} aria-label={title}>
      {children}
    </ul>
  </>
)

export interface ChatSearchResultsProps {
  run: SearchRun<ChatSearchHit>
  currentId: string
  disabled?: boolean
  formatTime: (ms: number) => string
  onOpen: (hit: ChatSearchHit) => void
  labels: AgentLabels
}

/**
 * The same function at every render, calling the latest `fn`: a row drawn once is not drawn again
 * because the panel around it was.
 */
const useStable = <A extends unknown[]>(fn: (...args: A) => void): ((...args: A) => void) => {
  const latest = useRef(fn)
  latest.current = fn
  return useCallback((...args: A) => latest.current(...args), [])
}

// Hundreds of rows: results arrive in parts, and a row already drawn is left alone.
const ChatRow = memo(function ChatRow({
  hit,
  active,
  disabled,
  formatTime,
  onOpen,
  labels: L,
}: {
  hit: ChatSearchHit
  active: boolean
  disabled: boolean
  formatTime: (ms: number) => string
  onOpen: (hit: ChatSearchHit) => void
  labels: AgentLabels
}) {
  return (
    <li data-flip={`chat:${hit.id}`} className={`awr-find__item${active ? ' is-active' : ''}`}>
      <button
        type="button"
        className="awr-find__hit"
        data-search-nav=""
        aria-current={active ? 'true' : undefined}
        disabled={disabled}
        onClick={() => onOpen(hit)}
      >
        <span className="awr-find__title">
          <Highlighted text={hit.title} ranges={hit.titleRanges} />
        </span>
        {hit.snippet && <Snippet snippet={hit.snippet} />}
        <span className="awr-find__meta">
          {formatTime(hit.updatedAt)} ·{' '}
          {hit.matches === undefined
            ? L.messagesCount(hit.messageCount)
            : L.searchMatches(hit.matches)}
        </span>
      </button>
    </li>
  )
})

export const ChatSearchResults = ({
  run,
  currentId,
  disabled,
  formatTime,
  onOpen,
  labels: L,
}: ChatSearchResultsProps) => {
  const ref = useRef<HTMLDivElement>(null)
  const take = useFlip(ref, run.query)
  const open = useStable(onOpen)
  const row = (hit: ChatSearchHit) => (
    <ChatRow
      key={hit.id}
      hit={hit}
      active={hit.id === currentId}
      disabled={Boolean(disabled) && hit.id !== currentId}
      formatTime={formatTime}
      onOpen={open}
      labels={L}
    />
  )
  const titles = run.hits.filter((h) => h.found === 'title')
  const said = run.hits.filter((h) => h.found === 'messages')
  return (
    // A new object every time: the places are read before every change.
    <BeforeFiles files={{}} take={take}>
      <div ref={ref} className="awr-find__found">
        {titles.length > 0 && (
          <Section id="title" title={L.searchInTitle(titles.length)}>
            {titles.map(row)}
          </Section>
        )}
        {said.length > 0 && (
          <Section id="messages" title={L.searchInMessages(said.length)}>
            {said.map(row)}
          </Section>
        )}
        <Status run={run} L={L} />
      </div>
    </BeforeFiles>
  )
}

/** A path as its name and its folder, each with its marks. */
const placeOf = (hit: FileSearchHit) => {
  const slash = hit.path.lastIndexOf('/')
  return {
    name: hit.path.slice(slash + 1),
    nameRanges: rangesWithin(hit.pathRanges, slash + 1, hit.path.length),
    folder: hit.path.slice(1, Math.max(1, slash)),
    folderRanges: rangesWithin(hit.pathRanges, 1, Math.max(1, slash)),
  }
}

export interface FileSearchResultsProps {
  run: SearchRun<FileSearchHit>
  /** Hits that came after the list was drawn (a file written meanwhile): listed under it all. */
  late?: ReadonlySet<string>
  /** The path whose preview is open. */
  openPath?: string
  /** The preview's `<li>` under a row, while there is one. */
  under?: (path: string) => ReactNode
  /** The id of the preview a row opens, while there is one. */
  controls?: (path: string) => string | undefined
  onOpen: (path: string, row: HTMLElement | null) => void
  onDownload: (path: string) => void
  onRemove?: (path: string) => void
  labels: AgentLabels
}

const itemClass = (active: boolean) => `awr-find__item${active ? ' is-active' : ''}`

/** A file's name: with something to mark, whole and marked; else on one line, as in the tree. */
const NameOf = ({
  name,
  ranges,
  cutter,
}: {
  name: string
  ranges: readonly TextRange[]
  cutter: NameCutter
}) =>
  ranges.length ? (
    <span className="awr-find__name" dir="auto">
      <Highlighted text={name} ranges={ranges} />
    </span>
  ) : (
    <CutName name={name} cutter={cutter} />
  )

interface FileRowProps {
  hit: FileSearchHit
  active: boolean
  controls?: string
  cutter: NameCutter
  onOpen: (path: string, row: HTMLElement | null) => void
  labels: AgentLabels
}

const FileNameRow = memo(function FileNameRow({
  hit,
  active,
  controls,
  cutter,
  onOpen,
  onDownload,
  onRemove,
  labels: L,
}: FileRowProps & {
  onDownload: (path: string) => void
  onRemove?: (path: string) => void
}) {
  const at = placeOf(hit)
  return (
    <li data-flip={`file:${hit.path}`} data-path={hit.path} className={itemClass(active)}>
      <button
        type="button"
        className="awr-find__open"
        data-search-nav=""
        aria-expanded={active}
        aria-controls={controls}
        title={`${L.preview}: ${hit.path}`}
        onClick={(e) => onOpen(hit.path, e.currentTarget.closest('li'))}
      >
        <FileIcon size={14} />
        <span className="awr-find__place">
          <NameOf name={at.name} ranges={at.nameRanges} cutter={cutter} />
          {at.folder && (
            <span className="awr-find__folder" dir="auto">
              <Highlighted text={at.folder} ranges={at.folderRanges} />
            </span>
          )}
        </span>
      </button>
      <button
        type="button"
        className="awr-iconbtn"
        aria-label={`${L.download} ${hit.path}`}
        title={L.download}
        onClick={() => onDownload(hit.path)}
      >
        <DownloadIcon size={14} />
      </button>
      {onRemove && (
        <button
          type="button"
          className="awr-iconbtn"
          aria-label={`${L.delete} ${hit.path}`}
          title={L.delete}
          onClick={() => onRemove(hit.path)}
        >
          <XIcon size={14} />
        </button>
      )}
    </li>
  )
})

const FileTextRow = memo(function FileTextRow({
  hit,
  active,
  controls,
  cutter,
  onOpen,
  labels: L,
}: FileRowProps) {
  const at = placeOf(hit)
  return (
    <li data-flip={`file:${hit.path}`} data-path={hit.path} className={itemClass(active)}>
      <button
        type="button"
        className="awr-find__hit"
        data-search-nav=""
        aria-expanded={active}
        aria-controls={controls}
        title={`${L.preview}: ${hit.path}`}
        onClick={(e) => onOpen(hit.path, e.currentTarget.closest('li'))}
      >
        <span className="awr-find__title awr-find__title--file">
          <NameOf name={at.name} ranges={at.nameRanges} cutter={cutter} />
        </span>
        {hit.snippet && <Snippet snippet={hit.snippet} />}
        {at.folder && (
          <span className="awr-find__meta">
            <Highlighted text={at.folder} ranges={at.folderRanges} />
          </span>
        )}
      </button>
    </li>
  )
})

export const FileSearchResults = ({
  run,
  late,
  openPath,
  under,
  controls,
  onOpen,
  onDownload,
  onRemove,
  labels: L,
}: FileSearchResultsProps) => {
  const ref = useRef<HTMLDivElement>(null)
  const take = useFlip(ref, run.query)
  // One cutter for each kind of row: it measures with the font of its names.
  const [cutters] = useState(() => ({ name: createNameCutter(), text: createNameCutter() }))
  const open = useStable(onOpen)
  const download = useStable(onDownload)
  const remove = useStable((path: string) => onRemove?.(path))
  const listed = late?.size ? run.hits.filter((h) => !late.has(h.path)) : run.hits
  const names = listed.filter((h) => h.found === 'name')
  const texts = listed.filter((h) => h.found === 'text')
  const added = late?.size ? run.hits.filter((h) => late.has(h.path)) : []
  const rows = (hit: FileSearchHit) => {
    const common = {
      hit,
      active: hit.path === openPath,
      controls: controls?.(hit.path),
      cutter: cutters[hit.found],
      onOpen: open,
      labels: L,
    }
    return (
      <Fragment key={hit.path}>
        {hit.found === 'name' ? (
          <FileNameRow {...common} onDownload={download} onRemove={onRemove && remove} />
        ) : (
          <FileTextRow {...common} />
        )}
        {under?.(hit.path)}
      </Fragment>
    )
  }
  return (
    // A new object every time: the places are read before every change.
    <BeforeFiles files={{}} take={take}>
      <div ref={ref} className="awr-find__found">
        {names.length > 0 && (
          <Section id="name" title={L.searchByName(names.length)} files>
            {names.map(rows)}
          </Section>
        )}
        {texts.length > 0 && (
          <Section id="text" title={L.searchInText(texts.length)}>
            {texts.map(rows)}
          </Section>
        )}
        {added.length > 0 && (
          <ul
            className="awr-find__rows awr-find__rows--late"
            aria-label={L.searchResults(added.length)}
          >
            {added.map(rows)}
          </ul>
        )}
        <Status run={run} L={L} />
      </div>
    </BeforeFiles>
  )
}
