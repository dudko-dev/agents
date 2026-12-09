// Real traffic checked against the contract: an HTTP answer against spec/openapi.yaml (its route,
// method and status must be in the document, its JSON body must match the schema there), an SSE
// frame against spec/events.schema.json. Ajv's JSON Schema 2020-12 validator - the dialect of
// OpenAPI 3.1 - with the OpenAPI document added as a schema, so its `$ref`s (and the ones into
// events.schema.json) resolve as they are written.
import { readFileSync } from 'node:fs'
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js'
import { parse } from 'yaml'
import type { IHttpRecord, IValidators } from './conformance.ts'
import { EVENTS_SCHEMA_PATH, OPENAPI_PATH } from './paths.ts'

export interface ISpec {
  openapi: Record<string, unknown> & {
    info: { version: string; 'x-protocol-version'?: string }
    paths: Record<string, Record<string, unknown>>
  }
  events: Record<string, unknown>
}

export const loadSpec = (o: { openapiText?: string; eventsText?: string } = {}): ISpec => ({
  openapi: parse(o.openapiText ?? readFileSync(OPENAPI_PATH, 'utf8')) as ISpec['openapi'],
  events: JSON.parse(o.eventsText ?? readFileSync(EVENTS_SCHEMA_PATH, 'utf8')) as Record<
    string,
    unknown
  >,
})

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head']

// A path template as a pattern (`/sessions/{sessionId}` -> ^/sessions/([^/]+)$).
const templatePattern = (template: string): RegExp =>
  new RegExp(`^${template.replace(/\{[^}]+\}/g, '([^/]+)')}$`)

const escapePointer = (s: string): string => s.replace(/~/g, '~0').replace(/\//g, '~1')

export interface IContract extends Required<IValidators> {
  // The path template a concrete path is served under (undefined: none).
  templateOf: (path: string) => string | undefined
}

export const createContract = (spec: ISpec = loadSpec()): IContract => {
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false })
  ajv.addSchema(spec.events, 'events.schema.json')
  ajv.addSchema(spec.openapi, 'openapi.yaml')
  const frameValidator = ajv.compile({ $ref: 'events.schema.json#/$defs/Frame' })
  const templates = Object.keys(spec.openapi.paths)
  const compiled = new Map<string, ValidateFunction>()

  const templateOf = (path: string): string | undefined => {
    const bare = path.split('?')[0]!
    // The most specific template first (fewest parameters).
    return templates
      .filter((t) => templatePattern(t).test(bare))
      .sort((a, b) => (a.match(/\{/g)?.length ?? 0) - (b.match(/\{/g)?.length ?? 0))[0]
  }

  const errorsOf = (v: ValidateFunction): string[] =>
    (v.errors ?? []).map((e) => `${e.instancePath || '(root)'} ${e.message ?? 'is invalid'}`)

  const response = (r: IHttpRecord): string[] => {
    const template = templateOf(r.path)
    const method = r.method.toLowerCase()
    if (method === 'options') return []
    if (!template) {
      // An unknown route answers 404 not_found (or 405): it is still an Error body.
      return r.status === 404 || r.status === 405
        ? bodyProblems(r, '#/components/schemas/Error')
        : [`${r.method} ${r.path}: no such path in the OpenAPI document`]
    }
    const op = spec.openapi.paths[template]?.[method] as
      { responses?: Record<string, unknown> } | undefined
    if (!op) {
      return r.status === 405
        ? bodyProblems(r, '#/components/schemas/Error')
        : [`${r.method} ${template}: not an operation of the OpenAPI document`]
    }
    const status = String(r.status)
    const responses = op.responses ?? {}
    if (!(status in responses)) {
      return [`${r.method} ${template}: status ${status} is not in the document`]
    }
    let resp = responses[status] as { $ref?: string; content?: Record<string, unknown> }
    let pointer = `openapi.yaml#/paths/${escapePointer(template)}/${method}/responses/${status}`
    if (resp.$ref) {
      pointer = `openapi.yaml${resp.$ref}`
      const name = resp.$ref.split('/').pop()!
      resp = (spec.openapi.components as { responses: Record<string, typeof resp> }).responses[
        name
      ]!
    }
    const content = resp.content ?? {}
    const types = Object.keys(content)
    if (types.length === 0) return []
    const actual = r.contentType.split(';')[0]!.trim()
    if (!types.includes(actual)) {
      return [`${r.method} ${template} ${status}: content-type ${actual}, expected ${types}`]
    }
    if (actual !== 'application/json') return []
    return bodyProblems(r, `${pointer}/content/application~1json/schema`)
  }

  const bodyProblems = (r: IHttpRecord, ref: string): string[] => {
    const key = ref.startsWith('#') ? `openapi.yaml${ref}` : ref
    let v = compiled.get(key)
    if (!v) {
      v = ajv.compile({ $ref: key })
      compiled.set(key, v)
    }
    return v(r.body) ? [] : errorsOf(v).map((e) => `${r.status} body ${e}`)
  }

  return {
    templateOf,
    response,
    frame: (data) => (frameValidator(data) ? [] : errorsOf(frameValidator)),
  }
}
