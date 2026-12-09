// The conformance matchers: how a scenario says what an answer or an event must hold, without
// fixing wording or ids. Plain JSON, so a port in another language reads the same files:
//
//   a primitive              equal
//   an object                every key matches (keys not named are free)
//   an array                 the same length, element by element
//   { "$present": true }     there is a value (any)       { "$absent": true }  there is none
//   { "$type": "string" }    the JSON type: string | number | integer | boolean | object | array | null
//   { "$oneOf": [a, b] }     matches one of the matchers
//   { "$contains": m }       an array with at least one element that matches m
//   { "$var": "name" }       equal to a value captured earlier in the scenario
//   { "$gte": n }            a number at least n
//   { "$includes": "text" }  a string that contains the text

export type Vars = Record<string, unknown>

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const typeOf = (v: unknown): string =>
  v === null
    ? 'null'
    : Array.isArray(v)
      ? 'array'
      : typeof v === 'number' && Number.isInteger(v)
        ? 'integer'
        : typeof v

const show = (v: unknown): string => {
  const s = JSON.stringify(v)
  return s === undefined ? 'nothing' : s.length > 120 ? `${s.slice(0, 117)}...` : s
}

// Why `actual` does not match `expected` (undefined: it does). `path` names where.
export const mismatch = (
  actual: unknown,
  expected: unknown,
  vars: Vars = {},
  path = '',
): string | undefined => {
  const at = path || '(root)'
  if (isObject(expected)) {
    if ('$present' in expected) return actual === undefined ? `${at}: missing` : undefined
    if ('$absent' in expected) {
      return actual === undefined ? undefined : `${at}: expected nothing, got ${show(actual)}`
    }
    if ('$type' in expected) {
      const t = typeOf(actual)
      const want = expected.$type
      const ok = t === want || (want === 'number' && t === 'integer')
      return ok ? undefined : `${at}: expected a ${String(want)}, got ${show(actual)}`
    }
    if ('$oneOf' in expected && Array.isArray(expected.$oneOf)) {
      return expected.$oneOf.some((m) => mismatch(actual, m, vars, path) === undefined)
        ? undefined
        : `${at}: ${show(actual)} matches none of ${show(expected.$oneOf)}`
    }
    if ('$contains' in expected) {
      if (!Array.isArray(actual)) return `${at}: expected an array, got ${show(actual)}`
      return actual.some((x) => mismatch(x, expected.$contains, vars, path) === undefined)
        ? undefined
        : `${at}: no element matches ${show(expected.$contains)}`
    }
    if ('$var' in expected) {
      const name = String(expected.$var)
      if (!(name in vars)) return `${at}: the scenario captured no "${name}"`
      return mismatch(actual, vars[name], vars, path)
    }
    if ('$includes' in expected) {
      return typeof actual === 'string' && actual.includes(String(expected.$includes))
        ? undefined
        : `${at}: expected text with ${show(expected.$includes)}, got ${show(actual)}`
    }
    if ('$gte' in expected) {
      return typeof actual === 'number' && actual >= Number(expected.$gte)
        ? undefined
        : `${at}: expected at least ${show(expected.$gte)}, got ${show(actual)}`
    }
    if (!isObject(actual)) return `${at}: expected an object, got ${show(actual)}`
    for (const [k, m] of Object.entries(expected)) {
      const why = mismatch(actual[k], m, vars, path ? `${path}.${k}` : k)
      if (why) return why
    }
    return undefined
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return `${at}: expected an array, got ${show(actual)}`
    if (actual.length !== expected.length) {
      return `${at}: expected ${expected.length} elements, got ${actual.length}`
    }
    for (let i = 0; i < expected.length; i += 1) {
      const why = mismatch(actual[i], expected[i], vars, `${path}[${i}]`)
      if (why) return why
    }
    return undefined
  }
  return actual === expected ? undefined : `${at}: expected ${show(expected)}, got ${show(actual)}`
}

export const matches = (actual: unknown, expected: unknown, vars: Vars = {}): boolean =>
  mismatch(actual, expected, vars) === undefined

// `{ "$var": name }` anywhere in a step's payload replaced by the captured value.
export const resolveVars = (value: unknown, vars: Vars): unknown => {
  if (Array.isArray(value)) return value.map((v) => resolveVars(v, vars))
  if (isObject(value)) {
    if ('$var' in value && Object.keys(value).length === 1) {
      const name = String(value.$var)
      if (!(name in vars)) throw new Error(`the scenario captured no "${name}"`)
      return vars[name]
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveVars(v, vars)]))
  }
  return value
}

// A dotted path into a value (`request.toolName`, `items.0.id`).
export const pick = (value: unknown, path: string): unknown => {
  let v: unknown = value
  for (const part of path.split('.')) {
    if (Array.isArray(v)) v = v[Number(part)]
    else if (isObject(v)) v = v[part]
    else return undefined
  }
  return v
}
