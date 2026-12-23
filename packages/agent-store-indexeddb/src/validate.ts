// The contract's argument schemas (args-schema.gen.ts, generated from spec/ports.json and
// spec/model.schema.json) as a validator: the keywords those two documents use and no others. A
// call whose arguments it refuses is `invalid_argument`, exactly as the contract says. It
// interprets the schemas instead of compiling them (ajv would need `new Function`, which a page
// under a strict Content-Security-Policy does not have); tests/validate.test.ts holds it to ajv
// on every operation's arguments and on the fixtures.
import { argsSchemaJson } from './args-schema.gen.ts'
import { ErrorCode, isBase64, StorageError } from './ports.ts'

type Schema = { [key: string]: unknown }

const isObject = (v: unknown): v is Schema =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

// The two patterns that run over the biggest values are checked by hand: a backtracking regular
// expression over megabytes of base64 is slow and may run out of stack.
const BASE64_PATTERN = '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$'

/** The length of a string in code points (what Ajv counts), without copying it. */
const codePoints = (s: string): number => {
  let n = 0
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1)
      if (d >= 0xdc00 && d <= 0xdfff) i += 1
    }
    n += 1
  }
  return n
}

/** Checks the arguments of an operation against the contract. */
export class ArgsValidator {
  readonly #doc: Schema
  readonly #patterns = new Map<string, RegExp>()

  constructor() {
    this.#doc = JSON.parse(argsSchemaJson) as Schema
  }

