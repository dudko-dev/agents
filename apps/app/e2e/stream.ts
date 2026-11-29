import type { Page } from '@playwright/test'

/**
 * A scripted answer delivered the way a provider streams it: in small pieces, over time.
 * `page.route` can only fulfil a response whole, so the page's `fetch` is wrapped (an init
 * script): a `streamGenerateContent` answer whose text is long is read whole from the scripted
 * route and handed to the SDK as a stream of server-sent events, a few characters at a time.
 * Everything else - the agent, the SDK's parser, the reducer, the renderer - is the real thing.
 */
export interface Pace {
  /** Characters per piece (a real stream: a few tokens). */
  chars: number
  /** Milliseconds between two pieces. */
  everyMs: number
  /** Only texts at least this long are paced (the plan's JSON and short answers go whole). */
  minLength?: number
  /** Every Nth piece is `burst` pieces at once (a real stream stalls, then bursts). */
  burstEvery?: number
  burst?: number
}

export const paceStreams = (page: Page, pace: Pace) =>
  page.addInitScript((pace: Pace) => {
    const original = window.fetch.bind(window)
    type Part = { text?: string; thought?: boolean }
    type Chunk = {
      candidates?: { content?: { parts?: Part[] }; finishReason?: string; index?: number }[]
      usageMetadata?: unknown
    }
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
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
      const parts = chunk.candidates?.[0]?.content?.parts ?? []
      const length = parts.reduce((n, p) => n + (p.text?.length ?? 0), 0)
      if (!parts.every((p) => typeof p.text === 'string') || length < (pace.minLength ?? 400))
        return again()
      const pieces: Part[] = []
      for (const part of parts) {
        const text = part.text ?? ''
        for (let at = 0; at < text.length; at += pace.chars)
          pieces.push({ ...part, text: text.slice(at, at + pace.chars) })
      }
      const encoder = new TextEncoder()
      const event = (c: Chunk) => encoder.encode(`data: ${JSON.stringify(c)}\r\n\r\n`)
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          for (let i = 0; i < pieces.length;) {
            const many = pace.burstEvery && i % pace.burstEvery === 0 ? (pace.burst ?? 1) : 1
            for (let k = 0; k < many && i < pieces.length; k++, i++) {
              const last = i === pieces.length - 1
              controller.enqueue(
                event({
                  candidates: [
                    {
                      content: { role: 'model', parts: [pieces[i]] } as never,
                      index: 0,
                      ...(last ? { finishReason: 'STOP' } : {}),
                    },
                  ],
                  ...(last ? { usageMetadata: chunk.usageMetadata } : {}),
                }),
              )
            }
            await sleep(pace.everyMs)
          }
          controller.close()
        },
      })
      return new Response(stream, { status: 200, headers: response.headers })
    }
  }, pace)

// ── what the transcript did, frame by frame ──────────────────────────────────

export interface Frame {
  t: number
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  /** How far the view is from the end of the transcript. */
  gap: number
  /** Viewport boxes: [top, left, width, height] (undefined while the element is not there). */
  user?: number[]
  bubble?: number[]
  footer?: number[]
  header?: number[]
  /** The answer is still being written. */
  pending: boolean
  /**
   * The answer's blocks: tag, `rel` - top inside the answer (it changes only when a block above
   * it does), `y` - top on the screen, against the transcript's box, and height.
   */
  blocks: { tag: string; rel: number; y: number; height: number }[]
  /**
   * The DOCUMENT: how far it is scrolled (with the visual viewport's own offset), and how much
   * taller than the window it is. Both 0: only the transcript scrolls.
   */
  docTop: number
  docExtra: number
  /** Width of the page / the transcript beyond what shows (sideways scroll). */
  sideways: number
  /** Raw Markdown markers showing in the answer's text outside code. */
  markers: string
  chars: number
}

export interface Recording {
  frames: Frame[]
  shifts: { t: number; value: number; sources: string[] }[]
  longTasks: { t: number; ms: number }[]
}

