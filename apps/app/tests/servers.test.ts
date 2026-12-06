import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { checkKeys } from '../src/backup/read.ts'
import { ModelsSchema } from '../src/backup/format.ts'
import { handleOf } from '../src/agent/helpers.ts'
import { listLocal } from '../src/providers/list/local.ts'
import {
  FORBIDDEN_HEADERS,
  guardedFetch,
  headerNameAllowed,
  imageFetch,
  localAuthHeaders,
  localHeadersOf,
  mergeServerEdit,
  serverFormOf,
} from '../src/providers/local.ts'
import { checkLocalUrl } from '../src/providers/local-url.ts'
import { PROVIDERS, orderProviders, providerRows } from '../src/providers/registry.ts'
import {
  MAX_SERVERS,
  parseServers,
  serverName,
  setServerKindName,
  setServers,
} from '../src/providers/servers.ts'
import { isProviderId, isServerProvider, kindOf } from '../src/providers/types.ts'
import { toUserError } from '../src/providers/user-error.ts'
import { parseSettings } from '../src/state/settings.ts'
import { MAIN, VOICE, adoptLegacyServers, splitLegacyServer } from '../src/state/servers-migrate.ts'
import { ownVoiceServer, voicesOn } from '../src/voice-clone/own.ts'
import type { Listing } from '../src/providers/types.ts'

/**
 * Several of the person's own servers ("Your server (OpenAI-compatible)"), each `local:<id>`: the
 * registry, the move of the one "Local server" of an older install, and the guards - a key or an
 * extra header never goes to another server's address, each request only to its own checked base,
 * a picture's URL only from that server, the address rules unchanged.
 */

const A = 'local:alpha' as const
const B = 'local:beta' as const
const BASE_A = 'http://localhost:11434/v1'
const BASE_B = 'https://gpu.example.org/v1'
const KEY_A = 'sk-key-of-server-a'
const KEY_B = 'sk-key-of-server-b'
const SECRET_HEADER = 'access-secret-of-a'

/** A fetch that records every request (its URL and headers) and answers with `answer`. */
const recorder = (answer: (url: string) => Response = () => Response.json({ data: [] })) => {
  const calls: { url: string; headers: Headers; method: string }[] = []
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    )
    calls.push({ url, headers, method: init?.method ?? 'GET' })
    return answer(url)
  }
  return { calls, fetchImpl }
}

describe('the servers as providers', () => {
  test('each server is a provider of its own: its id, its name, the kind`s rules', () => {
    setServers(
      parseServers([
        { id: 'alpha', name: 'Ollama' },
        { id: 'beta', name: 'Pictures' },
      ]),
    )
    assert.equal(isServerProvider(A), true)
    assert.equal(isProviderId(A), true)
    assert.equal(isProviderId('local'), false, 'the bare kind is never a connected provider')
    assert.equal(isProviderId('local:'), false)
    assert.equal(isProviderId('local:Bad-Id'), false)
    assert.equal(kindOf(A), 'local')
    assert.equal(PROVIDERS[A].id, A)
    assert.equal(PROVIDERS[A].label, 'Ollama')
    assert.equal(PROVIDERS[B].label, 'Pictures')
    assert.equal(PROVIDERS[A].fields, PROVIDERS.local.fields)
    // A server the list does not name: the kind's name and its id, never two alike.
    setServerKindName('Your server')
    assert.equal(serverName('local:gamma'), 'Your server (gamma)')
    // In the picker's order: the built-in ones, then the servers in the list's order.
    assert.deepEqual(orderProviders([B, 'webllm', A, 'google']), ['google', A, B, 'webllm'])
    assert.deepEqual(
      providerRows([B, A]).filter((r) => r === A || r === B || r === 'add-server'),
      [A, B, 'add-server'],
    )
    // The helpers' handles: one per server.
    assert.notEqual(handleOf(A), handleOf(B))
  })
  test('the list as stored: checked again when read', () => {
    assert.deepEqual(
      parseServers([
        { id: 'alpha', name: '  Ollama\u0000\n  ' },
        { id: 'alpha', name: 'twice' },
        { id: 'Bad', name: 'x' },
        { id: 'beta' },
        'nope',
      ]),
      [
        { id: 'alpha', name: 'Ollama' },
        { id: 'beta', name: 'beta' },
      ],
    )
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, name: `S${i}` }))
    assert.equal(parseServers(many).length, MAX_SERVERS)
  })
  test('its listing is filed under its own id; a server of pictures only is one', async () => {
    const { fetchImpl } = recorder(() => Response.json({ data: [{ id: 'flux.1-dev' }] }))
    const listing = await listLocal(B, { baseUrl: BASE_B }, fetchImpl)
    assert.equal(listing.provider, B)
    assert.equal(listing.models[0]?.image, true)
  })
  test('a run that got no answer from any server: said as that server not answering', () => {
    assert.equal(toUserError(`[provider ${A} no-answer]`).key, 'err.localRun')
    assert.equal(toUserError(`[provider ${B} 401 x]`).key, 'err.unauthorized')
  })
})

