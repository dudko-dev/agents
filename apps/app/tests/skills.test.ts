import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { VirtualFileSystem, parseSkillMarkdown } from '@dudko.dev/agent-web'
import {
  SKILL_LIMITS,
  SkillImportError,
  checkSkill,
  describeMarkdown,
  readSkillFile,
  skillFromMarkdown,
  skillMarkdownOf,
  skillNameOf,
  skillsFromArchive,
  type SkillDraft,
  type SkillProblemCode,
} from '../src/skills/import.ts'
import { SkillsStore, activeSkills } from '../src/skills/store.ts'
import { parseSettings } from '../src/state/settings.ts'
import { rawZip } from './helpers/raw-zip.ts'

const SKILL = (name: string, description = 'Use it for tests.') =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nDo the thing.\n`
const bytes = (s: string) => new TextEncoder().encode(s)
const refused = async (run: () => unknown, code: SkillProblemCode, subject?: RegExp) => {
  await assert.rejects(
    async () => run(),
    (err: unknown) => {
      assert.ok(err instanceof SkillImportError, String(err))
      assert.equal(err.code, code)
      if (subject) assert.match(err.subject ?? '', subject)
      return true
    },
  )
}
const draft = (over: Partial<SkillDraft> = {}): SkillDraft => ({
  name: 'my-skill',
  description: 'When to use it.',
  content: 'Body.',
  files: [],
  skipped: [],
  guessed: false,
  ...over,
})

describe('a Markdown file', () => {
  test('a SKILL.md: name and description from its frontmatter', () => {
    const d = skillFromMarkdown('whatever.md', SKILL('release-notes', '"Write: release notes"'))
    assert.equal(d.name, 'release-notes')
    assert.equal(d.description, 'Write: release notes')
    assert.equal(d.guessed, false)
    assert.match(d.content, /^# release-notes/)
  })
  test('plain Markdown: the name from the file, the description from the first heading - to confirm', () => {
    const d = skillFromMarkdown(
      'My Notes (v2).md',
      '# How we write changelogs\n\nAlways in English.\n',
    )
    assert.deepEqual(
      [d.name, d.description, d.guessed],
      ['my-notes-v2', 'How we write changelogs', true],
    )
    assert.match(d.content, /Always in English/)
    assert.equal(
      skillFromMarkdown('x.md', 'First line here.\n\nMore.').description,
      'First line here.',
    )
  })
  test('names from file names', () => {
    assert.equal(skillNameOf('C:\\Users\\me\\Über Skill.MD'), 'uber-skill')
    assert.equal(skillNameOf('../../etc/passwd'), 'passwd')
    assert.equal(skillNameOf('---.md'), 'skill')
    assert.equal(skillNameOf(`${'a'.repeat(100)}.md`).length, 64)
    assert.equal(describeMarkdown('## Title ##\ntext'), 'Title')
  })
  test('frontmatter that is not a skill is refused in words', async () => {
    await refused(() => skillFromMarkdown('a.md', '---\ndescription: x\n---\nbody'), 'name')
    await refused(
      () => skillFromMarkdown('a.md', '---\nname: Bad Name\ndescription: x\n---\nb'),
      'name',
    )
    await refused(() => skillFromMarkdown('a.md', '---\nname: ok\n---\nbody'), 'description')
    await refused(
      () => skillFromMarkdown('a.md', '---\nname: ok\ndescription: x\nbody'),
      'frontmatter',
    )
    await refused(() => skillFromMarkdown('a.md', '  \n'), 'frontmatter')
  })
  test('the file kinds: .md, .zip, .skill; anything else, binary or oversized is refused', async () => {
    assert.equal((await readSkillFile('a.MD', bytes(SKILL('a'))))[0].name, 'a')
    await refused(() => readSkillFile('a.txt', bytes('x')), 'type')
    await refused(() => readSkillFile('a.exe', bytes('x')), 'type')
    await refused(() => readSkillFile('a.md', new Uint8Array([0x23, 0, 0x41])), 'not-text')
    await refused(() => readSkillFile('a.md', new Uint8Array([0xff, 0xfe])), 'not-text')
    await refused(
      () => readSkillFile('a.md', bytes('x'.repeat(SKILL_LIMITS.maxMarkdownBytes + 1))),
      'size',
    )
    await refused(() => readSkillFile('a.zip', bytes('not a zip at all, just text')), 'archive')
  })
})

describe('checkSkill', () => {
  test('the name: lowercase letters, digits, single hyphens inside, 1-64', () => {
    for (const name of ['a', 'pdf-processing', 'a1-b2', 'x'.repeat(64)])
      assert.equal(checkSkill(draft({ name })), undefined, name)
    for (const name of [
      '',
      'A',
      'a_b',
      '-a',
      'a-',
      'a--b',
      'a b',
      'a/b',
      '../a',
      'ä',
      'x'.repeat(65),
    ])
      assert.equal(checkSkill(draft({ name })), 'name', name)
  })
  test('the description: there, and at most 1024 characters', () => {
    assert.equal(checkSkill(draft({ description: '   ' })), 'description')
    assert.equal(checkSkill(draft({ description: 'd'.repeat(1024) })), undefined)
    assert.equal(checkSkill(draft({ description: 'd'.repeat(1025) })), 'description')
  })
  test('the sizes: the body, one file, the number of files, everything together', () => {
    const big = (n: number) => 'x'.repeat(n)
    assert.equal(checkSkill(draft({ content: big(SKILL_LIMITS.maxContentChars + 1) })), 'size')
    assert.equal(
      checkSkill(draft({ files: [{ path: 'a.md', content: big(SKILL_LIMITS.maxFileChars + 1) }] })),
      'size',
    )
    const many = Array.from({ length: SKILL_LIMITS.maxFiles + 1 }, (_, i) => ({
      path: `f${i}.md`,
      content: 'x',
    }))
    assert.equal(checkSkill(draft({ files: many })), 'size')
    assert.equal(checkSkill(draft({ files: many.slice(1) })), undefined)
    const heavy = Array.from({ length: 6 }, (_, i) => ({
      path: `f${i}.md`,
      content: big(SKILL_LIMITS.maxFileChars),
    }))
    assert.equal(checkSkill(draft({ files: heavy })), 'size')
  })
})

describe('an archive', () => {
  test("Anthropic's .skill layout: the skill's folder at the root, its files as text", async () => {
    const [d, ...rest] = await skillsFromArchive(
      rawZip([
        { name: 'pdf-forms/', mode: 0o040755 },
        { name: 'pdf-forms/SKILL.md', content: SKILL('pdf-forms') },
        { name: 'pdf-forms/scripts/fill.py', content: 'print("data, not a program here")\n' },
        { name: 'pdf-forms/references/FORMS.md', content: '# forms' },
        { name: 'pdf-forms/assets/logo.png', content: new Uint8Array([0x89, 0x50, 0, 1, 2]) },
      ]),
    )
    assert.equal(rest.length, 0)
    assert.equal(d.name, 'pdf-forms')
    assert.deepEqual(
      d.files.map((f) => f.path),
      ['scripts/fill.py', 'references/FORMS.md'],
    )
    assert.equal(d.files[0].content, 'print("data, not a program here")\n')
    assert.deepEqual(d.skipped, ['assets/logo.png'])
  })
  test('SKILL.md at the root; several skills; a skill inside a skill belongs to the outer one', async () => {
    const root = await skillsFromArchive(
      rawZip([
        { name: 'SKILL.md', content: SKILL('one') },
        { name: 'notes.txt', content: 'n' },
        { name: 'inner/SKILL.md', content: SKILL('inner') },
      ]),
    )
    assert.deepEqual(
      root.map((d) => d.name),
      ['one'],
    )
    assert.deepEqual(
      root[0].files.map((f) => f.path),
      ['notes.txt', 'inner/SKILL.md'],
    )
    const several = await skillsFromArchive(
      rawZip([
        { name: 'skills/a/SKILL.md', content: SKILL('a') },
        { name: 'skills/a/ref.md', content: 'r' },
        { name: 'skills/ab/SKILL.md', content: SKILL('ab') },
        { name: 'README.md', content: 'not part of a skill' },
        { name: '__MACOSX/skills/a/._SKILL.md', content: 'junk' },
        { name: 'skills/a/.DS_Store', content: 'junk' },
      ]),
    )
    assert.deepEqual(
      several.map((d) => [d.name, d.files.map((f) => f.path)]),
      [
        ['a', ['ref.md']],
        ['ab', []],
      ],
    )
  })
  test('a nested archive is neither opened nor kept', async () => {
    const inner = rawZip([{ name: 'evil/SKILL.md', content: SKILL('evil') }])
    const drafts = await skillsFromArchive(
      rawZip([
        { name: 's/SKILL.md', content: SKILL('s') },
        { name: 's/more.zip', content: inner },
        { name: 's/more.skill', content: 'plain text, but named as an archive' },
      ]),
    )
    assert.deepEqual(
      drafts.map((d) => d.name),
      ['s'],
    )
    assert.deepEqual(drafts[0].files, [])
    assert.deepEqual(drafts[0].skipped, ['more.zip', 'more.skill'])
    // An archive of nothing but an archive has no skill in it.
    await refused(
      () => skillsFromArchive(rawZip([{ name: 'inner.zip', content: inner }])),
      'no-skill',
    )
  })
  test("the reader's refusals are said as the skill's problems, with the entry's name", async () => {
    const md = { name: 's/SKILL.md', content: SKILL('s') }
    await refused(
      () => skillsFromArchive(rawZip([md, { name: '../x.md', content: 'x' }])),
      'entry-name',
      /\.\.\/x\.md/,
    )
    await refused(
      () => skillsFromArchive(rawZip([md, { name: 's/l', content: '/etc', mode: 0o120777 }])),
      'link',
      /s\/l/,
    )
    await refused(
      () => skillsFromArchive(rawZip([md, { name: 's/a', content: 'x', flags: 0x801 }])),
      'encrypted',
    )
    await refused(
      () =>
        skillsFromArchive(
          rawZip([md, { name: 's/a', content: 'x', method: 14, packed: new Uint8Array(2) }]),
        ),
      'method',
    )
    await refused(
      () =>
        skillsFromArchive(
          rawZip([md, { name: 's/a', content: 'x' }, { name: 's/A', content: 'y' }]),
        ),
      'twice',
    )
    await refused(
      () => skillsFromArchive(rawZip([md, { name: 's/z', content: new Uint8Array(1024 * 1024) }])),
      'big',
    )
    await refused(() => skillsFromArchive(rawZip([{ name: 'a.md', content: 'x' }])), 'no-skill')
    await refused(
      () =>
        skillsFromArchive(rawZip([{ name: 's/SKILL.md', content: new Uint8Array([0xff, 0, 1]) }])),
      'not-text',
    )
    await refused(
      () =>
        skillsFromArchive(
          rawZip([{ name: 's/SKILL.md', content: '---\nname: Bad\ndescription: d\n---\n' }]),
        ),
      'name',
    )
  })
  test('two skills of one archive with one name: refused, not one over the other', async () => {
    await refused(
      () =>
        skillsFromArchive(
          rawZip([
            { name: 'a/SKILL.md', content: SKILL('same') },
            { name: 'b/SKILL.md', content: SKILL('same') },
          ]),
        ),
      'twice',
      /^same$/,
    )
  })
  test('more skills than one archive may bring', async () => {
    const entries = Array.from({ length: SKILL_LIMITS.maxPerArchive + 1 }, (_, i) => ({
      name: `s${i}/SKILL.md`,
      content: SKILL(`s${i}`),
    }))
    await refused(() => skillsFromArchive(rawZip(entries)), 'big')
    assert.equal(
      (await skillsFromArchive(rawZip(entries.slice(1)))).length,
      SKILL_LIMITS.maxPerArchive,
    )
  })
})

describe('the store', () => {
  const make = () =>
    new SkillsStore(new VirtualFileSystem({ memory: true }), ['run-js', 'sql', 'files'])

  test('what is kept is read back by the core, the description quoted safely', async () => {
    const store = make()
    const tricky = draft({
      name: 'tricky',
      description: 'Use: when "quotes"\nand lines --- # appear',
      content: 'Body\n---\nmore',
      files: [{ path: 'references/a.md', content: 'A' }],
    })
    assert.equal(await store.save(tricky), undefined)
    const [kept] = store.getSnapshot().skills
    assert.equal(kept.description, 'Use: when "quotes" and lines --- # appear')
    assert.equal(kept.content, 'Body\n---\nmore')
    assert.deepEqual(kept.files, [{ path: 'references/a.md', content: 'A' }])
    assert.equal(parseSkillMarkdown(skillMarkdownOf(tricky)).name, 'tricky')
  })
  test("a built-in is never written over; the person's own only when asked to", async () => {
    const store = make()
    assert.equal(await store.save(draft({ name: 'sql' })), 'builtin')
    assert.equal(await store.save(draft({ name: 'sql' }), { replace: true }), 'builtin')
    assert.equal(
      await store.save(draft({ content: 'first', files: [{ path: 'old.md', content: 'o' }] })),
      undefined,
    )
    assert.equal(await store.save(draft({ content: 'second' })), 'exists')
    assert.equal(store.getSnapshot().skills[0].content, 'first')
    assert.equal(await store.save(draft({ content: 'second' }), { replace: true }), undefined)
    const [kept] = store.getSnapshot().skills
    assert.equal(kept.content, 'second')
    assert.deepEqual(kept.files, [], 'the replaced skill left no file behind')
  })
  test('a replace the storage refuses leaves the old skill as it was', async () => {
    const files = new VirtualFileSystem({ memory: true })
    const store = new SkillsStore(files, [])
    const old = draft({
      content: 'first',
      files: [
        { path: 'keep.md', content: 'k' },
        { path: 'old.md', content: 'o' },
      ],
    })
    assert.equal(await store.save(old), undefined)
    const paths = async () => (await files.list()).map((f) => f.path).sort()
    const before = await paths()
    const write = files.write.bind(files)
    let full = ''
    files.write = async (path, content, options) => {
      // Full from this file on: once it is refused, only the old text fits again.
      if (full && path.endsWith(full) && String(content).includes('second'))
        throw new DOMException('full', 'QuotaExceededError')
      return write(path, content, options)
    }
    const next = draft({
      content: 'second',
      files: [
        { path: 'keep.md', content: 'second k' },
        { path: 'new.md', content: 'second n' },
      ],
    })
    for (const at of ['/keep.md', '/new.md', '/SKILL.md']) {
      full = at
      await assert.rejects(store.save(next, { replace: true }), /full/)
      assert.deepEqual(await paths(), before, at)
      const [kept] = store.getSnapshot().skills
      assert.equal(kept.content, 'first', at)
      assert.deepEqual(
        kept.files.map((f) => f.content),
        ['k', 'o'],
        at,
      )
    }
    full = ''
    assert.equal(await store.save(next, { replace: true }), undefined)
    assert.deepEqual(
      (await paths()).map((p) => p.split('/').pop()),
      ['SKILL.md', 'keep.md', 'new.md'],
    )
  })
  test('a draft with a problem is not written', async () => {
    const store = make()
    assert.equal(await store.save(draft({ name: 'Bad Name' })), 'name')
    assert.equal(await store.save(draft({ description: '' })), 'description')
    assert.equal(await store.save(draft({ files: [{ path: 'a..b.md', content: 'x' }] })), 'name')
    assert.deepEqual(store.getSnapshot().skills, [])
  })
  test('the cap on how many, and removing one', async () => {
    const store = make()
    for (let i = 0; i < SKILL_LIMITS.maxSkills; i++)
      assert.equal(await store.save(draft({ name: `s${i}` })), undefined)
    assert.equal(await store.save(draft({ name: 'one-more' })), 'limit')
    assert.equal(
      await store.save(draft({ name: 's0', content: 'again' }), { replace: true }),
      undefined,
    )
    await store.remove('s0')
    assert.equal(store.getSnapshot().skills.length, SKILL_LIMITS.maxSkills - 1)
    assert.equal(await store.save(draft({ name: 'one-more' })), undefined)
  })
  test('something in the database that is not a skill the app wrote is not offered', async () => {
    const files = new VirtualFileSystem({ memory: true })
    await files.write('/sql/SKILL.md', SKILL('sql'))
    await files.write('/other/SKILL.md', SKILL('not-other'))
    await files.write('/loose.md', 'x')
    await files.write('/ok/SKILL.md', SKILL('ok'))
    const store = new SkillsStore(files, ['sql'])
    await store.load()
    assert.deepEqual(
      store.getSnapshot().skills.map((s) => s.name),
      ['ok'],
    )
  })
})

test('what the agent gets: built-in and own skills, without the ones switched off', () => {
  const s = (name: string) => ({ name, description: 'd', content: 'c' })
  assert.deepEqual(
    activeSkills([s('sql'), s('files')], [s('mine'), s('other')], ['files', 'other', 'gone']).map(
      (x) => x.name,
    ),
    ['sql', 'mine'],
  )
  assert.deepEqual(parseSettings('{"v":1,"skillsOff":["a","a",3,"b"]}').skillsOff, ['a', 'b'])
  assert.deepEqual(parseSettings('{"v":1,"skillsOff":"x"}').skillsOff, [])
  assert.deepEqual(parseSettings(null).skillsOff, [])
})
