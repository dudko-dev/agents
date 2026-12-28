// The /download/ page's script (src/pages/download.astro): the latest desktop builds as the site's
// Worker lists them (GET /api/version, apps/worker/src/downloads.ts). Without it, before the first
// release, or when the list cannot be read, the page keeps its notes and offers no file.

export const PLATFORMS = ['macos', 'windows', 'linux'] as const
export type Platform = (typeof PLATFORMS)[number]

const EXTENSIONS: Record<Platform, string> = { macos: 'zip', windows: 'zip', linux: 'tar.gz' }

export interface ReleaseFile {
  url: string
  sha256: string
  bytes: number
}

export interface Release {
  version: string
  /** The day of the release, `2026-01-31`, or '' when the list does not say. */
  day: string
  files: Partial<Record<Platform, ReleaseFile>>
}

/**
 * The manifest, or null when it is not one. A file is taken only under the name and address the
 * publisher writes, so the page never links anywhere else.
 */
export const readRelease = (value: unknown): Release | null => {
  const { version, released, artifacts } = (value ?? {}) as Record<string, unknown>
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) return null
  if (!Array.isArray(artifacts)) return null
  const files: Release['files'] = {}
  for (const platform of PLATFORMS) {
    const name = `ai-agent-${version}-${platform}.${EXTENSIONS[platform]}`
    const url = `/builds/${version}/${name}`
    const found = (artifacts as Record<string, unknown>[]).find((a) => a?.name === name)
    if (!found || found.url !== url) continue
    const { sha256, bytes } = found
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) continue
    if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes <= 0) continue
    files[platform] = { url, sha256, bytes }
  }
  if (Object.keys(files).length === 0) return null
  const day = typeof released === 'string' ? (/^\d{4}-\d{2}-\d{2}/.exec(released)?.[0] ?? '') : ''
  return { version, day, files }
}

/** A download's size in megabytes, as a browser counts it (1 MB = 1,000,000 bytes). */
export const formatSize = (bytes: number): string =>
  `${(bytes / 1e6).toFixed(bytes < 10e6 ? 1 : 0)} MB`

type State = { release: Release } | { state: 'empty' | 'error' }

/** What /api/version says: a release, nothing published yet (404), or no usable answer. */
export const loadRelease = async (fetcher: typeof fetch = fetch): Promise<State> => {
  try {
    const response = await fetcher('/api/version', { headers: { accept: 'application/json' } })
    if (response.status === 404) return { state: 'empty' }
    const release = response.ok ? readRelease(await response.json()) : null
    return release ? { release } : { state: 'error' }
  } catch {
    return { state: 'error' }
  }
}

export const mountDownloads = async (root: HTMLElement): Promise<void> => {
  const result = await loadRelease()
  const status = root.querySelector<HTMLElement>('[data-status]')!
  if (!('release' in result)) {
    root.dataset.state = result.state
    status.textContent =
      result.state === 'empty'
        ? 'Not published yet: the desktop builds appear here with the first release.'
        : 'The list of downloads could not be read. Reload the page to try again.'
    return
  }
  const { version, day, files } = result.release
  root.dataset.state = 'ready'
  status.textContent = `Version ${version}${day ? `, released ${day}` : ''}.`
  for (const platform of PLATFORMS) {
    const card = root.querySelector<HTMLElement>(`[data-platform="${platform}"]`)!
    const file = files[platform]
    const meta = card.querySelector<HTMLElement>('[data-meta]')!
    meta.hidden = false
    if (!file) {
      meta.textContent = 'Not part of this release.'
      continue
    }
    const link = card.querySelector<HTMLAnchorElement>('[data-link]')!
    link.href = file.url
    link.hidden = false
    meta.textContent = `${version} · ${formatSize(file.bytes)}`
    card.querySelector<HTMLElement>('[data-sha-value]')!.textContent = file.sha256
    card.querySelector<HTMLElement>('[data-sha]')!.hidden = false
  }
}
