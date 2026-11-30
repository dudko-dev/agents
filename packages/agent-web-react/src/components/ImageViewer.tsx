import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, TouchEvent } from 'react'
import { createPortal } from 'react-dom'
import { activeElementOf, portalHostOf } from '@dudko.dev/agent-web-ui'
import { useLabels, type AgentLabelsOverride } from '../labels.js'
import { DownloadIcon, ExpandIcon, ShrinkIcon, XIcon } from './icons.js'
import { useDialogLayer } from './dialog-layers.js'

/** A picture the viewer shows: where it is read from (`data:` / `blob:` / a URL) and its name. */
export interface ViewerImage {
  src: string
  /** The file's name: the dialog's label and the name of the download. */
  name: string
  alt?: string
}

export interface ImageViewerProps {
  /** The pictures of one message, in the order they are shown. */
  images: ViewerImage[]
  /** The one on the screen. */
  index: number
  onIndex: (index: number) => void
  onClose: () => void
  labels?: AgentLabelsOverride
}

/** The last segment of a path, or the name as given. */
const fileNameOf = (name: string): string => name.split(/[\\/]/).filter(Boolean).pop() ?? name

/** A swipe sideways: further than this, and more sideways than up or down. */
const SWIPE_PX = 48

/**
 * A picture over the chat, in the page: fitted to the screen, the others of its message one
 * arrow (or swipe) away, a click to see it at full size, Download as a file. A modal dialog -
 * Esc, the close button or the backdrop close it; focus stays inside while it is open. Nothing
 * is opened in another window, and the picture is only ever an `<img>`.
 */
export const ImageViewer = ({ images, index, onIndex, onClose, labels }: ImageViewerProps) => {
  const L = useLabels(labels)
  const rootRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const touch = useRef<{ x: number; y: number } | undefined>(undefined)
  const [zoom, setZoom] = useState<number | undefined>(undefined)
  const count = images.length
  const at = Math.min(Math.max(index, 0), count - 1)
  const image = images[at]
  const go = (step: number) => {
    if (count < 2) return
    setZoom(undefined)
    onIndex((at + step + count) % count)
  }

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

  // Keys are the dialog's wherever focus is (a click on the picture leaves it on the page) -
  // while it is the topmost dialog (one opened over a file's preview leaves that one alone).
  const isTop = useDialogLayer()
  const keys = useRef<(e: globalThis.KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if (!isTop()) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
    } else if (e.key === 'ArrowLeft') go(-1)
    else if (e.key === 'ArrowRight') go(1)
    else if (e.key === 'Tab') {
      // Focus stays in the dialog: from its last control to its first, and back.
      const stops = [
        ...(rootRef.current?.querySelectorAll<HTMLElement>('button, a[href]') ?? []),
      ].filter((el) => !el.hasAttribute('disabled'))
      if (!stops.length) return
      const first = stops[0]
      const last = stops[stops.length - 1]
      // As the dialog's root sees it (in a shadow root the document's is the host).
      const active = rootRef.current ? activeElementOf(rootRef.current) : null
      if (!rootRef.current?.contains(active)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      } else if (e.shiftKey ? active === first : active === last) {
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

  if (!image) return null

  const toggleZoom = () => {
    const img = imgRef.current
    if (zoom !== undefined || !img) return setZoom(undefined)
    // Its own size, or twice the fitted one when it is no bigger than that.
    setZoom(Math.max(img.naturalWidth, Math.round(img.clientWidth * 2)))
  }

  const onTouchStart = (e: TouchEvent) => {
    touch.current =
      e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : undefined
  }
  const onTouchEnd = (e: TouchEvent) => {
    const from = touch.current
    touch.current = undefined
    // A zoomed picture is panned, not swiped.
    if (!from || zoom !== undefined || e.changedTouches.length !== 1) return
    const dx = e.changedTouches[0].clientX - from.x
    const dy = e.changedTouches[0].clientY - from.y
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1)
  }

  const name = fileNameOf(image.name)
  return (
    <div ref={rootRef} className="awr-viewer" role="dialog" aria-modal="true" aria-label={name}>
      <div className="awr-viewer__bar">
        <span className="awr-viewer__name" title={image.name}>
          {name}
        </span>
        {count > 1 && (
          <span className="awr-viewer__count" aria-live="polite">
            {L.imageCount(at + 1, count)}
          </span>
        )}
        <button
          type="button"
          className="awr-iconbtn awr-viewer__zoom"
          aria-label={L.imageZoom}
          title={L.imageZoom}
          aria-pressed={zoom !== undefined}
          onClick={toggleZoom}
        >
          {zoom !== undefined ? <ShrinkIcon size={18} /> : <ExpandIcon size={18} />}
        </button>
        {/* A download of the same bytes, with the file's name: a link with `download`, so
            nothing navigates and no window opens. */}
        <a
          className="awr-iconbtn awr-viewer__download"
          href={image.src}
          download={name}
          aria-label={L.fileDownload(name)}
          title={L.download}
        >
          <DownloadIcon size={18} />
        </a>
        <button
          ref={closeRef}
          type="button"
          className="awr-iconbtn awr-viewer__close"
          aria-label={L.close}
          title={L.close}
          onClick={onClose}
        >
          <XIcon size={18} />
        </button>
      </div>
      <div
        className={`awr-viewer__stage${zoom !== undefined ? ' is-zoomed' : ''}`}
        // The backdrop: a click beside the picture closes.
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose()
        }}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <img
          ref={imgRef}
          key={image.src}
          className="awr-viewer__img"
          src={image.src}
          alt={image.alt ?? name}
          style={zoom !== undefined ? { width: zoom } : undefined}
          onClick={toggleZoom}
          onDoubleClick={(e) => e.preventDefault()}
          draggable={false}
        />
      </div>
      {count > 1 && (
        <>
          <button
            type="button"
            className="awr-iconbtn awr-viewer__nav awr-viewer__nav--prev"
            aria-label={L.imagePrevious}
            title={L.imagePrevious}
            onClick={() => go(-1)}
          >
            <span aria-hidden="true">‹</span>
          </button>
          <button
            type="button"
            className="awr-iconbtn awr-viewer__nav awr-viewer__nav--next"
            aria-label={L.imageNext}
            title={L.imageNext}
            onClick={() => go(1)}
          >
            <span aria-hidden="true">›</span>
          </button>
        </>
      )}
    </div>
  )
}

