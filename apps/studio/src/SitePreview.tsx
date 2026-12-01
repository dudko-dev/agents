// The Preview pane: a page of the workspace (what a node wrote with fs_write).
//
// LIVE first (site-preview.ts): the folder's files posted, as bytes, to the site preview on
// ANOTHER origin (the sandbox Worker's static loader; on loopback the other loopback name), whose
// service worker serves them - the page runs there, components and all, under a policy with no
// connection. The frame gets `allow-scripts allow-same-origin` only for that other origin.
// When it does not answer (offline, blocked, no service worker), the FALLBACK: the page shown in a
// frame that runs nothing of it (preview.ts: an empty sandbox, the document's own policy, the
// Studio's policy inherited by the srcdoc frame), its stylesheets and images inlined - and the
// pane says why. A width switch (desktop / phone) and "Download .zip" of the page's folder (zip.ts).
import { useCallback, useEffect, useRef, useState } from 'react'
import type { VirtualFileSystem } from '@dudko.dev/agent-web'
import { PREVIEW_SANDBOX, previewDocument } from './preview.ts'
import {
  filesMessage,
  LIVE_PREVIEW_MAX_BYTES,
  LIVE_PREVIEW_MAX_FILES,
  LIVE_PREVIEW_SANDBOX,
  liveFrameAllowed,
  loaderUrl,
  newNonce,
  readLoaderMessage,
  sitePath,
  sitePreviewOriginFor,
  type SiteFile,
} from './site-preview.ts'
import { zip } from './zip.ts'

const decode = (content: string, encoding: 'utf8' | 'base64'): Uint8Array =>
  encoding === 'base64'
    ? Uint8Array.from(atob(content), (c) => c.charCodeAt(0))
    : new TextEncoder().encode(content)

/** How long the loader may take to say it is ready, then to show the page. */
const READY_MS = 8000
const SHOWN_MS = 20_000

/** The folder's files, relative to it, as the live preview takes them. */
const siteFiles = async (vfs: VirtualFileSystem, folder: string): Promise<SiteFile[]> => {
  const out: SiteFile[] = []
  let total = 0
  for (const info of await vfs.list(folder)) {
    const path = sitePath(folder, info.path)
    if (!path) continue
    const f = await vfs.read(info.path)
    if (!f) continue
    const bytes = decode(f.content, f.encoding)
    total += bytes.byteLength
    if (out.length >= LIVE_PREVIEW_MAX_FILES || total > LIVE_PREVIEW_MAX_BYTES) {
      throw new Error('the site is over the live preview’s limits (2000 files, 64 MB)')
    }
    out.push({ path, data: bytes.slice().buffer as ArrayBuffer })
  }
  return out
}

type Live =
  | { state: 'starting'; nonce: string; origin: string }
  | { state: 'shown'; nonce: string; origin: string }
  | { state: 'fallback'; reason: string }

