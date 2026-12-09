// The app's addresses (src/routes.ts): a saved chat at /app/chat/<id>. A path comes from anyone
// (a link, a bookmark, a hand-typed address): only the exact shape of a chat's id (the React
// package's `newChatId()`) names a chat - everything else is `unknown`, nothing read. Where the
// host has no paths (the Chrome extension) the chat goes in the history state, never the address.
// Each guard here was mutation-checked (the PR lists them).
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { newChatId } from '@dudko.dev/agent-web-react'
import {
  MAX_CHAT_ID,
  MAX_PATH_CHARS,
  chatAddress,
  chatOfState,
  chatPath,
  isChatId,
  keepChat,
  parseAppPath,
} from '../src/routes.ts'

const ID = 'chat-mgx3k2a1-0a1b2c3d4e5f'
// The first version's ids: `Math.random().toString(36).slice(2, 8)` - six characters or fewer.
const OLD = 'chat-lz9q0b2-k3f9x'

describe('paths', () => {
  test('the shapes: the app, a chat', () => {
    assert.deepEqual(parseAppPath('/app/'), { kind: 'home' })
    assert.deepEqual(parseAppPath('/app'), { kind: 'home' })
    assert.deepEqual(parseAppPath('/app/index.html'), { kind: 'home' })
    assert.deepEqual(parseAppPath(`/app/chat/${ID}`), { kind: 'chat', id: ID })
    assert.deepEqual(parseAppPath(`/app/chat/${OLD}`), { kind: 'chat', id: OLD })
    assert.equal(chatPath(ID), `/app/chat/${ID}`)
    assert.equal(chatPath(undefined), '/app/')
    assert.deepEqual(parseAppPath(chatPath(ID)), { kind: 'chat', id: ID })
  })

  test("a chat's id as the chats' store makes it is a path (they are not UUIDs)", () => {
    for (let i = 0; i < 200; i++) {
      const id = newChatId()
      assert.equal(isChatId(id), true, id)
      assert.deepEqual(parseAppPath(chatPath(id)), { kind: 'chat', id })
    }
  })

  test('guard: only the exact shape of an id names a chat', () => {
    for (const bad of [
      '',
      'chat-',
      'chat--',
      'chat-abc',
      'chat-abc-',
      'chat--abc',
      'Chat-abc-def',
      'chat-ABC-def',
      'chat-abc-def-ghi',
      'chat-abc_def',
      `chat-${'a'.repeat(13)}-b`,
      `chat-a-${'b'.repeat(13)}`,
      'chat-abc-def ',
      ' chat-abc-def',
      'chat-abc-def\n',
      'chat-abc/def',
      '../chat-abc-def',
      'default',
      '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098',
      '<script>alert(1)</script>',
      'chat-abc-<img>',
      undefined,
      null,
      42,
      { id: ID },
    ] as unknown[])
      assert.equal(isChatId(bad), false, String(bad))
    assert.ok(ID.length <= MAX_CHAT_ID)
  })

  test('guard: hostile paths are unknown - traversal, encoded slashes, scripts, extra parts', () => {
    for (const path of [
      '/app/chat/',
      '/app/chat',
      `/app/chat/${ID}/`,
      `/app/chat/${ID}/x`,
      `/app/chat/${ID}%2F..`,
      `/app/chat/..%2F${ID}`,
      `/app/chat/../${ID}`,
      `/app/chat/%2e%2e`,
      `/app/chat/${ID.toUpperCase()}`,
      '/app/chat/%3Cscript%3E',
      '/app/chat/<script>alert(1)</script>',
      `/app/chats/${ID}`,
      `/app/Chat/${ID}`,
      `/app//chat/${ID}`,
      `/app/assets/${ID}`,
      '/app/foo',
      `/studio/chat/${ID}`,
      `/appx/chat/${ID}`,
      `//evil.example/app/chat/${ID}`,
      `/app/chat/${ID}${'x'.repeat(MAX_PATH_CHARS)}`,
    ])
      assert.deepEqual(parseAppPath(path), { kind: 'unknown' }, path)
    // A path is only built from an id that passes.
    assert.equal(chatPath('../x'), '/app/')
    assert.equal(chatPath('<b>'), '/app/')
  })

  test('another base (a preview under another path)', () => {
    assert.equal(chatPath(ID, '/x/'), `/x/chat/${ID}`)
    assert.deepEqual(parseAppPath(`/x/chat/${ID}`, '/x/'), { kind: 'chat', id: ID })
    assert.deepEqual(parseAppPath(`/app/chat/${ID}`, '/x/'), { kind: 'unknown' })
  })
})

