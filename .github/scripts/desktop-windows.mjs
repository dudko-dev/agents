#!/usr/bin/env node
// Makes the Windows build of apps/app-flutter run on a Windows that has no Visual C++
// redistributable: the app, its plugins and the model engine link the runtime dynamically, so the
// DLLs they import are put beside ai_agent.exe (Microsoft's "app-local deployment"), taken from
// the Visual Studio that built them. .github/workflows/publish-desktop.yml runs it;
// desktop-windows.test.mjs tests it.
//
//   node .github/scripts/desktop-windows.mjs <bundle> <VC\Redist\MSVC folder>
//
// It reads every .exe and .dll in the bundle for what it imports, copies the runtime's DLLs that
// are missing (or older than the Visual Studio's) to the bundle's root, then does the same for
// what those import. It also holds the bundle's root to what the app's updater accepts.
import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

export const EXECUTABLE = 'ai_agent.exe'

const RUNTIME = /^(msvcp|vcruntime|vcomp|concrt|vccorlib)\d\w*\.dll$/i
const DEBUG = /^((msvcp|vcruntime|vcomp|concrt|vccorlib)\d\w*d|ucrtbased)\.dll$/i

/** The DLLs a PE file imports, at load time and delayed. */
export const peImports = (bytes, name = 'file') => {
  const bad = () => new Error(`${name} is not a readable Windows program or DLL`)
  if (bytes.length < 0x40 || bytes.toString('latin1', 0, 2) !== 'MZ') throw bad()
  const pe = bytes.readUInt32LE(0x3c)
  if (bytes.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw bad()
  const optional = pe + 24
  const magic = bytes.readUInt16LE(optional)
  if (magic !== 0x10b && magic !== 0x20b) throw bad()
  const directories = optional + (magic === 0x20b ? 112 : 96)
  const count = bytes.readUInt32LE(directories - 4)
  const first = optional + bytes.readUInt16LE(pe + 20)
  const sections = Array.from({ length: bytes.readUInt16LE(pe + 6) }, (_, i) => {
    const at = first + i * 40
    return {
      virtual: bytes.readUInt32LE(at + 12),
      size: Math.max(bytes.readUInt32LE(at + 8), bytes.readUInt32LE(at + 16)),
      raw: bytes.readUInt32LE(at + 20),
    }
  })
  const offset = (rva) => {
    const found = sections.find((s) => rva >= s.virtual && rva < s.virtual + s.size)
    if (!found) throw bad()
    return rva - found.virtual + found.raw
  }
  const text = (rva) => {
    const at = offset(rva)
    return bytes.toString('latin1', at, bytes.indexOf(0, at))
  }
  const names = []
  // Directory 1: imports (20 bytes each, the name at 12); 13: delayed imports (32, at 4).
  for (const [index, size, field] of [
    [1, 20, 12],
    [13, 32, 4],
  ]) {
    if (index >= count) continue
    const rva = bytes.readUInt32LE(directories + index * 8)
    if (rva === 0) continue
    for (let at = offset(rva); bytes.readUInt32LE(at + field) !== 0; at += size) {
      names.push(text(bytes.readUInt32LE(at + field)))
    }
  }
  return names
}

/** A file's version from its VS_FIXEDFILEINFO, as four numbers; zeros when it has none. */
export const fileVersion = (bytes) => {
  const at = bytes.indexOf(Buffer.from([0xbd, 0x04, 0xef, 0xfe]))
  if (at < 0 || at + 16 > bytes.length) return [0, 0, 0, 0]
  const [high, low] = [bytes.readUInt32LE(at + 8), bytes.readUInt32LE(at + 12)]
  return [high >>> 16, high & 0xffff, low >>> 16, low & 0xffff]
}

const newer = (a, b) => {
  const i = a.findIndex((part, at) => part !== b[at])
  return i >= 0 && a[i] > b[i]
}

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })

/** The x64 runtime DLLs under `redist` (…/VC/Redist/MSVC): the newest of each name. */
export const redistributables = (redist) => {
  const found = new Map()
  for (const path of walk(redist)) {
    const parts = path.split(sep).map((part) => part.toLowerCase())
    const name = parts.at(-1)
    const folder = parts.at(-2) ?? ''
    if (!RUNTIME.test(name) || DEBUG.test(name)) continue
    if (parts.at(-3) !== 'x64' || !/^microsoft\.vc\d+\.(crt|openmp)$/.test(folder)) continue
    if (parts.includes('onecore') || parts.includes('debug_nonredist')) continue
    const version = fileVersion(readFileSync(path))
    const known = found.get(name)
    if (!known || newer(version, known.version)) found.set(name, { path, version })
  }
  return found
}

export const addRuntime = (bundle, redist) => {
  const unexpected = readdirSync(bundle).filter(
    (name) => name !== 'data' && name !== EXECUTABLE && !/\.dll$/i.test(name),
  )
  if (!existsSync(join(bundle, EXECUTABLE))) throw new Error(`${EXECUTABLE} is not in ${bundle}`)
  if (unexpected.length > 0) {
    throw new Error(
      `the bundle's root has ${unexpected.join(', ')}: the updater accepts only ${EXECUTABLE}, ` +
        'data/ and DLLs there',
    )
  }
  const available = redistributables(redist)
  const queue = walk(bundle).filter((path) => /\.(exe|dll)$/i.test(path))
  const root = new Map(readdirSync(bundle).map((name) => [name.toLowerCase(), name]))
  const done = new Map()
  for (let i = 0; i < queue.length; i += 1) {
    for (const imported of peImports(readFileSync(queue[i]), queue[i])) {
      const name = imported.toLowerCase()
      if (DEBUG.test(name)) {
        throw new Error(`${queue[i]} imports the debug runtime ${imported}: not a release build`)
      }
      if (!RUNTIME.test(name) || done.has(name)) continue
      const source = available.get(name)
      const present = root.get(name)
      const own = present ? fileVersion(readFileSync(join(bundle, present))) : null
      if (!present && !source) {
        throw new Error(
          `${queue[i]} imports ${imported}, which neither the bundle nor ${redist} has`,
        )
      }
      if (source && (!own || newer(source.version, own))) {
        const target = join(bundle, present ?? name)
        copyFileSync(source.path, target)
        queue.push(target)
        done.set(name, { action: present ? 'replaced' : 'copied', version: source.version })
      } else {
        done.set(name, { action: 'kept', version: own })
      }
    }
  }
  return done
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [bundle, redist] = process.argv.slice(2)
  try {
    if (!bundle || !redist) throw new Error('usage: desktop-windows.mjs <bundle> <redist folder>')
    const done = addRuntime(bundle, redist)
    if (done.size === 0) throw new Error('nothing imports the Visual C++ runtime: wrong folder?')
    for (const [name, { action, version }] of done) {
      console.log(`${name} ${version.join('.')}: ${action}`)
    }
  } catch (error) {
    console.error(`::error::${error.message}`)
    process.exitCode = 1
  }
}
