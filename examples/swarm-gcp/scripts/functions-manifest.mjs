// The Firebase functions' package.json and package-lock.json (dist/functions): what `firebase
// deploy` uploads, and so what Google's build installs. That build runs `npm ci` when the source
// has a package-lock.json (the Node.js buildpack's rule) - an install of exactly what the lockfile
// names, every package and every one of their dependencies - and an `npm install` without one,
// which takes the newest version every range allows on the day of the deploy.
//
//   - package.json names the direct dependencies at the EXACT version this workspace resolved
//     (pnpm-lock.yaml's), never a range: `@dudko.dev/agent` at the version of packages/agent;
//   - package-lock.json (lockfile v3) is pnpm-lock.yaml's graph of those dependencies, laid out as
//     npm lays out a node_modules: every package at the version pnpm-lock.yaml resolved, with the
//     integrity pnpm-lock.yaml has for it. The core's is not known before it is published (the
//     functions install the core from npm): its version is exact, its tarball is not checked.
//
// Pure (reads files, writes nothing): build.mjs writes both, tests/deploy.test.ts checks them.
// Offline.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Bundled into the functions: not on npm.
export const BUNDLED = new Set(['swarm-shared'])

// What the functions need besides what the bundle imports (firebase-functions needs it installed).
const ALSO = ['firebase-admin', 'firebase-functions']

// A version and nothing else: no range, no tag, no workspace link.
export const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

export const REGISTRY = 'https://registry.npmjs.org'
export const tarballOf = (name, version) =>
  `${REGISTRY}/${name}/-/${name.split('/').pop()}-${version}.tgz`

const CORE = '@dudko.dev/agent'
const IMPORTER = 'examples/swarm-gcp'
const CORE_IMPORTER = 'packages/agent'

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

// --- pnpm-lock.yaml ------------------------------------------------------------------------------

// pnpm-lock.yaml (lockfile v9) is a small, regular YAML: maps by indentation, plain or single-
// quoted scalars, flow maps `{a: b}`, flow lists `[a, b]` and block lists `- a`. This reads that
// subset and refuses anything else: a lockfile it does not understand fails the build, not the
// deploy.
const unquote = (s) => {
  if (s.startsWith("'")) {
    if (!s.endsWith("'") || s.length < 2) throw new Error(`pnpm-lock.yaml: a bad string: ${s}`)
    return s.slice(1, -1).replaceAll("''", "'")
  }
  if (s.startsWith('"')) return JSON.parse(s)
  return s
}

