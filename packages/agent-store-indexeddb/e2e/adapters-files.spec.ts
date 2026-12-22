// The app's file systems and voice clips on the storage ports (`apps/app/src/storage/files.ts`,
// `notebook.ts`, `voices.ts`) against what they stand for - the core's IndexedDB file system under
// the app's own classes (`Workspace`, `SkillsStore`, `LessonsStore`) and the functions of
// `voice-clone/clips.ts` - in a real browser: the same calls go to both, and what each answers and
// what other tabs hear is compared.
//
// The intended differences (each is a test below, and a line of the pull request):
//  - text is stored as UTF-8: a lone surrogate comes back as U+FFFD;
//  - base64 content is stored as its bytes: it comes back in its usual form, and what is no base64
//    is refused;
//  - the file system of skills and of lessons holds only the files a skill and a lesson are made
//    of, and writes `SKILL.md` back from what it says;
//  - removing a lesson announces one file less (its `.origin.json` goes with its `SKILL.md`);
//  - a file the move carried has the time of the move.
import { expect, test } from './helpers.ts'

test.describe('files, skills, lessons, voices: the same calls, the same answers', () => {
  test('the workspace: writes, reads, listings, deletes, the size cap, its events', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.filePair('ws')
      return { old: await __ad.fileScript(p.old), port: await __ad.fileScript(p.port) }
    })
    expect(out.port).toEqual(out.old)
    const said = Object.fromEntries(out.old.said)
    expect(said.everything.length).toBe(8)
    expect(said['too large'].error).toBe('Error')
    expect(out.old.failures).toEqual([{ path: '/huge', problem: 'too-large' }])
  })

  test('two tabs: what one writes the other reads, and hears which file', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    for (const side of ['old', 'port'] as const) {
      await other.evaluate(async (side) => __ad.hear(`${side}-tabs`), side)
    }
    await adapters.evaluate(async () => {
      const p = await __ad.filePair('tabs')
      for (const files of [p.old, p.port]) {
        await files.write('/a', 'one')
        await files.write('/b', __ad.filled(200_000))
        await files.delete('/a')
      }
    })
    const read = await other.evaluate(async () => {
      const p = await __ad.filePair('tabs')
      return { old: await __ad.filesOf(p.old), port: await __ad.filesOf(p.port) }
    })
    expect(read.port).toEqual(read.old)
    expect(read.old.map((f: any) => f.path)).toEqual(['/b'])
    await expect.poll(() => other.evaluate(async () => __ad.heardOf('port-tabs').length)).toBe(3)
    const heard = await other.evaluate(async () => ({
      old: __ad.heardOf('old-tabs'),
      port: __ad.heardOf('port-tabs'),
    }))
    expect(heard.port).toEqual(heard.old)
  })

  for (const kind of ['skills', 'lessons'] as const) {
    test(`${kind}: the app's store says the same over both, and the other tabs hear the same`, async ({
      adapters,
      adaptersTab,
    }) => {
      const other = await adaptersTab()
      for (const side of ['old', 'port'] as const) {
        await other.evaluate(async (name) => __ad.hear(name), `${side}-${kind}`)
      }
      const out = await adapters.evaluate(async (kind) => {
        const p = await __ad.bookPair(kind, kind)
        const script = kind === 'skills' ? __ad.skillScript : __ad.lessonScript
        return { old: await script(p.old), port: await script(p.port) }
      }, kind)
      expect(out.port).toEqual(out.old)
      expect(JSON.stringify(out.old)).toContain(kind === 'skills' ? 'ref/a.md' : 'changed steps')
      await other.waitForTimeout(500)
      const heard = await other.evaluate(async (kind) => {
        const of = (name: string) => __ad.heardOf(name).map((n: any) => [n.kind, n.op, n.key])
        return { old: of(`old-${kind}`), port: of(`port-${kind}`) }
      }, kind)
      // A lesson's row holds its two files: they go in one write, so the file system finds no
      // `.origin.json` left to delete, and says nothing of one.
      const origin = (n: string[]) => n[1] === 'delete' && !!n[2]?.endsWith('/.origin.json')
      expect(heard.old.filter(origin).length).toBe(kind === 'lessons' ? 1 : 0)
      expect(heard.port).toEqual(heard.old.filter((n: string[]) => !origin(n)))
      expect(heard.old.length).toBeGreaterThan(5)
    })
  }

  test('one lesson written by two tabs at once: neither write of a file of it is lost', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    await adapters.evaluate(async () => {
      const p = await __ad.bookPair('race', 'lessons')
      await p.port().write('/lessons/one/SKILL.md', '---\nname: one\ndescription: d\n---\n0')
    })
    // One tab writes the text, the other the origin: two files of one lesson, one row of the ports.
    const write = (page: typeof adapters, what: 'text' | 'origin') =>
      page.evaluate(async (what) => {
        const p = await __ad.bookPair('race', 'lessons')
        const files = p.port()
        const lost: number[] = []
        for (let i = 1; i <= 40; i += 1) {
          const path = `/lessons/one/${what === 'text' ? 'SKILL.md' : '.origin.json'}`
          await files.write(
            path,
            what === 'text'
              ? `---\nname: one\ndescription: d\n---\n${i}`
              : JSON.stringify({ kind: 'learned', revision: i }),
          )
          // Only this tab writes this file: it reads back what it wrote, whatever the other does.
          const back = (await files.read(path))!.content
          const got =
            what === 'text' ? Number(back.trim().split('\n').pop()) : JSON.parse(back).revision
          if (got !== i) lost.push(i)
        }
        return lost
      }, what)
    const [text, origin] = await Promise.all([write(adapters, 'text'), write(other, 'origin')])
    expect({ text, origin }).toEqual({ text: [], origin: [] })
  })

  test('voice clips: kept, read back, forgotten', async ({ adapters }) => {
    const out = await adapters.evaluate(async () => {
      const backend = await __ad.IndexedDbStorage.open('store-clips', { broadcast: false })
      const sides = { old: __ad.oldClips, port: __ad.portClips(backend) }
      const out: any = {}
      for (const [side, clips] of Object.entries(sides) as [string, any][]) {
        const said: unknown[] = []
        const look = async (name: string) => {
          const clip = await clips.keptClip(name)
          return clip ? [clip.type, await __ad.sumOf(clip)] : null
        }
        said.push(await look('Mine'))
        said.push(
          await clips.keepClip('Mine', new Blob([__ad.filled(200_000)], { type: 'audio/wav' })),
        )
        said.push(await clips.keepClip('untyped', new Blob([__ad.filled(3)])))
        said.push(await clips.keepClip('a name, with: signs/ and ünï', new Blob(['x'])))
        said.push(await look('Mine'), await look('untyped'))
        said.push(await look('a name, with: signs/ and ünï'))
        await clips.forgetClip('Mine')
        await clips.forgetClip('never')
        said.push(await look('Mine'))
        out[side] = said
      }
      return out
    })
    expect(out.port).toEqual(out.old)
    expect(out.old[4]).toEqual(['audio/wav', expect.stringMatching(/^200000:/)])
  })

  test('the previous release wrote them and the move carried them: read back the same', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const old = {
        files: new __ad.VirtualFileSystem({ dbName: 'agent-app-files' }),
        skills: new __ad.VirtualFileSystem({ dbName: 'agent-app-skills' }),
        lessons: new __ad.VirtualFileSystem({ dbName: 'agent-app-lessons' }),
      }
      await old.files.write('/notes/a.md', '\ufeffalpha ünï 🎉')
      await old.files.write('/img/large.bin', __ad.filled(3_000_000, 3))
      await old.files.write(`/long/${'x'.repeat(1100)}`, 'a long path')
      const skills = new __ad.SkillsStore(old.skills, [])
      await skills.save(__ad.skillDraft('one'))
      await skills.save(__ad.skillDraft('two', { files: [] }))
      const lessons = new __ad.LessonsStore(old.lessons)
      await lessons.save(__ad.lessonOf('one'))
      await lessons.save(__ad.lessonOf('two'))
      await lessons.save(__ad.lessonOf('one', { content: __ad.CHANGED }))
      await lessons.remove('two')
      await __ad.oldClips.keepClip('Mine', new Blob([__ad.filled(100_000)], { type: 'audio/webm' }))

      const read = async (files: any, books: any, notes: any, clips: any) => ({
        files: await __ad.filesOf(files),
        skills: await __ad.skillsSaid(books),
        lessons: await __ad.lessonsSaid(notes),
        clip: await __ad.sumOf(await clips.keptClip('Mine')),
      })
      const before = await read(old.files, old.skills, old.lessons, __ad.oldClips)

      const backend = await __ad.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const report = await __ad.moveFromIdb({ backend, parseSkill: __ad.parseSkillMarkdown })
      const port = (store: any) => new __ad.VirtualFileSystem({ store })
      const after = await read(
        port(new __ad.PortVfsStore(backend, { ns: 'workspace' })),
        port(new __ad.PortSkillFiles(backend)),
        port(new __ad.PortLessonFiles(backend)),
        __ad.portClips(backend),
      )
      return { before, after, unreadable: report.unreadable.total }
    })
    expect(out.unreadable).toBe(0)
    expect(out.after).toEqual(out.before)
    expect(out.before.files.length).toBe(3)
    expect(out.before.skills.length).toBe(2)
    expect(out.before.lessons.lessons.length).toBe(1)
    expect(Object.keys(out.before.lessons.before).sort()).toEqual(['one', 'two'])
  })
})

