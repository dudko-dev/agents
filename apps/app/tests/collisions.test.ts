import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { HeldAttachments, keepSentAttachments } from '../src/files/attach.ts'
import { zipWorkspace } from '../src/files/export.ts'
import { FILE_LIMITS } from '../src/files/limits.ts'
import { applyMoves } from '../src/files/moves.ts'
import { freeName, safeFileName, sameNameIgnoringCase } from '../src/files/names.ts'
import { listZip } from '../src/files/unzip.ts'
import { Workspace } from '../src/files/workspace.ts'
import { newServer, serverNameOf, type McpServerRecord } from '../src/mcp/servers.ts'

/**
 * Names that meet: two files of one name, names that are one only after cleaning, files derived
 * from others. The rule: a NEW file of the person's (an upload, an attachment) never replaces
 * another - it gets a free name, or, with the very same bytes, it IS the file that is there.
 */
const bytes = (s: string) => new TextEncoder().encode(s)
const paths = async (files: Workspace) => (await files.list()).map((f) => f.path)
const textAt = async (files: Workspace, path: string) => (await files.read(path))?.content
const make = () => new Workspace({ memory: true, maxFileBytes: FILE_LIMITS.maxFileBytes })

describe('a free name', () => {
  test('report.pdf, report-2.pdf, report-3.pdf: the extension kept', () => {
    const taken = new Set(['report.pdf'])
    const next = () => {
      const name = freeName('report.pdf', (c) => taken.has(c))
      taken.add(name)
      return name
    }
    assert.deepEqual([next(), next(), next()], ['report-2.pdf', 'report-3.pdf', 'report-4.pdf'])
    assert.equal(
      freeName('free.pdf', () => false),
      'free.pdf',
    )
    assert.equal(
      freeName('README', (c) => c === 'README'),
      'README-2',
    )
    assert.equal(
      freeName('x.excerpt.md', (c) => c === 'x.excerpt.md'),
      'x.excerpt-2.md',
    )
    assert.equal(
      freeName('.env', (c) => c === '.env'),
      '.env-2',
    )
  })
  test('within the name cap, the extension whole', () => {
    const long = `${'a'.repeat(FILE_LIMITS.maxNameChars - 4)}.pdf`
    const name = freeName(long, (c) => c === long)
    assert.equal(name.length, FILE_LIMITS.maxNameChars)
    assert.match(name, /a-2\.pdf$/)
    const many = new Set([long])
    for (let n = 0; n < 120; n++) many.add(freeName(long, (c) => many.has(c)))
    assert.equal(many.size, 121)
    for (const each of many)
      assert.ok(each.length <= FILE_LIMITS.maxNameChars && each.endsWith('.pdf'))
  })
})

