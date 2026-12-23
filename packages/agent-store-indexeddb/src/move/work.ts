// How far a move is: the work done of the work to do, over all its passes. Every record is read and
// planned, written, read back, and looked at once more at the end; counting the writes alone leaves
// a bar standing while a large store is planned or checked. A record weighs its size and what its
// rows cost to write, as measured for the check of room before the move (`room.ts`).
import { place } from './state.ts'

/** A pass over a record, and what it takes beside the others (from a profile of a large move). */
export const PASSES = { plan: 2, write: 4, check: 1, look: 1 } as const
export type Pass = keyof typeof PASSES

/**
 * What a row written costs, as so many bytes of a record. A chat is one record and many rows (its
 * messages), a file a few rows however large: by bytes alone the chats of a profile, which take
 * most of its time, would be a sliver of the bar.
 */
const ROW_BYTES = 6_144
/** A chat's message costs more: it also keeps its place and the bytes it refers to. */
const CHAT_ROW_BYTES = 32_768

/** `step` -> the place of a record -> its weight. */
export type Weights = Map<string, Map<string, number>>

/** The weight of one record of `step` that takes `bytes`. */
export const weightOf = (step: string, value: unknown, bytes: number): number => {
  const rows = Array.isArray(value)
    ? value
    : (value as { messages?: unknown } | null | undefined)?.messages
  const chat = step === 'agent-app-chats.chats'
  return bytes + (chat ? CHAT_ROW_BYTES : ROW_BYTES) * (1 + (Array.isArray(rows) ? rows.length : 0))
}

/** The smallest step of the bar that is said. */
const STEP = 0.002

export class Work {
  readonly #weights: Weights
  readonly #all: number
  readonly #say: ((fraction: number) => void) | undefined
  #done = 0
  #said = 0

  constructor(weights: Weights, say?: (fraction: number) => void) {
    this.#weights = weights
    this.#say = say
    let total = 0
    for (const records of weights.values()) for (const w of records.values()) total += w
    this.#all = total * (PASSES.plan + PASSES.write + PASSES.check + PASSES.look)
  }

  /** The records at `keys` of `step` have had `pass` (or need it no more). */
  did(step: string, pass: Pass, keys: readonly IDBValidKey[]): void {
    if (!this.#say || this.#all === 0) return
    const records = this.#weights.get(step)
    for (const key of keys) {
      this.#done += (records?.get(place(key)) ?? ROW_BYTES) * PASSES[pass]
    }
    // Never all of it before the move is complete: a store that changed is moved again.
    const at = Math.min(0.99, this.#done / this.#all)
    if (at - this.#said >= STEP) this.#say((this.#said = at))
  }

  /** The move is complete. */
  finished(): void {
    if (this.#said < 1) this.#say?.((this.#said = 1))
  }
}