test.describe('files: where the two differ on purpose', () => {
  test('text is UTF-8 and base64 is bytes: a lone surrogate, unpadded and broken base64', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.filePair('differ')
      const out: any = {}
      for (const side of ['old', 'port'] as const) {
        const files = p[side]
        await files.write('/half', 'a\ud800b')
        await files.write('/unpadded', 'YWI', { encoding: 'base64' })
        const broken = await __ad.outcome(() =>
          files.write('/broken', 'not base64 !', { encoding: 'base64' }).then(() => true),
        )
        out[side] = {
          half: (await files.read('/half'))!.content.charCodeAt(1),
          unpadded: (await files.read('/unpadded'))!.content,
          broken: 'ok' in (broken as object),
        }
      }
      return out
    })
    expect(out.old).toEqual({ half: 0xd800, unpadded: 'YWI', broken: true })
    expect(out.port).toEqual({ half: 0xfffd, unpadded: 'YWI=', broken: false })
  })

  test('the file system of skills holds the files of skills only, and SKILL.md by what it says', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.bookPair('only', 'skills')
      const text = '---\nname: one\nlicense: MIT\ndescription: d\n---\n\nbody\n\n'
      const out: any = {}
      for (const side of ['old', 'port'] as const) {
        const files = p[side]()
        await files.write('/one/SKILL.md', text)
        const loose = await __ad.outcome(() => files.write('/loose', 'x').then(() => true))
        out[side] = {
          text: (await files.read('/one/SKILL.md'))!.content,
          loose: 'ok' in (loose as object),
        }
      }
      return { ...out, given: text }
    })
    expect(out.old).toEqual({ text: out.given, loose: true })
    expect(out.port).toEqual({
      text: '---\nname: one\ndescription: "d"\n---\n\nbody\n',
      loose: false,
    })
  })
})