describe('uploads and attachments: nothing is replaced silently', () => {
  test('two different files of one name: both kept; the same file again: kept once', async () => {
    const files = make()
    assert.equal((await files.place('/uploads/report.txt', 'first')).path, '/uploads/report.txt')
    assert.equal((await files.place('/uploads/report.txt', 'second')).path, '/uploads/report-2.txt')
    assert.equal((await files.place('/uploads/report.txt', 'third')).path, '/uploads/report-3.txt')
    // The very same bytes: the file that is there, whichever of the names it has.
    assert.equal((await files.place('/uploads/report.txt', 'first')).path, '/uploads/report.txt')
    assert.equal((await files.place('/uploads/report.txt', 'second')).path, '/uploads/report-2.txt')
    assert.deepEqual(await paths(files), [
      '/uploads/report-2.txt',
      '/uploads/report-3.txt',
      '/uploads/report.txt',
    ])
    assert.equal(await textAt(files, '/uploads/report.txt'), 'first')
    assert.equal(await textAt(files, '/uploads/report-2.txt'), 'second')
  })
  test('binary files, and the same bytes as text or as bytes', async () => {
    const files = make()
    await files.place('/uploads/a.bin', new Uint8Array([1, 2, 3]))
    assert.equal(
      (await files.place('/uploads/a.bin', new Uint8Array([1, 2, 3]))).path,
      '/uploads/a.bin',
    )
    assert.equal(
      (await files.place('/uploads/a.bin', new Uint8Array([1, 2, 4]))).path,
      '/uploads/a-2.bin',
    )
    assert.equal(
      (await files.place('/uploads/a.bin', new Uint8Array([1, 2]))).path,
      '/uploads/a-3.bin',
    )
    await files.place('/uploads/t.txt', 'héllo')
    assert.equal((await files.place('/uploads/t.txt', bytes('héllo'))).path, '/uploads/t.txt')
  })
  test('an upload and an attachment of one name are in their own folders: neither touches the other', async () => {
    const files = make()
    await files.place('/uploads/report.txt', 'uploaded')
    await files.forComposer().write('/attachments/report.txt', 'attached')
    assert.deepEqual(await paths(files), ['/attachments/report.txt', '/uploads/report.txt'])
  })
  test('names that are one only after cleaning, or by Unicode form: the second is the newcomer', async () => {
    assert.equal(safeFileName('a b.pdf'), safeFileName('a_b.pdf'))
    const nfc = 'Отчёт.pdf'.normalize('NFC')
    const nfd = 'Отчёт.pdf'.normalize('NFD')
    assert.notEqual(nfc, nfd)
    assert.equal(safeFileName(nfc), safeFileName(nfd))
    const files = make()
    for (const [name, content] of [
      ['a b.pdf', '1'],
      ['a_b.pdf', '2'],
      [nfc, '3'],
      [nfd, '4'],
    ])
      await files.place(`/uploads/${safeFileName(name)}`, content)
    assert.deepEqual(await paths(files), [
      '/uploads/a_b-2.pdf',
      '/uploads/a_b.pdf',
      `/uploads/${nfc.replace('.pdf', '-2.pdf')}`,
      `/uploads/${nfc}`,
    ])
  })
  test('case: the workspace tells Report.PDF from report.pdf, but a newcomer does not take a name that differs only by case', async () => {
    const files = make()
    await files.place('/uploads/Report.PDF', 'one')
    assert.equal((await files.place('/uploads/report.pdf', 'two')).path, '/uploads/report-2.pdf')
    // The same bytes under the other spelling is another name to the workspace: a file of its own.
    assert.equal((await files.place('/uploads/report.pdf', 'one')).path, '/uploads/report-3.pdf')
    assert.equal((await files.place('/uploads/Report.PDF', 'one')).path, '/uploads/Report.PDF')
    assert.ok(sameNameIgnoringCase('Report.PDF', 'report.pdf'))
    assert.equal(await textAt(files, '/uploads/Report.PDF'), 'one')
  })
  test("the composer's view is the workspace for everything else: it reads, lists and removes the same files", async () => {
    const files = make()
    const composer = files.forComposer()
    await files.write('/media/picture.txt', 'made by a tool')
    assert.equal((await composer.read('/media/picture.txt'))?.content, 'made by a tool')
    assert.ok(await composer.readDataUrl('/media/picture.txt'))
    assert.deepEqual(
      (await composer.list('/media')).map((f) => f.path),
      ['/media/picture.txt'],
    )
    assert.equal(await composer.delete('/media/picture.txt'), true)
    assert.equal(await files.read('/media/picture.txt'), undefined)
  })
  test("the composer's view: attachments are placed, with where they landed noted; the agent's own writes are not touched", async () => {
    const files = make()
    const composer = files.forComposer()
    assert.equal(
      (await composer.write('/attachments/notes.md', 'chat one')).path,
      '/attachments/notes.md',
    )
    assert.deepEqual(files.takeMoves(), [])
    // Another chat, another file of the same name.
    assert.equal(
      (await composer.write('/attachments/notes.md', 'chat two')).path,
      '/attachments/notes-2.md',
    )
    assert.equal(
      await textAt(files, '/attachments/notes.md'),
      'chat one',
      'the first message keeps ITS file',
    )
    assert.deepEqual(files.takeMoves(), [
      { asked: '/attachments/notes.md', actual: '/attachments/notes-2.md' },
    ])
    assert.deepEqual(files.takeMoves(), [], 'taken once')
    // A picture arrives as a data URL, through the same write.
    await composer.writeDataUrl('/attachments/p.png', 'data:image/png;base64,AAAA')
    assert.equal(
      (await composer.writeDataUrl('/attachments/p.png', 'data:image/png;base64,AAAA')).path,
      '/attachments/p.png',
    )
    assert.equal(
      (await composer.writeDataUrl('/attachments/p.png', 'data:image/png;base64,AAAB')).path,
      '/attachments/p-2.png',
    )
    files.takeMoves()
    // Outside /attachments the view writes where it is told; and the workspace itself (the
    // agent's fs_write, after its consent card) replaces, as asked.
    await composer.write('/notes.md', 'a')
    await composer.write('/notes.md', 'b')
    await files.write('/attachments/notes.md', 'the agent rewrote it')
    assert.equal(await textAt(files, '/notes.md'), 'b')
    assert.equal(await textAt(files, '/attachments/notes.md'), 'the agent rewrote it')
    assert.deepEqual(files.takeMoves(), [])
    // The view is the same workspace: its listeners hear the placed write.
    const heard: string[] = []
    files.onWritten((path) => void heard.push(path))
    await composer.write('/attachments/notes.md', 'chat three')
    assert.deepEqual(heard, ['/attachments/notes-3.md'])
  })
  test("the composer's view NAMES its attachments (saveAttachment): placed once, the very file reused, no move noted", async () => {
    const files = make()
    const composer = files.forComposer()
    const heard: string[] = []
    files.onWritten((path) => void heard.push(path))
    const save = (path: string, content: string, encoding: 'utf8' | 'base64' = 'utf8') =>
      composer.saveAttachment(path, content, { mimeType: 'text/markdown', encoding })
    assert.deepEqual(await save('/attachments/plan.md', '# first'), {
      path: '/attachments/plan.md',
      created: true,
    })
    // Another message's file of that name: beside it. The same bytes again: that very file.
    assert.deepEqual(await save('/attachments/plan.md', '# second'), {
      path: '/attachments/plan-2.md',
      created: true,
    })
    assert.deepEqual(await save('/attachments/plan.md', '# first'), {
      path: '/attachments/plan.md',
      created: false,
    })
    assert.equal(await textAt(files, '/attachments/plan.md'), '# first')
    assert.equal(await textAt(files, '/attachments/plan-2.md'), '# second')
    // Written once each (the listeners heard two writes, not three), and no move: the composer
    // names the real path itself, so `applyMoves` must not rename it a second time.
    assert.deepEqual(heard, ['/attachments/plan.md', '/attachments/plan-2.md'])
    assert.deepEqual(files.takeMoves(), [])
    assert.deepEqual((await files.list('/attachments')).map((f) => f.path).sort(), [
      '/attachments/plan-2.md',
      '/attachments/plan.md',
    ])
    // A picture as the composer hands it: base64.
    assert.equal((await save('/attachments/p.png', 'AAAA', 'base64')).path, '/attachments/p.png')
    assert.equal((await files.read('/attachments/p.png'))?.encoding, 'base64')
  })
})

