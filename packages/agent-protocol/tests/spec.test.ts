// The contract's documents themselves: they parse and compile, they carry one protocol version,
// and they describe the gateway as its code IS - every route swarm-shared's handler matches is an
// operation of the OpenAPI document (and the other way round), every error code the gateway
// throws is listed, every scenario speaks this version and only the runner's steps.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { EgressSite, EgressSiteWrite } from '@dudko.dev/agent-web'
import type { ToolChangeView } from '@dudko.dev/agent-web/host-settings'
import {
  matchRoute,
  PROTOCOL_VERSION as GATEWAY_PROTOCOL_VERSION,
  PROTOCOL_VERSION_HEADER as GATEWAY_PROTOCOL_VERSION_HEADER,
} from '../../../examples/swarm-shared/dist/index.js'
import { PROTOCOL_VERSION, PROTOCOL_VERSION_HEADER } from '../src/conformance.ts'
import { loadScenarios } from '../src/paths.ts'
import { createContract, loadSpec } from '../src/validate.ts'

const spec = loadSpec()
// swarm-shared's sources (the gateway whose routes and error codes the document is held to).
const sharedSrc = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../examples/swarm-shared/src',
)
const gatewaySource = readFileSync(join(sharedSrc, 'gateway.ts'), 'utf8')

const operations = (): { path: string; method: string }[] =>
  Object.entries(spec.openapi.paths).flatMap(([path, item]) =>
    Object.keys(item)
      .filter((k) => ['get', 'post', 'put', 'patch', 'delete'].includes(k))
      .map((method) => ({ path, method: method.toUpperCase() })),
  )

// A concrete path for a template: every parameter an id the gateway takes (a visit a number).
const concrete = (template: string): string =>
  template.replace(/\{(\w+)\}/g, (_m, name: string) => (name === 'visit' ? '1' : `x-${name}`))

test('one protocol version: the OpenAPI document, the events schema and the runner agree', () => {
  assert.equal(PROTOCOL_VERSION, '1')
  assert.equal(spec.openapi.info.version, PROTOCOL_VERSION)
  assert.equal(spec.openapi.info['x-protocol-version'], PROTOCOL_VERSION)
  assert.equal(spec.events['x-protocol-version'], PROTOCOL_VERSION)
  const defs = spec.events.$defs as Record<string, { const?: string }>
  assert.equal(defs.ProtocolVersion?.const, PROTOCOL_VERSION)
  assert.equal(spec.openapi.openapi, '3.1.0')
})

test('the version on the wire: the gateway sends this protocol version, the document names its header everywhere', () => {
  assert.equal(GATEWAY_PROTOCOL_VERSION, PROTOCOL_VERSION)
  assert.equal(GATEWAY_PROTOCOL_VERSION_HEADER, PROTOCOL_VERSION_HEADER)
  const components = spec.openapi.components as {
    headers: Record<string, unknown>
    responses: Record<string, { headers?: Record<string, unknown> }>
  }
  assert.ok(components.headers.ProtocolVersion)
  for (const [name, r] of Object.entries(components.responses)) {
    assert.ok(r.headers?.[PROTOCOL_VERSION_HEADER], `components.responses.${name}`)
  }
  for (const { path, method } of operations()) {
    const responses = (
      spec.openapi.paths[path]![method.toLowerCase()] as {
        responses: Record<string, { headers?: Record<string, unknown>; $ref?: string }>
      }
    ).responses
    for (const [status, r] of Object.entries(responses)) {
      if (r.$ref) continue
      assert.ok(r.headers?.[PROTOCOL_VERSION_HEADER], `${method} ${path} ${status}`)
    }
  }
})

// A call that changes the app itself (the core's `hostSettings`) carries `change`, the core's
// `ToolChangeView`. `Required` makes a field the core adds a type error here, so that it reaches
// the schema in the same change.
const CHANGE: Required<ToolChangeView> = {
  kind: 'setting',
  id: 'theme',
  label: 'Theme',
  from: { value: 'light', text: 'Light' },
  to: { value: 'dark', text: 'Dark' },
  lines: [{ label: 'Model', value: 'fast' }],
  url: 'https://example.com/',
  note: 'This costs money.',
}

