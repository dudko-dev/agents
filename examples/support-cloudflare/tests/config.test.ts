// config.ts: every variable checked, a missing credential named, never another provider.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_MODEL,
  isAllowedEndpoint,
  supportConfig,
  swarmConfigProblem,
} from '../src/config.ts'

const BASE = {
  SUPPORT_AGENT_ANTHROPIC_API_KEY: 'not-a-real-key',
  SUPPORT_AGENT_TURNSTILE_SECRET: 'not-a-real-secret',
  SUPPORT_AGENT_AUTHOR_EMAIL: 'author@owner.dev',
  SUPPORT_AGENT_EMAIL_FROM: 'support@owner.dev',
}

const refuses = (env: Record<string, string>, names: RegExp): void => {
  assert.throws(
    () => supportConfig(env),
    (err: Error) => {
      assert.equal(err.name, 'ConfigError')
      assert.match(err.message, names)
      return true
    },
  )
}

test('defaults: Anthropic, claude-haiku-5-5 for both calls, the limits', () => {
  const c = supportConfig(BASE)
  assert.equal(c.provider, 'anthropic')
  assert.equal(c.model, DEFAULT_MODEL)
  assert.equal(c.model, 'claude-haiku-5-5')
  assert.equal(c.classifierModel, 'claude-haiku-5-5')
  assert.equal(c.limits.messageMaxChars, 2000)
  assert.deepEqual(c.turnstile.hostnames, ['agent.dudko.dev', 'localhost'])
  assert.equal(c.turnstile.siteKey, '0x4AAAAAAGaApN5OvxgjFhEi')
  assert.equal(c.email.perVisitorPerDay, 1)
  assert.equal(c.email.perDay, 20)
})

test("guard: the chosen provider's key missing (no gateway) names the variable - no other provider", () => {
  const { SUPPORT_AGENT_ANTHROPIC_API_KEY: _, ...noKey } = BASE
  refuses(
    { ...noKey, SUPPORT_AGENT_GOOGLE_API_KEY: 'g' },
    /SUPPORT_AGENT_ANTHROPIC_API_KEY is required/,
  )
  refuses(
    { ...BASE, SUPPORT_AGENT_PROVIDER: 'google', SUPPORT_AGENT_MODEL: 'gemini-x' },
    /SUPPORT_AGENT_GOOGLE_API_KEY is required/,
  )
  // With a gateway that holds the key (BYOK): no key needed.
  const byok = supportConfig({ ...noKey, SUPPORT_AGENT_AI_GATEWAY_ID: 'support-gw' })
  assert.equal(byok.anthropicKey, undefined)
  assert.equal(byok.gatewayId, 'support-gw')
})

test('guard: provider, model, endpoints, gateway id and limits are checked', () => {
  refuses({ ...BASE, SUPPORT_AGENT_PROVIDER: 'openai' }, /SUPPORT_AGENT_PROVIDER must be/)
  refuses(
    { ...BASE, SUPPORT_AGENT_PROVIDER: 'google', SUPPORT_AGENT_GOOGLE_API_KEY: 'g' },
    /SUPPORT_AGENT_MODEL is required/,
  )
  refuses(
    { ...BASE, SUPPORT_AGENT_PROVIDER: 'cloudflare', SUPPORT_AGENT_MODEL: 'claude-haiku-5-5' },
    /Workers AI model/,
  )
  refuses(
    { ...BASE, SUPPORT_AGENT_BASE_URL: 'http://evil.example' },
    /SUPPORT_AGENT_BASE_URL must be/,
  )
  refuses(
    { ...BASE, SUPPORT_AGENT_BASE_URL: 'https://p.example', SUPPORT_AGENT_AI_GATEWAY_ID: 'g' },
    /BASE_URL cannot be set/,
  )
  refuses({ ...BASE, SUPPORT_AGENT_AI_GATEWAY_ID: 'a/b' }, /AI_GATEWAY_ID/)
  refuses(
    { ...BASE, SUPPORT_AGENT_TURNSTILE_VERIFY_URL: 'http://verify.example' },
    /TURNSTILE_VERIFY_URL/,
  )
  refuses({ ...BASE, SUPPORT_AGENT_MESSAGE_MAX_CHARS: '0' }, /MESSAGE_MAX_CHARS/)
  refuses({ ...BASE, SUPPORT_AGENT_TURNS_PER_DAY: '1e3' }, /TURNS_PER_DAY/)
  const { SUPPORT_AGENT_TURNSTILE_SECRET: _, ...noTurnstile } = BASE
  refuses(noTurnstile, /SUPPORT_AGENT_TURNSTILE_SECRET is required/)
  assert.equal(isAllowedEndpoint('http://127.0.0.1:9/v1'), true)
  assert.equal(isAllowedEndpoint('https://user:pw@p.example'), false)
})

