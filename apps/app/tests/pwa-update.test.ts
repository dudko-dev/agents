// How an open page comes to a new version: when it looks, when it takes what it found, what the
// service worker answers on a network that does not, and what a reload must not lose - against
// stand-ins of the browser's parts. The same against real workers: e2e/update.spec.ts.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { captureOAuthReturn, signInFinished } from '../src/mcp/oauth-return.ts'
import { createUpdates, TAKE_OVER_MS } from '../src/pwa/register.ts'
import { networkOrKept } from '../src/pwa/sw-core.ts'
import {
  IDLE_LOOK_MS,
  LOOK_EVERY_MS,
  LOOK_MIN_MS,
  lookForUpdates,
  takeWhenIdle,
} from '../src/pwa/update-policy.ts'
import { followTyping, mayReload } from '../src/state/reload-safety.ts'

/** A page that can be hidden, gone offline and back, with a clock and one interval of its own. */
const openPage = () => {
  const on: Record<string, () => void> = {}
  const at = { now: 1_000_000, fails: false, looks: 0, every: 0 }
  let tick = () => {}
  const doc = {
    visibilityState: 'visible',
    addEventListener: (type: string, l: () => void) => (on[type] = l),
  }
  lookForUpdates(
    () => {
      at.looks++
      return at.fails ? Promise.reject(new Error('offline')) : Promise.resolve()
    },
    {
      doc,
      win: { addEventListener: (type, l) => (on[type] = l) },
      now: () => at.now,
      every: (act, ms) => ((tick = act), (at.every = ms)),
    },
  )
  return {
    at,
    doc,
    pass: (ms: number) => (at.now += ms),
    tick: () => tick(),
    back: () => on.visibilitychange!(),
    online: () => on.online!(),
  }
}

describe('when an open page looks for a new version', () => {
  test('every half hour while it is shown, never while it is hidden', () => {
    const page = openPage()
    assert.equal(page.at.every, LOOK_EVERY_MS)
    assert.equal(LOOK_EVERY_MS, 30 * 60_000)
    page.pass(LOOK_EVERY_MS)
    page.tick()
    assert.equal(page.at.looks, 1)
    page.doc.visibilityState = 'hidden'
    page.pass(LOOK_EVERY_MS)
    page.tick()
    page.online()
    page.back()
    assert.equal(page.at.looks, 1)
  })

  test('on coming back and as the network comes back, not more often than once a minute', () => {
    const page = openPage()
    page.back()
    assert.equal(page.at.looks, 1)
    page.pass(LOOK_MIN_MS - 1)
    page.back()
    page.online()
    assert.equal(page.at.looks, 1)
    page.pass(1)
    page.online()
    assert.equal(page.at.looks, 2)
    // A clock set back does not stop the looking.
    page.pass(-10 * LOOK_MIN_MS)
    page.back()
    assert.equal(page.at.looks, 3)
  })

  test('a look that failed does not count against the next', async () => {
    const page = openPage()
    page.at.fails = true
    page.back()
    await new Promise((resolve) => setImmediate(resolve))
    page.at.fails = false
    page.online()
    assert.equal(page.at.looks, 2)
  })
})

describe('taking a version that waits', () => {
  test('at once when idle; else again and again until what held it is gone', () => {
    let tick = () => {}
    let stopped = false
    let busy = true
    const held: boolean[] = []
    let taken = 0
    const stop = takeWhenIdle(
      () => busy,
      (now) => held.push(now),
      () => taken++,
      {
        every: (act, ms) => {
          assert.equal(ms, IDLE_LOOK_MS)
          return (tick = act)
        },
        stop: () => (stopped = true),
      },
    )
    tick()
    assert.deepEqual([taken, held], [0, [true, true]])
    busy = false
    tick()
    assert.deepEqual([taken, held.at(-1)], [1, false])
    stop()
    assert.equal(stopped, true)
  })
})

/** A service worker as the page holds it. */
const worker = (state: string) => {
  const listeners: (() => void)[] = []
  const got: unknown[] = []
  return {
    state,
    got,
    addEventListener: (_: string, l: () => void) => listeners.push(l),
    postMessage: (message: unknown) => got.push(message),
    becomes(next: string) {
      this.state = next
      for (const l of listeners) l()
    },
  }
}
type Worker = ReturnType<typeof worker>

