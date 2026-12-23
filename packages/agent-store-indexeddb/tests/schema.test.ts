// The generated schema (src/args-schema.gen.ts) is what the contract's two documents say today, and
// the contract says nothing the argument checker (src/validate.ts) does not enforce.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ENFORCED, TYPES, unsupportedKeywords } from '../src/schema-keywords.ts'
import { STORAGE_DIR } from './support.ts'

const script = fileURLToPath(new URL('../scripts/generate-schema.ts', import.meta.url))
const validateSource = readFileSync(new URL('../src/validate.ts', import.meta.url), 'utf8')

const generate = (...args: string[]) =>
  spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', script, ...args],
    { encoding: 'utf8' },
  )

test('args-schema.gen.ts is current (run `pnpm run schema` after a change to spec/)', () => {
  const r = generate('--check')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /is current/)
})

test('every keyword the list says the checker enforces is read by it, and every type is tested', () => {
  for (const k of ENFORCED) {
    assert.ok(validateSource.includes(`schema.${k}`), `validate.ts does not read "${k}"`)
  }
  for (const t of TYPES) {
    assert.ok(validateSource.includes(`case '${t}'`), `validate.ts does not test the type "${t}"`)
  }
})

test('a schema made of what the checker handles is accepted', () => {
  const ok = {
    $defs: {
      Id: { type: 'string', minLength: 1, maxLength: 1024, description: 'prose', 'x-column': 'id' },
      List: {
        type: 'array',
        items: { $ref: '#/$defs/Id' },
        minItems: 1,
        maxItems: 3,
        uniqueItems: true,
      },
      Any: { anyOf: [{ type: 'null' }, { $ref: '#/$defs/Id' }] },
      Num: { type: 'integer', minimum: 0, maximum: 5, enum: [1, 2] },
      Shape: {
        type: 'object',
        additionalProperties: false,
        properties: { type: { type: 'string' }, required: { type: 'boolean' } },
        required: ['type'],
      },
      Open: { type: 'object', additionalProperties: true },
      Pat: { type: 'string', pattern: '^a' },
      Free: {},
    },
  }
  assert.deepEqual(unsupportedKeywords(ok, 'test'), [])
})

// What the contract could grow, and the checker would not enforce.
const refused: [string, unknown][] = [
  ['oneOf', { oneOf: [{ type: 'string' }, { type: 'null' }] }],
  ['allOf', { allOf: [{ type: 'string' }] }],
  ['not', { not: { type: 'null' } }],
  ['if', { if: { type: 'string' }, then: { minLength: 1 } }],
  ['const', { const: 'a' }],
  ['maxContains', { type: 'array', maxContains: 3 }],
  ['a non-numeric maxItems', { type: 'array', maxItems: '3' }],
  ['minProperties', { type: 'object', minProperties: 1 }],
  ['patternProperties', { type: 'object', patternProperties: { '^a': { type: 'string' } } }],
  ['format', { type: 'string', format: 'uri' }],
  ['multipleOf', { type: 'number', multipleOf: 2 }],
  ['exclusiveMinimum', { type: 'number', exclusiveMinimum: 0 }],
  ['contains', { type: 'array', contains: { type: 'string' } }],
  ['propertyNames', { type: 'object', propertyNames: { pattern: '^a' } }],
  ['a list of types', { type: ['string', 'null'] }],
  ['an unknown type', { type: 'any' }],
  ['tuple items', { type: 'array', items: [{ type: 'string' }] }],
  [
    'a schema as additionalProperties',
    { type: 'object', additionalProperties: { type: 'string' } },
  ],
  ['a keyword beside $ref', { $ref: '#/$defs/Id', minimum: 1 }],
  ['a keyword beside anyOf', { anyOf: [{ type: 'null' }], type: 'string' }],
  ['a non-numeric minimum', { type: 'number', minimum: '1' }],
  ['a non-array enum', { enum: 'a' }],
  ['a required that is not names', { type: 'object', required: [1] }],
  ['a pattern that is not text', { type: 'string', pattern: 1 }],
]

