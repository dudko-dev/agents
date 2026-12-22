// The file systems and the voice clips on the storage ports (`src/storage/files.ts`, `notebook.ts`,
// `voices.ts`) over the reference backend of the contract: the app's own classes on them
// (`Workspace`, `SkillsStore`, `LessonsStore`) answer as they do on the core's memory store. What
// they do in a browser - beside the old databases, from two tabs, after the move - is held by
// `packages/agent-store-indexeddb/e2e/adapters-files.spec.ts`.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { VfsSkillStore, VirtualFileSystem, type Skill } from '@dudko.dev/agent-web'
import { createMemoryBackend } from '../../../packages/agent-protocol/storage/reference/memory.ts'
import { Workspace } from '../src/files/workspace.ts'
import { LessonsStore } from '../src/memory/lesson-store.ts'
import { SkillsStore } from '../src/skills/store.ts'
import { _resetOtherTabs, freeze } from '../src/state/other-tabs.ts'
import { PortVfsStore } from '../src/storage/files.ts'
import { PortLessonFiles, PortSkillFiles } from '../src/storage/notebook.ts'
import type { PortBackend } from '../src/storage/ports.ts'
import { portClips } from '../src/storage/voices.ts'

const NS = 'workspace'
const vfsOn = (backend: PortBackend, namespace?: string) =>
  new VirtualFileSystem({
    store: new PortVfsStore(backend, { ns: NS }),
    ...(namespace ? { namespace } : {}),
  })
const bytes = (n: number, seed = 1) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) % 256)

/** What a file system says, without the times. */
const all = async (files: VirtualFileSystem) => {
  const out = []
  for (const { updatedAt, ...info } of await files.list()) {
    assert.equal(typeof updatedAt, 'number')
    out.push({ ...info, content: (await files.read(info.path))!.content })
  }
  return out
}

