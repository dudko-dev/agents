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

  return (messages) => {
    let edited = apply(messages)
    const before = estimate(edited)
    if (before <= opts.triggerTokens) return edited
    // The `keep` most recent results stay, and every result of the last round, which the model
    // has not seen yet.
    const unread = unreadOf(messages)
    const positions = positionsOf(messages).filter((pos) => !unread.has(pos))
    const keepRead = Math.max(0, keep - unread.size)
    let added = 0
    for (const pos of positions.slice(0, Math.max(0, positions.length - keepRead))) {
      if (!cleared.has(pos)) {
        cleared.add(pos)
        added += 1
      }
    }
    if (added === 0) return edited
    edited = apply(messages)
    onCleared?.({ cleared: added, beforeTokens: before, afterTokens: estimate(edited) })
    return edited
  }
}
