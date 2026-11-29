import { FACT_ID, FORGET_TOOL, REMEMBER_TOOL, cleanFact, factKey, type Fact } from './facts.ts'
import type { FactResult, FactsStore } from './store.ts'

/**
 * What a memory tool call did, as the chat's card shows it (`MemoryCard` of the React package):
 * read back from the call's result - which a saved chat keeps, and a backup carries. That result
 * is somebody's bytes by then: read here field by field, and the text is drawn as text; an Undo
 * puts nothing back that does not pass the store's checks.
 */
export type MemoryEvent =
  | { kind: 'saved'; id: string; text: string }
  | { kind: 'updated'; id: string; text: string; before: string }
  | { kind: 'forgotten'; id: string; text: string; at: number }

/** The part of a tool call this reads (the React package's `ToolCallView`). */
export interface CallLike {
  name: string
  output?: unknown
  ok?: boolean
  status: 'calling' | 'done'
}

const textOf = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const text = cleanFact(value)
  return text && text.length <= 2_000 ? text : undefined
}

/** A finished memory call's event; undefined for any other call, a failed one, or a fact seen before. */
export const memoryEventOf = (call: CallLike): MemoryEvent | undefined => {
  if (call.status !== 'done' || call.ok === false) return undefined
  if (call.name !== REMEMBER_TOOL && call.name !== FORGET_TOOL) return undefined
  const out = call.output
  if (!out || typeof out !== 'object' || Array.isArray(out)) return undefined
  const o = out as Record<string, unknown>
  const id = typeof o.id === 'string' && FACT_ID.test(o.id) ? o.id : undefined
  const text = textOf(o.fact)
  if (!id || !text) return undefined
  if (call.name === REMEMBER_TOOL && o.remembered === true) return { kind: 'saved', id, text }
  if (call.name === REMEMBER_TOOL && o.updated === true) {
    const before = textOf(o.before)
    return before ? { kind: 'updated', id, text, before } : undefined
  }
  if (call.name === FORGET_TOOL && o.forgotten === true) {
    const at = typeof o.at === 'number' && Number.isFinite(o.at) && o.at >= 0 ? o.at : 0
    return { kind: 'forgotten', id, text, at }
  }
  return undefined
}

/**
 * Where a card stands, by the facts as stored now - so it holds after a reload and in another tab:
 * `can` - Undo would take it back; `undone` - it was taken back (the fact saved is gone, the one
 * changed says what it said before, the one forgotten is there again); `gone` - neither (the fact
 * was changed or deleted since, in Settings): no button.
 */
export const undoStateOf = (
  event: MemoryEvent,
  facts: readonly Fact[],
): 'can' | 'undone' | 'gone' => {
  const fact = facts.find((f) => f.id === event.id)
  switch (event.kind) {
    case 'saved':
      return fact ? (factKey(fact.text) === factKey(event.text) ? 'can' : 'gone') : 'undone'
    case 'updated':
      if (!fact) return 'gone'
      if (factKey(fact.text) === factKey(event.text)) return 'can'
      return factKey(fact.text) === factKey(event.before) ? 'undone' : 'gone'
    case 'forgotten':
      return fact || facts.some((f) => factKey(f.text) === factKey(event.text)) ? 'undone' : 'can'
  }
}

/**
 * Take it back: delete the fact saved, put back what the fact changed said, or put back the fact
 * forgotten (its id and time, checked as a new one: a full memory says so). `ok: false` with the
 * reason when it could not be.
 */
export const undoMemory = async (
  event: MemoryEvent,
  store: FactsStore,
): Promise<{ ok: true } | Exclude<FactResult, { ok: true }>> => {
  switch (event.kind) {
    case 'saved':
      await store.remove(event.id)
      return { ok: true }
    case 'updated': {
      const result = await store.update(event.id, event.before)
      return result.ok ? { ok: true } : result
    }
    case 'forgotten': {
      const result = await store.putBack({ id: event.id, text: event.text, at: event.at })
      return result.ok ? { ok: true } : result
    }
  }
}
