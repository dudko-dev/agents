import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { CSSProperties, InputHTMLAttributes, ReactNode } from 'react'
import type { VirtualFile, VirtualFileInfo, VirtualFileSystem } from '@dudko.dev/agent-web'
import {
  fileKindOf,
  fileNameOf,
  fileTreeOf,
  foldersOfPath,
  initialOpenFolders,
  isEventInside,
  searchFiles,
  type FileFolderNode,
  type FileSearchHit,
  type FileSearchProvider,
} from '@dudko.dev/agent-web-ui'
import { archiveName, ZIP_LIMITS, zipFiles, ZipError } from '@dudko.dev/agent-web-ui/zip'
import { useSearch, useSteadyRun } from '../hooks/use-search.js'
import { useVirtualFiles } from '../hooks/use-virtual-files.js'
import { useLabels, type AgentLabels, type AgentLabelsOverride } from '../labels.js'
import { FilePreview, type HtmlPreviewOptions } from './FileChips.js'
import {
  ChevronIcon,
  DownloadIcon,
  FileIcon,
  FolderIcon,
  MoreIcon,
  PlusIcon,
  XIcon,
} from './icons.js'
import { ImageThumb } from './ImageViewer.js'
import { useMenuKeys } from './menu-keys.js'
import { useExitGhosts } from './presence.js'
import {
  heightTransitionMs,
  holdRow,
  pinRow,
  placeInView,
  Reveal,
  showRow,
  watchScrolling,
} from './Reveal.js'
import { BeforeFiles } from './BeforeFiles.js'
import { createNameCutter, CutName } from './CutName.js'
import { SearchField } from './SearchField.js'
import { announcementOf, FileSearchResults, useResultKeys } from './SearchResults.js'
import { useKept, useSearchSwap } from './SearchSwap.js'

export interface FilesPanelProps {
  /** The workspace (the core's `VirtualFileSystem`). */
  files: VirtualFileSystem
  /** Only list paths under this prefix (default '/'). */
  prefix?: string
  title?: ReactNode
  /** Upload button (default true). */
  allowUpload?: boolean
  /** Delete buttons, and "Delete all files" in the menu (default true). */
  allowDelete?: boolean
  /** Directory uploads go to (default '/uploads'). */
  uploadDir?: string
  /**
   * The files picked for upload, to store them yourself (a size cap, a name of your own) instead
   * of the panel writing them into `uploadDir`.
   */
  onUpload?: (files: File[]) => void | Promise<void>
  /** Attributes of the upload button's hidden file input (`accept`, a test id). */
  uploadInputProps?: InputHTMLAttributes<HTMLInputElement> & Record<`data-${string}`, string>
  /** The header's "⋯": download all as a ZIP, delete all (default true). */
  showMenu?: boolean
  /** The line under the list saying that the files stay on this device (default true). */
  showNote?: boolean
  /**
   * The files grouped by their folders, each opening and closing (default true); false: one list
   * with each file's full path.
   */
  folders?: boolean
  /**
   * The folders a person opened or closed, by path (`/reports`), as kept before; the others are
   * open when there are few files, else only the one with the newest file.
   */
  openFolders?: Readonly<Record<string, boolean>>
  /** A folder was opened or closed (by the person, or for a new file): keep these. */
  onOpenFoldersChange?: (openFolders: Record<string, boolean>) => void
  /** A file to bring into view, its folders opened; a new `openRequest` does it again. */
  initialPath?: string
  openRequest?: number
  /**
   * How an `.html` file is previewed: in a sandboxed frame without network, scripts off (default
   * `{}`); `{ scripts: true }` lets its inline scripts run; `false` shows it as source only.
   */
  htmlPreview?: HtmlPreviewOptions | false
  /** A problem of your own to say under the header (an upload you refused). */
  notice?: ReactNode
  /** Called when a file row is clicked (in addition to the preview). */
  onOpen?: (file: VirtualFileInfo) => void
  /** What to say when a delete failed (the file is still there). Default: the error's message. */
  removeErrorText?: (path: string, error: unknown) => ReactNode
  /** Render a row yourself; `fallback` is the built-in `<li>` — return it, or your own `<li>`. */
  renderFile?: (file: VirtualFileInfo, fallback: ReactNode) => ReactNode
  labels?: AgentLabelsOverride
  className?: string
  /**
   * Put at the end of the panel's header row. `<AgentChat>` passes the panel's close button (×)
   * here on a narrow chat; a component of your own that replaces this one
   * (`components.FilesPanel`) receives it too.
   */
  headerEnd?: ReactNode
  /**
   * The search field at the top of the panel (default true). `false`: no field, no keys taken,
   * no file read.
   */
  showFileSearch?: boolean
  /**
   * A search of your own in place of the built-in one (`searchFiles` over `files`, on this
   * device). Its hits are rows of this panel: a `path` the panel lists opens, downloads and
   * deletes as its row does.
   */
  fileSearch?: FileSearchProvider
}