describe('the message that goes names its files where they are', () => {
  const moves = [{ asked: '/attachments/report.md', actual: '/attachments/report-2.md' }]
  test('the model is told the real path, and so is the chip', () => {
    const out = applyMoves(
      'Summarise it\n\n[Attached file: report.md (also saved as /attachments/report.md)]',
      [{ name: 'report.md', path: '/attachments/report.md' }, { name: 'other.png' }],
      moves,
    )
    assert.match(out.goal, /\(also saved as \/attachments\/report-2\.md\)/)
    assert.doesNotMatch(out.goal, /report\.md\)/)
    assert.deepEqual(out.attachments, [
      { name: 'report.md', path: '/attachments/report-2.md' },
      { name: 'other.png' },
    ])
  })
  test('two attachments of ONE message that asked for the same name: the first keeps it, the second is the moved one', () => {
    const out = applyMoves(
      'A (also saved as /attachments/report.md) B (also saved as /attachments/report.md)',
      [{ path: '/attachments/report.md' }, { path: '/attachments/report.md' }],
      moves,
    )
    assert.equal(
      out.goal,
      'A (also saved as /attachments/report.md) B (also saved as /attachments/report-2.md)',
    )
    assert.deepEqual(
      out.attachments?.map((a) => a.path),
      ['/attachments/report.md', '/attachments/report-2.md'],
    )
  })
  test('three of one name; a path is matched whole; nothing moved, nothing changed', () => {
    const three = applyMoves(
      'x /attachments/a.md, /attachments/a.md, /attachments/a.md.',
      undefined,
      [
        { asked: '/attachments/a.md', actual: '/attachments/a-2.md' },
        { asked: '/attachments/a.md', actual: '/attachments/a-3.md' },
      ],
    )
    assert.equal(three.goal, 'x /attachments/a.md, /attachments/a-2.md, /attachments/a-3.md.')
    const whole = applyMoves('see /attachments/a.md.bak and /attachments/a.mdx', undefined, [
      { asked: '/attachments/a.md', actual: '/attachments/a-2.md' },
    ])
    assert.equal(whole.goal, 'see /attachments/a.md.bak and /attachments/a.mdx')
    assert.equal(applyMoves('same', undefined, []).goal, 'same')
  })
})

