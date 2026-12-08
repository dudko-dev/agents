import assert from 'node:assert/strict'
import test from 'node:test'
import { triageQuestion } from '@dudko.dev/agent-web'
import { decisionConfig, providerDecisionModel } from '../src/agent/decision.ts'
import type { Credential } from '../src/providers/types.ts'

// The Decisions role's provider half: the key read at each question, a server that answered
// without logprobs not asked again, and the config the agent gets.

const server = {
  kind: 'provider',
  provider: 'local:abc',
  modelId: 'decider',
  credentialVersion: 1,
} as const

test('a server that answers without logprobs is asked once, then refused without a request', async () => {
  let requests = 0
  let reads = 0
  const fetchStub = (async () => {
    requests++
    return new Response(
      JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'A' } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch
  const model = providerDecisionModel(server, {
    credential: async () => {
      reads++
      return { baseUrl: 'http://127.0.0.1:8080/v1' } as Credential
    },
    fetch: fetchStub,
  })
  const q = triageQuestion('Hi there')
  await assert.rejects(model.decide(q, {}), /without logprobs/)
  assert.equal(requests, 1)
  await assert.rejects(model.decide(q, {}), /without logprobs/)
  assert.equal(requests, 1, 'not asked again')
  assert.equal(reads, 1, 'nor its key read')
})

test('another failure is not remembered: the next question is asked', async () => {
  let requests = 0
  const model = providerDecisionModel(server, {
    credential: async () => ({ baseUrl: 'http://127.0.0.1:8080/v1' }) as Credential,
    fetch: (async () => {
      requests++
      return new Response('busy', { status: 503 })
    }) as typeof fetch,
  })
  const q = triageQuestion('Hi there')
  await assert.rejects(model.decide(q, {}))
  await assert.rejects(model.decide(q, {}))
  assert.equal(requests, 2)
})

test('off is no config; a provider gets planning auto and the provider threshold', () => {
  const deps = { credential: async () => undefined, fetch }
  assert.equal(decisionConfig(undefined, deps), undefined)
  assert.equal(decisionConfig({ kind: 'device' }, deps), undefined, 'no device model built')
  const c = decisionConfig(server, deps)!
  assert.equal(c.planning, 'auto')
  assert.equal(c.decision.confidenceThreshold, 0.8)
})

test('a cloud decision model: built from the SDK the app bundles, the key read for the question, sent to that API only', async () => {
  const seen: { url: string; key: string | null; redirect?: RequestRedirect }[] = []
  const model = providerDecisionModel(
    { kind: 'provider', provider: 'google', modelId: 'gemini-decision-1', credentialVersion: 1 },
    {
      credential: async () => ({ apiKey: 'AIza-test' }) as Credential,
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = new Request(input, init)
        seen.push({
          url: req.url,
          key: req.headers.get('x-goog-api-key'),
          redirect: init?.redirect,
        })
        return new Response(
          JSON.stringify({
            answers: {
              decision: {
                type: 'choice',
                choice: 'direct',
                probabilities: { direct: 0.9, plan: 0.1 },
                confidence: 0.9,
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }) as typeof fetch,
    },
  )
  const answer = await model.decide(triageQuestion('Hi there'), {})
  assert.equal(answer.choice, 'direct')
  assert.equal(seen.length, 1)
  assert.match(seen[0]!.url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\//)
  assert.equal(seen[0]!.key, 'AIza-test')
})
