// The one-time move of the previous release's data (nine IndexedDB databases and a few localStorage
// keys) into the new store, in a real Chromium. The previous release's own code (`__old`: the core's
// file system, sessions, runs, vault, the chat history - web/legacy/entry.ts) writes the old data;
// the NEXT release's code (`__next`: the same sources with the versions the app switch sets) is what
// must still work after the move.
import { createHash } from 'node:crypto'
import { expect, ORIGIN, test } from './helpers.ts'

/** What the move writes, to read back through the ports (`snapshot` in web/page.ts). */
const WANT = {
  sessions: ['chat-1', 'chat-big', 'empty'],
  runs: ['run-live', 'run-done'],
  kv: [
    'models',
    'settings',
    'lesson-undo',
    'legacy.agent-app-chats.chats',
    'legacy.agent-app-files.files',
    'legacy.agent-app-skills.files',
    'legacy.agent-app-lessons.files',
    'legacy.agent-app-voices.clips',
    'legacy.agent-app.sessions',
    'legacy.agent-app.runs',
    'legacy.agent-app.files',
    'legacy.agent-app-memory.facts',
    'legacy.agent-app-models.models',
    'legacy.agent-app-knowledge.vectors',
    'legacy.localStorage.settings',
  ],
  files: ['workspace', 'voices', 'core'],
}

test.describe('the previous release is shut out, the data is moved, the keys stay usable', () => {
  test('every old store is moved, and each one reads back as it was', async ({ lab }) => {
    await lab.evaluate(() => __old.seed())
    const got = await lab.evaluate(
      async ({ name, want }) => {
        const backend = await __lib.IndexedDbStorage.open(name, { broadcast: false })
        const report = await __lib.move.moveFromIdb({
          backend,
          parseSkill: __old.parseSkillMarkdown,
        })
        const snap = (await __lib.snapshot(backend, want)) as any
        return { report, snap, done: await __lib.move.isMoveComplete(backend) }
      },
      { name: 'agent-app-store', want: WANT },
    )
    // Every store reconciled: the same count and the same hash on both sides.
    expect(got.report.alreadyComplete).toBe(false)
    expect(got.report.createdDatabases).toEqual([])
    for (const s of got.report.stores) {
      expect(s.sourceCount, s.store).toBe(s.targetCount)
      expect(s.sourceHash, s.store).toBe(s.targetHash)
      expect(s.sourceCount, s.store).toBe(s.migrated + s.carried)
      expect(s.rewritten, s.store).toBe(0)
      for (const [group, r] of Object.entries<any>(s.rows)) {
        expect(r.found, `${s.store} ${group}`).toBe(r.expected)
        expect(r.others, `${s.store} ${group}`).toBe(0)
      }
    }
    const by = Object.fromEntries(got.report.stores.map((s: any) => [s.store, s]))
    expect(
      Object.fromEntries(
        Object.entries<any>(by).map(([k, s]) => [k, [s.records, s.migrated, s.carried, s.kept]]),
      ),
    ).toEqual({
      'agent-app-chats.chats': [3, 3, 0, 0],
      'agent-app.sessions': [3, 3, 0, 0],
      'agent-app.runs': [2, 2, 0, 0],
      'agent-app-files.files': [4, 4, 0, 0],
      'agent-app.files': [0, 0, 0, 0],
      'agent-app-skills.files': [3, 2, 1, 0],
      'agent-app-lessons.files': [5, 3, 2, 0],
      'agent-app-memory.facts': [2, 2, 0, 0],
      'agent-app-models.models': [1, 1, 0, 0],
      'agent-app-voices.clips': [1, 1, 0, 0],
      'agent-app-knowledge.vectors': [6, 5, 0, 1],
      'localStorage.settings': [2, 2, 0, 0],
    })
    expect(got.done).toBe(true)
    const snap = got.snap

    // The chats: ids by the contract's rules, the order of the messages, the usage.
    const chats = snap.chats
    expect(Object.keys(chats).sort()).toHaveLength(3)
    const one = chats['chat-1']
    expect(one.head).toMatchObject({
      title: 'First chat',
      createdAt: 1000,
      contentAt: 5000,
      usage: { inputTokens: 3, outputTokens: 4 },
    })
    expect(one.messages.map((m: any) => [m.msgId, m.ord, m.json.content])).toEqual([
      ['m1', 1, 'hello'],
      ['m2', 2, 'hi there'],
    ])
    const odd = chats['chat-odd'].messages
    expect(odd.map((m: any) => m.ord)).toEqual([1, 2, 3, 4])
    const ids = odd.map((m: any) => m.msgId)
    expect(ids[0]).toMatch(/^legacy-[a-z2-7]{52}$/)
    expect(ids[1]).toBe('dup')
    expect(ids[2]).toBe('dup~2')
    expect(ids[3]).toBe('bad%01id') // the id with a control character: the contract's encoding
    expect(odd[3].legacyKey).toBe('bad\u0001id')
    expect(odd.map((m: any) => m.json.id)).toEqual(ids)
    // A chat whose id has a control character is held under its encoded id, with the key it had.
    const controlChat = Object.values<any>(chats).find((c) => c.head.legacyKey === 'bad\u0002chat')
    expect(controlChat).toBeTruthy()

    // The transcripts: 3 messages of the big session survive (a call is bounded in size).
    expect(snap.sessions['chat-1'].map((r: any) => r.json.content)).toEqual(['hello', 'hi there'])
    expect(snap.sessions['chat-big'].map((r: any) => r.json.content.length)).toEqual([
      1_500_000, 1_500_000, 5,
    ])
    expect(snap.sessions.empty).toEqual([])

    // The runs: only the one that can go on is resumable.
    expect(snap.runs['run-live']).toMatchObject({
      status: 'executing',
      resumable: true,
      sessionId: 'chat-1',
    })
    expect(snap.runs['run-done']).toMatchObject({ status: 'complete', resumable: false })

    // The workspace: bytes and type; the big file is a blob.
    const ws = Object.fromEntries(snap.files.workspace.map((f: any) => [f.path, f]))
    expect(Object.keys(ws).sort()).toEqual(['/big.bin', '/img/p.png', '/notes/a.md', '/notes/b.md'])
    expect(ws['/notes/a.md']).toMatchObject({ mime: 'text/markdown', encoding: 'utf8', size: 5 })
    expect(Buffer.from(ws['/notes/a.md'].inline, 'base64').toString()).toBe('alpha')
    expect(ws['/img/p.png']).toMatchObject({ mime: 'image/png', encoding: 'base64', size: 7 })
    expect(ws['/big.bin']).toMatchObject({ size: 200_000, inline: null })
    const big = Buffer.from(Uint8Array.from({ length: 200_000 }, (_, i) => i % 251))
    expect(ws['/big.bin'].sha256).toBe(createHash('sha256').update(big).digest('hex'))

    // The lessons and skills: one row each, what the old reader showed; the undo record by name.
    expect(snap.lessons).toHaveLength(1)
    expect(snap.lessons[0]).toMatchObject({
      id: 'be-brief',
      json: {
        name: 'be-brief',
        description: 'Keep answers short',
        content: 'Answer in one line.',
        origin: { kind: 'learned', at: 77, revision: 2 },
      },
    })
    expect(snap.kv['lesson-undo'].map((r: any) => [r.key, r.json.content])).toEqual([
      ['be-brief', 'older text'],
    ])
    expect(snap.skills).toHaveLength(1)
    expect(snap.skills[0].json).toEqual({
      name: 'my-skill',
      description: 'Does a thing',
      content: 'Steps go here.',
      files: [{ path: 'refs/a.md', content: 'reference text' }],
    })

    // The facts, the models, the voice.
    expect(snap.memory.map((r: any) => r.id)).toEqual(['f_1', 'f_2'])
    expect(snap.memory[1].json).toEqual({
      id: 'f_2',
      text: 'works at night',
      at: 6,
      edited: 7,
      by: 'assistant',
    })
    expect(snap.kv.models).toHaveLength(1)
    expect(snap.kv.models[0]).toMatchObject({
      key: 'openai',
      json: { provider: 'openai', overrides: { fast: 'gpt-mini' }, imageModel: 'img-1' },
    })
    expect(snap.files.voices).toHaveLength(1)
    expect(snap.files.voices[0]).toMatchObject({
      path: 'My voice',
      mime: 'audio/webm',
      encoding: 'base64',
      size: 5,
    })
    expect(Buffer.from(snap.files.voices[0].inline, 'base64')).toEqual(Buffer.from([1, 2, 3, 4, 5]))

    // The vectors move with the model flag: the index's model, the vectors of THAT model only (a
    // text made twice is one vector), the floats as little-endian bytes. The documents and chunks
    // of the index are not moved.
    expect(snap.vectors.model).toEqual({ model: 'embed-small' })
    expect(snap.vectors.items.map((v: any) => [v.textHash, v.dim]).sort()).toEqual([
      ['h1', 3],
      ['h2', 3],
      ['h3', 3],
    ])
    const h2 = snap.vectors.items.find((v: any) => v.textHash === 'h2')
    expect(
      Array.from(new Float32Array(new Uint8Array(Buffer.from(h2.vec, 'base64')).buffer)),
    ).toEqual([0.5, -1, 4])

    // The settings: verbatim; the time of the last backup as a number.
    expect(snap.kv.settings.map((r: any) => [r.key, r.json])).toEqual([
      ['app', { v: 5, theme: 'dark', autoScroll: false, servers: [] }],
      ['last-backup', 1_700_000_000_000],
      ['previous-window', expect.any(String)],
    ])

    // What the ports have no place for is carried whole: exactly these, and nothing else.
    const carried = (ns: string): string[] => (snap.kv[ns] ?? []).map((r: any) => r.key).sort()
    expect({
      chats: carried('legacy.agent-app-chats.chats'),
      files: carried('legacy.agent-app-files.files'),
      skills: carried('legacy.agent-app-skills.files'),
      lessons: carried('legacy.agent-app-lessons.files'),
      voices: carried('legacy.agent-app-voices.clips'),
    }).toEqual({
      chats: ['leftover:s:chat-odd'],
      files: [
        'leftover:s:default:/big.bin',
        'leftover:s:default:/img/p.png',
        'leftover:s:default:/notes/a.md',
        'leftover:s:default:/notes/b.md',
      ],
      skills: ['value:s:default:/other/SKILL.md'],
      lessons: [
        'value:s:default:/lessons/be-brief/notes.txt',
        'value:s:default:/lessons/broken/SKILL.md',
      ],
      voices: ['leftover:s:My voice'],
    })
    // Nothing the old stores held that the app shows is among them: a chat's unknown field and
    // the ids it had (`@ids`), a voice's `savedAt`, a file's time - and the records the old reader
    // skipped (a folder without a skill in it, a stray file, a skill not named as its folder).
    expect(snap.kv['legacy.agent-app-chats.chats'][0].json).toEqual({
      '@ids': [{ index: 2, id: 'dup' }],
      '@nulls': ['source'],
      pinned: true,
    })
    expect(snap.kv['legacy.agent-app-voices.clips'][0].json).toEqual({ savedAt: 55 })
  })
})

