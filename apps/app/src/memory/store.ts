import { useSyncExternalStore } from 'react'
import { isFrozen, startAgain } from '../state/other-tabs.ts'
import { OPEN_AT, STORAGE, onOtherTabChange, tellOtherTabs, versionToOpen } from '../storage.ts'
import {
  FACT_ID,
  MEMORY_LIMITS,
  checkFact,
  cleanFact,
  newFactId,
  newestFirst,
  type Fact,
  type FactCheck,
  type FactProblem,
} from './facts.ts'

/**
 * The facts the assistant keeps about the person: one IndexedDB database of their own
 * (`STORAGE.memory`), one record per fact. Every change is ONE readwrite transaction that reads
 * what is stored, checks the change against it (`checkFact`: the caps, a fact kept twice) and
 * writes - so two tabs that save at the same moment cannot both take the last place, or keep
 * one fact twice. Once it committed the other tabs are told (the app's `host` notice of this
 * database: which store, never which fact) and read the store again.
 *
 * Where the browser has no IndexedDB (some private modes) the facts live in this page's memory.
 * A tab that is going away (`isFrozen`) writes nothing; another tab deleting the database
 * ("Delete everything") or a newer app upgrading it closes this connection and starts the page
 * again, like the model records.
 */

const DB = STORAGE.memory
const STORE = 'facts'

/** What a change did: the fact as kept (and the one before, for an edit), or why not. */
export type FactResult =
  | { ok: true; fact: Fact; before?: Fact }
  | { ok: false; problem: FactProblem | 'missing'; secret?: string; same?: Fact }

export interface MemorySnapshot {
  /** Newest first. */
  facts: Fact[]
  loaded: boolean
  /** Changes with every read after the first (what the agent is rebuilt on). */
  rev: number
}

/** A stored record as a fact - or nothing: what is in the database is checked again when read. */
export const factOf = (value: unknown): Fact | undefined => {
  if (!value || typeof value !== 'object') return undefined
  const { id, text, at, edited, by } = value as Record<string, unknown>
  if (typeof id !== 'string' || !FACT_ID.test(id)) return undefined
  if (typeof text !== 'string' || typeof at !== 'number' || !Number.isFinite(at) || at < 0)
    return undefined
  const clean = cleanFact(text)
  if (!clean || [...clean].length > MEMORY_LIMITS.maxChars) return undefined
  return {
    id,
    text: clean,
    at,
    ...(typeof edited === 'number' && Number.isFinite(edited) && edited >= 0 ? { edited } : {}),
    by: by === 'person' ? 'person' : 'assistant',
  }
}

/** The facts of a list of records, at most the cap (the oldest kept): never more than it takes. */
export const factsOf = (values: unknown[]): Fact[] => {
  const seen = new Set<string>()
  const out: Fact[] = []
  for (const value of values) {
    const fact = factOf(value)
    if (!fact || seen.has(fact.id)) continue
    seen.add(fact.id)
    out.push(fact)
  }
  return out.sort((a, b) => a.at - b.at).slice(0, MEMORY_LIMITS.maxFacts)
}

/**
 * One change: given the facts as stored NOW, what to write (`put`) and delete (`remove`), and what
 * to answer. Pure, so the same plan runs inside a transaction or over the page's memory.
 */
export type Plan<T> = (facts: Fact[]) => { put?: Fact[]; remove?: string[]; result: T }

const checked = (
  check: FactCheck,
  make: (text: string) => Fact,
  before?: Fact,
): { put?: Fact[]; result: FactResult } => {
  if (check.ok) {
    const fact = make(check.text)
    return { put: [fact], result: { ok: true, fact, ...(before ? { before } : {}) } }
  }
  return {
    result: {
      ok: false,
      problem: check.problem,
      ...(check.secret ? { secret: check.secret } : {}),
      ...(check.same ? { same: check.same } : {}),
    },
  }
}