describe('PortVfsStore', () => {
  const script = async (files: VirtualFileSystem) => {
    const said: unknown[] = []
    said.push(await files.write('/notes/a.md', 'alpha'))
    said.push(await files.write('b.txt', '﻿with a mark, and ünï 🎉'))
    said.push(await files.write('/img/small.png', bytes(100)))
    said.push(await files.write('/img/edge.bin', bytes(65_536, 2)))
    said.push(await files.write('/img/large.bin', bytes(2_500_000, 3)))
    said.push(await files.write('/empty', ''))
    said.push(await files.writeDataUrl('/u.gif', 'data:image/gif;base64,R0lGODlhAQABAAAAACw='))
    said.push(await files.writeDataUrl('/t.csv', 'data:text/csv,a%2Cb'))
    said.push(await files.write(`/long/${'x'.repeat(1100)}`, 'a long path'))
    said.push(await files.write('/notes/a.md', 'alpha, again', { mimeType: 'text/plain' }))
    said.push(await files.readDataUrl('/u.gif'))
    said.push((await files.read('/b.txt'))!.content)
    said.push(await files.read('/nothing'))
    said.push((await files.list('/notes')).map((f) => f.path))
    said.push(await files.delete('/img/small.png'), await files.delete('/img/small.png'))
    const strip = (v: unknown) =>
      v && typeof v === 'object' && 'updatedAt' in v ? { ...v, updatedAt: 0 } : v
    return { said: said.map(strip), files: await all(files) }
  }

  test('the same calls answer the same as on the memory store', async () => {
    const memory = await script(new VirtualFileSystem({ memory: true }))
    const port = await script(vfsOn(createMemoryBackend()))
    assert.deepEqual(port, memory)
    assert.equal(memory.files.length, 8)
  })

  test('a small file is in its entry, a large one in a blob; an odd path keeps its name', async () => {
    const backend = createMemoryBackend()
    const files = vfsOn(backend)
    await files.write('/small', bytes(65_536))
    await files.write('/large', bytes(65_537))
    const entry = async (path: string) =>
      (await backend.call('files.get', { ns: NS, path })) as Record<string, unknown>
    assert.equal(typeof (await entry('/small')).inline, 'string')
    assert.equal(typeof (await entry('/large')).sha256, 'string')
    // Longer than an id of the ports may be: stored under a hash, with the path beside it.
    const path = `/long/${'x'.repeat(1100)}`
    await files.write(path, 'kept')
    assert.equal((await files.read(path))!.content, 'kept')
    const listed = (await backend.call('files.list', { ns: NS })) as {
      items: { path: string; legacyKey?: string }[]
    }
    assert.ok(listed.items.some((h) => h.legacyKey === path && h.path !== path))
    assert.equal((await files.list('/long'))[0]!.path, path)
    assert.equal(await files.delete(path), true)
  })

  test('namespaces are namespaces of the ports: the default one, and the others beside it', async () => {
    const backend = createMemoryBackend()
    await vfsOn(backend).write('/f', 'default')
    await vfsOn(backend, 'side').write('/f', 'side')
    assert.deepEqual(await all(vfsOn(backend)), await all(vfsOn(backend, 'default')))
    assert.equal((await vfsOn(backend).read('/f'))!.content, 'default')
    assert.equal((await vfsOn(backend, 'side').read('/f'))!.content, 'side')
    assert.equal((await vfsOn(backend).list()).length, 1)
    const entry = await backend.call('files.get', { ns: `${NS}.side`, path: '/f' })
    assert.ok(entry)
  })

  test('calls made without waiting land in order, across stores of one backend', async () => {
    const backend = createMemoryBackend()
    const a = vfsOn(backend)
    const b = vfsOn(backend)
    const content = bytes(3_000_000)
    const written = a.write('/f', content)
    const read = b.read('/f')
    const listed = b.list()
    const removed = a.delete('/f')
    await written
    assert.equal((await read)?.size, content.length)
    assert.equal((await listed).length, 1)
    assert.equal(await removed, true)
    assert.equal(await b.read('/f'), undefined)
  })

  test('no room is a QuotaExceededError, and the workspace says so', async () => {
    const memory = createMemoryBackend()
    const full: PortBackend = {
      call: async (op, args) => {
        if (op === 'files.put') {
          throw Object.assign(new Error('the browser has no room left'), {
            code: 'quota_exceeded',
          })
        }
        return memory.call(op, args)
      },
    }
    const files = new Workspace({ store: new PortVfsStore(full, { ns: NS }) })
    const problems: string[] = []
    files.onWriteFailure((f) => problems.push(f.problem))
    await assert.rejects(files.write('/f', 'x'), { name: 'QuotaExceededError' })
    assert.deepEqual(problems, ['quota'])
  })

  test('a file is taken as it is at the call; unpadded base64 is read as the browser reads it', async () => {
    const store = new PortVfsStore(createMemoryBackend(), { ns: NS })
    const file = {
      path: '/f',
      content: 'as it was',
      encoding: 'utf8' as 'utf8' | 'base64',
      mimeType: 'text/plain',
      size: 9,
      updatedAt: 1,
    }
    const written = store.put('default:/f', file)
    file.content = 'changed after the call'
    file.mimeType = 'text/x-later'
    await written
    const got = (await store.get('default:/f'))!
    assert.deepEqual([got.content, got.mimeType], ['as it was', 'text/plain'])
    await store.put('default:/u', { ...file, content: 'YWI', encoding: 'base64' })
    assert.equal((await store.get('default:/u'))!.content, 'YWI=')
    assert.equal(await store.get('no namespace'), undefined)
    await assert.rejects(store.put('no namespace', file), /not a key/)
  })

  test('the store lists by the paths as written, and deletes after the write made before', async () => {
    const store = new PortVfsStore(createMemoryBackend(), { ns: NS })
    const file = (path: string) => ({
      path,
      content: 'x',
      encoding: 'utf8' as const,
      mimeType: 'text/plain',
      size: 1,
      updatedAt: 1,
    })
    const long = `/long/${'x'.repeat(1100)}`
    for (const path of ['/notes/a', '/notes/b', '/notesx', long]) {
      await store.put(`default:${path}`, file(path))
    }
    const paths = async (prefix: string) => (await store.all(prefix)).map((f) => f.path).sort()
    assert.deepEqual(await paths('default:/notes/'), ['/notes/a', '/notes/b'])
    assert.deepEqual(await paths('default:/long'), [long])
    // A prefix longer than what a hashed id keeps of its path.
    assert.deepEqual(await paths(`default:${long.slice(0, 1100)}`), [long])
    assert.deepEqual(await paths('other:/'), [])
    assert.deepEqual(await paths('no namespace'), [])
    const written = store.put('default:/soon', file('/soon'))
    const deleted = store.delete('default:/soon')
    await Promise.all([written, deleted])
    assert.equal(await store.get('default:/soon'), undefined)
    await store.delete('no namespace')
  })

  test('a listing reads no file: it asks for the headers, and says what a full read says', async () => {
    const memory = createMemoryBackend()
    const calls: string[] = []
    const store = new PortVfsStore(
      {
        call: (op, args) => {
          calls.push(op)
          return memory.call(op, args)
        },
      },
      { ns: NS },
    )
    const files = new VirtualFileSystem({ store })
    await files.write('/large', bytes(100_000))
    await files.write('/small.txt', 'text, ünï')
    await files.write(`/long/${'x'.repeat(1100)}`, 'a long path')
    calls.length = 0
    const listed = await files.list()
    assert.deepEqual(calls, ['files.list'])
    assert.deepEqual(
      listed,
      (await store.all('default:'))
        .map(({ content: _, ...info }) => info)
        .sort((a, b) => a.path.localeCompare(b.path)),
    )
    assert.deepEqual(
      (await store.infos('default:/lo')).map((f) => f.path),
      [`/long/${'x'.repeat(1100)}`],
    )
    assert.deepEqual(await store.infos('no namespace'), [])
  })

  test('base64 that is none is refused; a file whose blob is gone is listed and not read', async () => {
    const memory = createMemoryBackend()
    let gone = false
    const backend: PortBackend = {
      call: async (op, args) => {
        if (op === 'blobs.get' && gone) {
          throw Object.assign(new Error('a part is gone'), { code: 'blob_missing' })
        }
        return memory.call(op, args)
      },
    }
    const files = vfsOn(backend)
    await assert.rejects(files.write('/bad', 'not base64 !', { encoding: 'base64' }))
    await files.write('/large', bytes(100_000))
    await files.write('/small', 'x')
    gone = true
    assert.equal(await files.read('/large'), undefined)
    // The listing is the entries', which hold no bytes: it names the file a read does not give.
    assert.deepEqual(
      (await files.list()).map((f) => f.path),
      ['/large', '/small'],
    )
    // It can still be removed.
    await files.delete('/large')
    assert.deepEqual(
      (await files.list()).map((f) => f.path),
      ['/small'],
    )
  })
})

