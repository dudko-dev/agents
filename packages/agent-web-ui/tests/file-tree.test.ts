import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FEW_FILES, fileTreeOf, foldersOfPath, initialOpenFolders, cutName } from '../dist/index.js'

const file = (path: string, size = 1, updatedAt = 1) => ({ path, size, updatedAt })

test('files are grouped by their folders, each folder counting everything under it', () => {
  const root = fileTreeOf([
    file('/a.txt', 2, 5),
    file('/reports/2026/q1.md', 10, 7),
    file('/reports/summary.md', 3, 9),
    file('/uploads/photo.png', 4, 1),
  ])
  assert.deepEqual(
    root.files.map((f) => f.path),
    ['/a.txt'],
  )
  assert.deepEqual(
    root.folders.map((f) => [f.name, f.path, f.count, f.size, f.updatedAt]),
    [
      ['reports', '/reports', 2, 13, 9],
      ['uploads', '/uploads', 1, 4, 1],
    ],
  )
  assert.equal(root.folders[0]!.folders[0]!.path, '/reports/2026')
  assert.deepEqual([root.count, root.size], [4, 19])
})

test('names are plain text: __proto__, one name as a file and a folder, a very long one', () => {
  const long = 'x'.repeat(5000)
  const root = fileTreeOf([
    file('/__proto__/constructor/a'),
    file('/__proto__'),
    file(`/${long}/b`),
    file('/toString'),
  ])
  const proto = root.folders.find((f) => f.name === '__proto__')!
  assert.equal(proto.folders[0]!.name, 'constructor')
  assert.equal(proto.count, 1)
  assert.deepEqual(
    root.files.map((f) => f.path),
    ['/__proto__', '/toString'],
  )
  assert.equal(
    root.folders.some((f) => f.name === long),
    true,
  )
  assert.equal(({} as Record<string, unknown>).count, undefined)
})

test('the folders of a path, outermost first', () => {
  assert.deepEqual(foldersOfPath('/a/b/c.txt'), ['/a', '/a/b'])
  assert.deepEqual(foldersOfPath('/c.txt'), [])
})

test('few files start with every folder open, many with the newest one only', () => {
  const few = fileTreeOf([file('/a/1'), file('/b/c/2')])
  assert.deepEqual([...initialOpenFolders(few)].sort(), ['/a', '/b', '/b/c'])
  const many = fileTreeOf([
    ...Array.from({ length: FEW_FILES }, (_, i) => file(`/old/${i}`, 1, i)),
    file('/new/deep/x', 1, 1000),
    // The newest of all is at the top: it opens no folder.
    file('/root.txt', 1, 2000),
  ])
  assert.deepEqual([...initialOpenFolders(many)].sort(), ['/new', '/new/deep'])
})

test('a name too long for its room is cut in the middle: its end and extension stay', () => {
  // Every character 10 wide.
  const measure = (text: string) => Array.from(text).length * 10
  assert.equal(cutName('notes.md', 80, measure), 'notes.md')
  assert.equal(cutName('IMG_20240101_123231_n.jpeg', 160, measure), 'IMG_2…231_n.jpeg')
  // One word: the longest head that fits, never past the room, never short of it by a letter.
  for (let width = 130; width < 260; width += 1) {
    const cut = cutName('quarterly-report-final_v2.pdf', width, measure)
    assert.ok(measure(cut) <= width, `${cut} at ${width}`)
    assert.ok(width - measure(cut) < 10, `${cut} leaves ${width - measure(cut)} at ${width}`)
    assert.ok(cut.startsWith('qua') && cut.endsWith('al_v2.pdf'), cut)
  }
  // Narrower, a few letters of the beginning stay and the end gives way, the extension last.
  assert.equal(cutName('IMG_20240101_123231_n.jpeg', 100, measure), 'IMG…n.jpeg')
  assert.equal(cutName('quarterly-report-final_v2.pdf', 100, measure), 'qua…v2.pdf')
  assert.equal(cutName('quarterly-report-final_v2.pdf', 80, measure), 'q…v2.pdf')
  // No room for a letter before the end: as much of the end as fits.
  assert.equal(cutName('quarterly-report-final_v2.pdf', 60, measure), '…2.pdf')
  assert.equal(cutName('quarterly-report-final_v2.pdf', 0, measure), '…f')
  // No space left standing before the ellipsis.
  assert.equal(cutName('Annual report of the year.txt', 170, measure), 'Annual… year.txt')
  // Whole characters: an emoji with its modifier is never cut in half.
  const thumbs = `${'👍🏽'.repeat(20)}.txt`
  const cut = cutName(thumbs, 200, (text) => text.replace(/👍🏽/g, 'x').length * 10)
  assert.match(cut, /^(👍🏽)+…(👍🏽)+\.txt$/u)
})
