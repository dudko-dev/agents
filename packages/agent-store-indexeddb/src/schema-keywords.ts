// The JSON Schema the argument checker (validate.ts) understands, as data: which keywords it
// enforces and in what shape. The generator (scripts/generate-schema.ts) refuses a contract that
// uses anything else, so a keyword the checker would silently ignore (`oneOf`, `const`, `contains`,
// `type: ['string', 'null']`, ...) fails the build instead of letting the store accept what the
// contract refuses.

/** The type names `validate.ts` knows how to test a value against. */
export const TYPES = ['string', 'boolean', 'null', 'number', 'integer', 'array', 'object'] as const

/**
 * The keywords the checker enforces. Each is read by name in `ArgsValidator.#walk`;
 * tests/schema.test.ts holds this list to that source, so one that is not read there is an error.
 */
export const ENFORCED = [
  '$ref',
  'anyOf',
  'type',
  'enum',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
  'minItems',
  'maxItems',
  'uniqueItems',
  'items',
  'properties',
  'required',
  'additionalProperties',
] as const

/** Keywords that carry no rule: prose and the place `$ref` points into. (`x-*` is inert too.) */
export const INERT = ['$defs', '$comment', 'title', 'description', 'default', 'examples'] as const

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const enforced = new Set<string>(ENFORCED)
const inert = new Set<string>(INERT)
const types = new Set<string>(TYPES)

/**
 * What in `schema` the argument checker does not handle, one line each: a keyword it does not know,
 * or a known one in a form it does not read (a list of types, a tuple `items`, a schema as
 * `additionalProperties`). Empty: the checker enforces everything the schema says. `at` names the
 * schema in the lines.
 */
export const unsupportedKeywords = (schema: unknown, at: string): string[] => {
  const out: string[] = []
  const walk = (node: unknown, path: string): void => {
    if (!isObject(node)) {
      out.push(`${path}: a schema is an object`)
      return
    }
    // `$ref` and `anyOf` are answered first and the rest of the schema is not read: a keyword
    // beside them would be ignored.
    for (const lead of ['$ref', 'anyOf']) {
      if (!(lead in node)) continue
      for (const k of Object.keys(node)) {
        if (k !== lead && enforced.has(k)) {
          out.push(`${path}/${k}: ignored beside "${lead}" (the checker answers "${lead}" alone)`)
        }
      }
    }
    for (const [k, v] of Object.entries(node)) {
      const here = `${path}/${k}`
      if (k.startsWith('x-') || inert.has(k)) {
        // `$defs` holds named schemas: they are walked like `properties`.
        if (k === '$defs') named(v, here)
        continue
      }
      if (!enforced.has(k)) {
        out.push(`${here}: the keyword "${k}" is not handled by the argument checker`)
        continue
      }
      switch (k) {
        case '$ref':
        case 'pattern':
          if (typeof v !== 'string') out.push(`${here}: must be a string`)
          break
        case 'type':
          if (typeof v !== 'string' || !types.has(v)) {
            out.push(
              `${here}: "type" must be one of ${[...types].join(', ')} (a list of types is not handled)`,
            )
          }
          break
        case 'enum':
          if (!Array.isArray(v)) out.push(`${here}: must be an array`)
          break
        case 'minimum':
        case 'maximum':
        case 'minLength':
        case 'maxLength':
        case 'minItems':
        case 'maxItems':
          if (typeof v !== 'number') out.push(`${here}: must be a number`)
          break
        case 'uniqueItems':
          if (typeof v !== 'boolean') out.push(`${here}: must be a boolean`)
          break
        case 'required':
          if (!Array.isArray(v) || v.some((r) => typeof r !== 'string')) {
            out.push(`${here}: must be an array of names`)
          }
          break
        case 'additionalProperties':
          // `false` forbids what is not listed; `true` allows it. A schema here would be ignored.
          if (typeof v !== 'boolean') {
            out.push(`${here}: only true or false is handled (not a schema)`)
          }
          break
        case 'anyOf':
          if (!Array.isArray(v)) out.push(`${here}: must be an array of schemas`)
          else v.forEach((s, i) => walk(s, `${here}/${i}`))
          break
        case 'items':
          if (Array.isArray(v)) out.push(`${here}: a list of schemas (tuple items) is not handled`)
          else walk(v, here)
          break
        case 'properties':
          named(v, here)
          break
      }
    }
  }
  const named = (v: unknown, path: string): void => {
    if (!isObject(v)) {
      out.push(`${path}: must be an object of named schemas`)
      return
    }
    for (const [name, s] of Object.entries(v)) walk(s, `${path}/${name}`)
  }
  walk(schema, at)
  return out
}