describe('the skills of the person, on the ports', () => {
  const draft = (name: string, over: object = {}) => ({
    name,
    description: `what "${name}" is: quoted, with \\ and ünï`,
    content: `\n# ${name}\n\nDo this.\n---\nnot a frontmatter\n`,
    files: [
      { path: 'ref/a.md', content: 'a' },
      { path: 'z.txt', content: 'z' },
    ],
    skipped: [],
    guessed: false,
    ...over,
  })

  const script = async (files: () => VirtualFileSystem) => {
    const store = new SkillsStore(files(), ['built-in'])
    const said: unknown[] = []
    const snap = () => structuredClone(store.getSnapshot().skills)
    said.push(await store.save(draft('one')), snap())
    said.push(await store.save(draft('two', { files: [] })), snap())
    said.push(await store.save(draft('one')), await store.save(draft('built-in')))
    said.push(await store.save(draft('one', { files: [] }), { replace: true }), snap())
    const again = new SkillsStore(files(), ['built-in'])
    await again.load()
    said.push(again.getSnapshot().skills)
    await store.remove('two')
    said.push(snap())
    said.push((await files().list()).map((f) => [f.path, f.encoding, f.mimeType]))
    await store.remove('one')
    said.push(snap(), await files().list())
    return said
  }

  test('saved, replaced, read by another, removed: as over the memory store', async () => {
    const memory = new VirtualFileSystem({ memory: true })
    const backend = createMemoryBackend()
    const port = () => new VirtualFileSystem({ store: new PortSkillFiles(backend) })
    const want = await script(() => memory)
    assert.deepEqual(await script(port), want)
    assert.deepEqual((await backend.call('skills.list', {})) as object, { items: [] })
  })

  test('a row holds the skill and its files, as the move writes it', async () => {
    const backend = createMemoryBackend()
    const store = new SkillsStore(new VirtualFileSystem({ store: new PortSkillFiles(backend) }), [])
    await store.save(draft('one', { content: 'body' }))
    const row = (await backend.call('skills.get', { id: 'one' })) as { json: object }
    assert.deepEqual(row.json, {
      name: 'one',
      description: draft('one').description,
      content: 'body',
      files: draft('one').files,
    })
  })

  test('a write is seen by the read made after it; a long folder keeps its name', async () => {
    const backend = createMemoryBackend()
    const files = () => new VirtualFileSystem({ store: new PortSkillFiles(backend) })
    const written = files().write('/one/a.txt', 'a')
    const read = files().read('/one/a.txt')
    await written
    assert.equal((await read)?.content, 'a')
    const long = `/${'n'.repeat(1100)}/a.txt`
    await files().write(long, 'kept')
    assert.equal((await files().read(long))!.content, 'kept')
    assert.deepEqual(
      (await files().list()).map((f) => f.path),
      [long, '/one/a.txt'],
    )
    assert.equal(await files().delete(long), true)
    assert.equal(((await backend.call('skills.list', {})) as { items: unknown[] }).items.length, 1)
  })

  test('the store lists by the paths under a prefix', async () => {
    const store = new PortSkillFiles(createMemoryBackend())
    const files = new VirtualFileSystem({ store })
    await files.write('/one/a.txt', 'a')
    await files.write('/two/b.txt', 'b')
    assert.deepEqual(
      (await store.all('default:/two/')).map((f) => f.path),
      ['/two/b.txt'],
    )
    assert.deepEqual(await store.all('other:/'), [])
  })

  test('a file that is no part of a skill is refused', async () => {
    const files = new VirtualFileSystem({ store: new PortSkillFiles(createMemoryBackend()) })
    await assert.rejects(files.write('/loose', 'x'), /not a file of skills/)
    await assert.rejects(files.write('/one/a.bin', new Uint8Array([1])), /not a file of skills/)
    await assert.rejects(
      files.write('/one/SKILL.md', '---\nname: two\ndescription: d\n---\nx'),
      /not in its folder/,
    )
    await assert.rejects(files.write('/one/SKILL.md', 'no frontmatter'))
    assert.deepEqual(await files.list(), [])
    assert.equal(await files.delete('/loose'), false)
    assert.equal(await files.read('/one/SKILL.md'), undefined)
  })
})