test("an approval request's `change` is in the events schema, field for field, and optional", () => {
  const contract = createContract(spec)
  const view = (spec.events as { $defs: Record<string, { properties: Record<string, unknown> }> })
    .$defs.ToolChangeView!
  assert.deepEqual(Object.keys(view.properties).sort(), Object.keys(CHANGE).sort())
  const frame = (change?: unknown): string[] =>
    contract.frame({
      cursor: '1:1:4',
      turn: 1,
      event: {
        type: 'tool.approval-requested',
        id: 'a1',
        name: 'set_app_settings',
        input: {},
        readOnly: false,
        runId: 'r',
        seq: 4,
        attempt: 1,
        ...(change === undefined ? {} : { change }),
      },
    })
  assert.deepEqual(frame(), [])
  assert.deepEqual(frame(CHANGE), [])
  assert.deepEqual(frame({ kind: 'action', id: 'export', label: 'Export' }), [])
  assert.notDeepEqual(frame({ ...CHANGE, kind: 'other' }), [])
  assert.notDeepEqual(frame({ ...CHANGE, label: undefined }), [])
  assert.notDeepEqual(frame({ ...CHANGE, to: { text: 'Dark' } }), [])
})

// `web_fetch` under `egress.ask` puts a site off the allow list to the person: the request
// carries `site`, the core's `EgressSite`.
const SITE: Required<EgressSite> = { host: 'example.com', url: 'https://example.com/a?b=1' }

test("an approval request's `site` is in the events schema, field for field, and optional", () => {
  const contract = createContract(spec)
  const view = (spec.events as { $defs: Record<string, { properties: Record<string, unknown> }> })
    .$defs.EgressSite!
  assert.deepEqual(Object.keys(view.properties).sort(), Object.keys(SITE).sort())
  const frame = (site?: unknown): string[] =>
    contract.frame({
      cursor: '1:1:4',
      turn: 1,
      event: {
        type: 'tool.approval-requested',
        id: 'a1',
        name: 'web_fetch',
        input: { url: SITE.url },
        readOnly: true,
        runId: 'r',
        seq: 4,
        attempt: 1,
        ...(site === undefined ? {} : { site }),
      },
    })
  assert.deepEqual(frame(), [])
  assert.deepEqual(frame(SITE), [])
  assert.notDeepEqual(frame({ host: 'example.com' }), [])
  assert.notDeepEqual(frame({ url: SITE.url }), [])
  assert.notDeepEqual(frame('example.com'), [])
})

// `egress.siteHeaders`: the request about a write carries `siteWrite`, the core's
// `EgressSiteWrite` - header names, never a value.
const WRITE: Required<EgressSiteWrite> = {
  method: 'POST',
  url: 'https://api.example.com/v1/items',
  host: 'api.example.com',
  body: '{"a":1}',
  contentType: 'application/json',
  headers: ['Authorization'],
}

test("an approval request's `siteWrite` is in the events schema, field for field, and optional", () => {
  const contract = createContract(spec)
  const view = (spec.events as { $defs: Record<string, { properties: Record<string, unknown> }> })
    .$defs.EgressSiteWrite!
  assert.deepEqual(Object.keys(view.properties).sort(), Object.keys(WRITE).sort())
  const frame = (siteWrite?: unknown): string[] =>
    contract.frame({
      cursor: '1:1:4',
      turn: 1,
      event: {
        type: 'tool.approval-requested',
        id: 'a1',
        name: 'web_fetch',
        input: { url: WRITE.url, method: 'POST' },
        readOnly: false,
        runId: 'r',
        seq: 4,
        attempt: 1,
        ...(siteWrite === undefined ? {} : { siteWrite }),
      },
    })
  assert.deepEqual(frame(), [])
  assert.deepEqual(frame(WRITE), [])
  const { body: _body, contentType: _type, ...empty } = WRITE
  assert.deepEqual(frame(empty), [])
  for (const field of ['method', 'url', 'host', 'headers'] as const) {
    assert.notDeepEqual(frame({ ...WRITE, [field]: undefined }), [], field)
  }
  assert.notDeepEqual(frame({ ...WRITE, headers: 'Authorization' }), [])
})