test.describe('files: the old time, and the order', () => {
  test('the old modified time stays beside the file, with what the file was; oldest written first', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const got = await lab.evaluate(async (want) => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      const rows = (await __lib.snapshot(backend, want)) as any
      const headers: any[] = []
      for (const f of rows.files.workspace) {
        const h = (await backend.call('files.list', { ns: 'workspace', prefix: f.path })) as any
        headers.push(h.items.find((i: any) => i.path === f.path))
      }
      return { rows, headers }
    }, WANT)
    const left = Object.fromEntries(
      got.rows.kv['legacy.agent-app-files.files'].map((r: any) => [r.key, r.json]),
    )
    const sha = async (text: string): Promise<string> =>
      createHash('sha256').update(text).digest('hex')
    // The old time (the shape the Flutter move leaves too) and what the file was at the move.
    expect(left['leftover:s:default:/notes/a.md']).toEqual({
      updatedAt: 3000,
      '@moved': { size: 5, sha256: await sha('alpha') },
    })
    expect(left['leftover:s:default:/img/p.png'].updatedAt).toBe(1000)
    expect(left['leftover:s:default:/big.bin']).toMatchObject({ updatedAt: 2000 })
    expect(left['leftover:s:default:/notes/b.md'].updatedAt).toBe(4000)
    // `@moved` is the file's own size and sha256 as the new store holds them (an inline file has its
    // bytes in the row, a blob its sha256 in the header): a later restore of the dates tells a file
    // that was changed since (another sha256) from one that was not.
    for (const f of got.rows.files.workspace) {
      const sha = f.inline
        ? createHash('sha256').update(Buffer.from(f.inline, 'base64')).digest('hex')
        : f.sha256
      expect(left[`leftover:s:default:${f.path}`]['@moved'], f.path).toEqual({
        size: f.size,
        sha256: sha,
      })
    }
    // The files were written oldest first: the order of the new store's sequence numbers is the
    // order of the old times, so a "newest first" list keeps its order.
    const bySeq = [...got.headers].sort((a, b) => a.changeSeq - b.changeSeq).map((h) => h.path)
    expect(bySeq).toEqual(['/img/p.png', '/big.bin', '/notes/a.md', '/notes/b.md'])
  })
})

