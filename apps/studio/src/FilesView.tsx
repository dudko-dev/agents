// The files of the workspace - or of a snapshot of it after a node visit - as a tree of folders
// (FileTree, in the Files panel and in the Files view) and the Files view itself: the tree beside a
// preview of the file picked (a page opens in the live Preview; a picture as a picture; Markdown
// rendered; anything else as text), each file and the whole folder to download (.zip).
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { bringIntoView, ConfirmDialog } from './ui.tsx'
import { clearQuestion, filesTotal } from './clear-files.ts'
import { Markdown } from '@dudko.dev/agent-web-react/markdown'
import {
  buildFileTree,
  entryPagesOf,
  fileViewKindOf,
  formatSize,
  isEntryPage,
  zipNameOf,
  type FileTreeDir,
} from './file-tree.ts'
import {
  bytesOf,
  saveBytes,
  zipOf,
  type FileSource,
  type SourceFile,
  type SourceFileInfo,
} from './file-source.ts'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Download one file of a source. */
export const downloadFile = async (source: FileSource, path: string): Promise<void> => {
  const f = await source.read(path)
  if (!f) throw new Error(`${path} is not there any more.`)
  saveBytes(path.split('/').pop() || 'file', bytesOf(f), f.mimeType || 'application/octet-stream')
}

/** Download a folder of a source as a .zip. */
export const downloadZip = async (source: FileSource, folder = '/', suffix = ''): Promise<void> =>
  saveBytes(zipNameOf(folder, suffix), await zipOf(source, folder), 'application/zip')

const Thumb = ({ source, path }: { source: FileSource; path: string }) => {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    let alive = true
    void source.readDataUrl(path).then((u) => alive && setSrc(u))
    return () => {
      alive = false
    }
  }, [source, path])
  return src ? <img className="st-thumb" src={src} alt="" width={28} height={28} /> : null
}

export interface DeleteAllFilesProps {
  /** The files that would go (their count and size are in the question). */
  files: readonly { size: number }[]
  /** Empty the workspace; called after the person confirmed. */
  onDeleteAll: () => Promise<void>
  /** Why it cannot be done now ("a run is going"): the button is off and says so. */
  disabledReason?: string
  onError?: (message: string) => void
  small?: boolean
}

/**
 * "Delete all files": the workspace emptied after a question naming how many files and how large
 * (Cancel focused). Nothing with no files; off, with the reason beside it, while a run goes.
 */
export const DeleteAllFiles = ({
  files,
  onDeleteAll,
  disabledReason,
  onError,
  small,
}: DeleteAllFilesProps) => {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const noteId = useId()
  // Back to the button once the question is gone (while the modal is open the page is inert).
  const refocus = useRef(false)
  useEffect(() => {
    if (asking || !refocus.current) return
    refocus.current = false
    opener.current?.focus()
  }, [asking])
  if (!files.length && !asking) return null
  const q = clearQuestion(filesTotal(files))
  const close = () => {
    refocus.current = true
    setAsking(false)
  }
  return (
    <>
      <button
        ref={opener}
        type="button"
        className={`st-btn st-btn--destructive${small ? ' st-btn--small' : ''}`}
        disabled={Boolean(disabledReason) || busy}
        aria-describedby={disabledReason ? noteId : undefined}
        onClick={() => setAsking(true)}
      >
        Delete all files
      </button>
      {disabledReason ? (
        <small id={noteId} className="st-muted st-small st-files__note">
          {disabledReason}
        </small>
      ) : null}
      {asking ? (
        <ConfirmDialog
          title={q.title}
          confirm={q.confirm}
          testId="delete-all-files"
          onCancel={close}
          onConfirm={() => {
            setAsking(false)
            setBusy(true)
            void onDeleteAll()
              .catch((e: unknown) => onError?.(errorText(e)))
              .finally(() => setBusy(false))
          }}
        >
          <p>{q.body}</p>
          <p>{q.stays}</p>
        </ConfirmDialog>
      ) : null}
    </>
  )
}

export interface FileTreeProps {
  source: FileSource
  files: SourceFileInfo[]
  selected?: string
  /** A file was picked: show it. */
  onOpen: (path: string) => void
  /** An entry page's "Preview site". */
  onPreview?: (path: string) => void
  /** Delete (the workspace only; a snapshot is read-only). */
  onDelete?: (path: string) => void
  onError?: (message: string) => void
}

