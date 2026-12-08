import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  AGENT_FLOOR_B,
  agentModels,
  chatList,
  hiddenModels,
  parameterSizeOf,
  unfitReason,
} from '../src/models/fitness.ts'
import { resolveRoles } from '../src/models/roles.ts'
import { eligibleModels } from '../src/models/tiers.ts'
import { parseOpenRouterModels } from '../src/providers/list/openrouter.ts'
import { parseLocalModels } from '../src/providers/list/local.ts'
import type { ModelInfo } from '../src/providers/types.ts'

// The chat lists offer only models that can run the agent: what the listing says first, then a
// model's task by its id, then its size against the MEASURED floor - never a guess.

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

/**
 * The shape of Cloudflare AI Gateway's model catalogue (`/compat/models`): `id` as
 * `<provider>/<model>`, `object`, `owned_by`, `cost_in` / `cost_out` - no window, no tool flag,
 * no task (the fields a published client of it reads, 2026-12-08; no key was used here). The ids
 * are real Workers AI and provider model ids.
 */
const GATEWAY = {
  object: 'list',
  data: [
    'workers-ai/@cf/google/gemma-3-1b-it',
    'workers-ai/@cf/meta/llama-3.2-1b-instruct',
    'workers-ai/@cf/qwen/qwen2.5-coder-0.5b-instruct',
    'workers-ai/@cf/google/gemma-3-270m-it',
    'workers-ai/@cf/meta/llama-3.2-3b-instruct',
    'workers-ai/@cf/meta/llama-3.1-8b-instruct',
    'workers-ai/@cf/qwen/qwen3-30b-a3b-fp8',
    'workers-ai/@cf/openai/gpt-oss-120b',
    'workers-ai/@cf/baai/bge-m3',
    'workers-ai/@cf/google/embeddinggemma-300m',
    'workers-ai/@cf/baai/bge-reranker-base',
    'workers-ai/@cf/openai/whisper-large-v3-turbo',
    'workers-ai/@cf/deepgram/aura-2-en',
    'workers-ai/@cf/deepgram/nova-3',
    'workers-ai/@cf/myshell-ai/melotts',
    'workers-ai/@cf/black-forest-labs/flux-1-schnell',
    'workers-ai/@cf/stabilityai/stable-diffusion-xl-base-1.0',
    'workers-ai/@cf/meta/llama-guard-3-8b',
    'workers-ai/@cf/huggingface/distilbert-sst-2-int8',
    'workers-ai/@cf/meta/m2m100-1.2b',
    'openai/gpt-5.5',
    'anthropic/claude-opus-5.5',
    'google-ai-studio/gemini-3.5-flash',
    'mistral/mistral-large-latest',
  ].map((id) => ({ id, object: 'model', owned_by: id.split('/')[0], cost_in: 0, cost_out: 0 })),
}

const ids = (models: readonly ModelInfo[]) => models.map((m) => m.id)

describe('the size an id names', () => {
  test('billions and millions, the largest standing on its own', () => {
    assert.equal(parameterSizeOf('gemma-3-1b-it'), 1)
    assert.equal(parameterSizeOf('qwen2.5:0.5b'), 0.5)
    assert.equal(parameterSizeOf('qwen2.5-1.5b-instruct'), 1.5)
    assert.equal(parameterSizeOf('workers-ai/@cf/google/gemma-3-270m-it'), 0.27)
    assert.equal(parameterSizeOf('llama-3.2-3b-instruct'), 3)
    assert.equal(parameterSizeOf('qwen3-30b-a3b'), 30)
    assert.equal(parameterSizeOf('gpt-oss-20b'), 20)
  })

  test('no size, or one that is not the model (effective, active, per expert): none', () => {
    for (const id of ['gpt-5.5', 'claude-opus-5.5', 'gemma-3n-e2b-it', 'mixtral-8x7b', 'llama3.1'])
      assert.equal(parameterSizeOf(id), undefined, id)
  })
})

