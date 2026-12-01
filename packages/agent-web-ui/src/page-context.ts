/**
 * Page context collectors: what the person is looking at, read from the page at SEND time and
 * passed with the message (the core's `run(goal, { context })` / `control.send(text, { context })`,
 * a server agent's `POST /sessions/:id/messages { context }`).
 *
 * Every collector is its own switch and ALL are OFF by default: a host that turns none on sends
 * nothing and the wire is what it was. What a collector reads is UNTRUSTED for the agent (the
 * page, or a visitor of a public site, controls it) and can be PRIVATE for the person: the
 * address can carry tokens, a selection or a field can hold anything they typed. So:
 * - a form field's VALUE is read only with `focus: { includeValues: true }`, and NEVER for a
 *   password, a hidden field, an `autocomplete` `cc-*` (a card) or `one-time-code` field
 *   (`isSecretField`); anything editable (`isEditableElement`: an input, a textarea, a select,
 *   contenteditable - inherited too - or an editable role) is a field: its content is its value,
 *   never its label;
 * - the location only with `geolocation` on - the browser's own permission prompt, only when a
 *   message is sent (never in a preview), rounded (`precision`, default 2 decimals: about 1 km),
 *   cached for `maxAgeMs`, and after a refusal never asked again for the page's life;
 * - every value is capped here already (`PAGE_CONTEXT_VALUE_MAX`, the selection `selection.maxChars`),
 *   and the agent's core cleans and caps the whole again.
 *
 * Reads the DOM through an environment it is given (`PageContextEnv`, the page's by default), so
 * every rule is tested on a fake (`tests/page-context.test.ts`); no import, no framework.
 */

/** One value: flat, a primitive (the core's `PageContextValue`). */
export type PageContextValue = string | number | boolean | null

/** What is passed with a message: a flat record (the core's `PageContext`). */
export type PageContext = Record<string, PageContextValue>

/** The location's settings. */
export interface GeolocationCollect {
  /** Decimals kept of latitude and longitude (0-6, default 2: about 1 km). */
  precision?: number
  /** How long a position is reused before the browser is asked again, in ms (default 10 minutes). */
  maxAgeMs?: number
  /** How long the browser may take, in ms (default 10 s); past it nothing is sent. */
  timeoutMs?: number
}

/** Which collectors are on. Every one is OFF unless set. */
export interface PageContextCollect {
  /** `url`: the page's address without its query and fragment (they can carry tokens). */
  url?: boolean
  /** `path`: the page's path. */
  path?: boolean
  /** `title`: the document's title. */
  title?: boolean
  /** `language`: the document's language (`<html lang>`). */
  language?: boolean
  /** `referrer`: the page the person came from, origin and path only. */
  referrer?: boolean
  /**
   * `focus.role`, `focus.label`, `focus.type`: the focused element (its role, accessible name,
   * element type). `focus.value` - a form field's value - only with `includeValues`, and never
   * for a password, a hidden, an `autocomplete` `cc-*` or `one-time-code` field.
   */
  focus?: boolean | { includeValues?: boolean }
  /** `selection`: the text the person selected, capped (`maxChars`, default 500). */
  selection?: boolean | { maxChars?: number }
  /**
   * `geo.latitude`, `geo.longitude`, `geo.accuracy` (m): `navigator.geolocation`, with the
   * browser's permission prompt, when a message is sent. Rounded, cached, never asked again after
   * a refusal.
   */
  geolocation?: boolean | GeolocationCollect
  /** `viewport`: the window's inner size, "390x844". */
  viewport?: boolean
  /** `scroll`: how far down the page is read, as a percentage, and the offset in px. */
  scroll?: boolean
  /** `headings`: the h1-h3 in view, " / "-separated, capped. */
  headings?: boolean
  /** `timeZone` and `localTime`: the person's time zone and the local time (ISO, with offset). */
  time?: boolean
  /** `colorScheme`: "dark" or "light", as the person's system prefers. */
  colorScheme?: boolean
  /** `device`: "phone", "tablet" or "desktop", from the pointer and the screen. */
  device?: boolean
}

