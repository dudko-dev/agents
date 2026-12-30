/**
 * A site's own headers (Settings → Tools): what is kept of one (`agent/site-keys.ts`, held to
 * the core's rules), the values in the vault and what a run gets of them (`state/site-keys.ts`),
 * and what of them a backup holds. The values here are made up; each is looked for where it must
 * not be.
 */
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import { createGuardedFetch, resolveEgressPolicy } from '@dudko.dev/agent-web'
import {
  blockedSite,
  canHaveKey,
  headerNameProblem,
  isSiteValue,
  keyHostOf,
  parseSiteKeys,
  siteKeyOf,
  type SiteKeyRecord,
} from '../src/agent/site-keys.ts'
import { BACKUP_VERSION, ENTRY } from '../src/backup/format.ts'
import { decryptKeys } from '../src/backup/keys.ts'
import { checkKeys, openBackup } from '../src/backup/read.ts'
import { restoreBackup, type RestoreChoice } from '../src/backup/restore.ts'
import { makeBackup } from '../src/backup/write.ts'
import { readZip } from '../src/files/unzip.ts'
import { DEFAULT_SETTINGS } from '../src/state/settings.ts'
import { bytesOf, World } from './helpers/backup.ts'

const data = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() {
      return data.size
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
  },
})

const { readSettings, updateSettings } = await import('../src/state/settings.ts')
const sites = await import('../src/state/site-keys.ts')

const TOKEN = 'tok-0000-not-a-real-token-0000'
const SECOND = 'second-0000-not-a-real-value-0000'
const HOST = 'api.example.com'

const record = (more: Partial<SiteKeyRecord> = {}): SiteKeyRecord => ({
  host: HOST,
  headers: ['Authorization'],
  bearer: true,
  ...more,
})

/** Whether the core takes a site with this host and these headers. */
const coreTakes = (host: string, headers: Record<string, string>): boolean => {
  try {
    resolveEgressPolicy({ siteHeaders: [{ host, headers }] })
    return true
  } catch {
    return false
  }
}

describe("the app's rules are the core's", () => {
  test('a host that can have a key is one the core takes, and no other', () => {
    const hosts = [
      'api.example.com',
      'a.b.c.example.org',
      'under_score.example.com',
      'xn--bcher-kva.example.com',
      'example.co',
      `${'a'.repeat(63)}.example.com`,
      `${'a'.repeat(64)}.example.com`,
      'localhost',
      'intranet',
      'a.localhost',
      'printer.local',
      'db.internal',
      'router.home.arpa',
      'x.lan',
      '10.0.0.1',
      '127.1',
      '93.184.216.34',
      '[::1]',
      '*.example.com',
      'example.com/path',
      'https://example.com',
      'user@example.com',
      'example.com:443',
      '-a.example.com',
      'a-.example.com',
      'a..example.com',
      '',
      'bücher.example.com',
    ]
    for (const host of hosts) assert.equal(canHaveKey(host), coreTakes(host, { 'X-A': 'v' }), host)
  })

  test("a header's name the form refuses is one the core refuses", () => {
    const names = [
      'Authorization',
      'X-Api-Key',
      'x_key',
      'Api-Version',
      'Cookie',
      'Host',
      'origin',
      'Content-Type',
      'content-length',
      'User-Agent',
      'Referer',
      'Sec-Fetch-Mode',
      'Proxy-Authorization',
      'X-Forwarded-For',
      'Access-Control-Request-Method',
      'X-HTTP-Method-Override',
      'two words',
      'colon:',
      'naïve',
      '',
      'a'.repeat(100),
      'a'.repeat(101),
    ]
    for (const name of names)
      assert.equal(headerNameProblem(name) === undefined, coreTakes(HOST, { [name]: 'v' }), name)
  })

  test("and a value: one line of printable ASCII, the core's length", () => {
    const values = [
      'v',
      ' v ',
      'a\tb',
      '',
      '   ',
      'two\nlines',
      'two\r\nlines',
      'nul\0',
      'ключ',
      'x'.repeat(8192),
      'x'.repeat(8193),
    ]
    for (const value of values)
      assert.equal(isSiteValue(value), coreTakes(HOST, { 'X-A': value }), JSON.stringify(value))
  })
})