test.describe('the keys', () => {
  test('the vault is never read nor changed by the move, and still works at the next release', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const before = await lab.evaluate(async () => ({
      keys: await __old.dumpStore('agent-app', 'keys'),
      secrets: await __old.dumpStore('agent-app', 'secrets'),
      read: await __old.keys.read(),
    }))
    expect(before.keys).toHaveLength(1)
    expect(before.secrets.length).toBeGreaterThanOrEqual(3)
    expect(before.read.openai).toBe('sk-test-openai')

    const out = await lab.evaluate(async () => {
      __lib.spy.install()
      __lib.spy.clear()
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      const touched = [...__lib.spy.log.stores]
      return {
        touched,
        keys: await __old.dumpStore('agent-app', 'keys'),
        secrets: await __old.dumpStore('agent-app', 'secrets'),
      }
    })
    // Not one transaction of the move names `keys` or `secrets` of any database.
    expect(out.touched.filter((t: string) => /:(.*,)?(keys|secrets)(,|$)/.test(t))).toEqual([])
    // The rows are as they were.
    expect(out.keys).toEqual(before.keys)
    expect(out.secrets).toEqual(before.secrets)
    // The core is at version 4 now; the next release's code reads every secret it wrote...
    const next = await lab.evaluate(async () => ({
      read: await __next.keys.read(),
      written: await __next.keys.write('after'),
      reread: await __next.keys.read(),
    }))
    expect(next.read).toEqual(before.read)
    expect(next.written).toEqual({
      anthropic: 'sk-new-after',
      token: '{"access_token":"tok-after"}',
    })
    expect(next.reread.token).toBe('{"access_token":"tok-after"}')
    // ...and the previous release's cannot (it is shut out: a VersionError, not a wrong answer).
    const old = await lab.evaluate(async () => __old.tryOpenAll())
    expect(old['agent-app']).toBe('VersionError')
  })

  test('after a move that failed past the bump, the keys and the old data are still there', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const failed = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      try {
        // The old databases are bumped at the start; the move dies a few calls into the first store.
        await __lib.move.moveFromIdb({
          backend: __lib.crashAfter(backend, 12),
          parseSkill: __old.parseSkillMarkdown,
        })
        return 'finished'
      } catch (e: any) {
        return String(e.message)
      }
    })
    expect(failed).toMatch(/injected failure/)
    const after = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      return {
        complete: await __lib.move.isMoveComplete(backend),
        keys: await __next.keys.read(),
        written: await __next.keys.write('fallback'),
        // The fallback: the old data, read by the next release's code at the bumped versions.
        old: await __next.readOldData(),
        previous: await __old.tryOpenAll(),
        next: await __next.tryOpenAll(),
      }
    })
    expect(after.complete).toBe(false)
    expect(after.keys.openai).toBe('sk-test-openai')
    expect(after.keys.headers).toBe('{"authorization":"Bearer abc"}')
    expect(after.written.anthropic).toBe('sk-new-fallback')
    expect(after.old.chats).toEqual(['bad\u0002chat', 'chat-1', 'chat-odd'])
    expect(after.old.session).toEqual([
      { role: 'user', content: 'hello', ts: 1 },
      { role: 'assistant', content: 'hi there', ts: 2 },
    ])
    expect(after.old.files).toEqual(['/big.bin', '/img/p.png', '/notes/a.md', '/notes/b.md'])
    // The previous release is out of all nine; the next release is in all nine.
    expect(Object.values(after.previous)).toEqual(Array(9).fill('VersionError'))
    expect(Object.values(after.next)).toEqual(Array(9).fill('ok'))
  })
})

