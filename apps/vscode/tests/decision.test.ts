import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { askDecisionModel } from '@dudko.dev/agent'
import { buildDecisionModel, decisionConfigOf, readDecisionSetting } from '../src/decision.ts'
import { SettingsError, SetupNeededError } from '../src/providers.ts'

// `dudkoAgent.decisionModel`: the one-line form, the providers this extension bundles, a server's
// address held to the chat's own rule (https anywhere, http on this machine), the key of THAT
// provider from SecretStorage (none for a local server), the threshold. Made-up keys, no real API.

test('decisionModel: off when empty; the forms it takes', () => {
  assert.equal(readDecisionSetting(''), undefined)
  assert.equal(readDecisionSetting(undefined), undefined)
  assert.deepEqual(readDecisionSetting('google:decide-x'), {
    provider: 'google',
    model: 'decide-x',
  })
  assert.deepEqual(readDecisionSetting('openai:decide-y'), {
    provider: 'openai',
    model: 'decide-y',
  })
  assert.deepEqual(readDecisionSetting('openai-compatible:http://127.0.0.1:8080/v1/#small'), {
    provider: 'openai-compatible',
    model: 'small',
    baseURL: 'http://127.0.0.1:8080/v1',
  })
})

test('decisionModel: what it refuses, by name', () => {
  for (const [value, re] of [
    ['decide-x', /dudkoAgent\.decisionModel: a decision model is/],
    ['anthropic:claude-x', /dudkoAgent\.decisionModel: a decision model is/],
    ['openrouter:typesafe/jev', /not offered here/],
    ['typesafe:jev-latest', /not offered here/],
    // Another machine over http would see the key: refused, as the chat's own base URLs are.
    ['openai-compatible:http://10.0.0.5:8080/v1#small', /https:\/\/ \(or http:\/\/ on localhost\)/],
    ['openai-compatible:https://user:pw@llm.example/v1#small', /credentials/],
  ] as const) {
    assert.throws(() => readDecisionSetting(value), SettingsError, value)
    assert.throws(() => readDecisionSetting(value), re, value)
  }
})

test('decisionThreshold: a number 0..1, else the core default', () => {
  assert.deepEqual(decisionConfigOf(0.9), { confidenceThreshold: 0.9 })
  assert.deepEqual(decisionConfigOf(2), {})
  assert.deepEqual(decisionConfigOf('0.9'), {})
  assert.deepEqual(decisionConfigOf(undefined), {})
})

test('decisionModel: a cloud one needs its provider key (the setup card says so)', () => {
  assert.throws(
    () => buildDecisionModel({ provider: 'google', model: 'decide-x' }, undefined),
    SetupNeededError,
  )
  const model = buildDecisionModel({ provider: 'openai', model: 'decide-y' }, 'sk-made-up')
  assert.equal(model.name, 'openai:decide-y')
})

test('decisionModel: your own server, read through logprobs, no key sent when there is none', async () => {
  const seen: { path: string; auth?: string | undefined; body: string }[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      seen.push({ path: req.url ?? '', auth: req.headers.authorization, body })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          choices: [
            {
              logprobs: {
                content: [
                  {
                    token: 'A',
                    logprob: Math.log(0.95),
                    top_logprobs: [
                      { token: 'A', logprob: Math.log(0.95) },
                      { token: 'B', logprob: Math.log(0.05) },
                    ],
                  },
                ],
              },
            },
          ],
        }),
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const { port } = server.address() as AddressInfo
    const setting = readDecisionSetting(`openai-compatible:http://127.0.0.1:${port}/v1#small`)
    assert.ok(setting)
    const outcome = await askDecisionModel(buildDecisionModel(setting, undefined), {
      id: 'triage',
      prompt: 'Does it need a plan?',
      options: [{ id: 'direct' }, { id: 'plan' }],
      context: 'What does main.ts export?',
    })
    assert.equal(outcome.accepted, true)
    assert.equal(outcome.choice, 'direct')
    assert.equal(seen[0]?.path, '/v1/chat/completions')
    assert.equal(seen[0]?.auth, undefined)
    assert.equal(JSON.parse(seen[0]?.body ?? '{}').max_tokens, 1)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
