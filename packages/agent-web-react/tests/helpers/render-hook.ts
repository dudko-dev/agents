// A hook under `node --test`, with React's work done only when the test says so.
//
// React schedules its work through the `scheduler` package. This file puts the scheduler's own
// mock build (`scheduler/unstable_mock`, shipped in the same package React DOM already depends on
// - no dependency added) in its place, so nothing React does runs by itself: `commit()` renders
// and commits an update and STOPS before the effects (`useEffect` runs after paint - the mock
// stops at React's paint request), `flush()` runs everything pending, effects included. Between
// the two, a test can put an event exactly where a browser could: in the frame between a render
// and its effects.
//
// IMPORT THIS FILE FIRST - before anything that loads `react-dom/client` (the package's `dist`
// does not; it loads `react-dom` for portals, which does not take the scheduler). The mock is put
// in `require.cache` for the very path `react-dom` resolves `scheduler` to.
//
// No DOM: the hook is rendered into a stand-in container by a component that renders nothing, so
// React never makes a node. A test of a component that renders markup wants a real DOM instead.
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const fromReactDom = createRequire(require.resolve('react-dom/package.json'))
const mockPath = fromReactDom.resolve('scheduler/unstable_mock')
const Scheduler = fromReactDom(mockPath) as {
  unstable_flushAllWithoutAsserting: () => boolean
  unstable_flushUntilNextPaint: () => void
  unstable_hasPendingWork: () => boolean
}
require.cache[fromReactDom.resolve('scheduler')] = require.cache[mockPath]

// What React DOM reads of the browser outside of any node it makes: `window.event` (an update's
// priority) and the active element around a commit. Anything else on `window` IS `globalThis`, so
// a library that installs itself on `window` when it sees one (`fake-indexeddb/auto`) still
// installs globally, whichever is imported first.
const g = globalThis as Record<string | symbol, unknown>
g.window ??= new Proxy({ event: undefined } as Record<string | symbol, unknown>, {
  get: (own, key) => (key in own ? own[key] : g[key]),
  set: (_own, key, value) => ((g[key] = value), true),
  has: (own, key) => key in own || key in g,
  defineProperty: (_own, key, descriptor) => (Object.defineProperty(g, key, descriptor), true),
})
g.IS_REACT_ACT_ENVIRONMENT = false

type React = typeof import('react')
type Root = { render: (node: unknown) => void; unmount: () => void }
const React = require('react') as React
const { createRoot } = require('react-dom/client') as {
  createRoot: (container: unknown, options?: { onUncaughtError?: (e: unknown) => void }) => Root
}

const container = (): unknown => {
  const doc: Record<string, unknown> = {
    addEventListener() {},
    removeEventListener() {},
    activeElement: null,
    body: null,
  }
  doc.defaultView = { document: doc, HTMLIFrameElement: class {} }
  return {
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: doc,
    textContent: '',
    addEventListener() {},
    removeEventListener() {},
  }
}

/** One turn of the event loop: promises, IndexedDB (fake-indexeddb) and channels get to run. */
export const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export interface RenderedHook<P, R> {
  /** What the hook returned at the last render. */
  readonly result: { readonly current: R }
  /**
   * Render with new props (or what is already scheduled, without) and commit - the effects of
   * that render NOT run yet.
   */
  commit: (props?: P) => Promise<void>
  /** Run all of React's pending work: renders, commits and effects. */
  flush: () => Promise<void>
  /**
   * Flush, let promises and I/O run, and again - until `check()` holds (default: until nothing is
   * pending). Fails after `ms` of real time (a loaded machine is slow, never stuck).
   */
  settle: (check?: () => boolean, what?: string, ms?: number) => Promise<void>
  /** Let promises and I/O run WITHOUT doing any of React's work - until `check()` holds. */
  until: (check: () => boolean, what: string, ms?: number) => Promise<void>
  unmount: () => Promise<void>
}

export interface RenderHookOptions {
  /** Runs around every piece of React's work (e.g. naming the tab the hook lives in). */
  within?: <T>(fn: () => T) => T
  /**
   * Render under `<StrictMode>`: in development React mounts the component, unmounts it and
   * mounts it again (every effect run, cleaned up and run again) - what a host's dev build does.
   */
  strict?: boolean
}

/**
 * Render `hook` in a component of its own. Nothing runs until the test commits or flushes: the
 * first render too (`await flush()` or `settle()` after this).
 */
export const renderHook = <P, R>(
  hook: (props: P) => R,
  initialProps: P,
  options: RenderHookOptions = {},
): RenderedHook<P, R> => {
  const within = options.within ?? (<T>(fn: () => T) => fn())
  const result = { current: undefined as R }
  const errors: unknown[] = []
  let props = initialProps
  const Host = (p: { props: P }) => {
    result.current = hook(p.props)
    return null
  }
  const root = within(() => createRoot(container(), { onUncaughtError: (e) => errors.push(e) }))
  const throwIfFailed = () => {
    if (errors.length) throw errors.shift()
  }
  const render = () =>
    within(() => {
      const host = React.createElement(Host, { props })
      root.render(options.strict ? React.createElement(React.StrictMode, null, host) : host)
    })
  // React hands an update to the scheduler from a microtask: let it, then do the work.
  const flush = async () => {
    await Promise.resolve()
    within(() => Scheduler.unstable_flushAllWithoutAsserting())
    throwIfFailed()
  }
  const until = async (check: () => boolean, what: string, ms = 30_000) => {
    const end = Date.now() + ms
    while (!check()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
      await turn()
    }
  }
  render()
  return {
    result,
    commit: async (next?: P) => {
      if (next !== undefined) {
        props = next
        render()
      }
      await Promise.resolve()
      within(() => Scheduler.unstable_flushUntilNextPaint())
      throwIfFailed()
    },
    flush,
    settle: async (check, what = 'the hook to settle', ms = 30_000) => {
      const end = Date.now() + ms
      for (;;) {
        await flush()
        await turn()
        await flush()
        if (check ? check() : !Scheduler.unstable_hasPendingWork()) return
        if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
      }
    },
    until,
    unmount: async () => {
      within(() => root.unmount())
      await flush()
    },
  }
}