/** A page, its registration and the browser's container, with timers run by hand. */
const browser = ({ controlled = true } = {}) => {
  const active = worker('activated')
  const found: (() => void)[] = []
  const changed: (() => void)[] = []
  const reg = {
    active: (controlled ? active : null) as Worker | null,
    installing: null as Worker | null,
    waiting: null as Worker | null,
    addEventListener: (_: string, l: () => void) => found.push(l),
  }
  const container = {
    controller: (controlled ? active : null) as Worker | null,
    addEventListener: (_: string, l: () => void) => changed.push(l),
  }
  const at = { reloads: 0, turn: true }
  const timers = new Map<number, () => void>()
  let next = 0
  const updates = createUpdates({
    reload: () => at.reloads++,
    later: (act, ms) => {
      assert.equal(ms, TAKE_OVER_MS)
      timers.set(++next, act)
      return next
    },
    cancel: (timer) => void timers.delete(timer as number),
    turn: () => at.turn,
  })
  updates.follow(container as unknown as ServiceWorkerContainer)
  return {
    updates,
    reg,
    container,
    at,
    timers,
    register: () => updates.registered(reg as unknown as ServiceWorkerRegistration),
    /** A deployment's worker found: installing. */
    deploy() {
      const found_ = worker('installing')
      reg.installing = found_
      for (const l of found) l()
      return found_
    },
    /** It is installed: it waits, and one that waited before it is redundant. */
    installed(w: Worker) {
      const before = reg.waiting
      reg.installing = null
      reg.waiting = w
      w.becomes('installed')
      before?.becomes('redundant')
    },
    /** A worker takes over, as after its `skip-waiting`. */
    takesOver(w: Worker) {
      if (reg.waiting === w) reg.waiting = null
      reg.active = w
      container.controller = w
      for (const l of changed) l()
      w.becomes('activated')
    },
    timeOut() {
      const due = [...timers.values()]
      timers.clear()
      for (const act of due) act()
    },
  }
}

const idle = () => false
const skip = { type: 'skip-waiting' }

describe('the page and its new worker', () => {
  test('a version found before the page listened for it is watched all the same', () => {
    const page = browser()
    const next = worker('installing')
    page.reg.installing = next
    page.register()
    let told = 0
    page.updates.subscribe(() => told++)
    assert.equal(page.updates.ready(), false)
    page.installed(next)
    assert.ok(told > 0)
    assert.equal(page.updates.ready(), true)
  })

  test('a first install is no update', () => {
    const page = browser({ controlled: false })
    const first = worker('installing')
    page.reg.installing = first
    page.register()
    page.installed(first)
    assert.equal(page.updates.ready(), false)
    page.takesOver(first)
    assert.equal(page.updates.ready(), false)
    assert.equal(page.at.reloads, 0)
  })

  test('taken when idle: asked to take over, and the page loaded once it has', () => {
    const page = browser()
    page.register()
    const next = page.deploy()
    page.installed(next)
    page.updates.apply(idle)
    page.updates.apply(idle)
    assert.deepEqual(next.got, [skip])
    assert.equal(page.at.reloads, 0)
    page.takesOver(next)
    assert.equal(page.at.reloads, 1)
    assert.equal(page.timers.size, 0)
  })

  test('a second deployment while the first waits: the live worker is the one asked', () => {
    const page = browser()
    page.register()
    const b = page.deploy()
    page.installed(b)
    const c = page.deploy()
    page.installed(c)
    assert.equal(b.state, 'redundant')
    page.updates.apply()
    assert.deepEqual([b.got, c.got], [[], [skip]])
  })

  test('...also when it arrives after the first was asked', () => {
    const page = browser()
    page.register()
    const b = page.deploy()
    page.installed(b)
    page.updates.apply()
    const c = page.deploy()
    page.installed(c)
    assert.deepEqual([b.got, c.got], [[skip], [skip]])
  })

  test('"Reload" ends in a reload even when the new worker never takes over', () => {
    const page = browser()
    page.register()
    page.installed(page.deploy())
    page.at.turn = false
    page.updates.apply()
    page.timeOut()
    assert.equal(page.at.reloads, 1)
  })

  test('nobody pressed: loaded again without the worker once in a while, never round and round', () => {
    const page = browser()
    page.register()
    page.installed(page.deploy())
    page.updates.apply(idle)
    page.at.turn = false
    page.timeOut()
    assert.equal(page.at.reloads, 0)
    page.at.turn = true
    page.updates.apply(idle)
    page.timeOut()
    assert.equal(page.at.reloads, 1)
  })

  test('something typed while the worker takes over: not loaded, offered instead', () => {
    const page = browser()
    page.register()
    const next = page.deploy()
    page.installed(next)
    let typed = false
    page.updates.apply(() => typed)
    typed = true
    page.takesOver(next)
    assert.equal(page.at.reloads, 0)
    assert.equal(page.updates.ready(), true)
    page.updates.apply()
    assert.equal(page.at.reloads, 1)
  })

  test('another tab let the new worker take over: this page is behind, and "Reload" loads it', () => {
    const page = browser()
    page.register()
    const next = page.deploy()
    page.installed(next)
    // Activating, and this page not claimed yet: still something to take.
    page.reg.waiting = null
    page.reg.active = next
    next.becomes('activating')
    assert.equal(page.updates.ready(), true)
    page.takesOver(next)
    assert.equal(page.at.reloads, 0)
    assert.equal(page.updates.ready(), true)
    page.updates.apply(() => true)
    assert.equal(page.at.reloads, 0)
    page.updates.apply()
    assert.equal(page.at.reloads, 1)
  })

  test('a page loaded past its worker (a hard reload) is told too', () => {
    const page = browser()
    page.container.controller = null
    page.updates.follow(page.container as unknown as ServiceWorkerContainer)
    page.register()
    const next = page.deploy()
    page.installed(next)
    page.takesOver(next)
    assert.equal(page.updates.ready(), true)
  })
})

