import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { parseSkillMarkdown } from '@dudko.dev/agent-web'
import { SYSTEM_INSTRUCTION, describeContext } from '../src/agent/instructions.ts'
import { decodeCredential, encodeCredential, credentialRef } from '../src/state/credentials.ts'
import {
  CAPABILITIES,
  DEFAULT_SETTINGS,
  SETTINGS_VERSION,
  migrateSettings,
  parseSettings,
} from '../src/state/settings.ts'
import { CHAT_ONLY, REMOVED_PROVIDERS, isProviderId } from '../src/providers/types.ts'

const skill = (path: string) =>
  parseSkillMarkdown(
    readFileSync(new URL(`../src/skills/${path}/SKILL.md`, import.meta.url), 'utf8'),
  )

describe('the system instruction', () => {
  test("answers in the user's language; computes with run_js and run_sql, not in prose", () => {
    assert.match(SYSTEM_INSTRUCTION, /language of the user's latest message/)
    assert.match(SYSTEM_INSTRUCTION, /run_js/)
    assert.match(SYSTEM_INSTRUCTION, /run_sql/)
    assert.match(SYSTEM_INSTRUCTION, /Do not run code for what a sentence answers/)
  })
  test('run-stable: no date in it (the date is in the per-run context)', () => {
    assert.doesNotMatch(SYSTEM_INSTRUCTION, /\b20\d\d\b/)
    assert.match(
      describeContext(new Date('2026-11-28T10:00:00Z'), 'de', 'Deutsch'),
      /2026.*Deutsch \(de\)/,
    )
  })
})

describe('built-in skills', () => {
  test('Computing with run_js and Computing with SQL parse as the core loads them', () => {
    const js = skill('run-js')
    assert.equal(js.name, 'computing-with-run-js')
    assert.match(js.content, /## When not to/)
    const sql = skill('sql')
    assert.equal(sql.name, 'computing-with-sql')
    assert.match(sql.content, /strftime/)
    assert.match(sql.content, /json_extract/)
    assert.match(sql.content, /OVER \(/)
    assert.match(sql.content, /WITH RECURSIVE/)
    assert.match(sql.content, /ON CONFLICT/)
  })
})

describe('stored state', () => {
  test("a credential is one encrypted string of fields; the app's own refs", () => {
    const qwen = { apiKey: 'sk-test', region: 'intl' }
    assert.deepEqual(decodeCredential(encodeCredential(qwen)), qwen)
    assert.deepEqual(decodeCredential('AIza-bare-key'), { apiKey: 'AIza-bare-key' })
    assert.equal(decodeCredential(undefined), undefined)
    assert.equal(credentialRef('google'), 'app:google')
  })
  test('settings: each field checked, anything unknown falls back', () => {
    assert.deepEqual(parseSettings(null), DEFAULT_SETTINGS)
    assert.deepEqual(
      parseSettings(
        '{"v":1,"language":"de","roles":{"chat":"anthropic"},"approvalMode":"autopilot"}',
      ),
      {
        v: 3,
        language: 'de',
        roles: { chat: 'anthropic' },
        approvalMode: 'autopilot',
        imageGeneration: true,
        chatModel: {},
        skillsOff: [],
      },
    )
    assert.equal(parseSettings('{"imageGeneration":false}').imageGeneration, false)
    assert.equal(parseSettings('{"imageGeneration":"no"}').imageGeneration, true)
    assert.deepEqual(
      parseSettings(
        '{"v":1,"language":"xx","roles":{"chat":"evil","image":"google","nope":"openai"},"approvalMode":"yolo"}',
      ),
      { ...DEFAULT_SETTINGS, roles: { image: 'google' } },
    )
    assert.deepEqual(parseSettings('not json'), DEFAULT_SETTINGS)
    assert.deepEqual(parseSettings('[1,2]'), DEFAULT_SETTINGS)
    assert.equal(
      DEFAULT_SETTINGS.approvalMode,
      'ask-writes',
      'run_js is a write: it asks by default',
    )
  })
  test('settings migrate: version 0 (one "operator") becomes roles.chat; a newer version is read for what is known', () => {
    assert.deepEqual(
      parseSettings('{"language":"de","operator":"anthropic","approvalMode":"autopilot"}'),
      {
        v: 3,
        language: 'de',
        roles: { chat: 'anthropic' },
        approvalMode: 'autopilot',
        imageGeneration: true,
        chatModel: {},
        skillsOff: [],
      },
    )
    assert.deepEqual(migrateSettings({ language: 'fr' }), {
      language: 'fr',
      v: 3,
      roles: {},
      chatModel: {},
    })
    // Version 1 → 2: the model choice of the composer's menu starts as Auto for every provider,
    // whatever a version-1 record held under that name.
    assert.deepEqual(
      migrateSettings({ v: 1, roles: { chat: 'google' }, chatModel: { google: 'x' } }),
      {
        v: 3,
        roles: { chat: 'google' },
        chatModel: {},
      },
    )
    assert.deepEqual(
      parseSettings(
        '{"v":2,"chatModel":{"google":"gemini-3.8-flash","evil":"x","openai":7,"anthropic":""}}',
      ).chatModel,
      { google: 'gemini-3.8-flash' },
    )
    assert.deepEqual(parseSettings('{"v":2,"chatModel":["google"]}').chatModel, {})
    assert.deepEqual(parseSettings('{"language":"pl"}'), { ...DEFAULT_SETTINGS, language: 'pl' })
    assert.deepEqual(
      parseSettings('{"v":7,"language":"es","roles":{"chat":"openai","video":"x"},"future":true}'),
      { ...DEFAULT_SETTINGS, language: 'es', roles: { chat: 'openai' } },
    )
    assert.equal(DEFAULT_SETTINGS.v, SETTINGS_VERSION)
  })
  test('settings migrate: version 2 → 3 drops a provider the app no longer offers from every role and choice', () => {
    assert.deepEqual(REMOVED_PROVIDERS, ['cloudflare'])
    assert.equal(isProviderId('cloudflare'), false)
    // Only what names the removed provider goes: the other roles and choices are the person's.
    assert.deepEqual(
      migrateSettings({
        v: 2,
        language: 'ru',
        roles: { chat: 'cloudflare', image: 'google', speech: 'cloudflare' },
        chatModel: { cloudflare: '@cf/zai-org/glm-5.3', google: 'gemini-3.8-flash' },
        approvalMode: 'ask-all',
      }),
      {
        v: 3,
        language: 'ru',
        roles: { image: 'google' },
        chatModel: { google: 'gemini-3.8-flash' },
        approvalMode: 'ask-all',
      },
    )
    // No chat provider is left chosen: the app takes the first connected one, or the start screen.
    assert.deepEqual(
      parseSettings('{"v":2,"roles":{"chat":"cloudflare"},"chatModel":{"cloudflare":"x"}}'),
      DEFAULT_SETTINGS,
    )
    // From the very first shape, through every step.
    assert.deepEqual(parseSettings('{"operator":"cloudflare","language":"de"}'), {
      ...DEFAULT_SETTINGS,
      language: 'de',
    })
    // A record that is not one is not trusted.
    assert.deepEqual(migrateSettings({ v: 2, roles: 'cloudflare', chatModel: ['cloudflare'] }), {
      v: 3,
      roles: {},
      chatModel: {},
    })
    assert.deepEqual(
      migrateSettings({ v: 2, roles: { chat: 'anthropic' }, chatModel: { anthropic: 'a' } }),
      { v: 3, roles: { chat: 'anthropic' }, chatModel: { anthropic: 'a' } },
    )
    assert.equal(SETTINGS_VERSION, 3)
  })
  test('every capability a later phase brings has a role already; chat and image are used now', () => {
    assert.deepEqual(
      [...CAPABILITIES],
      ['chat', 'image', 'speech', 'transcription', 'embeddings', 'decision', 'search'],
    )
  })
  test('capabilities beyond chat are placeholders until their phase', () => {
    assert.equal(CHAT_ONLY.chat, true)
    for (const key of [
      'imageGeneration',
      'speech',
      'transcription',
      'embeddings',
      'decision',
      'searchGrounding',
    ] as const)
      assert.equal(CHAT_ONLY[key], undefined)
  })
})