const CHANGED = 'The changed steps: look twice, ask when unsure, and then change one thing.'

describe('the lessons, on the ports', () => {
  const lesson = (name: string, over: Partial<Skill> = {}): Skill => ({
    name,
    description: `how to ${name}: "quoted"`,
    content: `The steps of ${name}: first look, then decide, and only after that change it.\n\nAnd more.`,
    origin: { kind: 'learned', at: 1000, revision: 1, sources: ['a chat'] },
    ...over,
  })

  const script = async (files: () => VirtualFileSystem) => {
    _resetOtherTabs()
    const store = new LessonsStore(files())
    const said: unknown[] = []
    const snap = () => {
      const { lessons, before } = store.getSnapshot()
      return structuredClone({ lessons, before })
    }
    await store.save(lesson('one'))
    await store.save(lesson('two', { origin: { kind: 'learned', at: 2000, revision: 1 } }))
    said.push(snap())
    await store.save(lesson('one', { content: CHANGED, origin: lesson('one').origin }))
    said.push(snap(), await store.beforeOf('one'))
    said.push(await store.remove('two'), await store.remove('two'), snap())
    said.push(await store.putBack(store.getSnapshot().before.two!), snap())
    const again = new LessonsStore(files())
    said.push(await again.list())
    said.push(
      await Promise.all(
        (await files().list()).map(async (f) => [f.path, (await files().read(f.path))!.content]),
      ),
    )
    said.push(await new VfsSkillStore(files(), '/lessons').list())
    said.push(await store.clear(), snap(), await files().list())
    return said
  }

  test('saved, changed, undone, removed, forgotten: as over the memory store', async () => {
    const memory = new VirtualFileSystem({ memory: true })
    const backend = createMemoryBackend()
    const port = () => new VirtualFileSystem({ store: new PortLessonFiles(backend) })
    const want = await script(() => memory)
    assert.deepEqual(await script(port), want)
    assert.deepEqual((await backend.call('lessons.list', {})) as object, { items: [] })
    assert.deepEqual((await backend.call('kv.list', { ns: 'lesson-undo' })) as object, {
      items: [],
    })
  })

  test('a row is the lesson and its origin, an undo record a value, as the move writes them', async () => {
    _resetOtherTabs()
    const backend = createMemoryBackend()
    const store = new LessonsStore(new VirtualFileSystem({ store: new PortLessonFiles(backend) }))
    await store.save(lesson('one'))
    await store.save(lesson('one', { content: CHANGED }))
    const row = (await backend.call('lessons.get', { id: 'one' })) as { json: object }
    assert.deepEqual(row.json, {
      name: 'one',
      description: lesson('one').description,
      content: CHANGED,
      origin: lesson('one').origin,
    })
    const undo = (await backend.call('kv.get', { ns: 'lesson-undo', key: 'one' })) as {
      json: { content: string }
    }
    assert.equal(undo.json.content, lesson('one').content)
  })

  test('a lesson is its SKILL.md: its origin goes with it, and nothing else is a file of it', async () => {
    const files = new VirtualFileSystem({ store: new PortLessonFiles(createMemoryBackend()) })
    await assert.rejects(files.write('/lessons/one/.origin.json', '{}'), /not a file of a lesson/)
    await assert.rejects(files.write('/lessons/one/more.md', 'x'), /not a file of a lesson/)
    await assert.rejects(files.write('/elsewhere', 'x'), /not a file of lessons/)
    await files.write('/lessons/one/SKILL.md', '---\nname: one\ndescription: d\n---\nx')
    await files.write('/lessons/one/.origin.json', '{"kind":"learned"}')
    assert.equal(await files.delete('/lessons/one/.origin.json'), true)
    assert.deepEqual(
      (await files.list()).map((f) => f.path),
      ['/lessons/one/SKILL.md'],
    )
    await files.write('/lessons/one/.origin.json', '{"kind":"learned"}')
    assert.equal(await files.delete('/lessons/one/SKILL.md'), true)
    assert.deepEqual(await files.list(), [])
    assert.equal(await files.delete('/lessons/one/.origin.json'), false)
  })
})

