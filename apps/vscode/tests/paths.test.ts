// The path guards of the workspace tools (a security boundary): every refusal has its test here,
// and each was checked by a mutation (the guard taken out, the test fails) - see MAINTAINERS.md.
import assert from 'node:assert/strict'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import {
  DEFAULT_DENY,
  PathRefusedError,
  createDenyList,
  globToRegExp,
  relativeSegments,
  resolveWorkspacePath,
  type WorkspaceFolder,
} from '../src/tools/paths.ts'
import { tempDir } from './helpers/fs-host.ts'

const deny = createDenyList(DEFAULT_DENY)

/** A workspace folder with files, and a secret OUTSIDE it. */
const fixture = async () => {
  const base = await tempDir()
  const root = path.join(base, 'project')
  const outside = path.join(base, 'outside')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await mkdir(outside, { recursive: true })
  await writeFile(path.join(root, 'src', 'a.ts'), 'export const a = 1\n')
  await writeFile(path.join(root, '.env'), 'TOKEN=secret\n')
  await writeFile(path.join(outside, 'secret.txt'), 'outside the workspace\n')
  const folders: WorkspaceFolder[] = [{ name: 'project', path: root }]
  return { base, root, outside, folders }
}

const refused = async (p: Promise<unknown>, pattern: RegExp) => {
  await assert.rejects(p, (err: unknown) => {
    assert.ok(err instanceof PathRefusedError, `not a refusal: ${String(err)}`)
    assert.match(err.message, pattern)
    return true
  })
}

test('a relative path inside the folder resolves to its real path', async () => {
  const { root, folders } = await fixture()
  const r = await resolveWorkspacePath(folders, 'src/a.ts', deny)
  assert.equal(r.real, path.join(root, 'src', 'a.ts'))
  assert.equal(r.display, 'src/a.ts')
  // `./` and backslashes are the same path.
  assert.equal((await resolveWorkspacePath(folders, './src\\a.ts', deny)).display, 'src/a.ts')
})

test('guard: absolute paths are refused, even one inside the folder', async () => {
  const { root, outside, folders } = await fixture()
  await refused(resolveWorkspacePath(folders, path.join(root, 'src/a.ts'), deny), /absolute/)
  await refused(resolveWorkspacePath(folders, path.join(outside, 'secret.txt'), deny), /absolute/)
  await refused(resolveWorkspacePath(folders, '/etc/passwd', deny), /absolute/)
})

test('guard: Windows drive and UNC paths, `~` and URIs are refused', async () => {
  const { folders } = await fixture()
  for (const p of [
    'C:\\Windows\\win.ini',
    'c:/x',
    '\\\\server\\share\\x',
    '~/.ssh/id_rsa',
    'file:///etc/passwd',
  ]) {
    await refused(resolveWorkspacePath(folders, p, deny), /absolute/)
  }
})

test('guard: any `..` segment is refused, also one that would stay inside', async () => {
  const { folders } = await fixture()
  await refused(resolveWorkspacePath(folders, '../outside/secret.txt', deny), /"\.\."/)
  await refused(resolveWorkspacePath(folders, 'src/../../outside/secret.txt', deny), /"\.\."/)
  await refused(resolveWorkspacePath(folders, 'src/../src/a.ts', deny), /"\.\."/)
  await refused(resolveWorkspacePath(folders, 'src\\..\\..\\x', deny), /"\.\."/)
})

test('guard: empty, NUL and over-long paths are refused', async () => {
  const { folders } = await fixture()
  await refused(resolveWorkspacePath(folders, '', deny), /empty/)
  await refused(resolveWorkspacePath(folders, '   ', deny), /empty/)
  await refused(resolveWorkspacePath(folders, 'src/a.ts\0.png', deny), /NUL/)
  await refused(resolveWorkspacePath(folders, 'a/'.repeat(600), deny), /too long/)
  await refused(resolveWorkspacePath(folders, 42 as never, deny), /string/)
})

