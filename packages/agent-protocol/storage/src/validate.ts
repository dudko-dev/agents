// The contract's two JSON documents as validators: the arguments and the answer of every
// operation (spec/ports.json) and the model's rows (spec/model.schema.json, `Dump`). Ajv's JSON
// Schema 2020-12 validator, as the rest of the package.
import { readFileSync } from 'node:fs'
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js'
import { MODEL_SCHEMA_PATH, PORTS_PATH } from './paths.ts'

export interface IOpSpec {
  port: string
  summary: string
  global?: boolean
  params: { properties: Record<string, unknown>; required?: string[] }
  result: unknown
  errors?: string[]
  notice?: { kind: string; op: string; key?: string; namespace?: string }
}

export interface IPorts {
  'x-protocol-version': string
  'x-schema-version': number
  errors: Record<string, string>
  $defs: Record<string, unknown>
  ops: Record<string, IOpSpec>
}

export const loadPorts = (text?: string): IPorts =>
  JSON.parse(text ?? readFileSync(PORTS_PATH, 'utf8')) as IPorts

export const loadModelSchema = (text?: string): Record<string, unknown> =>
  JSON.parse(text ?? readFileSync(MODEL_SCHEMA_PATH, 'utf8')) as Record<string, unknown>

// `#/$defs/X` inside ports.json, made absolute so a schema compiled on its own still finds it.
const absolute = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(absolute)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        k === '$ref' && typeof v === 'string' && v.startsWith('#') ? `ports.json${v}` : absolute(v),
      ]),
    )
  }
  return value
}

// Every operation but a `global` one also takes the optional `owner`.
export const argsSchemaOf = (op: IOpSpec): Record<string, unknown> => ({
  type: 'object',
  additionalProperties: false,
  properties: {
    ...(op.global ? {} : { owner: { $ref: 'model.schema.json#/$defs/Owner' } }),
    ...(absolute(op.params.properties) as Record<string, unknown>),
  },
  required: op.params.required ?? [],
})

export interface IStorageContract {
  ports: IPorts
  hasOp: (op: string) => boolean
  isGlobal: (op: string) => boolean
  // Why these arguments are not the operation's (empty: they are).
  args: (op: string, value: unknown) => string[]
  // Why this answer is not the operation's.
  result: (op: string, value: unknown) => string[]
  // Why this is not a dump of the model.
  dump: (value: unknown) => string[]
  // Whether an operation may raise this error (the ones every operation can are always allowed).
  mayRaise: (op: string, code: string) => boolean
}

const EVERY_OP_MAY_RAISE = new Set(['invalid_argument', 'crashed', 'schema_too_new'])

export const createStorageContract = (
  o: { ports?: IPorts; model?: Record<string, unknown> } = {},
): IStorageContract => {
  const ports = o.ports ?? loadPorts()
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false })
  ajv.addSchema(o.model ?? loadModelSchema(), 'model.schema.json')
  ajv.addSchema(ports, 'ports.json')
  const compiled = new Map<string, ValidateFunction>()
  const compile = (key: string, schema: unknown): ValidateFunction => {
    let v = compiled.get(key)
    if (!v) {
      v = ajv.compile(schema as object)
      compiled.set(key, v)
    }
    return v
  }
  const problems = (v: ValidateFunction, value: unknown): string[] =>
    v(value)
      ? []
      : (v.errors ?? []).map((e) => `${e.instancePath || '(root)'} ${e.message ?? 'is invalid'}`)
  const opOf = (op: string): IOpSpec => {
    const spec = ports.ops[op]
    if (!spec) throw new Error(`no such operation: ${op}`)
    return spec
  }
  return {
    ports,
    hasOp: (op) => op in ports.ops,
    isGlobal: (op) => opOf(op).global === true,
    args: (op, value) => problems(compile(`args:${op}`, argsSchemaOf(opOf(op))), value),
    result: (op, value) => problems(compile(`result:${op}`, absolute(opOf(op).result)), value),
    dump: (value) => problems(compile('dump', { $ref: 'model.schema.json#/$defs/Dump' }), value),
    mayRaise: (op, code) => EVERY_OP_MAY_RAISE.has(code) || (opOf(op).errors ?? []).includes(code),
  }
}
