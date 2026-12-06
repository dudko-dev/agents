// The executor's settings: what is required, what is refused, the defaults.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { executorConfig } from '../src/config.ts'

const TOKEN = 'config-test-token-0123456789abcdef'

test('the defaults, with a token', () => {
  const c = executorConfig({ OPERATOR_TOKENS: TOKEN })
  assert.deepEqual(c.tokens, [TOKEN])
  assert.deepEqual(c.corsOrigins, [])
  assert.equal(c.nodeMaxAttempts, 2)
  assert.equal(c.logLevel, 'info')
  assert.equal(c.maxBodyBytes, 512 * 1024)
})

test('tokens: required, long, no placeholder; more than one for rotation', () => {
  assert.throws(() => executorConfig({}), /OPERATOR_TOKENS is required/)
  assert.throws(() => executorConfig({ OPERATOR_TOKENS: 'short' }), /at least 16/)
  assert.throws(
    () => executorConfig({ OPERATOR_TOKENS: 'change-me-to-a-long-random-token' }),
    /placeholder/,
  )
  assert.deepEqual(executorConfig({ OPERATOR_TOKENS: `${TOKEN}, ${TOKEN}2` }).tokens, [
    TOKEN,
    `${TOKEN}2`,
  ])
})

test('CORS_ORIGINS: exact origins, https or loopback http; never *', () => {
  const ok = executorConfig({
    OPERATOR_TOKENS: TOKEN,
    CORS_ORIGINS: 'https://agent.dudko.dev, http://localhost:5175,http://127.0.0.1:4321',
  })
  assert.deepEqual(ok.corsOrigins, [
    'https://agent.dudko.dev',
    'http://localhost:5175',
    'http://127.0.0.1:4321',
  ])
  for (const bad of [
    '*',
    'http://example.com',
    'https://a.example/',
    'https://a.example/x',
    'agent.dudko.dev',
  ]) {
    assert.throws(
      () => executorConfig({ OPERATOR_TOKENS: TOKEN, CORS_ORIGINS: bad }),
      /exact origin/,
      bad,
    )
  }
})

test('numbers are bounded', () => {
  assert.throws(
    () => executorConfig({ OPERATOR_TOKENS: TOKEN, NODE_MAX_ATTEMPTS: '0' }),
    /NODE_MAX_ATTEMPTS/,
  )
  assert.throws(
    () => executorConfig({ OPERATOR_TOKENS: TOKEN, MAX_BODY_BYTES: 'x' }),
    /MAX_BODY_BYTES/,
  )
  assert.throws(() => executorConfig({ OPERATOR_TOKENS: TOKEN, LOG_LEVEL: 'loud' }), /LOG_LEVEL/)
})

test('triggers: the limits, the schedule floor (hourly unless configured), hooks and files', () => {
  const c = executorConfig({ OPERATOR_TOKENS: TOKEN })
  assert.equal(c.maxTriggers, 50)
  assert.equal(c.maxSchedules, 20)
  assert.equal(c.scheduleMinIntervalMs, 60 * 60_000)
  assert.equal(c.webhookMaxBodyBytes, 64 * 1024)
  assert.equal(c.fileMaxBytes, 1024 * 1024)
  assert.equal(c.hookRatePerMinute, 6)
  const set = executorConfig({
    OPERATOR_TOKENS: TOKEN,
    MAX_TRIGGERS: '5',
    MAX_SCHEDULES: '2',
    SCHEDULE_MIN_INTERVAL_MINUTES: '1',
    WEBHOOK_MAX_BODY_BYTES: '2048',
    FILE_MAX_BYTES: '4096',
    HOOK_RATE_PER_MINUTE: '60',
  })
  assert.equal(set.scheduleMinIntervalMs, 60_000)
  assert.equal(set.maxSchedules, 2)
  assert.equal(set.hookRatePerMinute, 60)
  for (const [k, v] of [
    ['SCHEDULE_MIN_INTERVAL_MINUTES', '0'],
    ['MAX_SCHEDULES', '201'],
    ['FILE_MAX_BYTES', String(1024 * 1024 + 1)],
    ['WEBHOOK_MAX_BODY_BYTES', '10'],
    ['HOOK_RATE_PER_MINUTE', 'many'],
  ]) {
    assert.throws(() => executorConfig({ OPERATOR_TOKENS: TOKEN, [k!]: v }), new RegExp(k!))
  }
})
