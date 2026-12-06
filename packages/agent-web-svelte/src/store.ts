// The store contract over a controller, shared by `createAgent` and `createPipeline`: the
// subscribers, the derived stores, and the controller's life - made a microtask after the first
// subscriber arrives, disposed a microtask after the last one leaves. Internal: no export of the
// package names it. Nothing of `svelte` is imported (plain ESM for Svelte 4 and 5).

/**
 * Svelte's store contract (`svelte/store`'s `Readable`, the same in Svelte 4 and 5): `subscribe`
 * calls `run` at once with the current value, then after every change, and returns the
 * unsubscribe. `invalidate` (what `svelte/store`'s `derived` passes) is called before `run`.
 */
export interface Readable<T> {
  subscribe: (run: (value: T) => void, invalidate?: () => void) => () => void
}

/** What a store needs of a controller (the ui package's agent and pipeline controllers). */
export interface StoreController<S> {
  getSnapshot: () => S
  subscribe: (listener: () => void) => () => void
  dispose: () => void
}

type Listener<S> = {
  run: (value: S) => void
  invalidate?: (next: S) => void
  /** The last value this subscriber was given (so it never hears the same one twice). */
  seen?: S
}

/** `Object.is`, and arrays with the same items are the same. */
const same = (a: unknown, b: unknown): boolean =>
  Object.is(a, b) ||
  (Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === b.length &&
    a.every((item, i) => Object.is(item, b[i])))

/** A listener's throw must not keep the others from hearing of the change (as the controller). */
const safely = (fn: () => void): void => {
  try {
    fn()
  } catch (err) {
    queueMicrotask(() => {
      throw err
    })
  }
}

export interface ControllerStore<S, C> extends Readable<S> {
  /** A store of one part of the value: `run` only when `pick`'s result changes. */
  select: <T>(pick: (snapshot: S) => T) => Readable<T>
  /** Give the subscribers a new value (the same object: nothing). */
  set: (next: S) => void
  /** The live controller, if any. */
  live: () => C | undefined
  /** Now on the live controller, or on the next one made (in order). Nothing once destroyed. */
  later: (call: (made: C) => void) => void
  destroy: () => void
  readonly destroyed: boolean
}

/**
 * A store over controllers `make` makes. `idle` is the value without a controller (at the start,
 * and after the last subscriber left).
 */
export const controllerStore = <S, C extends StoreController<S>>(
  make: () => C,
  idle: () => S,
): ControllerStore<S, C> => {
  let controller: C | undefined
  let unlisten: (() => void) | undefined
  let destroyed = false
  let value: S = idle()
  const listeners = new Set<Listener<S>>()
  // Calls that change the view or the controller to come, made while there is none (between a
  // subscriber's arrival and the controller's making - an `onMount` runs there): they reach the
  // next controller, in order.
  const early: ((made: C) => void)[] = []

  const set = (next: S): void => {
    if (next === value) return
    value = next
    const now = [...listeners]
    for (const l of now) if (l.invalidate) safely(() => l.invalidate?.(next))
    for (const l of now) {
      // Gone meanwhile, or already given this value (a subscriber changed the store again).
      if (!listeners.has(l) || l.seen === value) continue
      l.seen = value
      const given = value
      safely(() => l.run(given))
    }
  }

  // ── the controller's life: made for the first subscriber, disposed after the last ──
  const start = (): void => {
    const made = make()
    controller = made
    unlisten = made.subscribe(() => set(made.getSnapshot()))
    for (const call of early.splice(0)) call(made)
    set(made.getSnapshot())
  }
  const teardown = (): void => {
    const made = controller
    if (!made) return
    unlisten?.()
    unlisten = undefined
    controller = undefined
    made.dispose()
  }
  // One reconcile a microtask after the subscribers changed: a leave and a return in the same
  // tick (a `{#key}` block, `get(store)`) keep the controller; a server render makes none.
  let ticket = 0
  const reconcile = (): void => {
    const mine = (ticket += 1)
    queueMicrotask(() => {
      if (mine !== ticket || destroyed) return
      if (listeners.size > 0 && !controller) start()
      else if (listeners.size === 0 && controller) {
        teardown()
        // Without a controller the store is what a new one starts from.
        value = idle()
      }
    })
  }

  const listen = (listener: Listener<S>): (() => void) => {
    if (destroyed) {
      listener.run(value)
      return () => {}
    }
    listeners.add(listener)
    listener.seen = value
    listener.run(value)
    if (listeners.size === 1 || !controller) reconcile()
    let on = true
    return () => {
      if (!on) return
      on = false
      listeners.delete(listener)
      if (listeners.size === 0) reconcile()
    }
  }

  const select = <T>(pick: (snapshot: S) => T): Readable<T> => ({
    subscribe: (run, invalidate) => {
      let last: T
      let has = false
      return listen({
        run: (snapshot) => {
          const next = pick(snapshot)
          if (has && same(next, last)) return
          has = true
          last = next
          run(next)
        },
        // `derived` counts an invalidate as a change to wait for: only when there will be one.
        ...(invalidate
          ? {
              invalidate: (next: S) => {
                if (!has || !same(pick(next), last)) invalidate()
              },
            }
          : {}),
      })
    },
  })

  return {
    subscribe: (run, invalidate) =>
      listen({ run, ...(invalidate ? { invalidate: () => invalidate() } : {}) }),
    select,
    set,
    live: () => controller,
    later: (call) => {
      if (destroyed) return
      if (controller) call(controller)
      else early.push(call)
    },
    destroy: () => {
      if (destroyed) return
      destroyed = true
      ticket += 1
      early.length = 0
      teardown()
      listeners.clear()
    },
    get destroyed() {
      return destroyed
    },
  }
}
