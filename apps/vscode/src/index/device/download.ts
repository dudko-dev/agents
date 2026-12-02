// The ONE place the on-device model's files are downloaded and checked, and its guards - each
// with a test in `tests/device-download.test.ts` and a mutation check. A Node port of the app's
// `apps/app/src/device-models/download.ts` (the Cache API there, a folder of the extension's
// global storage here) - the same guards; CHANGE BOTH when one changes:
//
// - **Nothing without the person's yes.** `downloadModel` needs a `DownloadConsent` naming the
//   model AND the bytes the consent showed (`modelBytes`): without it - or for another size - it
//   throws before any request. The manager makes one only after the person's yes
//   (`manager.ts`, `consent.granted(spec.id)`).
// - **Only the model's own files.** Every address is checked before the first request
//   (`isModelFileUrl`: huggingface.co, the repository, `resolve` at a 40-digit commit, a plain
//   path), and every hop of a redirect must be Hugging Face or its CDN (`*.hf.co`) over https
//   (`landedOnHub`) - redirects are followed here, one at a time, never by `fetch` itself. No
//   cookie, no credentials, nothing but a GET.
// - **Exactly the file listed.** The bytes are counted as they arrive and refused the moment they
//   pass the listed size; at the end they must be EXACTLY that many with exactly the pinned SHA-256
//   (hashed as they arrive). `content-length` is not read (a compressed length says nothing).
// - **Nothing half-kept.** A file is written to `<name>.part` and renamed only once whole and
//   checked; a refusal or Stop deletes the part. Before use every file is checked again
//   (`verifyModel`: size and hash), and one that is not exactly what was pinned is DELETED and
//   the model counts as missing.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, rename, rm, stat, unlink } from 'node:fs/promises'
import path from 'node:path'
import {
  MODEL_HOST,
  modelBytes,
  modelFileUrl,
  type DeviceModel,
  type ModelFile,
} from './catalog.ts'

export interface DownloadConsent {
  model: string
  /** The size the person was shown - it must be the model's. */
  bytes: number
}

export class DownloadRefused extends Error {
  readonly reason:
    'consent' | 'address' | 'landed' | 'status' | 'size' | 'hash' | 'redirects' | 'stalled'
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

const plainPath = (p: string): boolean =>
  p.split('/').every((s) => SEGMENT.test(s) && s !== '.' && s !== '..')

/** Whether the catalogue entry has the one shape a pinned Hugging Face model has. */
const wellFormed = (model: DeviceModel): boolean =>
  REPO.test(model.repo) &&
  !model.repo.includes('..') &&
  COMMIT.test(model.revision) &&
  model.files.every((f) => plainPath(f.path) && /^[0-9a-f]{64}$/.test(f.sha256))

/**
 * Whether an address is one of a model's files, exactly as the catalogue makes it: https,
 * huggingface.co, no user, port, query or fragment, `/<owner>/<name>/resolve/<commit>/<path>`,
 * every segment of the path plain.
 */
export const isModelFileUrl = (model: DeviceModel, url: string): boolean => {
  if (!wellFormed(model)) return false
  const file = model.files.find((f) => modelFileUrl(model, f.path) === url)
  if (!file) return false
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
    u.pathname === `/${model.repo}/resolve/${model.revision}/${file.path}`
  )
}

/** Whether an address is Hugging Face itself or its CDN (`*.hf.co`), over https. */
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

/** Where a model's files are kept: `<root>/<owner>/<name>/<revision>/`. */
export const modelDir = (root: string, model: DeviceModel): string => {
  if (!wellFormed(model)) throw new DownloadRefused('address')
  return path.join(root, ...model.repo.split('/'), model.revision)
}

const fileOf = (root: string, model: DeviceModel, f: ModelFile): string =>
  path.join(modelDir(root, model), ...f.path.split('/'))

const aborted = (signal: AbortSignal) => signal.reason ?? new DOMException('Aborted', 'AbortError')

/** The SHA-256 of a file on disk (streamed). */
export const hashFile = async (file: string, signal?: AbortSignal): Promise<string> => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file, signal ? { signal } : {})) hash.update(chunk)
  return hash.digest('hex')
}

/** Whether one kept file is exactly the one pinned; one that is not is deleted. */
const fileHolds = async (file: string, f: ModelFile, signal?: AbortSignal): Promise<boolean> => {
  let size: number
  try {
    const s = await stat(file)
    if (!s.isFile()) {
      await rm(file, { recursive: true, force: true })
      return false
    }
    size = s.size
  } catch {
    return false
  }
  if (size === f.bytes && (await hashFile(file, signal)) === f.sha256) return true
  if (signal?.aborted) throw aborted(signal)
  await unlink(file).catch(() => undefined)
  return false
}

/**
 * Whether every file of a model is kept, whole and exactly as pinned (size AND hash) - checked
 * before the model is used. A file that is not is deleted: the model is then missing.
 */
export const verifyModel = async (
  root: string,
  model: DeviceModel,
  signal?: AbortSignal,
): Promise<boolean> => {
  let all = true
  for (const f of model.files)
    if (!(await fileHolds(fileOf(root, model, f), f, signal))) all = false
  return all
}

