import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  chatFragment,
  chatIdOf,
  chatIdOfFragment,
  createChatBinding,
  isChatId,
  MAX_CHAT_ID,
  newChatId,
  type ChatBindingView,
  type ChatChangeCause,
} from '../dist/index.js'

// A saved chat bound to the host (`createChatBinding`): the host names a chat (a prop, an
// attribute, its address), the chat opens it when it is on this device and says so in words when
// it is not - nothing created -, and tells the host which saved chat is shown whenever that
// changes, with why. A value that is not a chat id is never read or kept.

const A = '0b7c1f62-3f0e-4c8a-9d4e-1a2b3c4d5e6f'
const B = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70'
const LEGACY = 'chat-lx3k2m1a-9f8e7d6c'
const FRESH = '2d9e3f84-5b2a-4eac-9f60-3c4d5e6f7081'
const FRESH2 = '3eaf4095-6c3b-4fbd-a071-4d5e6f708192'

/** A stand-in chat history: what is saved, what is open, `open` / `newChat` as the hook does. */
const fakeHistory = (saved: string[], current: string, opts: { slow?: boolean } = {}) => {
  const store = new Set(saved)
  const state = { current, loading: false }
  const reads: string[] = []
  let fresh = [FRESH2, '4fb05106-7d4c-40ce-b182-5e6f708192a3']
  const waiting: (() => void)[] = []
  const view = (): ChatBindingView => ({
    loading: state.loading,
    currentId: state.current,
    saved: (id) => store.has(id),
  })
  const changes: [string | undefined, ChatChangeCause][] = []
  const binding = createChatBinding({
    open: async (id) => {
      reads.push(id)
      const at = state.current
      if (opts.slow) await new Promise<void>((r) => waiting.push(r))
      if (!store.has(id)) return false
      // The hook's reads go one at a time: a chat opened after this one was asked for wins.
      if (state.current !== at) return true
      state.current = id
      binding.update(view())
      return true
    },
    newChat: () => {
      state.current = fresh.shift()!
      binding.update(view())
    },
    onChange: (id, change) => changes.push([id, change.cause]),
  })
  return {
    binding,
    store,
    state,
    reads,
    changes,
    view,
    push: () => binding.update(view()),
    release: () => waiting.shift()?.(),
    setFresh: (ids: string[]) => (fresh = ids),
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

test('the chat-id rule: a lower-case UUID or the legacy shape, exactly', () => {
  for (const id of [A, LEGACY, newChatId(), 'chat-a-b']) assert.equal(isChatId(id), true, id)
  for (const id of [
    A.toUpperCase(),
    `${A} `,
    ` ${A}`,
    `${A}/`,
    `../${A}`,
    `${A}#x`,
    '%30b7c1f62-3f0e-4c8a-9d4e-1a2b3c4d5e6f',
    'chat-',
    'chat--x',
    'chat-ABC-def',
    'chat-1234567890123-x',
    '<img src=x onerror=alert(1)>',
    'a'.repeat(MAX_CHAT_ID + 1),
    '',
    null,
    undefined,
    42,
    { id: A },
    [A],
  ])
    assert.equal(isChatId(id), false, String(id))
  assert.equal(chatIdOf(A), A)
  assert.equal(chatIdOf('nope'), undefined)
})

test('#chat=<id>: read and written, anything else names nothing', () => {
  assert.equal(chatIdOfFragment(`#chat=${A}`), A)
  assert.equal(chatIdOfFragment(`chat=${A}`), A)
  assert.equal(chatIdOfFragment(`#tab=1&chat=${LEGACY}`), LEGACY)
  for (const hash of [
    '',
    '#',
    '#chat=',
    `#chat=${A.toUpperCase()}`,
    `#chat=${A}%2F..`,
    '#chat=%3Cscript%3E',
    `#chats=${A}`,
    `#chat=${A}`.padEnd(600, 'x'),
    undefined,
    7,
  ])
    assert.equal(chatIdOfFragment(hash), undefined, String(hash))
  assert.equal(chatFragment(A), `#chat=${A}`)
  assert.equal(chatFragment(undefined), '')
  assert.equal(chatFragment('<b>'), '')
})

test('open by id: a saved chat named by the host is opened once the list is read', async () => {
  const h = fakeHistory([A, B], FRESH)
  h.state.loading = true
  h.push()
  h.binding.request(A)
  assert.deepEqual(h.binding.getSnapshot(), { notHere: false, opening: true })
  await tick()
  assert.deepEqual(h.reads, [], 'nothing is read before the list is')
  h.state.loading = false
  h.push()
  await tick()
  assert.deepEqual(h.reads, [A])
  assert.equal(h.state.current, A)
  assert.deepEqual(h.binding.getSnapshot(), { notHere: false, opening: false })
  // What the host asked for is shown: nothing to tell it.
  assert.deepEqual(h.changes, [])
  // A later request opens another chat; the same one again changes nothing.
  h.binding.request(B)
  await tick()
  h.binding.request(B)
  await tick()
  assert.deepEqual(h.reads, [A, B])
  assert.equal(h.state.current, B)
  assert.deepEqual(h.changes, [])
})

test('an absent id: said in words, nothing created, the host told what is shown', async () => {
  const h = fakeHistory([A], FRESH)
  h.push()
  const before = new Set(h.store)
  h.binding.request(B)
  await tick()
  assert.deepEqual(h.binding.getSnapshot(), { notHere: true, opening: false })
  assert.deepEqual([...h.store], [...before], 'nothing saved')
  assert.equal(h.state.current, FRESH, 'the new chat it was on stays')
  assert.deepEqual(h.changes, [[undefined, 'not-here']])
  // The host following that (its address cleared) changes nothing; the notice stays.
  h.binding.request(undefined)
  await tick()
  assert.equal(h.state.current, FRESH)
  assert.equal(h.binding.getSnapshot().notHere, true)
  h.binding.dismiss()
  assert.equal(h.binding.getSnapshot().notHere, false)
})

test('an absent id while a saved chat is open: that chat stays and is named back', async () => {
  const h = fakeHistory([A], FRESH)
  h.binding.request(A)
  h.push()
  await tick()
  h.binding.request(B)
  await tick()
  assert.equal(h.state.current, A)
  assert.equal(h.binding.getSnapshot().notHere, true)
  assert.deepEqual(h.changes, [[A, 'not-here']])
})

test('hostile ids are ignored: never read, never opened, nothing said', async () => {
  const h = fakeHistory([A], FRESH)
  h.push()
  for (const value of [
    '../../etc',
    A.toUpperCase(),
    `${A}\n`,
    '__proto__',
    'constructor',
    '<script>',
    'x'.repeat(5000),
    42,
    { toString: () => A },
    [A],
  ])
    h.binding.request(value)
  await tick()
  assert.deepEqual(h.reads, [])
  assert.deepEqual(h.binding.getSnapshot(), { notHere: false, opening: false })
  assert.deepEqual(h.changes, [])
  assert.equal(h.state.current, FRESH)
})

test('change events: a new chat, a pick, a delete, a first save, the latest at the start', async () => {
  const h = fakeHistory([A, B], FRESH)
  h.state.loading = true
  h.push()
  // The latest chat opened by itself when the list was read (no request).
  h.state.current = A
  h.state.loading = false
  h.push()
  assert.deepEqual(h.changes.at(-1), [A, 'latest'])
  // A pick in the list.
  h.binding.intend('pick', B)
  h.state.current = B
  h.push()
  assert.deepEqual(h.changes.at(-1), [B, 'pick'])
  // New chat: not saved yet.
  h.binding.intend('new')
  h.state.current = FRESH
  h.push()
  assert.deepEqual(h.changes.at(-1), [undefined, 'new'])
  // Its first save gives it its place.
  h.store.add(FRESH)
  h.push()
  assert.deepEqual(h.changes.at(-1), [FRESH, 'saved'])
  // Deleting another chat changes nothing shown; deleting the open one starts a new chat.
  const count = h.changes.length
  h.binding.intend('delete', A)
  h.store.delete(A)
  h.push()
  assert.equal(h.changes.length, count)
  h.binding.intend('delete', FRESH)
  h.store.delete(FRESH)
  h.state.current = FRESH2
  h.push()
  assert.deepEqual(h.changes.at(-1), [undefined, 'delete'])
  // Another tab deleting the open chat.
  h.binding.intend('pick', B)
  h.state.current = B
  h.push()
  h.store.delete(B)
  h.push()
  assert.deepEqual(h.changes.at(-1), [undefined, 'other'])
  // Nothing twice.
  const n = h.changes.length
  h.push()
  h.push()
  assert.equal(h.changes.length, n)
})

test('undefined after an id is a new chat; before any id it is the default', async () => {
  const h = fakeHistory([A], A)
  h.push()
  h.binding.request(undefined)
  assert.equal(h.state.current, A, 'no id named yet: the chat stays as it opened')
  h.binding.request(A)
  await tick()
  h.binding.request(undefined)
  assert.equal(h.state.current, FRESH2, 'the host named none: a new chat')
  // Only the chat it opened by itself was told; the host's own moves are not echoed back.
  assert.deepEqual(h.changes, [[A, 'latest']])
})

test('the person picks while a requested chat is still being read: the pick wins', async () => {
  const h = fakeHistory([A, B], FRESH, { slow: true })
  h.push()
  h.binding.request(A)
  await tick()
  h.binding.intend('pick', B)
  h.state.current = B
  h.push()
  h.release()
  await tick()
  assert.equal(h.state.current, B)
  assert.deepEqual(h.changes, [[B, 'pick']])
  assert.equal(h.binding.getSnapshot().opening, false)
})

test('a newer request wins over one still being read', async () => {
  const h = fakeHistory([A], FRESH, { slow: true })
  h.push()
  h.binding.request(B)
  await tick()
  h.binding.request(A)
  // B's read ends first (not here): stale, so nothing is said and A is still being opened.
  h.release()
  await tick()
  assert.deepEqual(h.binding.getSnapshot(), { notHere: false, opening: true })
  assert.deepEqual(h.changes, [])
  h.release()
  await tick()
  assert.equal(h.state.current, A)
  assert.deepEqual(h.binding.getSnapshot(), { notHere: false, opening: false })
  assert.deepEqual(h.changes, [])
})

test('the host names no chat while one is still being read: no second new chat', async () => {
  const h = fakeHistory([A], FRESH, { slow: true })
  h.push()
  h.binding.request(A)
  await tick()
  h.binding.request(undefined)
  assert.equal(h.state.current, FRESH, 'the new chat shown is kept')
  assert.equal(h.binding.getSnapshot().opening, false)
})

test('a person move ends the notice; subscribe tells of changes; dispose stops everything', async () => {
  const h = fakeHistory([A], FRESH)
  h.push()
  let calls = 0
  const off = h.binding.subscribe(() => (calls += 1))
  h.binding.request(B)
  await tick()
  assert.equal(h.binding.getSnapshot().notHere, true)
  assert.ok(calls >= 1)
  h.binding.intend('new')
  assert.equal(h.binding.getSnapshot().notHere, false)
  off()
  const seen = calls
  h.binding.request(A)
  await tick()
  assert.equal(calls, seen)
  h.binding.dispose()
  h.binding.request(B)
  h.state.current = FRESH2
  h.push()
  await tick()
  assert.deepEqual(h.reads.at(-1), A)
  assert.equal(h.changes.filter(([, c]) => c === 'other').length, 0)
})

test('a chat found is not told of before the history shows it (its next state)', async () => {
  const changes: [string | undefined, ChatChangeCause][] = []
  const saved = new Set([A])
  const at = (current: string): ChatBindingView => ({
    loading: false,
    currentId: current,
    saved: (id) => saved.has(id),
  })
  const binding = createChatBinding({
    // As the React hook: the record is handed to the agent; the render that shows it comes later.
    open: async () => true,
    newChat: () => {},
    onChange: (id, change) => changes.push([id, change.cause]),
  })
  binding.update(at(FRESH))
  binding.request(A)
  await tick()
  binding.update(at(FRESH))
  assert.deepEqual(changes, [], 'the view of before is no change')
  binding.update(at(A))
  assert.deepEqual(changes, [])
  // From then on, changes are told again.
  binding.intend('new')
  binding.update(at(FRESH2))
  assert.deepEqual(changes, [[undefined, 'new']])
})

test('a chat the store no longer has is "not on this device", though the list still shows it', async () => {
  const binding = createChatBinding({ open: async () => 'missing', newChat: () => {} })
  binding.update({ loading: false, currentId: FRESH, saved: (id) => id === A })
  binding.request(A)
  await tick()
  assert.deepEqual(binding.getSnapshot(), { notHere: true, opening: false })
})

// `ChatSaver.open` resolves `false` also when a newer request passed it over (a chat of the list
// opened, a new chat) - the chat asked for is here all the same.
for (const lands of ['before', 'after'] as const) {
  test(`a request passed over is not "not on this device" (the newer one lands ${lands})`, async () => {
    const changes: [string | undefined, ChatChangeCause][] = []
    const saved = new Set([A, B])
    const at = (current: string): ChatBindingView => ({
      loading: false,
      currentId: current,
      saved: (id) => saved.has(id),
    })
    let answer = (_: boolean) => {}
    const binding = createChatBinding({
      open: () => new Promise<boolean>((resolve) => (answer = resolve)),
      newChat: () => {},
      onChange: (id, change) => changes.push([id, change.cause]),
    })
    binding.update(at(FRESH))
    binding.request(A)
    // Somebody else's request (no `intend`): chat B is opened, and A's read is passed over.
    if (lands === 'before') binding.update(at(B))
    answer(false)
    await tick()
    assert.deepEqual(binding.getSnapshot(), { notHere: false, opening: false })
    assert.deepEqual(changes, lands === 'before' ? [[B, 'other']] : [], 'nothing of its own')
    if (lands === 'after') binding.update(at(B))
    assert.deepEqual(changes, [[B, 'other']])
  })
}