export class FactsStore {
  private facts: Fact[] = []
  private loaded = false
  protected loading: Promise<void> | undefined
  private rev = 0
  private snapshot: MemorySnapshot = { facts: [], loaded: false, rev: 0 }
  private readonly listeners = new Set<() => void>()
  private opened: Promise<IDBDatabase> | undefined
  /** No IndexedDB here: the facts are this page's. */
  private memoryOnly = typeof indexedDB === 'undefined'
  private readonly now: () => number

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? Date.now
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): MemorySnapshot => this.snapshot

  protected publish(facts: Fact[]): void {
    this.facts = facts
    if (this.loaded) this.rev += 1
    this.loaded = true
    this.snapshot = { facts: newestFirst(facts), loaded: true, rev: this.rev }
    for (const listener of [...this.listeners]) listener()
  }

  /** The facts as last read (oldest first). */
  list(): Fact[] {
    return [...this.facts]
  }

  private open(): Promise<IDBDatabase> {
    this.opened ??= versionToOpen(DB, OPEN_AT.memory).then(
      (version) =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open(DB, version)
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(STORE))
              req.result.createObjectStore(STORE, { keyPath: 'id' })
          }
          req.onsuccess = () => {
            const db = req.result
            // Another tab deletes this database ("Delete everything": `newVersion` null) or a newer
            // copy of the app upgrades it: closed, so that goes through, and the page starts again.
            db.onversionchange = (event) => {
              db.close()
              this.opened = undefined
              if (!isFrozen()) startAgain(event.newVersion === null ? 'wiped' : 'updated')
            }
            resolve(db)
          }
          req.onerror = () => reject(req.error)
          req.onblocked = () => reject(new Error('blocked'))
        }),
    )
    this.opened.catch(() => {
      this.opened = undefined
    })
    return this.opened
  }

  /** Read the stored facts (once; `reload` reads them again). */
  load(): Promise<void> {
    return (this.loading ??= this.reload())
  }

  async reload(): Promise<void> {
    if (this.memoryOnly) return this.publish(this.facts)
    try {
      const db = await this.open()
      const values = await new Promise<unknown[]>((resolve, reject) => {
        const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll()
        req.onsuccess = () => resolve(req.result as unknown[])
        req.onerror = () => reject(req.error)
      })
      this.publish(factsOf(values))
    } catch {
      // No database to be had here (a private mode): from now on the facts are this page's.
      this.memoryOnly = true
      this.publish(this.facts)
    }
  }

  /** Run a change in ONE readwrite transaction (or over the page's memory), then tell the tabs. */
  protected async change<T>(plan: Plan<T>): Promise<T> {
    if (isFrozen()) throw new Error('frozen')
    await this.load()
    if (this.memoryOnly) {
      const { put = [], remove = [], result } = plan(this.list())
      if (put.length || remove.length) {
        const kept = this.facts.filter(
          (f) => !remove.includes(f.id) && !put.some((p) => p.id === f.id),
        )
        this.publish([...kept, ...put].sort((a, b) => a.at - b.at))
      }
      return result
    }
    const db = await this.open()
    const { result, facts } = await new Promise<{ result: T; facts?: Fact[] }>(
      (resolve, reject) => {
        const t = db.transaction(STORE, 'readwrite')
        const store = t.objectStore(STORE)
        let out: { result: T; facts?: Fact[] } | undefined
        const all = store.getAll()
        all.onsuccess = () => {
          const stored = factsOf(all.result as unknown[])
          const { put = [], remove = [], result } = plan(stored)
          for (const id of remove) store.delete(id)
          for (const fact of put) store.put(fact)
          const changed = put.length > 0 || remove.length > 0
          out = {
            result,
            ...(changed
              ? {
                  facts: [
                    ...stored.filter(
                      (f) => !remove.includes(f.id) && !put.some((p) => p.id === f.id),
                    ),
                    ...put,
                  ].sort((a, b) => a.at - b.at),
                }
              : { facts: stored }),
          }
          if (!changed) t.commit?.()
        }
        t.oncomplete = () => (out ? resolve(out) : reject(new Error('no result')))
        t.onerror = () => reject(t.error ?? new Error('failed'))
        t.onabort = () => reject(t.error ?? new Error('aborted'))
      },
    )
    if (facts) {
      const changed = JSON.stringify(facts) !== JSON.stringify(this.facts)
      if (changed) {
        this.publish(facts)
        tellOtherTabs('memory')
      }
    }
    return result
  }

  /** Keep a new fact (by the assistant's tool or the person's Add). */
  add(text: string, by: Fact['by']): Promise<FactResult> {
    return this.change((facts) => {
      const at = this.now()
      return checked(checkFact(text, facts), (t) => ({ id: newFactId(), text: t, at, by }))
    })
  }

  /** Change a fact's text (Settings' Edit, the tool's `replaces`, the Undo of a change). */
  update(id: string, text: string): Promise<FactResult> {
    return this.change((facts) => {
      const before = facts.find((f) => f.id === id)
      if (!before) return { result: { ok: false as const, problem: 'missing' as const } }
      const check = checkFact(text, facts, { replacing: id })
      // The same text again: nothing to change, and nothing to say.
      if (!check.ok && check.problem === 'duplicate' && check.same?.id === id)
        return { result: { ok: true as const, fact: before, before } }
      if (check.ok && check.text === before.text)
        return { result: { ok: true as const, fact: before, before } }
      return checked(check, (t) => ({ ...before, text: t, edited: this.now() }), before)
    })
  }

  /**
   * Put a fact back as it was (the Undo of a forget; a backup's fact): its id and time kept when
   * the id is free, checked like any new one - so a fact kept since, or a full memory, says so.
   */
  putBack(fact: { id?: string; text: string; at?: number; by?: Fact['by'] }): Promise<FactResult> {
    return this.change((facts) => {
      const id = fact.id && FACT_ID.test(fact.id) && !facts.some((f) => f.id === fact.id)
      const at =
        typeof fact.at === 'number' && Number.isFinite(fact.at) && fact.at >= 0
          ? Math.min(fact.at, this.now())
          : this.now()
      return checked(checkFact(fact.text, facts), (t) => ({
        id: id ? fact.id! : newFactId(),
        text: t,
        at,
        by: fact.by === 'person' ? 'person' : 'assistant',
      }))
    })
  }

  /** Forget one fact. Returns it, or undefined when it was not there. */
  remove(id: string): Promise<Fact | undefined> {
    return this.change((facts) => {
      const fact = facts.find((f) => f.id === id)
      return fact ? { remove: [id], result: fact } : { result: undefined }
    })
  }

  /** "Forget everything": every fact. Returns how many there were. */
  clear(): Promise<number> {
    return this.change((facts) => ({ remove: facts.map((f) => f.id), result: facts.length }))
  }
}

let store: FactsStore | undefined

/**
 * The app's one memory store. IndexedDB is opened at the first read; another tab's change is read
 * again here (`onOtherTabChange('memory')`), so every tab - its Settings and its next run - has the
 * same facts.
 */
export const getFactsStore = (): FactsStore => {
  if (store) return store
  const created = new FactsStore()
  store = created
  onOtherTabChange('memory', () => {
    if (!isFrozen()) void created.reload()
  })
  return created
}

/** The facts as React state: newest first, and whether they were read yet. */
export const useFacts = (facts: FactsStore): MemorySnapshot =>
  useSyncExternalStore(facts.subscribe, facts.getSnapshot, facts.getSnapshot)
