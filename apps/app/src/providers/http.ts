import { ProviderError, errorOfFailedRequest, errorOfStatus } from './errors.ts'

/** The `fetch` a provider call uses (the page's, or a test's). */
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/**
 * The page's `fetch` for every provider call - listings and the SDKs' model calls: a redirect is an
 * error, never followed (a key in a header must not travel on to wherever a 3xx points).
 */
export const providerFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
  fetch(input, { ...init, redirect: noCors(init) ? 'follow' : 'error' })

/**
 * A `no-cors` request (the local server's probe, `probeNoCors`): browsers refuse one whose
 * redirect mode is not `follow` (Chromium: "Failed to fetch" before anything is sent). It can
 * carry no key - a `no-cors` request keeps only the CORS-safelisted headers, `Authorization` is
 * dropped by the browser - and only one sent with no credentials (`credentials: 'omit'`: no
 * cookie) and no Authorization is followed, so following its redirect sends nothing of the
 * person's; the page's CSP still bounds where it may go. Anything else: redirects are errors.
 */
const noCors = (init?: RequestInit): boolean =>
  init?.mode === 'no-cors' &&
  init.credentials === 'omit' &&
  !new Headers(init.headers).has('authorization')

/** A listing is never read past this size (OpenRouter's, the largest, is a few MB). */
export const MAX_LISTING_BYTES = 16 * 1024 * 1024

/** A response body as JSON, refused past `max` bytes - read as it arrives, not trusted from a header. */
export const readJsonCapped = async (res: Response, max = MAX_LISTING_BYTES): Promise<unknown> => {
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max) throw new ProviderError('bad-response')
  let text: string
  if (res.body) {
    const reader = res.body.getReader()
    const parts: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > max) {
        await reader.cancel().catch(() => {})
        throw new ProviderError('bad-response')
      }
      parts.push(value)
    }
    const all = new Uint8Array(size)
    let at = 0
    for (const p of parts) {
      all.set(p, at)
      at += p.byteLength
    }
    text = new TextDecoder().decode(all)
  } else text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new ProviderError('bad-response')
  }
}

const isOnline = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false

/** Whether a refusal's body says that the KEY is wrong. Nothing of the body goes further. */
const saysWrongKey = async (res: Response): Promise<boolean> => {
  const body = await readJsonCapped(res, 64 * 1024).catch(() => undefined)
  return /"API_KEY_INVALID"|API key not valid|(incorrect|invalid) API key/i.test(
    JSON.stringify(body) ?? '',
  )
}

/**
 * One request of a listing or a key check, with the failure said as a ProviderError: no answer
 * (the network, or offline), an HTTP status, a body too large or not JSON. Redirects are
 * refused (`redirect: 'error'`), whatever `fetch` is given.
 */
export const requestJson = async (
  fetchImpl: Fetch,
  url: string,
  init: RequestInit,
): Promise<unknown> => {
  let res: Response
  try {
    res = await fetchImpl(url, { ...init, redirect: 'error' })
  } catch {
    throw errorOfFailedRequest(isOnline())
  }
  if (!res.ok) {
    // Google and xAI answer a key they do not know with 400, not 401: only the body says so.
    if (res.status === 400 && (await saysWrongKey(res)))
      throw new ProviderError('unauthorized', res.status)
    throw errorOfStatus(res.status)
  }
  return readJsonCapped(res)
}

/**
 * Whether anything answers at a URL, asked the plainest way a page can: `no-cors` (no CORS check:
 * the answer is opaque, nothing of it is read), no credentials, no key, no referrer.
 * Only to tell "nothing listens there" from "it answered but refused this page" when a real
 * request got no answer (`local.ts`, `unreachableError`).
 */
export const probeNoCors = async (
  url: string,
  fetchImpl: Fetch = providerFetch,
): Promise<boolean> => {
  try {
    await fetchImpl(url, {
      mode: 'no-cors',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      // The only mode a browser takes for a no-cors request (see `providerFetch`).
      redirect: 'follow',
    })
    return true
  } catch {
    return false
  }
}
