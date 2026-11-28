import { useEffect, useState } from 'react'
import type { VirtualFileSystem } from '@dudko.dev/agent-web'
import {
  HTML_PREVIEW_MAX_CHARS,
  SandboxedFrame,
  SourceView,
  useLabels,
  type HtmlPreviewOptions,
} from '@dudko.dev/agent-web-react'
import { readBytes } from '../files/workspace.ts'
import { useI18n } from '../i18n/react.tsx'

/**
 * How an HTML file of the workspace is shown, everywhere in the app: drawn by the React package's
 * sandboxed frame, as a STATIC page. `scripts` stays false, and must: the frame has no
 * `allow-scripts`, so nothing in the page runs; and were it switched on, the page's own
 * Content-Security-Policy (`script-src 'self'`, which a `srcdoc` frame inherits) would still
 * refuse every inline script - there is no way to run a previewed page's scripts here without
 * loosening the app's own policy, so the app does not offer it. See CLAUDE.md ("HTML preview").
 */
export const HTML_PREVIEW: HtmlPreviewOptions = Object.freeze({ scripts: false })

export const isHtmlFile = (path: string, mimeType = ''): boolean =>
  /\.x?html?$/i.test(path) || /^(text\/html|application\/xhtml\+xml)\b/i.test(mimeType)

/**
 * An HTML file of the Files panel: the page in the sandboxed frame (opaque origin, no network,
 * no scripts), or its source as text. The switch and the labels are the app's, outside the frame.
 */
export const HtmlFilePreview = ({ files, path }: { files: VirtualFileSystem; path: string }) => {
  const { labels } = useI18n()
  const L = useLabels(labels)
  const [html, setHtml] = useState<string | undefined>()
  const [view, setView] = useState<'preview' | 'source'>('preview')

  useEffect(() => {
    let active = true
    const read = () =>
      void readBytes(files, path).then(
        (file) => active && setHtml(file ? new TextDecoder().decode(file.bytes) : undefined),
        () => active && setHtml(undefined),
      )
    read()
    const off = files.onChange(read)
    return () => {
      active = false
      off()
    }
  }, [files, path])

  if (html === undefined) return null
  const tooLarge = html.length > HTML_PREVIEW_MAX_CHARS
  const showing = tooLarge ? 'source' : view
  return (
    <SandboxedFrame
      className="awr-frame--html workspace__html"
      title={L.htmlFrameName(path)}
      html={showing === 'preview' ? html : undefined}
      scripts={false}
      label={
        <span className="awr-frame__titles">
          <span className="awr-frame__title">{path.split('/').pop()}</span>
          <span className="awr-frame__badges">
            {showing === 'preview' ? `${L.htmlSandboxed} · ${L.htmlNoNetwork}` : L.htmlSourceNote}
          </span>
        </span>
      }
      actions={
        tooLarge ? undefined : (
          <button
            type="button"
            className="btn btn--small workspace__htmlswitch"
            onClick={() => setView(showing === 'preview' ? 'source' : 'preview')}
          >
            {showing === 'preview' ? L.fileSource : L.preview}
          </button>
        )
      }
      footer={
        <>
          <code>{path}</code>
          <span className="awr-frame__footmeta">· {L.htmlScripts(false)}</span>
        </>
      }
    >
      {showing === 'source' ? (
        <>
          {tooLarge ? <p className="awr-fileview__cut">{L.htmlTooLarge}</p> : null}
          <SourceView text={html} html labels={labels} className="awr-frame__source" />
        </>
      ) : undefined}
    </SandboxedFrame>
  )
}
