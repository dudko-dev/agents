// The LIVE preview of a site: its pages run, components and all, in a frame on ANOTHER origin -
// the site preview of apps/app-sandbox (https://agent-demo-apps.dudko.workers.dev/site-preview/v1/,
// static files Cloudflare serves without a script), which holds nothing of this page's: not its
// storage, not the vault, not the keys. The Studio posts it the site's files (bytes, no URL);
// its loader keeps them in a service worker of its own and opens the entry page, every answer
// under a policy with connect-src 'none'. The frame's `allow-scripts allow-same-origin` is given
// ONLY to that other origin (`liveFrameAllowed`). Studio's half of the protocol is here, pure
// (tests/site-preview.test.ts); the loader's half is apps/app-sandbox/public/site-preview/v1/.
// When the other origin does not answer, SitePreview.tsx shows the page without its scripts
// (preview.ts) and says why.

/** The site preview's origin on the site. One origin: the CSP's frame-src names it alone. */
export const SITE_PREVIEW_ORIGIN = 'https://agent-demo-apps.dudko.workers.dev'
export const SITE_PREVIEW_PATH = '/site-preview/v1/'
export const SITE_PREVIEW_PROTOCOL = 'dd-site-preview'
export const SITE_PREVIEW_VERSION = 1

/** The live frame's sandbox: scripts, on the frame's own (other) origin. Never for this origin. */
export const LIVE_PREVIEW_SANDBOX = 'allow-scripts allow-same-origin'

/** At most this many files, this many bytes (the loader refuses more). */
export const LIVE_PREVIEW_MAX_FILES = 2000
export const LIVE_PREVIEW_MAX_BYTES = 64 * 1024 * 1024

const OTHER_LOOPBACK: Record<string, string> = { localhost: '127.0.0.1', '127.0.0.1': 'localhost' }

/**
 * Where the site preview is for a Studio at `where`: on the site, the sandbox Worker's origin; on
 * loopback (`vite dev` / `vite preview`, the browser tests) the OTHER loopback name on the same
 * port - another origin and another site, served by the Studio's own preview server.
 */
export const sitePreviewOriginFor = (where: {
  protocol: string
  hostname: string
  port: string
}): string => {
  const other = OTHER_LOOPBACK[where.hostname]
  return other
    ? `${where.protocol}//${other}${where.port ? `:${where.port}` : ''}`
    : SITE_PREVIEW_ORIGIN
}

/**
 * Whether a live frame (scripts on, its own origin kept) may be made for `previewOrigin`: only
 * when it is NOT this page's origin - same-origin, `allow-scripts allow-same-origin` would hand
 * the site this page, its storage and its vault.
 */
export const liveFrameAllowed = (previewOrigin: string, ownOrigin: string): boolean => {
  let url: URL
  try {
    url = new URL(previewOrigin)
  } catch {
    return false
  }
  return url.origin === previewOrigin && previewOrigin !== ownOrigin && ownOrigin !== 'null'
}

/** A fresh nonce: the loader echoes it, and only a message with it is taken. */
export const newNonce = (): string => {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The loader's address for a nonce. */
export const loaderUrl = (previewOrigin: string, nonce: string): string =>
  `${previewOrigin}${SITE_PREVIEW_PATH}#n=${nonce}`

export type LoaderMessage =
  { type: 'ready' } | { type: 'shown' } | { type: 'error'; reason: string }

/**
 * What the loader said, or undefined: only from the frame this page made (`frame`), on the
 * preview's origin, with this frame's nonce. Anything else - another window, another origin, a
 * page of the site posting up - is ignored.
 */
export const readLoaderMessage = (
  event: { source: unknown; origin: string; data: unknown },
  expected: { frame: unknown; origin: string; nonce: string },
): LoaderMessage | undefined => {
  if (!expected.frame || event.source !== expected.frame) return undefined
  if (event.origin !== expected.origin) return undefined
  const d = event.data as Record<string, unknown> | null
  if (!d || typeof d !== 'object') return undefined
  if (d.protocol !== SITE_PREVIEW_PROTOCOL || d.version !== SITE_PREVIEW_VERSION) return undefined
  if (d.nonce !== expected.nonce) return undefined
  if (d.type === 'ready' || d.type === 'shown') return { type: d.type }
  if (d.type === 'error')
    return { type: 'error', reason: String(d.reason ?? 'unknown').slice(0, 200) }
  return undefined
}

export interface SiteFile {
  /** Relative to the site's folder (`index.html`, `img/hero.png`). */
  path: string
  data: ArrayBuffer
}

/** The files message: posted to the preview's origin only, its buffers transferred. */
export const filesMessage = (
  nonce: string,
  entry: string,
  files: SiteFile[],
): { message: unknown; transfer: ArrayBuffer[] } => ({
  message: {
    protocol: SITE_PREVIEW_PROTOCOL,
    version: SITE_PREVIEW_VERSION,
    type: 'files',
    nonce,
    entry,
    files: files.map((f) => ({ path: f.path, data: f.data })),
  },
  transfer: files.map((f) => f.data),
})

/** A site's file path, relative to its folder - the loader's rule (no `..`, nothing encoded). */
export const sitePath = (folder: string, path: string): string | undefined => {
  if (!path.startsWith(folder)) return undefined
  const rel = path.slice(folder.length)
  if (!rel || rel.length > 300 || rel.includes('\\') || /[\u0000-\u001f\u007f?#%]/.test(rel))
    return undefined
  const parts = rel.split('/')
  return parts.some((p) => !p || p === '.' || p === '..') ? undefined : rel
}