describe('the one "Local server" of an older install becomes the first server', () => {
  const LEGACY = {
    baseUrl: BASE_A,
    apiKey: KEY_A,
    window: '32768',
    tools: 'native',
    images: 'yes',
    imageModel: 'x/z-image-turbo',
    imageEdits: 'no',
    speechModel: 'tts-1-hd',
  }
  const listing: Listing = {
    provider: 'local' as never,
    fetchedAt: 7,
    models: [
      { id: 'qwen3:32b', label: 'qwen3:32b', tools: true },
      { id: 'x/z-image-turbo', label: 'x/z-image-turbo', tools: false, image: true },
      { id: 'tts-1-hd', label: 'tts-1-hd', tools: false, speech: true },
    ],
  }
  test('every field, the listing and the choices: nothing lost', () => {
    const split = splitLegacyServer(LEGACY, listing)
    assert.deepEqual(split.main.credential, LEGACY)
    assert.equal(split.main.listing?.provider, MAIN)
    assert.deepEqual(
      split.main.listing?.models.map((m) => m.id),
      listing.models.map((m) => m.id),
    )
    assert.equal(split.voice, undefined)
    assert.deepEqual(split.names, [{ id: 'main', name: 'localhost:11434' }])
  })
  test('"Speech on another server" becomes a server of its own - without the first one`s key', () => {
    const split = splitLegacyServer({ ...LEGACY, voiceUrl: 'http://127.0.0.1:8004' }, listing)
    // The first keeps everything of its own; the speech model was the voice server's.
    const { speechModel: _moved, ...rest } = LEGACY
    assert.deepEqual(split.main.credential, rest)
    assert.deepEqual(split.voice?.credential, {
      baseUrl: 'http://127.0.0.1:8004',
      tools: 'prompted',
      images: 'no',
      imageEdits: 'no',
      speechModel: 'tts-1-hd',
    })
    assert.ok(!JSON.stringify(split.voice).includes(KEY_A), 'the key never moves to that address')
    assert.deepEqual(
      split.voice?.listing?.models.map((m) => m.id),
      ['tts-1-hd'],
    )
    assert.equal(split.voice?.listing?.provider, VOICE)
    assert.ok(!split.main.listing?.models.some((m) => m.speech))
    assert.deepEqual(
      split.names.map((n) => n.name),
      ['localhost:11434', '127.0.0.1:8004'],
    )
  })
  test('the settings: every provider named `local` is the first server, then speech moves', () => {
    const stored = parseSettings(
      JSON.stringify({
        v: 4,
        roles: { chat: 'local', image: 'local', speech: 'local' },
        chatModel: { provider: 'local', id: 'qwen3:32b' },
        roleModels: { smart: { provider: 'local', id: 'qwen3:32b' } },
        speechModel: { provider: 'local', id: 'tts-1-hd' },
        ownVoices: [{ name: 'Me', api: 'vllm', cloned: true, kept: false, createdAt: 1 }],
      }),
    )
    assert.equal(stored.v, 5)
    assert.deepEqual(stored.roles, { chat: MAIN, image: MAIN, speech: MAIN })
    assert.deepEqual(stored.chatModel, { provider: MAIN, id: 'qwen3:32b' })
    assert.deepEqual(stored.roleModels, { smart: { provider: MAIN, id: 'qwen3:32b' } })
    assert.equal(stored.ownVoices[0]?.server, 'main')
    // No speech server: only the name.
    const plain = adoptLegacyServers(stored, splitLegacyServer(LEGACY))
    assert.deepEqual(plain, { servers: [{ id: 'main', name: 'localhost:11434' }] })
    // With one: speech, its model and the voices made there go to it.
    const moved = adoptLegacyServers(
      stored,
      splitLegacyServer({ ...LEGACY, voiceUrl: 'http://127.0.0.1:8004' }),
    )
    assert.equal(moved.roles?.speech, VOICE)
    assert.equal(moved.roles?.chat, MAIN)
    assert.deepEqual(moved.speechModel, { provider: VOICE, id: 'tts-1-hd' })
    assert.equal(moved.ownVoices?.[0]?.server, 'voice')
    // A name the person gave already (a rename in another tab) is kept.
    const renamed = adoptLegacyServers(
      { ...stored, servers: [{ id: 'main', name: 'Desk' }] },
      splitLegacyServer(LEGACY),
    )
    assert.deepEqual(renamed.servers, [{ id: 'main', name: 'Desk' }])
  })
  test('a backup of then: its `local` with `voiceUrl` is taken (moved at the next start)', () => {
    const keys = checkKeys(
      { providers: { local: { ...LEGACY, voiceUrl: 'http://127.0.0.1:8004' } }, mcpHeaders: {} },
      [],
    )
    assert.equal((keys.providers as Record<string, unknown>).local !== undefined, true)
    assert.equal(ModelsSchema.safeParse([{ provider: 'local', overrides: {} }]).success, true)
    assert.equal(ModelsSchema.safeParse([{ provider: A, overrides: {} }]).success, true)
    assert.equal(ModelsSchema.safeParse([{ provider: 'local:', overrides: {} }]).success, false)
  })
})

