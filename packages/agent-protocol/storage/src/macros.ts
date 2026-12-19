// The three macros a scenario may use anywhere in a step's `args`, `expect` or error message, so a
// file stays small and a runner in another language needs no more than a dozen lines to read it:
//
//   { "$bytes": { "fill": 97, "length": 65536 } }   base64 of `length` bytes, each `fill` (default 0)
//   { "$repeat": { "text": "x", "times": 1025 } }   the text repeated
//   { "$file": "fixtures/schema/v1.json#/tables" }  a JSON file of the storage directory (the part
//                                                   a `#/json/pointer` names, when there is one)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { STORAGE_ROOT } from './paths.ts'

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const pointer = (doc: unknown, ptr: string): unknown => {
  let v = doc
  for (const raw of ptr.split('/').slice(1)) {
    const part = raw.replace(/~1/g, '/').replace(/~0/g, '~')
    v = Array.isArray(v) ? v[Number(part)] : isObject(v) ? v[part] : undefined
  }
  return v
}

export const expandMacros = (value: unknown, root = STORAGE_ROOT): unknown => {
  if (Array.isArray(value)) return value.map((v) => expandMacros(v, root))
  if (!isObject(value)) return value
  const keys = Object.keys(value)
  if (keys.length === 1) {
    const [name] = keys
    const arg = value[name!]
    if (name === '$bytes' && isObject(arg)) {
      const length = Number(arg.length)
      const fill = Number(arg.fill ?? 0)
      return Buffer.alloc(length, fill).toString('base64')
    }
    if (name === '$repeat' && isObject(arg)) return String(arg.text).repeat(Number(arg.times))
    if (name === '$file' && typeof arg === 'string') {
      const [file, frag] = arg.split('#')
      const doc = JSON.parse(readFileSync(join(root, file!), 'utf8')) as unknown
      return frag ? pointer(doc, frag) : doc
    }
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expandMacros(v, root)]))
}
