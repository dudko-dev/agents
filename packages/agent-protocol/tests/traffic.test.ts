// REAL traffic against the contract: swarm-shared's fetch handler driven in process (no socket
// between the client and the gateway) on the reference backend's memory platform, its agent the
// Node core on the scripted model. Every scenario runs; every HTTP answer is checked against
// spec/openapi.yaml and every frame of every stream against spec/events.schema.json - plus the
// answers the scenarios cannot reach (CORS preflight, the size limits, a bearer gateway's 401).
//
// Mutation checks: the same recorded traffic against a spec with one field broken must fail -
// `turn.ended.status` without `completed` (events.schema.json) and `messageId` of the message
// route's 202 as an integer (openapi.yaml).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { runScenario, type IHttpRecord, type IScenarioResult } from '../src/conformance.ts'
import { EVENTS_SCHEMA_PATH, loadScenarios, OPENAPI_PATH } from '../src/paths.ts'
import { startScriptedModel, type IScriptedModel } from '../src/scripted-model.ts'
import { createContract, loadSpec } from '../src/validate.ts'
import { conformanceAgentConfig } from '../reference/agent-profile.ts'
import { createReferenceGateway, type IReferenceGateway } from '../reference/memory-backend.ts'

const BASE = 'http://gateway.test'
const contract = createContract()
let model: IScriptedModel
let gateway: IReferenceGateway
const results: IScenarioResult[] = []
const extra: IHttpRecord[] = []

const inProcess =
  (g: IReferenceGateway) =>
  (input: string, init?: RequestInit): Promise<Response> =>
    g.handler.fetch(new Request(input, init))

const record = async (
  g: IReferenceGateway,
  method: string,
  path: string,
  init: RequestInit = {},
): Promise<IHttpRecord> => {
  const res = await inProcess(g)(`${BASE}${path}`, { method, ...init })
  const text = await res.text()
  const headers: Record<string, string> = {}
  res.headers.forEach((v, k) => {
    headers[k] = v
  })
  const contentType = res.headers.get('content-type') ?? ''
  return {
    step: -1,
    method,
    path,
    status: res.status,
    contentType,
    headers,
    ...(text && contentType.includes('json') ? { body: JSON.parse(text) } : {}),
  }
}

before(async () => {
  model = await startScriptedModel()
  gateway = await createReferenceGateway({ agentConfig: conformanceAgentConfig(model.baseURL) })
  for (const scenario of loadScenarios()) {
    results.push(
      await runScenario(scenario, {
        gateway: BASE,
        model,
        fetch: inProcess(gateway),
        validators: contract,
      }),
    )
  }
  const json = { 'content-type': 'application/json' }
  extra.push(
    await record(gateway, 'OPTIONS', '/sessions', {
      headers: { origin: 'https://app.example', 'access-control-request-method': 'POST' },
    }),
    await record(gateway, 'POST', '/sessions', {
      headers: json,
      body: JSON.stringify({ message: 'x'.repeat(8001) }),
    }),
    await record(gateway, 'POST', '/sessions', {
      headers: json,
      body: JSON.stringify({ message: 'x', pad: 'y'.repeat(70_000) }),
    }),
    await record(gateway, 'POST', '/sessions', {
      headers: json,
      body: JSON.stringify({ message: 'x', context: 'not an object' }),
    }),
  )
  const bearer = await createReferenceGateway({
    agentConfig: conformanceAgentConfig(model.baseURL),
    api: { auth: { mode: 'bearer', tokens: ['a-token-for-the-test-0123456789'] } },
  })
  extra.push(
    await record(bearer, 'GET', '/sessions/some-session'),
    await record(bearer, 'GET', '/sessions/some-session', {
      headers: { authorization: 'Bearer a-token-for-the-test-0123456789' },
    }),
    await record(bearer, 'GET', '/healthz'),
  )
  await bearer.close()
})

after(async () => {
  await gateway?.close()
  await model?.close()
})

test('every scenario passes in process, and its traffic conforms to the documents', () => {
  for (const r of results) assert.deepEqual(r.failures, [], r.name)
  assert.equal(results.length, loadScenarios().length)
})

