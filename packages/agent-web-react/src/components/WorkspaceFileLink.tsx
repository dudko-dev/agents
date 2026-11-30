import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { VirtualFile, VirtualFileSystem } from '@dudko.dev/agent-web'
import { activeElementOf, fileKindOf, fileNameOf, portalHostOf } from '@dudko.dev/agent-web-ui'
import { useLabels, type AgentLabels, type AgentLabelsOverride } from '../labels.js'
import type { WrittenFileView } from '@dudko.dev/agent-web-ui'
import { useDialogLayer } from './dialog-layers.js'
import {
  FILE_PREVIEW_CHARS,
  FilePreview,
  type FileChipsProps,
  type HtmlPreviewOptions,
} from './FileChips.js'
import { XIcon } from './icons.js'
import { ImageViewer, useImageViewerOn, useImageViewerRender } from './ImageViewer.js'
import { bytesOf } from './Media.js'
import {
  useTranscriptPreview,
  useTranscriptWorkspace,
  useWorkspaceListing,
} from './WorkspaceListing.js'

export interface WorkspaceFileLinkProps {
  /** The workspace path the link points to (`workspacePathOf` of its destination). */
  path: string
  /** The link's words as plain text - with the file's name, the link's accessible name. */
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

/** What a click opened, as it was then: the dialog keeps it whatever the listing does meanwhile. */
interface Opened {
  /** Where the dialog is drawn (the chat's element, for its theme). */
  at: Element | ShadowRoot
  written: WrittenFileView
  /** In the image viewer (a picture, the viewer on) - else in the preview dialog. */
  viewer: boolean
}

/**
 * A link in an answer to a file of the workspace - `[the picture](/media/a.png)` - drawn as its
 * words, link-styled: a `<span role="button">` (focusable; Enter and Space open it) that breaks
 * across lines like the text around it - a `<button>` is one box, and a long link moved to the
 * next line whole the moment it became one. It opens the file IN THE PAGE: a picture in the
 * image viewer (in the preview dialog while the viewer is off), any other kind in the preview the
 * file chips use (SVG as source, HTML only in the sandboxed frame, text as text), over the chat.
 * Never an `<a href>`: nothing is navigated to, no window opened, nothing fetched - the file is
 * read from the workspace at the click. Only a file the workspace's LISTING has (the
 * transcript's one listing, nothing read to find out); a path it does not have - or no workspace
 * at all - is the link's words as plain text. Once open, the dialog keeps the file it opened: a
 * file deleted meanwhile is said there, and it opens again only on a click.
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
  const transcriptVfs = useTranscriptWorkspace()
  const vfs = files ?? transcriptVfs
  const live = useWorkspaceListing(vfs)
  const viewerOn = useImageViewerOn()
  const ref = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState<Opened | undefined>(undefined)
  // Once a link, the words keep their element: focus comes back to it from the dialog even when
  // the file is gone by then (the element stays, as plain words).
  const wasLink = useRef(false)
  const info = vfs && !live.loading ? live.byPath.get(path) : undefined
  if (info) wasLink.current = true
  if (!vfs || (!info && !wasLink.current)) return <>{children}</>
  const name = fileNameOf(path)
  const close = () => {
    setOpen(undefined)
    // Back to where the person was.
    ref.current?.focus()
  }
  const activate = (target: HTMLElement) => {
    if (!info) return
    setOpen({
      // Inside the chat's element, so its theme applies; it covers the window from there.
      // (In a shadow root with no chat around it, the root itself: its styles apply there.)
      at: portalHostOf(target, '.awr-chat, .awr-theme'),
      written: { path, mediaType: info.mimeType, bytes: info.size, writes: 0 },
      viewer: viewerOn && fileKindOf(path, info.mimeType) === 'image',
    })
  }
  const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    // Space would scroll the transcript.
    e.preventDefault()
    if (!e.repeat) activate(e.currentTarget)
  }
  const dialog = open
    ? createPortal(
        open.viewer ? (
          <LinkedImage
            vfs={vfs}
            written={open.written}
            onClose={close}
            // Nothing to show: said in words, in the preview dialog.
            onUnreadable={() => setOpen({ ...open, viewer: false })}
            labels={labels}
          />
        ) : (
          <LinkedFileDialog
            vfs={vfs}
            written={open.written}
            gone={!info}
            stamp={info?.updatedAt}
            htmlPreview={htmlPreview}
            renderFileContent={renderFileContent}
            onClose={close}
            L={L}
          />
        ),
        open.at,
      )
    : null
  return (
    <>
      {info ? (
        <span
          ref={ref}
          role="button"
          tabIndex={0}
          className={['awr-filelink', className].filter(Boolean).join(' ')}
          data-awr-file={path}
          aria-label={L.fileLinkOpen(text ?? name, name)}
          aria-haspopup="dialog"
          title={path}
          onClick={(e) => activate(e.currentTarget)}
          onKeyDown={onKeyDown}
        >
          {children}
        </span>
      ) : (
        // Gone from the workspace: its words, in the same element.
        <span ref={ref} tabIndex={-1}>
          {children}
        </span>
      )}
      {dialog}
    </>
  )
}

/**
 * A picture of the workspace in the viewer, read into a `blob:` URL of its own image type (the
 * listing's, one of the core's raster types: never SVG). Read as nothing - gone since, or not
 * readable -, it hands over to the preview dialog, which says so.
 */
const LinkedImage = ({
  vfs,
  written,
  onClose,
  onUnreadable,
  labels,
}: {
  vfs: VirtualFileSystem
  written: WrittenFileView
  onClose: () => void
  onUnreadable: () => void
  labels?: AgentLabelsOverride
}) => {
  const render = useImageViewerRender()
  const [url, setUrl] = useState<string | undefined>(undefined)
  const unreadable = useRef(onUnreadable)
  unreadable.current = onUnreadable
  useEffect(() => {
    let made: string | undefined
    let gone = false
    const type = written.mediaType.toLowerCase().split(';')[0].trim()
    vfs
      .read(written.path)
      .then((file) => {
        if (gone) return
        if (!file) return unreadable.current()
        made = URL.createObjectURL(new Blob([bytesOf(file.content, file.encoding)], { type }))
        setUrl(made)
      })
      .catch(() => {
        if (!gone) unreadable.current()
      })
    return () => {
      gone = true
      if (made) URL.revokeObjectURL(made)
    }
  }, [vfs, written.path, written.mediaType])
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

/**
 * The chips' preview of one file, in a modal dialog over the chat. `gone`: the listing no longer
 * has it - said in the dialog (which stays until it is closed); `stamp`: its time in the listing,
 * so a file written again is read again. The transcript's preview settings are read here, by the
 * open dialog only.
 */
const LinkedFileDialog = ({
  htmlPreview,
  renderFileContent,
  ...props
}: Omit<FileDialogProps, 'htmlPreview'> & { htmlPreview?: HtmlPreviewOptions | false }) => {
  const preview = useTranscriptPreview()
  return (
    <FileDialog
      {...props}
      htmlPreview={htmlPreview ?? preview?.htmlPreview ?? {}}
      renderFileContent={renderFileContent ?? preview?.renderFileContent}
    />
  )
}

interface FileDialogProps {
  vfs: VirtualFileSystem
  written: WrittenFileView
  gone: boolean
  stamp: number | undefined
  htmlPreview: HtmlPreviewOptions | false
  renderFileContent?: FileChipsProps['renderFileContent']
  onClose: () => void
  L: AgentLabels
}

const FileDialog = ({
  vfs,
  written,
  gone,
  stamp,
  htmlPreview,
  renderFileContent,
  onClose,
  L,
}: FileDialogProps) => {
  const rootRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const [file, setFile] = useState<VirtualFile | null | undefined>(undefined)
  const name = fileNameOf(written.path)
  const isTop = useDialogLayer()

  useEffect(() => {
    if (gone) return
    let away = false
    vfs
      .read(written.path)
      .then((f) => !away && setFile(f ?? null))
      .catch(() => !away && setFile(null))
    return () => {
      away = true
    }
  }, [vfs, written.path, gone, stamp])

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
    // Only the topmost dialog: one opened from this one's preview takes the keys while it is open.
    if (!isTop()) return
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
      // As the dialog's root sees it (in a shadow root the document's is the host).
      const active = rootRef.current ? activeElementOf(rootRef.current) : null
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
        // A click on its text keeps focus in the dialog (and Esc with it).
        tabIndex={-1}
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
        {gone || file === null ? (
          <p className="awr-fileview__none">{L.fileGone}</p>
        ) : file ? (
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
        ) : null}
      </div>
    </div>
  )
}
