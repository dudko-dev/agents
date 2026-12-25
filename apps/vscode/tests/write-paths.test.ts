// The write guard (`src/tools/write-paths.ts`) and the write tools' own checks
// (`src/tools/write-tools.ts`), on real folders. Each guard here has a mutation check.
import assert from 'node:assert/strict'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { createDenyList, DEFAULT_DENY } from '../src/tools/paths.ts'
import { isProtectedPath, resolveWritePath } from '../src/tools/write-paths.ts'
import {
  applyEdits,
  createReviewStore,
  createWriteTools,
  planChange,
  WRITE_LIMITS,
  describeChange,
  lineChanges,
  type FileChange,
  type Review,
  type ReviewStore,
  type WriteHost,
} from '../src/tools/write-tools.ts'
import { approvalSummaryOf } from '@dudko.dev/agent'
import { fsHost, tempDir } from './helpers/fs-host.ts'

const deny = createDenyList(DEFAULT_DENY)

const setup = async () => {
  const base = await tempDir()
  const root = path.join(base, 'ws')
  const outside = path.join(base, 'outside')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await mkdir(outside, { recursive: true })
  await writeFile(path.join(root, 'src', 'a.ts'), 'one\ntwo\n')
  await writeFile(path.join(outside, 'x.txt'), 'outside\n')
  await writeFile(path.join(root, '.env'), 'S=1\n')
  await symlink(outside, path.join(root, 'linked'))
  await symlink(path.join(outside, 'x.txt'), path.join(root, 'src', 'link.txt'))
  await symlink(path.join(root, '.env'), path.join(root, 'src', 'notes.txt'))
  const folders = [{ name: 'ws', path: root }]
  return { root, outside, folders }
}

test('a new file and an existing one inside the folder are written', async () => {
  const { folders, root } = await setup()
  const created = await resolveWritePath(folders, 'src/new/b.ts', deny, { mustNotExist: true })
  assert.equal(created.absolute, path.join(root, 'src', 'new', 'b.ts'))
  assert.equal(created.exists, false)
  const existing = await resolveWritePath(folders, 'src/a.ts', deny, { mustExist: true })
  assert.equal(existing.exists, true)
  assert.equal(existing.display, 'src/a.ts')
})

test('guard: the read guard first - absolute, ~, URI, .., NUL', async () => {
  const { folders } = await setup()
  for (const p of ['/etc/passwd', '~/x', 'file:///x', 'src/../../x', 'a\0b', 'C:\\x']) {
    await assert.rejects(resolveWritePath(folders, p, deny), /refused|NUL/, p)
  }
})

test('guard: the deny list on the name asked', async () => {
  const { folders } = await setup()
  await assert.rejects(resolveWritePath(folders, '.env', deny), /deny list/)
  await assert.rejects(resolveWritePath(folders, 'config/id_rsa', deny), /deny list/)
})

test('guard: the git directory and the agent settings are protected', async () => {
  const { folders } = await setup()
  for (const p of [
    '.git/config',
    'sub/.GIT/hooks/x',
    '.claude/settings.json',
    '.claude/settings.local.json',
  ]) {
    await assert.rejects(resolveWritePath(folders, p, deny), /protected/, p)
  }
  assert.equal(isProtectedPath('.claude/skills/x/SKILL.md'), false)
  assert.equal(isProtectedPath('src/.gitignore'), false)
})

test('guard: nothing is written through a symbolic link', async () => {
  const { folders } = await setup()
  await assert.rejects(resolveWritePath(folders, 'src/link.txt', deny), /symbolic link/)
  await assert.rejects(resolveWritePath(folders, 'src/notes.txt', deny), /symbolic link/)
})

test('guard: a linked folder that leads out is refused for a new file', async () => {
  const { folders } = await setup()
  await assert.rejects(resolveWritePath(folders, 'linked/new.txt', deny), /outside/)
  await assert.rejects(resolveWritePath(folders, 'linked/deeper/new.txt', deny), /outside/)
})

test('guard: a folder whose real path is on the deny list is refused', async () => {
  const { folders, root } = await setup()
  await mkdir(path.join(root, 'keys.pem'), { recursive: true })
  await assert.rejects(resolveWritePath(folders, 'keys.pem/new.txt', deny), /deny list/)
})