/** The files as folders (open at first, each one folds), a row per file. */
export const FileTree = ({
  source,
  files,
  selected,
  onOpen,
  onPreview,
  onDelete,
  onError,
}: FileTreeProps) => {
  const tree = useMemo(() => buildFileTree(files), [files])
  const fileRow = (f: SourceFileInfo) => {
    const name = f.path.split('/').pop() ?? f.path
    const image = fileViewKindOf(f.path, f.mimeType) === 'image'
    return (
      <li
        key={f.path}
        data-file={f.path}
        className={`st-tree__file${selected === f.path ? ' is-selected' : ''}`}
      >
        <button
          type="button"
          className="st-tree__name"
          title={f.path}
          aria-current={selected === f.path ? 'true' : undefined}
          onClick={() => onOpen(f.path)}
        >
          {image ? <Thumb source={source} path={f.path} /> : null}
          <span>{name}</span>
        </button>
        <span className="st-muted st-small st-tree__size">{formatSize(f.size)}</span>
        {onPreview && isEntryPage(f.path) ? (
          <button
            type="button"
            className="st-btn st-btn--small st-btn--primary st-tree__preview"
            aria-label={`Open preview of ${f.path}`}
            onClick={() => onPreview(f.path)}
          >
            Open preview
          </button>
        ) : null}
        <button
          type="button"
          className="st-link"
          aria-label={`Download ${f.path}`}
          onClick={() => void downloadFile(source, f.path).catch((e) => onError?.(errorText(e)))}
        >
          Download
        </button>
        {onDelete ? (
          <button
            type="button"
            className="st-link"
            aria-label={`Delete ${f.path}`}
            onClick={() => onDelete(f.path)}
          >
            Delete
          </button>
        ) : null}
      </li>
    )
  }
  const dir = (d: FileTreeDir): ReactNode => (
    <li key={d.path} className="st-tree__dir" data-dir={d.path}>
      <details open>
        <summary>
          <span className="st-tree__folder">{d.name}/</span>
          <span className="st-muted st-small">
            {d.count} · {formatSize(d.size)}
          </span>
        </summary>
        <ul className="st-tree__list">
          {d.dirs.map(dir)}
          {d.files.map(fileRow)}
        </ul>
      </details>
    </li>
  )
  return (
    <ul className="st-tree st-tree__list" aria-label="Files">
      {tree.dirs.map(dir)}
      {tree.files.map(fileRow)}
    </ul>
  )
}

/** One file, shown by its kind. */
const FileContent = ({
  source,
  path,
  onPreview,
}: {
  source: FileSource
  path: string
  onPreview?: (path: string) => void
}) => {
  const [file, setFile] = useState<SourceFile | null>()
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    let alive = true
    setFile(undefined)
    void source.read(path).then((f) => alive && setFile(f ?? null))
    void source.readDataUrl(path).then((u) => alive && setUrl(u))
    return () => {
      alive = false
    }
  }, [source, path])
  if (file === undefined) return <p className="st-muted st-pad">Loading…</p>
  if (file === null) return <p className="st-error">{path} is not there any more.</p>
  const kind = fileViewKindOf(path, file.mimeType)
  const text = () => new TextDecoder().decode(bytesOf(file))
  return (
    <div className="st-fileview__content" data-kind={kind}>
      {kind === 'page' ? (
        <div className="st-fileview__page">
          <p>
            A page of the site. It runs in the live preview, on another origin that holds nothing of
            yours.
          </p>
          {onPreview ? (
            <button
              type="button"
              className="st-btn st-btn--primary"
              onClick={() => onPreview(path)}
            >
              Open preview
            </button>
          ) : null}
          <details>
            <summary>Its source</summary>
            <pre className="st-fileview__text">{text()}</pre>
          </details>
        </div>
      ) : kind === 'image' && url ? (
        <img className="st-fileview__image" src={url} alt={path} />
      ) : kind === 'markdown' ? (
        <div className="st-fileview__md">
          <Markdown text={text()} />
        </div>
      ) : kind === 'binary' ? (
        <p className="st-muted">Not shown here ({file.mimeType || 'binary'}): download it.</p>
      ) : (
        <pre className="st-fileview__text">{text()}</pre>
      )}
    </div>
  )
}

