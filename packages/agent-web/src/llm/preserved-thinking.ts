// Anthropic's preserved thinking, kept valid inside one tool loop. Pure, no imports.
//
// A thinking block's `signature` binds it to the conversation that produced it: the system prompt,
// the tools and every message before it. Sent back after any of those changed, the block is
// refused - the whole request is a 400 ("Invalid `signature` in `thinking` block ... bound to a
// different conversation"), and on newer accounts that is the default. A tool loop edits its own
// history between rounds: stale tool results become stubs (context-editing), a picture shown once
// leaves its tool result, the active tools grow (find_tools). Each such edit made every later
// round of the step fail, and with it every tool call the model meant to make there.
//
// The rule, from the API's own (removing a TRAILING run of thinking blocks, or all of them, keeps
// the rest valid): when a round's history differs from what the last round sent - a message
// before the end changed, or the tools did - the signed reasoning of every assistant message after
// the first change is dropped, and stays dropped. Thinking produced after that is bound to the
// edited history, which stays as it is from then on, so it is kept. Text and tool calls are never
// touched; reasoning of other providers (Gemini's thought signatures, OpenAI's encrypted items)
// is never touched either - they bind nothing to the prefix, and OpenAI refuses a function call
// whose reasoning item is gone.
//
// A COPY: `packages/agent/src/preserved-thinking.ts` and `packages/agent-web/src/llm/preserved-thinking.ts`
// are the same file, byte for byte (the Node package's tests/preserved-thinking.test.ts compares them).

/** A reasoning part that carries a signature the provider checks against the conversation. */
export const isSignedReasoningPart = (part: unknown): boolean => {
  if (typeof part !== 'object' || part === null) return false
  const p = part as { type?: unknown; providerOptions?: unknown }
  if (p.type !== 'reasoning') return false
  const options = p.providerOptions
  if (typeof options !== 'object' || options === null) return false
  // Anthropic's own provider, and Anthropic's models through Bedrock / Vertex: a signed block, or
  // a redacted one (its `data` is as bound as a signature).
  for (const key of ['anthropic', 'bedrock']) {
    const meta = (options as Record<string, unknown>)[key]
    if (typeof meta !== 'object' || meta === null) continue
    const m = meta as Record<string, unknown>
    if (typeof m.signature === 'string' || typeof m.redactedData === 'string') return true
  }
  return false
}

/**
 * Thinking in Anthropic's MANUAL mode (`thinking: { type: 'enabled', budgetTokens }`, also through
 * Bedrock's `reasoningConfig`). There the API also requires the final assistant turn of a request
 * - the tool-use turn the loop is continuing - to START with its thinking block, so that block can
 * never be dropped, and so the history before it must never change: a loop in manual mode makes
 * no edits at all (no stubs, no picture taken out, no new tools until the next step). Adaptive
 * thinking (the default for a reasoning level) relaxes that rule, and the guard handles the rest.
 */
export const isManualThinking = (providerOptions: unknown): boolean => {
  if (typeof providerOptions !== 'object' || providerOptions === null) return false
  const options = providerOptions as Record<string, unknown>
  const anthropic = options.anthropic as { thinking?: { type?: unknown } } | undefined
  const bedrock = options.bedrock as { reasoningConfig?: { type?: unknown } } | undefined
  return anthropic?.thinking?.type === 'enabled' || bedrock?.reasoningConfig?.type === 'enabled'
}

// A message that cannot be read as JSON: never equal to anything, so it counts as changed.
const UNREADABLE = '\u0000unreadable'

/** How a message reads for the comparison: no provider options (cache markers move), bytes by size. */
const shapeOf = (message: unknown): string => {
  try {
    return JSON.stringify(message, (key, value: unknown) => {
      if (key === 'providerOptions') return undefined
      if (value instanceof ArrayBuffer) return `bytes:${value.byteLength}`
      if (ArrayBuffer.isView(value)) return `bytes:${value.byteLength}`
      return value
    })
  } catch {
    return UNREADABLE
  }
}

const withoutSigned = <M>(message: M): M => {
  const m = message as { role?: unknown; content?: unknown }
  if (m.role !== 'assistant' || !Array.isArray(m.content)) return message
  if (!m.content.some(isSignedReasoningPart)) return message
  return { ...m, content: m.content.filter((part) => !isSignedReasoningPart(part)) } as M
}

const hasSigned = (message: unknown): boolean => {
  const m = message as { role?: unknown; content?: unknown }
  return m.role === 'assistant' && Array.isArray(m.content) && m.content.some(isSignedReasoningPart)
}

export interface DroppedThinking {
  /** Assistant messages whose signed reasoning was dropped in this round. */
  messages: number
  /** The first message that changed (-1: the tools changed). */
  at: number
}

/**
 * The guard of one tool loop: call it with each round's messages as they will be sent (after
 * every edit, before cache markers are placed - they are ignored anyway) and the round's tool
 * names; it returns the messages with the reasoning that the edits invalidated dropped.
 */
export const createSignedThinkingGuard = <M>(
  onDropped?: (info: DroppedThinking) => void,
): ((messages: M[], tools?: readonly string[]) => M[]) => {
  const dropped = new Set<number>()
  let sent: string[] = []
  let toolsSent: string | undefined
  return (messages, tools) => {
    const apply = (list: M[]): M[] =>
      dropped.size === 0 ? list : list.map((m, i) => (dropped.has(i) ? withoutSigned(m) : m))
    let out = apply(messages)
    const shapes = out.map(shapeOf)
    const toolsNow = tools ? [...tools].sort().join('\n') : undefined
    let at: number | undefined
    if (toolsSent !== undefined && toolsNow !== undefined && toolsNow !== toolsSent) at = -1
    else {
      const upTo = Math.min(sent.length, shapes.length)
      for (let i = 0; i < upTo; i++) {
        if (shapes[i] !== sent[i] || shapes[i] === UNREADABLE) {
          at = i
          break
        }
      }
    }
    if (at !== undefined) {
      let count = 0
      for (let i = at + 1; i < out.length; i++) {
        if (!dropped.has(i) && hasSigned(out[i])) {
          dropped.add(i)
          count += 1
        }
      }
      if (count > 0) {
        out = apply(messages)
        onDropped?.({ messages: count, at })
      }
    }
    sent = out.map(shapeOf)
    if (toolsNow !== undefined) toolsSent = toolsNow
    return out
  }
}
