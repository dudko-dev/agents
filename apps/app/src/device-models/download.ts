import { MODEL_HOST, modelBytes, modelFileUrl, modelSources, type DeviceModel } from './models.ts'
import { Sha256 } from './sha256.ts'

/**
 * The ONE place a model's files are downloaded (in the on-device worker), and its guards - each
 * with a test in `tests/device-models.test.ts` and a mutation check:
 *
 * - **Nothing without the person's yes.** `downloadModel` needs a `DownloadConsent` naming the
 *   model AND the bytes Settings showed (`modelBytes`): without it - or for another size - it
 *   throws before any request. The page sends one only from the confirm button of the consent
 *   (`ui/settings/DeviceModel.tsx`).
 * - **Only the model's own files.** Every address is checked before the first request
 *   (`isModelFileUrl`: huggingface.co, the repository, `resolve` at a 40-digit commit, a plain
 *   path - nothing a `..`, a query or another host could turn into another file), and the answer
 *   must have come from Hugging Face or its CDN (`*.hf.co`) over https after the redirects
 *   (`landedOnHub`). No cookie, no referrer.
 * - **Exactly the file listed.** The bytes received are counted as they arrive and refused the
 *   moment they pass the listed size; at the end they must be EXACTLY that many, with exactly the
 *   pinned SHA-256 (hashed as they arrive: no second copy of a 157 MB file). `content-length` is
 *   not read at all: Hugging Face sends its JSON files compressed (gzip / br, checked 2026-11-30),
 *   and a compressed length says nothing of the bytes a stream gives.
 * - **Nothing half-kept.** A file goes into the cache only once whole and checked, so Stop (the
 *   signal) or a refusal leaves only whole, checked files - under `modelFileUrl`, the address the
 *   runtime reads it at.
 */

export interface DownloadConsent {
  model: string
  /** The size the person was shown - it must be the model's. */
  bytes: number
}

export class DownloadRefused extends Error {
  readonly reason: 'consent' | 'address' | 'landed' | 'status' | 'size' | 'hash'
  constructor(reason: DownloadRefused['reason']) {
    super(`model download refused: ${reason}`)
    this.name = 'DownloadRefused'
    this.reason = reason
  }
}

/** Whether a consent is the person's yes to exactly this model at the size shown. */
export const consentHolds = (model: DeviceModel, consent: DownloadConsent | undefined): boolean =>
  !!consent &&
  typeof consent.bytes === 'number' &&
  consent.model === model.id &&
  consent.bytes === modelBytes(model)

const REPO = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/
const COMMIT = /^[0-9a-f]{40}$/
const SEGMENT = /^[\w-][\w.-]*$/

/**
 * Whether an address is one of a model's files, exactly as the catalogue makes it AND of the one
 * shape a pinned Hugging Face file has: https, huggingface.co, no user, port, query or fragment,
 * `/<owner>/<name>/resolve/<40-digit commit>/<path>`, every segment of the path plain (no `.` or
 * `..`, nothing the URL parser would rewrite or decode). A catalogue entry that is not of that
 * shape is refused here, before any request.
 */
export const isModelFileUrl = (model: DeviceModel, url: string): boolean => {
  const file = model.files.find((f) => modelFileUrl(model, f.path) === url)
  if (!file || !file.path.split('/').every((s) => SEGMENT.test(s) && s !== '.' && s !== '..'))
    return false
  // The file's own repository and commit (another repository's, `from`, is held to the same shape).
  const { repo, revision } = file.from ?? model
  if (!REPO.test(repo) || repo.includes('..') || !COMMIT.test(revision)) return false
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  return (
    u.protocol === 'https:' &&
    u.origin === MODEL_HOST &&
    !u.username &&
    !u.password &&
    !u.port &&
    !u.search &&
    !u.hash &&
    u.href === url &&
    u.pathname === `/${repo}/resolve/${revision}/${file.path}`
  )
}

/** Whether an answer came from Hugging Face itself or its CDN (`*.hf.co`), over https. */
export const landedOnHub = (url: string): boolean => {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false
  const host = u.hostname.toLowerCase()
  return host === new URL(MODEL_HOST).hostname || host === 'hf.co' || host.endsWith('.hf.co')
}

