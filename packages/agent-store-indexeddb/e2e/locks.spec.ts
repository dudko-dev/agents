// Web Locks as a function: one holder at a time across the tabs of an origin, released when the body
// ends or fails, and the answer comes only once the lock is back.
import { expect, test } from './helpers.ts'

test('two tabs never hold one lock together, and the second goes in when the first is done', async ({
  app,
  tab,
}) => {
  const other = await tab()
  const body = (name: string): string => `
    (async () => {
      const log = (globalThis.__log ??= [])
      await __lib.withWebLock('move', async () => {
        log.push({ at: 'in', time: Date.now(), name: '${name}' })
        await __lib.t.sleep(400)
        log.push({ at: 'out', time: Date.now(), name: '${name}' })
      })
      log.push({ at: 'done', time: Date.now(), name: '${name}' })
    })()`
  // Start both without waiting for either, so they race for it.
  const a = app.evaluate(body('a'))
  await app.waitForFunction(() => (globalThis as any).__log?.some((e: any) => e.at === 'in'))
  const b = other.evaluate(body('b'))
  await Promise.all([a, b])
  const logA = await app.evaluate(() => (globalThis as any).__log)
  const logB = await other.evaluate(() => (globalThis as any).__log)
  const at = (log: { at: string; time: number }[], what: string): number =>
    log.find((e) => e.at === what)!.time
  expect(logA.map((e: any) => e.at)).toEqual(['in', 'out', 'done'])
  expect(logB.map((e: any) => e.at)).toEqual(['in', 'out', 'done'])
  // B went in only after A's body ended, though it asked while A was inside.
  expect(at(logB, 'in')).toBeGreaterThanOrEqual(at(logA, 'out'))
  expect(at(logB, 'in') - at(logA, 'in')).toBeGreaterThanOrEqual(400)
})

test('the lock is held across tabs: a second holder of the same name sees it taken', async ({
  app,
  tab,
}) => {
  const other = await tab()
  await app.evaluate(() => {
    Object.assign(globalThis, {
      __release: undefined as undefined | (() => void),
      __held: __lib.withWebLock(
        'once',
        () =>
          new Promise<string>(
            (resolve) => ((globalThis as any).__release = () => resolve('first')),
          ),
      ),
    })
  })
  await app.waitForFunction(() => typeof (globalThis as any).__release === 'function')
  const whileHeld = await other.evaluate(async () => {
    const ran: string[] = []
    const answer = await __lib.withWebLock(
      'once',
      async () => {
        ran.push('ran')
        return 'second'
      },
      { ifAvailable: true },
    )
    const otherName = await __lib.withWebLock('other-name', async () => 'free', {
      ifAvailable: true,
    })
    return { answer, ran, otherName }
  })
  expect(whileHeld).toEqual({ answer: null, ran: [], otherName: 'free' })
  await app.evaluate(() => (globalThis as any).__release())
  expect(await app.evaluate(() => (globalThis as any).__held)).toBe('first')
  const after = await other.evaluate(() =>
    __lib.withWebLock('once', async () => 'second', { ifAvailable: true }),
  )
  expect(after).toBe('second')
})

test('a body that fails releases the lock and the failure comes out', async ({ app }) => {
  const out = await app.evaluate(async () => {
    const failed = await __lib.t.attempt(() =>
      __lib.withWebLock('boom', async () => {
        throw new Error('the body failed')
      }),
    )
    const next = await __lib.withWebLock('boom', async () => 'free again', { ifAvailable: true })
    return { failed, next }
  })
  expect(out.failed.error.message).toBe('the body failed')
  expect(out.next).toBe('free again')
})

test('shared holders go in together, and an exclusive one waits for them', async ({ app }) => {
  const out = await app.evaluate(async () => {
    const log: string[] = []
    const shared = (name: string) =>
      __lib.withWebLock(
        'rw',
        async () => {
          log.push(`${name} in`)
          await __lib.t.sleep(300)
          log.push(`${name} out`)
        },
        { shared: true },
      )
    const a = shared('a')
    const b = shared('b')
    await __lib.t.sleep(100)
    const exclusive = __lib.withWebLock('rw', async () => {
      log.push('x in')
      log.push('x out')
    })
    await Promise.all([a, b, exclusive])
    return log
  })
  // a and b are both in before either is out; x goes in after both are out.
  expect(out.indexOf('b in')).toBeLessThan(out.indexOf('a out'))
  expect(out.indexOf('x in')).toBeGreaterThan(out.indexOf('a out'))
  expect(out.indexOf('x in')).toBeGreaterThan(out.indexOf('b out'))
})

test('the answer is "done and released": the lock is free the moment the call returns', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const seen: (string | null)[] = []
    for (let i = 0; i < 20; i += 1) {
      await __lib.withWebLock('quick', async () => i)
      seen.push(await __lib.withWebLock('quick', async () => 'free', { ifAvailable: true }))
    }
    return seen
  })
  expect(out).toEqual(Array(20).fill('free'))
})

test('a context without Web Locks says so', async ({ app }) => {
  const out = await app.evaluate(async () => {
    const before = __lib.webLocksAvailable()
    const locks = Object.getOwnPropertyDescriptor(Navigator.prototype, 'locks')!
    Object.defineProperty(Navigator.prototype, 'locks', {
      get: () => undefined,
      configurable: true,
    })
    const without = __lib.webLocksAvailable()
    const refused = await __lib.t.attempt(() => __lib.withWebLock('x', async () => 1))
    Object.defineProperty(Navigator.prototype, 'locks', locks)
    return { before, without, refused }
  })
  expect(out.before).toBe(true)
  expect(out.without).toBe(false)
  expect(out.refused.error.message).toMatch(/not available/)
})
