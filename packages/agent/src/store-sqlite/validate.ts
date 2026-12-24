// The contract's argument schemas (args-schema.gen.ts, generated from spec/ports.json and
// spec/model.schema.json) as a check: the keywords those two documents use and no others
// (scripts/store-schema.ts refuses any other). A call whose arguments it refuses is
// `invalid_argument`, as the contract says, before anything is read or written.
import { argsSchemaJson } from './args-schema.gen.ts'
import { ErrorCode, StorageError, isBase64 } from './ports.ts'

type Schema = Record<string, unknown>

const document = JSON.parse(argsSchemaJson) as {
  ops: Record<string, { global?: boolean; params: Schema }>
  ports: Schema
  model: Schema
}

// The two patterns that run over the biggest values are checked by hand: a backtracking regular
// expression over megabytes of base64 is slow and may run out of stack.
const BASE64_PATTERN = '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$'

const patterns = new Map<string, RegExp>()

const matches = (pattern: string, value: string): boolean => {
  if (pattern === BASE64_PATTERN) return isBase64(value)
  let re = patterns.get(pattern)
  if (re === undefined) {
    re = new RegExp(pattern, 'u')
    patterns.set(pattern, re)
  }
  return re.test(value)
}

const isObject = (v: unknown): v is Schema =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isType = (type: unknown, v: unknown): boolean => {
  switch (type) {
    case 'string':
      return typeof v === 'string'
    case 'boolean':
      return typeof v === 'boolean'
    case 'null':
      return v === null
    case 'number':
      return typeof v === 'number' && Number.isFinite(v)
    case 'integer':
      // Past 2^53 - 1 a number is not the one that was meant, and the column cannot be read back.
      return Number.isSafeInteger(v)
    case 'array':
      return Array.isArray(v)
    case 'object':
      return isObject(v)
    default:
      return true
  }
}

// The length of a string in code points, which is what a schema's lengths count.
const codePoints = (s: string): number => {
  let n = 0
  for (const _ of s) n += 1
  return n
}

type Doc = 'ports' | 'model'

// What names a row, or is compared to find one. SQLite keeps text as UTF-8, where every lone
// surrogate becomes U+FFFD: two names that differ only there would be one row.
const NAME_TYPES = new Set(['Id', 'Ns', 'Owner', 'LegacyKeyArg'])
const NAME_FIELDS = new Set(['model', 'textHash', 'hashes', 'prefix', 'store', 'lastKey'])
const LONE_SURROGATE = /\p{Surrogate}/u

/** Why `value` is not what `schema` says, or undefined when it is. `naming`: it names a row. */
const fault = (
  schema: Schema,
  value: unknown,
  at: string,
  doc: Doc,
  naming: boolean = false,
): string | undefined => {
  const name = at === '' ? '(arguments)' : at
  if (naming && typeof value === 'string' && LONE_SURROGATE.test(value)) {
    return `${name} is not well-formed Unicode (a lone surrogate)`
  }
  if (typeof schema.$ref === 'string') {
    const [file, path] = schema.$ref.split('#') as [string, string]
    const next: Doc = file === '' ? doc : file === 'model.schema.json' ? 'model' : 'ports'
    let node: unknown = document[next]
    for (const part of path.split('/')) if (part !== '') node = (node as Schema)[part]
    const named = naming || NAME_TYPES.has(path.slice(path.lastIndexOf('/') + 1))
    return fault(node as Schema, value, at, next, named)
  }
  if (Array.isArray(schema.anyOf)) {
    const ok = (schema.anyOf as Schema[]).some((s) => fault(s, value, at, doc) === undefined)
    return ok ? undefined : `${name} matches none of the allowed shapes`
  }
  if (schema.type !== undefined && !isType(schema.type, value))
    return `${name} must be ${String(schema.type)}`
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return `${name} must be one of ${schema.enum.join(', ')}`
  }
  if (typeof value === 'number') {
    if (value < ((schema.minimum ?? -Infinity) as number))
      return `${name} must be >= ${String(schema.minimum)}`
    if (value > ((schema.maximum ?? Infinity) as number))
      return `${name} must be <= ${String(schema.maximum)}`
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined || schema.maxLength !== undefined) {
      const n = codePoints(value)
      if (n < ((schema.minLength ?? 0) as number)) {
        return `${name} is shorter than ${String(schema.minLength)}`
      }
      if (n > ((schema.maxLength ?? Infinity) as number)) {
        return `${name} is longer than ${String(schema.maxLength)}`
      }
    }
    if (typeof schema.pattern === 'string' && !matches(schema.pattern, value)) {
      return `${name} does not match its pattern`
    }
  }
  if (Array.isArray(value)) {
    if (value.length < ((schema.minItems ?? 0) as number)) {
      return `${name} needs at least ${String(schema.minItems)} items`
    }
    if (value.length > ((schema.maxItems ?? Infinity) as number)) {
      return `${name} has more than ${String(schema.maxItems)} items`
    }
    if (schema.uniqueItems === true) {
      if (new Set(value.map((v) => JSON.stringify(v))).size !== value.length) {
        return `${name} has an item twice`
      }
    }
    if (isObject(schema.items)) {
      for (let i = 0; i < value.length; i += 1) {
        const bad = fault(schema.items, value[i], `${at}/${i}`, doc, naming)
        if (bad !== undefined) return bad
      }
    }
  }
  if (isObject(value)) {
    const props = (schema.properties ?? {}) as Record<string, Schema>
    for (const r of (schema.required ?? []) as string[]) {
      if (!Object.hasOwn(value, r)) return `${name} lacks "${r}"`
    }
    if (schema.additionalProperties === false) {
      for (const k of Object.keys(value)) {
        if (!Object.hasOwn(props, k)) return `${at}/${k} is not allowed`
      }
    }
    for (const [k, sub] of Object.entries(props)) {
      if (!Object.hasOwn(value, k)) continue
      const bad = fault(sub, value[k], `${at}/${k}`, doc, NAME_FIELDS.has(k))
      if (bad !== undefined) return bad
    }
  }
  return undefined
}

/** Throws the `invalid_argument` the contract names when `args` are not `op`'s arguments. */
export const requireArgs = (op: string, args: unknown): void => {
  const spec = Object.hasOwn(document.ops, op) ? document.ops[op] : undefined
  if (spec === undefined) {
    throw new StorageError(ErrorCode.invalidArgument, `no such operation: ${op}`)
  }
  const properties: Schema = { ...(spec.params.properties as Schema) }
  if (spec.global !== true) properties.owner = { $ref: 'model.schema.json#/$defs/Owner' }
  const bad = fault(
    {
      type: 'object',
      additionalProperties: false,
      properties,
      required: spec.params.required ?? [],
    },
    args,
    '',
    'ports',
  )
  if (bad !== undefined) throw new StorageError(ErrorCode.invalidArgument, bad)
}