/** Start recording every animation frame of the transcript (call before sending). */
export const recordFrames = (page: Page) =>
  page.evaluate(() => {
    const rec: Recording = { frames: [], shifts: [], longTasks: [] }
    const box = (el: Element | null | undefined) => {
      if (!el) return undefined
      const r = el.getBoundingClientRect()
      return [r.top, r.left, r.width, r.height].map((n) => Math.round(n * 100) / 100)
    }
    const name = (n: Node | null | undefined) =>
      n instanceof Element ? `${n.tagName.toLowerCase()}.${n.className}` : String(n?.nodeName)
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEntry & {
          value: number
          hadRecentInput: boolean
          sources?: { node?: Node }[]
        })[])
          rec.shifts.push({
            t: e.startTime,
            value: e.value,
            sources: (e.sources ?? []).map((s) => name(s.node)),
          })
      }).observe({ type: 'layout-shift', buffered: false })
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) rec.longTasks.push({ t: e.startTime, ms: e.duration })
      }).observe({ type: 'longtask', buffered: false })
    } catch {
      // Not every engine has these entries; the frames are what the tests assert on.
    }
    const state = { on: true }
    const tick = () => {
      if (!state.on) return
      const body = document.querySelector('.awr-chat__body')
      if (body) {
        const users = document.querySelectorAll('.awr-msg--user .awr-msg__bubble')
        const bubbles = document.querySelectorAll('.awr-msg--assistant .awr-msg__bubble')
        const bubble = bubbles[bubbles.length - 1]
        const top = body.getBoundingClientRect().top
        const round = (n: number) => Math.round(n * 100) / 100
        const md = bubble?.querySelector('.md')
        const text = md
          ? [...md.querySelectorAll(':scope > :is(p, h3, h4, h5, h6, ul, ol, blockquote)')]
              .map((b) => {
                const copy = b.cloneNode(true) as Element
                copy.querySelectorAll('code').forEach((c) => c.remove())
                return copy.textContent ?? ''
              })
              .join('\n')
          : ''
        rec.frames.push({
          t: performance.now(),
          scrollTop: body.scrollTop,
          scrollHeight: body.scrollHeight,
          clientHeight: body.clientHeight,
          gap: body.scrollHeight - body.scrollTop - body.clientHeight,
          user: box(users[users.length - 1]),
          bubble: box(bubble),
          footer: box(document.querySelector('.awr-chat__footer')),
          header: box(document.querySelector('.awr-chat__header')),
          pending: Boolean(document.querySelector('.awr-msg.is-pending')),
          blocks: md
            ? [...md.children].map((b) => {
                const r = b.getBoundingClientRect()
                return {
                  tag: b.tagName.toLowerCase() + (b.className ? `.${b.className}` : ''),
                  rel: round(r.top - md.getBoundingClientRect().top),
                  y: round(r.top - top),
                  height: round(r.height),
                }
              })
            : [],
          docTop:
            Math.abs(window.scrollY) +
            Math.abs(document.scrollingElement?.scrollTop ?? 0) +
            Math.abs(window.visualViewport?.offsetTop ?? 0),
          docExtra: Math.max(
            0,
            (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight,
            document.body.scrollHeight - window.innerHeight,
          ),
          sideways: Math.max(
            document.documentElement.scrollWidth - document.documentElement.clientWidth,
            body.scrollWidth - body.clientWidth,
          ),
          markers: (text.match(/\*\*|`|^\s*\|.*\||^#{1,6} |\]\(|~~/gm) ?? []).join(' '),
          chars: bubble?.textContent?.length ?? 0,
        })
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    ;(window as unknown as { __frames: () => Recording }).__frames = () => {
      state.on = false
      return rec
    }
  })

export const stopFrames = (page: Page) =>
  page.evaluate(() => (window as unknown as { __frames: () => Recording }).__frames())

// ── the invariants ───────────────────────────────────────────────────────────

/** The movement in a recording, in CSS pixels (the worst pair of frames), and counts. */
export interface Jitter {
  frames: number
  /** While the answer is written: the view moved back / the transcript got shorter. */
  scrollBack: number
  heightShrink: number
  /** A frame was drawn with the view not at the end though it follows (the worst; how many). */
  gapMax: number
  gapFrames: number
  /** Something that was on the screen moved DOWN (text never goes back down while following). */
  downMove: number
  /** A finished block moved inside the answer, or changed its height. */
  blockMove: number
  /** The block being written got shorter. */
  blockShrink: number
  /** A block already drawn became another kind of block, or went away. */
  blockFlips: string[]
  /** The answer's bubble moved sideways / got narrower. */
  bubbleLeft: number
  bubbleNarrower: number
  /** The composer / the header moved or resized. */
  footerMove: number
  headerMove: number
  /** The document scrolled, or was taller than the window (only the transcript may scroll). */
  docScroll: number
  docExtra: number
  /** Sideways scroll of the page or the transcript. */
  sideways: number
  /** Frames in which raw Markdown markers showed in the text, and which. */
  markerFrames: number
  markersSeen: string[]
  layoutShift: number
  longTasks: number
  longestTask: number
}

const spread = (values: number[]) => (values.length ? Math.max(...values) - Math.min(...values) : 0)

/**
 * What moved, from the first frame the answer has text to the last frame. `following`: the view
 * is expected at the end of the transcript in every frame (false: the person scrolled up).
 */
export const jitterOf = (rec: Recording, options: { following?: boolean } = {}): Jitter => {
  const following = options.following ?? true
  const first = rec.frames.findIndex((f) => f.blocks.length > 0)
  const frames = first < 0 ? [] : rec.frames.slice(first)
  const out: Jitter = {
    frames: frames.length,
    scrollBack: 0,
    heightShrink: 0,
    gapMax: 0,
    gapFrames: 0,
    downMove: 0,
    blockMove: 0,
    blockShrink: 0,
    blockFlips: [],
    bubbleLeft: spread(frames.map((f) => f.bubble?.[1] ?? NaN).filter((n) => !Number.isNaN(n))),
    bubbleNarrower: 0,
    footerMove: 0,
    headerMove: 0,
    docScroll: Math.max(0, ...rec.frames.map((f) => f.docTop)),
    docExtra: Math.max(0, ...rec.frames.map((f) => f.docExtra)),
    sideways: Math.max(0, ...frames.map((f) => f.sideways)),
    markerFrames: frames.filter((f) => f.markers).length,
    markersSeen: [...new Set(frames.flatMap((f) => (f.markers ? f.markers.split(' ') : [])))],
    layoutShift: rec.shifts.reduce((n, s) => n + s.value, 0),
    longTasks: rec.longTasks.length,
    longestTask: Math.max(0, ...rec.longTasks.map((t) => t.ms)),
  }
  const boxMove = (a?: number[], b?: number[]) =>
    a && b ? Math.max(...a.map((v, i) => Math.abs(v - b[i]))) : 0
  const onScreen = (f: Frame, y: number, height: number) => y + height > 0 && y < f.clientHeight
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1]
    const b = frames[i]
    if (a.pending && b.pending) {
      out.scrollBack = Math.max(out.scrollBack, a.scrollTop - b.scrollTop)
      out.heightShrink = Math.max(out.heightShrink, a.scrollHeight - b.scrollHeight)
    }
    if (following && b.gap > 2) {
      out.gapFrames++
      out.gapMax = Math.max(out.gapMax, b.gap)
    }
    out.footerMove = Math.max(out.footerMove, boxMove(a.footer, b.footer))
    out.headerMove = Math.max(out.headerMove, boxMove(a.header, b.header))
    if (a.bubble && b.bubble)
      out.bubbleNarrower = Math.max(out.bubbleNarrower, a.bubble[2] - b.bubble[2])
    // Every block but the last of the earlier frame is finished: it stays what and where it is.
    for (let k = 0; k < a.blocks.length && k < b.blocks.length; k++) {
      const was = a.blocks[k]
      const is = b.blocks[k]
      const writing = k === a.blocks.length - 1
      if (was.tag !== is.tag)
        out.blockFlips.push(`#${k} ${was.tag} -> ${is.tag}${writing ? ' (being written)' : ''}`)
      out.blockMove = Math.max(out.blockMove, Math.abs(was.rel - is.rel))
      if (writing) out.blockShrink = Math.max(out.blockShrink, was.height - is.height)
      else out.blockMove = Math.max(out.blockMove, Math.abs(was.height - is.height))
      if (onScreen(a, was.y, was.height) && onScreen(b, is.y, is.height))
        out.downMove = Math.max(out.downMove, is.y - was.y)
    }
    if (b.blocks.length < a.blocks.length)
      out.blockFlips.push(`${a.blocks.length} blocks -> ${b.blocks.length}`)
  }
  return out
}