test('guard: a symlink that leads out of the folder is refused (a file, and a folder on the way)', async () => {
  const { root, outside, folders } = await fixture()
  await symlink(path.join(outside, 'secret.txt'), path.join(root, 'innocent.txt'))
  await symlink(outside, path.join(root, 'linked-dir'))
  await refused(resolveWorkspacePath(folders, 'innocent.txt', deny), /outside the workspace/)
  await refused(
    resolveWorkspacePath(folders, 'linked-dir/secret.txt', deny),
    /outside the workspace/,
  )
})

test('a symlink that stays inside the folder is followed', async () => {
  const { root, folders } = await fixture()
  await symlink(path.join(root, 'src', 'a.ts'), path.join(root, 'alias.ts'))
  const r = await resolveWorkspacePath(folders, 'alias.ts', deny)
  assert.equal(r.real, path.join(root, 'src', 'a.ts'))
})

test('guard: a file of the deny list is refused by the name asked', async () => {
  const { root, folders } = await fixture()
  await writeFile(path.join(root, '.env.local'), 'X=1\n')
  await writeFile(path.join(root, 'server.pem'), 'pem\n')
  await writeFile(path.join(root, 'tls.key'), 'key\n')
  await mkdir(path.join(root, 'keys'))
  await writeFile(path.join(root, 'keys', 'id_ed25519'), 'ssh\n')
  for (const p of ['.env', '.env.local', 'server.pem', 'TLS.KEY', 'keys/id_ed25519']) {
    await refused(resolveWorkspacePath(folders, p, deny), /deny list/)
  }
})

test('guard: a link to a denied file is refused by its real name', async () => {
  const { root, folders } = await fixture()
  await symlink(path.join(root, '.env'), path.join(root, 'notes.txt'))
  await refused(resolveWorkspacePath(folders, 'notes.txt', deny), /deny list/)
})

test('guard: a denied name matches any segment (a folder of that name too)', async () => {
  const { root, folders } = await fixture()
  await mkdir(path.join(root, '.env.d'))
  await writeFile(path.join(root, '.env.d', 'app.txt'), 'X=1\n')
  await refused(resolveWorkspacePath(folders, '.env.d/app.txt', deny), /deny list/)
})

test('guard: with several folders a path must name its folder', async () => {
  const { base, root, folders } = await fixture()
  const other = path.join(base, 'other')
  await mkdir(other)
  await writeFile(path.join(other, 'b.ts'), 'b\n')
  const two: WorkspaceFolder[] = [...folders, { name: 'other', path: other }]
  await refused(resolveWorkspacePath(two, 'src/a.ts', deny), /folder's name/)
  const r = await resolveWorkspacePath(two, 'other/b.ts', deny)
  assert.equal(r.real, path.join(other, 'b.ts'))
  assert.equal(r.display, 'other/b.ts')
  assert.equal(
    (await resolveWorkspacePath(two, 'project/src/a.ts', deny)).real,
    path.join(root, 'src', 'a.ts'),
  )
})

test('a missing file and a folder are refused (not read)', async () => {
  const { folders } = await fixture()
  await refused(resolveWorkspacePath(folders, 'src/nope.ts', deny), /does not exist/)
  await refused(resolveWorkspacePath(folders, '.', deny), /empty|name a file/)
  await refused(resolveWorkspacePath([], 'a.ts', deny), /no folder/)
})

test('the deny list: names anywhere, paths from the folder, case-insensitive, blanks skipped', () => {
  const d = createDenyList(['.env*', 'config/secrets/**', '  ', 3 as never, '*.{pem,p12}'])
  assert.equal(d.denies('.env'), true)
  assert.equal(d.denies('apps/web/.env.production'), true)
  assert.equal(d.denies('config/secrets/db.json'), true)
  assert.equal(d.denies('other/config/secrets/db.json'), false)
  assert.equal(d.denies('certs/a.P12'), true)
  assert.equal(d.denies('src/environment.ts'), false)
  assert.equal(d.denies('README.md'), false)
  assert.equal(globToRegExp('**/*.ts').test('a/b/c.ts'), true)
  assert.equal(globToRegExp('**/*.ts').test('c.ts'), true)
  assert.equal(globToRegExp('*.ts').test('a/c.ts'), false)
  assert.deepEqual(relativeSegments('a//b/./c'), ['a', 'b', 'c'])
})