/** What an open file shows, read at `stamp` (the file's `updatedAt`). */
type Preview = { path: string; stamp: number } & (
  | { kind: 'image'; src: string }
  | { kind: 'text'; text: string }
  | { kind: 'html'; file: VirtualFile }
)

const PREVIEW_CHARS = 20_000

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** A picture decoded before it is shown: its preview opens at its full height, nothing jumps. */
const decoded = (src: string): Promise<void> => {
  if (typeof Image === 'undefined') return Promise.resolve()
  const image = new Image()
  image.src = src
  return typeof image.decode === 'function' ? image.decode().catch(() => {}) : Promise.resolve()
}

const save = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  // The download has the blob by now; the URL is not needed after it started.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** The header's "⋯" and its menu. */
const FilesMenu = ({
  busy,
  onDownload,
  onDelete,
  L,
}: {
  busy: boolean
  onDownload: () => void
  onDelete?: () => void
  L: AgentLabels
}) => {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const keys = useMenuKeys(open, menu, button, () => setOpen(false))
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!isEventInside(e, root.current)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  const pick = (act: () => void) => {
    setOpen(false)
    button.current?.focus()
    act()
  }
  return (
    <div ref={root} className="awr-filesmenu">
      <button
        ref={button}
        type="button"
        className="awr-iconbtn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-busy={busy || undefined}
        aria-label={L.filesMenu}
        title={L.filesMenu}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          e.preventDefault()
          setOpen(true)
        }}
      >
        <MoreIcon size={16} />
      </button>
      {open && (
        <div
          ref={menu}
          className="awr-menu awr-menu--panel"
          role="menu"
          aria-label={L.filesMenu}
          onKeyDown={(e) => {
            if (e.key === 'Tab') return setOpen(false)
            keys(e)
          }}
        >
          <button
            type="button"
            role="menuitem"
            className="awr-menu__item"
            disabled={busy}
            onClick={() => pick(onDownload)}
          >
            <DownloadIcon size={14} />
            {L.filesDownloadAll}
          </button>
          {onDelete && (
            <button
              type="button"
              role="menuitem"
              className="awr-menu__item awr-menu__item--danger"
              onClick={() => pick(onDelete)}
            >
              <XIcon size={14} />
              {L.filesDeleteAll}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * The previews of one list of files (the panel's own, or a search's results): the open file, what
 * each preview on screen shows (a closing one too), and the pressed row kept where it is.
 */
const usePreviews = (
  fs: { files: VirtualFileInfo[]; loading: boolean },
  read: (file: VirtualFileInfo) => Promise<Preview | undefined>,
) => {
  const [openPath, setOpenPath] = useState<string | undefined>()
  const [shown, setShown] = useState<ReadonlyMap<string, Preview>>(new Map())
  // The file asked for last: an earlier one that reads slower does not take its place.
  const wanted = useRef<string | undefined>(undefined)
  const moving = useRef<{ row: HTMLElement; from: number } | undefined>(undefined)
  const stopMoving = useRef<(() => void) | undefined>(undefined)

  const close = () => {
    wanted.current = undefined
    setOpenPath(undefined)
  }

  /** Open `file`'s preview under `row`, or close it. */
  const toggle = async (file: VirtualFileInfo, row: HTMLElement | null) => {
    if (openPath === file.path) return close()
    wanted.current = file.path
    const preview = await read(file)
    if (wanted.current !== file.path) return
    if (!preview) return setOpenPath(undefined)
    if (row) moving.current = { row, from: row.getBoundingClientRect().top }
    setShown((all) => new Map(all).set(file.path, preview))
    setOpenPath(file.path)
  }

  // The clicked row stays where it is while what is above it closes, and what opens under it is
  // brought into view.
  useIsoLayoutEffect(() => {
    const move = moving.current
    moving.current = undefined
    if (!move || !openPath) return
    stopMoving.current?.()
    const reveal = move.row.nextElementSibling?.querySelector<HTMLElement>('.awr-reveal')
    stopMoving.current = holdRow(
      move.row,
      move.from,
      (reveal?.firstElementChild as HTMLElement | null | undefined) ?? null,
      reveal ? heightTransitionMs(reveal) : 0,
    )
  }, [openPath])
  useEffect(() => () => stopMoving.current?.(), [])

  // A preview whose file went away closes; one whose file was written again is read again.
  useEffect(() => {
    if (fs.loading) return
    const byPath = new Map(fs.files.map((f) => [f.path, f]))
    if (openPath && !byPath.has(openPath)) setOpenPath(undefined)
    if ([...shown.keys()].some((path) => !byPath.has(path)))
      setShown((all) => new Map([...all].filter(([path]) => byPath.has(path))))
    for (const [path, preview] of shown) {
      const file = byPath.get(path)
      if (!file || file.updatedAt === preview.stamp) continue
      void read(file).then((next) => {
        if (next) setShown((all) => (all.has(path) ? new Map(all).set(path, next) : all))
      })
    }
  }, [fs.files])

  const drop = (path: string) =>
    setShown((all) => {
      const next = new Map(all)
      next.delete(path)
      return next
    })

  /** Nothing is open any more, at once. */
  const reset = () => {
    stopMoving.current?.()
    close()
    setShown((all) => (all.size ? new Map() : all))
  }

  return { openPath, shown, toggle, close, drop, reset, stopMoving }
}

/** A hit's path names it. */
const pathOf = (hit: FileSearchHit) => hit.path

/** An `.html` file's preview unless the host says otherwise (one object: rows are kept by it). */
const HTML_PREVIEW: HtmlPreviewOptions = {}

/** What leaves the list softly (`useExitGhosts`). */
const ROW_KINDS = ['.awr-filelist__item', '.awr-filelist__folder', '.awr-filelist__preview']

const depthStyle = (depth: number) => ({ '--awr-depth': depth }) as CSSProperties

/** A folder of the tree: its header, and what is in it opening under it. */
const Folder = ({
  node,
  depth,
  open,
  onToggle,
  id,
  L,
  children,
}: {
  node: FileFolderNode<VirtualFileInfo>
  depth: number
  open: boolean
  onToggle: () => void
  id: string
  L: AgentLabels
  /** Its rows, asked for only while they are on the page. */
  children: () => ReactNode
}) => {
  // Its rows are on the page while it is open, and while it closes.
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  // What is open at the first paint does not animate.
  const first = useRef(true)
  useEffect(() => {
    first.current = false
  }, [])
  return (
    <li className={`awr-filelist__folder${open ? ' is-open' : ''}`} style={depthStyle(depth)}>
      <button
        type="button"
        className="awr-filelist__folderhead"
        data-path={node.path}
        aria-expanded={open}
        aria-controls={mounted ? id : undefined}
        aria-label={`${node.name}, ${L.filesCount(node.count)}, ${L.bytes(node.size)}`}
        title={node.path}
        onClick={onToggle}
      >
        <ChevronIcon size={14} className="awr-filelist__chevron" />
        <FolderIcon size={15} className="awr-filelist__foldericon" />
        <span className="awr-filelist__foldername" dir="auto">
          {node.name}
        </span>
        <span className="awr-filelist__foldermeta">
          {node.count} · {L.bytes(node.size)}
        </span>
      </button>
      {mounted && (
        <Reveal id={id} open={open} appear={!first.current} onClosed={() => setMounted(false)}>
          <ul className="awr-filelist__sub">{children()}</ul>
        </Reveal>
      )}
    </li>
  )
}

/**
 * The agent's workspace — attachments the user dropped in, files the agent
 * wrote with its `fs_*` tools — live, grouped by folder, with a preview right
 * under the file (text, picture, a sandboxed HTML page), download, delete,
 * upload, and "download all" / "delete all" in the header's menu.
 */
export const FilesPanel = ({
  files: vfs,
  prefix = '/',
  title,
  allowUpload = true,
  allowDelete = true,
  uploadDir,
  onUpload,
  uploadInputProps,
  showMenu = true,
  showNote = true,
  folders = true,
  openFolders,
  onOpenFoldersChange,
  initialPath,
  openRequest,
  htmlPreview = HTML_PREVIEW,
  notice,
  onOpen,
  removeErrorText,
  renderFile,
  labels,
  className,
  headerEnd,
  showFileSearch = true,
  fileSearch,
}: FilesPanelProps) => {
  const L = useLabels(labels)
  const fs = useVirtualFiles(vfs, prefix)
  const id = useId()

  const builtIn = useCallback<FileSearchProvider>(
    (query, signal) => searchFiles(vfs, query, signal, { prefix }),
    [vfs, prefix],
  )
  const provider = showFileSearch ? (fileSearch ?? builtIn) : undefined
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const found = useSearch(query, provider, fs.files)
  const paths = useMemo(() => new Set(fs.files.map((f) => f.path)), [fs.files])
  // The built-in search reads the workspace: a file that went is gone from the results at once.
  const current = useMemo(
    () =>
      fileSearch || !found.hits.length
        ? found
        : { ...found, hits: found.hits.filter((h) => paths.has(h.path)) },
    [found, fileSearch, paths],
  )
  const exists = useCallback((path: string) => paths.has(path), [paths])
  // A file written while the results are read moves none of them: it is listed under them.
  const steady = useSteadyRun(current, pathOf, exists)
  const run = steady.run
  const searching = Boolean(provider && query.trim() && (run.query || run.slow))
  const searchingNow = useRef(searching)
  searchingNow.current = searching

  // The delete that failed last, until another one is asked for.
  const [notRemoved, setNotRemoved] = useState<{ path: string; error: unknown } | undefined>()
  const [problem, setProblem] = useState<ReactNode>()
  const [zipping, setZipping] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  useExitGhosts(list, true, ROW_KINDS)
  const [cutter] = useState(createNameCutter)

  const tree = useMemo(() => (folders ? fileTreeOf(fs.files) : undefined), [folders, fs.files])
  // What a person (or a new file) opened or closed; the rest as on the first look.
  const [choices, setChoices] = useState<Record<string, boolean>>(() => ({ ...openFolders }))
  const chosen = useRef(choices)
  chosen.current = choices
  useEffect(() => {
    // Kept choices that arrive later never take back one made here since.
    if (openFolders) setChoices((made) => ({ ...openFolders, ...made }))
  }, [openFolders])
  const firstLook = useRef<Set<string> | undefined>(undefined)
  if (!firstLook.current && tree && !fs.loading && fs.files.length > 0)
    firstLook.current = initialOpenFolders(tree)
  const isOpenFolder = (path: string): boolean =>
    Object.hasOwn(chosen.current, path)
      ? chosen.current[path]!
      : (firstLook.current?.has(path) ?? false)
  const choose = (paths: string[], open: boolean) => {
    const change = paths.filter((path) => isOpenFolder(path) !== open)
    if (change.length === 0) return
    const next = { ...chosen.current }
    for (const path of change) next[path] = open
    chosen.current = next
    setChoices(next)
    onOpenFoldersChange?.(next)
  }

  const rowOf = (path: string): HTMLElement | undefined =>
    Array.from(list.current?.querySelectorAll<HTMLElement>('li[data-path]') ?? []).find(
      (el) => el.dataset.path === path,
    )
  // A scroll to a row that is waiting for it to open: one asked for, and one for a new file (which
  // never takes the place of the first).
  const asked = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const arrived = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(
    () => () => {
      clearTimeout(asked.current)
      clearTimeout(arrived.current)
    },
    [],
  )
  /** How long (ms) the folders and rows take to open. */
  const openingMs = (): number => {
    const ms = list.current
      ? Number.parseFloat(
          getComputedStyle(list.current).getPropertyValue('--awr-motion-duration-base'),
        )
      : 0
    // (Seconds, where a browser answers so.)
    return !Number.isFinite(ms) ? 220 : ms > 0 && ms < 20 ? ms * 1000 : ms
  }
  // The person scrolled the list themselves and is not back at its top.
  const scrolledAway = useRef(false)
  /** Empty, at the panel's end: room to scroll into when a list too short must hold its place. */
  const room = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!list.current) return
    return watchScrolling(
      list.current,
      () => room.current,
      (away) => (scrolledAway.current = away),
    )
  }, [])
  const load = async (f: VirtualFileInfo): Promise<Preview | undefined> => {
    const base = { path: f.path, stamp: f.updatedAt }
    if (fileKindOf(f.path, f.mimeType) === 'html') {
      const file = await vfs.read(f.path)
      return file && { ...base, kind: 'html', file }
    }
    if (f.mimeType.startsWith('image/')) {
      const src = await fs.dataUrl(f.path)
      if (!src) return undefined
      await decoded(src)
      return { ...base, kind: 'image', src }
    }
    const text = await fs.text(f.path)
    return text === undefined ? undefined : { ...base, kind: 'text', text }
  }
  // The list's own previews and the results': each stays with its list.
  const listed = usePreviews(fs, load)
  const results = usePreviews(fs, load)
  const { openPath, shown, stopMoving } = listed
  const openNow = useRef(openPath)
  openNow.current = openPath
  /** A file is open, or the person is in the list: a new file must not move it. */
  const inUse = (): boolean =>
    openNow.current !== undefined ||
    scrolledAway.current ||
    Boolean(list.current?.matches(':hover, :focus-within'))
  /** Open a file's folders and bring its row into view once they are, unless `unless` says no. */
  const bringIntoView = (path: string, unless?: () => boolean) => {
    if (folders) choose(foldersOfPath(path), true)
    const timer = unless ? arrived : asked
    clearTimeout(timer.current)
    if (!unless) clearTimeout(arrived.current)
    timer.current = setTimeout(() => {
      const row = rowOf(path)
      // (Not drawn - a search took the list's place since - there is nowhere to scroll to.)
      if (row?.getClientRects().length && !unless?.()) showRow(row)
    }, openingMs() + 40)
  }
  const swap = useSearchSwap(searching, searchRef, () =>
    list.current ? placeInView(list.current, openNow.current) : undefined,
  )
  const drawn = useKept(run, searching)
  const late = useKept(steady.late, searching)
  const keys = useResultKeys(swap.resultsRef, searchRef, () => setQuery(''))
  // The results' own scrolling is not the list's.
  const awayBefore = useRef(false)
  useIsoLayoutEffect(() => {
    if (searching) awayBefore.current = scrolledAway.current
    else scrolledAway.current = awayBefore.current
    // A row still being held in place is one of the view that is going: it lets the scroll be.
    listed.stopMoving.current?.()
    results.stopMoving.current?.()
  }, [searching])
  // The results' preview goes with them: when they are gone, or when its file is not one any more.
  useEffect(() => {
    if (!swap.results) results.reset()
  }, [Boolean(swap.results)])
  useEffect(() => {
    const open = results.openPath
    if (!open || !searching || !run.done) return
    if (!run.hits.some((h) => h.path === open)) results.reset()
  }, [run])

  // What was in view before the files changed (`BeforeFiles`, ahead of the change).
  const place = useRef<ReturnType<typeof placeInView>>(undefined)
  const takePlace = () => {
    place.current = list.current ? placeInView(list.current, openNow.current) : undefined
  }

  // A file that was not there before opens its folders, its row growing in. It comes into view
  // only while nothing is open and the person is not in the list; otherwise what they see stays
  // where it is on screen.
  const seen = useRef<Set<string> | undefined>(undefined)
  useIsoLayoutEffect(() => {
    if (fs.loading) return
    const before = seen.current
    seen.current = new Set(fs.files.map((f) => f.path))
    const kept = place.current
    place.current = undefined
    if (!before) return
    const added = fs.files.filter((f) => !before.has(f.path))
    // While a search is on, the list is not on screen: it comes back as the person left it.
    if (added.length === 0 || searchingNow.current) return
    const fresh = new Set(added.map((f) => f.path))
    for (const el of list.current?.querySelectorAll<HTMLElement>('[data-path]') ?? []) {
      // A file's row, or the header of a folder that is new.
      const isNew =
        el.tagName === 'LI'
          ? fresh.has(el.dataset.path!)
          : !Array.from(before).some((path) => path.startsWith(`${el.dataset.path}/`))
      if (!isNew) continue
      el.style.setProperty('--awr-enter-height', `${el.offsetHeight}px`)
      el.classList.add('is-entering')
      el.addEventListener('animationend', () => el.classList.remove('is-entering'), { once: true })
    }
    const newest = added.reduce((a, b) => (b.updatedAt >= a.updatedAt ? b : a)).path
    if (!inUse()) return bringIntoView(newest, inUse)
    clearTimeout(arrived.current)
    if (folders) choose(foldersOfPath(newest), true)
    if (!kept || !room.current) return
    stopMoving.current?.()
    stopMoving.current = pinRow(kept.el, kept.top, openingMs(), room.current)
  }, [fs.files, fs.loading])

  // "Show in Files": that file's folders open and it comes into view.
  const answered = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (fs.loading || initialPath === undefined) return
    const request = `${openRequest ?? 0}:${initialPath}`
    if (answered.current === request || !fs.files.some((f) => f.path === initialPath)) return
    answered.current = request
    // Asked to be shown in the list: a search gives way to it.
    setQuery('')
    bringIntoView(initialPath)
  }, [fs.files, fs.loading, initialPath, openRequest])

  const toggle = (
    previews: typeof listed,
    f: VirtualFileInfo,
    row: HTMLElement | null,
  ): Promise<void> => {
    onOpen?.(f)
    return previews.toggle(f, row)
  }

  const remove = async (path: string) => {
    setNotRemoved(undefined)
    try {
      await fs.remove(path)
    } catch (error) {
      setNotRemoved({ path, error })
    }
  }

  const download = async (f: VirtualFileInfo) => {
    const href = await fs.dataUrl(f.path)
    if (!href) return
    const a = document.createElement('a')
    a.href = href
    a.download = fileNameOf(f.path)
    a.click()
  }

  const downloadAll = async () => {
    setProblem(undefined)
    setZipping(true)
    try {
      const { parts } = await zipFiles(vfs, { prefix })
      save(new Blob(parts as BlobPart[], { type: 'application/zip' }), archiveName())
    } catch (error) {
      setProblem(
        error instanceof ZipError && (error.code === 'too-large' || error.code === 'too-many')
          ? L.filesZipTooLarge(Math.round(ZIP_LIMITS.maxTotalBytes / 1024 / 1024))
          : L.filesZipFailed,
      )
    } finally {
      setZipping(false)
    }
  }

  const deleteAll = async () => {
    if (!window.confirm(L.filesDeleteAllConfirm)) return
    setProblem(undefined)
    try {
      if (prefix === '/') await vfs.clear()
      else for (const f of await vfs.list(prefix)) await vfs.delete(f.path)
    } catch (error) {
      setProblem(removeErrorText?.(prefix, error) ?? L.filesDeleteFailed)
    }
  }

  const previewOf = (preview: Preview, close: () => void) => {
    if (preview.kind === 'html')
      return (
        <div className="awr-filepreview awr-filepreview--html">
          <FilePreview
            key={preview.path}
            written={{
              path: preview.path,
              mediaType: preview.file.mimeType,
              bytes: preview.file.size,
              writes: 1,
            }}
            file={preview.file}
            kind="html"
            vfs={vfs}
            htmlPreview={htmlPreview}
            previewChars={PREVIEW_CHARS}
            onClose={close}
            closable={false}
            title={fileNameOf(preview.path)}
            L={L}
          />
        </div>
      )
    return (
      <div className="awr-filepreview">
        {preview.kind === 'image' ? (
          // A click (Enter, Space) opens it over the chat, fitted to the screen.
          <ImageThumb
            src={preview.src}
            name={preview.path}
            alt={preview.path}
            title={preview.path}
            labels={labels}
          />
        ) : (
          <pre tabIndex={0}>
            {preview.text.length > PREVIEW_CHARS
              ? `${preview.text.slice(0, PREVIEW_CHARS)}\n…`
              : preview.text}
          </pre>
        )}
      </div>
    )
  }

  /** A file's row, and its preview under it. */
  const fileRows = (f: VirtualFileInfo, depth: number) => {
    const isOpen = openPath === f.path
    const preview = shown.get(f.path)
    const previewId = `${id}${f.path}`
    const row = (
      <li
        key={f.path}
        className={`awr-filelist__item${isOpen ? ' is-active' : ''}`}
        data-path={f.path}
        style={depthStyle(depth)}
      >
        <button
          type="button"
          className="awr-filelist__open"
          aria-expanded={isOpen}
          aria-controls={preview ? previewId : undefined}
          // The row shows the name; the path is in the tooltip and in what is read out.
          aria-label={tree ? `${f.path} ${L.bytes(f.size)}` : undefined}
          onClick={(e) => act.current.open(f, e.currentTarget.closest('li'))}
          title={`${L.preview}: ${f.path}`}
        >
          <FileIcon size={14} />
          {tree ? (
            <CutName name={fileNameOf(f.path)} cutter={cutter} />
          ) : (
            <span className="awr-filelist__path">{f.path}</span>
          )}
          <span className="awr-filelist__size">{L.bytes(f.size)}</span>
        </button>
        <button
          type="button"
          className="awr-iconbtn"
          aria-label={`${L.download} ${f.path}`}
          title={L.download}
          onClick={() => act.current.download(f)}
        >
          <DownloadIcon size={14} />
        </button>
        {allowDelete && (
          <button
            type="button"
            className="awr-iconbtn"
            aria-label={`${L.delete} ${f.path}`}
            title={L.delete}
            onClick={() => act.current.remove(f.path)}
          >
            <XIcon size={14} />
          </button>
        )}
      </li>
    )
    return (
      <Fragment key={f.path}>
        {renderFile ? renderFile(f, row) : row}
        {preview && (
          <li
            className={`awr-filelist__preview${preview.kind === 'html' ? ' awr-filelist__preview--page' : ''}`}
            style={depthStyle(depth)}
          >
            <Reveal id={previewId} open={isOpen} onClosed={() => listed.drop(f.path)}>
              {previewOf(preview, listed.close)}
            </Reveal>
          </li>
        )}
      </Fragment>
    )
  }

  /** What is directly in a folder: its folders, then its files. */
  const folderRows = (node: FileFolderNode<VirtualFileInfo>, depth: number): ReactNode => (
    <>
      {node.folders.map((sub) => (
        <Folder
          key={sub.path}
          node={sub}
          depth={depth}
          open={isOpenFolder(sub.path)}
          onToggle={() => act.current.toggleFolder(sub.path)}
          id={`${id}d${sub.path}`}
          L={L}
        >
          {() => folderRows(sub, depth + 1)}
        </Folder>
      ))}
      {node.files.map((f) => fileRows(f, depth))}
    </>
  )

  const act = useRef({
    open: (_f: VirtualFileInfo, _row: HTMLElement | null) => {},
    download: (_f: VirtualFileInfo) => {},
    remove: (_path: string) => {},
    toggleFolder: (_path: string) => {},
  })
  act.current = {
    open: (f, row) => void toggle(listed, f, row),
    download: (f) => void download(f),
    remove: (path) => void remove(path),
    toggleFolder: (path) => choose([path], !isOpenFolder(path)),
  }
  // Kept while nothing in it changed: a letter typed into the search above does not draw
  // hundreds of rows again.
  const rows = useMemo(
    () => (tree ? folderRows(tree, 0) : fs.files.map((f) => fileRows(f, 0))),
    [tree, fs.files, choices, openPath, shown, allowDelete, renderFile, htmlPreview, L, id],
  )

  // The results' previews, under their rows. One that is drawn open already does not open again
  // when its row moves from one group to another.
  const openWas = useRef<string | undefined>(undefined)
  useEffect(() => {
    openWas.current = results.openPath
  })
  const controlsOf = (path: string) => (results.shown.has(path) ? `${id}found${path}` : undefined)
  const under = (path: string) => {
    const preview = results.shown.get(path)
    if (!preview) return null
    return (
      <li
        className={`awr-filelist__preview${preview.kind === 'html' ? ' awr-filelist__preview--page' : ''}`}
        data-flip={`preview:${path}`}
      >
        <Reveal
          id={`${id}found${path}`}
          open={results.openPath === path}
          appear={openWas.current !== path}
          onClosed={() => results.drop(path)}
        >
          {previewOf(preview, results.close)}
        </Reveal>
      </li>
    )
  }
  const fileAt = (path: string) => fs.files.find((f) => f.path === path)

  return (
    <div className={['awr-filespanel', className].filter(Boolean).join(' ')}>
      <div className="awr-panel__head">
        <span className="awr-panel__title">{title ?? L.files}</span>
        {allowUpload && (
          <>
            <button
              type="button"
              className="awr-iconbtn"
              aria-label={L.upload}
              title={L.upload}
              onClick={() => inputRef.current?.click()}
            >
              <PlusIcon size={16} />
            </button>
            <input
              multiple
              {...uploadInputProps}
              ref={inputRef}
              type="file"
              hidden
              onChange={async (e) => {
                const picked = Array.from(e.target.files ?? [])
                e.target.value = ''
                if (onUpload) return void (await onUpload(picked))
                for (const f of picked) await fs.upload(f, uploadDir)
              }}
            />
          </>
        )}
        {showMenu && fs.files.length > 0 && (
          <FilesMenu
            busy={zipping}
            onDownload={() => void downloadAll()}
            onDelete={allowDelete ? () => void deleteAll() : undefined}
            L={L}
          />
        )}
        {headerEnd}
      </div>
      {provider && (
        <>
          <SearchField
            value={query}
            onChange={setQuery}
            label={L.searchFiles}
            clearLabel={L.searchClear}
            inputRef={searchRef}
            onArrowDown={keys.focusFirst}
            onEnter={keys.openFirst}
          />
          <span className="awr-find__sr" role="status" aria-live="polite">
            {searching ? announcementOf(run, L) : ''}
          </span>
        </>
      )}
      {fs.error && <div className="awr-notice awr-notice--warn">{fs.error}</div>}
      {notRemoved && (
        <div className="awr-notice awr-notice--warn" role="alert">
          {removeErrorText?.(notRemoved.path, notRemoved.error) ??
            (notRemoved.error instanceof Error
              ? notRemoved.error.message
              : String(notRemoved.error))}
        </div>
      )}
      {problem && (
        <div className="awr-notice awr-notice--warn" role="alert">
          {problem}
        </div>
      )}
      {notice}
      <div className="awr-find__swap">
        <div ref={swap.listRef} className={swap.list.className} hidden={swap.list.hidden}>
          {!fs.loading && fs.files.length === 0 && (
            <div className="awr-panel__empty">{L.filesEmpty}</div>
          )}
          <BeforeFiles files={fs.files} take={takePlace}>
            <ul ref={list} className="awr-filelist">
              {rows}
            </ul>
          </BeforeFiles>
          {showNote && <p className="awr-filespanel__note">{L.filesNote}</p>}
        </div>
        {swap.results && (
          <div ref={swap.resultsRef} className={swap.results.className} onKeyDown={keys.onKeyDown}>
            <FileSearchResults
              run={drawn}
              late={late}
              openPath={results.openPath}
              under={under}
              controls={controlsOf}
              onOpen={(path, row) => {
                const file = fileAt(path)
                if (file) void toggle(results, file, row)
              }}
              onDownload={(path) => {
                const file = fileAt(path)
                if (file) void download(file)
              }}
              onRemove={allowDelete ? (path) => void remove(path) : undefined}
              labels={L}
            />
          </div>
        )}
      </div>
      <div ref={room} aria-hidden="true" />
    </div>
  )
}
