// The executor's zod schema against the format's source of truth (@dudko.dev/agent-web-ui's
// `./pipeline-format`): the same verdicts on the shared fixtures, and the same shape as its JSON
// Schema (properties, required keys, patterns) - so the three cannot drift apart.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  pipelineDocumentJsonSchema,
  validatePipelineDocument,
} from '@dudko.dev/agent-web-ui/pipeline-format'
import { z } from 'zod'
import { pipelineDocumentZod } from '../src/format-zod.ts'
import {
  fullDocument,
  invalidDocuments,
  minimalDocument,
} from '../../../packages/agent-web-ui/tests/fixtures/pipeline-documents.ts'

// What a schema can see: shapes. (Secrets, references between nodes and edges, routes and
// duplicate ids are the validator's alone; so is what is inside a node's free-form `settings`.)
const SHAPE_CODES = new Set([
  'not_an_object',
  'format',
  'schema_version',
  'required',
  'type',
  'unknown_property',
  'pattern',
  'too_long',
  'too_many',
  'range',
  'enum',
])

test('valid documents: zod and the validator both accept them', () => {
  for (const d of [fullDocument(), minimalDocument()]) {
    assert.equal(validatePipelineDocument(d).ok, true)
    const parsed = pipelineDocumentZod.safeParse(d)
    assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues))
  }
})

for (const [what, d, path, code] of invalidDocuments()) {
  const shape = SHAPE_CODES.has(code) && !path.includes('/settings')
  test(`invalid (${what}): the validator refuses it${shape ? ', and so does zod' : ''}`, () => {
    assert.equal(validatePipelineDocument(d).ok, false)
    if (shape) assert.equal(pipelineDocumentZod.safeParse(d).success, false)
  })
}

type Schema = Record<string, any>
const resolve = (root: Schema, s: Schema): Schema =>
  s.$ref ? resolve(root, root.$defs?.[String(s.$ref).split('/').pop() as string] ?? {}) : s

test('the zod schema has the JSON Schema’s shape: properties, required keys, patterns', () => {
  const ours = pipelineDocumentJsonSchema as unknown as Schema
  const theirs = z.toJSONSchema(pipelineDocumentZod, { target: 'draft-2020-12' }) as Schema
  const compare = (a: Schema, b: Schema, at: string): void => {
    a = resolve(ours, a)
    b = resolve(theirs, b)
    if (a.properties || b.properties) {
      assert.deepEqual(
        Object.keys(b.properties ?? {}).sort(),
        Object.keys(a.properties ?? {}).sort(),
        `${at}: properties`,
      )
      assert.deepEqual(
        [...(b.required ?? [])].sort(),
        [...(a.required ?? [])].sort(),
        `${at}: required`,
      )
      assert.equal(b.additionalProperties, a.additionalProperties, `${at}: additionalProperties`)
      for (const k of Object.keys(a.properties ?? {})) {
        if (k === 'settings') continue
        compare(a.properties[k], b.properties[k], `${at}/${k}`)
      }
    }
    if (a.pattern) assert.equal(b.pattern, a.pattern, `${at}: pattern`)
    if (a.maxLength !== undefined) assert.equal(b.maxLength, a.maxLength, `${at}: maxLength`)
    if (a.maxItems !== undefined) assert.equal(b.maxItems, a.maxItems, `${at}: maxItems`)
    if (a.items) compare(a.items, b.items, `${at}[]`)
  }
  compare(ours, theirs, '')
})
