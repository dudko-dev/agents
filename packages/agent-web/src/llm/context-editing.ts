import type { ModelMessage } from 'ai'
import { estimateTokens } from '../memory/compress.js'

/**
 * Context editing inside one tool loop — what Anthropic's
 * `clear_tool_uses` and Claude Code's micro-compaction do: once the loop's
 * conversation grows past `triggerTokens`, the OLDEST tool results are replaced
 * with a one-line stub (the calls themselves stay, so the model knows what it
 * did and can call again), keeping the `keep` most recent results verbatim.
 *
 * Clearing is sticky — a result cleared once stays cleared — so the prefix the
 * provider cached does not flip back and forth between rounds.
 */
export interface ToolResultClearing {
  /** Clear once the loop's estimated tokens exceed this. */
  triggerTokens: number
  /** Most recent tool results kept verbatim (default 3). */
  keep?: number
}

export interface ClearedInfo {
  cleared: number
  beforeTokens: number
  afterTokens: number
}

const STUB = (name: string): string =>
  `[${name} result cleared to save context — call the tool again if you still need it]`

// What one picture or file in the conversation counts. A model reads a picture as about 1-2k
// tokens (Anthropic's full detail is ~1 600 at 1568 px), never its bytes as text: estimated as
// JSON, the bytes of one screenshot counted as some 200k tokens and the clearer fired every round.
export const MEDIA_PART_TOKENS = 1600

const MEDIA_PART_TYPES = new Set([
  'file',
  'image',
  'image-data',
  'image-url',
  'file-data',
  'file-url',
  'media',
])

const isMediaPart = (value: unknown): value is { type: string } =>
  typeof value === 'object' &&
  value !== null &&
  MEDIA_PART_TYPES.has(String((value as { type?: unknown }).type)) &&
  ('data' in value || 'url' in value || 'mediaType' in value)

const estimate = (messages: ModelMessage[]): number => {
  try {
    let media = 0
    const text = JSON.stringify(messages, (_key, value: unknown) => {
      if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return ''
      if (isMediaPart(value)) {
        media += 1
        return { type: value.type }
      }
      return value
    })
    return estimateTokens(text) + media * MEDIA_PART_TOKENS
  } catch {
    return 0
  }
}

// A result's position in the conversation ("message:part"). The loop only
// appends, so positions are stable — unlike tool call ids, which some servers
// repeat across rounds.
const positionsOf = (messages: ModelMessage[]): string[] =>
  messages.flatMap((m, i) =>
    m.role === 'tool' && Array.isArray(m.content)
      ? (m.content as { type: string }[]).flatMap((p, j) =>
          p.type === 'tool-result' ? [`${i}:${j}`] : [],
        )
      : [],
  )

// What a tool call asked for: its name and input, for telling a call made again from a new one.
const callSignature = (name: unknown, input: unknown): string => {
  try {
    return `${String(name)}:${JSON.stringify(input) ?? ''}`
  } catch {
    return `${String(name)}:?`
  }
}

// The call that each result answers (the nearest assistant message before it with that id: some
// servers repeat ids across rounds), by position.
const signaturesOf = (messages: ModelMessage[]): Map<string, string> => {
  const out = new Map<string, string>()
  const calls = new Map<string, string>()
  messages.forEach((m, i) => {
    if (!Array.isArray(m.content)) return
    if (m.role === 'assistant') {
      for (const p of m.content as {
        type: string
        toolCallId?: string
        toolName?: string
        input?: unknown
      }[]) {
        if (p.type === 'tool-call' && p.toolCallId)
          calls.set(p.toolCallId, callSignature(p.toolName, p.input))
      }
    } else if (m.role === 'tool') {
      ;(m.content as { type: string; toolCallId?: string }[]).forEach((p, j) => {
        const sig = p.type === 'tool-result' && p.toolCallId ? calls.get(p.toolCallId) : undefined
        if (sig) out.set(`${i}:${j}`, sig)
      })
    }
  })
  return out
}

