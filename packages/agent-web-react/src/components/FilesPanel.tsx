import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { InputHTMLAttributes, ReactNode } from 'react'
import type { VirtualFile, VirtualFileInfo, VirtualFileSystem } from '@dudko.dev/agent-web'
import { fileKindOf, fileNameOf, isEventInside } from '@dudko.dev/agent-web-ui'
import { archiveName, ZIP_LIMITS, zipFiles, ZipError } from '@dudko.dev/agent-web-ui/zip'
import { useVirtualFiles } from '../hooks/use-virtual-files.js'
import { useLabels, type AgentLabels, type AgentLabelsOverride } from '../labels.js'
import { FilePreview, type HtmlPreviewOptions } from './FileChips.js'
import { DownloadIcon, FileIcon, MoreIcon, PlusIcon, XIcon } from './icons.js'
import { ImageThumb } from './ImageViewer.js'
import { useMenuKeys } from './menu-keys.js'
import { useExitGhosts } from './presence.js'
import { heightTransitionMs, holdRow, Reveal } from './Reveal.js'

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

/** What leaves the list softly (`useExitGhosts`). */
const ROW_KINDS = ['.awr-filelist__item', '.awr-filelist__preview']

/**
 * The agent's workspace — attachments the user dropped in, files the agent
 * wrote with its `fs_*` tools — live, with a preview right under the file
 * (text, picture, a sandboxed HTML page), download, delete,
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
  htmlPreview = {},
  notice,
  onOpen,
  removeErrorText,
  renderFile,
  labels,
  className,
  headerEnd,
}: FilesPanelProps) => {
  const L = useLabels(labels)
  const fs = useVirtualFiles(vfs, prefix)
  const id = useId()
  // The open file, and what every preview on screen shows (a closing one too).
  const [openPath, setOpenPath] = useState<string | undefined>()
  const [shown, setShown] = useState<ReadonlyMap<string, Preview>>(new Map())
  // The delete that failed last, until another one is asked for.
  const [notRemoved, setNotRemoved] = useState<{ path: string; error: unknown } | undefined>()
  const [problem, setProblem] = useState<ReactNode>()
  const [zipping, setZipping] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  // The file asked for last: an earlier one that reads slower does not take its place.
  const wanted = useRef<string | undefined>(undefined)
  const moving = useRef<{ row: HTMLElement; from: number } | undefined>(undefined)
  const stopMoving = useRef<(() => void) | undefined>(undefined)
  const list = useRef<HTMLUListElement>(null)
  useExitGhosts(list, true, ROW_KINDS)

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

  const open = async (f: VirtualFileInfo, row: HTMLElement | null) => {
    onOpen?.(f)
    if (openPath === f.path) {
      wanted.current = undefined
      return setOpenPath(undefined)
    }
    wanted.current = f.path
    const preview = await load(f)
    if (wanted.current !== f.path) return
    if (!preview) return setOpenPath(undefined)
    if (row) moving.current = { row, from: row.getBoundingClientRect().top }
    setShown((all) => new Map(all).set(f.path, preview))
    setOpenPath(f.path)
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
      void load(file).then((next) => {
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

  const previewOf = (preview: Preview) => {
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
            onClose={() => setOpenPath(undefined)}
            closable={false}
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
  const fileRows = (f: VirtualFileInfo) => {
    const isOpen = openPath === f.path
    const preview = shown.get(f.path)
    const previewId = `${id}${f.path}`
    const row = (
      <li key={f.path} className={`awr-filelist__item${isOpen ? ' is-active' : ''}`}>
        <button
          type="button"
          className="awr-filelist__open"
          aria-expanded={isOpen}
          aria-controls={preview ? previewId : undefined}
          onClick={(e) => void open(f, e.currentTarget.closest('li'))}
          title={`${L.preview}: ${f.path}`}
        >
          <FileIcon size={14} />
          <span className="awr-filelist__path">{f.path}</span>
          <span className="awr-filelist__size">{L.bytes(f.size)}</span>
        </button>
        <button
          type="button"
          className="awr-iconbtn"
          aria-label={`${L.download} ${f.path}`}
          title={L.download}
          onClick={() => void download(f)}
        >
          <DownloadIcon size={14} />
        </button>
        {allowDelete && (
          <button
            type="button"
            className="awr-iconbtn"
            aria-label={`${L.delete} ${f.path}`}
            title={L.delete}
            onClick={() => void remove(f.path)}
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
          <li className="awr-filelist__preview">
            <Reveal id={previewId} open={isOpen} onClosed={() => drop(f.path)}>
              {previewOf(preview)}
            </Reveal>
          </li>
        )}
      </Fragment>
    )
  }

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
      {!fs.loading && fs.files.length === 0 && (
        <div className="awr-panel__empty">{L.filesEmpty}</div>
      )}
      <ul ref={list} className="awr-filelist">
        {fs.files.map(fileRows)}
      </ul>
      {showNote && <p className="awr-filespanel__note">{L.filesNote}</p>}
    </div>
  )
}