test.describe('shutting the previous release out', () => {
  test('before the move the previous release opens all nine; after it, none', async ({ lab }) => {
    await lab.evaluate(() => __old.seed())
    const before = await lab.evaluate(() => __old.tryOpenAll())
    expect(Object.values(before)).toEqual(Array(9).fill('ok'))
    await lab.evaluate(async (name) => {
      const backend = await __lib.IndexedDbStorage.open(name, { broadcast: false })
      await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
    }, 'agent-app-store')
    const after = await lab.evaluate(() => __old.tryOpenAll())
    expect(after).toEqual({
      'agent-app': 'VersionError',
      'agent-app-files': 'VersionError',
      'agent-app-lessons': 'VersionError',
      'agent-app-skills': 'VersionError',
      'agent-app-chats': 'VersionError',
      'agent-app-models': 'VersionError',
      'agent-app-memory': 'VersionError',
      'agent-app-voices': 'VersionError',
      'agent-app-knowledge': 'VersionError',
    })
    // The old data is not changed: the next release's code reads every record it had.
    const old = await lab.evaluate(() => __next.readOldData())
    expect(old.chats).toHaveLength(3)
    const versions = await lab.evaluate(async () =>
      Object.fromEntries((await indexedDB.databases()).map((d) => [d.name, d.version])),
    )
    expect(versions).toMatchObject({
      'agent-app': 4,
      'agent-app-files': 4,
      'agent-app-lessons': 4,
      'agent-app-skills': 4,
      'agent-app-chats': 2,
      'agent-app-models': 2,
      'agent-app-memory': 2,
      'agent-app-voices': 2,
      'agent-app-knowledge': 3,
    })
  })

  test('a database that was not there is made empty at the next version, and the move is complete', async ({
    lab,
  }) => {
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const report = await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      return {
        report,
        done: await __lib.move.isMoveComplete(backend),
        previous: await __old.tryOpenAll(),
        rows: await __lib.snapshot(backend, {
          sessions: [],
          runs: [],
          kv: ['settings'],
          files: [],
        }),
      }
    })
    expect(out.report.createdDatabases).toHaveLength(9)
    expect(out.report.stores.every((s: any) => s.records === 0 && s.sourceCount === 0)).toBe(true)
    expect(out.done).toBe(true)
    // A tab of the previous release that has not written yet is shut out of a database that did
    // not exist: it cannot start writing where the move will never look again.
    expect(Object.values(out.previous)).toEqual(Array(9).fill('VersionError'))
    // No settings were set: no row of settings is made.
    expect((out.rows as any).kv).toEqual({})
  })

  test('a connection of an older build that does not let go is reported, and the move goes on when it does', async ({
    lab,
    labTab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const other = await labTab()
    // A tab of a build that does not close its connection when asked.
    await other.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const r = indexedDB.open('agent-app-chats', 1)
          r.onsuccess = () => {
            ;(globalThis as any).__held = r.result
            r.result.onversionchange = () => {} // never closes
            resolve()
          }
          r.onerror = () => reject(r.error)
        }),
    )
    await lab.evaluate(() => {
      ;(globalThis as any).__blockedDbs = []
      ;(globalThis as any).__move = (async () => {
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        return __lib.move.moveFromIdb({
          backend,
          parseSkill: __old.parseSkillMarkdown,
          hooks: { onBlocked: (db: string) => (globalThis as any).__blockedDbs.push(db) },
        })
      })()
    })
    await lab.waitForFunction(() => (globalThis as any).__blockedDbs.length > 0)
    expect(await lab.evaluate(() => (globalThis as any).__blockedDbs)).toEqual(['agent-app-chats'])
    // Nothing is moved while it waits; then the other tab closes and the move completes.
    await other.evaluate(() => (globalThis as any).__held.close())
    const report = await lab.evaluate(() => (globalThis as any).__move)
    expect(report.stores.every((s: any) => s.sourceHash === s.targetHash)).toBe(true)
  })

  test('a connection to an old database lost during the move stops it, and it can be run again', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const detached: string[] = []
      let first: string
      try {
        await __lib.move.moveFromIdb({
          backend,
          parseSkill: __old.parseSkillMarkdown,
          hooks: {
            onDetached: (db: string) => detached.push(db),
            // While the first store is moved, another tab deletes a database the move reads later.
            onProgress: (p: any) => {
              if (p.store === 'agent-app-chats.chats' && p.done === 1) {
                void indexedDB.deleteDatabase('agent-app-voices')
              }
            },
          },
        })
        first = 'finished'
      } catch (e: any) {
        first = e.name
      }
      // Run again (the deleted database is a new, empty one): it completes.
      const report = await __lib.move.moveFromIdb({
        backend,
        parseSkill: __old.parseSkillMarkdown,
      })
      return {
        first,
        detached,
        again: report.stores.map((s: any) => s.outcome),
        done: await __lib.move.isMoveComplete(backend),
      }
    })
    expect(out.first).toBe('MoveDetached')
    expect(out.detached).toEqual(['agent-app-voices'])
    expect(out.done).toBe(true)
  })

  test('after @complete the old data is not opened at all', async ({ lab }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      __lib.spy.install()
      __lib.spy.clear()
      const again = await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      return { again, opens: [...__lib.spy.log.opens], stores: [...__lib.spy.log.stores] }
    })
    expect(out.again.alreadyComplete).toBe(true)
    expect(out.again.stores.every((s: any) => s.outcome === 'alreadyDone')).toBe(true)
    expect(
      out.opens.filter(
        (o: string) => o.startsWith('agent-app') && !o.startsWith('agent-app-store'),
      ),
    ).toEqual([])
  })
  test('without Web Locks the move does not run, and no old database is opened', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      __lib.spy.install()
      __lib.spy.clear()
      Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true })
      let failure: string | null = null
      try {
        await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      } catch (e: any) {
        failure = e.name
      }
      delete (navigator as any).locks
      return {
        failure,
        opens: [...__lib.spy.log.opens],
        complete: await __lib.move.isMoveComplete(backend),
        versions: await __old.tryOpenAll(),
      }
    })
    expect(out.failure).toBe('MoveUnavailable')
    expect(
      out.opens.filter(
        (o: string) => o.startsWith('agent-app') && !o.startsWith('agent-app-store'),
      ),
    ).toEqual([])
    expect(out.complete).toBe(false)
    // The previous release still opens every database: nothing was bumped.
    expect(Object.values(out.versions).every((v) => v === 'ok')).toBe(true)
  })

  test('a finished move is told so even where there are no Web Locks', async ({ lab }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true })
      try {
        return await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      } finally {
        delete (navigator as any).locks
      }
    })
    expect(out.alreadyComplete).toBe(true)
  })

  test('a connection the browser closes (site data cleared) stops the move as a lost connection', async ({
    lab,
    context,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'the database is taken away with the DevTools protocol')
    await lab.evaluate(() => __old.seed())
    await lab.evaluate(() => {
      const g = globalThis as any
      g.__detached = []
      g.__atProgress = false
      let release: () => void = () => {}
      const held = new Promise<void>((resolve) => (release = resolve))
      g.__release = release
      g.__run = (async () => {
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        let after: any = null
        // The new store is cleared with the rest: after that its calls go to another one, so that
        // what the move notices first is the old data's connections.
        const forwarding = {
          call: async (op: string, args: unknown) => {
            if (!g.__atProgress) return backend.call(op, args)
            await held
            after ??= await __lib.IndexedDbStorage.open('agent-app-store-after', {
              broadcast: false,
            })
            return after.call(op, args)
          },
        }
        try {
          await __lib.move.moveFromIdb({
            backend: forwarding,
            parseSkill: __old.parseSkillMarkdown,
            hooks: {
              onDetached: (db: string) => g.__detached.push(db),
              onProgress: (p: any) => {
                if (p.store === 'agent-app-chats.chats' && p.done === 1) g.__atProgress = true
              },
            },
          })
          return 'finished'
        } catch (e: any) {
          return e.name
        }
      })()
    })
    await lab.waitForFunction(() => (globalThis as any).__atProgress === true)
    const cdp = await context.newCDPSession(lab)
    await cdp.send('Storage.clearDataForOrigin', { origin: ORIGIN, storageTypes: 'indexeddb' })
    await lab.waitForFunction(() => (globalThis as any).__detached.length > 0)
    await lab.evaluate(() => (globalThis as any).__release())
    expect(await lab.evaluate(() => (globalThis as any).__run)).toBe('MoveDetached')
  })
})

