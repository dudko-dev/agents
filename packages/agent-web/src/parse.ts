/**
 * Robust parsing of model output. Small in-browser models emit JSON wrapped in
 * prose or code fences, truncate it mid-token when they loop, or drift to plain
 * text. Every parser here is defensive: it salvages what it can and NEVER
 * throws, and it never surfaces raw JSON as user-facing text. This is the
 * backbone of the "prompted" tool-mode (see tools/mode.ts).
 */

/** A tool the executor asked to run. */
export interface RawAction {
  tool: string
  args: Record<string, unknown>
}

export type ReplanDecision = 'continue' | 'revise' | 'finish'

// Reasoning models running locally (Qwen3, Qwen3.5, DeepSeek-R1 distills, SmolLM3) put their
// chain of thought inline in <think> tags (some in <thinking>); it is never part of the answer.
// A block with no end - the output cap cut the model off while it reasoned - is reasoning to the
// end of the text: never shown as the answer.
const THINK_OPEN = /<think(?:ing)?>/gi
const THINK_CLOSE = /<\/think(?:ing)?>/gi

const stripThinking = (text: string): string => {
  // One pass each (a lazy regex re-scanned the rest of the text from every unclosed <think>):
  // every <think>…</think> out, then whatever comes before a </think> left without its opener.
  let out = ''
  let i = 0
  for (;;) {
    THINK_OPEN.lastIndex = i
    const open = THINK_OPEN.exec(text)
    if (!open) break
    out += text.slice(i, open.index)
    THINK_CLOSE.lastIndex = open.index + open[0].length
    const close = THINK_CLOSE.exec(text)
    // Unterminated: the rest is the model's reasoning.
    if (!close) return out
    i = close.index + close[0].length
  }
  out += text.slice(i)
  THINK_CLOSE.lastIndex = 0
  const orphan = THINK_CLOSE.exec(out)
  return orphan ? out.slice(orphan.index + orphan[0].length) : out
}

const stripFences = (text: string): string =>
  stripThinking(text || '')
    .replace(/```(?:json)?/gi, '')
    .trim()

/** Extracts the first balanced {...} or [...] block, respecting strings. */
const extractBalanced = (text: string, open: '{' | '['): string | undefined => {
  const close = open === '{' ? '}' : ']'
  const start = text.indexOf(open)
  if (start < 0) return undefined
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < text.length; i += 1) {
    const c = text[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === open) depth += 1
    else if (c === close) {
      depth -= 1
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return undefined
}

const tryParse = (s: string | undefined): unknown => {
  if (!s) return undefined
  try {
    return JSON.parse(s)
  } catch {
    return undefined
  }
}

/** True when a string is (or is dominated by) raw JSON — kept out of the UI. */
export const looksLikeJson = (s: string): boolean => {
  const t = (s || '').trim()
  return (
    t.startsWith('{') ||
    t.startsWith('[') ||
    /"(tool|args|plan|reply|actions|decision)"\s*:/.test(t)
  )
}

const asObject = (text: string): Record<string, unknown> | undefined => {
  const v = tryParse(text) ?? tryParse(extractBalanced(text, '{'))
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined
}

// A number a step may carry, written the same way by every port of the core: an integer without
// a fraction, anything else as it is. Outside this range the languages print exponents their own
// way, so such a number is left out.
const stepNumber = (n: number): string =>
  Number.isFinite(n) && Math.abs(n) < 1e15 && (n === 0 || Math.abs(n) >= 1e-6) ? String(n) : ''

/**
 * A step a small model wrote as an object (`{ "step": "lookup_order", "detail": "…" }`) instead
 * of a string: its string and number values, in order, as one line. Nested objects and arrays,
 * booleans and nulls are left out; an object with no text is no step.
 */
const stepOfObject = (obj: Record<string, unknown>): string => {
  const parts: string[] = []
  for (const key of Object.keys(obj)) {
    const v = obj[key]
    const part = typeof v === 'string' ? v.trim() : typeof v === 'number' ? stepNumber(v) : ''
    if (part) parts.push(part)
  }
  return parts.join(': ')
}

const normalizeItems = (arr: unknown, cap: number, objects: boolean): string[] => {
  if (!Array.isArray(arr)) return []
  const seen: Record<string, boolean> = {}
  const out: string[] = []
  for (const s of arr) {
    if (out.length >= cap) continue
    let step: string
    if (typeof s === 'string') step = s.trim()
    else if (objects && s && typeof s === 'object' && !Array.isArray(s)) {
      step = stepOfObject(s as Record<string, unknown>)
    } else continue
    const key = step.toLowerCase()
    if (!step || seen[key]) continue
    seen[key] = true
    out.push(step)
  }
  return out
}

/**
 * Trim, drop empties, de-duplicate (case-insensitive), cap length. An item that is an object
 * becomes one step from its string and number values (see `stepOfObject`).
 */
export const normalizeSteps = (arr: unknown, cap = 12): string[] => normalizeItems(arr, cap, true)

/** Names (the planner's `skills`): strings only - an object is never read as a name. */
const normalizeNames = (arr: unknown, cap = 12): string[] => normalizeItems(arr, cap, false)

/** Decode a JSON string body (\" \\n \\uXXXX …); falls back to the raw text. */
const decodeJsonString = (body: string): string => {
  const v = tryParse(`"${body}"`)
  return typeof v === 'string' ? v : body
}

/**
 * Pull "..."-quoted strings out of a (possibly truncated) named array. The scan
 * is bounded to the array itself — from its `[` to the matching `]`, or the end
 * of the text when truncated — so values of LATER fields are never swept in.
 */
const salvageStringArray = (text: string, field: string): string[] => {
  const m = new RegExp(`"${field}"\\s*:\\s*\\[`).exec(text)
  if (!m) return []
  const out: string[] = []
  let i = m.index + m[0].length
  while (i < text.length && text[i] !== ']') {
    if (text[i] !== '"') {
      i += 1
      continue
    }
    let j = i + 1
    let esc = false
    while (j < text.length && (esc || text[j] !== '"')) {
      esc = !esc && text[j] === '\\'
      j += 1
    }
    if (j >= text.length) break // truncated mid-string — drop the fragment
    out.push(decodeJsonString(text.slice(i + 1, j)))
    i = j + 1
  }
  return out
}

const salvageString = (text: string, field: string): string => {
  const m = text.match(new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`))
  return m ? decodeJsonString(m[1]).trim() : ''
}

