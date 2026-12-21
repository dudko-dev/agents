// What a commit tells the other tabs: on a BroadcastChannel, after the commit, never a value, never
// for a call that failed or wrote nothing - and never to the instance that wrote it.
import { expect, test } from './helpers.ts'

test('a commit is heard by another instance of the page and by another tab, once, as a notice', async ({
  app,
  tab,
}) => {
  const other = await tab()
  await other.evaluate(async () => {
    const s = await __lib.IndexedDbStorage.open('chan', { instanceId: 'tab-b' })
    const heard: unknown[] = []
    s.onRemoteNotice((n: unknown) => heard.push(n))
    // A raw listener sees the message itself, as another program would.
    const messages: unknown[] = []
    const ch = new BroadcastChannel('dudko-agent-store:chan')
    ch.onmessage = (e) => messages.push(e.data)
    Object.assign(globalThis, { __heard: heard, __messages: messages, __s: s })
  })
  const out = await app.evaluate(async () => {
    const a = await __lib.IndexedDbStorage.open('chan', { instanceId: 'tab-a' })
    const own: unknown[] = []
    const echoed: unknown[] = []
    a.onNotice((n: unknown) => own.push(n))
    a.onRemoteNotice((n: unknown) => echoed.push(n))
    await a.call('chats.put', { id: 'c', title: 'secret title', createdAt: 1, contentAt: 1 })
    await a.call('messages.put', {
      chatId: 'c',
      msgId: 'm',
      ord: 1,
      json: { id: 'm', role: 'user', content: 'secret text' },
      contentAt: 2,
    })
    await a.call('kv.put', { ns: 'settings', key: 'theme', json: 'dark' })
    await a.call('files.put', { ns: 'f', path: 'p/q', inline: 'AA==' })
    await __lib.t.sleep(300)
    return { own, echoed }
  })
  await other.waitForFunction(() => (globalThis as any).__heard.length >= 4)
  const heard = await other.evaluate(() => (globalThis as any).__heard)
  const messages = await other.evaluate(() => (globalThis as any).__messages)
  const expected = [
    { kind: 'chats', op: 'put', key: 'c' },
    { kind: 'chats', op: 'put', key: 'c' },
    { kind: 'kv', op: 'put', key: 'theme', namespace: 'settings' },
    { kind: 'files', op: 'put', key: 'p/q', namespace: 'f' },
  ]
  expect(out.own).toEqual(expected)
  expect(out.echoed, 'an instance never hears itself').toEqual([])
  expect(heard.map((h: any) => h.notice)).toEqual(expected)
  expect(heard.every((h: any) => h.from === 'tab-a')).toBe(true)
  // One message per commit, in the shape other code can rely on, and no value in it.
  expect(messages).toHaveLength(4)
  for (const m of messages) {
    expect(m.v).toBe(1)
    expect(m.from).toBe('tab-a')
    expect(Array.isArray(m.notices)).toBe(true)
  }
  expect(JSON.stringify(messages)).not.toMatch(/secret/)
})

test('a failed call and a call that wrote nothing tell nobody', async ({ app, tab }) => {
  const other = await tab()
  await other.evaluate(async () => {
    const ch = new BroadcastChannel('dudko-agent-store:quiet')
    const messages: unknown[] = []
    ch.onmessage = (e) => messages.push(e.data)
    Object.assign(globalThis, { __messages: messages })
  })
  await app.evaluate(async () => {
    const a = await __lib.IndexedDbStorage.open('quiet', { instanceId: 'q' })
    const t = __lib.t
    await t.attempt(() => a.call('chats.rename', { id: 'nothing', title: 'x' })) // not_found
    await t.attempt(() => a.call('chats.put', { id: '', title: 'x', createdAt: 1, contentAt: 1 })) // invalid
    await a.call('chats.delete', { id: 'nothing' }) // nothing to delete
    await a.call('chats.get', { id: 'nothing' }) // a read
    await a.call('kv.delete', { ns: 'n', key: 'k' })
    await t.sleep(400)
  })
  await other.evaluate(() => __lib.t.sleep(200))
  expect(await other.evaluate(() => (globalThis as any).__messages)).toEqual([])
})

test('a commit that wrote several rows tells of them in one message, in order', async ({
  app,
  tab,
}) => {
  const other = await tab()
  await other.evaluate(async () => {
    const ch = new BroadcastChannel('dudko-agent-store:one')
    const messages: unknown[] = []
    ch.onmessage = (e) => messages.push(e.data)
    Object.assign(globalThis, { __messages: messages })
  })
  await app.evaluate(async () => {
    const a = await __lib.IndexedDbStorage.open('one', { instanceId: 'o' })
    await a.call('session.append', { sessionId: 's', items: [1, 2, 3] })
    await a.call('runs.save', { runId: 'r', status: 'running', resumable: true, snapshot: {} })
    await a.call('skills.put', { id: 'k', json: {} })
    await a.call('lessons.put', { id: 'l', json: {} })
    await a.call('memory.put', { id: 'm', json: {} })
    await a.call('runs.delete', { runId: 'r' })
  })
  await other.waitForFunction(() => (globalThis as any).__messages.length >= 6)
  const messages = await other.evaluate(() => (globalThis as any).__messages)
  expect(messages.map((m: any) => m.notices)).toEqual([
    [{ kind: 'session', op: 'put', key: 's' }],
    [{ kind: 'runs', op: 'put', key: 'r' }],
    [{ kind: 'skills', op: 'put', key: 'k' }],
    [{ kind: 'lessons', op: 'put', key: 'l' }],
    [{ kind: 'memory', op: 'put', key: 'm' }],
    [{ kind: 'runs', op: 'delete', key: 'r' }],
  ])
})

test('an instance without a channel tells nobody and hears nobody; garbage on the channel is ignored', async ({
  app,
  tab,
}) => {
  const other = await tab()
  await other.evaluate(async () => {
    const s = await __lib.IndexedDbStorage.open('mute', { instanceId: 'listener' })
    const heard: unknown[] = []
    s.onRemoteNotice((n: unknown) => heard.push(n))
    Object.assign(globalThis, { __heard: heard })
  })
  await app.evaluate(async () => {
    const quiet = await __lib.IndexedDbStorage.open('mute', { broadcast: false, instanceId: 'q' })
    await quiet.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
    const ch = new BroadcastChannel('dudko-agent-store:mute')
    for (const junk of [
      null,
      'text',
      42,
      {},
      { v: 2, from: 'x', notices: [{ kind: 'chats', op: 'put' }] },
      { v: 1, from: 7, notices: [] },
      { v: 1, from: 'x', notices: 'no' },
      { v: 1, from: 'x', notices: [null, 5, { kind: 3 }, { kind: 'chats' }] },
      { v: 1, from: 'listener', notices: [{ kind: 'chats', op: 'put', key: 'mine' }] },
    ]) {
      ch.postMessage(junk)
    }
    // And one good one, which must still get through after the junk.
    ch.postMessage({
      v: 1,
      from: 'x',
      notices: [{ kind: 'kv', op: 'delete', key: 'k', namespace: 'n' }],
    })
    await __lib.t.sleep(300)
  })
  await other.waitForFunction(() => (globalThis as any).__heard.length >= 1)
  await other.evaluate(() => __lib.t.sleep(200))
  const heard = await other.evaluate(() => (globalThis as any).__heard)
  expect(heard).toEqual([
    { from: 'x', notice: { kind: 'kv', op: 'delete', key: 'k', namespace: 'n' } },
  ])
})