test("guard: the author's and the sender's address are required, and never the repo's placeholder", () => {
  const { SUPPORT_AGENT_AUTHOR_EMAIL: _, ...noAuthor } = BASE
  refuses(noAuthor, /SUPPORT_AGENT_AUTHOR_EMAIL is required/)
  refuses(
    { ...BASE, SUPPORT_AGENT_AUTHOR_EMAIL: 'author@example.invalid' },
    /SUPPORT_AGENT_AUTHOR_EMAIL must be a real/,
  )
  refuses(
    { ...BASE, SUPPORT_AGENT_EMAIL_FROM: 'support@example.com' },
    /SUPPORT_AGENT_EMAIL_FROM must be a real/,
  )
  refuses({ ...BASE, SUPPORT_AGENT_AUTHOR_EMAIL: 'not an address' }, /AUTHOR_EMAIL/)
})

test("guard: a secret's value is never in an error", () => {
  try {
    supportConfig({
      ...BASE,
      SUPPORT_AGENT_ANTHROPIC_API_KEY: 'sk-ant-SECRET',
      SUPPORT_AGENT_PROVIDER: 'bad',
    })
  } catch (err) {
    assert.doesNotMatch((err as Error).message, /SECRET/)
  }
})

const api = (o: Record<string, unknown> = {}, auth: Record<string, unknown> = {}) =>
  ({
    auth: { mode: 'visitor', secret: 'x', anonymous: {}, messageMaxChars: 2000, ...auth },
    corsOrigins: ['https://agent.dudko.dev'],
    maxBodyBytes: 8192,
    messageMaxChars: 32000,
    sse: { maxConnections: 10, keepAliveMs: 1000, batch: 10 },
    ...o,
  }) as never

test("guard: the swarm gateway must be a public chat's - visitor, anonymous, no answers, exact origins", () => {
  const c = supportConfig(BASE)
  assert.equal(swarmConfigProblem(api(), c), undefined)
  assert.match(
    swarmConfigProblem(api({ auth: { mode: 'bearer', tokens: ['t'] } }), c)!,
    /GATEWAY_AUTH/,
  )
  assert.match(swarmConfigProblem(api({}, { anonymous: undefined }), c)!, /VISITOR_ANONYMOUS/)
  assert.match(
    swarmConfigProblem(api({}, { answerKinds: ['approval'] }), c)!,
    /VISITOR_ANSWER_KINDS/,
  )
  assert.match(swarmConfigProblem(api({ corsOrigins: [] }), c)!, /CORS_ORIGINS/)
  assert.match(swarmConfigProblem(api({ corsOrigins: ['*'] }), c)!, /CORS_ORIGINS/)
  assert.match(
    swarmConfigProblem(api({}, { messageMaxChars: 4000 }), c)!,
    /VISITOR_MESSAGE_MAX_CHARS/,
  )
  assert.match(
    swarmConfigProblem(api({}, { messageMaxChars: undefined }), c)!,
    /VISITOR_MESSAGE_MAX_CHARS/,
  )
})

