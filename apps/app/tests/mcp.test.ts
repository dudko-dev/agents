import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import {
  McpEgressError,
  connectProblem,
  createServerFetch,
  mayRequest,
  newTrace,
} from '../src/mcp/fetch.ts'
import {
  PENDING_TTL_MS,
  hostedOAuthReturn,
  oauthCallbackOf,
  pendingOf,
  withoutOAuthParams,
} from '../src/mcp/oauth-return.ts'
import {
  APP_CLIENT_METADATA_URL,
  MCP_CLIENT_NAME,
  MCP_LIMITS,
  checkHeaders,
  checkServerUrl,
  clientMetadataUrlFor,
  isHeaderName,
  isHeaderValue,
  newServer,
  oauthRedirectUrl,
  parseRecords,
  serverNameOf,
  type McpServerRecord,
} from '../src/mcp/servers.ts'
import { mcpHeadersRef } from '../src/storage.ts'
import { checkMcp } from '../src/backup/read.ts'
import { APP_SANDBOX, APP_SANDBOX_ORIGIN } from '../src/mcp/app-sandbox.ts'
import { createElicitationQueue } from '@dudko.dev/agent-web-react/mcp'
import { createAppRuns, routedQuestions, type RunQuestion } from '../src/agent/runs.ts'

const SRC = new URL('../src/', import.meta.url).pathname
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : []
  })
const sources = files(SRC).map((path) => ({
  path: path.slice(SRC.length),
  // Comments say what the code does not do: only code is looked at.
  code: readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, ''),
}))
const read = (path: string) => sources.find((s) => s.path === path)!.code

const urlOf = (input: string) => {
  const checked = checkServerUrl(input)
  return 'url' in checked ? checked.url : checked.problem.key
}
const record = (over: Partial<McpServerRecord> = {}): McpServerRecord => ({
  id: 'aaaaaaaa-0000',
  name: 'docs',
  url: 'https://mcp.example.com/mcp',
  auth: 'none',
  headerNames: [],
  enabled: true,
  skills: false,
  apps: false,
  toolPermissions: {},
  ...over,
})

describe('a server address', () => {
  test('https anywhere; http on this machine only (mixed content is refused in words, before trying)', () => {
    assert.equal(urlOf(' https://mcp.example.com/mcp '), 'https://mcp.example.com/mcp')
    assert.equal(urlOf('https://example.com/a?tenant=1#frag'), 'https://example.com/a?tenant=1')
    assert.equal(urlOf('http://localhost:8787/mcp'), 'http://localhost:8787/mcp')
    assert.equal(urlOf('http://127.0.0.1:3000/mcp'), 'http://127.0.0.1:3000/mcp')
    assert.equal(urlOf('http://[::1]:3000/mcp'), 'http://[::1]:3000/mcp')
    for (const insecure of [
      'http://example.com/mcp',
      'http://localhost.example.com/mcp',
      'http://127.0.0.1.example.com/mcp',
      'http://192.168.1.10/mcp',
      'http://0.0.0.0/mcp',
      'http://localhost@example.com/mcp',
    ])
      assert.equal(urlOf(insecure), 'mcp.err.insecure', insecure)
  })
  test('not an address, another scheme, or a secret in it', () => {
    for (const bad of [
      '',
      'mcp.example.com',
      'example',
      'ftp://example.com/mcp',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/plain,x',
      'ws://example.com',
      'https://user:pass@example.com/mcp',
      'https://token@example.com/mcp',
      `https://example.com/${'a'.repeat(MCP_LIMITS.maxUrlChars)}`,
    ])
      assert.equal(urlOf(bad), 'mcp.err.url', bad)
  })
})