describe('a key goes to its own server only', () => {
  test('a server edited: an empty key is the stored one only while the address is the same', () => {
    const stored = { baseUrl: BASE_A, apiKey: KEY_A, tools: 'prompted' }
    // The same address (as typed differently - the checked base decides).
    assert.equal(
      mergeServerEdit(stored, { baseUrl: 'http://localhost:11434/v1/', tools: 'native' }).apiKey,
      KEY_A,
    )
    // Another address: the key is NOT carried there.
    assert.equal(mergeServerEdit(stored, { baseUrl: BASE_B, tools: 'native' }).apiKey, undefined)
    // A key typed is the one used.
    assert.equal(mergeServerEdit(stored, { baseUrl: BASE_B, apiKey: KEY_B }).apiKey, KEY_B)
    // What the form shows again: no secret at all.
    const form = serverFormOf({ ...stored, headers: JSON.stringify({ 'X-A': SECRET_HEADER }) })
    assert.ok(!JSON.stringify(form).includes(KEY_A))
    assert.ok(!JSON.stringify(form).includes(SECRET_HEADER))
    assert.deepEqual(form.headerNames, ['X-A'])
  })
  test('each server`s fetch: its own base only - another server`s address is refused before it leaves', async () => {
    const { calls, fetchImpl } = recorder(() => Response.json({}))
    const ofA = guardedFetch(checkLocalUrl(BASE_A).ok ? BASE_A : '', fetchImpl, {
      'CF-Access-Client-Secret': SECRET_HEADER,
    })
    await ofA(`${BASE_A}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEY_A}` },
    })
    await assert.rejects(
      ofA(`${BASE_B}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${KEY_A}` },
      }),
      /local-url-outside/,
    )
    assert.deepEqual(
      calls.map((c) => c.url),
      [`${BASE_A}/chat/completions`],
    )
    assert.equal(calls[0]?.headers.get('cf-access-client-secret'), SECRET_HEADER)
  })
  test('two servers built side by side: each request carries its own key and headers, never the other`s', async () => {
    const a = {
      baseUrl: BASE_A,
      apiKey: KEY_A,
      headers: JSON.stringify({ 'X-Gate': SECRET_HEADER }),
    }
    const b = { baseUrl: BASE_B, apiKey: KEY_B }
    const { calls, fetchImpl } = recorder(() => Response.json({ data: [{ id: 'm' }] }))
    await listLocal(A, a, fetchImpl)
    await listLocal(B, b, fetchImpl)
    assert.deepEqual(
      calls.map((c) => [c.url, c.headers.get('authorization'), c.headers.get('x-gate')]),
      [
        [`${BASE_A}/models`, `Bearer ${KEY_A}`, SECRET_HEADER],
        [`${BASE_B}/models`, `Bearer ${KEY_B}`, null],
      ],
    )
    for (const c of calls.filter((x) => x.url.startsWith(BASE_B)))
      assert.ok(!JSON.stringify([...c.headers]).includes(KEY_A))
  })
})

