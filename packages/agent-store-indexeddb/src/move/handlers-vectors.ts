// agent-app-knowledge: the vectors of the search index, and the model they were made with.
//
// Only the vectors move (with the model's name, which is the contract's `vectors.setModel`): the
// documents and the chunks of the index (`docs`, `chunks`) are not read and not moved - the index
// is built again from the person's files and chats, and the app does so by itself. The vectors are
// derived data too, but they cost the provider's money to make again, so they are moved when they
// fit: the vectors of the model the old index names, in a new store that holds no other model.
// What does not fit (the vectors of another model, a record that is no vector, a second vector of
// one text that differs from the first) stays in the old database, in the notes, and is made again.
import { bytesToBase64 } from '../ports.ts'
import { asObject, forEachPage } from './backend.ts'
import { digestOf } from './canonical.ts'
import { Item, Target } from './item.ts'
import { Handler, type Env } from './handlers.ts'
import type { OldStore } from './source.ts'

/** The key of the model in the view the vectors step reads (an array: never a vector's id). */
export const MODEL_KEY: IDBValidKey = ['model']

const isModelKey = (key: IDBValidKey): boolean =>
  Array.isArray(key) && key.length === 1 && key[0] === 'model'

/**
 * The vectors store with the index's model as one more record: the model is in `meta` of the old
 * database (key `vectors`), so that one step moves both and checks both.
 */
export class VectorsView implements OldStore {
  readonly #meta: OldStore | null
  readonly #vectors: OldStore | null

  constructor(meta: OldStore | null, vectors: OldStore | null) {
    this.#meta = meta
    this.#vectors = vectors
  }

  async model(): Promise<string | null> {
    if (this.#meta === null) return null
    const m = await this.#meta.get('vectors')
    return typeof m === 'string' && m !== '' ? m : null
  }

  /** The model first, then the vectors: `vectors.put` needs the model set, so it is written first. */
  async keys(): Promise<IDBValidKey[]> {
    const out: IDBValidKey[] = (await this.model()) === null ? [] : [MODEL_KEY]
    if (this.#vectors !== null) out.push(...(await this.#vectors.keys()))
    return out
  }

  async get(key: IDBValidKey): Promise<unknown> {
    if (isModelKey(key)) return this.model()
    return this.#vectors?.get(key)
  }
}

/** A Float32Array as its little-endian bytes (the contract's `vec`), whatever the platform is. */
export const floatBytes = (v: Float32Array): Uint8Array => {
  const out = new Uint8Array(v.length * 4)
  const view = new DataView(out.buffer)
  for (let i = 0; i < v.length; i += 1) view.setFloat32(i * 4, v[i]!, true)
  return out
}

interface VectorRecord {
  hash: string
  model: string
  bytes: Uint8Array
}

const vectorOf = (value: unknown): VectorRecord | null => {
  if (typeof value !== 'object' || value === null) return null
  const r = value as { hash?: unknown; model?: unknown; v?: unknown }
  if (typeof r.hash !== 'string' || r.hash === '' || typeof r.model !== 'string') return null
  if (!(r.v instanceof Float32Array) || r.v.length === 0) return null
  return { hash: r.hash, model: r.model, bytes: floatBytes(r.v) }
}

export class VectorsHandler extends Handler {
  static readonly BATCH = 200

  readonly #view: VectorsView
  #model: string | null = null
  /** The new store has no model yet: this one sets it. */
  #unset = false
  /** The new store takes these vectors: it has no model yet, or the same one. */
  #ours = false
  /** The first record of each text hash, by its place, and what it holds. */
  #first = new Map<string, { at: string; digest: bigint }>()
  readonly #held: { textHash: string; dim: number; vec: string }[] = []
  readonly #target = new Map<string, bigint>()

  constructor(env: Env, step: string, view: VectorsView) {
    super(env, step)
    this.#view = view
  }

  override async prepare(): Promise<void> {
    this.#model = await this.#view.model()
    this.#first = new Map()
    this.#ours = false
    this.#unset = false
    const m = this.#model
    if (m === null) return
    const now = asObject(await this.backend.call('vectors.model', {}))
    const current = now?.model ?? null
    this.#unset = current === null
    this.#ours = this.#unset || current === m
    for (const key of await this.#view.keys()) {
      if (isModelKey(key)) continue
      const v = vectorOf(await this.#view.get(key))
      if (v === null || v.model !== m) continue
      if (!this.#first.has(v.hash)) {
        this.#first.set(v.hash, { at: JSON.stringify(key), digest: vectorDigest(v) })
      }
    }
  }

  override async flush(): Promise<void> {
    if (this.#held.length === 0) return
    const items = this.#held.splice(0)
    await this.backend.call('vectors.put', { model: this.#model, items })
  }

  override async prepareVerify(): Promise<void> {
    this.#target.clear()
    if (!this.#ours) return
    // A page at a time: only a digest of each vector is kept, never the vectors.
    await forEachPage(this.backend, 'vectors.list', (page) => {
      for (const v of page) {
        this.#target.set(
          String(v.textHash),
          digestOf({ textHash: v.textHash, dim: v.dim, vec: v.vec }),
        )
      }
    })
  }

  async plan(key: IDBValidKey, value: unknown): Promise<Item> {
    const m = this.#model
    if (isModelKey(key)) {
      if (m === null) return Item.kept('the old index names no model')
      if (!this.#ours) {
        return Item.kept(
          `the new store holds vectors of another model: those of "${m}" stay in the old database ` +
            '(derived data, made again from the text)',
        )
      }
      const backend = this.backend
      return new Item('migrated', [
        {
          // Not a row, but the move's to take back when the old index names no model any more.
          target: new Target('vectorsModel', m),
          digest: digestOf({ model: m }),
          apply: async () => {
            await backend.call('vectors.setModel', { model: m })
          },
          read: async () => {
            const now = asObject(await backend.call('vectors.model', {}))
            return now?.model === m ? digestOf({ model: m }) : null
          },
        },
      ])
    }
    if (m === null) return Item.kept('the old index names no model: its vectors have none')
    const v = vectorOf(value)
    if (v === null) return Item.kept('the record is not a vector of the search index')
    if (v.model !== m) return Item.kept(`the vector is of another model ("${v.model}")`)
    if (!this.#ours) return Item.kept('the vector is of a model the new store does not hold')
    const first = this.#first.get(v.hash)
    if (
      first !== undefined &&
      first.at !== JSON.stringify(key) &&
      first.digest !== vectorDigest(v)
    ) {
      return Item.kept('a vector of this text was made twice and they differ: the first is moved')
    }
    const item = { textHash: v.hash, dim: v.bytes.length / 4, vec: bytesToBase64(v.bytes) }
    return new Item(
      'migrated',
      [
        {
          target: new Target('vectors', v.hash),
          digest: digestOf(item),
          apply: async () => {
            this.#held.push(item)
            if (this.#held.length >= VectorsHandler.BATCH) await this.flush()
          },
          read: async () => this.#target.get(v.hash) ?? null,
        },
      ],
      { bytes: item.vec.length + v.hash.length },
    )
  }
}

const vectorDigest = (v: VectorRecord): bigint =>
  digestOf({ textHash: v.hash, dim: v.bytes.length / 4, vec: bytesToBase64(v.bytes) })
