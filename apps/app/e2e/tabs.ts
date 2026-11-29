import type { BrowserContext, Page } from '@playwright/test'

/**
 * What the several-tabs specs share: a tab of the app opened in the SAME browser context as the
 * others (one origin: one IndexedDB, one localStorage, the real BroadcastChannel and Web Locks),
 * and ways to look at what crosses between them.
 */

/** A gate the scripted model waits on (`waitFor` of a reply). */
export const hold = () => {
  let open!: () => void
  const opened = new Promise<void>((r) => (open = r))
  return { opened, open }
}

/**
 * Everything the page posts on any BroadcastChannel, as JSON, with the channel's name: the wire
 * between tabs, read where it starts (`wireOf`). Installed before the app's own scripts.
 */
export const tapChannels = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __wire: { name: string; data: string }[] }
    w.__wire = []
    const post = BroadcastChannel.prototype.postMessage
    BroadcastChannel.prototype.postMessage = function (this: BroadcastChannel, data: unknown) {
      try {
        w.__wire.push({ name: this.name, data: JSON.stringify(data) })
      } catch {
        w.__wire.push({ name: this.name, data: String(data) })
      }
      return post.call(this, data)
    }
  })

export const wireOf = (page: Page): Promise<{ name: string; data: string }[]> =>
  page.evaluate(() => (window as unknown as { __wire: { name: string; data: string }[] }).__wire)

/** How many times the page decrypted anything with WebCrypto (`decryptsOf`). */
export const countDecrypts = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __decrypts: number }
    w.__decrypts = 0
    const decrypt = SubtleCrypto.prototype.decrypt
    SubtleCrypto.prototype.decrypt = function (this: SubtleCrypto, ...args: unknown[]) {
      w.__decrypts++
      return (decrypt as (...a: unknown[]) => Promise<ArrayBuffer>).apply(this, args)
    } as SubtleCrypto['decrypt']
  })

export const decryptsOf = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __decrypts: number }).__decrypts)

/**
 * A streamed answer whose text holds `⏸` is handed to the SDK in two pieces: what comes before
 * the mark at once, the rest only after `releaseStream(page)` - so a test can look at an answer
 * WHILE it is written (`page.route` can only fulfil a response whole: the page's `fetch` is
 * wrapped, as in `e2e/stream.ts`). Everything else is the real thing.
 */
export const holdStreams = (page: Page) =>
  page.addInitScript(() => {
    type Part = { text?: string; thought?: boolean }
    type Chunk = {
      candidates?: { content?: { parts?: Part[] } }[]
      usageMetadata?: unknown
    }
    const w = window as unknown as { __releaseStream: () => void }
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    w.__releaseStream = () => release()
    const original = window.fetch.bind(window)
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await original(input, init)
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!url.includes(':streamGenerateContent') || !response.ok) return response
      const body = await response.text()
      const again = () => new Response(body, { status: response.status, headers: response.headers })
      let chunk: Chunk
      try {
        chunk = JSON.parse(body.replace(/^data: /, '')) as Chunk
      } catch {
        return again()
      }
      const text = chunk.candidates?.[0]?.content?.parts?.find((p) => p.text?.includes('⏸'))?.text
      if (!text) return again()
      const [first, rest] = text.split('⏸')
      const encoder = new TextEncoder()
      const piece = (t: string, last: boolean) =>
        encoder.encode(
          `data: ${JSON.stringify({
            candidates: [
              {
                content: { role: 'model', parts: [{ text: t }] },
                index: 0,
                ...(last ? { finishReason: 'STOP' } : {}),
              },
            ],
            ...(last ? { usageMetadata: chunk.usageMetadata } : {}),
          })}\r\n\r\n`,
        )
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(piece(first, false))
          await gate
          try {
            controller.enqueue(piece(rest, true))
            controller.close()
          } catch {
            /* the run was stopped: the stream is gone */
          }
        },
      })
      return new Response(stream, { status: 200, headers: response.headers })
    }
  })

export const releaseStream = (page: Page) =>
  page.evaluate(() => (window as unknown as { __releaseStream: () => void }).__releaseStream())

/**
 * A tab that hears no other tab (no BroadcastChannel): it does not know that another tab runs a
 * chat - only the session's Web Lock stands between their runs.
 */
export const deaf = (page: Page) =>
  page.addInitScript(() => {
    delete (window as { BroadcastChannel?: unknown }).BroadcastChannel
  })

/** A tab that misses the browser's `storage` events: it keeps what it read of localStorage. */
export const missStorageEvents = (page: Page) =>
  page.addInitScript(() => {
    window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true)
  })

/** Another tab of the same context, its CSP violations collected (`cspOf`) as `e2e/test.ts` does for `page`. */
export const openTab = async (context: BrowserContext): Promise<Page> => {
  const tab = await context.newPage()
  await tab.addInitScript(() => {
    const w = window as unknown as { __csp: string[] }
    w.__csp = []
    document.addEventListener('securitypolicyviolation', (e) =>
      w.__csp.push(`${e.effectiveDirective} ${e.blockedURI}`),
    )
  })
  return tab
}

export const cspOf = (tab: Page): Promise<string[]> =>
  tab.isClosed()
    ? Promise.resolve([])
    : tab.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? [])

/** How many times the page wrote `key` to localStorage (`writesOf`). */
export const countWrites = (page: Page, key: string) =>
  page.addInitScript((key: string) => {
    const w = window as unknown as { __writes: number }
    w.__writes = 0
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (this === window.localStorage && k === key) w.__writes++
      return setItem.call(this, k, v)
    }
  }, key)

export const writesOf = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __writes: number }).__writes)