test.describe('consent: the move chooses nothing for the person', () => {
  const settingsOf = (lab: import('@playwright/test').Page, text: string | null) =>
    lab.evaluate(async (text) => {
      if (text === null) localStorage.removeItem('agent-app:settings')
      else localStorage.setItem('agent-app:settings', text)
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      const rows = (await backend.call('kv.list', { ns: 'settings' })) as any
      return rows.items.map((r: any) => [r.key, r.json])
    }, text)

  test('settings that never set an approval mode give none: no default is written', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const text = JSON.stringify({ v: 5, theme: 'dark', servers: [] })
    const rows = await settingsOf(lab, text)
    const app = rows.find((r: any) => r[0] === 'app')[1]
    expect('approvalMode' in app).toBe(false)
    expect(app).toEqual(JSON.parse(text))
    // And the text as it was converted, for what an older window changes afterwards.
    expect(rows.find((r: any) => r[0] === 'previous-window')[1]).toBe(text)
  })

  test('an approval mode the person chose is kept as it is, whatever it is', async ({ lab }) => {
    await lab.evaluate(() => __old.seed())
    for (const mode of ['ask-writes', 'auto', 'ask-all', 'something-new']) {
      // (a fresh store each time)
      const text = JSON.stringify({ v: 5, approvalMode: mode })
      const rows = await lab.evaluate(
        async ({ text, name }) => {
          localStorage.setItem('agent-app:settings', text)
          const backend = await __lib.IndexedDbStorage.open(name, { broadcast: false })
          await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
          return ((await backend.call('kv.get', { ns: 'settings', key: 'app' })) as any).json
        },
        { text, name: `consent-${mode}` },
      )
      expect(rows).toEqual({ v: 5, approvalMode: mode })
    }
  })

  test('an old settings version is not migrated, and a false stays false', async ({ lab }) => {
    await lab.evaluate(() => __old.seed())
    const old = { operator: 'someone', autoScroll: false, notify: false, v: 2 }
    const rows = await settingsOf(lab, JSON.stringify(old))
    expect(rows.find((r: any) => r[0] === 'app')[1]).toEqual(old)
  })

  test('no settings at all give no row, and the MCP list and the other keys are not touched', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const before = await lab.evaluate(() => ({ ...localStorage }))
    const rows = await settingsOf(lab, null)
    expect(rows.map((r: any) => r[0])).toEqual(['last-backup'])
    // Nor a row of what was carried: a key that was not set is not a record.
    const carried = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      return (await backend.call('kv.list', { ns: 'legacy.localStorage.settings' })) as any
    })
    expect(carried.items).toEqual([])
    const after = await lab.evaluate(() => ({ ...localStorage }))
    const { 'agent-app:settings': _gone, ...rest } = before
    expect(after).toEqual(rest)
    expect(after['agent-app:mcp-servers']).toBe(before['agent-app:mcp-servers'])
    // The MCP list is not in the new store.
    const inStore = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      return JSON.stringify(
        await __lib.snapshot(backend, {
          sessions: [],
          runs: [],
          kv: ['settings', 'mcp'],
          files: [],
        }),
      )
    })
    expect(inStore).not.toContain('srv1')
  })

  test('settings that are not an object, and text that is not JSON, are kept whole and never used', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    expect((await settingsOf(lab, '[1,2]')).map((r: any) => r[0])).toEqual(['last-backup'])
    const carried = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      return (await backend.call('kv.list', { ns: 'legacy.localStorage.settings' })) as any
    })
    expect(carried.items.map((r: any) => r.json)).toEqual(['[1,2]'])
  })
  test('a last-backup that is not a time, and settings that are not JSON, are kept whole and never used', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const bad = ['"soon"', '-5', 'null', '{"at":1}', 'not json']
    for (const [i, text] of bad.entries()) {
      const out = await lab.evaluate(
        async ({ text, name }) => {
          localStorage.setItem('agent-app:last-backup', text)
          localStorage.setItem('agent-app:settings', '{oops')
          const backend = await __lib.IndexedDbStorage.open(name, { broadcast: false })
          await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
          const used = (await backend.call('kv.list', { ns: 'settings' })) as any
          const carried = (await backend.call('kv.list', {
            ns: 'legacy.localStorage.settings',
          })) as any
          return {
            used: used.items.map((r: any) => r.key),
            carried: carried.items.map((r: any) => r.json).sort(),
          }
        },
        { text, name: `bad-${i}` },
      )
      expect(out.used, text).toEqual([])
      expect(out.carried, text).toEqual([text, '{oops'].sort())
    }
  })
})