export const SitePreview = ({
  vfs,
  path,
  onClose,
}: {
  vfs: VirtualFileSystem
  path: string
  onClose: () => void
}) => {
  const [doc, setDoc] = useState<string>()
  const [error, setError] = useState<string>()
  const [width, setWidth] = useState<'desktop' | 'phone'>('desktop')
  const [epoch, setEpoch] = useState(0)
  const [live, setLive] = useState<Live>()
  const frame = useRef<HTMLIFrameElement>(null)
  const folder = path.slice(0, path.lastIndexOf('/') + 1)

  // The live preview: a fresh nonce and loader per Reload.
  useEffect(() => {
    const origin = sitePreviewOriginFor(location)
    if (!liveFrameAllowed(origin, location.origin)) {
      setLive({ state: 'fallback', reason: 'no other origin to run it on' })
      return
    }
    const nonce = newNonce()
    setLive({ state: 'starting', nonce, origin })
    let done = false
    const files = siteFiles(vfs, folder)
    files.catch(() => {})
    const fallback = (reason: string) => {
      if (done) return
      done = true
      setLive({ state: 'fallback', reason })
    }
    let timer = setTimeout(() => fallback('the preview site did not answer'), READY_MS)
    const onMessage = (event: MessageEvent) => {
      if (done) return
      const m = readLoaderMessage(event, { frame: frame.current?.contentWindow, origin, nonce })
      if (!m) return
      if (m.type === 'error') {
        clearTimeout(timer)
        fallback(m.reason)
      } else if (m.type === 'ready') {
        clearTimeout(timer)
        timer = setTimeout(() => fallback('the preview did not open'), SHOWN_MS)
        const entry = sitePath(folder, path)
        void files.then(
          (list) => {
            if (done) return
            if (!entry || !list.some((f) => f.path === entry)) {
              clearTimeout(timer)
              fallback('the page is not in its folder')
              return
            }
            const { message, transfer } = filesMessage(nonce, entry, list)
            // To the preview's origin only: nobody else may receive the site.
            frame.current?.contentWindow?.postMessage(message, origin, transfer)
          },
          (err: unknown) => {
            clearTimeout(timer)
            fallback(err instanceof Error ? err.message : String(err))
          },
        )
      } else {
        clearTimeout(timer)
        done = true
        setLive({ state: 'shown', nonce, origin })
      }
    }
    window.addEventListener('message', onMessage)
    return () => {
      done = true
      clearTimeout(timer)
      window.removeEventListener('message', onMessage)
    }
  }, [vfs, path, folder, epoch])

  // The fallback: the page with nothing of it run.
  const fallingBack = live?.state === 'fallback'
  useEffect(() => {
    if (!fallingBack) return
    let alive = true
    void (async () => {
      const page = await vfs.read(path)
      if (!page) throw new Error(`${path} is not in the workspace any more.`)
      const html = new TextDecoder().decode(decode(page.content, page.encoding))
      const out = await previewDocument(
        path,
        html,
        async (p) => {
          const f = await vfs.read(p)
          return f ? new TextDecoder().decode(decode(f.content, f.encoding)) : undefined
        },
        (p) => vfs.readDataUrl(p),
      )
      if (alive) {
        setDoc(out)
        setError(undefined)
      }
    })().catch(
      (err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)),
    )
    return () => {
      alive = false
    }
  }, [vfs, path, fallingBack, epoch])

  const download = useCallback(async () => {
    try {
      const files = await vfs.list(folder)
      const entries = await Promise.all(
        files.map(async (info) => {
          const f = await vfs.read(info.path)
          return {
            name: info.path.replace(/^\//, ''),
            data: f ? decode(f.content, f.encoding) : new Uint8Array(),
            date: new Date(info.updatedAt),
          }
        }),
      )
      const bytes = zip(entries)
      const url = URL.createObjectURL(
        new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' }),
      )
      const a = document.createElement('a')
      a.href = url
      a.download = `${folder.split('/').filter(Boolean).pop() ?? 'site'}.zip`
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [vfs, folder])

  const host = live && live.state !== 'fallback' ? new URL(live.origin).host : undefined
  return (
    <section className="st-preview" aria-label={`Preview of ${path}`}>
      <header className="st-preview__head">
        <button type="button" className="st-btn st-btn--ghost" onClick={onClose}>
          ← Back
        </button>
        <code className="st-preview__path" title={path}>
          {path}
        </code>
        <div className="st-tabs" role="group" aria-label="Preview width">
          {(['desktop', 'phone'] as const).map((w) => (
            <button
              key={w}
              type="button"
              className={`st-tab${width === w ? ' is-active' : ''}`}
              aria-pressed={width === w}
              onClick={() => setWidth(w)}
            >
              {w === 'desktop' ? 'Desktop' : 'Phone'}
            </button>
          ))}
        </div>
        <button type="button" className="st-btn" onClick={() => setEpoch((n) => n + 1)}>
          Reload
        </button>
        <button type="button" className="st-btn st-btn--primary" onClick={() => void download()}>
          Download .zip
        </button>
      </header>
      {live?.state === 'fallback' ? (
        <p className="st-muted st-small" data-testid="preview-mode" data-mode="static">
          Shown without its scripts: the live preview did not start ({live.reason}). Nothing of the
          page runs in this frame, and it reaches nothing outside it. The .zip holds every file of{' '}
          {folder}.
        </p>
      ) : (
        <p className="st-muted st-small" data-testid="preview-mode" data-mode="live">
          <span className="st-live-dot" aria-hidden="true" /> Live: the site runs - its scripts and
          components too - on another site ({host}) that holds nothing of yours, and nothing it runs
          reaches the network. The .zip holds every file of {folder}.
        </p>
      )}
      {error ? (
        <p className="st-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className={`st-preview__stage st-preview__stage--${width}`}>
        {live && live.state !== 'fallback' ? (
          <iframe
            key={live.nonce}
            ref={frame}
            className="st-preview__frame st-preview__frame--live"
            title={`Preview of ${path}`}
            sandbox={LIVE_PREVIEW_SANDBOX}
            allow=""
            referrerPolicy="no-referrer"
            src={loaderUrl(live.origin, live.nonce)}
            data-state={live.state}
          />
        ) : doc !== undefined && live ? (
          <iframe
            className="st-preview__frame"
            title={`Preview of ${path}`}
            sandbox={PREVIEW_SANDBOX}
            referrerPolicy="no-referrer"
            srcDoc={doc}
          />
        ) : (
          <p className="st-muted st-pad">Loading…</p>
        )}
      </div>
    </section>
  )
}
