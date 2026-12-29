/**
 * `text` with its runs of whitespace as one space, trimmed - for a text much longer than `max`, a
 * beginning of that which is still longer than `max`: a preview does not read all of a long text.
 */
const collapsed = (text: string, max: number): string => {
  for (let take = max > 0 ? max * 2 + 16 : Infinity; ; take *= 4) {
    const out = text.slice(0, take).replace(/\s+/g, ' ').trim()
    if (out.length > max || !(take < text.length)) return out
  }
}

/**
 * Compact one-line preview of a tool input/output value, truncated. An object is serialised whole
 * each time: keep the result when the same value is drawn again (`useMemo` by the value).
 */
export const previewValue = (value: unknown, max = 140): string => {
  if (value === undefined) return ''
  let text: string
  if (typeof value === 'string') text = value
  else {
    try {
      text = JSON.stringify(value)
    } catch {
      text = String(value)
    }
  }
  text = collapsed(text, max)
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/**
 * Markdown as the words it reads as, for a line of preview: no `**`, `*`, `_`, backticks, heading
 * or quote marks, or link addresses. Not a parser (the chat's main entry carries none): what a
 * code span or a fence holds stays as written.
 */
export const plainText = (markdown: string): string => {
  const code: string[] = []
  const keep = (content: string): string => `\u0000${code.push(content) - 1}\u0000`
  return (
    markdown
      .replace(/\u0000/g, '')
      .replace(
        /^[ \t]*(?:```|~~~)[^\n]*\n([\s\S]*?)(?:^[ \t]*(?:```|~~~)[ \t]*$|(?![\s\S]))/gm,
        (_, c) => keep(c),
      )
      .replace(/(`+)(?!`)([^\n]*?[^`])\1(?!`)/g, (_, _ticks, c: string) => keep(c.trim()))
      .replace(/!?\[([^\]\n]*)\]\((?:[^()\s]|\([^()\s]*\))*(?:[ \t]+"[^"\n]*")?\)/g, '$1')
      .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
      .replace(/^[ \t]{0,3}(?:>[ \t]?)+/gm, '')
      .replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, '')
      .replace(/^([ \t]*)[-*+][ \t]+/gm, '$1• ')
      .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '$1')
      .replace(/(?<![\p{L}\p{N}_])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}_])/gu, '$1')
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
      .replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\p{L}\p{N}*])/gu, '$1')
      .replace(/(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]*[^\s_])_(?![\p{L}\p{N}_])/gu, '$1')
      // A mark whose pair is not there (a text cut, or still streaming).
      .replace(/(?<![\p{L}\p{N}*])\*\*(?=\S)|(?<=[^\s*])\*\*(?![\p{L}\p{N}*])/gu, '')
      .replace(/\u0000(\d+)\u0000/g, (_, i: string) => code[Number(i)] ?? '')
  )
}

/** 1234 → "1.2k", 12345 → "12k". */
export const formatTokens = (n: number): string =>
  n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n)

/** 340 → "340 ms", 4200 → "4.2 s", 125_000 → "2m 5s". */
export const formatDuration = (ms: number): string => {
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}m ${s % 60}s`
}

const isDataImage = (v: unknown): v is string =>
  typeof v === 'string' && /^data:image\/[\w.+-]+;base64,/.test(v)

/**
 * Images inside a tool result, as data URLs: MCP image parts
 * (`{ type: 'image', data, mimeType }`), data-URL strings, and objects that
 * carry one (`{ dataUrl }` / `{ url: 'data:…' }`). Looks two levels deep.
 */
export const imagesInOutput = (output: unknown, depth = 0): string[] => {
  if (depth > 2 || output == null) return []
  if (isDataImage(output)) return [output]
  if (Array.isArray(output)) return output.flatMap((v) => imagesInOutput(v, depth + 1))
  if (typeof output === 'object') {
    const o = output as Record<string, unknown>
    if (o.type === 'image' && typeof o.data === 'string') {
      const mime = typeof o.mimeType === 'string' ? o.mimeType : 'image/png'
      return [o.data.startsWith('data:') ? o.data : `data:${mime};base64,${o.data}`]
    }
    for (const key of ['dataUrl', 'url', 'image'])
      if (isDataImage(o[key])) return [o[key] as string]
    if (depth < 2) return Object.values(o).flatMap((v) => imagesInOutput(v, depth + 1))
  }
  return []
}

/** One result of the core's `web_search` tool, as far as a UI shows it. */
export interface WebSearchResultView {
  title: string
  /** An http(s) address - anything else is left out. */
  url: string
  /** The host of `url`, for the line under the title. */
  host: string
  snippet: string
  date?: string
}

export interface WebSearchView {
  query: string
  results: WebSearchResultView[]
  /** Results the egress policy left out. */
  filtered: number
  truncated: boolean
}

const text = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''

/**
 * The result of the core's `web_search` tool (`{ query, results: [{ title, url, snippet, date? }],
 * filtered?, truncated?, untrusted: true }`), or undefined when `output` is not one. Titles and
 * snippets are third-party text: they come back as plain strings, to be rendered as text. A
 * result whose `url` is not http(s) is dropped, so a link can never be a `javascript:` one.
 */
export const webSearchOf = (output: unknown): WebSearchView | undefined => {
  let value = output
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return undefined
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const o = value as Record<string, unknown>
  if (typeof o.query !== 'string' || !Array.isArray(o.results)) return undefined
  const results: WebSearchResultView[] = []
  for (const r of o.results.slice(0, 10)) {
    if (!r || typeof r !== 'object') continue
    const item = r as Record<string, unknown>
    if (typeof item.url !== 'string') continue
    let url: URL
    try {
      url = new URL(item.url)
    } catch {
      continue
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue
    const date = text(item.date, 40)
    results.push({
      title: text(item.title, 200) || url.host,
      url: url.href,
      host: url.host,
      snippet: text(item.snippet, 400),
      ...(date ? { date } : {}),
    })
  }
  return {
    query: text(o.query, 300),
    results,
    filtered: typeof o.filtered === 'number' && o.filtered > 0 ? o.filtered : 0,
    truncated: o.truncated === true,
  }
}

/** 0.934 → "0.93", 0.8 → "0.8", 1 → "1". */
export const formatProbability = (p: number): string => String(Math.round(p * 100) / 100)