describe('the chat lists of the gateway (a listing that says nothing of what its models do)', () => {
  const models = parseLocalModels(GATEWAY, {})

  test('only the models that can run the agent', () => {
    assert.deepEqual(ids(agentModels('local:cf', models)), [
      'workers-ai/@cf/meta/llama-3.2-3b-instruct',
      'workers-ai/@cf/meta/llama-3.1-8b-instruct',
      'workers-ai/@cf/qwen/qwen3-30b-a3b-fp8',
      'workers-ai/@cf/openai/gpt-oss-120b',
      'openai/gpt-5.5',
      'anthropic/claude-opus-5.5',
      'google-ai-studio/gemini-3.5-flash',
      'mistral/mistral-large-latest',
    ])
    // The tiers pick from the same list.
    assert.deepEqual(ids(eligibleModels('local:cf', models)), ids(agentModels('local:cf', models)))
  })

  test('the small ones under "Show all models", with why; the rest never in a chat list', () => {
    const why = Object.fromEntries(
      hiddenModels('local:cf', models).map(({ model, reason }) => [
        model.id.split('/').pop(),
        reason,
      ]),
    )
    assert.deepEqual(why, {
      'gemma-3-1b-it': 'too-small',
      'llama-3.2-1b-instruct': 'too-small',
      'qwen2.5-coder-0.5b-instruct': 'too-small',
      'gemma-3-270m-it': 'too-small',
    })
    for (const id of [
      'bge-m3',
      'embeddinggemma-300m',
      'bge-reranker-base',
      'whisper-large-v3-turbo',
      'aura-2-en',
      'nova-3',
      'melotts',
      'llama-guard-3-8b',
      'distilbert-sst-2-int8',
      'm2m100-1.2b',
    ])
      assert.equal(
        unfitReason(
          'local:cf',
          models.find((m) => m.id.endsWith(`/${id}`))!,
        ),
        'not-chat',
        id,
      )
  })

  test('a model the person chose stays, with its reason; the rest only with "Show all"', () => {
    const gemma = 'workers-ai/@cf/google/gemma-3-1b-it'
    const kept = chatList('local:cf', models, { showAll: false, keep: [gemma] })
    assert.deepEqual(
      kept.find((l) => l.model.id === gemma),
      { model: models.find((m) => m.id === gemma), reason: 'too-small' },
    )
    assert.equal(kept.length, 9)
    assert.equal(chatList('local:cf', models, { showAll: true }).length, 8 + 4)
    // And the role keeps it: never swapped for another without a word.
    const listings = [{ provider: 'local:cf' as const, models }]
    const roles = resolveRoles({
      operator: 'local:cf',
      connected: ['local:cf'],
      listings,
      across: false,
      choices: { smart: { provider: 'local:cf', id: gemma } },
    })
    assert.equal(roles.picks?.smart.model.id, gemma)
    assert.deepEqual(roles.fallbacks, [])
  })
})

describe('what a listing says of its models wins', () => {
  test('OpenRouter: the floor on its tool-calling chat models, none hidden on a guess', () => {
    const models = parseOpenRouterModels(fixture('openrouter-models.json'))
    for (const m of models) {
      const reason = unfitReason('openrouter', m)
      const size = parameterSizeOf(m.id)
      if (size !== undefined && size < AGENT_FLOOR_B) assert.equal(reason, 'too-small', m.id)
      else if (m.tools) assert.equal(reason, undefined, m.id)
    }
    const tiny: ModelInfo = { id: 'meta-llama/llama-3.2-1b-instruct', label: 'x', tools: true }
    assert.equal(unfitReason('openrouter', tiny), 'too-small')
  })

  test('an OpenRouter-style server listing: no tools, or no text out', () => {
    const models = parseLocalModels(
      {
        data: [
          { id: 'big-chat', supported_parameters: ['tools', 'temperature'] },
          { id: 'old-completion', supported_parameters: ['temperature', 'max_tokens'] },
          { id: 'paint', architecture: { output_modalities: ['image'] } },
          { id: 'vectors', type: 'embeddings' },
          { id: 'plain' },
        ],
      },
      {},
    )
    assert.deepEqual(
      models.map((m) => [m.id, unfitReason('local:x', m) ?? 'ok']),
      [
        ['big-chat', 'ok'],
        ['old-completion', 'no-tools'],
        ['paint', 'not-chat'],
        ['vectors', 'not-chat'],
        ['plain', 'ok'],
      ],
    )
  })

  test('"Chat on this device" is not filtered: the person downloaded each model', () => {
    const m: ModelInfo = { id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', label: 'Qwen', tools: false }
    assert.equal(unfitReason('webllm', m), undefined)
  })

  test('pictures, speech and embeddings stay in their own lists, never a chat choice', () => {
    const models: ModelInfo[] = [
      { id: 'img', label: 'img', tools: false, image: true },
      { id: 'voice', label: 'voice', tools: false, speech: true },
      { id: 'vec', label: 'vec', tools: false, embedding: true },
    ]
    assert.deepEqual(chatList('local:x', models, { showAll: true }), [])
  })
})