/** What the download needs of the Cache API (the cache named `STORAGE.deviceModels`). */
export interface ModelCache {
  match(url: string): Promise<Response | undefined>
  put(url: string, response: Response): Promise<void>
  /** The addresses kept (to clear a model's other revisions). */
  keys(): Promise<string[]>
  delete(url: string): Promise<boolean>
}

export interface DownloadDeps {
  consent: DownloadConsent | undefined
  fetch: (url: string, init: RequestInit) => Promise<Response>
  cache: ModelCache
  signal: AbortSignal
  /** Bytes so far and in all (files already kept count as done). */
  onProgress?: (loaded: number, total: number) => void
}

const aborted = (signal: AbortSignal) => signal.reason ?? new DOMException('Aborted', 'AbortError')

/**
 * Delete what the cache keeps of a model's repositories (its own, and any its files come `from`)
 * at any revision but the pinned one.
 */
export const clearOtherRevisions = async (model: DeviceModel, cache: ModelCache): Promise<void> => {
  const keys = await cache.keys()
  for (const { repo, revision } of modelSources(model)) {
    const prefix = `${MODEL_HOST}/${repo}/resolve/`
    const own = `${prefix}${revision}/`
    for (const key of keys)
      if (key.startsWith(prefix) && !key.startsWith(own)) await cache.delete(key)
  }
}

/** Download every file of a model not kept yet, into the cache. Throws on any refusal. */
export const downloadModel = async (model: DeviceModel, deps: DownloadDeps): Promise<void> => {
  // The gate: the person's yes to this model at this size, before any request.
  if (!consentHolds(model, deps.consent)) throw new DownloadRefused('consent')
  const files = model.files.map((f) => ({ ...f, url: modelFileUrl(model, f.path) }))
  // Every address before the first request: one that is not a model file stops it all.
  if (!files.every((f) => isModelFileUrl(model, f.url))) throw new DownloadRefused('address')
  await clearOtherRevisions(model, deps.cache)
  const total = modelBytes(model)
  let done = 0
  const todo: typeof files = []
  for (const f of files) {
    if (await deps.cache.match(f.url)) done += f.bytes
    else todo.push(f)
  }
  deps.onProgress?.(done, total)
  for (const file of todo) {
    if (deps.signal.aborted) throw aborted(deps.signal)
    const res = await deps.fetch(file.url, {
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'follow',
      cache: 'no-store',
      signal: deps.signal,
    })
    if (!landedOnHub(res.url || file.url)) throw new DownloadRefused('landed')
    if (res.status !== 200 || !res.body) throw new DownloadRefused('status')
    const reader = res.body.getReader()
    const parts: Uint8Array[] = []
    const hash = new Sha256()
    let got = 0
    try {
      for (;;) {
        const { done: end, value } = await reader.read()
        if (end) break
        got += value.byteLength
        if (got > file.bytes) throw new DownloadRefused('size')
        hash.update(value)
        parts.push(value)
        deps.onProgress?.(done + got, total)
      }
    } catch (err) {
      await reader.cancel().catch(() => undefined)
      throw deps.signal.aborted ? aborted(deps.signal) : err
    }
    if (deps.signal.aborted) throw aborted(deps.signal)
    if (got !== file.bytes) throw new DownloadRefused('size')
    if (hash.hex() !== file.sha256) throw new DownloadRefused('hash')
    await deps.cache.put(
      file.url,
      new Response(new Blob(parts as BlobPart[]), {
        status: 200,
        headers: {
          'content-type': res.headers.get('content-type') ?? 'application/octet-stream',
          'content-length': String(got),
        },
      }),
    )
    done += file.bytes
    deps.onProgress?.(done, total)
  }
}

/** Whether every file of a model is kept (no request: the cache only). */
export const modelKept = async (model: DeviceModel, cache: ModelCache): Promise<boolean> => {
  for (const url of model.files.map((f) => modelFileUrl(model, f.path)))
    if (!(await cache.match(url))) return false
  return true
}