/** A network that answers, or fails, when the test says. */
const network = () => {
  let answer!: (r: Answer) => void
  let fail!: (e: Error) => void
  const promise = new Promise<Answer>((resolve, reject) => ((answer = resolve), (fail = reject)))
  return { promise, answer, fail }
}
type Answer = { name: string; body?: { cancel(): Promise<unknown> } }
const kept = async (): Promise<Answer | undefined> => ({ name: 'installed' })
const nothing = async (): Promise<Answer | undefined> => undefined

describe('a network that does not answer', () => {
  test('an answer in time is the answer', async () => {
    const net = network()
    const got = networkOrKept(net.promise, kept, 1000)
    net.answer({ name: 'network' })
    assert.equal((await got).name, 'network')
  })

  test('too late: the installed copy, and what comes after is dropped', async () => {
    const net = network()
    const got = await networkOrKept(net.promise, kept, 5)
    assert.equal(got.name, 'installed')
    let cancelled = false
    net.answer({ name: 'late', body: { cancel: async () => void (cancelled = true) } })
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(cancelled, true)
    // A late failure is nobody's either.
    const other = network()
    await networkOrKept(other.promise, kept, 5)
    other.fail(new Error('reset'))
  })

  test('with no copy the network is waited for', async () => {
    const net = network()
    const got = networkOrKept(net.promise, nothing, 5)
    setTimeout(() => net.answer({ name: 'network' }), 30)
    assert.equal((await got).name, 'network')
  })

  test('offline: the copy at once, or the failure as it is', async () => {
    const down = () => Promise.reject<Answer>(new Error('offline'))
    assert.equal((await networkOrKept(down(), kept, 60_000)).name, 'installed')
    await assert.rejects(networkOrKept(down(), nothing, 60_000), /offline/)
  })
})

/** A field on the page, and the events a person's typing in it raises. */
const typing = () => {
  const on: Record<string, (e: Event) => void> = {}
  followTyping({
    addEventListener: (type: string, l: unknown) => (on[type] = l as (e: Event) => void),
  })
  const field = (value = '', kind = 'text') => {
    const el = {
      value,
      isConnected: true,
      dataset: {} as { saved?: string },
      matches: (selector: string) => selector.includes(`input[type=${kind}]`),
    }
    return {
      el,
      type(next: string) {
        on.beforeinput!({ target: el } as unknown as Event)
        el.value = next
        on.input!({ target: el } as unknown as Event)
      },
    }
  }
  return { field }
}
/** Nothing marked, no text area or password, the focus elsewhere. */
const bare = {
  querySelector: () => null,
  querySelectorAll: () => [],
  activeElement: null,
} as unknown as Document

describe('what was typed is not lost to a reload', () => {
  test('a field the person changed holds the page until it is as it was, or gone', () => {
    const { field } = typing()
    const address = field('https://old.example')
    assert.equal(mayReload(bare), true)
    address.type('https://new.example')
    assert.equal(mayReload(bare), false)
    address.type('https://old.example')
    assert.equal(mayReload(bare), true)
    address.type('')
    assert.equal(mayReload(bare), false)
    address.el.isConnected = false
    assert.equal(mayReload(bare), true)
  })

  test('a field that saves in place holds it until what it holds is saved', () => {
    const { field } = typing()
    const budget = field('', 'number')
    budget.type('400')
    assert.equal(mayReload(bare), false)
    budget.el.dataset.saved = '400'
    assert.equal(mayReload(bare), true)
    budget.type('500')
    assert.equal(mayReload(bare), false)
    budget.el.isConnected = false
  })

  test('a search is asked for, not saved', () => {
    const { field } = typing()
    field('', 'search').type('a chat')
    assert.equal(mayReload(bare), true)
  })

  test('a sign-in that just came back holds it until its code is used', () => {
    const stand = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true })
    stand('window', {
      location: { href: 'https://app.test/app/?code=placeholder&state=placeholder' },
      history: { state: null, replaceState: () => {} },
    })
    stand('localStorage', {
      getItem: () => JSON.stringify({ id: 'server', at: Date.now() }),
      removeItem: () => {},
    })
    assert.equal(mayReload(bare), true)
    assert.equal(captureOAuthReturn(), true)
    assert.equal(mayReload(bare), false)
    signInFinished()
    assert.equal(mayReload(bare), true)
  })
})
