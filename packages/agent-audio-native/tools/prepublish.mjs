// Gets the packages ready for `npm publish`, the napi-rs way: one package per system with its
// binary, and the main package naming them as optional dependencies. PUBLISHES NOTHING.
//
//   node tools/prepublish.mjs            copy prebuilds/<target>/* into npm/<target>/, and write
//                                        optionalDependencies into package.json
//   node tools/prepublish.mjs --check    say what is there and what is missing; change nothing
//   node tools/prepublish.mjs --verify   fail unless the step above was done (`prepublishOnly`)
//
// The optional dependencies are not kept in package.json: an install of the repository would ask
// the registry for packages that are made from it.
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const check = process.argv.includes('--check')
const main = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const targets = readdirSync(path.join(root, 'npm')).sort()

if (process.argv.includes('--verify')) {
  const named = main.optionalDependencies ?? {}
  const absent = targets.filter((target) => named[`${main.name}-${target}`] !== main.version)
  if (absent.length)
    throw new Error(
      `package.json does not name the binaries of ${absent.join(', ')}: run tools/prepublish.mjs first.`,
    )
  process.exit(0)
}

const ready = []
const missing = []
for (const target of targets) {
  const from = path.join(root, 'prebuilds', target)
  const to = path.join(root, 'npm', target)
  const pkg = JSON.parse(readFileSync(path.join(to, 'package.json'), 'utf8'))
  if (pkg.version !== main.version)
    throw new Error(`${pkg.name} is ${pkg.version}, the main package ${main.version}`)
  if (!existsSync(path.join(from, 'audio.node'))) {
    missing.push(target)
    continue
  }
  ready.push(pkg.name)
  if (check) continue
  for (const file of ['audio.node', 'THIRD_PARTY_NOTICES.txt'])
    copyFileSync(path.join(from, file), path.join(to, file))
  copyFileSync(path.join(root, 'LICENSE'), path.join(to, 'LICENSE'))
}
console.log(`Ready: ${ready.join(', ') || 'none'}`)
if (missing.length) console.log(`No binary built for: ${missing.join(', ')}`)
if (!check) {
  if (missing.length) throw new Error('Every system needs its binary before a publish.')
  for (const file of ['index.js', 'index.cjs', 'index.d.ts'])
    if (!existsSync(path.join(root, 'dist', file)))
      throw new Error(`dist/${file} is not there: build the package first (pnpm build).`)
  main.optionalDependencies = Object.fromEntries(ready.map((name) => [name, main.version]))
  writeFileSync(path.join(root, 'package.json'), `${JSON.stringify(main, null, 2)}\n`)
  console.log('package.json now names them as optionalDependencies. Do not commit that.')
}