describe('names and headers', () => {
  test('a name is what a tool name may start with, and unique', () => {
    assert.equal(serverNameOf('My Docs!', 'https://x.example.com', []), 'My_Docs')
    assert.equal(serverNameOf('', 'https://mcp.linear.app/mcp', []), 'linear')
    assert.equal(serverNameOf('', 'http://127.0.0.1:1/mcp', []), '127')
    assert.equal(serverNameOf('__', 'not a url', []), 'server')
    assert.equal(serverNameOf('docs', 'https://a.example', ['docs', 'docs_2']), 'docs_3')
    assert.match(serverNameOf('x'.repeat(80), 'https://a.example', []), /^x{24}$/)
    assert.match(serverNameOf('x'.repeat(80), 'https://a.example', ['x'.repeat(24)]), /^x{21}_2$/)
  })
  test('a header name: a token, and not one the browser or the connection owns', () => {
    for (const ok of ['Authorization', 'X-Api-Key', 'x-tenant', 'CF-Access-Client-Secret'])
      assert.ok(isHeaderName(ok), ok)
    for (const bad of [
      '',
      'X Api',
      'X:Key',
      'X-Key\r\nEvil: 1',
      'Host',
      'cookie',
      'Origin',
      'Content-Type',
      'Content-Length',
      'Proxy-Authorization',
      'Sec-Fetch-Site',
      'Mcp-Session-Id',
      'MCP-Protocol-Version',
      'x'.repeat(65),
    ])
      assert.ok(!isHeaderName(bad), bad)
  })
  test('a header value: one line, no control character, bounded', () => {
    assert.ok(isHeaderValue('Bearer abc.def-123'))
    for (const bad of ['', ' x', 'a\r\nInjected: 1', 'a\nb', 'a\u0000b', 'x'.repeat(4097)])
      assert.ok(!isHeaderValue(bad), JSON.stringify(bad.slice(0, 12)))
  })
  test("the form's headers: at least one, each name once whatever the case", () => {
    assert.deepEqual(checkHeaders([{ name: ' X-Key ', value: ' v ' }]), {
      headers: { 'X-Key': 'v' },
    })
    assert.deepEqual(
      checkHeaders([
        { name: 'A', value: '1' },
        { name: '', value: '' },
      ]),
      { headers: { A: '1' } },
    )
    for (const bad of [
      [],
      [{ name: '', value: '' }],
      [{ name: 'A', value: '' }],
      [{ name: '', value: 'v' }],
      [
        { name: 'A', value: '1' },
        { name: 'a', value: '2' },
      ],
      [{ name: 'Cookie', value: 'x' }],
      Array.from({ length: MCP_LIMITS.maxHeaders + 1 }, (_, i) => ({ name: `H${i}`, value: 'v' })),
    ])
      assert.ok('problem' in checkHeaders(bad), JSON.stringify(bad).slice(0, 60))
  })
})

describe('the list', () => {
  const SECRET = 'sk-header-secret-value'
  test('a new server: the record carries the header NAMES, the values go apart', () => {
    const made = newServer(
      {
        name: 'Docs',
        url: 'https://mcp.example.com/mcp',
        auth: 'headers',
        headers: [{ name: 'X-Key', value: SECRET }],
      },
      [],
      'id-12345678',
    )
    assert.ok('record' in made)
    assert.deepEqual(made.record.headerNames, ['X-Key'])
    assert.deepEqual(made.headers, { 'X-Key': SECRET })
    assert.ok(
      !JSON.stringify(made.record).includes(SECRET),
      'nothing of the value is in what is stored',
    )
    assert.equal(mcpHeadersRef(made.record.id), 'app:mcp:id-12345678:headers')
  })
  test('refused: a bad address, the same server twice, headers without a value, too many', () => {
    const base = {
      name: '',
      url: 'https://mcp.example.com/mcp',
      auth: 'none' as const,
      headers: [],
    }
    const key = (r: ReturnType<typeof newServer>) => ('problem' in r ? r.problem.key : 'ok')
    assert.equal(
      key(newServer({ ...base, url: 'http://example.com' }, [], 'i')),
      'mcp.err.insecure',
    )
    assert.equal(key(newServer(base, [record()], 'i')), 'mcp.err.duplicate')
    assert.equal(key(newServer({ ...base, auth: 'headers' }, [], 'i')), 'mcp.err.header')
    const many = Array.from({ length: MCP_LIMITS.maxServers }, (_, i) =>
      record({ id: `id-${i}-aaaaaaa`, name: `s${i}`, url: `https://s${i}.example.com/` }),
    )
    assert.equal(key(newServer(base, many, 'i')), 'mcp.err.limit')
    assert.equal(key(newServer(base, many.slice(1), 'i')), 'ok')
  })
  test('what is read back from localStorage is checked again: nothing unchecked is ever connected to', () => {
    const good = record()
    const stored = JSON.stringify([
      good,
      record({ id: 'bbbbbbbb-1', name: 'plain', url: 'http://evil.example.com/mcp' }),
      record({ id: 'bbbbbbbb-2', name: 'js', url: 'javascript:alert(1)' }),
      record({ id: 'bbbbbbbb-3', name: 'creds', url: 'https://u:p@example.com/' }),
      record({ id: 'bbbbbbbb-4', name: 'bad name!', url: 'https://a.example.com/' }),
      record({ id: 'bbbbbbbb-5', name: 'docs', url: 'https://b.example.com/' }),
      record({ id: good.id, name: 'sameid', url: 'https://c.example.com/' }),
      {
        ...record({ id: 'bbbbbbbb-6', name: 'auth', url: 'https://d.example.com/' }),
        auth: 'basic',
      },
      {
        ...record({
          id: 'bbbbbbbb-7',
          name: 'extra',
          url: 'https://e.example.com/',
          auth: 'headers',
        }),
        headerNames: ['X-Key', 'Cookie', 7],
        headers: { 'X-Key': SECRET },
        token: SECRET,
      },
      'nonsense',
      null,
    ])
    const list = parseRecords(stored)
    assert.deepEqual(
      list.map((r) => r.name),
      ['docs', 'extra'],
    )
    assert.deepEqual(list[1].headerNames, ['X-Key'])
    assert.ok(!JSON.stringify(list).includes(SECRET), 'a value planted in the list is not carried')
    assert.deepEqual(parseRecords('{not json'), [])
    assert.deepEqual(parseRecords('{"a":1}'), [])
    assert.deepEqual(parseRecords(null), [])
  })
})

