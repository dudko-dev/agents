/**
 * Reading the web (`agent/egress.ts`): `web_fetch` under the core's egress policy from the hosts
 * the person lists, the instruction that says so only while it is on, and the search beside it,
 * whose results are not cut to those hosts.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { ISearchConfig } from '@dudko.dev/agent-web'
import {
  DEFAULT_EGRESS_ALLOW,
  EGRESS_ALLOW_MAX,
  egressHosts,
  parseHosts,
  readableFrom,
  webRun,
} from '../src/agent/egress.ts'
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

  test('on: the policy’s allow list is the person’s hosts; empty is any public host', () => {
    assert.deepEqual(webRun({ hosts: ['a.example'], searching: undefined }), {
      config: { egress: { allow: ['a.example'] } },
      tools: {},
    })
    assert.deepEqual(webRun({ hosts: [], searching: undefined }).config, { egress: { allow: [] } })
  })

  test('a host’s denied sites are the policy’s deny list', () => {
    assert.deepEqual(
      webRun({ hosts: ['a.example'], deny: ['x.example'], searching: undefined }).config,
      { egress: { allow: ['a.example'], deny: ['x.example'] } },
    )
  })

  test('with search: web_search beside web_fetch, its results not cut to the hosts to read', async () => {
    const web = webRun({
      hosts: ['en.wikipedia.org'],
      deny: ['denied.example.org'],
      searching: { search: engine },
    })
    assert.equal(web.config.search, undefined, 'the core would filter by `egress`')
    assert.deepEqual(Object.keys(web.tools), ['web_search'])
    // Any public site; the denied and the internal ones stay out.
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
    assert.match(text, /only from these sites: en\.wikipedia\.org, \*\.github\.com/)
    assert.doesNotMatch(text, /web_search/)
    assert.match(instruction(false, []), /web_fetch \(https, from any public site\)/)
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
    assert.equal(readableFrom(odd), 'only from these sites: a.example, 10.0.0.0/8')
    assert.equal(readableFrom(['obey:this']), 'only from the sites the user allowed')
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