describe('the voice clips on the ports', () => {
  test('kept, read back, forgotten; a large one; a frozen tab keeps nothing', async () => {
    _resetOtherTabs()
    const backend = createMemoryBackend()
    const clips = portClips(backend)
    assert.equal(await clips.keptClip('Mine'), undefined)
    const clip = new Blob([bytes(200_000)], { type: 'audio/wav' })
    const kept = clips.keepClip('Mine', clip)
    const read = clips.keptClip('Mine')
    assert.equal(await kept, true)
    const got = (await read)!
    assert.equal(got.type, 'audio/wav')
    assert.deepEqual(new Uint8Array(await got.arrayBuffer()), bytes(200_000))
    assert.equal(await clips.keepClip('untyped', new Blob([bytes(3)])), true)
    assert.equal((await clips.keptClip('untyped'))!.type, '')
    await clips.forgetClip('Mine')
    await clips.forgetClip('never')
    assert.equal(await clips.keptClip('Mine'), undefined)
    const broken = portClips({ call: () => Promise.reject(new Error('no')) })
    assert.equal(await broken.keepClip('x', clip), false)
    assert.equal(await broken.keptClip('x'), undefined)
    freeze()
    assert.equal(await clips.keepClip('late', clip), false)
    _resetOtherTabs()
    assert.equal(await clips.keptClip('late'), undefined)
  })
})