describe('derived files', () => {
  test('a PDF whose Markdown is report.md, sent with a different report.md: both kept, the original beside them', async () => {
    const files = make()
    const composer = files.forComposer()
    const held = new HeldAttachments()
    keepSentAttachments(files, held)
    held.hold({
      text: '# from the pdf',
      pdf: { path: '/attachments/report.pdf', bytes: bytes('%PDF-1') },
    })
    // The message: somebody's own report.md, then the PDF's Markdown under the same name.
    await composer.write('/attachments/report.md', '# my own notes')
    await composer.write('/attachments/report.md', '# from the pdf')
    assert.deepEqual(await paths(files), [
      '/attachments/report-2.md',
      '/attachments/report.md',
      '/attachments/report.pdf',
    ])
    assert.equal(await textAt(files, '/attachments/report.md'), '# my own notes')
    assert.deepEqual(files.takeMoves(), [
      { asked: '/attachments/report.md', actual: '/attachments/report-2.md' },
    ])
  })
  test('a long PDF: its whole text is placed too, and the excerpt is told where', async () => {
    const files = make()
    const composer = files.forComposer()
    const held = new HeldAttachments()
    keepSentAttachments(files, held)
    await files.write('/attachments/big.md', 'an earlier, different big.md')
    await files.write('/attachments/big.pdf', 'an earlier, different big.pdf')
    const excerpt = 'The whole document is the file /attachments/big.md. Beginning…'
    held.hold({
      text: excerpt,
      pdf: { path: '/attachments/big.pdf', bytes: bytes('%PDF-2') },
      full: { path: '/attachments/big.md', text: 'the whole text' },
    })
    await composer.write('/attachments/big.excerpt.md', excerpt)
    assert.equal(await textAt(files, '/attachments/big.md'), 'an earlier, different big.md')
    assert.equal(await textAt(files, '/attachments/big-2.md'), 'the whole text')
    assert.equal(await textAt(files, '/attachments/big.pdf'), 'an earlier, different big.pdf')
    const moved = applyMoves(
      `${excerpt} (also saved as /attachments/big.excerpt.md)`,
      undefined,
      files.takeMoves(),
    )
    assert.match(moved.goal, /the file \/attachments\/big-2\.md\./)
    assert.match(moved.goal, /saved as \/attachments\/big\.excerpt\.md\)/)
  })
})

describe('the archive of the workspace', () => {
  test('names that differ only by case would land on one another when unpacked: the later one is renamed in the archive', async () => {
    const files = make()
    await files.write('/docs/Report.pdf', 'one')
    await files.write('/docs/report.pdf', 'two')
    await files.write('/docs/report-2.pdf', 'three')
    await files.write('/DOCS/report.pdf', 'another folder by case')
    const zip = await zipWorkspace(files, { compress: false })
    const names = listZip(
      new Uint8Array(await new Blob(zip.parts as BlobPart[]).arrayBuffer()),
    ).map((e) => e.name)
    assert.equal(names.length, 4)
    assert.equal(new Set(names.map((n) => n.toLowerCase())).size, 4, names.join(' | '))
    assert.ok(names.includes('docs/Report.pdf') || names.includes('DOCS/report.pdf'))
    // Nothing in the workspace was renamed.
    assert.equal(await textAt(files, '/docs/report.pdf'), 'two')
  })
})

describe('MCP servers: names never meet', () => {
  const record = (name: string, n: number): McpServerRecord => ({
    id: `id-${n}-aaaaaaaa`,
    name,
    url: `https://s${n}.example.com/mcp`,
    auth: 'none',
    headerNames: [],
    enabled: true,
    skills: false,
    apps: false,
    toolPermissions: {},
  })
  test('the same name, or one that cleans to it, gets a number', () => {
    const existing = [record('My_Docs', 1)]
    for (const typed of ['My_Docs', 'My Docs', 'My  Docs!', '__My__Docs__']) {
      const made = newServer(
        { name: typed, url: 'https://new.example.com/mcp', auth: 'none', headers: [] },
        existing,
        'id-new-aaaaaaa',
      )
      assert.ok('record' in made)
      assert.equal(made.record.name, 'My_Docs_2', typed)
    }
  })
  test('a name never holds the separator, so `<server>__<tool>` splits one way only', () => {
    for (const typed of ['a__b', 'a___b', '__a', 'a__', 'a _ _ b', 'x'.repeat(23) + '__y'])
      assert.doesNotMatch(serverNameOf(typed, 'https://e.example', []), /__|^_|_$/, typed)
    // Server `a` with a tool `b__c`, and a server `a__b`: the second cannot exist.
    assert.equal(serverNameOf('a__b', 'https://e.example', []), 'a_b')
    assert.equal(serverNameOf('a__b', 'https://e.example', ['a_b']), 'a_b_2')
  })
})