// The calls of the last assistant message (the round about to be answered, or just answered).
const lastCallsOf = (messages: ModelMessage[]): string[] => {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i] as ModelMessage
    if (m.role !== 'assistant') continue
    return Array.isArray(m.content)
      ? (m.content as { type: string; toolName?: string; input?: unknown }[])
          .filter((p) => p.type === 'tool-call')
          .map((p) => callSignature(p.toolName, p.input))
      : []
  }
  return []
}

// The results the model has not read yet: those of the last tool message (the round that just
// ran). They are never cleared: a round that read seven files and was shown three of them and four
// stubs read the four again, round after round - a real model re-read a site 25 times in one step
// and never wrote its report.
const unreadOf = (messages: ModelMessage[]): Set<string> => {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i] as ModelMessage
    if (m.role === 'tool') {
      return new Set(
        Array.isArray(m.content)
          ? (m.content as { type: string }[]).flatMap((p, j) =>
              p.type === 'tool-result' ? [`${i}:${j}`] : [],
            )
          : [],
      )
    }
    if (m.role === 'assistant') return new Set()
  }
  return new Set()
}

/**
 * A stateful clearer for one loop: call it with each round's messages; it
 * returns the (possibly) edited copy and reports what it newly cleared.
 */
export const createToolResultClearer = (
  opts: ToolResultClearing,
  onCleared?: (info: ClearedInfo) => void,
): ((messages: ModelMessage[]) => ModelMessage[]) => {
  const keep = Math.max(0, opts.keep ?? 3)
  const cleared = new Set<string>()
  // A call made again for a result this clearer stubbed: the loop needs more than the trigger
  // leaves it (a reviewer reading a whole site re-read it 25 times, round after round, and never
  // wrote its report). Each one raises the trigger by its own size, up to three times it - past
  // that the window itself is at stake, and the run's compaction takes over.
  const clearedCalls = new Set<string>()
  let trigger = opts.triggerTokens
  const counted = new Set<number>()

  const apply = (messages: ModelMessage[]): ModelMessage[] =>
    cleared.size === 0
      ? messages
      : messages.map((m, i) =>
          m.role === 'tool' && Array.isArray(m.content)
            ? {
                ...m,
                content: m.content.map((p, j) =>
                  p.type === 'tool-result' && cleared.has(`${i}:${j}`)
                    ? { ...p, output: { type: 'text' as const, value: STUB(p.toolName) } }
                    : p,
                ),
              }
            : m,
        )

  // Once per assistant message: does it call again for what was cleared?
  const backOff = (messages: ModelMessage[]): void => {
    let last = -1
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if ((messages[i] as ModelMessage).role === 'assistant') {
        last = i
        break
      }
    }
    if (last < 0 || counted.has(last)) return
    counted.add(last)
    if (lastCallsOf(messages).some((sig) => clearedCalls.has(sig))) {
      trigger = Math.min(trigger + opts.triggerTokens, opts.triggerTokens * 3)
    }
  }

  return (messages) => {
    let edited = apply(messages)
    backOff(messages)
    const before = estimate(edited)
    if (before <= trigger) return edited
    // The `keep` most recent results stay, and every result of the last round, which the model
    // has not seen yet.
    const unread = unreadOf(messages)
    const signatures = signaturesOf(messages)
    const positions = positionsOf(messages).filter((pos) => !unread.has(pos))
    const keepRead = Math.max(0, keep - unread.size)
    let added = 0
    for (const pos of positions.slice(0, Math.max(0, positions.length - keepRead))) {
      if (!cleared.has(pos)) {
        cleared.add(pos)
        const sig = signatures.get(pos)
        if (sig) clearedCalls.add(sig)
        added += 1
      }
    }
    if (added === 0) return edited
    edited = apply(messages)
    onCleared?.({ cleared: added, beforeTokens: before, afterTokens: estimate(edited) })
    return edited
  }
}
