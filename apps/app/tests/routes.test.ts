// The app's addresses (src/routes.ts): a saved chat at /app/chat/<id>. A path comes from anyone
// (a link, a bookmark, a hand-typed address): only the exact shape of a chat's id - a lower-case
// UUID (the React package's `newChatId()`), or the `chat-<time>-<random>` of the chats saved
// before it - names a chat - everything else is `unknown`, nothing read. Where the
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

// A new chat's id: a UUID in lower case (`crypto.randomUUID()`).
const ID = '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098'
// The ids of chats saved before (still opened by their addresses): `chat-<time36>-<random36>`.
const LEGACY = 'chat-mgx3k2a1-0a1b2c3d4e5f'
// The first version's ids: `Math.random().toString(36).slice(2, 8)` - six characters or fewer.
const OLD = 'chat-lz9q0b2-k3f9x'

describe('paths', () => {
  test('the shapes: the app, a chat', () => {
    assert.deepEqual(parseAppPath('/app/'), { kind: 'home' })
    assert.deepEqual(parseAppPath('/app'), { kind: 'home' })
    assert.deepEqual(parseAppPath('/app/index.html'), { kind: 'home' })
    assert.deepEqual(parseAppPath(`/app/chat/${ID}`), { kind: 'chat', id: ID })
    assert.deepEqual(parseAppPath(`/app/chat/${LEGACY}`), { kind: 'chat', id: LEGACY })
    assert.deepEqual(parseAppPath(`/app/chat/${OLD}`), { kind: 'chat', id: OLD })
    assert.equal(chatPath(ID), `/app/chat/${ID}`)
    assert.equal(chatPath(LEGACY), `/app/chat/${LEGACY}`)
    assert.equal(chatPath(undefined), '/app/')
    assert.deepEqual(parseAppPath(chatPath(ID)), { kind: 'chat', id: ID })
  })

  test('the address of the conversation by voice, and only it', () => {
    assert.deepEqual(parseAppPath('/app/voice'), { kind: 'voice' })
    for (const path of ['/app/voice/', '/app/voice/x', '/app/voices', '/app/Voice', '/voice'])
      assert.deepEqual(parseAppPath(path), { kind: 'unknown' }, path)
    assert.deepEqual(parseAppPath('/x/voice', '/x/'), { kind: 'voice' })
  })

  test("a new chat's id as the chats' store makes it is a path - a lower-case UUID", () => {
    for (let i = 0; i < 200; i++) {
      const id = newChatId()
      assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      assert.equal(isChatId(id), true, id)
      assert.deepEqual(parseAppPath(chatPath(id)), { kind: 'chat', id })
      assert.equal(chatPath(id), `/app/chat/${id}`)
    }
  })

  test('both shapes are ids, and only these: a UUID (any version digit) and a legacy id', () => {
    for (const good of [
      ID,
      LEGACY,
      OLD,
      '00000000-0000-0000-0000-000000000000',
      'ffffffff-ffff-ffff-ffff-ffffffffffff',
      '0189f7e2-3c4d-7a1b-9c2d-4e5f6a7b8c9d', // a version 7 UUID
      `chat-${'z'.repeat(12)}-${'0'.repeat(12)}`,
      'chat-a-b',
    ])
      assert.equal(isChatId(good), true, good)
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
      // Not a lower-case UUID: capitals, braces, a URN, no dashes, dashes moved, a part too long
      // or too short, a letter past f, white space, an encoded dash, two of them.
      '3F2C1B0A-9E8D-4C7B-A6F5-E4D3C2B1A098',
      '3f2c1b0a-9e8d-4c7b-a6f5-E4D3C2B1A098',
      '{3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098}',
      'urn:uuid:3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098',
      '3f2c1b0a9e8d4c7ba6f5e4d3c2b1a098',
      '3f2c1b0a9-e8d-4c7b-a6f5-e4d3c2b1a098',
      '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a0981',
      '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a09',
      '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a09g',
      'g3f2c1b0-9e8d-4c7b-a6f5-e4d3c2b1a098',
      ' 3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098',
      '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098\n',
      '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098 ',
      '3f2c1b0a%2D9e8d-4c7b-a6f5-e4d3c2b1a098',
      '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098-3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098',
      'chat-3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098',
      '../3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098',
      '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098/..',
      '３f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098',
      '3f2c1b0a\u20109e8d-4c7b-a6f5-e4d3c2b1a098',
      '<script>alert(1)</script>',
      'chat-abc-<img>',
      undefined,
      null,
      42,
      { id: ID },
    ] as unknown[])
      assert.equal(isChatId(bad), false, String(bad))
    assert.ok(ID.length <= MAX_CHAT_ID && LEGACY.length <= MAX_CHAT_ID)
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
      `/app/chat/${LEGACY.toUpperCase()}`,
      `/app/chat/${ID}/`,
      `/app/chat/${ID}%00`,
      `/app/chat/%7B${ID}%7D`,
      `/app/chat/urn:uuid:${ID}`,
      `/app/chat/${ID.replace(/-/g, '%2D')}`,
      `/app/chat/${ID.replace(/-/g, '')}`,
      `/app/chat/${ID};x`,
      `/app/chat/${ID}?x`,
      `/app/chat/${LEGACY}/${ID}`,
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