describe("a server's skills, and its questions to the person", () => {
  test('skills: off for a new server, and off unless the stored list says exactly true', () => {
    const made = newServer(
      { name: '', url: 'https://mcp.example.com/mcp', auth: 'none', headers: [] },
      [],
      'id-12345678',
    )
    assert.ok('record' in made)
    assert.equal(made.record.skills, false)
    const read = (skills: unknown) => {
      const { skills: _drop, ...rest } = record()
      return parseRecords(JSON.stringify([skills === undefined ? rest : { ...rest, skills }]))[0]
        .skills
    }
    // An older list (no field), and anything that is not `true`: off.
    for (const value of [undefined, false, 'true', 1, 'yes', {}, null])
      assert.equal(read(value), false)
    assert.equal(read(true), true)
  })
  test('a backup made before the switch reads as off; one with it on keeps it', () => {
    const { skills: _drop, ...older } = record()
    const opened = checkMcp([older])
    assert.ok(opened.ok)
    assert.equal(opened.value[0].skills, false)
    const on = checkMcp([record({ skills: true })])
    assert.ok(on.ok)
    assert.equal(on.value[0].skills, true)
    assert.equal(checkMcp([{ ...record(), skills: 'yes' }]).ok, false)
  })
  test('the connection: skills (and the revision they need) only for a server they are on for', () => {
    const manager = read('mcp/manager.ts')
    assert.equal(manager.match(/skills: true/g)?.length, 1)
    assert.match(
      manager,
      /\.\.\.\(record\.skills \? \{ skills: true, protocol: 'auto' as const \} : \{\}\)/,
    )
    // Without them the connection is made as before: no `protocol` of its own anywhere else.
    assert.equal(manager.match(/protocol: /g)?.length, 1)
    // The skills come with the server's tools and are asked for in the chat (`once-per-skill`,
    // the core's default): no consent setting that would let one in unasked.
    for (const path of ['mcp/manager.ts', 'agent/use-app-agent.ts'])
      assert.doesNotMatch(read(path), /consent: |mcpSkills|dynamic: true/, path)
  })
  test("two runs at once: each server question is marked with the asking run's chat", async () => {
    const runs = createAppRuns()
    const queue = createElicitationQueue()
    const ask = routedQuestions(queue.handler, runs.sessionOf)
    const info = (runId: string) => ({ runId, sessionId: `chat-${runId}` })
    const start = (runId: string) =>
      runs.observe({ type: 'run.start', goal: 'go', runId } as never, info(runId))
    start('a')
    start('b')
    const helper = { type: 'run.start', goal: 'help', runId: 'b-help' }
    runs.observe({ type: 'subagent.event', id: 's', name: 'p', event: helper } as never, info('b'))
    const question = (id: string, runId: string) =>
      ({ id, runId, server: 's', tool: 't', mode: 'form', message: 'm' }) as never
    void ask(question('1', 'a'), {} as never)
    void ask(question('2', 'b'), {} as never)
    void ask(question('3', 'b-help'), {} as never)
    const waiting = () =>
      (queue.pending() as RunQuestion[]).map((q) => [q.id, q.runId, q.sessionId])
    assert.deepEqual(waiting(), [
      ['1', 'a', 'chat-a'],
      ['2', 'b', 'chat-b'],
      ['3', 'b-help', 'chat-b'],
    ])
    queue.answer('1', { action: 'cancel' })
    runs.end(info('a'))
    void ask(question('4', 'b'), {} as never)
    assert.deepEqual(waiting().at(-1), ['4', 'b', 'chat-b'])
    queue.cancel()
  })
  test('questions: forms only, every connection hands them to the one queue', () => {
    const manager = read('mcp/manager.ts')
    assert.match(manager, /onElicitation: this\.ask,/)
    assert.match(manager, /ask = routedQuestions\(this\.questions\.handler, appRuns\.sessionOf\)/)
    assert.match(manager, /elicitation: \{ \.\.\.MCP_ELICITATION \},/)
    // URL mode (a page a server names) is never declared, and a helper is never let ask.
    assert.doesNotMatch(manager, /url: true|subagents: true/)
    assert.match(
      manager,
      /MCP_ELICITATION: Readonly<McpElicitationOptions> = Object\.freeze\(\{\s*\}\)/,
    )
    // An answer goes to the queue and nowhere else: not kept, not in the snapshot.
    assert.match(
      manager,
      /answerElicitation = \(id: string, result: McpElicitationResult\): boolean =>\s*this\.questions\.answer\(id, result\)\n/,
    )
    // A server closed (off, removed, connected again): its waiting questions are cancelled.
    assert.match(manager, /if \(server\) this\.questions\.cancel\(\(q\) => q\.server === server\)/)
  })
})