/** A host's page context: which collectors, what it adds, which keys go. */
export interface PageContextOptions {
  collect?: PageContextCollect
  /** The host's own entries, merged ON TOP of the collected ones (a value `undefined` is skipped). */
  extra?: () => Record<string, PageContextValue | undefined> | undefined
  /** Only these keys are sent (exact names). */
  include?: string[]
  /** These keys are never sent; wins over `include`. */
  exclude?: string[]
  /** The most the context takes, keys and values together (the agent's core caps it too). */
  maxChars?: number
}

/** The most one collected value takes, in characters. */
export const PAGE_CONTEXT_VALUE_MAX = 500
/** The selection's default cap. */
export const PAGE_CONTEXT_SELECTION_MAX = 500
/** The default total, keys and values together. */
export const PAGE_CONTEXT_MAX_CHARS = 2000
/** The headings' cap. */
const HEADINGS_MAX = 8

const CLIP = '…'
const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, Math.max(0, max - 1))}${CLIP}` : text
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

// ── the environment ─────────────────────────────────────────────────────────

/** A DOM element, structurally: what the collectors read of one. */
export interface PageContextElement {
  tagName: string
  getAttribute(name: string): string | null
  textContent?: string | null
  /** A form field's. */
  type?: string
  value?: unknown
  labels?: ArrayLike<{ textContent?: string | null }> | null
  getBoundingClientRect?(): { top: number; bottom: number }
  isContentEditable?: boolean
}

/** What the collectors read: the page's window, document and navigator by default. */
export interface PageContextEnv {
  location?: { href: string; pathname: string }
  document?: {
    title?: string
    referrer?: string
    documentElement?: { lang?: string; scrollHeight?: number }
    activeElement?: PageContextElement | null
    querySelectorAll?(selector: string): ArrayLike<PageContextElement>
    getElementById?(id: string): PageContextElement | null
  }
  getSelection?: () => { toString(): string } | null
  innerWidth?: number
  innerHeight?: number
  scrollY?: number
  matchMedia?: (query: string) => { matches: boolean }
  geolocation?: {
    getCurrentPosition(
      ok: (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void,
      fail: (e: { code: number }) => void,
      options?: { timeout?: number; maximumAge?: number; enableHighAccuracy?: boolean },
    ): void
  }
  now?: () => number
  timeZone?: () => string | undefined
  screenWidth?: number
}

const pageEnv = (): PageContextEnv => {
  const g = globalThis as unknown as Record<string, unknown> & {
    window?: unknown
    navigator?: { geolocation?: PageContextEnv['geolocation'] }
    screen?: { width?: number }
  }
  if (typeof g.window === 'undefined') return {}
  const w = g as unknown as Window
  return {
    location: w.location,
    document: w.document as unknown as PageContextEnv['document'],
    getSelection: () => w.getSelection?.() ?? null,
    innerWidth: w.innerWidth,
    innerHeight: w.innerHeight,
    scrollY: w.scrollY,
    matchMedia: (q) => w.matchMedia(q),
    ...(g.navigator?.geolocation ? { geolocation: g.navigator.geolocation } : {}),
    now: () => Date.now(),
    timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    screenWidth: g.screen?.width ?? w.innerWidth,
  }
}

// ── the rules ───────────────────────────────────────────────────────────────

/** True when NO collector is on and no `extra` is given: the host shares nothing. */
export const pageContextOff = (options: PageContextOptions | undefined): boolean =>
  !options ||
  (!options.extra && !Object.values(options.collect ?? {}).some((v) => v !== false && v != null))

/** An address without its query and fragment (they can carry tokens). */
export const addressWithoutQuery = (href: string): string | undefined => {
  try {
    const u = new URL(href)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined
    return `${u.origin}${u.pathname}`
  } catch {
    return undefined
  }
}

const autocompleteTokens = (el: PageContextElement): string[] =>
  (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/).filter(Boolean)

/**
 * A field whose VALUE is never read, whatever the host set: a password, a hidden field, a card
 * (`autocomplete` `cc-*`), a one-time code, a password manager's `current-password` /
 * `new-password`.
 */
export const isSecretField = (el: PageContextElement): boolean => {
  const type = (el.type ?? el.getAttribute('type') ?? '').toLowerCase()
  if (type === 'password' || type === 'hidden') return true
  return autocompleteTokens(el).some(
    (t) =>
      t.startsWith('cc-') ||
      t === 'one-time-code' ||
      t === 'current-password' ||
      t === 'new-password',
  )
}

const IMPLICIT_ROLE: Record<string, string> = {
  a: 'link',
  button: 'button',
  textarea: 'textbox',
  select: 'combobox',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  summary: 'button',
}

const roleOf = (el: PageContextElement): string => {
  const explicit = el.getAttribute('role')
  if (explicit) return explicit.split(/\s+/)[0]
  const tag = el.tagName.toLowerCase()
  if (tag === 'input') {
    const type = (el.type ?? el.getAttribute('type') ?? 'text').toLowerCase()
    if (type === 'checkbox') return 'checkbox'
    if (type === 'radio') return 'radio'
    if (type === 'button' || type === 'submit' || type === 'reset') return 'button'
    if (type === 'range') return 'slider'
    if (type === 'search') return 'searchbox'
    return 'textbox'
  }
  if (tag !== 'textarea' && tag !== 'select' && isEditableElement(el)) return 'textbox'
  return IMPLICIT_ROLE[tag] ?? tag
}

// The roles of an element a person types or picks a value in.
const EDITABLE_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton'])

/**
 * A FIELD: an element whose content is what the person typed or picked - an input of any kind, a
 * textarea, a select, anything editable (`isContentEditable`, inherited by the nodes inside an
 * editable region) or with an editable role. Its content is its VALUE: never its label.
 */
export const isEditableElement = (el: PageContextElement): boolean => {
  const tag = el.tagName.toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true
  if (el.isContentEditable === true) return true
  const ce = el.getAttribute('contenteditable')
  if (ce !== null && ce.toLowerCase() !== 'false') return true
  const role = (el.getAttribute('role') ?? '').toLowerCase().split(/\s+/)[0] ?? ''
  return EDITABLE_ROLES.has(role)
}

const nameOf = (el: PageContextElement, env: PageContextEnv): string => {
  const aria = el.getAttribute('aria-label')
  if (aria) return aria
  const by = el.getAttribute('aria-labelledby')
  if (by) {
    const text = by
      .split(/\s+/)
      .map((id) => env.document?.getElementById?.(id)?.textContent ?? '')
      .join(' ')
    if (text.trim()) return text
  }
  const label = el.labels && el.labels.length ? (el.labels[0]?.textContent ?? '') : ''
  if (label.trim()) return label
  const placeholder = el.getAttribute('placeholder') ?? el.getAttribute('title')
  if (placeholder) return placeholder
  // A field's own content is its value: never its name.
  return isEditableElement(el) ? '' : (el.textContent ?? '')
}

/** The focused element, as entries (`focus.*`). Nothing for the page's body. */
export const focusEntries = (
  env: PageContextEnv,
  includeValues: boolean,
): Record<string, string> => {
  const el = env.document?.activeElement
  if (!el) return {}
  const tag = el.tagName.toLowerCase()
  if (tag === 'body' || tag === 'html') return {}
  const out: Record<string, string> = { 'focus.role': roleOf(el) }
  const name = clip(oneLine(nameOf(el, env)), 120)
  if (name) out['focus.label'] = name
  out['focus.type'] = tag === 'input' ? `input:${(el.type ?? 'text').toLowerCase()}` : tag
  // The value: only with includeValues, only of a field, never of a secret one. A form control's
  // is its `value`; an editable region's (contenteditable, role=textbox, ...) is its text.
  if (includeValues && isEditableElement(el) && !isSecretField(el)) {
    const isControl = tag === 'input' || tag === 'textarea' || tag === 'select'
    const raw = isControl ? el.value : el.textContent
    const value = typeof raw === 'string' ? raw.trim() : ''
    if (value) out['focus.value'] = clip(value, PAGE_CONTEXT_VALUE_MAX)
  }
  return out
}

/** The h1-h3 in the viewport (or, with no layout, the first ones), " / "-separated. */
export const headingsInView = (env: PageContextEnv): string | undefined => {
  const all = env.document?.querySelectorAll?.('h1, h2, h3')
  if (!all) return undefined
  const height = env.innerHeight ?? Infinity
  const shown: string[] = []
  for (let i = 0; i < all.length && shown.length < HEADINGS_MAX; i++) {
    const h = all[i]
    const box = h.getBoundingClientRect?.()
    if (box && (box.bottom < 0 || box.top > height)) continue
    const text = clip(oneLine(h.textContent ?? ''), 120)
    if (text) shown.push(text)
  }
  return shown.length ? clip(shown.join(' / '), PAGE_CONTEXT_VALUE_MAX) : undefined
}

/** Rounded to `precision` decimals (0-6). */
export const roundCoordinate = (value: number, precision: number): number => {
  const p = Math.min(6, Math.max(0, Math.floor(precision)))
  const f = 10 ** p
  return Math.round(value * f) / f
}

const localIso = (ms: number): string => {
  const d = new Date(ms)
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:` +
    `${pad(d.getMinutes())}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
  )
}

/** Keys and values together within `max`; the entry that crosses is clipped, the rest dropped. */
export const capPageContext = (context: PageContext, max: number): PageContext => {
  let left = max
  const out: PageContext = {}
  for (const [k, v] of Object.entries(context)) {
    const text = v === null ? '' : String(v)
    const room = left - k.length - 2
    if (room <= 0) break
    if (typeof v === 'string' && text.length > room) {
      if (room < 8) break
      out[k] = clip(text, room)
      left = 0
      break
    }
    if (typeof v !== 'string' && text.length > room) break
    out[k] = v
    left -= k.length + 2 + text.length
  }
  return out
}

// ── the collector ───────────────────────────────────────────────────────────

export interface PageContextCollector {
  /**
   * What goes with a message, read now. With `ask` (a send) the location may ask the browser
   * (its permission prompt); without it (a preview) only a position already known is used, and a
   * location not known yet is `PAGE_CONTEXT_ASK_ON_SEND`. `undefined` when nothing is on or left.
   */
  collect(options?: { ask?: boolean }): Promise<PageContext | undefined>
  /** The same, at once, never asking: for the composer's chip. */
  preview(): PageContext | undefined
  /** Whether the person refused the location (then it is never asked again). */
  readonly geolocationDenied: boolean
  /**
   * Read the focus and the selection through a tracker (`trackPageFocus`) instead of the
   * document: the chat's own composer has the focus when a message is sent, so a chat on the page
   * gives one that remembers what was focused / selected OUTSIDE it. `undefined` takes it off.
   */
  setTracker(tracker: PageFocusTracker | undefined): void
}

/** What was focused and selected outside the chat (`trackPageFocus`). */
export interface PageFocusTracker {
  /** The element focused now, if outside the chat; else the last one that was (still in the page). */
  element(): PageContextElement | null | undefined
  /** The text selected outside the chat, or the last such selection while the focus is in the chat. */
  selection(): string | undefined
  stop(): void
}

type TrackedDocument = {
  activeElement: unknown
  addEventListener(type: string, fn: (e: Event) => void, capture?: boolean): void
  removeEventListener(type: string, fn: (e: Event) => void, capture?: boolean): void
  getSelection(): { toString(): string; anchorNode: unknown; isCollapsed?: boolean } | null
}

/**
 * Remember what is focused and selected outside the chat (`isInside`: the chat's own nodes,
 * shadow roots included - the event's composed path is read). Listens to `focusin` and
 * `selectionchange` on `doc` until `stop()`.
 */
export const trackPageFocus = (
  doc: TrackedDocument,
  isInside: (node: unknown) => boolean,
): PageFocusTracker => {
  let lastElement: PageContextElement | undefined
  let lastSelection: string | undefined
  const deepActive = (): unknown => {
    let el = doc.activeElement as { shadowRoot?: { activeElement?: unknown } | null } | null
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as typeof el
    return el
  }
  const isPageElement = (el: unknown): el is PageContextElement => {
    const tag = (el as PageContextElement | null)?.tagName?.toLowerCase()
    return Boolean(tag) && tag !== 'body' && tag !== 'html'
  }
  const onFocus = (e: Event): void => {
    const target = (e.composedPath?.()[0] ?? e.target) as unknown
    if (isPageElement(target) && !isInside(target)) lastElement = target
  }
  const onSelection = (): void => {
    const sel = doc.getSelection()
    if (!sel || isInside(sel.anchorNode)) return
    const text = sel.toString().trim()
    lastSelection = text || undefined
  }
  doc.addEventListener('focusin', onFocus, true)
  doc.addEventListener('selectionchange', onSelection)
  return {
    element() {
      const now = deepActive()
      if (isPageElement(now) && !isInside(now)) return now
      const last = lastElement as { isConnected?: boolean } | undefined
      return last && last.isConnected !== false ? lastElement : undefined
    },
    selection() {
      const sel = doc.getSelection()
      if (sel && !isInside(sel.anchorNode)) {
        const text = sel.toString().trim()
        if (text) return text
      }
      return lastSelection
    },
    stop() {
      doc.removeEventListener('focusin', onFocus, true)
      doc.removeEventListener('selectionchange', onSelection)
      lastElement = undefined
      lastSelection = undefined
    },
  }
}

/** Stands in the preview for a location the browser is asked for only at send time. */
export const PAGE_CONTEXT_ASK_ON_SEND = Symbol.for('@dudko.dev/agent-web-ui:page-context-ask')

type Position = { latitude: number; longitude: number; accuracy: number; at: number }

/**
 * A collector over `options` (its switches read at every call: the host may change them). One
 * per chat: it keeps the location it was given and whether the person refused it.
 */
export const createPageContextCollector = (
  options: () => PageContextOptions | undefined,
  env: () => PageContextEnv = pageEnv,
): PageContextCollector => {
  let position: Position | undefined
  let denied = false
  let tracker: PageFocusTracker | undefined
  let asking: Promise<Position | undefined> | undefined

  const geoSettings = (raw: PageContextCollect['geolocation']) => {
    const o = typeof raw === 'object' && raw ? raw : {}
    return {
      precision: typeof o.precision === 'number' ? o.precision : 2,
      maxAgeMs: typeof o.maxAgeMs === 'number' ? o.maxAgeMs : 10 * 60_000,
      timeoutMs: typeof o.timeoutMs === 'number' ? o.timeoutMs : 10_000,
    }
  }

  const askPosition = (e: PageContextEnv, s: ReturnType<typeof geoSettings>) => {
    if (asking) return asking
    const geo = e.geolocation
    if (!geo) return Promise.resolve(undefined)
    asking = new Promise<Position | undefined>((resolve) => {
      let done = false
      const finish = (p: Position | undefined) => {
        if (done) return
        done = true
        asking = undefined
        resolve(p)
      }
      const timer = setTimeout(() => finish(undefined), s.timeoutMs + 1000)
      try {
        geo.getCurrentPosition(
          (p) => {
            clearTimeout(timer)
            const now = e.now?.() ?? Date.now()
            position = {
              latitude: p.coords.latitude,
              longitude: p.coords.longitude,
              accuracy: p.coords.accuracy,
              at: now,
            }
            finish(position)
          },
          (err) => {
            clearTimeout(timer)
            // 1 = PERMISSION_DENIED: never asked again for the page's life.
            if (err?.code === 1) denied = true
            finish(undefined)
          },
          { timeout: s.timeoutMs, maximumAge: s.maxAgeMs, enableHighAccuracy: false },
        )
      } catch {
        clearTimeout(timer)
        finish(undefined)
      }
    })
    return asking
  }

  const fresh = (e: PageContextEnv, maxAgeMs: number): Position | undefined =>
    position && (e.now?.() ?? Date.now()) - position.at <= maxAgeMs ? position : undefined

  const geoEntries = (p: Position, precision: number): PageContext => ({
    'geo.latitude': roundCoordinate(p.latitude, precision),
    'geo.longitude': roundCoordinate(p.longitude, precision),
    // The accuracy is never better than the rounding: at 2 decimals, about a kilometre.
    'geo.accuracy': Math.max(
      Math.round(p.accuracy),
      Math.round(111_000 / 10 ** Math.min(6, precision)),
    ),
  })

  const read = (base: PageContextEnv, o: PageContextOptions): PageContext => {
    // The focus and the selection outside the chat, when a tracker is given.
    const t = tracker
    const e: PageContextEnv = t
      ? {
          ...base,
          // Delegated one by one: a real Document's getters and methods live on its prototype.
          document: {
            ...(base.document?.title !== undefined ? { title: base.document.title } : {}),
            ...(base.document?.referrer !== undefined ? { referrer: base.document.referrer } : {}),
            ...(base.document?.documentElement
              ? { documentElement: base.document.documentElement }
              : {}),
            activeElement: t.element() ?? null,
            querySelectorAll: (q: string) => base.document?.querySelectorAll?.(q) ?? [],
            getElementById: (id: string) => base.document?.getElementById?.(id) ?? null,
          },
          getSelection: () => {
            const text = t.selection()
            return text ? { toString: () => text } : null
          },
        }
      : base
    const c = o.collect ?? {}
    const out: PageContext = {}
    if (c.url && e.location) {
      const url = addressWithoutQuery(e.location.href)
      if (url) out.url = clip(url, PAGE_CONTEXT_VALUE_MAX)
    }
    if (c.path && e.location) out.path = clip(e.location.pathname, PAGE_CONTEXT_VALUE_MAX)
    if (c.title && e.document?.title)
      out.title = clip(oneLine(e.document.title), PAGE_CONTEXT_VALUE_MAX)
    if (c.language && e.document?.documentElement?.lang)
      out.language = e.document.documentElement.lang.slice(0, 35)
    if (c.referrer && e.document?.referrer) {
      const ref = addressWithoutQuery(e.document.referrer)
      if (ref) out.referrer = clip(ref, PAGE_CONTEXT_VALUE_MAX)
    }
    if (c.focus) {
      const includeValues = typeof c.focus === 'object' && c.focus.includeValues === true
      Object.assign(out, focusEntries(e, includeValues))
    }
    if (c.selection) {
      const max =
        typeof c.selection === 'object' && typeof c.selection.maxChars === 'number'
          ? Math.max(1, Math.min(PAGE_CONTEXT_VALUE_MAX * 4, c.selection.maxChars))
          : PAGE_CONTEXT_SELECTION_MAX
      const text = (e.getSelection?.()?.toString() ?? '').trim()
      if (text) out.selection = clip(text, max)
    }
    if (c.viewport && e.innerWidth && e.innerHeight)
      out.viewport = `${e.innerWidth}x${e.innerHeight}`
    if (c.scroll && typeof e.scrollY === 'number') {
      const total = (e.document?.documentElement?.scrollHeight ?? 0) - (e.innerHeight ?? 0)
      out.scroll =
        total > 0
          ? `${Math.round(Math.min(100, (e.scrollY / total) * 100))}% (${Math.round(e.scrollY)}px)`
          : `0% (${Math.round(e.scrollY)}px)`
    }
    if (c.headings) {
      const h = headingsInView(e)
      if (h) out.headings = h
    }
    if (c.time) {
      const tz = e.timeZone?.()
      if (tz) out.timeZone = tz
      out.localTime = localIso(e.now?.() ?? Date.now())
    }
    if (c.colorScheme && e.matchMedia) {
      out.colorScheme = e.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }
    if (c.device && e.matchMedia) {
      const coarse = e.matchMedia('(pointer: coarse)').matches
      const w = e.screenWidth ?? e.innerWidth ?? 0
      out.device = coarse ? (w && w < 768 ? 'phone' : 'tablet') : 'desktop'
    }
    return out
  }

  const finishContext = (o: PageContextOptions, out: PageContext): PageContext | undefined => {
    let extra: ReturnType<NonNullable<PageContextOptions['extra']>>
    try {
      extra = o.extra?.()
    } catch {
      extra = undefined
    }
    if (extra && typeof extra === 'object') {
      for (const [k, v] of Object.entries(extra)) {
        if (v === undefined) continue
        if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)))
          out[k] = v
        else if (typeof v === 'string') out[k] = clip(v, PAGE_CONTEXT_VALUE_MAX * 4)
      }
    }
    const include = o.include ? new Set(o.include) : undefined
    const exclude = new Set(o.exclude ?? [])
    const kept: PageContext = {}
    for (const [k, v] of Object.entries(out)) {
      if ((include && !include.has(k)) || exclude.has(k)) continue
      kept[k] = v
    }
    const capped = capPageContext(kept, o.maxChars ?? PAGE_CONTEXT_MAX_CHARS)
    return Object.keys(capped).length ? capped : undefined
  }

  return {
    get geolocationDenied() {
      return denied
    },
    setTracker(next) {
      tracker = next
    },
    preview() {
      const o = options()
      if (pageContextOff(o)) return undefined
      const e = env()
      const out = read(e, o as PageContextOptions)
      const g = (o as PageContextOptions).collect?.geolocation
      if (g && !denied && e.geolocation) {
        const s = geoSettings(g)
        const p = fresh(e, s.maxAgeMs)
        if (p) Object.assign(out, geoEntries(p, s.precision))
        else out['geo.latitude'] = PAGE_CONTEXT_ASK_ON_SEND as unknown as string
      }
      return finishContext(o as PageContextOptions, out)
    },
    async collect(opts = {}) {
      const o = options()
      if (pageContextOff(o)) return undefined
      const e = env()
      const out = read(e, o as PageContextOptions)
      const g = (o as PageContextOptions).collect?.geolocation
      if (g && !denied) {
        const s = geoSettings(g)
        const p = fresh(e, s.maxAgeMs) ?? (opts.ask ? await askPosition(e, s) : undefined)
        if (p) Object.assign(out, geoEntries(p, s.precision))
      }
      return finishContext(o as PageContextOptions, out)
    },
  }
}

/** The page context's entries as text for the chip's details (`PAGE_CONTEXT_ASK_ON_SEND` → `askedOnSend`). */
export const pageContextRows = (
  context: PageContext | undefined,
  askedOnSend: string,
): { key: string; value: string }[] =>
  Object.entries(context ?? {}).map(([key, v]) => ({
    key: (v as unknown) === PAGE_CONTEXT_ASK_ON_SEND ? 'geo' : key,
    value: (v as unknown) === PAGE_CONTEXT_ASK_ON_SEND ? askedOnSend : v === null ? '' : String(v),
  }))

/** A preview without its "asked when you send" stand-ins: what a send mid-run can carry at once. */
export const withoutAskOnSend = (context: PageContext | undefined): PageContext | undefined => {
  if (!context) return undefined
  const out: PageContext = {}
  for (const [k, v] of Object.entries(context)) {
    if ((v as unknown) !== PAGE_CONTEXT_ASK_ON_SEND) out[k] = v
  }
  return Object.keys(out).length ? out : undefined
}