/** Draws the viewer your way; `fallback` is the built-in `<ImageViewer>`, to wrap or ignore. */
export type RenderImageViewer = (props: ImageViewerProps, fallback: ReactNode) => ReactNode

/** How pictures in a transcript open: in the viewer (the default), or as a link in a new tab. */
interface ImageViewerSetting {
  enabled: boolean
  render?: RenderImageViewer
}
const ImageViewerContext = createContext<ImageViewerSetting>({ enabled: true })

/** Sets how the pictures under it open (`<AgentChat imageViewer>` / `<MessageList imageViewer>`). */
export const ImageViewerProvider = ({
  enabled = true,
  render,
  children,
}: {
  enabled?: boolean
  render?: RenderImageViewer
  children: ReactNode
}) => {
  // One value while nothing changes: every picture and every link to a file of the transcript
  // reads it, and a new object each render (the host's, with every piece of a streamed answer)
  // drew them all again.
  const value = useMemo(() => ({ enabled, render }), [enabled, render])
  return <ImageViewerContext.Provider value={value}>{children}</ImageViewerContext.Provider>
}

/** Whether pictures here open in the viewer (`imageViewer`; else `ImageThumb` is a plain link). */
export const useImageViewerOn = (): boolean => useContext(ImageViewerContext).enabled

/** The host's way of drawing the viewer (`renderImageViewer`), if any. */
export const useImageViewerRender = (): RenderImageViewer | undefined =>
  useContext(ImageViewerContext).render

/** `.png` for a `data:image/png…` URL (a picture that has no file name of its own). */
export const imageExtensionOf = (src: string): string => {
  const type = /^data:image\/([a-z0-9.+-]+)/i.exec(src)?.[1]?.toLowerCase()
  return !type ? '' : type === 'jpeg' ? '.jpg' : type === 'svg+xml' ? '.svg' : `.${type}`
}

export interface ImageThumbProps {
  src: string
  /** The file's name or path. */
  name: string
  alt: string
  /** Classes of the thumbnail's control and of its `<img>`. */
  className?: string
  imgClassName?: string
  title?: string
  labels?: AgentLabelsOverride
}

/** The pictures of the message a thumbnail is in, in the order of the page. */
const groupOf = (button: HTMLElement): { images: ViewerImage[]; index: number } => {
  const scope = button.closest('.awr-msg') ?? button.parentElement ?? button
  const buttons = [...scope.querySelectorAll<HTMLElement>('[data-awr-image]')]
  const images = buttons.flatMap((b): ViewerImage[] => {
    const img = b.querySelector('img')
    return img
      ? [{ src: img.currentSrc || img.src, name: b.dataset.awrImage || img.alt, alt: img.alt }]
      : []
  })
  return { images, index: Math.max(0, buttons.indexOf(button)) }
}

/**
 * A picture in the transcript: a thumbnail that opens the viewer over the chat (a button - click,
 * Enter or Space), with the other pictures of its message to go through. With the viewer
 * switched off it is what it was: a link that opens the picture in a new tab.
 */
export const ImageThumb = ({
  src,
  name,
  alt,
  className,
  imgClassName,
  title,
  labels,
}: ImageThumbProps) => {
  const L = useLabels(labels)
  const { enabled, render } = useContext(ImageViewerContext)
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState<
    { images: ViewerImage[]; index: number; host: Element | ShadowRoot } | undefined
  >(undefined)
  const img = <img className={imgClassName} src={src} alt={alt} />
  if (!enabled) {
    return (
      <a className={className} href={src} target="_blank" rel="noopener noreferrer" title={title}>
        {img}
      </a>
    )
  }
  const close = () => {
    setOpen(undefined)
    // Back to where the person was.
    ref.current?.focus()
  }
  const viewer = (o: NonNullable<typeof open>): ImageViewerProps => ({
    images: o.images,
    index: o.index,
    onIndex: (index) => setOpen({ ...o, index }),
    onClose: close,
    labels,
  })
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={['awr-imgbtn', className].filter(Boolean).join(' ')}
        data-awr-image={name}
        aria-label={L.imageOpen(fileNameOf(name))}
        aria-haspopup="dialog"
        title={title}
        onClick={(e) => {
          const button = e.currentTarget
          setOpen({
            ...groupOf(button),
            // Inside the chat's element, so its theme applies; it covers the window from there.
            // (In a shadow root with no chat around it, the root itself: its styles apply there.)
            host: portalHostOf(button, '.awr-chat, .awr-theme'),
          })
        }}
      >
        {img}
      </button>
      {open &&
        createPortal(
          render ? (
            render(viewer(open), <ImageViewer {...viewer(open)} />)
          ) : (
            <ImageViewer {...viewer(open)} />
          ),
          open.host,
        )}
    </>
  )
}