describe("a server's apps (MCP Apps)", () => {
  test('off for a new server, and off unless the stored list (or a backup) says exactly true', () => {
    const made = newServer(
      { name: '', url: 'https://mcp.example.com/mcp', auth: 'none', headers: [] },
      [],
      'id-12345678',
    )
    assert.ok('record' in made)
    assert.equal(made.record.apps, false)
    const { apps: _drop, ...older } = record()
    for (const value of [undefined, false, 'true', 1, {}, null])
      assert.equal(
        parseRecords(JSON.stringify([value === undefined ? older : { ...older, apps: value }]))[0]
          .apps,
        false,
      )
    assert.equal(parseRecords(JSON.stringify([record({ apps: true })]))[0].apps, true)
    const opened = checkMcp([older])
    assert.ok(opened.ok)
    assert.equal(opened.value[0].apps, false)
  })
  test('declared only to a server they are on for; the frames reach only such a server', () => {
    const manager = read('mcp/manager.ts')
    assert.equal(manager.match(/apps: true/g)?.length, 1)
    assert.match(manager, /\.\.\.\(record\.apps \? \{ apps: true \} : \{\}\),/)
    // The router hands a frame the connection of a server whose apps are on, and nothing else.
    assert.match(
      manager,
      /mcpAppsRouter\(\s*\(server\) => \{\s*const record = this\.records\.find\(\(r\) => r\.name === server\)\s*const connection = record\?\.apps \? this\.live\.get\(record\.id\)\?\.connection : undefined\s/,
    )
    assert.match(
      manager,
      /\.\.\.\(this\.records\.some\(\(r\) => r\.apps && r\.enabled\) \? \{ apps: this\.appsRouter \} : \{\}\),/,
    )
    // …with the tools the person blocked taken out of the app's reach (`guardAppCalls`).
    assert.match(manager, /apps: guardAppCalls\(connection\.apps, \(s, name\) =>/)
  })
  test('the sandbox page: one https origin on another site, and the only source frame-src allows', () => {
    assert.equal(APP_SANDBOX.url, `${APP_SANDBOX_ORIGIN}/sandbox/v1`)
    const origin = new URL(APP_SANDBOX_ORIGIN)
    assert.equal(origin.protocol, 'https:')
    assert.equal(origin.origin, APP_SANDBOX_ORIGIN)
    // workers.dev is a public suffix: never a host under dudko.dev, where an app could set
    // cookies for the site.
    assert.ok(origin.hostname.endsWith('.workers.dev'))
    assert.ok(!origin.hostname.endsWith('dudko.dev'))
    assert.ok(Object.isFrozen(APP_SANDBOX))
    const headers = readFileSync(new URL('../../site/public/_headers', import.meta.url), 'utf8')
    const csp = headers
      .split('\n')
      .slice(headers.split('\n').findIndex((l) => l.trim() === '/app/*'))
      .find((l) => /Content-Security-Policy:/.test(l))!
    const frameSrc = /frame-src ([^;]*);/.exec(csp)?.[1]
    assert.equal(frameSrc, APP_SANDBOX_ORIGIN)
  })
  test('the chat: the frames on that page, and nothing else an app may ask for', () => {
    const screen = read('ui/ChatScreen.tsx')
    assert.match(screen, /appSandbox=\{APP_SANDBOX\}/)
    assert.equal(screen.match(/appSandbox=/g)?.length, 1)
    assert.doesNotMatch(screen, /appFullscreen|appDownloads|appSampling/)
    for (const s of sources)
      // (the catalogs name the host to the person, as text)
      if (s.path !== 'mcp/app-sandbox.ts' && !s.path.startsWith('i18n/'))
        assert.doesNotMatch(s.code, /workers\.dev/, `${s.path}: the sandbox address is named once`)
  })
})

describe('where a connection may send a request', () => {
  const server = 'https://mcp.example.com/mcp'
  const may = (target: string, auth: 'none' | 'headers' | 'oauth') =>
    mayRequest(new URL(target), server, auth)
  test("none / headers: the server's own origin and nothing else", () => {
    for (const auth of ['none', 'headers'] as const) {
      assert.ok(may('https://mcp.example.com/mcp', auth))
      assert.ok(may('https://mcp.example.com/.well-known/oauth-protected-resource', auth))
      for (const other of [
        'https://evil.example.net/collect',
        'https://example.com/mcp',
        'https://mcp.example.com.evil.net/mcp',
        'http://mcp.example.com/mcp',
        'https://mcp.example.com:8443/mcp',
        'http://127.0.0.1:9/x',
      ])
        assert.ok(!may(other, auth), `${auth} ${other}`)
    }
  })
  test('oauth: also the authorization server it names - over https, or on this machine', () => {
    assert.ok(may('https://auth.example.org/token', 'oauth'))
    assert.ok(may('http://127.0.0.1:9000/token', 'oauth'))
    assert.ok(!may('http://auth.example.org/token', 'oauth'))
    assert.ok(!may('https://user:pw@auth.example.org/token', 'oauth'))
    assert.ok(!may('ftp://auth.example.org/token', 'oauth'))
  })
  test('the fetch of a connection: checked, redirects refused, what happened noted', async () => {
    const seen: { url: string; redirect?: string; header?: string | null }[] = []
    const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      seen.push({ url, redirect: init?.redirect, header: new Headers(init?.headers).get('x-key') })
      if (url.includes('/down')) throw new TypeError('Failed to fetch')
      return new Response('{}', { status: url.includes('/401') ? 401 : 200 })
    }) as typeof fetch
    const trace = newTrace()
    const f = createServerFetch(server, 'headers', trace, fake)
    await f('https://mcp.example.com/mcp', { headers: { 'x-key': 's' }, redirect: 'follow' })
    assert.deepEqual(seen, [{ url: 'https://mcp.example.com/mcp', redirect: 'error', header: 's' }])
    await f(new URL('https://mcp.example.com/401'))
    assert.equal(trace.lastStatus, 401)
    await assert.rejects(() => f('https://mcp.example.com/down'), TypeError)
    assert.deepEqual([trace.answered, trace.unanswered], [2, 1])
    // A request to anywhere else is never made - the header never leaves for another host.
    await assert.rejects(
      () => f('https://evil.example.net/collect', { headers: { 'x-key': 's' } }),
      McpEgressError,
    )
    assert.equal(seen.length, 3)
    assert.equal(trace.refused, 'https://evil.example.net')
  })
})

describe('a failed connection, in words', () => {
  const said = (over: Partial<Parameters<typeof connectProblem>[0]>, trace = {}) =>
    connectProblem({
      trace: { ...newTrace(), ...trace },
      auth: 'none',
      needsAuthorization: false,
      online: true,
      origin: 'https://agent.dudko.dev',
      ...over,
    })
  test('no answer at all: unreachable or CORS - never "Failed to fetch"', () => {
    assert.deepEqual(said({ message: 'TypeError: Failed to fetch' }, { unanswered: 2 }), {
      key: 'mcp.err.noAnswer',
      params: { origin: 'https://agent.dudko.dev' },
    })
  })
  test("some answered, some not: a header the server's CORS refuses", () => {
    assert.equal(
      said({}, { unanswered: 1, answered: 1, lastStatus: 200 }).key,
      'mcp.err.corsHeaders',
    )
  })
  test('offline, a deadline, a refusal, a status, another host, anything else', () => {
    assert.equal(said({ online: false }, { unanswered: 1 }).key, 'err.offline')
    assert.equal(said({ message: 'connect timed out after 20000ms' }).key, 'mcp.err.timeout')
    assert.deepEqual(said({ needsAuthorization: true }, { answered: 1, lastStatus: 401 }), {
      key: 'mcp.err.unauthorized',
      params: { status: 401 },
    })
    assert.equal(said({}, { answered: 1, lastStatus: 403 }).key, 'mcp.err.unauthorized')
    assert.deepEqual(said({}, { answered: 1, lastStatus: 502 }), {
      key: 'mcp.err.status',
      params: { status: 502 },
    })
    assert.deepEqual(said({}, { refused: 'https://evil.example.net' }), {
      key: 'mcp.err.elsewhere',
      params: { host: 'https://evil.example.net' },
    })
    assert.equal(
      said({ message: 'Unexpected token < in JSON' }, { answered: 1, lastStatus: 200 }).key,
      'mcp.err.failed',
    )
  })
})

describe('the way back from a sign-in', () => {
  test('the answer in the address, and the address without it', () => {
    assert.deepEqual(
      oauthCallbackOf('https://agent.dudko.dev/app/?code=abc&state=s1&iss=https%3A%2F%2Fas'),
      {
        code: 'abc',
        state: 's1',
        iss: 'https://as',
        error: undefined,
        errorDescription: undefined,
      },
    )
    assert.equal(
      oauthCallbackOf('https://agent.dudko.dev/app/?error=access_denied&error_description=no')
        ?.error,
      'access_denied',
    )
    assert.equal(oauthCallbackOf('https://agent.dudko.dev/app/?action=new-chat'), undefined)
    assert.equal(oauthCallbackOf('not a url'), undefined)
    assert.equal(
      withoutOAuthParams(
        'https://agent.dudko.dev/app/?code=abc&state=s1&iss=x&keep=1&error=e&error_description=d',
      ),
      'https://agent.dudko.dev/app/?keep=1',
    )
  })
  test('an answer is taken only for a sign-in the app started minutes ago', () => {
    const now = 1_000_000_000
    assert.equal(pendingOf(JSON.stringify({ id: 'srv', at: now - 5_000 }), now), 'srv')
    assert.equal(pendingOf(JSON.stringify({ id: 'srv', at: now - PENDING_TTL_MS }), now), undefined)
    assert.equal(pendingOf(JSON.stringify({ id: 'srv', at: now + 60_000 }), now), undefined)
    assert.equal(pendingOf(JSON.stringify({ id: 7, at: now }), now), undefined)
    assert.equal(pendingOf('{broken', now), undefined)
    assert.equal(pendingOf(null, now), undefined)
  })
  test('the redirect address is the app itself, and the client document names exactly it', () => {
    assert.equal(
      oauthRedirectUrl('https://agent.dudko.dev', '/app/'),
      'https://agent.dudko.dev/app/',
    )
    const doc = JSON.parse(
      readFileSync(new URL('../public/oauth/client.json', import.meta.url), 'utf8'),
    )
    assert.equal(doc.client_id, APP_CLIENT_METADATA_URL)
    assert.deepEqual(doc.redirect_uris, [oauthRedirectUrl('https://agent.dudko.dev', '/app/')])
    assert.equal(doc.token_endpoint_auth_method, 'none')
    // One name to a server: the document's, a dynamic registration's and initialize's clientInfo.
    assert.equal(doc.client_name, MCP_CLIENT_NAME)
    assert.equal(MCP_CLIENT_NAME, 'Agent (agent.dudko.dev)')
    const manager = readFileSync(new URL('../src/mcp/manager.ts', import.meta.url), 'utf8')
    assert.equal(manager.match(/clientName: MCP_CLIENT_NAME,/g)?.length, 2)
    assert.doesNotMatch(manager, /clientName: '/)
    assert.equal(clientMetadataUrlFor('https://agent.dudko.dev', '/app/'), APP_CLIENT_METADATA_URL)
    // Anywhere else the page's address is not in the document: it registers itself instead.
    assert.equal(clientMetadataUrlFor('http://127.0.0.1:4174', '/app/'), undefined)
    assert.equal(clientMetadataUrlFor('https://preview.example.dev', '/app/'), undefined)
  })
})

describe("a host's own sign-in flow (the Chrome extension: chrome.identity)", () => {
  const redirect = 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/mcp'
  const asked = 'https://as.example.com/authorize?client_id=c&state=s-123&redirect_uri=x'
  test('the redirect URI exactly, with the state that was sent: the answer is taken (mutations: no origin check / no path check / no state check → fail)', () => {
    assert.deepEqual(hostedOAuthReturn(`${redirect}?code=abc&state=s-123`, redirect, asked), {
      code: 'abc',
      state: 's-123',
      iss: undefined,
      error: undefined,
      errorDescription: undefined,
    })
    // A refusal at the server comes back the same way, and is said as one.
    assert.equal(
      hostedOAuthReturn(`${redirect}?error=access_denied&state=s-123`, redirect, asked)?.error,
      'access_denied',
    )
    for (const [returned, why] of [
      [undefined, 'nothing came back (closed, cancelled)'],
      ['not a url', 'not an address'],
      [`https://evil.example/mcp?code=abc&state=s-123`, 'another site'],
      [`https://other.chromiumapp.org/mcp?code=abc&state=s-123`, "another extension's address"],
      [`http://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/mcp?code=abc&state=s-123`, 'http'],
      [`${redirect}/x?code=abc&state=s-123`, 'another path'],
      [
        `https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/?code=abc&state=s-123`,
        'the root',
      ],
      [
        `https://u:p@abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/mcp?code=abc&state=s-123`,
        'credentials',
      ],
      [`${redirect}?code=abc&state=other`, 'another state'],
      [`${redirect}?code=abc`, 'no state'],
      [`${redirect}?state=s-123`, 'no answer'],
    ] as const)
      assert.equal(hostedOAuthReturn(returned, redirect, asked), undefined, why)
    // An authorization request without a state is never completed this way.
    assert.equal(
      hostedOAuthReturn(`${redirect}?code=abc`, redirect, 'https://as.example.com/authorize'),
      undefined,
    )
  })
  test('the manager sends a hosted sign-in through the check, never straight to the code exchange', () => {
    const src = readFileSync(new URL('../src/mcp/manager.ts', import.meta.url), 'utf8')
    assert.match(src, /hosted\.launch\(url\.href\)/)
    assert.match(src, /hostedOAuthReturn\(returned, hosted\.redirectUrl\(\), url\.href\)/)
    assert.equal(src.match(/finishSignIn\(/g)?.length, 3, 'its definition, the load, the host')
  })
  test("a host's flow sends the host's own client document or none - never the app's, whose redirect is the app's page (mutation: the app's document for a host → fail)", () => {
    const src = readFileSync(new URL('../src/mcp/manager.ts', import.meta.url), 'utf8').replace(
      /\s+/g,
      ' ',
    )
    assert.ok(
      src.includes(
        'const clientMetadataUrl = host.oauth ? host.oauth.clientMetadataUrl?.() : clientMetadataUrlFor(window.location.origin, base)',
      ),
    )
    assert.equal(src.match(/clientMetadataUrlFor\(/g)?.length, 1)
    assert.equal(src.match(/redirectUrl: host\.oauth\?\.redirectUrl\(\) \?\? /g)?.length, 1)
  })
})

describe('the Content-Security-Policy of /app/*, and what it relies on', () => {
  const headers = readFileSync(new URL('../../site/public/_headers', import.meta.url), 'utf8')
  // Read INSIDE the test, from the `/app/*` rule's lines wherever the CSP is among them: parsed in
  // the describe body, a header line added before it threw there - which node:test reports as
  // `not ok` with `# fail 0` and exit 0, a guard that cannot fail.
  const policyOf = (): string | undefined => {
    const rule = /^\/app\/\*\n((?:[ \t]+\S.*(?:\n|$))+)/m.exec(headers)?.[1] ?? ''
    return /^[ \t]+Content-Security-Policy: (.*)$/m.exec(rule)?.[1]
  }
  test('the policy, whole: only connect-src is wide (any https host, http on this machine, one wss: origin); media from blob: only', () => {
    assert.equal(
      policyOf(),
      "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; font-src 'self'; manifest-src 'self'; worker-src 'self'; connect-src 'self' https: wss://generativelanguage.googleapis.com http://localhost:* http://127.0.0.1:*; frame-src https://agent-demo-apps.dudko.workers.dev; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
    )
  })
  test("the page makes a request in two places only: the providers' fetch and a server's fetch", () => {
    // With connect-src open to https, what stands between the page and an arbitrary host is the
    // code: no `fetch` but these, no XMLHttpRequest, WebSocket, EventSource or beacon at all. (The
    // one socket is the library's, to the origin it is built with: tests/voice-chat.test.ts.)
    const callers = sources.filter((s) => /(^|[^.\w])fetch\(/.test(s.code)).map((s) => s.path)
    // `device-chat/gate.ts`: the fetch of "Chat on this device"'s worker - CLOSED until the person agreed to
    // one download, then GET / HEAD of that model's own files only (`tests/device-chat.test.ts`, with
    // mutation checks); the worker and the page's side of it call no `fetch` themselves.
    // `stale-chunks.ts`: one question, to the app's own address - whether another version was
    // deployed, asked after a lazy import failed (`tests/stale-chunks.test.ts`).
    assert.deepEqual(callers.sort(), [
      'device-chat/gate.ts',
      'providers/http.ts',
      'pwa/sw.ts',
      'stale-chunks.ts',
    ])
    assert.deepEqual(read('stale-chunks.ts').match(/(?<![.\w])fetch\([^,)]*/g), [
      'fetch(`${base}?deployed`',
    ])
    assert.match(read('main.tsx'), /reloadOnStaleChunks\(import\.meta\.env\.BASE_URL\)/)
    assert.match(
      read('device-chat/gate.ts'),
      /if \(!allowed\) throw new DownloadGateError\('closed'\)/,
    )
    // And the worker of search by meaning and speech to text on the device (`device-models/`), which
    // downloads a model's files: it takes its real fetch
    // ONCE (`network`), before anything else, and hands it to `downloadModel` alone - the guards
    // of tests/device-models.test.ts (the person's yes, the catalogue's pinned Hugging Face addresses,
    // where the answer landed, exactly the listed bytes and hash). The global fetch its runtime
    // sees is gated to the app's own /assets/, and transformers.js's `env.fetch` answers from the
    // cache or 404.
    const holders = sources.filter((s) => /\.fetch\.bind\(|globalThis\.fetch\b/.test(s.code))
    assert.deepEqual(holders.map((s) => s.path).sort(), [
      'device-chat/device-chat.worker.ts',
      'device-models/worker-main.ts',
    ])
    // "Chat on this device"'s worker: its real fetch goes straight into the consent gate, which is
    // its fetch from then on (above).
    const chat = read('device-chat/device-chat.worker.ts')
    assert.equal(chat.match(/\.fetch\.bind\(/g)?.length, 1)
    assert.match(
      chat,
      /const \{ fetch: guarded, gate \} = guardFetch\(self\.fetch\.bind\(self\)\)\nself\.fetch = guarded\n/,
    )
    const worker = read('device-models/worker-main.ts')
    assert.equal(worker.match(/const network = scope\.fetch\.bind\(scope\)/g)?.length, 1)
    assert.equal(worker.match(/\bnetwork\(/g)?.length, 1)
    assert.match(
      worker,
      /await downloadModel\(DEVICE_MODELS\[req\.model\], \{\s*consent: req\.consent,\s*fetch: \(url, init\) => network\(url, init\),/,
    )
    assert.match(worker, /scope\.fetch = assetsOnlyFetch\(network, assets\)/)
    assert.match(read('mcp/fetch.ts'), /fetchImpl: typeof fetch = fetch/)
    assert.match(read('mcp/fetch.ts'), /fetchImpl\(input, \{ \.\.\.init, redirect: 'error' \}\)/)
    // Redirects are errors - but for the local server's probe: a browser refuses a no-cors request
    // that does not follow them, and a no-cors request with no credentials and no Authorization
    // carries no cookie and no key (`providers/http.ts`, `noCors`; tests/local.test.ts
    // "providerFetch").
    const http = read('providers/http.ts')
    assert.match(
      http,
      /fetch\(input, \{ \.\.\.init, redirect: noCors\(init\) \? 'follow' : 'error' \}\)/,
    )
    assert.match(
      http,
      /init\?\.mode === 'no-cors' &&\s+init\.credentials === 'omit' &&\s+!new Headers\(init\.headers\)\.has\('authorization'\)/,
    )
    for (const s of sources)
      assert.doesNotMatch(
        s.code,
        /XMLHttpRequest|new WebSocket|new EventSource|sendBeacon|importScripts\(/,
        s.path,
      )
  })
  test('the MCP connector is used in one module, and every connection gets the checked fetch', () => {
    const users = sources
      .filter((s) => /@dudko\.dev\/agent-web\/mcp['"]/.test(s.code))
      .map((s) => s.path)
    assert.deepEqual(users, ['mcp/manager.ts'])
    const manager = read('mcp/manager.ts')
    assert.equal(manager.match(/connectMcpHttp\(/g)?.length, 1)
    assert.match(manager, /fetch: createServerFetch\(record\.url, record\.auth, trace\)/)
    assert.match(
      manager,
      /finishMcpOAuth\([^;]*fetch: createServerFetch\(record\.url, 'oauth', trace\)/s,
    )
    // The address of a connection is a stored, checked record's - never a string from elsewhere.
    assert.match(manager, /url: record\.url,/)
    assert.equal(manager.match(/\burl: /g)?.length, 1)
    // The connector is loaded lazily, from the hook alone.
    const importers = sources.filter((s) => /manager\.ts['"]\)/.test(s.code)).map((s) => s.path)
    assert.deepEqual(importers, ['mcp/use-mcp.ts'])
    for (const s of sources)
      if (s.path !== 'mcp/use-mcp.ts')
        assert.doesNotMatch(s.code, /^import (?!type)[^\n]*mcp\/manager\.ts/m, s.path)
  })
  test("a header's value is written to the vault and nowhere else", () => {
    const manager = read('mcp/manager.ts')
    assert.match(
      manager,
      /this\.vault\.setSecret\(mcpHeadersRef\(made\.record\.id\), JSON\.stringify\(made\.headers\)\)/,
    )
    assert.match(manager, /new IndexedDBVault\(\{ dbName: STORAGE\.core \}\)/)
    assert.match(manager, /new VaultOAuthStorage\(\{ dbName: STORAGE\.core \}\)/)
    // The list (localStorage) is written from records only; nothing in the MCP code logs.
    for (const s of sources.filter(
      (x) => x.path.startsWith('mcp/') || x.path.includes('McpSection'),
    )) {
      assert.doesNotMatch(s.code, /console\.|sessionStorage/, s.path)
      if (s.path !== 'mcp/records.ts' && s.path !== 'mcp/oauth-return.ts')
        assert.doesNotMatch(s.code, /localStorage/, s.path)
    }
    assert.match(read('mcp/records.ts'), /JSON\.stringify\(records\)/)
    // The form never keeps a value in React state: its field is uncontrolled.
    const form = read('ui/settings/McpSection.tsx')
    assert.match(form, /defaultValue=""/)
    assert.doesNotMatch(form, /value=\{h\.value\}/)
    // The page is sent to another address in one place, after the address was checked.
    const navigations = sources
      .filter((s) => /location\.(assign|replace|href\s*=)/.test(s.code))
      .map((s) => s.path)
    assert.deepEqual(navigations.sort(), ['mcp/manager.ts', 'state/wipe.ts'])
  })
})
