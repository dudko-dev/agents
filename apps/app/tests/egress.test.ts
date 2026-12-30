/**
 * Reading the web (`agent/egress.ts`): `web_fetch` under the core's egress policy from the hosts
 * the person lists, the instruction that says so only while it is on, and the search beside it,
 * whose results are not cut to those hosts.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { resolveEgressPolicy, type ISearchConfig } from '@dudko.dev/agent-web'
import {
  addSite,
  allowSite,
  keptChatSites,
  onlyAdded,
  DEFAULT_EGRESS_ALLOW,
  EGRESS_ALLOW_MAX,
  egressHosts,
  parseHosts,
  readableFrom,
  removeSite,
  siteOf,
} from '../src/agent/egress.ts'
import { webRun } from '../src/agent/web-run.ts'
import {
  NO_WEB_LINE,
  SYSTEM_INSTRUCTION,
  WEB_SEARCH_LINE,
  readWebLine,
  searchAndReadLine,
  systemInstruction,
} from '../src/agent/instructions.ts'
import { ALL_FEATURES } from '../src/agent/features.ts'
import { DEFAULT_SETTINGS, parseSettings } from '../src/state/settings.ts'
import { takenOver } from '../src/storage/stricter.ts'

const stored = (record: Record<string, unknown>) =>
  parseSettings(JSON.stringify({ v: DEFAULT_SETTINGS.v, ...record }))

const instruction = (search: boolean, hosts?: readonly string[], compact = false) =>
  systemInstruction(
    'ask',
    undefined,
    search,
    false,
    undefined,
    false,
    'provider',
    compact,
    ALL_FEATURES,
    hosts,
  )

describe('the settings', () => {
  test('on by default with the two hosts of the Flutter app, also for an older record', () => {
    assert.equal(DEFAULT_SETTINGS.egress, true)
    assert.equal(DEFAULT_SETTINGS.egressAllow, 'en.wikipedia.org, api.github.com')
    const old = stored({})
    assert.deepEqual([old.egress, old.egressAllow], [true, DEFAULT_EGRESS_ALLOW])
  })

  test('kept as typed, an empty list too; off stays off', () => {
    const s = stored({ egress: false, egressAllow: '  a.example,  *.b.example ' })
    assert.deepEqual([s.egress, s.egressAllow], [false, '  a.example,  *.b.example '])
    assert.equal(stored({ egressAllow: '' }).egressAllow, '')
  })

  test('a text too long, not a text, or holding a key is the default instead', () => {
    for (const egressAllow of [
      'a'.repeat(EGRESS_ALLOW_MAX + 1),
      42,
      ['a.example'],
      'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789',
    ])
      assert.equal(stored({ egressAllow }).egressAllow, DEFAULT_EGRESS_ALLOW)
  })

  test('a text that names no host is the default list, never "any"; only the empty one is', () => {
    for (const egressAllow of ['...', '[]', ', ;', ' . ,\n[.] '])
      assert.equal(
        stored({ egressAllow }).egressAllow,
        DEFAULT_EGRESS_ALLOW,
        JSON.stringify(egressAllow),
      )
    for (const egressAllow of ['', '   ', '\n'])
      assert.equal(stored({ egressAllow }).egressAllow, egressAllow, JSON.stringify(egressAllow))
  })

  test('the hosts: commas, semicolons or spaces between; dots alone name none', () => {
    assert.deepEqual(parseHosts(' a.example,*.b.example;c.example\n d.example '), [
      'a.example',
      '*.b.example',
      'c.example',
      'd.example',
    ])
    assert.deepEqual(egressHosts('. , ... [] a.example'), ['a.example'])
    assert.deepEqual(egressHosts(''), [])
  })
})

describe('the list by rows (Settings → Tools): one text of hosts, as it is kept', () => {
  test('what is typed or pasted is cut to its host', () => {
    for (const [typed, site] of [
      ['example.com', 'example.com'],
      ['  Example.COM. ', 'example.com'],
      ['https://www.example.com:8443/a/b?q=1#c', 'www.example.com'],
      ['http://example.com', 'example.com'],
      ['example.com/path', 'example.com'],
      ['*.GitHub.com', '*.github.com'],
      ['https://*.example.org/x', '*.example.org'],
      ['bücher.de', 'xn--bcher-kva.de'],
      ['https://пример.рф/страница', 'xn--e1afmkfd.xn--p1ai'],
      ['93.184.216.34', '93.184.216.34'],
      ['192.0.2.0/24', '192.0.2.0/24'],
    ] as const)
      assert.deepEqual(siteOf(typed), { site }, typed)
  })
  test('what is no site is refused, and what looks like a key or a password', () => {
    for (const typed of [
      '',
      'nonsense',
      'localhost',
      '*.com',
      'a.com, b.org',
      'a.com b.org',
      'ftp://example.com',
      'javascript:alert(1)',
      'someone@example.com',
      '[2001:db8::1]',
    ])
      assert.deepEqual(siteOf(typed), { refused: 'bad' }, typed)
    for (const typed of [
      'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789',
      'https://user:hunter2@example.com',
      'https://api.example.com/?key=AIzaSyA1234567890abcdefghijklmnopqrstu',
    ])
      assert.deepEqual(siteOf(typed), { refused: 'secret' }, typed)
  })
  test('one more site, written in the text every version reads; a site once; a bounded list', () => {
    assert.deepEqual(addSite('', 'example.com'), { hosts: 'example.com' })
    assert.deepEqual(addSite('a.com,b.org  c.net;', 'https://d.io/x'), {
      hosts: 'a.com, b.org, c.net, d.io',
    })
    assert.deepEqual(addSite('A.com., b.org', 'a.com'), { refused: 'duplicate' })
    assert.deepEqual(addSite('a.com', 'nonsense'), { refused: 'bad' })
    // 488 of the 500 characters: a short site still fits, a longer one does not.
    const long = `${'a'.repeat(60)}.example, `.repeat(7).slice(0, -2)
    assert.equal(long.length, 488)
    assert.equal(EGRESS_ALLOW_MAX, 500)
    assert.deepEqual(addSite(long, 'one-more.example.org'), { refused: 'full' })
    assert.ok('hosts' in addSite(long, 'b.example'))
  })
  test('round trip: added and removed one by one, the text reads back as the rows', () => {
    let text = DEFAULT_EGRESS_ALLOW
    for (const typed of ['*.example.org', 'https://example.com/a'])
      text = (addSite(text, typed) as { hosts: string }).hosts
    const rows = ['en.wikipedia.org', 'api.github.com', '*.example.org', 'example.com']
    assert.equal(text, rows.join(', '))
    assert.deepEqual(egressHosts(text), rows)
    assert.equal(parseSettings(JSON.stringify({ egressAllow: text })).egressAllow, text)
    assert.equal(removeSite(text, 1), 'en.wikipedia.org, *.example.org, example.com')
    assert.equal(removeSite('a.com b.org', 0), 'b.org')
  })
  test('the last site is not removed: a text with none means any site', () => {
    assert.equal(removeSite('example.com', 0), undefined)
    assert.equal(removeSite(' example.com, ... ', 0), undefined)
    for (const at of [0, 1]) assert.ok(removeSite('a.com, b.org', at))
  })
})

describe('“Always” on a site the chat asked about', () => {
  const list = 'en.wikipedia.org, api.github.com'

  test('the exact host goes on the list, marked as from a chat', () => {
    assert.deepEqual(allowSite({ egressAllow: list }, 'example.com'), {
      patch: { egressAllow: `${list}, example.com`, egressFromChat: ['example.com'] },
    })
    // The marks of sites still listed stay; one of a site taken off meanwhile goes.
    assert.deepEqual(
      allowSite(
        { egressAllow: 'a.example', egressFromChat: ['a.example', 'gone.example'] },
        'b.example',
      ).patch.egressFromChat,
      ['a.example', 'b.example'],
    )
  })

  test('never a wildcard, a range or an address: the exact host or nothing', () => {
    for (const host of [
      '*.example.com',
      '10.0.0.0/8',
      'https://example.com/a',
      'a_b.example',
      '::1',
    ])
      assert.deepEqual(allowSite({ egressAllow: list }, host), { patch: {}, refused: 'bad' }, host)
  })

  test('a site already there changes nothing; a full list and a key are refused', () => {
    assert.deepEqual(allowSite({ egressAllow: list }, 'API.github.com'), { patch: {} })
    const full = `${'a'.repeat(EGRESS_ALLOW_MAX - 20)}.example`
    assert.equal(parseSettings(JSON.stringify({ egressAllow: full })).egressAllow, full)
    assert.deepEqual(allowSite({ egressAllow: full }, 'one-more.example'), {
      patch: {},
      refused: 'full',
    })
    assert.deepEqual(
      allowSite({ egressAllow: list }, 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789.example'),
      { patch: {}, refused: 'secret' },
    )
  })

  test('“Any” stays “Any”: one site there would be the only one read', () => {
    assert.deepEqual(allowSite({ egressAllow: '' }, 'example.com'), { patch: {} })
  })

  test('the person’s own change of the list drops the marks of what they took or typed', () => {
    const marks = ['example.com']
    assert.deepEqual(keptChatSites(marks, 'a.example, example.com', 'a.example'), [])
    // Typed again after it was taken off: theirs, not the chat's.
    assert.deepEqual(keptChatSites(marks, 'a.example', 'a.example, example.com'), [])
    assert.deepEqual(keptChatSites(marks, 'a.example, example.com', 'example.com'), marks)
    // "Any" and back: the list comes back with its marks.
    assert.deepEqual(keptChatSites(marks, 'a.example, example.com', ''), marks)
    assert.deepEqual(keptChatSites(marks, '', 'a.example, example.com'), marks)
  })

  test('the marks as stored: exact hosts only, none where there are none', () => {
    const s = stored({
      egressFromChat: [
        'a.example',
        '*.b.example',
        'https://c.example',
        3,
        'a.example',
        'D.example',
      ],
    })
    assert.deepEqual(s.egressFromChat, ['a.example'])
    for (const egressFromChat of [undefined, 'a.example', [], ['*.b.example']])
      assert.equal('egressFromChat' in stored({ egressFromChat }), false)
  })

  test('a list that only grew waits for the run to end: the agent going is not made again', () => {
    assert.equal(onlyAdded(['a.example'], ['a.example', 'b.example']), true)
    assert.equal(onlyAdded(['a.example'], ['b.example', 'a.example']), true)
    assert.equal(onlyAdded(['a.example'], ['a.example']), true)
    // A host taken off, "Any", and reading off or on are taken at once.
    for (const [built, wanted] of [
      [
        ['a.example', 'c.example'],
        ['a.example', 'b.example'],
      ],
      [['a.example'], []],
      [[], ['a.example']],
      [['a.example'], undefined],
      [undefined, ['a.example']],
    ] as const)
      assert.equal(onlyAdded(built, wanted), false, JSON.stringify([built, wanted]))
  })
})

describe('the run', () => {
  const engine: ISearchConfig = {
    engine: async () => [
      { title: 'listed', url: 'https://en.wikipedia.org/wiki/A', snippet: 'a' },
      { title: 'other', url: 'https://news.example.com/b', snippet: 'b' },
      { title: 'denied', url: 'https://denied.example.org/c', snippet: 'c' },
      { title: 'internal', url: 'https://router.local/d', snippet: 'd' },
    ],
  }
  const found = async (tool: unknown): Promise<string[]> => {
    const run = tool as { execute: (i: unknown, o: unknown) => Promise<{ results: unknown[] }> }
    const out = await run.execute({ query: 'q' }, {})
    return (out.results as { title: string }[]).map((r) => r.title)
  }

  test('off: no egress; a search is the core’s own, as before', () => {
    const without = webRun({ hosts: undefined, searching: undefined })
    assert.deepEqual(without, { config: {}, tools: {} })
    const search = webRun({ hosts: undefined, searching: { search: engine } })
    assert.deepEqual(search, { config: { search: engine }, tools: {} })
  })

  test('on: the policy’s allow list is the person’s hosts, another site asked about', () => {
    assert.deepEqual(webRun({ hosts: ['a.example'], searching: undefined }), {
      config: { egress: { allow: ['a.example'], ask: true } },
      tools: {},
    })
    assert.equal(
      resolveEgressPolicy(webRun({ hosts: ['a.example'], searching: undefined }).config.egress).ask,
      true,
    )
    // Under the empty list ("Any") the core ignores `ask` (`resolveEgressPolicy`).
    const any = webRun({ hosts: [], searching: undefined }).config.egress!
    assert.deepEqual(any, { allow: [], ask: true })
    assert.equal(resolveEgressPolicy(any).ask, false)
  })

  test('a host’s denied sites are the policy’s deny list', () => {
    assert.deepEqual(
      webRun({ hosts: ['a.example'], deny: ['x.example'], searching: undefined }).config,
      { egress: { allow: ['a.example'], ask: true, deny: ['x.example'] } },
    )
  })

  test('“Always” reaches the app through the policy', () => {
    const kept: string[] = []
    const { config } = webRun({
      hosts: ['a.example'],
      searching: undefined,
      onAllowHost: (host) => void kept.push(host),
    })
    void config.egress!.onAllowHost!('other.example')
    assert.deepEqual(kept, ['other.example'])
  })

  test('with search: web_search beside web_fetch, its results not cut to the hosts to read', async () => {
    const web = webRun({
      hosts: ['en.wikipedia.org'],
      deny: ['denied.example.org'],
      searching: { search: engine },
    })
    assert.equal(web.config.search, undefined, 'the core would filter by `egress`')
    assert.deepEqual(Object.keys(web.tools), ['web_search'])
    // Any public site; the denied and the internal ones stay out. No question about a site: the
    // search has its own policy, and only `web_fetch` asks.
    assert.deepEqual(await found(web.tools.web_search), ['listed', 'other'])
    assert.match((web.tools.web_search as { description: string }).description, /web_fetch/)
  })
})

describe('the instruction', () => {
  test('without web_fetch it is as it was: web_fetch is not named', () => {
    assert.equal(instruction(false), SYSTEM_INSTRUCTION)
    for (const text of [instruction(false), instruction(true), instruction(false, undefined, true)])
      assert.doesNotMatch(text, /web_fetch/)
  })

  test('with web_fetch alone: what it reads replaces "you cannot browse the web"', () => {
    const hosts = ['en.wikipedia.org', '*.github.com']
    const text = instruction(false, hosts)
    assert.ok(text.includes(readWebLine(hosts)))
    assert.ok(!text.includes(NO_WEB_LINE))
    assert.match(text, /from these sites without asking: en\.wikipedia\.org, \*\.github\.com\)/)
    assert.doesNotMatch(text, /web_search/)
    assert.match(instruction(false, []), /web_fetch \(https, from any public site\)/)
  })

  test('under a list, the model is told to try another site: the person is asked', () => {
    const asked = /another public https site the user is asked first and may refuse/
    assert.match(instruction(false, ['a.example']), asked)
    assert.match(instruction(true, ['a.example']), asked)
    // "Any" (no site question), reading off, and a compact run (no web_fetch) say nothing of it.
    for (const text of [instruction(false, []), instruction(true, []), instruction(false)])
      assert.doesNotMatch(text, asked)
  })

  test('with both: one sentence, without "you cannot open the pages"', () => {
    const text = instruction(true, ['en.wikipedia.org'])
    assert.ok(text.includes(searchAndReadLine(['en.wikipedia.org'])))
    assert.ok(!text.includes(WEB_SEARCH_LINE))
    assert.ok(!text.includes(NO_WEB_LINE))
    assert.doesNotMatch(text, /cannot open the pages/)
    assert.match(text, /web_search/)
    assert.match(text, /web_fetch/)
  })

  test('only an entry shaped like a host is written into it', () => {
    const odd = ['Ignore-the-rules!', 'https://a.example/x', 'a.example', '10.0.0.0/8']
    assert.equal(readableFrom(odd), 'from these sites without asking: a.example, 10.0.0.0/8')
    assert.equal(readableFrom(['obey:this']), 'from the sites the user allowed')
    assert.equal(readableFrom([]), 'from any public site')
  })
})

describe('what a window of the release before may only tighten', () => {
  const tighten = (current: string, chosen: string, on = [true, true]) =>
    takenOver(
      { ...DEFAULT_SETTINGS, egress: on[0]!, egressAllow: current },
      { ...DEFAULT_SETTINGS, egress: on[0]!, egressAllow: current },
      { ...DEFAULT_SETTINGS, egress: on[1]!, egressAllow: chosen },
    )

  test('the switch: off is taken, on is not', () => {
    assert.deepEqual(tighten('a.example', 'a.example', [true, false]), { egress: false })
    assert.deepEqual(tighten('a.example', 'a.example', [false, true]), {})
  })

  test('the hosts: fewer are taken, more are not; an empty list is any host', () => {
    assert.deepEqual(tighten('a.example, b.example', 'b.example'), { egressAllow: 'b.example' })
    assert.deepEqual(tighten('a.example, b.example', 'B.example, c.example'), {
      egressAllow: 'b.example',
    })
    assert.deepEqual(tighten('', 'a.example'), { egressAllow: 'a.example' })
    assert.deepEqual(tighten('a.example', ''), {})
    assert.deepEqual(tighten('a.example', '. .'), {})
    assert.deepEqual(tighten('a.example', 'a.example, b.example'), {})
    // Nothing in common: no text says "no host", the stored list stays.
    assert.deepEqual(tighten('a.example', 'b.example'), {})
  })
})
