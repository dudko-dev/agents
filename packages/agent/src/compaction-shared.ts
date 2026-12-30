// The parts of context compaction that call no model themselves: whether a summary call may ask
// for no thinking, how often it is tried and with what cap, the text that stands in when no summary
// can be had, and the threshold that leaves room for the answer of the next call.
//
// Pure, no imports: the same file in both packages, byte for byte (the Node package's
// tests/compaction-shared.test.ts compares them and tests every rule).

// ── the summary call ────────────────────────────────────────────────────────

// Adapters that turn `reasoning: 'none'` into something their model accepts (off, or its lowest
// level). An OpenAI-compatible server gets the word as it is, and some refuse it.
const TAKES_NONE =
  /^(?:anthropic|openai|azure|google|vertex|bedrock|amazon-bedrock|xai|deepseek|gateway)(?:\.|$)/

/**
 * Whether `reasoning: 'none'` can be sent to a model that reasons (never to one that does not:
 * OpenAI refuses it there). A model named by id is the gateway's.
 */
export const takesNoThinking = (model: unknown): boolean => {
  if (typeof model === 'string') return true
  const provider = (model as { provider?: unknown } | null | undefined)?.provider
  return typeof provider === 'string' && TAKES_NONE.test(provider)
}

/**
 * The summary in a model's answer, or '' when there is none. A local reasoning model writes its
 * thoughts inline: cut off by the cap, they are all there is.
 */
export const summaryText = (raw: string | undefined): string =>
  (raw ?? '')
    .replace(/<think(?:ing)?>[\s\S]*?(?:<\/think(?:ing)?>|$)/gi, '')
    .replace(/^[\s\S]*<\/think(?:ing)?>/i, '')
    .trim()

export interface ISummaryCall {
  /** The output cap of this attempt; undefined = none. */
  maxTokens?: number
  /** Ask the model not to think (`reasoning: 'none'`). */
  noThinking: boolean
}

export interface ISummaryAnswer {
  text: string
  /** Cut off by the cap (`finishReason: 'length'`). */
  cut: boolean
  /** Its usage or content shows that the model reasoned. */
  reasoned: boolean
}

export interface ISummaryPlan {
  model: unknown
  /** The model is known to reason: by its id, or by an earlier call. */
  reasons: boolean
  /** The host's cap, never lifted (0 = none). */
  summaryMaxTokens?: number
  /** The cap for a model that does not reason, when nothing else caps: lifted for the retry. */
  defaultMaxTokens?: number
  /** The cap for one that does (0 / unset = none: the reasoning counts against it). */
  thinkingMaxTokens?: number
  call: (c: ISummaryCall) => Promise<ISummaryAnswer>
  /** A stop by the person: nothing is tried again. */
  stopped: () => boolean
  /** A failure that is not tried again (a call refused, or one that ran out of time). */
  final?: (err: unknown) => boolean
  /** The call showed that the model reasons. */
  onReasoned?: () => void
}

const positive = (v: number | undefined): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined

/**
 * One summary, in at most two calls. The second is made only when it can do better: without the
 * default cap that left the first one empty, or - after a failure - without the default cap and the
 * no-thinking option, either of which the server may have refused. No `text` and no `stopped`:
 * there is no summary to be had.
 */
export const writeSummary = async (p: ISummaryPlan): Promise<{ text?: string; stopped?: true }> => {
  let reasons = p.reasons
  let noThinking = reasons && takesNoThinking(p.model)
  const capOf = (retry: boolean): number | undefined => {
    const own = reasons
      ? positive(p.thinkingMaxTokens)
      : retry
        ? undefined
        : positive(p.defaultMaxTokens)
    const host = positive(p.summaryMaxTokens)
    return own !== undefined && host !== undefined ? Math.min(own, host) : (own ?? host)
  }
  let retry = false
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (p.stopped()) return { stopped: true }
    const maxTokens = capOf(retry)
    try {
      const answer = await p.call({
        ...(maxTokens !== undefined ? { maxTokens } : {}),
        noThinking,
      })
      const text = summaryText(answer.text)
      const thought = answer.reasoned || (answer.cut && !text)
      if (thought) {
        reasons = true
        p.onReasoned?.()
      }
      if (text) return { text }
      const quieter = reasons && takesNoThinking(p.model)
      if (capOf(true) === maxTokens && quieter === noThinking) break
      noThinking = quieter
    } catch (err) {
      if (p.stopped()) return { stopped: true }
      if (p.final?.(err)) break
      noThinking = false
    }
    retry = true
  }
  return {}
}

// ── no summary to be had ────────────────────────────────────────────────────

/** How a fallback says what it is, in the conversation itself. */
export const FALLBACK_SUMMARY_NOTE =
  '(Older messages were shortened without a summary, because none could be written: what follows is cut from them.)'

// About half the room in tokens, as characters: a few exchanges at least, a page and a half at
// most (what a written summary takes).
const FALLBACK_MIN_CHARS = 800
const FALLBACK_MAX_CHARS = 4_000