test('both documents compile (every $ref resolves, the events schema is valid 2020-12)', () => {
  const contract = createContract(spec)
  // A frame of each kind the gateway writes: a marker and an agent event.
  assert.deepEqual(
    contract.frame({
      cursor: '1:0:0',
      turn: 1,
      event: { type: 'turn.started', turn: 1, messageIds: ['m1'], input: 'hi' },
    }),
    [],
  )
  assert.deepEqual(
    contract.frame({
      cursor: '1:1:3',
      turn: 1,
      event: { type: 'final', text: 'ok', runId: 'r', seq: 3, attempt: 1 },
    }),
    [],
  )
  // An unknown type passes (a client ignores it); a known one with a wrong field does not.
  assert.deepEqual(contract.frame({ cursor: '1:1:4', turn: 1, event: { type: 'later.kind' } }), [])
  assert.notDeepEqual(
    contract.frame({
      cursor: '1:1:4',
      turn: 1,
      event: { type: 'turn.ended', turn: 1, status: 'x' },
    }),
    [],
  )
  assert.notDeepEqual(contract.frame({ cursor: '1:x:4', turn: 1, event: { type: 'final' } }), [])
  // Every answer's schema compiles (a $ref that does not resolve throws here): a made-up body is
  // checked against each status of each operation.
  let compiled = 0
  for (const { path, method } of operations()) {
    const responses = (
      spec.openapi.paths[path]![method.toLowerCase()] as {
        responses: Record<string, unknown>
      }
    ).responses
    for (const status of Object.keys(responses)) {
      const problems = contract.response({
        step: 0,
        method,
        path: concrete(path),
        status: Number(status),
        contentType: 'application/json',
        headers: {},
        body: { error: { code: 'internal', message: 'internal error' } },
      })
      assert.ok(Array.isArray(problems))
      compiled += 1
    }
    // An error answer is the Error body on every operation.
    assert.deepEqual(
      contract.response({
        step: 0,
        method,
        path: concrete(path),
        status: 500,
        contentType: 'application/json',
        headers: {},
        body: { error: { code: 'internal', message: 'internal error' } },
      }),
      path === '/healthz' || path === '/readyz'
        ? [`${method} ${path}: status 500 is not in the document`]
        : [],
      `${method} ${path}`,
    )
  }
  assert.ok(compiled > 80, `${compiled} answers`)
})

test("every route of swarm-shared's gateway is an operation of the document, and only those", () => {
  const routes = [...gatewaySource.matchAll(/pattern: \/\^(.+?)\$\/,\s*method: '([A-Z]+)'/g)]
  assert.ok(routes.length >= 13, `found ${routes.length} routes in gateway.ts`)
  const ops = operations()
  assert.equal(
    ops.length,
    routes.length,
    'the document has as many operations as gateway.ts has routes',
  )
  for (const { path, method } of ops) {
    const m = matchRoute(method, concrete(path))
    assert.ok(m.ok, `${method} ${path} is not a route of the gateway`)
  }
  // And each gateway route's pattern names a path of the document.
  const templates = ops.map((o) => `${o.method} ${concrete(o.path)}`)
  for (const [, pattern, method] of routes) {
    const re = new RegExp(`^${pattern!}$`)
    assert.ok(
      templates.some((t) => t.startsWith(`${method} `) && re.test(t.slice(method!.length + 1))),
      `gateway route ${method} ${pattern} is not in the document`,
    )
  }
})

test('every error code the gateway, its plumbing and the visitor checks throw is listed', () => {
  const sources = ['gateway.ts', 'http.ts', 'visitor.ts'].map((f) =>
    readFileSync(join(sharedSrc, f), 'utf8'),
  )
  const codes = new Set<string>()
  for (const s of sources) {
    for (const m of s.matchAll(/new HttpError\(\s*\d{3},\s*'([a-z_]+)'/g)) codes.add(m[1]!)
  }
  for (const c of ['session_ended', 'session_exists', 'unavailable', 'internal', 'not_found']) {
    codes.add(c)
  }
  assert.ok(codes.size >= 20, `found ${codes.size} codes`)
  const text = readFileSync(new URL('../spec/openapi.yaml', import.meta.url), 'utf8')
  const listed = (text.match(/ErrorCode:[\s\S]*?pattern:/)?.[0] ?? '').replace(/\s+/g, ' ')
  for (const code of codes) assert.ok(listed.includes(code), `ErrorCode does not list ${code}`)
})

test('every scenario speaks this version, names itself uniquely and uses only known steps', () => {
  const scenarios = loadScenarios()
  assert.ok(scenarios.length >= 8)
  const known = new Set([
    'create',
    'message',
    'answer',
    'stop',
    'get',
    'poll',
    'request',
    'waitFor',
    'waitForModel',
    'releaseModel',
    'disconnect',
    'reconnect',
  ])
  const names = new Set<string>()
  for (const s of scenarios) {
    assert.equal(s.protocolVersion, PROTOCOL_VERSION, s.name)
    assert.ok(!names.has(s.name), `two scenarios named ${s.name}`)
    names.add(s.name)
    assert.ok(s.description.length > 20, `${s.name} says what it checks`)
    for (const step of s.steps) assert.ok(known.has(step.do), `${s.name}: unknown step ${step.do}`)
  }
  for (const want of [
    'plain-answer',
    'tool-call',
    'question',
    'approval',
    'steering',
    'stop',
    'reconnect',
  ]) {
    assert.ok(names.has(want), `no scenario ${want}`)
  }
})