test('guard: must exist / must not exist', async () => {
  const { folders } = await setup()
  await assert.rejects(
    resolveWritePath(folders, 'src/a.ts', deny, { mustNotExist: true }),
    /already exists/,
  )
  await assert.rejects(
    resolveWritePath(folders, 'src/zzz.ts', deny, { mustExist: true }),
    /does not exist/,
  )
  await assert.rejects(resolveWritePath(folders, 'src', deny), /not a file/)
})

test('edits: exactly once unless replaceAll; none found refused; at most the cap', () => {
  assert.equal(applyEdits('a b a', [{ oldText: 'b', newText: 'c' }]), 'a c a')
  assert.throws(() => applyEdits('a b a', [{ oldText: 'a', newText: 'c' }]), /2 times/)
  assert.equal(applyEdits('a b a', [{ oldText: 'a', newText: 'c', replaceAll: true }]), 'c b c')
  assert.throws(() => applyEdits('a', [{ oldText: 'z', newText: 'c' }]), /not in the file/)
  assert.throws(() => applyEdits('a', []), /at least one/)
  const many = Array.from({ length: WRITE_LIMITS.edits + 1 }, () => ({
    oldText: 'a',
    newText: 'a',
  }))
  assert.throws(() => applyEdits('a', many), /at most/)
  // `$&` in the new text is text, not a replacement pattern.
  assert.equal(applyEdits('x', [{ oldText: 'x', newText: '$&$&' }]), '$&$&')
})

const diskWrite = (): WriteHost & { applied: FileChange[] } => {
  const applied: FileChange[] = []
  return {
    applied,
    readText: (abs) => readFile(abs, 'utf8'),
    apply: async (c) => {
      applied.push(c)
      if (c.kind === 'edit' || c.kind === 'create') await writeFile(c.target.absolute, c.after)
    },
  }
}

test('guard: planChange - content caps, NUL, binary file, a no-op edit, rename across folders', async () => {
  const { root } = await setup()
  const base = path.dirname(root)
  const other = path.join(base, 'other')
  await mkdir(other)
  await writeFile(path.join(root, 'bin.dat'), Buffer.from([1, 0, 2]))
  const host = fsHost([
    { name: 'ws', path: root },
    { name: 'other', path: other },
  ])
  const write = diskWrite()
  const big = 'x'.repeat(WRITE_LIMITS.contentChars + 1)
  await assert.rejects(
    planChange({ host, write }, 'create_file', { path: 'ws/big.txt', content: big }),
    /over/,
  )
  await assert.rejects(
    planChange({ host, write }, 'create_file', { path: 'ws/n.txt', content: 'a\0' }),
    /NUL/,
  )
  await assert.rejects(
    planChange({ host, write }, 'edit_file', { path: 'ws/bin.dat', content: 'x' }),
    /binary/,
  )
  await assert.rejects(
    planChange({ host, write }, 'edit_file', { path: 'ws/src/a.ts', content: 'one\ntwo\n' }),
    /changes nothing/,
  )
  await assert.rejects(
    planChange({ host, write }, 'rename_file', { from: 'ws/src/a.ts', to: 'other/a.ts' }),
    /within its workspace folder/,
  )
  // The project's own write-deny patterns (Edit(path) deny rules).
  await assert.rejects(
    planChange({ host, write, writeDeny: () => ['src/**'] }, 'edit_file', {
      path: 'ws/src/a.ts',
      content: 'z',
    }),
    /deny list/,
  )
})

/** A change held and shown for the call 't' (what the approval handler does). */
const put = (reviews: ReviewStore, change: FileChange, review: Review, callId = 't') => {
  reviews.hold(callId, change)
  reviews.attach(callId, review)
}

test('guard: the change is checked again when the tool runs; a reviewed file that changed is not written', async () => {
  const { root } = await setup()
  const host = fsHost([{ name: 'ws', path: root }])
  const write = diskWrite()
  const reviews = createReviewStore()
  const tools = createWriteTools({ host, write, reviews })
  const input = { path: 'src/a.ts', edits: [{ oldText: 'one', newText: 'ONE' }] }
  const shown = await planChange({ host, write }, 'edit_file', input)
  let closed = 0
  put(reviews, shown, {
    finalText: () => undefined,
    close: async () => void (closed += 1),
  })
  // The file changes after the diff was shown.
  await writeFile(path.join(root, 'src', 'a.ts'), 'one\ntwo\nthree\n')
  const out = await tools.edit_file!.execute!(input, {
    toolCallId: 't',
    messages: [],
    context: {},
  } as never)
  assert.match(JSON.stringify(out), /changed after the diff/)
  assert.equal(write.applied.length, 0)
  assert.equal(closed, 1)
})

