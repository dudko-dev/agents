// What a published package's tarball may hold and reach: packed as release.yml packs it
// (`pnpm pack`), then read. Nothing in it names a private package of this workspace, imports
// anything it does not declare, or reaches a file outside itself - in the repository all three
// work, and each of them breaks the package for whoever installs it.
//
// Used by the `tests/packed.test.ts` of the packages it is held to; run after their build.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

/** The names of the workspace's packages that are never on npm. */
export const privatePackages = (root = ROOT) =>
  ['packages', 'apps', 'examples'].flatMap((group) =>
    readdirSync(join(root, group), { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(join(root, group, e.name, 'package.json')))
      .map((e) => JSON.parse(readFileSync(join(root, group, e.name, 'package.json'), 'utf8')))
      .filter((manifest) => manifest.private === true)
      .map((manifest) => manifest.name),
  )

const filesUnder = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)],
  )

/**
 * Packs the package in `dir` into a temporary directory and unpacks it there.
 * @returns {{ root: string, files: string[], manifest: any, tarball: string, size: number, remove: () => void }}
 *   `files` are paths inside the package, with `/`; `size` is the tarball's, in bytes.
 */
export const pack = (dir) => {
  const out = mkdtempSync(join(tmpdir(), 'packed-'))
  try {
    execFileSync('pnpm', ['pack', '--pack-destination', out], { cwd: dir, stdio: 'ignore' })
    const tarball = readdirSync(out).find((f) => f.endsWith('.tgz'))
    execFileSync('tar', ['-xzf', tarball], { cwd: out })
    const root = join(out, 'package')
    return {
      root,
      files: filesUnder(root)
        .map((f) => relative(root, f).split(sep).join('/'))
        .sort(),
      manifest: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')),
      tarball: basename(tarball),
      size: statSync(join(out, tarball)).size,
      remove: () => rmSync(out, { recursive: true, force: true }),
    }
  } catch (e) {
    rmSync(out, { recursive: true, force: true })
    throw e
  }
}

const CODE = /\.(?:m?js|cjs|d\.ts|d\.mts|d\.cts|ts)$/

/** What a built file imports, requires or re-exports: the specifiers as written. */
export const specifiersOf = (code) =>
  [
    ...code.matchAll(
      /(?:^\s*(?:import|export)\b[^'"\n;]*?\bfrom\s*|^\s*\}\s*from\s*|^\s*import\s+|\bimport\(\s*|\brequire\(\s*|<reference\s+types=)(['"])([^'"\n]+)\1/gm,
    ),
  ].map((m) => m[2])

const packageOf = (specifier) =>
  specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/')

/**
 * What is wrong with a packed package, one sentence a problem; none means it may be published.
 * @param {ReturnType<typeof pack>} packed
 * @param {string[]} [hidden] the private package names (the workspace's)
 */
export const packedProblems = (packed, hidden = privatePackages()) => {
  const { root, files, manifest } = packed
  const problems = []
  const say = (problem) => problems.push(problem)

  if (manifest.private) say('package.json says "private"')
  if (JSON.stringify(manifest).includes('"workspace:')) say('package.json still says "workspace:"')
  const declared = new Set()
  for (const field of [
    'dependencies',
    'peerDependencies',
    'optionalDependencies',
    'devDependencies',
  ]) {
    for (const name of Object.keys(manifest[field] ?? {})) {
      if (hidden.includes(name)) say(`package.json ${field} names the private package ${name}`)
      if (field !== 'devDependencies') declared.add(name)
    }
  }
  for (const needed of ['README.md', 'LICENSE']) {
    if (!files.includes(needed)) say(`${needed} is not in the package`)
  }
  for (const file of files.filter((f) => f.endsWith('.map'))) say(`${file}: a source map`)

  // Every target of `exports` and `bin` is in the package.
  const targets = (value) =>
    typeof value === 'string' ? [value] : Object.values(value ?? {}).flatMap(targets)
  for (const target of [...targets(manifest.exports), ...targets(manifest.bin)]) {
    const path = target.replace(/^\.\//, '')
    const found = path.includes('*')
      ? files.some((f) => f.startsWith(path.slice(0, path.indexOf('*'))))
      : files.includes(path)
    if (!found) say(`package.json points at ${target}, which is not in the package`)
  }

  // Names that could be nothing else: searched for in every file's text. The rest (`app`,
  // `site`, ...) are words, and are caught where they are imported or depended on.
  const distinct = hidden.filter(
    (name) => name === '@dudko.dev/test-servers' || name.startsWith('swarm-'),
  )
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8')
    for (const name of distinct) {
      if (text.includes(name)) say(`${file}: names the private package ${name}`)
    }
    if (file.endsWith('.md')) {
      // A relative link is followed where the package was installed: what it names must be there.
      for (const [, link] of text.matchAll(/\]\(([^)#\s]+)/g)) {
        if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(link)) continue
        const to = resolve(root, dirname(file), link)
        if (relative(root, to).startsWith('..')) say(`${file}: links outside the package: ${link}`)
        else if (!existsSync(to)) say(`${file}: links to ${link}, which is not in the package`)
      }
    }
    if (!CODE.test(file)) continue
    for (const specifier of specifiersOf(text)) {
      if (specifier.startsWith('.')) {
        const target = resolve(root, dirname(file), specifier)
        if (relative(root, target).startsWith('..')) {
          say(`${file}: imports ${specifier}, outside the package`)
          continue
        }
        // A declaration file names its neighbour by the JavaScript it types.
        const stem = target.replace(/\.(m|c)?js$/, '')
        const there = [target, `${stem}.d.ts`, `${stem}.d.mts`, `${stem}.d.cts`]
        if (!there.some((f) => existsSync(f)))
          say(`${file}: imports ${specifier}, which is not there`)
        continue
      }
      if (specifier.startsWith('node:') || isBuiltin(specifier)) continue
      if (!declared.has(packageOf(specifier))) {
        say(`${file}: imports ${specifier}, which package.json does not declare`)
      }
    }
  }
  return problems
}
