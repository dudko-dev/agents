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
  reviewKey,
  WRITE_LIMITS,
  type FileChange,
  type WriteHost,
} from '../src/tools/write-tools.ts'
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

test('guard: the change is checked again when the tool runs; a reviewed file that changed is not written', async () => {
  const { root } = await setup()
  const host = fsHost([{ name: 'ws', path: root }])
  const write = diskWrite()
  const reviews = createReviewStore()
  const tools = createWriteTools({ host, write, reviews })
  const input = { path: 'src/a.ts', edits: [{ oldText: 'one', newText: 'ONE' }] }
  const shown = await planChange({ host, write }, 'edit_file', input)
  let closed = 0
  reviews.put(reviewKey(shown), shown, {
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
  reviews.put(reviewKey(shown), shown, { finalText: () => undefined, close: async () => {} })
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
  reviews.put(reviewKey(shown), shown, { finalText: () => 'bad\0', close: async () => {} })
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
  reviews.put(reviewKey(shown), shown, { finalText: () => undefined, close: async () => {} })
  await writeFile(path.join(root, 'src', 'a.ts'), 'changed meanwhile\n')
  const out = await tools.delete_file!.execute!({ path: 'src/a.ts' }, {
    toolCallId: 't',
    messages: [],
    context: {},
  } as never)
  assert.match(JSON.stringify(out), /changed after the diff/)
  assert.equal(write.applied.length, 0)
})