const splitFlow = (body) => {
  const parts = []
  let current = ''
  let quote
  for (const ch of body) {
    if (quote) {
      current += ch
      if (ch === quote) quote = undefined
    } else if (ch === "'" || ch === '"') {
      quote = ch
      current += ch
    } else if (ch === ',') {
      parts.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  if (current.trim()) parts.push(current)
  return parts.map((p) => p.trim())
}

const keyValue = (line) => {
  let key
  let rest
  if (line.startsWith("'")) {
    let end = 1
    for (; end < line.length; end++) {
      if (line[end] === "'") {
        if (line[end + 1] === "'") end++
        else break
      }
    }
    key = unquote(line.slice(0, end + 1))
    rest = line.slice(end + 1)
  } else {
    const m = /^([^:]+?)(:(?: |$).*)$/.exec(line)
    if (!m) throw new Error(`pnpm-lock.yaml: not a key: ${line}`)
    key = m[1]
    rest = m[2]
  }
  if (!rest.startsWith(':')) throw new Error(`pnpm-lock.yaml: not a key: ${line}`)
  return [key, rest.slice(1).trim()]
}

const valueOf = (s) => {
  if (s.startsWith('{')) {
    if (!s.endsWith('}')) throw new Error(`pnpm-lock.yaml: a bad map: ${s}`)
    return Object.fromEntries(
      splitFlow(s.slice(1, -1)).map((part) => {
        const [k, v] = keyValue(part)
        return [k, valueOf(v)]
      }),
    )
  }
  if (s.startsWith('[')) {
    if (!s.endsWith(']')) throw new Error(`pnpm-lock.yaml: a bad list: ${s}`)
    return splitFlow(s.slice(1, -1)).map(valueOf)
  }
  if (s === 'true') return true
  if (s === 'false') return false
  return unquote(s)
}

export const parseLockfile = (text) => {
  const root = {}
  // A key whose value is on the lines below it is a map or a list - known at its first line.
  const stack = [{ indent: -1, node: root }]
  // A block scalar (`key: |-`): the lines indented deeper than its key are its text.
  let block
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const indent = raw.length - raw.trimStart().length
    if (block && (!line || indent > block.indent)) {
      block.lines.push(raw.slice(block.indent + 2))
      block.holder[block.key] = block.lines.join('\n').trim()
      continue
    }
    block = undefined
    if (!line || line.startsWith('#')) continue
    while (stack.length > 1 && stack.at(-1).indent >= indent) stack.pop()
    const top = stack.at(-1)
    if (top.node === null) {
      top.node = line.startsWith('- ') ? [] : {}
      top.holder[top.key] = top.node
    }
    if (line.startsWith('- ')) {
      if (!Array.isArray(top.node)) throw new Error(`pnpm-lock.yaml: a list item out of place`)
      top.node.push(valueOf(line.slice(2).trim()))
      continue
    }
    if (Array.isArray(top.node)) throw new Error(`pnpm-lock.yaml: a key in a list: ${line}`)
    const [key, rest] = keyValue(line)
    if (rest === '') {
      top.node[key] = null
      stack.push({ indent, node: null, holder: top.node, key })
    } else if (/^[|>][-+]?$/.test(rest)) {
      top.node[key] = ''
      block = { indent, holder: top.node, key, lines: [] }
    } else {
      top.node[key] = valueOf(rest)
    }
  }
  return root
}

// --- the functions' package.json ------------------------------------------------------------------

// Dependencies as the functions may name them: each at one exact version - a range, a tag or a
// workspace link is refused (the deploy would resolve it again, on its own day).
export const pinned = (dependencies) => {
  for (const [name, version] of Object.entries(dependencies)) {
    if (typeof version !== 'string' || !EXACT_VERSION.test(version)) {
      throw new Error(`the functions' package.json cannot name ${name}: ${version}`)
    }
  }
  return dependencies
}

// The version of `name` this project resolved: its node_modules (pnpm's link of the locked one).
export const resolvedVersion = (root, name) =>
  readJson(join(root, 'node_modules', ...name.split('/'), 'package.json')).version

// `used`: the packages the bundle imports (esbuild's metafile). Every production dependency of the
// project is listed too, and what firebase-functions needs.
export const functionsManifest = (root, used = []) => {
  const pkg = readJson(join(root, 'package.json'))
  const agent = readJson(join(root, '..', '..', 'packages', 'agent', 'package.json'))
  const names = [...new Set([...used, ...Object.keys(pkg.dependencies), ...ALSO])]
    .filter((name) => !BUNDLED.has(name))
    .sort()
  const dependencies = pinned(
    Object.fromEntries(
      names.map((name) => [name, name === CORE ? agent.version : resolvedVersion(root, name)]),
    ),
  )
  return {
    name: 'swarm-gcp-functions',
    private: true,
    type: 'module',
    main: 'index.js',
    engines: { node: '22' },
    dependencies,
  }
}

// --- the functions' package-lock.json ------------------------------------------------------------

const versionOfRef = (ref) => ref.replace(/\(.*$/, '')

// The graph pnpm-lock.yaml has of the functions' dependencies. A package is pnpm's snapshot id
// (`name@version(peers)`): one version under other peers is another package, laid out apart.
const graphOf = (root, lock, manifest) => {
  const importer = lock.importers?.[IMPORTER]
  const core = lock.importers?.[CORE_IMPORTER]
  if (!importer || !core) throw new Error(`pnpm-lock.yaml has no ${IMPORTER} or ${CORE_IMPORTER}`)
  const agent = readJson(join(root, '..', '..', 'packages', 'agent', 'package.json'))
  const refOf = (deps, name, of) => {
    const ref = deps?.[name]?.version ?? deps?.[name]
    if (typeof ref !== 'string' || ref.startsWith('link:') || ref.startsWith('file:')) {
      throw new Error(`${of}: ${name} is not a package of the registry (${String(ref)})`)
    }
    return ref
  }
  const nodes = new Map()
  const node = (id) => {
    const known = nodes.get(id)
    if (known) return known
    let made
    if (id === CORE) {
      made = {
        name: CORE,
        version: agent.version,
        deps: new Map(
          [
            ...Object.keys(core.dependencies ?? {}),
            ...Object.keys(core.optionalDependencies ?? {}),
          ].map((name) => [
            name,
            `${name}@${refOf({ ...core.dependencies, ...core.optionalDependencies }, name, CORE)}`,
          ]),
        ),
        optional: new Set(Object.keys(core.optionalDependencies ?? {})),
        peers: agent.peerDependencies ?? {},
        peersMeta: agent.peerDependenciesMeta,
        meta: { engines: agent.engines },
      }
    } else {
      const at = id.indexOf('@', 1)
      const name = id.slice(0, at)
      const version = versionOfRef(id.slice(at + 1))
      const meta = lock.packages?.[`${name}@${version}`]
      if (!meta) throw new Error(`pnpm-lock.yaml has no package ${name}@${version}`)
      const snapshot = lock.snapshots?.[id] ?? {}
      const all = { ...snapshot.dependencies, ...snapshot.optionalDependencies }
      made = {
        name,
        version,
        integrity: meta.resolution?.integrity,
        deps: new Map(Object.keys(all).map((dep) => [dep, `${dep}@${refOf(all, dep, id)}`])),
        optional: new Set(Object.keys(snapshot.optionalDependencies ?? {})),
        peers: meta.peerDependencies ?? {},
        peersMeta: meta.peerDependenciesMeta,
        meta,
      }
      if (!made.integrity) throw new Error(`pnpm-lock.yaml has no integrity for ${name}@${version}`)
    }
    nodes.set(id, made)
    return made
  }
  const roots = new Map(
    Object.keys(manifest.dependencies).map((name) => [
      name,
      name === CORE
        ? CORE
        : `${name}@${refOf({ ...importer.devDependencies, ...importer.dependencies }, name, IMPORTER)}`,
    ]),
  )
  return { roots, node }
}

const parentOf = (location) => {
  const i = location.lastIndexOf('/node_modules/')
  return i < 0 ? '' : location.slice(0, i)
}
const slotOf = (dir, name) => (dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`)

// npm's layout of the graph: a package goes to the top of node_modules while the name is free
// there, and under the package that needs it when another version holds the name above. A peer
// dependency is looked up from the package's parent (npm refuses one under the package itself).
const layoutOf = ({ roots, node }) => {
  const tree = new Map()
  const lookup = (from, name) => {
    for (let dir = from; ; dir = parentOf(dir)) {
      const slot = slotOf(dir, name)
      if (tree.has(slot)) return slot
      if (dir === '') return undefined
    }
  }
  const queue = []
  for (const [name, id] of roots) {
    tree.set(slotOf('', name), id)
    queue.push(slotOf('', name))
  }
  while (queue.length) {
    const location = queue.shift()
    if (location.split('/node_modules/').length > 40) {
      throw new Error(`the functions' dependencies nest too deep at ${location}`)
    }
    const pkg = node(tree.get(location))
    for (const [name, id] of pkg.deps) {
      const from = name in pkg.peers ? parentOf(location) : location
      const found = lookup(from, name)
      if (found && tree.get(found) === id) continue
      const at = found ? slotOf(from, name) : slotOf('', name)
      if (tree.has(at)) {
        throw new Error(`the functions' dependencies cannot be laid out: ${at} is taken`)
      }
      tree.set(at, id)
      queue.push(at)
    }
  }
  // Every dependency of every package resolves - from where it is - to the version pnpm resolved.
  for (const [location, id] of tree) {
    const pkg = node(id)
    for (const [name, want] of pkg.deps) {
      const found = lookup(name in pkg.peers ? parentOf(location) : location, name)
      if (!found || tree.get(found) !== want) {
        throw new Error(`the functions' layout breaks ${pkg.name}'s ${name} at ${location}`)
      }
    }
  }
  // What only optional dependencies bring is optional (npm skips it where it cannot install).
  const required = new Set()
  const walk = [...roots.keys()].map((name) => slotOf('', name))
  while (walk.length) {
    const location = walk.pop()
    if (required.has(location)) continue
    required.add(location)
    const pkg = node(tree.get(location))
    for (const name of pkg.deps.keys()) {
      if (pkg.optional.has(name)) continue
      walk.push(lookup(name in pkg.peers ? parentOf(location) : location, name))
    }
  }
  return { tree, required }
}