test('guard: a review of another proposal for the same file is not taken as consent', async () => {
  const { root } = await setup()
  const host = fsHost([{ name: 'ws', path: root }])
  const write = diskWrite()
  const reviews = createReviewStore()
  const tools = createWriteTools({ host, write, reviews })
  const shown = await planChange({ host, write }, 'edit_file', { path: 'src/a.ts', content: 'A\n' })
  put(reviews, shown, { finalText: () => undefined, close: async () => {} })
  const out = await tools.edit_file!.execute!({ path: 'src/a.ts', content: 'B\n' }, {
    toolCallId: 't',
    messages: [],
    context: {},
  } as never)
  assert.match(JSON.stringify(out), /not the change the person was shown/)
  assert.equal(write.applied.length, 0)
})

test('guard: what the person left in the diff is checked like the model text (cap, NUL)', async () => {
  const { root } = await setup()
  const host = fsHost([{ name: 'ws', path: root }])
  const write = diskWrite()
  const reviews = createReviewStore()
  const tools = createWriteTools({ host, write, reviews })
  const input = { path: 'src/a.ts', content: 'A\n' }
  const shown = await planChange({ host, write }, 'edit_file', input)
  put(reviews, shown, { finalText: () => 'bad\0', close: async () => {} })
  const out = await tools.edit_file!.execute!(input, {
    toolCallId: 't',
    messages: [],
    context: {},
  } as never)
  assert.match(JSON.stringify(out), /NUL/)
  assert.equal(write.applied.length, 0)
})

test('guard: a link inside the folder that leads to a denied or protected folder is refused', async () => {
  const { folders, root } = await setup()
  await mkdir(path.join(root, 'keys.pem'))
  await mkdir(path.join(root, '.git'))
  await symlink(path.join(root, 'keys.pem'), path.join(root, 'src', 'k'))
  await symlink(path.join(root, '.git'), path.join(root, 'src', 'g'))
  await assert.rejects(resolveWritePath(folders, 'src/k/new.txt', deny), /never writes/)
  await assert.rejects(resolveWritePath(folders, 'src/g/hooks/pre-commit', deny), /never writes/)
})

test('guard: a file that changed after its deletion was shown is not deleted', async () => {
  const { root } = await setup()
  const host = fsHost([{ name: 'ws', path: root }])
  const write = diskWrite()
  const reviews = createReviewStore()
  const tools = createWriteTools({ host, write, reviews })
  const shown = await planChange({ host, write }, 'delete_file', { path: 'src/a.ts' })
  put(reviews, shown, { finalText: () => undefined, close: async () => {} })
  await writeFile(path.join(root, 'src', 'a.ts'), 'changed meanwhile\n')
  const out = await tools.delete_file!.execute!({ path: 'src/a.ts' }, {
    toolCallId: 't',
    messages: [],
    context: {},
  } as never)
  assert.match(JSON.stringify(out), /changed after the diff/)
  assert.equal(write.applied.length, 0)
})

const call = (callId: string) => ({ toolCallId: callId, messages: [], context: {} }) as never

test('guard: a change nobody was shown is never written - no review for the call, or one without its diff', async () => {
  const { root } = await setup()
  const host = fsHost([{ name: 'ws', path: root }])
  const write = diskWrite()
  const reviews = createReviewStore()
  const tools = createWriteTools({ host, write, reviews })
  const input = { path: 'src/a.ts', content: 'A\n' }
  // No review at all.
  let out = await tools.edit_file!.execute!(input, call('t'))
  assert.match(JSON.stringify(out), /not shown to the person/)
  // Held, but its diff never opened.
  reviews.hold('t', await planChange({ host, write }, 'edit_file', input))
  out = await tools.edit_file!.execute!(input, call('t'))
  assert.match(JSON.stringify(out), /not shown to the person/)
  assert.equal(write.applied.length, 0)
})

test("guard: a review answers its own call only - another call's review of the same change is not consent", async () => {
  const { root } = await setup()
  const host = fsHost([{ name: 'ws', path: root }])
  const write = diskWrite()
  const reviews = createReviewStore()
  const tools = createWriteTools({ host, write, reviews })
  const input = { path: 'src/a.ts', content: 'A\n' }
  put(
    reviews,
    await planChange({ host, write }, 'edit_file', input),
    {
      finalText: () => 'what the person left\n',
      close: async () => {},
    },
    'call-1',
  )
  const other = await tools.edit_file!.execute!(input, call('call-2'))
  assert.match(JSON.stringify(other), /not shown to the person/)
  assert.equal(write.applied.length, 0)
  // Its own call writes what the person left in the diff - exactly.
  const own = await tools.edit_file!.execute!(input, call('call-1'))
  assert.equal((own as { editedByPerson?: boolean }).editedByPerson, true)
  assert.equal(await readFile(path.join(root, 'src', 'a.ts'), 'utf8'), 'what the person left\n')
  // Taken: the same call cannot write twice on one review.
  const again = await tools.edit_file!.execute!(input, call('call-1'))
  assert.match(JSON.stringify(again), /not shown to the person/)
})

