import type { HtmlPreviewOptions } from '@dudko.dev/agent-web-react'

/**
 * How an HTML file of the workspace is shown, everywhere in the app - under an answer and in the
 * Files panel: drawn by the React package's sandboxed frame, as a STATIC page. `scripts` stays
 * false, and must: the frame has no `allow-scripts`, so nothing in the page runs; and were it
 * switched on, the page's own Content-Security-Policy (`script-src 'self'`, which a `srcdoc` frame
 * inherits) would still refuse every inline script - there is no way to run a previewed page's
 * scripts here without loosening the app's own policy, so the app does not offer it. See
 * CLAUDE.md ("HTML preview").
 */
export const HTML_PREVIEW: HtmlPreviewOptions = Object.freeze({ scripts: false })
