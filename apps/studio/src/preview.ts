// The preview of a workspace page (Preview pane): the HTML a node wrote, its stylesheets from the
// workspace inlined, shown in an iframe that runs NOTHING of it. Three layers, each enough alone
// against a script the model wrote: the frame's `sandbox` (no allow-scripts, no allow-same-origin:
// an opaque origin that reaches neither this page nor its storage), a policy of the document's own
// (`<meta>` CSP: no script, no connection, styles and data: images only), and the Studio's own
// policy, which an srcdoc frame inherits. Pure: tests/preview.test.ts.

/** The iframe's sandbox: empty - every restriction on (no scripts, an opaque origin, no forms). */
export const PREVIEW_SANDBOX = ''

/** The policy put first in the previewed document. */
export const PREVIEW_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'"

/** A path in the workspace, from a link of a page at `from` (relative, or `/`-rooted). */
export const resolveWorkspacePath = (from: string, href: string): string | undefined => {
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) return undefined // another site: not inlined
  const base = from.slice(0, from.lastIndexOf('/') + 1)
  const parts: string[] = []
  for (const p of (href.startsWith('/') ? href : base + href).split(/[?#]/)[0]!.split('/')) {
    if (!p || p === '.') continue
    if (p === '..') parts.pop()
    else parts.push(p)
  }
  return `/${parts.join('/')}`
}

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** A workspace file as a data: URI, or undefined when it is not there. */
export type ReadDataUrl = (path: string) => Promise<string | undefined>

const urlsInCss = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi

/** `url(...)` of a stylesheet at `from`: a workspace file becomes its data: URI; another site's is dropped. */
const inlineCssUrls = async (css: string, from: string, dataUrl: ReadDataUrl): Promise<string> => {
  let out = css
  for (const m of [...css.matchAll(urlsInCss)]) {
    const href = m[1] ?? m[2] ?? m[3] ?? ''
    if (href.startsWith('data:')) continue
    const target = resolveWorkspacePath(from, href)
    const uri = target ? await dataUrl(target) : undefined
    out = out.replace(m[0], uri ? `url("${uri}")` : 'none')
  }
  return out
}

/**
 * The document the frame shows: `<link rel="stylesheet" href>` of a workspace file replaced by the
 * file's text in a `<style>` (its own `url(...)` inlined), every `<img src>` of the workspace made
 * a data: URI (`read` / `dataUrl` answer undefined for a file that is not there: the link is
 * dropped, the image left empty), the preview's own policy first in the head. Nothing is fetched:
 * a link to another site is dropped too.
 */
export const previewDocument = async (
  path: string,
  html: string,
  read: (path: string) => Promise<string | undefined>,
  dataUrl: ReadDataUrl = async () => undefined,
): Promise<string> => {
  let out = html
  for (const [tag] of [...html.matchAll(/<link\b[^>]*>/gi)]) {
    if (!/\brel\s*=\s*["']?stylesheet/i.test(tag)) continue
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag)
    const target = href
      ? resolveWorkspacePath(path, href[1] ?? href[2] ?? href[3] ?? '')
      : undefined
    const raw = target ? await read(target) : undefined
    const css = raw !== undefined && target ? await inlineCssUrls(raw, target, dataUrl) : undefined
    // `</style` inside the CSS would end the element early: break it.
    out = out.replace(
      tag,
      css !== undefined ? `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>` : '',
    )
  }
  // Inline <style> blocks of the page itself.
  for (const [block, body] of [...out.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]) {
    if (!body || !urlsInCss.test(body)) continue
    urlsInCss.lastIndex = 0
    out = out.replace(block, block.replace(body, await inlineCssUrls(body, path, dataUrl)))
  }
  for (const [tag, pre, dq, sq] of [
    ...out.matchAll(/(<img\b[^>]*?\bsrc\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi),
  ]) {
    const src = dq ?? sq ?? ''
    if (src.startsWith('data:')) continue
    const target = resolveWorkspacePath(path, src)
    const uri = target ? await dataUrl(target) : undefined
    out = out.replace(tag, `${pre}"${uri ?? ''}"`)
  }
  const meta = `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(PREVIEW_POLICY)}">`
  if (/<head\b[^>]*>/i.test(out)) return out.replace(/<head\b[^>]*>/i, (h) => `${h}${meta}`)
  return `${meta}${out}`
}