  get #ops(): Record<string, Schema> {
    return this.#doc.ops as Record<string, Schema>
  }

  hasOp(op: string): boolean {
    return Object.hasOwn(this.#ops, op)
  }

  isGlobal(op: string): boolean {
    return this.#ops[op]!.global === true
  }

  /** The names of every operation of the contract. */
  get ops(): string[] {
    return Object.keys(this.#ops)
  }

  /** Why `args` are not the arguments of `op` (empty: they are). */
  check(op: string, args: unknown): string[] {
    const spec = this.#ops[op]!
    const params = spec.params as Schema
    const props: Schema = { ...(params.properties as Schema) }
    if (spec.global !== true) props.owner = { $ref: 'model.schema.json#/$defs/Owner' }
    const schema: Schema = {
      type: 'object',
      additionalProperties: false,
      properties: props,
      required: params.required ?? [],
    }
    const out: string[] = []
    this.#walk(schema, args, '', out, 'ports.json')
    return out
  }

  /** Why `value` is not a `def` of the model, e.g. `Dump` (empty: it is). */
  checkModel(def: string, value: unknown): string[] {
    const out: string[] = []
    this.#walk({ $ref: `model.schema.json#/$defs/${def}` }, value, '', out, 'model.schema.json')
    return out
  }

  // ---- the walk

  #docOf(ref: string, from: string): string {
    const hash = ref.indexOf('#')
    return hash === 0
      ? from
      : ref.slice(0, hash).startsWith('model.schema.json')
        ? 'model.schema.json'
        : 'ports.json'
  }

  #resolve(ref: string, from: string): unknown {
    const hash = ref.indexOf('#')
    let node: unknown = this.#docOf(ref, from) === 'ports.json' ? this.#doc.ports : this.#doc.model
    for (const part of ref
      .slice(hash + 1)
      .split('/')
      .filter((p) => p !== '')) {
      node = (node as Schema)[part]
    }
    return node
  }

  #matches(pattern: string, value: string): boolean {
    if (pattern === BASE64_PATTERN) return isBase64(value)
    let re = this.#patterns.get(pattern)
    if (!re) {
      // `u`, as Ajv compiles a schema's patterns.
      re = new RegExp(pattern, 'u')
      this.#patterns.set(pattern, re)
    }
    return re.test(value)
  }

  #walk(schema: unknown, value: unknown, at: string, out: string[], doc: string): void {
    if (!isObject(schema)) return
    const ref = schema.$ref
    if (typeof ref === 'string') {
      this.#walk(this.#resolve(ref, doc), value, at, out, this.#docOf(ref, doc))
      return
    }
    const any = schema.anyOf
    if (Array.isArray(any)) {
      for (const s of any) {
        const trial: string[] = []
        this.#walk(s, value, at, trial, doc)
        if (trial.length === 0) return
      }
      out.push(`${name(at)} matches none of the allowed shapes`)
      return
    }
    const type = schema.type
    if (typeof type === 'string' && !isType(type, value)) {
      out.push(`${name(at)} must be ${type}`)
      return
    }
    const en = schema.enum
    if (Array.isArray(en) && !en.some((e) => e === value)) {
      out.push(`${name(at)} must be one of ${en.join(', ')}`)
      return
    }
    if (typeof value === 'number') {
      const min = schema.minimum
      const max = schema.maximum
      if (typeof min === 'number' && value < min) out.push(`${name(at)} must be >= ${min}`)
      if (typeof max === 'number' && value > max) out.push(`${name(at)} must be <= ${max}`)
    }
    if (typeof value === 'string') {
      const minLen = schema.minLength
      const maxLen = schema.maxLength
      if (typeof minLen === 'number' || typeof maxLen === 'number') {
        const n = codePoints(value)
        if (typeof minLen === 'number' && n < minLen)
          out.push(`${name(at)} is shorter than ${minLen}`)
        if (typeof maxLen === 'number' && n > maxLen)
          out.push(`${name(at)} is longer than ${maxLen}`)
      }
      const pattern = schema.pattern
      if (typeof pattern === 'string' && !this.#matches(pattern, value)) {
        out.push(`${name(at)} does not match its pattern`)
      }
    }
    if (Array.isArray(value)) {
      const minItems = schema.minItems
      if (typeof minItems === 'number' && value.length < minItems) {
        out.push(`${name(at)} needs at least ${minItems} items`)
      }
      const maxItems = schema.maxItems
      if (typeof maxItems === 'number' && value.length > maxItems) {
        out.push(`${name(at)} has more than ${maxItems} items`)
      }
      if (schema.uniqueItems === true) {
        const seen = new Set<string>()
        for (const v of value) {
          const key = JSON.stringify(v)
          if (seen.has(key)) {
            out.push(`${name(at)} has an item twice`)
            break
          }
          seen.add(key)
        }
      }
      const items = schema.items
      if (items !== undefined) {
        for (let i = 0; i < value.length; i += 1)
          this.#walk(items, value[i], `${at}/${i}`, out, doc)
      }
    }
    if (isObject(value)) {
      const props = isObject(schema.properties) ? schema.properties : {}
      const required = schema.required
      if (Array.isArray(required)) {
        for (const r of required) {
          if (!Object.hasOwn(value, r as string)) out.push(`${name(at)} lacks "${r}"`)
        }
      }
      if (schema.additionalProperties === false) {
        for (const k of Object.keys(value)) {
          if (!Object.hasOwn(props, k)) out.push(`${name(`${at}/${k}`)} is not allowed`)
        }
      }
      for (const [k, sub] of Object.entries(props)) {
        if (Object.hasOwn(value, k)) this.#walk(sub, value[k], `${at}/${k}`, out, doc)
      }
    }
  }
}

const name = (at: string): string => (at === '' ? '(arguments)' : at)

const isType = (type: string, v: unknown): boolean => {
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
      return typeof v === 'number' && Number.isInteger(v)
    case 'array':
      return Array.isArray(v)
    case 'object':
      return isObject(v)
    default:
      return true
  }
}

/** Throws the `invalid_argument` the contract names when `args` are not `op`'s arguments. */
export const requireArgs = (v: ArgsValidator, op: string, args: unknown): void => {
  if (!v.hasOp(op)) throw new StorageError(ErrorCode.invalidArgument, `no such operation: ${op}`)
  const bad = v.check(op, args)
  if (bad.length > 0) throw new StorageError(ErrorCode.invalidArgument, bad.join('; '))
}