describe('the form', () => {
  const input = (more: Partial<Parameters<typeof siteKeyOf>[0]> = {}) => ({
    host: HOST,
    bearer: true,
    token: TOKEN,
    headers: [],
    write: false,
    ...more,
  })
  const ok = (made: ReturnType<typeof siteKeyOf>) => {
    assert.ok('record' in made, JSON.stringify(made))
    return made
  }
  const why = (made: ReturnType<typeof siteKeyOf>) => ('why' in made ? made.why : 'saved')

  test('a token goes as Authorization, "Bearer " once however it was pasted', () => {
    for (const token of [TOKEN, ` ${TOKEN} `, `Bearer ${TOKEN}`, `bearer   ${TOKEN}`]) {
      const made = ok(siteKeyOf(input({ token }), []))
      assert.deepEqual(made.values, { Authorization: `Bearer ${TOKEN}` })
      assert.deepEqual(made.record, { host: HOST, headers: ['Authorization'], bearer: true })
    }
    assert.equal(why(siteKeyOf(input({ token: 'Bearer ' }), [])), 'token')
    assert.equal(why(siteKeyOf(input({ token: '' }), [])), 'token')
    assert.equal(why(siteKeyOf(input({ token: 'два слова' }), [])), 'badValue')
  })

  test('headers of its own, Authorization among them or not; a token may have headers beside it', () => {
    const custom = ok(
      siteKeyOf(
        input({
          bearer: false,
          token: '',
          headers: [
            { name: 'Authorization', value: `Basic ${SECOND}` },
            { name: ' X-Api-Version ', value: ' 2 ' },
            { name: '', value: '' },
          ],
          write: true,
        }),
        [],
      ),
    )
    assert.deepEqual(custom.record, {
      host: HOST,
      headers: ['Authorization', 'X-Api-Version'],
      write: true,
    })
    assert.deepEqual(custom.values, { Authorization: `Basic ${SECOND}`, 'X-Api-Version': '2' })
    const both = ok(siteKeyOf(input({ headers: [{ name: 'X-Team', value: 'blue' }] }), []))
    assert.deepEqual(both.record.headers, ['Authorization', 'X-Team'])
  })

  test('what is refused, and why', () => {
    const custom = (headers: { name: string; value: string }[]) =>
      why(siteKeyOf(input({ bearer: false, token: '', headers }), []))
    assert.equal(custom([]), 'noName')
    assert.equal(custom([{ name: '', value: '' }]), 'noName')
    assert.equal(custom([{ name: '', value: 'v' }]), 'noName')
    assert.equal(custom([{ name: 'X-A', value: '' }]), 'noValue')
    assert.equal(custom([{ name: 'Cookie', value: 'v' }]), 'refused')
    assert.equal(custom([{ name: 'two words', value: 'v' }]), 'badName')
    assert.equal(
      custom([
        { name: 'X-A', value: 'v' },
        { name: 'x-a', value: 'w' },
      ]),
      'twice',
    )
    assert.equal(
      custom(Array.from({ length: 21 }, (_, i) => ({ name: `X-${i}`, value: 'v' }))),
      'many',
    )
    for (const host of ['*.example.com', 'localhost', '10.0.0.1', 'not a host'])
      assert.equal(why(siteKeyOf(input({ host }), [])), 'host', host)
    assert.equal(why(siteKeyOf(input(), [record()])), 'taken')
    const many = Array.from({ length: 20 }, (_, i) => record({ host: `a${i}.example.com` }))
    assert.equal(why(siteKeyOf(input(), many)), 'full')
    // An address as it is pasted is its host.
    assert.equal(keyHostOf('https://API.example.com/v1/things?x=1'), HOST)
  })

  test('a key typed into the name field is not said back', () => {
    const made = siteKeyOf(
      input({
        bearer: false,
        headers: [{ name: 'sk-ant-api03-0000000000000000000000000000', value: 'v' }],
      }),
      [],
    )
    assert.equal(why(made), 'badName')
    assert.ok(!JSON.stringify(made).includes('sk-ant'))
  })

  test('an empty field keeps the stored value of that header, and of no other', () => {
    const before = record({ headers: ['Authorization', 'X-Team'] })
    const stored = { Authorization: `Bearer ${TOKEN}`, 'X-Team': SECOND }
    const kept = ok(
      siteKeyOf(
        input({ token: '', headers: [{ name: 'x-team', value: '' }] }),
        [before],
        before,
        stored,
      ),
    )
    assert.deepEqual(kept.values, { Authorization: `Bearer ${TOKEN}`, 'x-team': SECOND })
    // A header renamed has no value to keep.
    const renamed = siteKeyOf(
      input({ token: '', headers: [{ name: 'X-Other', value: '' }] }),
      [before],
      before,
      stored,
    )
    assert.equal(why(renamed), 'noValue')
    // A custom Authorization is not taken for a token.
    const custom = record({ bearer: false })
    assert.equal(why(siteKeyOf(input({ token: '' }), [custom], custom, stored)), 'token')
  })

  test('what is kept is what passes: the rest is dropped, no list stays no list', () => {
    assert.equal(parseSiteKeys(undefined), undefined)
    assert.equal(parseSiteKeys('api.example.com'), undefined)
    assert.deepEqual(parseSiteKeys([]), [])
    assert.deepEqual(
      parseSiteKeys([
        { host: HOST, headers: ['Authorization'], bearer: true, write: 'yes', extra: 1 },
        { host: HOST, headers: ['X-Twice'] },
        { host: '*.example.com', headers: ['X-A'] },
        { host: 'UPPER.example.com', headers: ['X-A'] },
        { host: 'b.example.com', headers: [] },
        { host: 'c.example.com', headers: ['Cookie'] },
        { host: 'd.example.com', headers: ['X-A', 'x-a'] },
        { host: 'e.example.com', headers: ['X-A'], bearer: true },
        null,
      ]),
      [
        { host: HOST, headers: ['Authorization'], bearer: true },
        { host: 'e.example.com', headers: ['X-A'] },
      ],
    )
  })
})

