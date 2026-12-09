// Studio's addresses (the in-browser mode): a pipeline of this browser and its version have a path
// of their own, so a link opens exactly that graph - on THIS device (the data is local).
//
//   /studio/                                  the Studio: the canvas as this tab left it (its draft)
//   /studio/pipeline/<uuid>/v/<n>             version n of the pipeline whose id is <uuid>
//   /studio/pipeline/<uuid>                   its latest version (the path then names it: /v/<n>)
//   /studio/import/<uuid>                     the graph the app handed over as handoff <uuid>
//                                             (taken once, saved as a new pipeline, then the
//                                             path is that pipeline's)
//
// A path is never trusted: only a lower-case UUID is an id (`crypto.randomUUID()`'s shape), a
// version is a whole number from 1, nothing else - no other segment, no trailing slash, no
// percent-escape, no `..`. Anything else is `unknown` (said as "not found", nothing read). An id
// is used as a key of an IndexedDB index lookup or of a handoff slot only after this check, and
// never as HTML. The site rewrites exactly these shapes to Studio's page (apps/site/public/
// _redirects); every other path under /studio/ stays a 404. Pure: tests/routes.test.ts.

/** The page's base path (Vite's `BASE_URL`): `/studio/` on the site. */
export const STUDIO_BASE = '/studio/'

/** The longest path read at all (characters): anything longer is `unknown` before any parsing. */
export const MAX_PATH_CHARS = 200

/** The highest version a path may name. */
export const MAX_VERSION = 999_999_999

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const VERSION = /^[1-9][0-9]{0,8}$/

/** Whether `id` is a pipeline id: a lower-case UUID exactly. */
export const isPipelineId = (id: unknown): id is string => typeof id === 'string' && UUID.test(id)

export type StudioRoute =
  /** The Studio's own page: no pipeline named. */
  | { kind: 'home' }
  /** A pipeline of this browser; without `version`, its latest. */
  | { kind: 'pipeline'; id: string; version?: number }
  /** A graph handed from the app (`/studio/import/<handoff id>`). */
  | { kind: 'import'; id: string }
  /** A path under the base that names nothing this page knows: "not found", nothing read. */
  | { kind: 'unknown' }

/** The base as Vite gives it, made `/…/`. */
const baseOf = (base: string): string => `/${base.replace(/^\/+|\/+$/g, '')}/`.replace('//', '/')

/** What a path (`location.pathname`) names. */
export const parseStudioPath = (pathname: string, base: string = STUDIO_BASE): StudioRoute => {
  const root = baseOf(base)
  if (typeof pathname !== 'string' || pathname.length > MAX_PATH_CHARS) return { kind: 'unknown' }
  if (pathname === root || pathname === root.slice(0, -1) || pathname === `${root}index.html`)
    return { kind: 'home' }
  if (!pathname.startsWith(root)) return { kind: 'unknown' }
  const parts = pathname.slice(root.length).split('/')
  // Exactly 2 or 4 segments (checked below): never a part more or less.
  const [what, id, v, n] = parts
  if (what === 'import' && parts.length === 2 && isPipelineId(id)) return { kind: 'import', id }
  if (what !== 'pipeline' || !isPipelineId(id)) return { kind: 'unknown' }
  if (parts.length === 2) return { kind: 'pipeline', id }
  if (parts.length === 4 && v === 'v' && n !== undefined && VERSION.test(n))
    return { kind: 'pipeline', id, version: Number(n) }
  return { kind: 'unknown' }
}

/** The path of a route (the inverse of {@link parseStudioPath}); `unknown` is the base. */
export const studioPath = (route: StudioRoute, base: string = STUDIO_BASE): string => {
  const root = baseOf(base)
  if (route.kind === 'pipeline' && isPipelineId(route.id)) {
    const v = route.version
    return v !== undefined && Number.isInteger(v) && v >= 1 && v <= MAX_VERSION
      ? `${root}pipeline/${route.id}/v/${v}`
      : `${root}pipeline/${route.id}`
  }
  if (route.kind === 'import' && isPipelineId(route.id)) return `${root}import/${route.id}`
  return root
}

/** The address of a version of a pipeline, absolute on `origin` (a link to bookmark or share). */
export const pipelineUrl = (
  origin: string,
  id: string,
  version: number,
  base: string = STUDIO_BASE,
): string => `${origin}${studioPath({ kind: 'pipeline', id, version }, base)}`