describe('extra headers (a Cloudflare Access gateway, a custom auth header)', () => {
  test('a name the browser forbids, a hop-by-hop one, Host, Cookie, Origin: refused', () => {
    for (const name of [
      'Host',
      'Cookie',
      'Origin',
      'Connection',
      'Keep-Alive',
      'Transfer-Encoding',
      'Upgrade',
      'TE',
      'Trailer',
      'Content-Length',
      'Referer',
      'Proxy-Authorization',
      'Sec-Fetch-Site',
      'Authorization',
      'Bad Name',
      'X:Y',
      '',
    ])
      assert.throws(
        () => localHeadersOf({ headers: JSON.stringify({ [name]: 'v' }) }),
        /local-header/,
        name,
      )
    for (const name of FORBIDDEN_HEADERS) assert.equal(headerNameAllowed(name), false, name)
    assert.deepEqual(
      localHeadersOf({
        headers: JSON.stringify({
          'CF-Access-Client-Id': 'id.access',
          'CF-Access-Client-Secret': 's',
        }),
      }),
      { 'CF-Access-Client-Id': 'id.access', 'CF-Access-Client-Secret': 's' },
    )
  })
  test('CR / LF in a value (a header smuggled in) is refused, and nothing is sent', async () => {
    for (const value of ['a\r\nX-Evil: 1', 'a\nb', 'a\rb', 'a\u0000b', ' padded'])
      assert.throws(
        () => localHeadersOf({ headers: JSON.stringify({ 'X-Token': value }) }),
        /local-header/,
        JSON.stringify(value),
      )
    const { calls, fetchImpl } = recorder()
    await assert.rejects(
      listLocal(
        A,
        { baseUrl: BASE_A, headers: JSON.stringify({ 'X-Token': 'a\r\nb' }) },
        fetchImpl,
      ),
      /local-header/,
    )
    assert.equal(calls.length, 0)
    // The same name twice (by case): one header, refused.
    assert.throws(() => localHeadersOf({ headers: '{"X-A":"1","x-a":"2"}' }), /local-header/)
    // The key and the headers together: the key is its own field.
    assert.equal(
      localAuthHeaders({ apiKey: KEY_A, headers: '{"X-A":"1"}' }).authorization,
      `Bearer ${KEY_A}`,
    )
  })
  test('a backup: headers that break a rule are a damaged backup', () => {
    assert.throws(
      () =>
        checkKeys(
          {
            providers: {
              [A]: {
                baseUrl: BASE_A,
                tools: 'prompted',
                images: 'no',
                imageEdits: 'no',
                headers: '{"Cookie":"x"}',
              },
            },
            mcpHeaders: {},
          },
          [],
        ),
      /do not fit/,
    )
  })
})

describe('a picture from one server is fetched only from that server', () => {
  test("a URL answer on another server's origin is refused - and nothing of A goes there", async () => {
    const { calls, fetchImpl } = recorder(() => new Response(new Uint8Array([1])))
    const ofA = imageFetch(BASE_A, fetchImpl, { 'X-Gate': SECRET_HEADER })
    // Its own origin: read, without the key or the extra headers (outside the base).
    await ofA('http://localhost:11434/generated-images/a.png', {
      headers: { authorization: `Bearer ${KEY_A}`, 'X-Gate': SECRET_HEADER },
    })
    assert.equal(calls[0]?.headers.get('authorization'), null)
    assert.equal(calls[0]?.headers.get('x-gate'), null)
    // Server B's origin (also one of the person's): refused.
    await assert.rejects(
      ofA('https://gpu.example.org/generated-images/a.png'),
      /local-image-elsewhere/,
    )
    assert.equal(calls.length, 1)
  })
})

describe('the address rules are unchanged', () => {
  test('https to any host; plain http only to localhost / 127.0.0.1', () => {
    const ok = (u: string) => checkLocalUrl(u).ok
    assert.equal(ok('https://gpu.example.org/v1'), true)
    assert.equal(ok('https://192.168.1.20:8443/v1'), true)
    assert.equal(ok('http://localhost:11434'), true)
    assert.equal(ok('http://127.0.0.1:8188/v1'), true)
    for (const bad of [
      'http://192.168.1.2:11434',
      'http://[::1]:11434',
      'http://0.0.0.0:11434',
      'http://localhost.evil.example',
      'http://gpu.example.org/v1',
      'ftp://localhost',
      'https://u:p@host/v1',
      'https://host/v1?x=1',
    ])
      assert.equal(ok(bad), false, bad)
  })
})

describe('a voice of your own: on one server', () => {
  test('the voices of one server; the server that speaks, else the first that can', () => {
    const voices = [
      {
        name: 'Me',
        server: 'alpha',
        api: 'vllm' as const,
        cloned: true,
        kept: false,
        createdAt: 1,
      },
      {
        name: 'You',
        server: 'beta',
        api: 'named' as const,
        cloned: false,
        kept: false,
        createdAt: 2,
      },
    ]
    assert.deepEqual(
      voicesOn(voices, A).map((v) => v.name),
      ['Me'],
    )
    assert.deepEqual(voicesOn(voices, undefined), [])
    assert.equal(
      ownVoiceServer(B, [A, B], () => false),
      B,
    )
    assert.equal(
      ownVoiceServer('openai', ['openai', A, B], (p) => p === B),
      B,
    )
    assert.equal(
      ownVoiceServer('openai', ['openai', A], () => false),
      A,
    )
    assert.equal(
      ownVoiceServer('openai', ['openai'], () => true),
      undefined,
    )
  })
})