test('the approved text is written byte for byte (no change of its own)', async () => {
  const { root } = await setup()
  const host = fsHost([{ name: 'ws', path: root }])
  const write = diskWrite()
  const reviews = createReviewStore()
  const tools = createWriteTools({ host, write, reviews })
  const input = { path: 'src/c.ts', content: 'const  x=1  \n\tno format\n\n\n' }
  put(reviews, await planChange({ host, write }, 'create_file', input), {
    finalText: () => undefined,
    close: async () => {},
  })
  await tools.create_file!.execute!(input, call('t'))
  assert.equal(await readFile(path.join(root, 'src', 'c.ts'), 'utf8'), input.content)
})

/** A run of one write as the chat makes it: planned, shown, allowed; what the file then holds. */
const writeOnce = async (
  before: string | undefined,
  input: Record<string, unknown>,
  options: { eol?: string; left?: (proposed: string) => string } = {},
) => {
  const { root } = await setup()
  const host = fsHost([{ name: 'ws', path: root }])
  const write = diskWrite()
  if (options.eol) write.eol = () => options.eol
  const reviews = createReviewStore()
  const tools = createWriteTools({ host, write, reviews })
  const file = path.join(root, 'src', 'e.txt')
  if (before !== undefined) await writeFile(file, before)
  const name = before === undefined ? 'create_file' : 'edit_file'
  const full = { path: 'src/e.txt', ...input }
  const shown = await planChange({ host, write }, name, full)
  assert.ok(shown.kind === 'create' || shown.kind === 'edit')
  put(reviews, shown, {
    finalText: () => options.left?.(shown.after),
    close: async () => {},
  })
  const out = (await tools[name]!.execute!(full, call('t'))) as Record<string, unknown>
  return { shown: shown.after, written: await readFile(file, 'utf8'), out }
}

test('a CRLF file: lines matched as read_file shows them, and the file stays CRLF', async () => {
  const before = 'one\r\ntwo\r\nthree\r\n'
  // Several lines in oldText, as the model read them (LF).
  const multi = await writeOnce(before, {
    edits: [{ oldText: 'one\ntwo', newText: 'ONE\nTWO' }],
  })
  assert.equal(multi.written, 'ONE\r\nTWO\r\nthree\r\n')
  assert.equal(multi.written, multi.shown)
  // One line in, several out.
  const grown = await writeOnce(before, { edits: [{ oldText: 'two', newText: 'a\nb' }] })
  assert.equal(grown.written, 'one\r\na\r\nb\r\nthree\r\n')
  // The whole content.
  const whole = await writeOnce(before, { content: 'one\nnew\n' })
  assert.equal(whole.written, 'one\r\nnew\r\n')
  // CRLF in the model's own words matches too, and an LF file takes none of it.
  const lf = await writeOnce('one\ntwo\n', {
    edits: [{ oldText: 'one\r\ntwo', newText: '1\r\n2' }],
  })
  assert.equal(lf.written, '1\n2\n')
})

test('a file of mixed line endings keeps the untouched lines as they were', async () => {
  const before = 'a\r\nb\r\nc\nd\r\ne\n'
  const edited = await writeOnce(before, { edits: [{ oldText: 'b', newText: 'B\nB2' }] })
  assert.equal(edited.written, 'a\r\nB\r\nB2\r\nc\nd\r\ne\n')
  const whole = await writeOnce(before, { content: 'new\na\nb\nc\nd\nlast\ne\n' })
  assert.equal(whole.written, 'new\r\na\r\nb\r\nc\nd\r\nlast\r\ne\n')
  // The editor's document has one ending for all: left alone, that is not the person's edit.
  const input = { edits: [{ oldText: 'b', newText: 'B' }] }
  const normalized = (text: string) => text.replace(/\r?\n/g, '\r\n')
  const untouched = await writeOnce(before, input, { left: normalized })
  assert.equal(untouched.written, untouched.shown)
  assert.equal(untouched.out['editedByPerson'], undefined)
  // A line the person changed there is written, the others as they were.
  const changed = await writeOnce(before, input, {
    left: (text) => normalized(text).replace('d', 'D'),
  })
  assert.equal(changed.written, 'a\r\nB\r\nc\nD\r\ne\n')
  assert.equal(changed.out['editedByPerson'], true)
})

