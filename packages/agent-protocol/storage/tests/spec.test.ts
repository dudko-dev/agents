// The two documents of the contract are consistent with each other and with the code that names
// them: spec/model.schema.json (the rows) and spec/ports.json (the operations).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { SCHEMA_VERSION, STORAGE_PROTOCOL_VERSION } from '../src/contract.ts'
import { loadStorageScenarios } from '../src/paths.ts'
import { loadModelSchema, loadPorts } from '../src/validate.ts'

type Schema = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const model = loadModelSchema() as Schema
const ports = loadPorts()
const defs = model.$defs as Record<string, Schema>
const rowDefs = Object.entries(defs).filter(([name]) => name.endsWith('Row'))

const snake = (s: string): string => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)

test('both documents are valid JSON Schema 2020-12 and carry the versions of the code', () => {
  const ajv = new Ajv2020({ strict: false, validateFormats: false })
  assert.ok(ajv.validateSchema(model), JSON.stringify(ajv.errors))
  assert.ok(ajv.validateSchema(ports as unknown as object), JSON.stringify(ajv.errors))
  assert.equal(ports['x-protocol-version'], STORAGE_PROTOCOL_VERSION)
  assert.equal(ports['x-schema-version'], SCHEMA_VERSION)
  assert.equal(model['x-storage-schema-version'], SCHEMA_VERSION)
})

test('every row of the model is closed, named after its table, keyed, and spells its columns', () => {
  assert.ok(rowDefs.length >= 15)
  for (const [name, def] of rowDefs) {
    assert.equal(def.additionalProperties, false, `${name}: closed`)
    assert.ok(def['x-table'], `${name}: x-table`)
    const props = Object.keys(def.properties)
    assert.deepEqual(
      [...def.required].sort(),
      [...props].sort(),
      `${name}: every column is present`,
    )
    for (const field of def['x-key']) assert.ok(props.includes(field), `${name}: key ${field}`)
    for (const [field, p] of Object.entries<Schema>(def.properties)) {
      // A column is named in `x-column` when its name is not the property's own; a JSON value
      // that is not simply `json` is stored in `<name>_json`.
      const column = p['x-column'] ?? field
      assert.ok(
        column === snake(field) || column === `${snake(field)}_json`,
        `${name}.${field}: the column ${column} is the snake_case of the name`,
      )
    }
  }
})

test('every synced table carries the four shared fields, and only those carry deletedAt', () => {
  for (const [name, def] of rowDefs) {
    const props = Object.keys(def.properties)
    const sync = ['ownerId', 'changeSeq', 'updatedAt', 'deletedAt']
    if (def['x-synced']) for (const f of sync) assert.ok(props.includes(f), `${name}: ${f}`)
    else
      assert.ok(
        (!props.includes('deletedAt') && !props.includes('changeSeq')) || name === 'OwnerStateRow',
        name,
      )
  }
})

test('every field of a synced row is either kept by its tombstone or has the value it takes', () => {
  const ajv = new Ajv2020({ strict: false, validateFormats: false })
  ajv.addSchema(model, 'model.schema.json')
  const synced = rowDefs.filter(([, def]) => def['x-synced'])
  assert.equal(synced.length, 6)
  for (const [name, def] of synced) {
    const kept = new Set([
      ...def['x-key'],
      'legacyKey',
      'ownerId',
      'changeSeq',
      'updatedAt',
      'deletedAt',
    ])
    for (const [field, p] of Object.entries<Schema>(def.properties)) {
      assert.equal('x-tombstone' in p, !kept.has(field), `${name}.${field}: what a tombstone holds`)
      if (!('x-tombstone' in p)) continue
      const path = `model.schema.json#/$defs/${name}/properties/${field}`
      assert.ok(
        ajv.validate({ $ref: path }, p['x-tombstone']),
        `${name}.${field}: the value of a tombstone is one the column can hold`,
      )
    }
  }
})

test('the dump names exactly the tables of the rows', () => {
  const tables = new Set<string>()
  for (const [, def] of rowDefs) for (const t of def['x-tables'] ?? [def['x-table']]) tables.add(t)
  assert.deepEqual(Object.keys(defs.Dump!.properties.tables.properties).sort(), [...tables].sort())
  assert.deepEqual(
    [...(ports.ops['conformance.dump']!.params.properties.tables as Schema).items.enum].sort(),
    [...tables].sort(),
  )
})

test('every operation is described, its errors and notice are declared, its arguments exist', () => {
  const kinds = new Set<string>(defs.Notice!.properties.kind.enum)
  const ops = Object.entries(ports.ops)
  assert.ok(ops.length >= 60)
  for (const [name, op] of ops) {
    assert.match(name, /^[a-zA-Z]+\.[A-Za-z]+$/)
    assert.ok(op.port && op.summary.length > 20, `${name}: port and summary`)
    for (const e of op.errors ?? []) assert.ok(e in ports.errors, `${name}: error ${e} is declared`)
    for (const required of op.params.required ?? []) {
      assert.ok(required in op.params.properties, `${name}: required ${required} exists`)
    }
    if (op.notice) {
      assert.ok(kinds.has(op.notice.kind), `${name}: notice kind`)
      for (const arg of [op.notice.key, op.notice.namespace]) {
        if (arg) assert.ok(arg in op.params.properties, `${name}: notice names argument ${arg}`)
      }
    }
  }
})

test('every operation and every error code is exercised by a scenario', () => {
  const used = new Set<string>()
  const raised = new Set<string>()
  for (const s of loadStorageScenarios()) {
    for (const step of s.steps) {
      used.add(step.op)
      if (step.error) raised.add(step.error.code)
    }
  }
  assert.deepEqual(
    Object.keys(ports.ops).filter((o) => !used.has(o)),
    [],
    'operations no scenario calls',
  )
  assert.deepEqual(
    Object.keys(ports.errors).filter((e) => !raised.has(e)),
    [],
    'errors no scenario expects',
  )
})