export const functionsLockfile = (root, manifest, lockText) => {
  const lock = parseLockfile(
    lockText ?? readFileSync(join(root, '..', '..', 'pnpm-lock.yaml'), 'utf8'),
  )
  if (String(lock.lockfileVersion) !== '9.0') {
    throw new Error(`pnpm-lock.yaml: lockfile version ${lock.lockfileVersion}, not 9.0`)
  }
  const graph = graphOf(root, lock, manifest)
  const { tree, required } = layoutOf(graph)
  const packages = {
    '': {
      name: manifest.name,
      dependencies: manifest.dependencies,
      engines: manifest.engines,
    },
  }
  for (const location of [...tree.keys()].sort()) {
    const pkg = graph.node(tree.get(location))
    const dependencies = {}
    const optionalDependencies = {}
    for (const [name, id] of pkg.deps) {
      if (name in pkg.peers) continue
      const version = graph.node(id).version
      ;(pkg.optional.has(name) ? optionalDependencies : dependencies)[name] = version
    }
    const { engines, os, cpu, libc } = pkg.meta
    packages[location] = {
      version: pkg.version,
      resolved: tarballOf(pkg.name, pkg.version),
      ...(pkg.integrity ? { integrity: pkg.integrity } : {}),
      ...(required.has(location) ? {} : { optional: true }),
      ...(Object.keys(dependencies).length ? { dependencies } : {}),
      ...(Object.keys(optionalDependencies).length ? { optionalDependencies } : {}),
      ...(Object.keys(pkg.peers).length ? { peerDependencies: pkg.peers } : {}),
      ...(pkg.peersMeta ? { peerDependenciesMeta: pkg.peersMeta } : {}),
      ...(engines ? { engines } : {}),
      ...(os ? { os } : {}),
      ...(cpu ? { cpu } : {}),
      ...(libc ? { libc } : {}),
    }
  }
  return { name: manifest.name, lockfileVersion: 3, requires: true, packages }
}
