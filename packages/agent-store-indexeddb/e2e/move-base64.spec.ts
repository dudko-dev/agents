// A file's base64 content was stored unchecked, and the previous release reads it with `atob`,
// which takes more than the canonical form. Whatever it could open must arrive, byte for byte;
// what it could not stays set aside.
import { expect, test } from './helpers.ts'

/** Content `atob` reads, in every form it takes. Built in the page, where the long ones are. */
const READABLE = [
  '/no-padding-1.b64',
  '/no-padding-2.b64',
  '/wrapped.b64',
  '/spaced.b64',
  '/spare-bits.b64',
  '/spare-bits-no-padding.b64',
  '/nothing.b64',
  '/blank.b64',
  '/big-no-padding.bin',
  '/big-wrapped.bin',
]

/** Content `atob` refuses: the previous release could not open these either. */
const UNREADABLE = [
  '/url-safe.b64',
  '/data-url.b64',
  '/padding-inside.b64',
  '/one-over.b64',
  '/half-padding.b64',
  '/bad-character.b64',
  '/no-break-space.b64',
]

// The engine decodes where it can: the same bytes as `atob`, and it judges nothing - what the
// package does not take as base64 is refused, spaces included.
test('the decoder: the bytes of atob for what is base64, null for anything else', async ({
  app,
}) => {
  const got = await app.evaluate(() => {
    const t = __lib.t
    const byAtob = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
    const taken = ['', 'YQ==', 'YWI=', 'YWJj', 'YWJ=', 'YR==', '+/+/', 'abc=']
    for (const n of [1, 2, 3, 65_535, 65_536, 65_537, 3_000_000]) taken.push(t.b64(t.bytes(n, n)))
    const refused = [
      'YWI',
      ' YWJj',
      'YWJj ',
      'YW\nJj',
      'YW=I',
      'Y===',
      '====',
      '-_8=',
      'YW!j',
      'YWJü',
      // Lengths that are a multiple of four, with what the engine's decoder passes over.
      'YQ=',
      'YWJj    ',
      'YQ==    ',
      '    YWJj',
      'AAAA A==',
      'YQ= =   ',
      'YWJjZA  ',
    ]
    return {
      native: typeof (Uint8Array as any).fromBase64,
      differ: taken.filter((s) => {
        const bytes = t.fromB64(s)
        return bytes === null || !t.equal(bytes, byAtob(s))
      }).length,
      passed: refused.filter((s) => t.fromB64(s) !== null),
    }
  })
  expect({ differ: got.differ, passed: got.passed }).toEqual({ differ: 0, passed: [] })
})

test('a base64 file the previous release could open is moved byte for byte, any other set aside', async ({
  lab,
}) => {
  const got = await lab.evaluate(
    async (paths) => {
      const big = Uint8Array.from({ length: 200_000 }, (_, i) => (i * 7) % 251)
      let binary = ''
      for (const b of big) binary += String.fromCharCode(b)
      const long = btoa(binary)
      const content: Record<string, string> = {
        '/no-padding-1.b64': 'YWI',
        '/no-padding-2.b64': 'YQ',
        '/wrapped.b64': 'YWJj\nZGVm\r\nZ2g=',
        '/spaced.b64': ' YW Jj\t\f ',
        '/spare-bits.b64': 'YWJ=',
        '/spare-bits-no-padding.b64': 'YR',
        '/nothing.b64': '',
        '/blank.b64': ' \n ',
        '/big-no-padding.bin': long.replace(/=+$/, ''),
        '/big-wrapped.bin': long.replace(/.{76}/g, '$&\n'),
        '/url-safe.b64': '-_8=',
        '/data-url.b64': 'data:image/png;base64,iVBORw0KGgo=',
        '/padding-inside.b64': 'YW=I',
        '/one-over.b64': 'YWJjZ',
        '/half-padding.b64': 'YQ=',
        '/bad-character.b64': 'YW!j',
        '/no-break-space.b64': 'YWI\u00a0',
      }
      for (const path of paths) await __old.workspace.write(path, content[path]!, 'base64')

      const sha = async (text: string): Promise<{ size: number; sha: string } | null> => {
        let decoded: string
        try {
          decoded = atob(text)
        } catch {
          return null
        }
        const bytes = Uint8Array.from(decoded, (c) => c.charCodeAt(0))
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
        return { size: bytes.length, sha: Array.from(hash).join('.') }
      }
      // What the previous release answers for each file, before anything is moved.
      const old: Record<string, unknown> = {}
      for (const path of paths) old[path] = await sha((await __old.workspace.read(path)).content)

      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const report = await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      const moved: Record<string, unknown> = {}
      for (const path of paths) {
        const file = (await backend.call('files.get', { ns: 'workspace', path })) as any
        if (!file) continue
        const data =
          file.inline ?? ((await backend.call('blobs.get', { sha256: file.sha256 })) as any).data
        moved[path] = { ...(await sha(data))!, size: file.size }
      }
      const aside = (await backend.call('kv.list', { ns: 'legacy.agent-app-files.files' })) as any
      return {
        old,
        moved,
        aside: aside.items.map((r: any) => r.key as string),
        store: report.stores.find((s: any) => s.store === 'agent-app-files.files'),
      }
    },
    [...READABLE, ...UNREADABLE],
  )

  for (const path of READABLE) {
    expect(got.old[path], path).not.toBeNull()
    expect(got.moved[path], path).toEqual(got.old[path])
  }
  for (const path of UNREADABLE) {
    expect(got.old[path], path).toBeNull()
    expect(got.moved[path], path).toBeUndefined()
    // Set aside whole, in the new store.
    expect(
      got.aside.filter((key: string) => key.includes(path)),
      path,
    ).toHaveLength(1)
  }
  expect([got.store.records, got.store.migrated, got.store.carried]).toEqual([
    READABLE.length + UNREADABLE.length,
    READABLE.length,
    UNREADABLE.length,
  ])
})

test('the decoder takes what atob takes and gives its bytes', async ({ lab }) => {
  const wrong = await lab.evaluate(() => {
    const alphabet = 'AZaz09+/===-_ \n\t\r\f\v.:\u00a0'
    let seed = 1
    const next = (n: number): number => {
      seed = (seed * 48_271) % 2_147_483_647
      return seed % n
    }
    const bad: string[] = []
    let read = 0
    for (let i = 0; i < 100_000; i += 1) {
      // Mostly the alphabet proper, so that many are read.
      const length = next(14)
      let text = ''
      for (let k = 0; k < length; k += 1) {
        text += next(4) === 0 ? alphabet[next(alphabet.length)]! : 'QUJDZGVm'[next(8)]!
      }
      let expected: string | null
      try {
        expected = atob(text)
      } catch {
        expected = null
      }
      const bytes = __lib.storedBase64ToBytes(text)
      const actual = bytes && String.fromCharCode(...bytes)
      if (expected !== null) read += 1
      if (actual !== expected) bad.push(JSON.stringify(text))
    }
    return { bad: bad.slice(0, 5), read }
  })
  expect(wrong.bad).toEqual([])
  expect(wrong.read).toBeGreaterThan(10_000)
})