describe('the history state (hosts without paths) and the screens over a chat', () => {
  test('chatOfState: a checked id, or nothing', () => {
    assert.equal(chatOfState({ screen: { name: 'home' }, depth: 0, chat: ID }), ID)
    assert.equal(chatOfState({ chat: '../x' }), undefined)
    assert.equal(chatOfState({ chat: 42 }), undefined)
    assert.equal(chatOfState(null), undefined)
    assert.equal(chatOfState('chat'), undefined)
  })

  test('keepChat: a screen opened over a chat keeps it in its entry - a checked id only', () => {
    const next = { screen: { name: 'settings' }, depth: 1 }
    assert.deepEqual(keepChat(next, { screen: { name: 'home' }, depth: 0, chat: ID }), {
      ...next,
      chat: ID,
    })
    assert.deepEqual(keepChat(next, { chat: '<x>' }), next)
    assert.deepEqual(keepChat(next, null), next)
  })

  /** A window with a history of its own, under Node. */
  const fakeWindow = (pathname: string) => {
    const entries: { state: unknown; url: string }[] = [{ state: null, url: pathname }]
    let at = 0
    const location = {
      get pathname() {
        return new URL(entries[at]!.url, 'https://agent.example').pathname
      },
      get href() {
        return new URL(entries[at]!.url, 'https://agent.example').href
      },
    }
    const history = {
      get state() {
        return entries[at]!.state
      },
      pushState(state: unknown, _t: string, url: string) {
        entries.splice(at + 1)
        entries.push({ state: structuredClone(state), url })
        at++
      },
      replaceState(state: unknown, _t: string, url: string) {
        entries[at] = { state: structuredClone(state), url }
      },
      back() {
        at = Math.max(0, at - 1)
      },
    }
    ;(globalThis as { window?: unknown }).window = { location, history }
    return { entries, history, location }
  }

  test("with paths: the path names the chat, a new chat is the app's own address", () => {
    const w = fakeWindow('/app/')
    const a = chatAddress(true)
    assert.deepEqual(a.read(), { kind: 'home' })
    a.write(ID, 'replace')
    assert.equal(w.location.pathname, `/app/chat/${ID}`)
    assert.deepEqual(a.read(), { kind: 'chat', id: ID })
    a.write(undefined, 'push')
    assert.equal(w.location.pathname, '/app/')
    assert.equal(w.entries.length, 2)
    w.history.back()
    assert.deepEqual(a.read(), { kind: 'chat', id: ID })
    // An id that does not pass never reaches the address.
    a.write('../evil', 'push')
    assert.equal(w.location.pathname, '/app/')
  })

  test('guard: without paths (the Chrome extension) the address never changes - the state carries the chat', () => {
    const w = fakeWindow('/app/index.html')
    const a = chatAddress(false, './')
    assert.deepEqual(a.read(), { kind: 'home' })
    a.write(ID, 'replace')
    assert.equal(w.location.pathname, '/app/index.html')
    assert.deepEqual(a.read(), { kind: 'chat', id: ID })
    a.write(OLD, 'push')
    assert.equal(w.location.pathname, '/app/index.html')
    assert.deepEqual(a.read(), { kind: 'chat', id: OLD })
    w.history.back()
    assert.deepEqual(a.read(), { kind: 'chat', id: ID }, 'Back goes to the chat before')
    // The screens' state (nav.ts) is kept beside it.
    w.history.replaceState({ screen: { name: 'home' }, depth: 0, chat: ID }, '', w.location.href)
    a.write(undefined, 'push')
    assert.deepEqual(w.history.state, { screen: { name: 'home' }, depth: 0 })
    assert.deepEqual(a.read(), { kind: 'home' })
    // A path that looks like a chat's is NOT read without paths.
    fakeWindow(`/app/chat/${ID}`)
    assert.deepEqual(chatAddress(false, './').read(), { kind: 'home' })
  })
})
