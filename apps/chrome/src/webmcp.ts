/**
 * Sites' own tools (WebMCP), the rules both sides share. Pure: no `chrome.*`. The page answers
 * through an injected function (`page/webmcp-page.ts`) in its own world, so EVERYTHING it returns
 * is untrusted - a name, a description, a schema, a result: the worker takes it only through
 * `sanitizeToolList` / `sanitizeCallReply` (a safe name, sizes capped, plain JSON), and the panel
 * hands the descriptions and the results to the model fenced as the site's data.
 */

/** A WebMCP tool name, as the specification allows it (and the core's `webmcp` module checks). */
export const SITE_TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/
/** The most tools of a site listed. */
export const MAX_SITE_TOOLS = 50
/** A tool's description is cut at this length (the page writes it). */
export const MAX_SITE_DESCRIPTION_CHARS = 1000
/** A tool's input schema (as JSON) longer than this is not passed on: the model gets `{}`-shaped input. */
export const MAX_SITE_SCHEMA_CHARS = 6000
/** The most input (as JSON) a call carries. */
export const MAX_SITE_INPUT_CHARS = 8000
/** What a call returns (as JSON text) is cut at this length. */
export const MAX_SITE_RESULT_CHARS = 12_000
/**
 * All a list carries (names, descriptions and schemas as JSON) - the rest is left out, schemas
 * first: a page must not fill the model's context with its own words.
 */
export const MAX_SITE_LIST_CHARS = 40_000
/** How long a site's tool may take. */
export const SITE_TOOL_TIMEOUT_MS = 20_000

/** Where the person's switch lives in `chrome.storage.local`: `true` is on, anything else off. */
export const WEBMCP_KEY = 'dd-agent/webmcp'

export const NO_WEBMCP =
  "Sites' own tools are off: the person turns them on in the side panel (Settings → Browser → “Use sites’ own tools (WebMCP)”)."

export interface SiteToolInfo {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  readOnlyHint: boolean
}

export interface SiteToolList {
  available: boolean
  /** The page has something named modelContext but no list an extension can read. */
  present?: boolean
  tools: SiteToolInfo[]
  /** Tools left out: an unsafe name, a duplicate, over the cap. */
  dropped: number
  /** Tools listed without their schema: the list was over `MAX_SITE_LIST_CHARS`. */
  schemasLeftOut?: number
}

const oneLine = (text: string, max: number): string => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** A schema the page gave (JSON text): an object within the cap, else none. */
export const parseSiteSchema = (text: unknown): Record<string, unknown> | undefined => {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_SITE_SCHEMA_CHARS)
    return undefined
  try {
    const parsed: unknown = JSON.parse(text)
    return isPlainObject(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

const EMPTY_SCHEMA = { type: 'object', properties: {} }

/**
 * What the page answered to `list`, as the worker passes it on: tools with a safe name only (the
 * first of a name), at most `MAX_SITE_TOOLS`, descriptions on one line and cut, schemas parsed
 * from JSON within their cap (else an empty object schema, said so), nothing else of the page's.
 */
export const sanitizeToolList = (raw: unknown): SiteToolList => {
  if (!isPlainObject(raw) || raw.available !== true || !Array.isArray(raw.tools))
    return {
      available: false,
      ...(isPlainObject(raw) && raw.present === true ? { present: true } : {}),
      tools: [],
      dropped: 0,
    }
  const tools: SiteToolInfo[] = []
  const seen = new Set<string>()
  // The page's count of tools it left out: a finite, plausible number only.
  let dropped =
    typeof raw.more === 'number' && Number.isFinite(raw.more) && raw.more > 0
      ? Math.min(Math.floor(raw.more), 10_000)
      : 0
  let budget = MAX_SITE_LIST_CHARS
  let schemasLeftOut = 0
  for (const t of raw.tools as unknown[]) {
    if (
      !isPlainObject(t) ||
      typeof t.name !== 'string' ||
      !SITE_TOOL_NAME.test(t.name) ||
      seen.has(t.name) ||
      tools.length >= MAX_SITE_TOOLS
    ) {
      dropped += 1
      continue
    }
    const description =
      typeof t.description === 'string' ? oneLine(t.description, MAX_SITE_DESCRIPTION_CHARS) : ''
    const schema = parseSiteSchema(t.inputSchema)
    const bare = t.name.length + description.length
    const full = schema ? bare + JSON.stringify(schema).length : bare
    if (bare > budget) {
      dropped += 1
      continue
    }
    const keepSchema = schema !== undefined && full <= budget
    if (schema && !keepSchema) schemasLeftOut += 1
    budget -= keepSchema ? full : bare
    seen.add(t.name)
    tools.push({
      name: t.name,
      description,
      inputSchema: keepSchema ? schema : EMPTY_SCHEMA,
      readOnlyHint: t.readOnly === true,
    })
  }
  return { available: true, tools, dropped, ...(schemasLeftOut ? { schemasLeftOut } : {}) }
}

export type SiteCallReply =
  | { kind: 'unavailable' }
  | { kind: 'missing' }
  | { kind: 'failed'; error: string }
  | { kind: 'timeout' }
  | { kind: 'done'; text: string; truncated: boolean }

/** What the page answered to `call`: a result as text, cut at `MAX_SITE_RESULT_CHARS`. */
export const sanitizeCallReply = (raw: unknown): SiteCallReply => {
  if (!isPlainObject(raw) || raw.available !== true) return { kind: 'unavailable' }
  if (raw.missing === true) return { kind: 'missing' }
  // The call's own timeout: it may still have run (said by the worker), never a site's error.
  if (raw.timedOut === true) return { kind: 'timeout' }
  if (raw.ok === true && typeof raw.text === 'string') {
    const truncated = raw.text.length > MAX_SITE_RESULT_CHARS
    return {
      kind: 'done',
      text: truncated ? `${raw.text.slice(0, MAX_SITE_RESULT_CHARS - 1)}…` : raw.text,
      truncated,
    }
  }
  return {
    kind: 'failed',
    error: oneLine(typeof raw.error === 'string' ? raw.error : 'the tool failed', 200),
  }
}

/** A result's text as the model reads it: JSON when it parses (MCP-style text content unwrapped), else the text. */
export const readSiteResult = (text: string): unknown => {
  try {
    const parsed: unknown = JSON.parse(text)
    const content = isPlainObject(parsed) ? parsed.content : undefined
    if (
      Array.isArray(content) &&
      content.every((c) => isPlainObject(c) && c.type === 'text' && typeof c.text === 'string')
    )
      return content.map((c) => (c as { text: string }).text).join('\n')
    return typeof parsed === 'string' ? parsed : text
  } catch {
    return text
  }
}