test('guard: the gateway custom domain, the Access service token and the key alias are checked (never echoing a value)', () => {
  const { SUPPORT_AGENT_ANTHROPIC_API_KEY: _, ...noKey } = BASE
  const ok = supportConfig({
    ...noKey,
    SUPPORT_AGENT_AI_GATEWAY_URL: 'https://ai.owner.dev//',
    SUPPORT_AGENT_CF_ACCESS_CLIENT_ID: 'id.access',
    SUPPORT_AGENT_CF_ACCESS_CLIENT_SECRET: 'not-a-real-secret',
    SUPPORT_AGENT_AI_GATEWAY_KEY_ALIAS: 'ai-owner-ant',
  })
  // BYOK through the custom domain: no key needed; the URL parsed once, normalized.
  assert.equal(ok.anthropicKey, undefined)
  assert.equal(ok.gatewayUrl, 'https://ai.owner.dev')
  assert.deepEqual(ok.gatewayAccess, { clientId: 'id.access', clientSecret: 'not-a-real-secret' })
  assert.equal(ok.gatewayKeyAlias, 'ai-owner-ant')
  assert.equal(supportConfig(BASE).gatewayAccess, undefined)

  // A bad URL is refused at startup.
  for (const url of [
    'http://ai.owner.dev',
    'http://localhost:8787',
    'ftp://ai.owner.dev',
    'not a url',
    'https://user:pw@ai.owner.dev',
    'https://ai.owner.dev/?x=1',
    'https://ai.owner.dev/#f',
  ]) {
    refuses(
      { ...BASE, SUPPORT_AGENT_AI_GATEWAY_URL: url },
      /SUPPORT_AGENT_AI_GATEWAY_URL must be an https URL/,
    )
  }
  refuses(
    {
      ...BASE,
      SUPPORT_AGENT_AI_GATEWAY_URL: 'https://ai.owner.dev',
      SUPPORT_AGENT_BASE_URL: 'https://p.dev',
    },
    /BASE_URL cannot be set/,
  )
  refuses(
    {
      ...BASE,
      SUPPORT_AGENT_PROVIDER: 'cloudflare',
      SUPPORT_AGENT_MODEL: '@cf/x/y',
      SUPPORT_AGENT_AI_GATEWAY_URL: 'https://ai.owner.dev',
    },
    /AI_GATEWAY_URL has no meaning/,
  )
  // Both or neither.
  const gw = { ...BASE, SUPPORT_AGENT_AI_GATEWAY_URL: 'https://ai.owner.dev' }
  refuses({ ...gw, SUPPORT_AGENT_CF_ACCESS_CLIENT_ID: 'id.access' }, /go together/)
  refuses({ ...gw, SUPPORT_AGENT_CF_ACCESS_CLIENT_SECRET: 'only-the-secret' }, /go together/)
  // Only to the custom domain: not with the binding's gateway, not without a gateway.
  for (const where of [{ SUPPORT_AGENT_AI_GATEWAY_ID: 'support' }, {}] as Record<
    string,
    string
  >[]) {
    refuses(
      {
        ...BASE,
        ...where,
        SUPPORT_AGENT_CF_ACCESS_CLIENT_ID: 'id.access',
        SUPPORT_AGENT_CF_ACCESS_CLIENT_SECRET: 's',
      },
      /need SUPPORT_AGENT_AI_GATEWAY_URL/,
    )
  }
  refuses(
    {
      ...gw,
      SUPPORT_AGENT_CF_ACCESS_CLIENT_ID: 'id with spaces',
      SUPPORT_AGENT_CF_ACCESS_CLIENT_SECRET: 's',
    },
    /not an Access service token/,
  )
  // The alias: a sane token, and only with a gateway.
  for (const alias of ['a b', 'a\r\nx-evil: 1', 'ä', 'x'.repeat(65)]) {
    refuses({ ...gw, SUPPORT_AGENT_AI_GATEWAY_KEY_ALIAS: alias }, /must be a key alias/)
  }
  refuses({ ...BASE, SUPPORT_AGENT_AI_GATEWAY_KEY_ALIAS: 'ant' }, /KEY_ALIAS needs/)

  // No refusal repeats a secret's value.
  const secret = 'not-a-real-secret-VALUE-1234'
  for (const env of [
    { ...gw, SUPPORT_AGENT_CF_ACCESS_CLIENT_SECRET: secret },
    {
      ...BASE,
      SUPPORT_AGENT_CF_ACCESS_CLIENT_ID: 'id',
      SUPPORT_AGENT_CF_ACCESS_CLIENT_SECRET: secret,
    },
    {
      ...gw,
      SUPPORT_AGENT_CF_ACCESS_CLIENT_ID: 'bad id',
      SUPPORT_AGENT_CF_ACCESS_CLIENT_SECRET: secret,
    },
    { ...BASE, SUPPORT_AGENT_AI_GATEWAY_URL: `https://u:${secret}@ai.owner.dev` },
  ]) {
    assert.throws(
      () => supportConfig(env),
      (e: Error) => !e.message.includes(secret),
    )
  }
})