export interface FilesViewProps {
  source: FileSource
  /** What is shown: "Workspace", "After Product · visit 2". */
  title: string
  /** The file to show first. */
  initialPath?: string
  onClose: () => void
  /** Open a page in the live Preview, from this same source. */
  onPreview: (path: string) => void
  /** Delete a file (the workspace only). */
  onDelete?: (path: string) => Promise<void>
  /** Delete every file (the workspace only), after its question. */
  onDeleteAll?: () => Promise<void>
  /** Why "Delete all files" is off now (a run is going). */
  deleteAllDisabledReason?: string
  /** Changes when the source's files may have. */
  refreshKey?: string | number
  /** For a .zip of a snapshot ("-after-product-2"). */
  zipSuffix?: string
}

/** The Files view: the tree beside the file picked, the whole folder as a .zip. */
export const FilesView = ({
  source,
  title,
  initialPath,
  onClose,
  onPreview,
  onDelete,
  onDeleteAll,
  deleteAllDisabledReason,
  refreshKey,
  zipSuffix = '',
}: FilesViewProps) => {
  const [files, setFiles] = useState<SourceFileInfo[]>()
  const [selected, setSelected] = useState(initialPath)
  const [error, setError] = useState<string>()
  const [tick, setTick] = useState(0)
  const section = useRef<HTMLElement>(null)
  useEffect(() => bringIntoView(section.current), [source, title])
  useEffect(() => {
    let alive = true
    void source
      .list('/')
      .then((list) => alive && setFiles(list))
      .catch((e) => alive && setError(errorText(e)))
    return () => {
      alive = false
    }
  }, [source, refreshKey, tick])
  useEffect(() => setSelected(initialPath), [initialPath])
  // A file that is not there any more (deleted, the workspace emptied) is no longer shown.
  useEffect(() => {
    if (files && selected && !files.some((f) => f.path === selected)) setSelected(undefined)
  }, [files, selected])
  const entry = files ? entryPagesOf(files.map((f) => f.path))[0] : undefined
  return (
    <section ref={section} tabIndex={-1} className="st-fileview" aria-label={`Files: ${title}`}>
      <header className="st-preview__head">
        <button type="button" className="st-btn st-btn--ghost" onClick={onClose}>
          ← Back
        </button>
        <h2 className="st-fileview__title">{title}</h2>
        {entry ? (
          <button type="button" className="st-btn st-btn--primary" onClick={() => onPreview(entry)}>
            Preview site
          </button>
        ) : null}
        <button
          type="button"
          className="st-btn"
          disabled={!files?.length}
          onClick={() =>
            void downloadZip(source, '/', zipSuffix).catch((e) => setError(errorText(e)))
          }
        >
          Download all (.zip)
        </button>
        {onDeleteAll && files?.length ? (
          <DeleteAllFiles
            files={files}
            onDeleteAll={() => onDeleteAll().then(() => setTick((n) => n + 1))}
            {...(deleteAllDisabledReason ? { disabledReason: deleteAllDisabledReason } : {})}
            onError={setError}
          />
        ) : null}
      </header>
      {error ? (
        <p className="st-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="st-fileview__body">
        <div className="st-fileview__tree">
          {files === undefined ? (
            <p className="st-muted st-pad">Loading…</p>
          ) : files.length ? (
            <FileTree
              source={source}
              files={files}
              {...(selected ? { selected } : {})}
              onOpen={setSelected}
              onPreview={onPreview}
              {...(onDelete
                ? {
                    onDelete: (path: string) =>
                      void onDelete(path)
                        .then(() => setTick((n) => n + 1))
                        .catch((e) => setError(errorText(e))),
                  }
                : {})}
              onError={setError}
            />
          ) : (
            <p className="st-muted st-pad">No files.</p>
          )}
        </div>
        <div className="st-fileview__pane">
          {selected ? (
            <>
              <div className="st-fileview__bar">
                <code title={selected}>{selected}</code>
                <button
                  type="button"
                  className="st-btn st-btn--small"
                  onClick={() =>
                    void downloadFile(source, selected).catch((e) => setError(errorText(e)))
                  }
                >
                  Download
                </button>
              </div>
              <FileContent source={source} path={selected} onPreview={onPreview} />
            </>
          ) : (
            <p className="st-muted st-pad">Pick a file to see it.</p>
          )}
        </div>
      </div>
    </section>
  )
}