for (const [what, schema] of refused) {
  test(`unsupportedKeywords refuses ${what}, wherever it is`, () => {
    assert.ok(unsupportedKeywords(schema, 's').length > 0, 'at the top')
    assert.ok(
      unsupportedKeywords({ type: 'object', properties: { a: schema } }, 's').length > 0,
      'in a property',
    )
    assert.ok(
      unsupportedKeywords({ anyOf: [{ type: 'null' }, schema] }, 's').length > 0,
      'in an anyOf',
    )
    assert.ok(unsupportedKeywords({ type: 'array', items: schema }, 's').length > 0, 'in items')
    assert.ok(unsupportedKeywords({ $defs: { A: schema } }, 's').length > 0, 'in $defs')
  })
}

test('a refusal names the form it does not handle', () => {
  const say = (schema: unknown) => unsupportedKeywords(schema, 's').join('\n')
  assert.match(say({ type: 'array', items: [{}] }), /tuple items/)
  assert.match(say({ type: ['string', 'null'] }), /list of types/)
  assert.match(say({ type: 'object', additionalProperties: {} }), /true or false/)
  assert.match(say({ type: 'array', maxContains: 1 }), /"maxContains" is not handled/)
  assert.match(say({ $ref: '#/x', minimum: 1 }), /ignored beside "\$ref"/)
})

test('a refusal says which keyword and where', () => {
  const found = unsupportedKeywords(
    { $defs: { Pair: { type: 'object', properties: { a: { type: 'array', maxContains: 2 } } } } },
    'model.schema.json',
  )
  assert.equal(found.length, 1)
  assert.match(found[0]!, /model\.schema\.json\/\$defs\/Pair\/properties\/a\/maxContains/)
  assert.match(found[0]!, /"maxContains"/)
})

// The generator itself, on a copy of the contract's spec with one keyword added: `--check` (the CI
// step) and the plain run both exit 1 and name the keyword, and neither says "current".
const withKeyword = (edit: (ports: any, model: any) => void) => {
  const dir = mkdtempSync(join(tmpdir(), 'idb-schema-'))
  try {
    cpSync(join(STORAGE_DIR, 'spec'), dir, { recursive: true })
    const ports = JSON.parse(readFileSync(join(dir, 'ports.json'), 'utf8'))
    const model = JSON.parse(readFileSync(join(dir, 'model.schema.json'), 'utf8'))
    edit(ports, model)
    writeFileSync(join(dir, 'ports.json'), JSON.stringify(ports))
    writeFileSync(join(dir, 'model.schema.json'), JSON.stringify(model))
    return generate('--check', '--spec', dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('--check fails on a keyword the checker does not handle in an operation of ports.json', () => {
  const r = withKeyword((ports) => {
    ports.ops['session.append'].params.properties.items.maxContains = 100
  })
  assert.equal(r.status, 1, r.stdout)
  assert.match(r.stderr, /ops\/session\.append\/params\/properties\/items\/maxContains/)
  assert.doesNotMatch(r.stdout, /is current/)
})

test('--check fails on a keyword the checker does not handle in a $def of either document', () => {
  const inPorts = withKeyword((ports) => {
    ports.$defs.Limit.oneOf = [{ type: 'integer' }]
  })
  assert.equal(inPorts.status, 1, inPorts.stdout)
  assert.match(inPorts.stderr, /ports\.json\/\$defs\/Limit\/oneOf/)
  const inModel = withKeyword((_ports, model) => {
    model.$defs.Id.const = 'a'
  })
  assert.equal(inModel.status, 1, inModel.stdout)
  assert.match(inModel.stderr, /model\.schema\.json\/\$defs\/Id\/const/)
})

test('--check fails on a list of types; a spec it handles but is not the generated one is stale, not refused', () => {
  const r = withKeyword((_ports, model) => {
    model.$defs.Id.type = ['string', 'null']
  })
  assert.equal(r.status, 1, r.stdout)
  assert.match(r.stderr, /a list of types is not handled/)
  // A spec that is handled but is not the one the file was generated from is stale, not refused.
  const stale = withKeyword((_ports, model) => {
    model.$defs.Id.maxLength = 77
  })
  assert.equal(stale.status, 1)
  assert.match(stale.stderr, /not current/)
})