test.describe('resuming, and one move at a time', () => {
  test('a crash at any point is picked up where it stopped, and the result is the same', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async (want) => {
      const snapshotOf = async (name: string, crashes: number[]) => {
        const backend = await __lib.IndexedDbStorage.open(name, { broadcast: false })
        const failures: string[] = []
        for (const n of crashes) {
          try {
            await __lib.move.moveFromIdb({
              backend: __lib.crashAfter(backend, n),
              parseSkill: __old.parseSkillMarkdown,
              checkpointRecords: 2,
            })
            failures.push('finished')
          } catch (e: any) {
            failures.push(e.name === 'Error' ? 'crashed' : e.name)
          }
        }
        const report = await __lib.move.moveFromIdb({
          backend,
          parseSkill: __old.parseSkillMarkdown,
          checkpointRecords: 2,
        })
        return {
          snap: await __lib.snapshot(backend, want),
          failures,
          ok: report.stores.every(
            (s: any) => s.outcome === 'alreadyDone' || s.sourceHash === s.targetHash,
          ),
          rewritten: report.stores.reduce((n: number, s: any) => n + s.rewritten, 0),
        }
      }
      const whole = await snapshotOf('whole', [])
      const cut = await snapshotOf('cut', [4, 11, 30, 61, 100, 160, 240, 400])
      return { whole, cut }
    }, WANT)
    expect(out.cut.failures.filter((f: string) => f === 'crashed').length).toBeGreaterThan(3)
    expect(out.cut.ok).toBe(true)
    expect(out.cut.rewritten).toBe(0)
    expect(out.cut.snap).toEqual(out.whole.snap)
  })

  test('a row that does not read back as it was planned is written again, and the result is right', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async (want) => {
      const run = async (name: string, wrap: boolean) => {
        const backend = await __lib.IndexedDbStorage.open(name, { broadcast: false })
        const report = await __lib.move.moveFromIdb({
          backend: wrap ? __lib.tamper(backend, 'memory.put', 1) : backend,
          parseSkill: __old.parseSkillMarkdown,
        })
        return { report, snap: await __lib.snapshot(backend, want) }
      }
      const whole = await run('clean', false)
      const mended = await run('mended', true)
      const facts = (r: any) =>
        r.report.stores.find((s: any) => s.store === 'agent-app-memory.facts')
      return {
        whole: facts(whole),
        mended: facts(mended),
        same: JSON.stringify(whole.snap) === JSON.stringify(mended.snap),
      }
    }, WANT)
    expect(out.whole.rewritten).toBe(0)
    expect(out.mended.rewritten).toBe(1)
    expect(out.mended.sourceHash).toBe(out.mended.targetHash)
    expect(out.same).toBe(true)
  })

  test('a store that never reads back stops the move: nothing is marked done, and the next start finishes it', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      let failure: any = null
      try {
        await __lib.move.moveFromIdb({
          backend: __lib.tamper(backend, 'memory.put', null),
          parseSkill: __old.parseSkillMarkdown,
        })
      } catch (e: any) {
        failure = { name: e.name, stores: e.report?.stores?.map((s: any) => s.store) }
      }
      const complete = await __lib.move.readCompleted(backend)
      const state = (store: string) => backend.call('importState.get', { store })
      const afterFailure = {
        factsDone: ((await state('idb:agent-app-memory.facts')) as any)?.done ?? null,
        modelsDone: ((await state('idb:agent-app-models.models')) as any)?.done ?? null,
      }
      const report = await __lib.move.moveFromIdb({
        backend,
        parseSkill: __old.parseSkillMarkdown,
      })
      return {
        failure,
        complete,
        afterFailure,
        after: await __lib.move.readCompleted(backend),
        facts: report.stores.find((s: any) => s.store === 'agent-app-memory.facts'),
      }
    })
    expect(out.failure?.name).toBe('MoveMismatch')
    expect(out.complete).toBeNull()
    expect(out.afterFailure.factsDone).not.toBe(true)
    // The stores before the failed one are done; the ones after it were never reached.
    expect(out.afterFailure.modelsDone).not.toBe(true)
    expect(out.after).not.toBeNull()
    expect(out.facts.sourceHash).toBe(out.facts.targetHash)
  })

  test('a row the move wrote for a record the old store lost since is removed - and no other row', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async (want) => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      // A run that dies on the very last write: everything moved, `@complete` not written.
      let died = false
      try {
        await __lib.move.moveFromIdb({
          backend: {
            call: (op: string, a: any) =>
              op === 'importState.set' && a.store === 'idb:@complete'
                ? Promise.reject(new Error('crash'))
                : backend.call(op, a),
          },
          parseSkill: __old.parseSkillMarkdown,
        })
      } catch {
        died = true
      }
      const midway = await __lib.move.isMoveComplete(backend)
      // The app's own row (nothing of the old data), and a person deleting a chat and a file.
      await backend.call('chats.put', { id: 'app-own', title: 'mine', createdAt: 1, contentAt: 1 })
      await __next.mutate.deleteChat('chat-1')
      await __next.mutate.deleteFile('/notes/a.md')
      const report = await __lib.move.moveFromIdb({
        backend,
        parseSkill: __old.parseSkillMarkdown,
      })
      const snap = (await __lib.snapshot(backend, want)) as any
      return {
        died,
        midway,
        report,
        chats: Object.keys(snap.chats).sort(),
        files: snap.files.workspace.map((f: any) => f.path),
        sessionsKept: snap.sessions['chat-1'].length,
      }
    }, WANT)
    expect(out.died).toBe(true)
    expect(out.midway).toBe(false)
    const by = Object.fromEntries(out.report.stores.map((s: any) => [s.store, s]))
    expect(by['agent-app-chats.chats'].removed).toBe(1)
    expect(by['agent-app-files.files'].removed).toBe(2) // the file and its leftover row
    // The chat the person deleted is gone, the app's own row is there (and told), the other chats stay.
    expect(out.chats).toHaveLength(3)
    expect(out.chats).toContain('app-own')
    expect(out.chats).not.toContain('chat-1')
    expect(by['agent-app-chats.chats'].notes.join('\n')).toMatch(/1 more than this store made/)
    expect(out.files).toEqual(['/big.bin', '/img/p.png', '/notes/b.md'])
    // (the transcript of the deleted chat is the `sessions` store's: it is its own record there)
    expect(out.sessionsKept).toBe(2)
  })

  test('two tabs: one moves, the other waits for it and finds it done', async ({ lab, labTab }) => {
    await lab.evaluate(() => __old.seed())
    const other = await labTab()
    await lab.evaluate(() => {
      ;(globalThis as any).__first = (async () => {
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        return __lib.move.moveFromIdb({
          backend,
          parseSkill: __old.parseSkillMarkdown,
          // Under the lock, before the old data is touched: long enough for the other tab to ask.
          freezeOldTabs: async () => {
            ;(globalThis as any).__inside = true
            await __lib.t.sleep(700)
          },
        })
      })()
    })
    await lab.waitForFunction(() => (globalThis as any).__inside === true)
    const second = await other.evaluate(async () => {
      let waited = false
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const report = await __lib.move.moveFromIdb({
        backend,
        parseSkill: __old.parseSkillMarkdown,
        hooks: { onWaiting: () => (waited = true) },
      })
      return { waited, report }
    })
    const first = await lab.evaluate(() => (globalThis as any).__first)
    expect(first.alreadyComplete).toBe(false)
    expect(first.stores.every((s: any) => s.outcome === 'migrated')).toBe(true)
    // The second tab said it was waiting, and found every store done.
    expect(second.waited).toBe(true)
    expect(second.report.alreadyComplete).toBe(true)
    expect(second.report.stores.every((s: any) => s.outcome === 'alreadyDone')).toBe(true)
  })
  test('after a crash the stores that were done are not moved again, and the finished move holds one fingerprint', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const run = async (name: string, crash: boolean) => {
        const backend = await __lib.IndexedDbStorage.open(name, { broadcast: false })
        if (crash) {
          try {
            await __lib.move.moveFromIdb({
              backend,
              parseSkill: __old.parseSkillMarkdown,
              hooks: {
                onProgress: (p: any) => {
                  if (p.store === 'agent-app.runs' && p.done === 1) throw new Error('crash')
                },
              },
            })
          } catch {
            // the crash
          }
        }
        const report = await __lib.move.moveFromIdb({
          backend,
          parseSkill: __old.parseSkillMarkdown,
        })
        return {
          outcomes: Object.fromEntries(report.stores.map((s: any) => [s.store, s.outcome])),
          complete: await __lib.move.readCompleted(backend),
        }
      }
      return { whole: await run('one', false), cut: await run('two', true) }
    })
    expect(out.cut.outcomes['agent-app-chats.chats']).toBe('alreadyDone')
    expect(out.cut.outcomes['agent-app.sessions']).toBe('alreadyDone')
    expect(out.cut.outcomes['agent-app.runs']).toBe('migrated')
    expect(out.whole.complete.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(out.cut.complete).toEqual(out.whole.complete)
  })

  test('a move that stopped goes on from the place it saved', async ({ lab }) => {
    await lab.evaluate(async () => {
      await __old.seed()
      await __old.mutate.addFacts(40)
    })
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('resume', { broadcast: false })
      const opts = { parseSkill: __old.parseSkillMarkdown, checkpointRecords: 5 }
      try {
        await __lib.move.moveFromIdb({
          ...opts,
          backend,
          hooks: {
            onProgress: (p: any) => {
              // the place is saved after record 30; this stops at 32
              if (p.store === 'agent-app-memory.facts' && p.done === 32) throw new Error('crash')
            },
          },
        })
      } catch {
        // the crash
      }
      const counted = __lib.count(backend)
      const report = await __lib.move.moveFromIdb({ ...opts, backend: counted.backend })
      return {
        puts: counted.calls['memory.put'],
        facts: report.stores.find((s: any) => s.store === 'agent-app-memory.facts'),
      }
    })
    // 42 facts: the 12 after the saved place are written again, not the 30 before it.
    expect(out.puts).toBeGreaterThanOrEqual(10)
    expect(out.puts).toBeLessThanOrEqual(14)
    expect(out.facts.records).toBe(42)
    expect(out.facts.rewritten).toBe(0)
    expect(out.facts.sourceHash).toBe(out.facts.targetHash)
  })

  test('an old store that changed since the move stopped starts over, and the lost record goes', async ({
    lab,
  }) => {
    await lab.evaluate(async () => {
      await __old.seed()
      await __old.mutate.addFacts(40)
    })
    await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('changed', { broadcast: false })
      try {
        await __lib.move.moveFromIdb({
          backend,
          parseSkill: __old.parseSkillMarkdown,
          checkpointRecords: 5,
          hooks: {
            onProgress: (p: any) => {
              if (p.store === 'agent-app-memory.facts' && p.done === 32) throw new Error('crash')
            },
          },
        })
      } catch {
        // the crash
      }
    })
    // While the move is stopped, the person edits one fact and deletes another, both before the
    // place that was saved (the database is at the next release's version by now).
    await lab.evaluate(async () => {
      await __next.mutate.changeFact('g_03', 'changed text')
      await __next.mutate.changeFact('g_04', null)
    })
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('changed', { broadcast: false })
      const report = await __lib.move.moveFromIdb({
        backend,
        parseSkill: __old.parseSkillMarkdown,
        checkpointRecords: 5,
      })
      return {
        facts: report.stores.find((s: any) => s.store === 'agent-app-memory.facts'),
        changed: await backend.call('memory.get', { id: 'g_03' }),
        gone: await backend.call('memory.get', { id: 'g_04' }),
        kept: await backend.call('memory.get', { id: 'g_05' }),
      }
    })
    expect(out.facts.records).toBe(41)
    expect(out.facts.rewritten).toBe(0)
    expect(out.facts.removed).toBe(1)
    expect(out.facts.sourceHash).toBe(out.facts.targetHash)
    expect((out.changed as any).json.text).toBe('changed text')
    expect(out.gone).toBeNull()
    expect((out.kept as any).json.text).toBe('fact 05')
  })

  test('another move completed while this one worked: this one stops and writes nothing more', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const held = __lib.gate(backend, (op: string) => op === 'memory.put')
      const running = __lib.move.moveFromIdb({
        backend: held.backend,
        parseSkill: __old.parseSkillMarkdown,
        checkpointRecords: 1,
      })
      await held.reached
      // Another run says the move is complete (it has no fingerprint to give).
      await __lib.move.markMoveComplete(backend)
      held.release()
      const report = await running
      const models = (await backend.call('kv.list', { ns: 'models' })) as any
      return {
        report,
        models: models.items.length,
        complete: await __lib.move.readCompleted(backend),
      }
    })
    expect(out.report.alreadyComplete).toBe(false)
    expect(out.report.stores.flatMap((s: any) => s.notes).join('\n')).toMatch(
      /another move completed/,
    )
    // The stores after the one it was at are not written, and the other's marker is not replaced.
    expect(out.models).toBe(0)
    expect(out.complete).toEqual({ none: true })
  })

  test('another move completed in the last moment: the marker of the other stays', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      // Held after the last store was saved done: the only thing left is the marker.
      const held = __lib.gate(
        backend,
        (op: string, a: any) =>
          op === 'importState.set' && a.store === 'idb:localStorage.settings' && a.done === true,
      )
      const running = __lib.move.moveFromIdb({
        backend: held.backend,
        parseSkill: __old.parseSkillMarkdown,
      })
      await held.reached
      await __lib.move.markMoveComplete(backend)
      // From here on the old data must not be opened or read: the last look is a look at it too.
      __lib.spy.install()
      __lib.spy.clear()
      held.release()
      const report = await running
      const touched = __lib.spy.log.stores.map((t: string) => t.split(':')[0])
      return { report, complete: await __lib.move.readCompleted(backend), touched }
    })
    expect(
      out.touched.filter((n: string) => n.startsWith('agent-app') && n !== 'agent-app-store'),
    ).toEqual([])
    expect(out.complete).toEqual({ none: true })
    expect(out.report.stores.flatMap((s: any) => s.notes).join('\n')).toMatch(
      /another move completed/,
    )
  })

  test('another move completed while the last look read the old data: the marker of the other stays', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      // Held right after the first guard of the last look has read "not complete": the look then
      // reads the old data, and the guard that follows it (the one before the marker) is the only
      // one that can see the other move.
      let armed = false
      const held = __lib.gate(backend, (op: string, a: any) => {
        if (op === 'importState.set' && a.store === 'idb:localStorage.settings' && a.done === true)
          armed = true
        return armed && op === 'importState.get' && String(a.store).endsWith(':@complete')
      })
      const running = __lib.move.moveFromIdb({
        backend: held.backend,
        parseSkill: __old.parseSkillMarkdown,
      })
      await held.reached
      await __lib.move.markMoveComplete(backend)
      held.release()
      const report = await running
      return { report, complete: await __lib.move.readCompleted(backend) }
    })
    expect(out.complete).toEqual({ none: true })
    expect(out.report.stores.flatMap((s: any) => s.notes).join('\n')).toMatch(
      /another move completed/,
    )
  })

  test('a store another move finished is not moved by this one, and the call never answers as if complete', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const held = __lib.gate(backend, (op: string) => op === 'memory.put')
      const running = __lib.move.moveFromIdb({
        backend: held.backend,
        parseSkill: __old.parseSkillMarkdown,
        checkpointRecords: 1,
      })
      await held.reached
      await backend.call('importState.set', {
        store: 'idb:agent-app-memory.facts',
        lastKey: null,
        done: true,
      })
      held.release()
      // The other move finished a store, not the whole: this one stops, and says it is not complete.
      let thrown: any = null
      try {
        await running
      } catch (e: any) {
        thrown = { name: e.name, notes: e.report.stores.flatMap((s: any) => s.notes) }
      }
      const models = (await backend.call('kv.list', { ns: 'models' })) as any
      return {
        thrown,
        models: models.items.length,
        complete: await __lib.move.readCompleted(backend),
      }
    })
    expect(out.thrown.name).toBe('MoveIncomplete')
    expect(out.thrown.notes.join('\n')).toMatch(/another move finished "agent-app-memory.facts"/)
    expect(out.models).toBe(0)
    expect(out.complete).toBeNull()
  })

  test('a row that is not there after it was written is told: nothing is marked done', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    // `memory` rows are listed by the ports, `runs` are not: both must be told when one is missing.
    for (const op of ['memory.put', 'runs.save']) {
      const out = await lab.evaluate(async (op) => {
        const backend = await __lib.IndexedDbStorage.open(`gone-${op}`, { broadcast: false })
        let failure: string | null = null
        try {
          await __lib.move.moveFromIdb({
            backend: __lib.tamper(backend, op, null, true),
            parseSkill: __old.parseSkillMarkdown,
          })
        } catch (e: any) {
          failure = e.name
        }
        return { failure, complete: await __lib.move.readCompleted(backend) }
      }, op)
      expect(out.failure, op).toBe('MoveMismatch')
      expect(out.complete, op).toBeNull()
    }
  })
})