/**
 * A step a model rated by prefixing it: "[high] Refactor the parser". With `config.executorTiers`
 * the prompted planner (and a revised plan, whose steps are plain strings in both modes) marks
 * complexity this way: a tag inside the string survives a truncated or half-broken JSON envelope,
 * where a parallel field would lose its place. A step without a tag is simply unrated.
 */
export const splitComplexityTag = (
  step: string,
): { description: string; complexity?: 'low' | 'medium' | 'high' } => {
  const m = /^\s*\[\s*(low|medium|high)\s*\]\s*[:\-–—]?\s*([\s\S]*\S)\s*$/i.exec(step)
  if (!m) return { description: step }
  return { description: m[2], complexity: m[1].toLowerCase() as 'low' | 'medium' | 'high' }
}

// --- planner ---------------------------------------------------------------

export interface PlannerResult {
  reply: string
  plan: string[]
  /** Skill names the planner picked (empty when none / not asked). */
  skills: string[]
}

export const parsePlannerResponse = (raw: string): PlannerResult => {
  const text = stripFences(raw)
  const obj = asObject(text)
  if (obj) {
    const reply = typeof obj.reply === 'string' ? obj.reply.trim() : ''
    return { reply, plan: normalizeSteps(obj.plan), skills: normalizeNames(obj.skills) }
  }
  if (/"plan"\s*:/.test(text)) {
    return {
      reply: salvageString(text, 'reply'),
      plan: normalizeSteps(salvageStringArray(text, 'plan')),
      skills: normalizeNames(salvageStringArray(text, 'skills')),
    }
  }
  return { reply: looksLikeJson(text) ? '' : text.trim(), plan: [], skills: [] }
}

// --- executor (tool calls) -------------------------------------------------

export interface ExecutorResult {
  reply: string
  actions: RawAction[]
}

const toActions = (value: unknown): RawAction[] => {
  if (!Array.isArray(value)) return []
  const out: RawAction[] = []
  for (const a of value) {
    if (a && typeof a === 'object' && typeof (a as { tool?: unknown }).tool === 'string') {
      const rec = a as { tool: string; args?: unknown }
      out.push({
        tool: rec.tool,
        args:
          rec.args && typeof rec.args === 'object' && !Array.isArray(rec.args)
            ? (rec.args as Record<string, unknown>)
            : {},
      })
    }
  }
  return out
}

export const parseExecutorResponse = (raw: string): ExecutorResult => {
  const text = stripFences(raw)
  const obj = asObject(text)
  if (obj) {
    const reply = typeof obj.reply === 'string' ? obj.reply.trim() : ''
    return { reply, actions: toActions(obj.actions) }
  }
  // Bare actions array.
  const arr = tryParse(extractBalanced(text, '['))
  if (Array.isArray(arr)) {
    const actions = toActions(arr)
    return { reply: '', actions }
  }
  return { reply: looksLikeJson(text) ? '' : text.trim(), actions: [] }
}

// --- replanner -------------------------------------------------------------

export interface ReplannerResult {
  decision: ReplanDecision
  reason: string
  plan: string[]
}

export const parseReplannerResponse = (raw: string): ReplannerResult => {
  const obj = asObject(stripFences(raw))
  const decision: ReplanDecision =
    obj?.decision === 'revise' || obj?.decision === 'finish' ? obj.decision : 'continue'
  const reason = typeof obj?.reason === 'string' ? obj.reason.trim() : ''
  return { decision, reason, plan: normalizeSteps(obj?.plan) }
}

// --- plain text (synthesizer / chat answers) -------------------------------

/** Extracts a clean human sentence, never raw JSON. */
export const parsePlainText = (raw: string): string => {
  const text = stripFences(raw)
  const obj = asObject(text)
  if (obj && typeof obj.reply === 'string') return obj.reply.trim()
  if (looksLikeJson(text)) return ''
  // Prose: the fences are the answer's own code blocks. They stay, so the final text is what
  // was streamed (`final.text-delta`) - a UI drawing Markdown would otherwise see every code
  // block of a finished answer fall apart into paragraphs.
  return stripThinking(raw || '').trim()
}