describe('a request the browser let nothing through of', () => {
  const failed = async (method: string, keyed = true) => {
    const get = createGuardedFetch({
      methods: ['GET'],
      siteHeaders: keyed
        ? [{ host: HOST, headers: { Authorization: `Bearer ${TOKEN}` }, write: true }]
        : [],
      fetch: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    const url = `https://${HOST}/things`
    const error = await get(url, { method }).then(
      () => assert.fail('it went through'),
      (e: Error) => e,
    )
    return { name: 'web_fetch', input: { url, method }, output: error.message, ok: false }
  }

  test('of a site with a key is said in words; a write may still have been made', async () => {
    const keys = [record({ write: true })]
    assert.deepEqual(blockedSite(await failed('GET'), keys), { host: HOST, write: false })
    assert.deepEqual(blockedSite(await failed('POST'), keys), { host: HOST, write: true })
    // As a saved chat holds it, and as the run threw it.
    const call = await failed('GET')
    assert.ok(blockedSite({ ...call, output: { message: call.output } }, keys))
  })

  test('of nothing else', async () => {
    const call = await failed('GET')
    assert.equal(blockedSite(call, []), undefined)
    assert.equal(blockedSite(call, [record({ host: 'other.example.com' })]), undefined)
    assert.equal(blockedSite({ ...call, ok: true }, [record()]), undefined)
    assert.equal(blockedSite({ ...call, name: 'fetch_other' }, [record()]), undefined)
    assert.equal(
      blockedSite({ ...call, output: 'egress denied: not listed' }, [record()]),
      undefined,
    )
    assert.ok(!String(call.output).includes(TOKEN))
  })
})

/** Every value of this device's Web Storage, as one text. */
const stored = () => [...data.values()].join('\n')

const forget = async () => {
  for (const k of readSettings().siteKeys ?? []) await sites.removeSiteKey(k.host)
  data.clear()
}

describe('the values, on this device', () => {
  beforeEach(forget)

  const keep = async (more: Partial<SiteKeyRecord> = {}) => {
    updateSettings(() => ({ egress: true }))
    await sites.saveSiteKey(record(more), { Authorization: `Bearer ${TOKEN}` })
    return record(more)
  }

  test('are in the vault: the settings have the name of the header, and no value', async () => {
    await keep()
    assert.deepEqual(readSettings().siteKeys, [record()])
    assert.ok(!stored().includes(TOKEN))
    assert.deepEqual(await sites.readSiteHeaders(record()), { Authorization: `Bearer ${TOKEN}` })
    assert.equal(await sites.hasSiteHeaders(HOST), true)
    // Not the values of a record that names other headers.
    assert.equal(await sites.readSiteHeaders(record({ headers: ['X-Api-Key'] })), undefined)
    // Nor of one that names fewer than are stored: the set is one.
    await sites.setSiteHeaders(HOST, { Authorization: `Bearer ${TOKEN}`, 'X-Team': SECOND })
    assert.equal(await sites.readSiteHeaders(record()), undefined)
  })

  test('saving a site again keeps its place in the list', async () => {
    await keep()
    await sites.saveSiteKey(record({ host: 'b.example.com' }), { Authorization: 'Bearer b' })
    await keep({ write: true })
    assert.deepEqual(
      readSettings().siteKeys?.map((k) => [k.host, k.write === true]),
      [
        [HOST, true],
        ['b.example.com', false],
      ],
    )
  })

  test("a run gets them for each request, as they are then: not after they're taken away", async () => {
    const built = await keep({ write: true })
    const part = sites.siteHeadersOf(built)
    const read = part.headers as () => Promise<Record<string, string>>
    assert.equal(part.host, HOST)
    assert.equal(part.write, true)
    assert.deepEqual(await read(), { Authorization: `Bearer ${TOKEN}` })
    // A new value is the next request's.
    await sites.saveSiteKey(built, { Authorization: `Bearer ${SECOND}` })
    assert.deepEqual(await read(), { Authorization: `Bearer ${SECOND}` })
    // Reading switched off.
    updateSettings(() => ({ egress: false }))
    await assert.rejects(read())
    updateSettings(() => ({ egress: true }))
    // The permission to change data taken back: a run made with it sends nothing.
    await sites.saveSiteKey(record(), { Authorization: `Bearer ${SECOND}` })
    await assert.rejects(read())
    // A run made without it still reads.
    const reads = sites.siteHeadersOf(record()).headers as () => Promise<Record<string, string>>
    await reads()
    await sites.saveSiteKey(built, { Authorization: `Bearer ${SECOND}` })
    assert.ok(await read())
    // The site taken off: the record first, so nothing is sent while the values are going.
    const removing = sites.removeSiteKey(HOST)
    await assert.rejects(read())
    await removing
    assert.equal(await sites.hasSiteHeaders(HOST), false)
    assert.deepEqual(readSettings().siteKeys, [])
  })

  test('the core sends nothing and says nothing of them once the site is taken off', async () => {
    const built = await keep()
    const sent: string[] = []
    const get = createGuardedFetch({
      siteHeaders: [sites.siteHeadersOf(built)],
      fetch: async (_url, init) => {
        sent.push(new Headers(init?.headers).get('authorization') ?? '')
        return new Response('ok')
      },
    })
    await get(`https://${HOST}/me`)
    assert.deepEqual(sent, [`Bearer ${TOKEN}`])
    await sites.removeSiteKey(HOST)
    await assert.rejects(get(`https://${HOST}/me`), (e: Error) => !e.message.includes(TOKEN))
    assert.equal(sent.length, 1)
  })
})

const PASS = 'a passphrase for tests only'
const ALL: RestoreChoice = {
  chats: true,
  settings: true,
  models: true,
  skills: true,
  mcp: true,
  facts: true,
  lessons: true,
  files: true,
  replaceSkills: false,
}
/** The keys alone: what is here already is left as it is. */
const NO_SETTINGS: RestoreChoice = { ...ALL, settings: false }

/** A device with one site with a key (made up), and what a backup of it is. */
const device = (more: Partial<SiteKeyRecord> = {}) => {
  const world = new World()
  world.settings = { ...DEFAULT_SETTINGS, siteKeys: [record(more)] }
  world.sites.set(HOST, { Authorization: `Bearer ${TOKEN}` })
  return world
}

const backupOf = async (world: World, passphrase?: string) => {
  const made = await makeBackup(world.source(), {
    includeFiles: false,
    appVersion: 'test',
    ...(passphrase ? { passphrase } : {}),
  })
  const archive = await bytesOf(made.parts)
  const opened = await openBackup(archive, { builtinSkills: [] })
  const entries = await readZip(archive)
  const text = entries.map((f) => new TextDecoder().decode(f.bytes)).join('\n')
  return { made, opened, entries, text }
}

const keysOf = async (opened: Awaited<ReturnType<typeof backupOf>>['opened']) => {
  assert.equal(opened.keys?.ok, true)
  const plain = await decryptKeys(opened.keys.value, PASS, opened.manifest.id)
  assert.equal(opened.settings?.ok, true)
  return checkKeys(plain, [], opened.settings.value.siteKeys)
}

describe('a backup', () => {
  test('without a passphrase has the site and no value: version 3, as before', async () => {
    const { opened, text, entries } = await backupOf(device({ write: true }))
    assert.ok(!text.includes(TOKEN))
    assert.ok(!entries.some((f) => f.name === ENTRY.keys))
    assert.equal(opened.manifest.version, 3)
    assert.equal(opened.settings?.ok, true)
    assert.deepEqual(opened.settings.value.siteKeys, [record({ write: true })])

    // Restored, the site is there and its key is not.
    const to = new World()
    await restoreBackup(opened, ALL, to.target())
    assert.deepEqual(to.settings.siteKeys, [record({ write: true })])
    assert.equal(to.sites.size, 0)
  })

  test('with one, the value is under it and nowhere else, and the file is version 4', async () => {
    const { opened, text } = await backupOf(device(), PASS)
    assert.ok(!text.includes(TOKEN))
    assert.equal(opened.manifest.version, BACKUP_VERSION)
    assert.equal(BACKUP_VERSION, 4)
    const keys = await keysOf(opened)
    assert.deepEqual(keys.siteHeaders, { [HOST]: { Authorization: `Bearer ${TOKEN}` } })

    const to = new World()
    const result = await restoreBackup(opened, { ...ALL, keys }, to.target())
    assert.deepEqual(result.keys, { ok: true, counts: { added: 1, kept: 0 } })
    assert.deepEqual(to.sites.get(HOST), { Authorization: `Bearer ${TOKEN}` })
  })

  test('with a passphrase and no site values it stays version 3', async () => {
    const world = device()
    world.sites.clear()
    const { opened } = await backupOf(world, PASS)
    assert.equal(opened.manifest.version, 3)
    assert.equal((await keysOf(opened)).siteHeaders, undefined)
  })

  test("this device's sites stay as they are, and keep their own keys", async () => {
    const { opened } = await backupOf(device({ write: true }), PASS)
    const keys = await keysOf(opened)

    const mine = new World()
    mine.settings = {
      ...DEFAULT_SETTINGS,
      siteKeys: [record(), record({ host: 'mine.example.com' })],
    }
    mine.sites.set(HOST, { Authorization: `Bearer ${SECOND}` })
    const result = await restoreBackup(opened, { ...ALL, keys }, mine.target())
    // The permission to change data was not given here: the backup does not give it.
    assert.deepEqual(mine.settings.siteKeys, [record(), record({ host: 'mine.example.com' })])
    assert.deepEqual(mine.sites.get(HOST), { Authorization: `Bearer ${SECOND}` })
    assert.deepEqual(result.keys, { ok: true, counts: { added: 0, kept: 1 } })
  })

  test('a value goes only to a site this device has, under exactly its headers', async () => {
    const { opened } = await backupOf(device(), PASS)
    const keys = await keysOf(opened)

    // The settings not restored, and no such site here: the value goes nowhere.
    const none = new World()
    await restoreBackup(opened, { ...NO_SETTINGS, keys }, none.target())
    assert.equal(none.sites.size, 0)

    // The same host, set up to send another header: not this backup's to fill.
    const other = new World()
    other.settings = { ...DEFAULT_SETTINGS, siteKeys: [record({ headers: ['X-Api-Key'] })] }
    await restoreBackup(opened, { ...NO_SETTINGS, keys }, other.target())
    assert.equal(other.sites.size, 0)

    // The same site without its key: filled, with the settings left as they are.
    const missing = new World()
    missing.settings = { ...DEFAULT_SETTINGS, siteKeys: [record()] }
    const result = await restoreBackup(opened, { ...NO_SETTINGS, keys }, missing.target())
    assert.deepEqual(result.keys, { ok: true, counts: { added: 1, kept: 0 } })
    assert.equal(missing.sites.size, 1)
  })

  test('a restore that fails half way takes its values back', async () => {
    const { opened } = await backupOf(device(), PASS)
    const keys = {
      ...(await keysOf(opened)),
      siteHeaders: {
        [HOST]: { Authorization: `Bearer ${TOKEN}` },
        'b.example.com': { Authorization: 'Bearer b' },
      },
    }
    const to = new World()
    to.settings = { ...DEFAULT_SETTINGS, siteKeys: [record(), record({ host: 'b.example.com' })] }
    to.failOn = { kind: 'site', at: 2 }
    const result = await restoreBackup(opened, { ...NO_SETTINGS, keys }, to.target())
    assert.equal(result.keys?.ok, false)
    assert.equal(to.sites.size, 0)
  })

  test("values that do not fit the backup's own sites are refused", () => {
    const plain = (siteHeaders: Record<string, Record<string, string>>) => ({
      providers: {},
      mcpHeaders: {},
      siteHeaders,
    })
    const list = [record()]
    const good = { Authorization: `Bearer ${TOKEN}` }
    assert.deepEqual(checkKeys(plain({ [HOST]: good }), [], list).siteHeaders, { [HOST]: good })
    const refused: Record<string, Record<string, string>>[] = [
      { 'evil.example.com': good },
      { [HOST]: { ...good, 'X-More': 'v' } },
      { [HOST]: { 'X-Other': 'v' } },
      { [HOST]: {} },
      { [HOST]: { Authorization: 'two\r\nlines' } },
    ]
    for (const bad of refused)
      assert.throws(() => checkKeys(plain(bad), [], list), JSON.stringify(bad))
  })

  test('a value no restore would take is left out alone, and said', async () => {
    const world = device()
    world.sites.set('orphan.example.com', { Authorization: 'Bearer orphan' })
    const { made, opened } = await backupOf(world, PASS)
    assert.deepEqual(made.leftOut, [{ kind: 'key', name: 'orphan.example.com' }])
    assert.deepEqual(Object.keys((await keysOf(opened)).siteHeaders ?? {}), [HOST])
  })
})