test.describe('the search index and the new store that has a model already', () => {
  test('vectors of another model in the new store stay in the old database; its model is not changed', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      await backend.call('vectors.setModel', { model: 'another-model' })
      const report = await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      return {
        report: report.stores.find((s: any) => s.store === 'agent-app-knowledge.vectors'),
        model: await backend.call('vectors.model', {}),
        items: ((await backend.call('vectors.list', {})) as any).items,
      }
    })
    expect(out.model).toEqual({ model: 'another-model' })
    expect(out.items).toEqual([])
    expect(out.report.kept).toBe(6)
    expect(out.report.migrated).toBe(0)
    expect(out.report.notes.join('\n')).toMatch(/another model/)
  })

  // A run that dies on the very last write (everything moved, `@complete` not written), then
  // "Search by meaning" turned off in an old tab, then the move again.
  const droppedAfterMove = (
    lab: import('@playwright/test').Page,
    o: { own?: boolean; old?: boolean; renamed?: boolean },
  ) =>
    lab.evaluate(async ({ own, old, renamed }) => {
      await __old.seed()
      const backend = await __lib.IndexedDbStorage.open('dropped', { broadcast: false })
      // A backend without the optional operation, as the contract says it.
      const given = {
        call: (op: string, a: any) =>
          old && op === 'vectors.forget'
            ? Promise.reject(
                Object.assign(new Error('not implemented: vectors.forget'), {
                  code: 'invalid_argument',
                }),
              )
            : backend.call(op, a),
      }
      await __lib.move
        .moveFromIdb({
          backend: {
            call: (op: string, a: any) =>
              op === 'importState.set' && a.store === 'idb:@complete'
                ? Promise.reject(new Error('crash'))
                : backend.call(op, a),
          },
          parseSkill: __old.parseSkillMarkdown,
        })
        .catch(() => {})
      const midway = await backend.call('vectors.model', {})
      if (own) {
        await backend.call('vectors.put', {
          model: 'embed-small',
          items: [{ textHash: 'own', dim: 1, vec: 'AACAPw==' }],
        })
      }
      // The new store's vectors are another model's by now, and there is none of them.
      if (renamed) await backend.call('vectors.setModel', { model: 'another' })
      await __old.oldTab.dropVectors()
      await __lib.move.moveFromIdb({ backend: given, parseSkill: __old.parseSkillMarkdown })
      return {
        midway,
        complete: await __lib.move.isMoveComplete(backend),
        model: await backend.call('vectors.model', {}),
        hashes: ((await backend.call('vectors.list', {})) as any).items.map((v: any) => v.textHash),
      }
    }, o)

  test('the old index dropped after the move saw it: the vectors go, and the model’s name with them', async ({
    lab,
  }) => {
    const out = await droppedAfterMove(lab, {})
    expect(out.midway).toEqual({ model: 'embed-small' })
    expect(out.complete).toBe(true)
    expect(out.model).toEqual({ model: null })
    expect(out.hashes).toEqual([])
  })

  test('a vector the move did not write keeps the name, and stays', async ({ lab }) => {
    const out = await droppedAfterMove(lab, { own: true })
    expect(out.model).toEqual({ model: 'embed-small' })
    expect(out.hashes).toEqual(['own'])
  })

  test('a name the move did not set is left, with no vector under it', async ({ lab }) => {
    const out = await droppedAfterMove(lab, { renamed: true })
    expect(out.complete).toBe(true)
    expect(out.model).toEqual({ model: 'another' })
  })

  test('a backend without `vectors.forget` keeps the name, and the move completes', async ({
    lab,
  }) => {
    const out = await droppedAfterMove(lab, { old: true })
    expect(out.complete).toBe(true)
    expect(out.model).toEqual({ model: 'embed-small' })
    expect(out.hashes).toEqual([])
  })
})

