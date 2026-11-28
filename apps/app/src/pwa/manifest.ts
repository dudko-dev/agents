/**
 * The web app manifest, typed, written to `manifest.webmanifest` by the build (`vite.config.ts`).
 * The app is installable on its own: its id and scope are `/app/`, not the site's.
 */

export interface ManifestIcon {
  src: string
  sizes: string
  type: 'image/png'
  purpose: 'any' | 'maskable'
}

/** `share_target` (Web Share Target, level 2: files by POST). */
export interface ShareTarget {
  action: string
  method: 'POST'
  enctype: 'multipart/form-data'
  params: {
    title?: string
    text?: string
    url?: string
    files: { name: string; accept: string[] }[]
  }
}

/** `file_handlers` (File Handling API): files opened with the installed app. */
export interface FileHandler {
  action: string
  accept: Record<string, string[]>
  launch_type?: 'single-client' | 'multiple-clients'
}

export interface WebAppManifest {
  id: string
  name: string
  short_name: string
  description: string
  lang: string
  dir: 'ltr'
  start_url: string
  scope: string
  display: 'standalone'
  display_override: ('window-controls-overlay' | 'standalone')[]
  orientation: 'any'
  theme_color: string
  background_color: string
  categories: string[]
  icons: ManifestIcon[]
  shortcuts: { name: string; short_name: string; url: string; icons: ManifestIcon[] }[]
  share_target?: ShareTarget
  file_handlers?: FileHandler[]
}

/** The site's colours (apps/site/src/styles/tokens.css: --c-bg). */
export const THEME_COLOR = '#04070e'

/** What `?action=` the app understands on start (the manifest's shortcuts). */
export const START_ACTIONS = ['new-chat'] as const

const icon = (
  base: string,
  name: string,
  size: number,
  purpose: ManifestIcon['purpose'],
): ManifestIcon => ({
  src: `${base}icons/${name}`,
  sizes: `${size}x${size}`,
  type: 'image/png',
  purpose,
})

/**
 * Receiving files - shared from another app, or opened with this one - arrives with the files
 * phase. These fields are typed and ready, and deliberately NOT in the manifest yet: with them the
 * system would offer the app as a share target and a PDF opener today, and a share would POST to
 * a page that cannot take it. The files phase adds the service worker's POST handler (files into
 * the workspace) and the `launchQueue` consumer, then passes `capture: true`.
 */
export const fileCapture = (
  base: string,
): Pick<WebAppManifest, 'share_target' | 'file_handlers'> => ({
  share_target: {
    action: `${base}share`,
    method: 'POST',
    enctype: 'multipart/form-data',
    params: {
      title: 'title',
      text: 'text',
      url: 'url',
      files: [
        {
          name: 'files',
          accept: [
            'application/pdf',
            'image/png',
            'image/jpeg',
            'image/webp',
            'image/gif',
            'text/plain',
            'text/csv',
            'application/json',
          ],
        },
      ],
    },
  },
  file_handlers: [
    {
      action: `${base}open`,
      accept: {
        'application/pdf': ['.pdf'],
        'image/png': ['.png'],
        'image/jpeg': ['.jpg', '.jpeg'],
        'image/webp': ['.webp'],
      },
      launch_type: 'single-client',
    },
  ],
})

export const buildManifest = (
  base: string,
  options: { capture?: boolean } = {},
): WebAppManifest => ({
  id: base,
  name: 'Agent · dudko.dev',
  short_name: 'Agent',
  description:
    'A calm AI assistant that runs in your browser, on your own API key: it plans, runs small programs and SQL for exact answers, and keeps everything on your device.',
  lang: 'en',
  dir: 'ltr',
  start_url: base,
  scope: base,
  display: 'standalone',
  display_override: ['window-controls-overlay', 'standalone'],
  orientation: 'any',
  theme_color: THEME_COLOR,
  background_color: THEME_COLOR,
  categories: ['productivity', 'utilities'],
  icons: [
    icon(base, 'icon-192.png', 192, 'any'),
    icon(base, 'icon-512.png', 512, 'any'),
    icon(base, 'icon-maskable-192.png', 192, 'maskable'),
    icon(base, 'icon-maskable-512.png', 512, 'maskable'),
  ],
  shortcuts: [
    {
      name: 'New chat',
      short_name: 'New chat',
      url: `${base}?action=new-chat`,
      icons: [icon(base, 'icon-192.png', 192, 'any')],
    },
  ],
  ...(options.capture ? fileCapture(base) : {}),
})
