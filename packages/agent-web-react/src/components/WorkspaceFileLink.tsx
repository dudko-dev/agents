import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { VirtualFile, VirtualFileSystem } from '@dudko.dev/agent-web'
import { fileKindOf, fileNameOf } from '../file-kinds.js'
import { useLabels, type AgentLabels, type AgentLabelsOverride } from '../labels.js'
import type { WrittenFileView } from '../types.js'
import {
  FILE_PREVIEW_CHARS,
  FilePreview,
  type FileChipsProps,
  type HtmlPreviewOptions,
} from './FileChips.js'
import { XIcon } from './icons.js'
import { ImageViewer, useImageViewerOn, useImageViewerRender } from './ImageViewer.js'
import { useFileUrl } from './Media.js'
import { useTranscriptWorkspace, useWorkspaceListing } from './WorkspaceListing.js'

export interface WorkspaceFileLinkProps {
  /** The workspace path the link points to (`workspacePathOf` of its destination). */
  path: string
  /** The link's words as plain text - with the file's name, the button's accessible name. */
  text?: string
  /** The link's words as drawn. */
  children: ReactNode
  /** The workspace (default: the one `<MessageList files>` lists for its chips). */
  files?: VirtualFileSystem
  /** How an `.html` file is previewed (default: the transcript's `htmlPreview`, else `{}`). */
  htmlPreview?: HtmlPreviewOptions | false
  /** A text file rendered your way (default: the transcript's `renderFileContent`). */
  renderFileContent?: FileChipsProps['renderFileContent']
  labels?: AgentLabelsOverride
  className?: string
}

/**
 * A link in an answer to a file of the workspace - `[the picture](/media/a.png)` - drawn as its
 * words, link-styled, as a BUTTON that opens the file IN THE PAGE: a picture in the image viewer
 * (inline in the dialog while the viewer is off), any other kind in the preview the file chips
 * use (SVG as source, HTML only in the sandboxed frame, text as text), over the chat. Never an
 * `<a href>`: nothing is navigated to, no window opened, nothing fetched - the file is read from
 * the workspace at the click. Only a file the workspace's LISTING has (the transcript's one
 * listing, nothing read to find out); a path it does not have - or no workspace at all - is the
 * link's words as plain text.
 */
export const WorkspaceFileLink = ({
  path,
  text,
  children,
  files,
  htmlPreview,
  renderFileContent,
  labels,
  className,
}: WorkspaceFileLinkProps) => {
  const L = useLabels(labels)
  const transcript = useTranscriptWorkspace()
  const vfs = files ?? transcript?.vfs
  const live = useWorkspaceListing(vfs)
  const viewerOn = useImageViewerOn()
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState<Element | undefined>(undefined)
  const info = vfs && !live.loading ? live.files.find((f) => f.path === path) : undefined
  if (!vfs || !info) return <>{children}</>
  const name = fileNameOf(path)
  const kind = fileKindOf(path, info.mimeType)
  const close = () => {
    setOpen(undefined)
    // Back to where the person was.
    ref.current?.focus()
  }
  const written: WrittenFileView = { path, mediaType: info.mimeType, bytes: info.size, writes: 0 }
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={['awr-filelink', className].filter(Boolean).join(' ')}
        data-awr-file={path}
        aria-label={L.fileLinkOpen(text ?? name, name)}
        aria-haspopup="dialog"
        title={path}
        onClick={(e) =>
          // Inside the chat's element, so its theme applies; it covers the window from there.
          setOpen(e.currentTarget.closest('.awr-chat, .awr-theme') ?? document.body)
        }
      >
        {children}
      </button>
      {open &&
        createPortal(
          kind === 'image' && viewerOn ? (
            <LinkedImage vfs={vfs} written={written} onClose={close} labels={labels} />
          ) : (
            <FileDialog
              vfs={vfs}
              written={written}
              htmlPreview={htmlPreview ?? transcript?.preview.htmlPreview ?? {}}
              renderFileContent={renderFileContent ?? transcript?.preview.renderFileContent}
              onClose={close}
              L={L}
            />
          ),
          open,
        )}
    </>
  )
}

/** A picture of the workspace in the viewer, read into a `blob:` URL of its own image type. */
const LinkedImage = ({
  vfs,
  written,
  onClose,
  labels,
}: {
  vfs: VirtualFileSystem
  written: WrittenFileView
  onClose: () => void
  labels?: AgentLabelsOverride
}) => {
  const render = useImageViewerRender()
  const url = useFileUrl(vfs, written.path, written.mediaType.toLowerCase().split(';')[0].trim())
  if (!url) return null
  const props = {
    images: [{ src: url, name: written.path, alt: fileNameOf(written.path) }],
    index: 0,
    onIndex: () => {},
    onClose,
    labels,
  }
  return <>{render ? render(props, <ImageViewer {...props} />) : <ImageViewer {...props} />}</>
}

/** The chips' preview of one file, in a modal dialog over the chat. */
const FileDialog = ({
  vfs,
  written,
  htmlPreview,
  renderFileContent,
  onClose,
  L,
}: {
  vfs: VirtualFileSystem
  written: WrittenFileView
  htmlPreview: HtmlPreviewOptions | false
  renderFileContent?: FileChipsProps['renderFileContent']
  onClose: () => void
  L: AgentLabels
}) => {
  const rootRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const [file, setFile] = useState<VirtualFile | null | undefined>(undefined)
  const name = fileNameOf(written.path)

  useEffect(() => {
    let gone = false
    vfs
      .read(written.path)
      .then((f) => !gone && setFile(f ?? null))
      .catch(() => !gone && setFile(null))
    return () => {
      gone = true
    }
  }, [vfs, written.path])

  // Focus comes in, and the page behind does not scroll while the dialog is open.
  useEffect(() => {
    closeRef.current?.focus()
    const root = document.documentElement
    const before = root.style.overflow
    root.style.overflow = 'hidden'
    return () => {
      root.style.overflow = before
    }
  }, [])

  const keys = useRef<(e: globalThis.KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
    } else if (e.key === 'Tab') {
      // Focus stays in the dialog.
      const stops = [
        ...(rootRef.current?.querySelectorAll<HTMLElement>(
          'button, a[href], [tabindex]:not([tabindex="-1"]), iframe',
        ) ?? []),
      ].filter((el) => !el.hasAttribute('disabled'))
      if (!stops.length) return
      const first = stops[0]
      const last = stops[stops.length - 1]
      const active = document.activeElement
      if (!rootRef.current?.contains(active) || (e.shiftKey ? active === first : active === last)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
  }
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => keys.current(e)
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])

  return (
    <div
      className="awr-filedialog"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={rootRef}
        className="awr-filedialog__panel"
        role="dialog"
        aria-modal="true"
        aria-label={name}
      >
        <div className="awr-filedialog__bar">
          <span className="awr-filedialog__name" title={written.path}>
            {name}
          </span>
          <button
            ref={closeRef}
            type="button"
            className="awr-iconbtn"
            aria-label={L.closePreview}
            title={L.closePreview}
            onClick={onClose}
          >
            <XIcon size={16} />
          </button>
        </div>
        {file ? (
          <FilePreview
            written={written}
            file={file}
            kind={fileKindOf(written.path, file.mimeType)}
            vfs={vfs}
            htmlPreview={htmlPreview}
            renderFileContent={renderFileContent}
            previewChars={FILE_PREVIEW_CHARS}
            onClose={onClose}
            closable={false}
            L={L}
          />
        ) : file === null ? (
          <p className="awr-fileview__none">{L.fileGone}</p>
        ) : null}
      </div>
    </div>
  )
}