test.describe('what is left of the old stores in the new one', () => {
  test('"Delete everything" deletes the carried rows with the store, and they are listed by the ports', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      const list = async (ns: string) =>
        ((await backend.call('kv.list', { ns })) as any).items.length
      const before = {
        chats: await list('legacy.agent-app-chats.chats'),
        files: await list('legacy.agent-app-files.files'),
        state: await list('move~state'),
      }
      await backend.close()
      await __lib.IndexedDbStorage.deleteDatabase('agent-app-store')
      const again = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      return {
        before,
        existedAfter: (await indexedDB.databases()).some((d) => d.name === 'agent-app-store'),
        after: {
          chats: await (async () =>
            ((await again.call('kv.list', { ns: 'legacy.agent-app-chats.chats' })) as any).items
              .length)(),
          files: await (async () =>
            ((await again.call('kv.list', { ns: 'legacy.agent-app-files.files' })) as any).items
              .length)(),
          complete: await __lib.move.isMoveComplete(again),
        },
      }
    })
    expect(out.before.chats).toBe(1)
    expect(out.before.files).toBe(4)
    expect(out.before.state).toBeGreaterThan(0)
    // The store is a new, empty one: nothing carried, and the move is not complete in it.
    expect(out.after).toEqual({ chats: 0, files: 0, complete: false })
  })
})

test.describe('a run is resumable as the core resumes it', () => {
  // The flag the move writes (`runs.listInterrupted` offers what it says) must be the rule the
  // core applies when a resume STARTS (`resolveResume`): not complete, a plan, a trace, steps left or
  // an Orchestrator run, and an attempt that is a whole number from 1 (or none). A run offered and
  // then refused is what a person must never meet.
  const CASES: [string, string, boolean][] = [
    ['a run with steps left', '(s) => {}', true],
    [
      'an Orchestrator run with none left',
      '(s) => { s.remaining = []; s.orchestrator = {} }',
      true,
    ],
    ['no steps left and no Orchestrator', '(s) => { s.remaining = [] }', false],
    ['a failed run with steps left', "(s) => { s.status = 'failed' }", true],
    ['a complete run', "(s) => { s.status = 'complete' }", false],
    ['an attempt of 0', '(s) => { s.attempt = 0 }', false],
    ['an attempt that is not a whole number', '(s) => { s.attempt = 1.5 }', false],
    ['an attempt of 2', '(s) => { s.attempt = 2 }', true],
    ['no plan', '(s) => { delete s.plan }', false],
    ['no trace', '(s) => { delete s.trace }', false],
    ['remaining that is not a list', '(s) => { s.remaining = 5 }', false],
  ]
  test('every case is what resolveResume says', async ({ lab }) => {
    const out = await lab.evaluate(
      async (cases) => {
        for (const [i, [, change]] of cases.entries()) {
          await __old.mutate.putRun(`case-${i}`, new Function(`return (${change})`)())
        }
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
        const flags: boolean[] = []
        for (const i of cases.keys()) {
          const run = (await backend.call('runs.get', { runId: `case-${i}` })) as any
          flags.push(run.resumable)
        }
        const offered = ((await backend.call('runs.listInterrupted', {})) as any).items.map(
          (r: any) => r.runId,
        )
        return { flags, offered }
      },
      CASES.map(([name, change, want]) => [name, change, want] as [string, string, boolean]),
    )
    CASES.forEach(([name, , want], i) => expect(out.flags[i], name).toBe(want))
    // ...and the port offers the same ones, nothing else of the seeded.
    expect([...out.offered].sort()).toEqual(
      CASES.flatMap(([, , want], i) => (want ? [`case-${i}`] : [])).sort(),
    )
  })
})
