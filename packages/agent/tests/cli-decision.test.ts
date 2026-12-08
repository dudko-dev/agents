import assert from 'node:assert/strict'
import test from 'node:test'
import { parseDecision as parseAny } from '../src/cli/config.ts'
import type { IDecisionModelSpec } from '../src/index.ts'
import { describeDecision } from '../src/cli/run.ts'

// The CLI always builds a spec.
const parseDecision = (env: NodeJS.ProcessEnv) =>
  parseAny(env) as { decisionModel?: IDecisionModelSpec; decision?: unknown }

// AGENT_DECISION_MODEL and its companions: the one-line form, the key from the env vars that
// already hold one for that provider (never another provider's), and the errors that name what is
// wrong. Made-up keys.

test('cli decision: off by default; a stray companion is an error', () => {
  assert.deepEqual(parseDecision({}), {})
  assert.deepEqual(parseDecision({ AGENT_DECISION_MODEL: 'off' }), {})
  assert.throws(
    () => parseDecision({ AGENT_DECISION_THRESHOLD: '0.9' }),
    /AGENT_DECISION_THRESHOLD set but AGENT_DECISION_MODEL is not/,
  )
  assert.throws(
    () => parseDecision({ AGENT_DECISION_API_KEY: 'k' }),
    /AGENT_DECISION_API_KEY set but/,
  )
})

test('cli decision: each provider, with its own key or the key of a stage on it', () => {
  assert.deepEqual(
    parseDecision({
      AGENT_DECISION_MODEL: 'google:gemini-decision-1',
      AGENT_PROVIDER_TYPE: 'google',
      AGENT_API_KEY: 'g-key',
    }),
    { decisionModel: { providerType: 'google', model: 'gemini-decision-1', apiKey: 'g-key' } },
  )
  // The main model on another provider: its key is NOT used.
  assert.throws(
    () =>
      parseDecision({
        AGENT_DECISION_MODEL: 'openai:gpt-6-luna',
        AGENT_PROVIDER_TYPE: 'anthropic',
        AGENT_API_KEY: 'a-key',
      }),
    /needs a key: AGENT_DECISION_API_KEY/,
  )
  assert.equal(
    parseDecision({
      AGENT_DECISION_MODEL: 'openai:gpt-6-luna',
      AGENT_PROVIDER_TYPE: 'anthropic',
      AGENT_API_KEY: 'a-key',
      AGENT_PLANNER_PROVIDER_TYPE: 'openai',
      AGENT_PLANNER_API_KEY: 'o-key',
    }).decisionModel?.apiKey,
    'o-key',
  )
  // A stage on OpenRouter (openai-compatible at openrouter.ai) lends its key to openrouter.
  assert.equal(
    parseDecision({
      AGENT_DECISION_MODEL: 'openrouter:typesafe/jev-1.13',
      AGENT_PROVIDER_TYPE: 'openai-compatible',
      AGENT_BASE_URL: 'https://openrouter.ai/api/v1',
      AGENT_API_KEY: 'or-key',
    }).decisionModel?.apiKey,
    'or-key',
  )
  // ... but a stage on another openai-compatible host does not.
  assert.throws(() =>
    parseDecision({
      AGENT_DECISION_MODEL: 'openrouter:typesafe/jev-1.13',
      AGENT_PROVIDER_TYPE: 'openai-compatible',
      AGENT_BASE_URL: 'https://llm.example.com/v1',
      AGENT_API_KEY: 'other',
    }),
  )
  // Google's search key counts for google.
  assert.equal(
    parseDecision({ AGENT_DECISION_MODEL: 'google:gemini-decision-1', AGENT_SEARCH_API_KEY: 's' })
      .decisionModel?.apiKey,
    's',
  )
  // The explicit key wins.
  assert.deepEqual(
    parseDecision({
      AGENT_DECISION_MODEL: 'typesafe:jev-latest',
      AGENT_DECISION_API_KEY: 'ts-key',
      AGENT_DECISION_THRESHOLD: '0.9',
      AGENT_DECISION_TIMEOUT_MS: '2000',
    }),
    {
      decisionModel: { providerType: 'typesafe', model: 'jev-latest', apiKey: 'ts-key' },
      decision: { confidenceThreshold: 0.9, timeoutMs: 2000 },
    },
  )
})

test('cli decision: your own server needs no key and may be on this machine', () => {
  assert.deepEqual(
    parseDecision({ AGENT_DECISION_MODEL: 'openai-compatible:http://127.0.0.1:8080/v1#qwen3' }),
    {
      decisionModel: {
        providerType: 'openai-compatible',
        model: 'qwen3',
        baseURL: 'http://127.0.0.1:8080/v1',
        allowPrivateNetwork: true,
      },
    },
  )
})

test('cli decision: a wrong value says the accepted forms', () => {
  for (const [env, re] of [
    [
      { AGENT_DECISION_MODEL: 'anthropic:claude-haiku-4-5' },
      /AGENT_DECISION_MODEL: a decision model is/,
    ],
    [{ AGENT_DECISION_MODEL: 'openai-compatible:http://x/v1' }, /<base URL>#<model>/],
    [
      { AGENT_DECISION_MODEL: 'openai-compatible:http://x/v1#m', AGENT_DECISION_THRESHOLD: '2' },
      /0\.\.1/,
    ],
    [
      { AGENT_DECISION_MODEL: 'openai-compatible:http://x/v1#m', AGENT_DECISION_TIMEOUT_MS: '-1' },
      /whole number/,
    ],
  ] as const) {
    assert.throws(() => parseDecision(env as NodeJS.ProcessEnv), re)
  }
})

test('cli decision: one line per question', () => {
  assert.equal(
    describeDecision({
      type: 'decision',
      point: 'replan',
      accepted: true,
      choice: 'continue',
      confidence: 0.934,
      threshold: 0.8,
      durationMs: 120,
    }),
    '[decide]  replan: continue 0.93 used',
  )
  assert.equal(
    describeDecision({
      type: 'decision',
      point: 'triage',
      accepted: false,
      choice: 'direct',
      confidence: 0.5,
      threshold: 0.8,
      reason: 'low-confidence',
      durationMs: 90,
    }),
    '[decide]  triage: direct 0.50 fell back (low-confidence)',
  )
})