/**
 * The cheap check before a start: every file there with exactly its listed size (no hash - the
 * worker hashes what it loads, `embed-worker.ts`). One of another size is deleted.
 */
export const modelSizesHold = async (root: string, model: DeviceModel): Promise<boolean> => {
  let all = true
  for (const f of model.files) {
    const file = fileOf(root, model, f)
    try {
      const s = await stat(file)
      if (s.isFile() && s.size === f.bytes) continue
      await rm(file, { recursive: true, force: true })
    } catch {
      // Missing.
    }
    all = false
  }
  return all
}

/** Delete every revision of a model's repository ("Agent: Remove the On-Device Model"). */
export const removeModel = async (root: string, model: DeviceModel): Promise<void> => {
  await rm(path.dirname(modelDir(root, model)), { recursive: true, force: true })
}

/** Delete what is kept of a model's repository at any revision but this one. */
export const clearOtherRevisions = async (root: string, model: DeviceModel): Promise<void> => {
  const repoDir = path.dirname(modelDir(root, model))
  let names: string[]
  try {
    names = await readdir(repoDir)
  } catch {
    return
  }
  for (const name of names)
    if (name !== model.revision)
      await rm(path.join(repoDir, name), { recursive: true, force: true })
}

/** What the download needs of the network: Node's `fetch` (a fake in the tests). */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export interface DownloadDeps {
  root: string
  consent: DownloadConsent | undefined
  fetch: FetchLike
  signal: AbortSignal
  /** Bytes so far and in all (files already kept count as done). */
  onProgress?: (loaded: number, total: number) => void
  /** No byte for this long: the download is refused (`stalled`). */
  stallMs?: number
}

/** How long a download may wait for its next bytes. */
export const STALL_MS = 60_000

const MAX_REDIRECTS = 5

/** GET a model file, following redirects one hop at a time - each hop on Hugging Face. */
const get = async (url: string, deps: DownloadDeps): Promise<Response> => {
  let at = url
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!landedOnHub(at)) throw new DownloadRefused('landed')
    const res = await deps.fetch(at, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
      cache: 'no-store',
      signal: deps.signal,
    })
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location')
      await res.body?.cancel().catch(() => undefined)
      if (!next) throw new DownloadRefused('status')
      at = new URL(next, at).href
      continue
    }
    // `fetch` followed a redirect after all (a fake, another runtime): judged where it landed.
    if (res.url && !landedOnHub(res.url)) throw new DownloadRefused('landed')
    return res
  }
  throw new DownloadRefused('redirects')
}

/** Download every file of a model not kept yet. Throws on any refusal; keeps only whole files. */
export const downloadModel = async (model: DeviceModel, deps: DownloadDeps): Promise<void> => {
  // The gate: the person's yes to this model at this size, before any request.
  if (!consentHolds(model, deps.consent)) throw new DownloadRefused('consent')
  const files = model.files.map((f) => ({ ...f, url: modelFileUrl(model, f.path) }))
  // Every address before the first request: one that is not a model file stops it all.
  if (!files.every((f) => isModelFileUrl(model, f.url))) throw new DownloadRefused('address')
  await clearOtherRevisions(deps.root, model)
  const total = modelBytes(model)
  let done = 0
  const todo: typeof files = []
  for (const f of files) {
    if (await fileHolds(fileOf(deps.root, model, f), f, deps.signal)) done += f.bytes
    else todo.push(f)
  }
  deps.onProgress?.(done, total)
  for (const file of todo) {
    if (deps.signal.aborted) throw aborted(deps.signal)
    const res = await get(file.url, deps)
    if (res.status !== 200 || !res.body) {
      await res.body?.cancel().catch(() => undefined)
      throw new DownloadRefused('status')
    }
    const target = fileOf(deps.root, model, file)
    const part = `${target}.part`
    let out: Awaited<ReturnType<typeof open>>
    try {
      await mkdir(path.dirname(target), { recursive: true })
      // A part left by a crash is never appended to or followed (a link): gone, then created anew.
      await rm(part, { force: true })
      out = await open(part, 'wx')
    } catch (err) {
      await res.body.cancel().catch(() => undefined)
      throw err
    }
    const reader = res.body.getReader()
    const stallMs = deps.stallMs ?? STALL_MS
    const read = () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      return Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new DownloadRefused('stalled')), stallMs)
        }),
      ]).finally(() => clearTimeout(timer))
    }
    const hash = createHash('sha256')
    let got = 0
    try {
      try {
        for (;;) {
          const { done: end, value } = await read()
          if (end) break
          got += value.byteLength
          if (got > file.bytes) throw new DownloadRefused('size')
          hash.update(value)
          await out.write(value)
          deps.onProgress?.(done + got, total)
        }
      } finally {
        await out.close()
      }
      if (deps.signal.aborted) throw aborted(deps.signal)
      if (got !== file.bytes) throw new DownloadRefused('size')
      if (hash.digest('hex') !== file.sha256) throw new DownloadRefused('hash')
      await rename(part, target)
    } catch (err) {
      await reader.cancel().catch(() => undefined)
      await unlink(part).catch(() => undefined)
      throw deps.signal.aborted ? aborted(deps.signal) : err
    }
    done += file.bytes
    deps.onProgress?.(done, total)
  }
}
