import type { SearchCall } from './types.ts'

/**
 * What every engine's search model is told: run-stable, and nothing of the conversation - the
 * only other text of the request is the query (the same rule as the core's Google provider,
 * whose instruction this follows).
 */
export const SEARCH_INSTRUCTION =
  'You are a web search front end. Always search the web for the query, then report in a few ' +
  'short sentences what the sources say, citing them. Facts only, no advice, no questions.'

/** The most a search model may write (its answer is a short report; the core cuts it anyway). */
export const SEARCH_MAX_OUTPUT_TOKENS = 1024

const SINCE: Record<NonNullable<SearchCall['freshness']>, string> = {
  day: 'the last day',
  week: 'the last week',
  month: 'the last month',
  year: 'the last year',
}

/**
 * The user message of a search: the query, and - when the model asked for recent results - one
 * fixed sentence (none of these APIs has a time filter on its search tool).
 */
export const searchPrompt = (call: Pick<SearchCall, 'query' | 'freshness'>): string =>
  call.freshness ? `${call.query}\n\n(Only sources from ${SINCE[call.freshness]}.)` : call.query

export const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** A token count as reported: a whole non-negative number, else 0. */
export const count = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0

// A Markdown link, with the parentheses a model puts around a citation: "([site](url))".
const LINK = /\(?\[([^\]]*)\]\([^)\s]*\)\)?/g

/**
 * The sentence of an answer that a citation at `at` closes: back from `at` to the end of the
 * sentence or line before it, without the Markdown links in it - what the model said of that
 * source (its own words, not the page's). At most 400 characters; the core cleans and caps it.
 */
export const citedSentence = (text: string, at: unknown): string => {
  if (typeof at !== 'number' || !Number.isInteger(at) || at <= 0) return ''
  const before = text.slice(0, Math.min(at, text.length)).replace(/[\s([]+$/, '')
  let from = 0
  for (const m of before.matchAll(/[.!?。！？](?:\s+|$)|\n+/g))
    if (m.index + m[0].length < before.length) from = m.index + m[0].length
  return before.slice(from).replace(LINK, '').replace(/\s+/g, ' ').trim().slice(-400)
}

/** One result as the core takes it (third-party values: the core cleans and caps them). */
export interface RawResult {
  title: unknown
  url: string
  snippet: string
  date?: unknown
}

/**
 * The results of one answer, each source once by its URL, in the order first seen; a source's
 * snippets (what was said or quoted of it) joined with an ellipsis, each once.
 */
export class Sources {
  private readonly byUrl = new Map<string, { title: unknown; date?: unknown; said: string[] }>()

  add(url: unknown, title: unknown, said?: string, date?: unknown): void {
    if (typeof url !== 'string' || !url) return
    const known = this.byUrl.get(url)
    const entry = known ?? { title, ...(date !== undefined ? { date } : {}), said: [] }
    if (!known) this.byUrl.set(url, entry)
    if ((entry.title === undefined || entry.title === '') && typeof title === 'string')
      entry.title = title
    if (entry.date === undefined && date !== undefined) entry.date = date
    const text = typeof said === 'string' ? said.trim() : ''
    if (text && !entry.said.includes(text)) entry.said.push(text)
  }

  results(): RawResult[] {
    return [...this.byUrl].map(([url, e]) => ({
      title: e.title,
      url,
      snippet: e.said.join(' … '),
      ...(e.date !== undefined ? { date: e.date } : {}),
    }))
  }
}