test('a new file takes files.eol, else LF; a file of one line too', async () => {
  const content = 'x\ny\r\n'
  assert.equal((await writeOnce(undefined, { content })).written, 'x\ny\n')
  assert.equal((await writeOnce(undefined, { content }, { eol: 'auto' })).written, 'x\ny\n')
  const crlf = await writeOnce(undefined, { content }, { eol: '\r\n' })
  assert.equal(crlf.written, 'x\r\ny\r\n')
  assert.equal(crlf.written, crlf.shown)
  const one = await writeOnce(
    'only',
    { edits: [{ oldText: 'only', newText: 'on\nly' }] },
    { eol: '\r\n' },
  )
  assert.equal(one.written, 'on\r\nly')
})

test('guard: the review store - held per call, a second change to a file under review is seen (busy)', async () => {
  const { root } = await setup()
  const host = fsHost([{ name: 'ws', path: root }])
  const write = diskWrite()
  const reviews = createReviewStore()
  const a = await planChange({ host, write }, 'edit_file', { path: 'src/a.ts', content: 'A\n' })
  const r = await planChange({ host, write }, 'rename_file', { from: 'src/a.ts', to: 'src/b.ts' })
  assert.equal(reviews.busy([a.target.absolute]), false)
  reviews.hold('one', a)
  assert.equal(reviews.busy([a.target.absolute]), true)
  assert.equal(reviews.busy([path.join(root, 'src', 'b.ts')]), false)
  reviews.take('one')
  reviews.hold('two', r)
  // A rename holds both of its files.
  assert.equal(reviews.busy([path.join(root, 'src', 'b.ts')]), true)
  let closed = 0
  reviews.attach('nobody', { finalText: () => undefined, close: async () => void (closed += 1) })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(closed, 1, 'a review for a call not held is closed at once')
  await reviews.closeAll()
  assert.equal(reviews.busy([path.join(root, 'src', 'b.ts')]), false)
})

test('line counts: a line diff, not the whole file', () => {
  assert.deepEqual(lineChanges('a\nb\nc\n', 'a\nB\nc\n'), { added: 1, removed: 1 })
  assert.deepEqual(lineChanges('a\nb\nc\nd\n', 'x\na\nb\nc\nd\ny\n'), { added: 2, removed: 0 })
  assert.deepEqual(lineChanges('a\nb\nc\nd\ne\n', 'a\nc\nX\ne\n'), { added: 1, removed: 2 })
  assert.deepEqual(lineChanges('', 'a\nb'), { added: 2, removed: 0 })
})

test('the consent card: each write tool says what it changes, where, how many lines', async () => {
  const { root } = await setup()
  const host = fsHost([{ name: 'ws', path: root }])
  const write = diskWrite()
  const tools = createWriteTools({ host, write, reviews: createReviewStore() })
  const say = (name: string, input: unknown) => approvalSummaryOf(tools[name])!(input)
  assert.match(
    (await say('edit_file', { path: 'src/a.ts', edits: [{ oldText: 'two', newText: 'TWO' }] }))!,
    /^Edit src\/a\.ts: \+1 -1 lines\nShown in VS Code's diff view/,
  )
  assert.match(
    (await say('create_file', { path: 'src/n.ts', content: 'x\ny\n' }))!,
    /^Create src\/n\.ts: \+3 lines/,
  )
  assert.match(
    (await say('rename_file', { from: 'src/a.ts', to: 'src/b.ts' }))!,
    /^Rename src\/a\.ts to src\/b\.ts$/,
  )
  assert.match((await say('delete_file', { path: 'src/a.ts' }))!, /^Delete src\/a\.ts: -3 lines/)
  assert.match(
    (await say('edit_file', { path: '.env', content: 'x' }))!,
    /^Cannot be made: .*deny list/,
  )
  assert.equal(
    describeChange(
      await planChange({ host, write }, 'edit_file', { path: 'src/a.ts', content: 'one\n' }),
    ),
    "Edit src/a.ts: +0 -1 line\nShown in VS Code's diff view: you may change it there before you allow it.",
  )
})