test('the traffic covers the routes, the statuses and the event types the contract is about', () => {
  const http = results.flatMap((r) => r.http)
  const routes = new Set(
    http.map((h) => `${h.method} ${contract.templateOf(h.path) ?? '(none)'} ${h.status}`),
  )
  for (const want of [
    'POST /sessions 201',
    'POST /sessions/{sessionId}/messages 202',
    'POST /sessions/{sessionId}/answers/{requestId} 202',
    'POST /sessions/{sessionId}/answers/{requestId} 400',
    'POST /sessions/{sessionId}/answers/{requestId} 404',
    'POST /sessions/{sessionId}/answers/{requestId} 409',
    'POST /sessions/{sessionId}/stop 202',
    'GET /sessions/{sessionId} 200',
    'GET /sessions/{sessionId} 409',
    'GET /sessions/{sessionId}/events 200',
    'GET /sessions/{sessionId}/events 400',
    'GET /sessions/{sessionId}/subagents 200',
    'GET /sessions/{sessionId}/pipelines 200',
    'GET /healthz 200',
    'GET /readyz 200',
  ]) {
    assert.ok(routes.has(want), `no ${want} in the traffic`)
  }
  const types = new Set(results.flatMap((r) => r.frames.map((f) => f.event?.type)))
  for (const want of [
    'turn.started',
    'turn.ended',
    'plan.created',
    'step.start',
    'step.tool-call',
    'step.tool-result',
    'step.text-delta',
    'step.complete',
    'final',
    'usage',
    'tool.approval-requested',
    'tool.approval-resolved',
    'user.question-asked',
    'user.question-answered',
    'run.parked',
    'message.queued',
    'message.delivered',
    'replan.decision',
  ]) {
    assert.ok(types.has(want), `no ${want} on the streams`)
  }
  const frames = results.reduce((n, r) => n + r.frames.length + r.replay.length, 0)
  assert.ok(frames > 100, `${frames} frames validated`)
})

test('the answers the scenarios cannot reach conform too', () => {
  const [preflight, tooLong, tooLarge, badContext, unauthorized, authorized, health] = extra
  assert.equal(preflight!.status, 204)
  assert.equal(tooLong!.status, 413)
  assert.equal((tooLong!.body as { error: { code: string } }).error.code, 'message_too_long')
  assert.equal(tooLarge!.status, 413)
  assert.equal((tooLarge!.body as { error: { code: string } }).error.code, 'body_too_large')
  assert.equal(badContext!.status, 400)
  assert.equal((badContext!.body as { error: { code: string } }).error.code, 'invalid_context')
  assert.equal(unauthorized!.status, 401)
  assert.equal(unauthorized!.headers['www-authenticate'], 'Bearer')
  assert.equal(authorized!.status, 404)
  assert.equal(health!.status, 200)
  for (const r of extra) assert.deepEqual(contract.response(r), [], `${r.method} ${r.path}`)
})

const replaceOnce = (text: string, from: string, to: string): string => {
  assert.ok(text.includes(from), `the mutation's anchor is gone: ${from}`)
  return text.replace(from, to)
}

test('mutation: turn.ended without "completed" in the events schema fails the recorded frames', () => {
  const eventsText = readFileSync(EVENTS_SCHEMA_PATH, 'utf8')
  const broken = JSON.parse(eventsText) as {
    $defs: Record<string, { properties: { status: { enum: string[] } } }>
  }
  const status = broken.$defs.Marker_turn_ended!.properties.status
  assert.deepEqual(status.enum, ['completed', 'stopped', 'failed'])
  status.enum = ['stopped', 'failed']
  const mutated = createContract(loadSpec({ eventsText: JSON.stringify(broken) }))
  const data = results.flatMap((r) => r.frames.map((f) => JSON.parse(f.data) as unknown))
  const failing = data.filter((d) => mutated.frame(d).length > 0)
  assert.ok(failing.length > 0, 'the broken schema let every frame through')
  assert.ok(
    failing.every((d) => (d as { event: { type: string } }).event.type === 'turn.ended'),
    'only turn.ended frames fail',
  )
  // The untouched schema passes them all.
  assert.equal(data.filter((d) => contract.frame(d).length > 0).length, 0)
})

test("mutation: the message route's messageId as an integer fails the recorded answers", () => {
  const text = readFileSync(OPENAPI_PATH, 'utf8')
  const broken = replaceOnce(
    text,
    "      properties:\n        messageId: { $ref: '#/components/schemas/Id' }\n        steer:",
    '      properties:\n        messageId: { type: integer }\n        steer:',
  )
  const mutated = createContract(loadSpec({ openapiText: broken }))
  const http = results.flatMap((r) => r.http)
  const messages = http.filter((h) => h.status === 202 && h.path.endsWith('/messages'))
  assert.ok(messages.length > 0)
  for (const h of messages) assert.notDeepEqual(mutated.response(h), [], h.path)
  assert.equal(http.filter((h) => contract.response(h).length > 0).length, 0)
})
