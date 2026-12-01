// The Preview pane: a page of the workspace (what a node wrote with fs_write) shown in a frame
// that runs nothing of it - its images inlined as data: URIs, so a page of components shows the
// markup they enhance (progressive enhancement) without running them (preview.ts: an empty sandbox, the document's own policy, the Studio's
// policy inherited by the srcdoc frame), its stylesheets inlined from the workspace. A width switch
// (desktop / phone) and "Download .zip" of the page's folder (zip.ts: stored, no dependency).
import { useCallback, useEffect, useState } from 'react'
import type { VirtualFileSystem } from '@dudko.dev/agent-web'
import { PREVIEW_SANDBOX, previewDocument } from './preview.ts'
import { zip } from './zip.ts'

const decode = (content: string, encoding: 'utf8' | 'base64'): Uint8Array =>
  encoding === 'base64'
    ? Uint8Array.from(atob(content), (c) => c.charCodeAt(0))
    : new TextEncoder().encode(content)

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
  const folder = path.slice(0, path.lastIndexOf('/') + 1)

  useEffect(() => {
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
  }, [vfs, path, epoch])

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
      <p className="st-muted st-small">
        Shown as written, with nothing of it run: scripts are off in this frame, and it reaches
        nothing outside it. The .zip holds every file of {folder}.
      </p>
      {error ? (
        <p className="st-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className={`st-preview__stage st-preview__stage--${width}`}>
        {doc !== undefined ? (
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
