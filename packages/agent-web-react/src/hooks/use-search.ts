import { startTransition, useEffect, useMemo, useRef, useState } from 'react'

/** What a search of the panels answers: its hits as they come, or all at once. */
export type SearchSource<H> = (
  query: string,
  signal: AbortSignal,
) => AsyncIterable<H> | Promise<readonly H[]>

/** What a panel draws of a search. */
export interface SearchRun<H> {
  /** The query the hits are of; `''` while nothing of a search is shown. */
  query: string
  hits: readonly H[]
  /** The search of `query` ended. */
  done: boolean
  /** It could not read everything. */
  unread: boolean
  /** It has been going for long enough to say so. */
  slow: boolean
}

const NONE: SearchRun<never> = { query: '', hits: [], done: false, unread: false, slow: false }

/** Keys typed this close together start one search. */
const DEBOUNCE_MS = 120
/** The same query again, after what is searched changed. */
const AGAIN_MS = 250
/** A search longer than this says it is searching. */
const SLOW_MS = 200
/** A new query's hits are shown while it goes: the first after this... */
const PART_MS = 150
/** ...(sooner when nothing is on the screen yet), then this often. */
const FIRST_MS = 50

/**
 * Runs `source` for what is typed: after a pause in the typing, ending the run before it, and
 * again when `version` changes (what is searched was written or deleted). What was shown stays
 * until the new search has something to show - nothing blinks out between two keys.
 */
export const useSearch = <H>(
  input: string,
  source: SearchSource<H> | undefined,
  version: unknown,
): SearchRun<H> => {
  const query = source ? input.trim() : ''
  const [run, setRun] = useState<SearchRun<H>>(NONE)
  const sourceRef = useRef(source)
  sourceRef.current = source
  // The query of what is shown.
  const shown = useRef('')

  useEffect(() => {
    if (!query) {
      shown.current = ''
      setRun(NONE)
      return
    }
    const abort = new AbortController()
    const again = shown.current === query
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const after = (ms: number, fn: () => void) => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        fn()
      }, ms)
      timers.add(timer)
    }
    const hits: H[] = []
    let sent = 0
    const show = (done: boolean, unread: boolean) => {
      if (abort.signal.aborted) return
      shown.current = query
      sent = hits.length
      const list = hits.slice()
      // A transition: hundreds of rows are drawn between frames, and typing goes first.
      startTransition(() =>
        setRun((was) => ({ query, hits: list, done, unread, slow: !done && was.slow })),
      )
    }
    // A run again for changed data is shown when it is complete: no row goes and comes back.
    const part = () => {
      if (hits.length > sent) show(false, false)
      after(PART_MS, part)
    }
    after(again ? AGAIN_MS : DEBOUNCE_MS, () => {
      after(SLOW_MS, () => setRun((was) => (was.slow ? was : { ...was, slow: true })))
      if (!again) after(shown.current ? PART_MS : FIRST_MS, part)
      void (async () => {
        let unread = false
        try {
          const results = sourceRef.current!(query, abort.signal)
          if (Symbol.asyncIterator in results) {
            for await (const hit of results) {
              if (abort.signal.aborted) return
              hits.push(hit)
            }
          } else {
            // Pushed one by one: a spread of a long list is too many arguments.
            for (const hit of await results) hits.push(hit)
          }
        } catch {
          unread = true
        }
        if (abort.signal.aborted) return
        for (const timer of timers) clearTimeout(timer)
        timers.clear()
        show(true, unread)
      })()
    })
    return () => {
      abort.abort()
      for (const timer of timers) clearTimeout(timer)
    }
  }, [query, version])

  return query ? run : (NONE as SearchRun<H>)
}

const NO_KEYS: ReadonlySet<string> = new Set()

/**
 * Once a query's whole answer is listed, what a later run of it finds moves nothing: a new hit
 * goes under all of them (`late`), and one leaves only when what it names is gone (`exists`). A
 * new query lists in order again.
 */
export const useSteadyRun = <H>(
  run: SearchRun<H>,
  keyOf: (hit: H) => string,
  exists: (key: string) => boolean,
): { run: SearchRun<H>; late: ReadonlySet<string> } => {
  const kept = useRef<{ query: string; first: H[]; late: H[] }>(undefined)
  return useMemo(() => {
    if (kept.current && kept.current.query !== run.query) kept.current = undefined
    if (!run.done) return { run, late: NO_KEYS }
    const now = new Map(run.hits.map((hit) => [keyOf(hit), hit]))
    const before = kept.current
    // A listed hit stays as it was drawn: a line found anew could push the rows under it.
    const stays = (hit: H) => now.has(keyOf(hit)) || exists(keyOf(hit))
    const first = before ? before.first.filter(stays) : run.hits.slice()
    const late = before ? before.late.filter(stays) : []
    const listed = new Set([...first, ...late].map(keyOf))
    for (const hit of run.hits) if (!listed.has(keyOf(hit))) late.push(hit)
    kept.current = { query: run.query, first, late }
    return {
      run: { ...run, hits: [...first, ...late] },
      late: late.length ? new Set(late.map(keyOf)) : NO_KEYS,
    }
  }, [run, keyOf, exists])
}