const headOf = (text: string, max: number): string => {
  if (text.length <= max) return text
  // Never half of a surrogate pair.
  const last = text.charCodeAt(max - 2)
  return `${text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 2 : max - 1)}…`
}

// The runner's records are carried after the summary whole (`carriedActionRecords`); here a
// message is one line.
const oneLine = (text: string): string =>
  text
    .replace(/\n?\[done: [^\]\n]*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

// A link, an e-mail address, a path, a file name, a ticket-like id.
const NAME =
  /^(?:https?:\/\/.+|[^@]+@[\w-]+(?:\.[\w-]+)+|[\w.@~-]*\/[\w./@~-]+|[\w-]+(?:\.[\w-]+)*\.[A-Za-z][A-Za-z0-9]{1,4}|[A-Z][A-Z0-9]*-\d+|#\d+)$/

// Word by word (a pattern run over a whole long message can take quadratic time).
const namesIn = (lines: readonly string[], max: number): string => {
  const found = new Set<string>()
  let used = 0
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    for (const word of lines[i].split(/[\s"'`()[\]{}<>,;|]+/)) {
      if (word.length < 2 || word.length > 200) continue
      const name = word.replace(/^[*_-]+|[*_.:!?-]+$/g, '')
      if (!NAME.test(name) || found.has(name) || used + name.length + 2 > max) continue
      found.add(name)
      used += name.length + 2
    }
  }
  return [...found].join(', ')
}

/**
 * The text that stands in for messages (or steps) no summary could be written of: deterministic,
 * within a fixed budget, saying what it is. It keeps an earlier summary - or, without one, the
 * first request -, the names, paths and links, and the latest lines.
 */
export const fallbackSummary = (
  lines: readonly string[],
  o: { first?: string; earlier?: string; roomTokens?: number } = {},
): string => {
  const budget = Math.min(
    FALLBACK_MAX_CHARS,
    Math.max(FALLBACK_MIN_CHARS, Math.floor(o.roomTokens ?? FALLBACK_MAX_CHARS)),
  )
  const out = [FALLBACK_SUMMARY_NOTE]
  const earlier = oneLine((o.earlier ?? '').split(FALLBACK_SUMMARY_NOTE).join(''))
  if (earlier) out.push(`Before these: ${headOf(earlier, Math.floor(budget * 0.4))}`)
  else if (o.first) out.push(`First request: ${headOf(oneLine(o.first), Math.floor(budget * 0.2))}`)
  const names = namesIn(lines, Math.floor(budget * 0.15))
  if (names) out.push(`Names, paths and links: ${names}`)
  let room = budget - out.join('\n').length
  // A quarter of the budget a line: the latest one always fits after what stands above.
  const each = Math.max(160, Math.floor(budget / 4))
  const latest: string[] = []
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = headOf(oneLine(lines[i]), each)
    if (!line) continue
    if (line.length + 1 > room) break
    latest.unshift(line)
    room -= line.length + 1
  }
  if (latest.length) out.push('The latest of them:', ...latest)
  return out.join('\n')
}

// ── room for the answer ─────────────────────────────────────────────────────

// What thinking may add to one call, by level: within what the providers spend (Anthropic's
// budget starts at 1024, Gemini's goes to 32k). No level said = their usual medium.
const THINKING_TOKENS: Record<string, number> = {
  none: 0,
  minimal: 1_024,
  low: 2_048,
  medium: 8_192,
  high: 16_384,
  xhigh: 24_576,
  max: 32_768,
}

export const thinkingTokens = (level: string | undefined, budgetTokens?: number): number =>
  level === 'none'
    ? 0
    : (positive(budgetTokens) ?? THINKING_TOKENS[level ?? ''] ?? THINKING_TOKENS.medium)

// Always left for the next answer: a few paragraphs.
const MIN_RESERVE_TOKENS = 1_024

/**
 * The automatic threshold: the share of the window, and never so close to its end that the next
 * answer (`reserveTokens`) has no room - at most half the window is kept for it.
 */
export const thresholdWithReserve = (
  thresholdTokens: number,
  windowTokens: number,
  reserveTokens: number,
): number =>
  Math.min(
    thresholdTokens,
    windowTokens -
      Math.min(Math.floor(windowTokens / 2), Math.max(MIN_RESERVE_TOKENS, reserveTokens)),
  )

/**
 * The threshold a paid summary aims under: the one that leaves room for the answer, where a fold
 * can get there - what it leaves as it is (`staysTokens`) fits under it and what it folds
 * (`foldTokens`) is more than the summary that replaces it may take. Elsewhere the share of the
 * window decides alone: a call made for the reserve would be paid again and again, to no end.
 */
export const reachableThreshold = (
  thresholdTokens: number,
  shareTokens: number,
  staysTokens: number,
  foldTokens: number,
  summaryTokens: number,
): number =>
  staysTokens <= thresholdTokens && foldTokens > summaryTokens ? thresholdTokens : shareTokens
