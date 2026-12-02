// e5's input and output in plain numbers - pure, run in the worker (`embed-worker.ts`) and tested
// in Node (`tests/device-embedder.test.ts`): token ids padded into one batch, and the model's last
// hidden state mean-pooled over the real tokens and scaled to unit length - what transformers.js's
// `pooling: 'mean', normalize: true` does for the app (`device-models.worker.ts`).
import { E5_MAX_TOKENS } from './catalog.ts'

export interface Batch {
  /** `[texts, length]`, row-major. */
  ids: number[]
  mask: number[]
  length: number
}

/**
 * One text's ids at most `max` long - its head and its last (the closing special token); the
 * window split keeps every input well under it, so this is a last guard, not a cut.
 */
export const capIds = (ids: readonly number[], max: number = E5_MAX_TOKENS): number[] =>
  ids.length <= max ? [...ids] : [...ids.slice(0, max - 1), ids[ids.length - 1]!]

/** Texts' ids padded with `pad` to the longest, and the attention mask (1 real, 0 padding). */
export const padBatch = (rows: readonly (readonly number[])[], pad: number): Batch => {
  const length = Math.max(1, ...rows.map((r) => r.length))
  const ids: number[] = []
  const mask: number[] = []
  for (const r of rows) {
    for (let i = 0; i < length; i++) {
      ids.push(i < r.length ? r[i]! : pad)
      mask.push(i < r.length ? 1 : 0)
    }
  }
  return { ids, mask, length }
}

/** Scaled to unit length (a zero vector stays zero). */
export const unit = (v: readonly number[]): number[] => {
  let s = 0
  for (const x of v) s += x * x
  const norm = Math.sqrt(s) || 1
  return v.map((x) => x / norm)
}

/**
 * The model's `last_hidden_state` (`[texts, length, dims]`, row-major) → one unit vector a text:
 * the mean of its REAL tokens' states (the mask), then L2-normalized.
 */
export const meanPool = (
  hidden: ArrayLike<number>,
  dims: readonly [number, number, number],
  mask: readonly number[],
): number[][] => {
  const [n, length, size] = dims
  if (hidden.length !== n * length * size || mask.length !== n * length) {
    throw new Error('the model answered a tensor of another shape')
  }
  const out: number[][] = []
  for (let t = 0; t < n; t++) {
    const sum = new Array<number>(size).fill(0)
    let count = 0
    for (let i = 0; i < length; i++) {
      if (!mask[t * length + i]) continue
      count += 1
      const at = (t * length + i) * size
      for (let d = 0; d < size; d++) sum[d]! += hidden[at + d]!
    }
    out.push(unit(sum.map((x) => x / Math.max(count, 1))))
  }
  return out
}

/** The mean of unit vectors, of unit length again (a text's vector from its pieces'). */
export const meanVector = (vectors: readonly number[][]): number[] => {
  if (vectors.length === 1) return vectors[0]
  const out = new Array<number>(vectors[0]?.length ?? 0).fill(0)
  for (const v of vectors) for (let i = 0; i < out.length; i++) out[i] += v[i] ?? 0
  const norm = Math.hypot(...out) || 1
  return out.map((x) => x / norm)
}
