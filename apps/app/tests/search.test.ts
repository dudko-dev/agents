import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  SEARCH_GOOGLE_DEFAULT_MODEL,
  createWebSearchTool,
  type IUsage,
  type ISearchToolResult,
} from '@dudko.dev/agent-web'
import { helperConfig } from '../src/agent/helpers.ts'
import { NO_WEB_LINE, SYSTEM_INSTRUCTION, systemInstruction } from '../src/agent/instructions.ts'
import { CONSENT_RULES } from '../src/agent/consent.ts'
import {
  searchConfig,
  searchCredentials,
  searchEngine,
  searchFailureMessage,
  type SearchChoice,
  type SearchFailure,
} from '../src/agent/search.ts'
import { distinctSearchFailures } from '../src/agent/use-unavailable.ts'
import {
  canSearch,
  pickSearchModel,
  resolveSearchProvider,
  searchFailureOf,
  searchModels,
} from '../src/models/search.ts'
import { GOOGLE_SEARCH_DEFAULT } from '../src/providers/google.ts'
import { parseAnthropicModels } from '../src/providers/list/anthropic.ts'
import { parseDeepSeekModels } from '../src/providers/list/deepseek.ts'
import { parseGatewayModels } from '../src/providers/list/cloudflare-gateway.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import { parseKimiModels } from '../src/providers/list/kimi.ts'
import { parseLocalModels } from '../src/providers/list/local.ts'
import { parseOpenAIModels } from '../src/providers/list/openai.ts'
import { parseOpenRouterModels } from '../src/providers/list/openrouter.ts'
import { parseQwenModels } from '../src/providers/list/qwen.ts'
import { PROVIDERS, PROVIDER_ORDER as KINDS } from '../src/providers/registry.ts'
import type { ProviderId as Id } from '../src/providers/types.ts'

/** The picker's order, the person's server as one of them (`local:main`). */
const PROVIDER_ORDER = KINDS.map((k) => (k === 'local' ? 'local:main' : k)) as Id[]
import { citedSentence, searchPrompt } from '../src/providers/search/common.ts'
import type { SearchApi } from '../src/providers/search/types.ts'
import { deviceModels } from '../src/device-chat/catalogue.ts'
import { DEVICE_DOWNLOADED, DEVICE_WINDOWS } from './helpers/device-chat.ts'
import type { Credential, ModelInfo, ProviderId } from '../src/providers/types.ts'
import { DEFAULT_SETTINGS, parseSettings } from '../src/state/settings.ts'
import { visibleTabs } from '../src/ui/settings/tabs.ts'

/**
 * Web search (Settings: Web search): which providers search and with which model, each engine's
 * request and its parser on recorded-shape fixtures (`tests/fixtures/search/`, fields only - no
 * key, no real call), the engine's run with a fake fetch (the key of ITS provider, in a header, to
 * its host; a failure said and thrown without the key), the core's Google provider through the
 * app's credential store, the guards: off = no tool, DeepSeek offered nothing, helpers without
 * search, no consent rule.
 */

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const LISTINGS: Record<ProviderId, ModelInfo[]> = {
  google: parseGoogleModels(fixture('google-models.json')),
  anthropic: fixture('anthropic-models.json').pages.flatMap((p: unknown) =>
    parseAnthropicModels(p),
  ),
  openai: parseOpenAIModels(fixture('openai-models.json')),
  openrouter: parseOpenRouterModels(fixture('openrouter-models.json')),
  deepseek: parseDeepSeekModels(fixture('deepseek-models.json')),
  qwen: parseQwenModels(fixture('qwen-models.json')),
  kimi: parseKimiModels(fixture('kimi-models.json')),
  'cloudflare-gateway': parseGatewayModels(fixture('gateway-models.json')),
  'local:main': parseLocalModels(fixture('local-models.json').ollama),
  webllm: deviceModels(DEVICE_DOWNLOADED, DEVICE_WINDOWS),
}

/** Made-up keys, one per provider: a leak shows as the wrong one in the wrong place. */
const KEYS: Record<ProviderId, string> = {
  google: 'AIza-search-test-google',
  anthropic: 'sk-ant-search-test',
  openai: 'sk-openai-search-test',
  openrouter: 'sk-or-search-test',
  deepseek: 'sk-deepseek-search-test',
  qwen: 'sk-qwen-search-test',
  kimi: 'sk-kimi-search-test',
  'cloudflare-gateway': 'cf-gateway-search-test',
  'local:main': 'sk-local-search-test',
  webllm: 'no-key-on-this-device',
}
const credentialOf = (provider: ProviderId): Credential => ({
  apiKey: KEYS[provider],
  ...(provider === 'qwen' || provider === 'kimi' ? { region: 'intl' } : {}),
})

const apiOf = async (provider: ProviderId): Promise<SearchApi> => {
  const api = await PROVIDERS[provider].search?.api?.()
  assert.ok(api, `${provider} has an engine`)
  return api
}

const call = (provider: ProviderId, model: string, extra: Partial<{ freshness: 'week' }> = {}) => ({
  query: 'node.js latest lts release',
  maxResults: 5,
  model,
  credential: credentialOf(provider),
  ...extra,
})

describe('who searches', () => {
  test('Google, Anthropic, OpenAI, OpenRouter, Kimi and Qwen search; DeepSeek has no web search and is never offered', () => {
    assert.deepEqual(PROVIDER_ORDER.filter(canSearch), [
      'google',
      'anthropic',
      'openai',
      'openrouter',
      'qwen',
      'kimi',
    ])
    assert.equal(canSearch('deepseek'), false)
    assert.equal(PROVIDERS.deepseek.search, undefined)
    assert.equal(PROVIDERS.deepseek.capabilities.searchGrounding, undefined)
    assert.deepEqual(searchModels('deepseek', LISTINGS.deepseek), [])
    assert.equal(pickSearchModel('deepseek', LISTINGS.deepseek), undefined)
    // The capability and the factory go together.
    for (const id of PROVIDER_ORDER)
      assert.equal(PROVIDERS[id].capabilities.searchGrounding === true, !!PROVIDERS[id].search, id)
    // Google searches through the core's own provider: no engine of the app's.
    assert.equal(PROVIDERS.google.search?.api, undefined)
  })

  test("the default model of each: the cheapest that searches, from the provider's own listing", () => {
    const pick = (p: ProviderId) => pickSearchModel(p, LISTINGS[p])?.model.id
    // The core's measured default (it grounded on older accounts; newer ones answer 404).
    assert.equal(GOOGLE_SEARCH_DEFAULT, SEARCH_GOOGLE_DEFAULT_MODEL)
    assert.equal(pick('google'), 'gemini-2.5-flash-lite')
    assert.equal(pick('anthropic'), 'claude-haiku-4-5-20251001')
    assert.equal(pick('openai'), 'gpt-5.5-mini')
    assert.equal(pick('kimi'), 'kimi-k3.1-pro')
    assert.equal(pick('qwen'), 'qwen3.8-flash')
    const openrouter = pickSearchModel('openrouter', LISTINGS.openrouter)!.model
    const priced = LISTINGS.openrouter.filter(
      (m) => m.tools && m.price && m.price.input + m.price.output > 0,
    )
    const cheapest = Math.min(...priced.map((m) => m.price!.input + m.price!.output))
    assert.equal(openrouter.price!.input + openrouter.price!.output, cheapest)
    // Without its default the next one: Flash-Lite before Flash, a release before a preview.
    const noDefault = LISTINGS.google.filter((m) => m.id !== GOOGLE_SEARCH_DEFAULT)
    assert.equal(pickSearchModel('google', noDefault)?.model.id, 'gemini-3.5-flash-lite')
  })

  test('which models can search: what each provider documents, never an image, speech or embedding model', () => {
    const can = (p: ProviderId) => searchModels(p, LISTINGS[p]).map((m) => m.id)
    for (const id of can('google')) assert.match(id, /^gemini-/)
    for (const no of ['image', 'tts', 'embedding', 'live', 'omni', 'customtools', 'robotics'])
      assert.ok(!can('google').some((id) => id.includes(no)), no)
    assert.ok(!can('anthropic').includes('claude-3-5-haiku-20241022'), 'before 4.5: no search tool')
    assert.ok(!can('anthropic').includes('claude-opus-4-1-20250805'))
    assert.ok(can('anthropic').includes('claude-opus-5-5'))
    for (const no of [
      'gpt-5-nano',
      'gpt-5.5-pro',
      'gpt-4o-search-preview',
      'gpt-image-1',
      'gpt-5-codex',
    ])
      assert.ok(!can('openai').includes(no), no)
    assert.ok(can('openai').includes('gpt-4.1-mini'))
    assert.deepEqual(can('kimi').sort(), ['kimi-k3', 'kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed'])
    for (const id of can('qwen')) assert.match(id, /^qwen(4|3\.[5-9])?-(max|plus|flash)$/)
    assert.ok(!can('qwen').includes('qwen3.8-omni-flash'))
  })

  test("the person's model while the listing has it; one it cannot search with, or gone, is the app's pick", () => {
    assert.deepEqual(pickSearchModel('google', LISTINGS.google, 'gemini-3.1-flash-lite'), {
      model: LISTINGS.google.find((m) => m.id === 'gemini-3.1-flash-lite'),
      chosen: true,
    })
    for (const override of ['gemini-3.1-flash-image', 'gemini-9-gone'])
      assert.equal(pickSearchModel('google', LISTINGS.google, override)?.chosen, false, override)
  })

  test('the provider: none while off; the choice while it can; else the chat provider; else the first that can', () => {
    const resolve = (input: Partial<Parameters<typeof resolveSearchProvider>[0]>) =>
      resolveSearchProvider({
        enabled: true,
        chosen: undefined,
        operator: undefined,
        connected: [],
        ...input,
      })
    assert.equal(resolve({ enabled: false, connected: ['google'], operator: 'google' }), undefined)
    assert.equal(resolve({ connected: ['google', 'anthropic'], chosen: 'anthropic' }), 'anthropic')
    assert.equal(
      resolve({ connected: ['google', 'anthropic'], operator: 'anthropic' }),
      'anthropic',
    )
    assert.equal(resolve({ connected: ['deepseek', 'kimi'], operator: 'deepseek' }), 'kimi')
    // A choice that is not connected, or cannot search, does not stand.
    assert.equal(resolve({ connected: ['google'], chosen: 'anthropic' }), 'google')
    assert.equal(resolve({ connected: ['deepseek'], chosen: 'deepseek' }), undefined)
    assert.equal(resolve({ connected: ['deepseek'], operator: 'deepseek' }), undefined)
  })

  test('Settings: the Web search tab only when a connected provider can search', () => {
    assert.ok(!visibleTabs([]).includes('search'))
    assert.ok(!visibleTabs(['deepseek']).includes('search'))
    assert.deepEqual(visibleTabs(['deepseek', 'google']), [
      'providers',
      'models',
      'images',
      'search',
      'voice',
      'tools',
      'memory',
      'skills',
      'mcp',
      'app',
    ])
  })
})

describe('settings', () => {
  test('"Search the web" is off by default and off for anything but true; the model is { provider, id }', () => {
    assert.equal(DEFAULT_SETTINGS.webSearch, false)
    assert.equal(parseSettings(null).webSearch, false)
    assert.equal(parseSettings('{"v":4}').webSearch, false)
    for (const bad of ['"yes"', '1', 'null', '{}']) {
      assert.equal(parseSettings(`{"v":4,"webSearch":${bad}}`).webSearch, false, bad)
    }
    assert.equal(parseSettings('{"v":4,"webSearch":true}').webSearch, true)
    assert.deepEqual(
      parseSettings('{"v":4,"searchModel":{"provider":"google","id":"gemini-3.1-flash-lite"}}')
        .searchModel,
      { provider: 'google', id: 'gemini-3.1-flash-lite' },
    )
    for (const bad of ['{"provider":"cloudflare","id":"x"}', '"gemini"', '{"provider":"google"}'])
      assert.equal(parseSettings(`{"v":4,"searchModel":${bad}}`).searchModel, undefined, bad)
    assert.equal(parseSettings('{"v":4,"roles":{"search":"anthropic"}}').roles.search, 'anthropic')
  })
})

describe('the requests: the query and nothing else, the key in a header, to its own host', () => {
  const sent = async (provider: ProviderId, model: string) => {
    const http = (await apiOf(provider)).request(call(provider, model))
    return { http, body: JSON.parse(http.body) as Record<string, unknown> }
  }
  const keyOnlyInHeaders = (
    provider: ProviderId,
    http: { url: string; headers: Record<string, string>; body: string },
  ) => {
    assert.ok(!http.url.includes(KEYS[provider]), 'not in the URL')
    assert.ok(!http.body.includes(KEYS[provider]), 'not in the body')
    assert.ok(Object.values(http.headers).some((v) => v.includes(KEYS[provider])))
    for (const other of PROVIDER_ORDER.filter((p) => p !== provider))
      assert.ok(!JSON.stringify(http).includes(KEYS[other]), `${other}'s key`)
  }

  test('Anthropic: the Messages API, the basic web search tool, one search, the browser opt-in', async () => {
    const { http, body } = await sent('anthropic', 'claude-haiku-4-5-20251001')
    assert.equal(http.url, 'https://api.anthropic.com/v1/messages')
    assert.equal(http.headers['x-api-key'], KEYS.anthropic)
    assert.equal(http.headers['anthropic-dangerous-direct-browser-access'], 'true')
    assert.equal(http.headers['anthropic-version'], '2023-06-01')
    assert.deepEqual(body.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 1 }])
    assert.deepEqual(body.messages, [{ role: 'user', content: 'node.js latest lts release' }])
    assert.match(String(body.system), /web search front end/)
    assert.equal(body.max_tokens, 1024)
    keyOnlyInHeaders('anthropic', http)
  })

  test('OpenAI: the Responses API, the search forced, a short reasoning, nothing stored', async () => {
    const { http, body } = await sent('openai', 'gpt-5.5-mini')
    assert.equal(http.url, 'https://api.openai.com/v1/responses')
    assert.equal(http.headers.authorization, `Bearer ${KEYS.openai}`)
    assert.deepEqual(body.tools, [{ type: 'web_search' }])
    assert.deepEqual(body.include, ['web_search_call.action.sources'])
    assert.equal(body.input, 'node.js latest lts release')
    assert.equal(body.tool_choice, 'required')
    assert.equal(body.store, false)
    assert.deepEqual(body.reasoning, { effort: 'low' })
    assert.equal(body.max_output_tokens, 1024)
    keyOnlyInHeaders('openai', http)
    // A model without reasoning is not sent an effort.
    const plain = JSON.parse((await apiOf('openai')).request(call('openai', 'gpt-4.1-mini')).body)
    assert.equal(plain.reasoning, undefined)
  })

  test("Kimi and Qwen: the Responses API at the region's own host", async () => {
    const kimi = await apiOf('kimi')
    assert.equal(
      kimi.request(call('kimi', 'kimi-k3.1-pro')).url,
      'https://api.moonshot.ai/v1/responses',
    )
    assert.equal(
      kimi.request({ ...call('kimi', 'kimi-k3'), credential: { apiKey: KEYS.kimi, region: 'cn' } })
        .url,
      'https://api.moonshot.cn/v1/responses',
    )
    const kimiBody = JSON.parse(kimi.request(call('kimi', 'kimi-k3.1-pro')).body)
    assert.deepEqual(kimiBody.reasoning, { effort: 'low' })
    assert.equal(kimiBody.tool_choice, undefined, 'Kimi takes only auto')
    keyOnlyInHeaders('kimi', kimi.request(call('kimi', 'kimi-k3.1-pro')))
    const qwen = await apiOf('qwen')
    assert.equal(
      qwen.request(call('qwen', 'qwen3.8-flash')).url,
      'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/responses',
    )
    assert.equal(
      qwen.request({
        ...call('qwen', 'qwen-flash'),
        credential: { apiKey: KEYS.qwen, region: 'cn' },
      }).url,
      'https://dashscope.aliyuncs.com/compatible-mode/v1/responses',
    )
    keyOnlyInHeaders('qwen', qwen.request(call('qwen', 'qwen3.8-flash')))
    // A region that is not one of the provider's never becomes a host.
    assert.throws(() =>
      qwen.request({ ...call('qwen', 'qwen3.8-flash'), credential: { apiKey: 'k', region: 'us' } }),
    )
  })

  test('OpenRouter: a chat completion with the web plugin on Exa, as many results as asked', async () => {
    const { http, body } = await sent('openrouter', 'google/gemini-3.5-flash-lite')
    assert.equal(http.url, 'https://openrouter.ai/api/v1/chat/completions')
    assert.deepEqual(body.plugins, [{ id: 'web', engine: 'exa', max_results: 5 }])
    assert.deepEqual(
      (body.messages as { role: string }[]).map((m) => m.role),
      ['system', 'user'],
    )
    keyOnlyInHeaders('openrouter', http)
  })

  test('freshness: one fixed sentence after the query (no search tool here has a time filter)', () => {
    assert.equal(searchPrompt({ query: 'q' }), 'q')
    assert.equal(
      searchPrompt({ query: 'q', freshness: 'week' }),
      'q\n\n(Only sources from the last week.)',
    )
  })
})

describe('the answers, parsed (recorded shapes)', () => {
  test('Anthropic: every result of the search, the quotes the model cited as snippets, the page age, the tokens', async () => {
    const out = (await apiOf('anthropic')).parse(fixture('search/anthropic.json'))
    assert.deepEqual(out.results, [
      {
        title: 'Node.js Releases',
        url: 'https://nodejs.example.org/en/about/releases',
        snippet: 'Node.js 26 (codename Krypton) entered Active LTS on 28 October 2026.',
        date: 'November 20, 2026',
      },
      {
        title: 'Node.js 26 enters LTS',
        url: 'https://news.example.com/node-26-lts',
        snippet: 'The Node.js project moved version 26 to long-term support this week.',
        date: 'October 28, 2026',
      },
      {
        title: 'Upgrading Node',
        url: 'https://blog.example.net/upgrading-node',
        snippet: '',
        date: null,
      },
    ])
    assert.deepEqual(out.usage, { inputTokens: 6039, outputTokens: 131, reasoningTokens: 0 })
    assert.match(String(out.summary), /Node\.js 26 is the active LTS line/)
    assert.equal(out.failure, undefined)
    // Nothing of the encrypted content comes along.
    assert.ok(!JSON.stringify(out).includes('EqgfCioI'))
  })

  test('Anthropic: an error inside a 200 is a failure (a rate limit is a quota); with results it is not', async () => {
    const api = await apiOf('anthropic')
    const error = (code: string) => ({
      content: [
        {
          type: 'web_search_tool_result',
          content: { type: 'web_search_tool_result_error', error_code: code },
        },
      ],
      usage: { input_tokens: 10, output_tokens: 2 },
    })
    assert.equal(api.parse(error('too_many_requests')).failure, 'quota')
    assert.equal(api.parse(error('unavailable')).failure, 'failed')
    assert.equal(api.parse(error('anything-new')).failure, 'failed')
    const mixed = fixture('search/anthropic.json')
    mixed.content.push(error('max_uses_exceeded').content[0])
    assert.equal(api.parse(mixed).failure, undefined)
  })

  test('OpenAI: what the answer cites first, each with the sentence that cites it; then the other consulted pages', async () => {
    const out = (await apiOf('openai')).parse(fixture('search/openai.json'))
    assert.deepEqual(out.results, [
      {
        title: 'Node.js Releases',
        url: 'https://nodejs.example.org/en/about/releases?utm_source=openai',
        snippet: 'Node.js 26 is the active LTS line',
      },
      {
        title: 'Node.js 26 enters LTS',
        url: 'https://news.example.com/node-26-lts?utm_source=openai',
        snippet: 'It entered LTS on 28 October 2026',
      },
      { title: undefined, url: 'https://blog.example.net/upgrading-node', snippet: '' },
    ])
    assert.deepEqual(out.usage, { inputTokens: 8211, outputTokens: 240, reasoningTokens: 128 })
  })

  test('Kimi and Qwen: the sources the search hit, the answer as the summary (no citations to cut snippets from)', async () => {
    const kimi = (await apiOf('kimi')).parse(fixture('search/kimi.json'))
    assert.deepEqual(
      kimi.results.map((r) => (r as { url: string }).url),
      ['https://nodejs.example.org/en/about/releases', 'https://news.example.com/node-26-lts'],
    )
    assert.equal((kimi.results[0] as { title: string }).title, 'Node.js Releases')
    assert.match(String(kimi.summary), /entered LTS/)
    assert.deepEqual(kimi.usage, { inputTokens: 3120, outputTokens: 96, reasoningTokens: 40 })
    const qwen = (await apiOf('qwen')).parse(fixture('search/qwen.json'))
    assert.equal(qwen.results.length, 2)
    assert.equal((qwen.results[0] as { title?: string }).title, undefined)
    assert.deepEqual(qwen.usage, { inputTokens: 2410, outputTokens: 57, reasoningTokens: 0 })
  })

  test("OpenRouter: the page's excerpt where it has one, else the sentence that cites it", async () => {
    const out = (await apiOf('openrouter')).parse(fixture('search/openrouter.json'))
    assert.deepEqual(out.results, [
      {
        title: 'Node.js Releases',
        url: 'https://nodejs.example.org/en/about/releases',
        snippet: 'Node.js 26 (codename Krypton) entered Active LTS on 28 October 2026.',
      },
      {
        title: 'Upgrading Node',
        url: 'https://blog.example.net/upgrading-node',
        snippet: 'Version 24 is in maintenance',
      },
    ])
    assert.deepEqual(out.usage, { inputTokens: 1830, outputTokens: 62, reasoningTokens: 0 })
  })

  test('an answer of the wrong shape is no results, not a crash', async () => {
    for (const provider of ['anthropic', 'openai', 'kimi', 'qwen', 'openrouter'] as const) {
      const api = await apiOf(provider)
      for (const junk of [
        null,
        'text',
        7,
        [],
        {},
        { output: 'x' },
        { content: [null, 5] },
        { choices: [{}] },
      ]) {
        const out = api.parse(junk)
        assert.ok(Array.isArray(out.results), `${provider} ${JSON.stringify(junk)}`)
        assert.equal(out.usage, undefined)
      }
    }
  })

  test('citedSentence: back to the end of the sentence before, without the links in it', () => {
    const text = 'First fact ([a](https://a.example/)). Second fact, see [b](https://b.example/x). '
    assert.equal(citedSentence(text, text.indexOf('[a]')), 'First fact')
    assert.equal(citedSentence(text, text.indexOf('[b]')), 'Second fact, see')
    for (const bad of [0, -1, 1.5, '3', undefined]) assert.equal(citedSentence(text, bad), '')
    assert.ok(citedSentence('x'.repeat(2000), 1500).length <= 400)
  })
})

/** A fake `fetch`: every request recorded (URL, headers, body), answered by `answer`. */
const recorder = (answer: (url: string) => Response | Promise<Response>) => {
  const requests: {
    url: string
    headers: Record<string, string>
    body: string
    init: RequestInit
  }[] = []
  const fetch = async (input: string, init?: RequestInit) => {
    requests.push({
      url: input,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: String(init?.body ?? ''),
      init: init ?? {},
    })
    return answer(input)
  }
  return { fetch, requests }
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const choice = (provider: ProviderId, modelId: string): SearchChoice => ({
  provider,
  modelId,
  credentialVersion: 1,
})

describe('an engine at work: its own key, its own host, its spend, its failures', () => {
  test('one request to the provider, with its key only; every other key stays in the vault', async () => {
    const asked: ProviderId[] = []
    const failures: SearchFailure[] = []
    const { fetch, requests } = recorder(() => json(fixture('search/anthropic.json')))
    const engine = searchEngine(choice('anthropic', 'claude-haiku-4-5-20251001'), {
      credential: async (p) => {
        asked.push(p)
        return credentialOf(p)
      },
      fetch,
      report: (f) => failures.push(f),
    })
    const out = await engine('node.js latest lts release', { maxResults: 5 })
    assert.deepEqual(asked, ['anthropic'], "only the search provider's credential is decrypted")
    assert.equal(requests.length, 1)
    assert.equal(new URL(requests[0].url).host, 'api.anthropic.com')
    assert.equal(requests[0].headers['x-api-key'], KEYS.anthropic)
    for (const other of PROVIDER_ORDER.filter((p) => p !== 'anthropic'))
      assert.ok(!JSON.stringify(requests).includes(KEYS[other]), other)
    // Nothing of the user's rides along, and a redirect is never followed.
    assert.equal(requests[0].init.credentials, 'omit')
    assert.equal(requests[0].init.referrerPolicy, 'no-referrer')
    assert.notEqual(requests[0].init.redirect, 'follow')
    assert.equal(requests[0].init.method, 'POST')
    assert.ok(!Array.isArray(out))
    assert.equal(out.results.length, 3)
    assert.deepEqual(out.usage, {
      inputTokens: 6039,
      outputTokens: 131,
      reasoningTokens: 0,
      totalTokens: 6170,
    })
    assert.match(String(out.note), /Anthropic \(claude-haiku-4-5-20251001\)/)
    assert.deepEqual(failures, [])
    assert.ok(!JSON.stringify(out).includes(KEYS.anthropic))
  })

  test('a failed search is reported with what it means and thrown in words the model reads - never the key, never the body', async () => {
    const cases: [number, unknown, ProviderId, SearchFailure['kind']][] = [
      [
        429,
        { error: { type: 'rate_limit_error', message: `slow down ${KEYS.openai}` } },
        'openai',
        'quota',
      ],
      [401, { error: { type: 'authentication_error', message: 'bad key' } }, 'openai', 'refused'],
      [
        404,
        { error: { code: 'model_not_found', message: 'The model does not exist' } },
        'openai',
        'not-offered',
      ],
      [402, { error: { code: 402, message: 'Insufficient credits' } }, 'openrouter', 'no-balance'],
      [
        429,
        { error: { type: 'exceeded_current_quota_error', message: 'no balance' } },
        'kimi',
        'no-balance',
      ],
      [400, { error: { code: 'Arrearage', message: 'overdue' } }, 'qwen', 'no-balance'],
      [
        400,
        {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'Web search is not enabled for this organization',
          },
        },
        'anthropic',
        'disabled',
      ],
      [500, { error: { message: 'boom' } }, 'openai', 'failed'],
    ]
    for (const [status, body, provider, kind] of cases) {
      const failures: SearchFailure[] = []
      const { fetch } = recorder(() => json(body, status))
      const model = pickSearchModel(provider, LISTINGS[provider])!.model.id
      const engine = searchEngine(choice(provider, model), {
        credential: async (p) => credentialOf(p),
        fetch,
        report: (f) => failures.push(f),
      })
      const err = await engine('q', { maxResults: 3 }).then(
        () => assert.fail('it threw'),
        (e: Error) => e,
      )
      assert.deepEqual(failures, [{ provider, model, kind, status }], `${provider} ${status}`)
      assert.equal(err.message, searchFailureMessage(provider, model, kind, status))
      assert.ok(!err.message.includes(KEYS[provider]))
      assert.ok(!/slow down|bad key|boom|overdue/.test(err.message), 'not the provider text')
    }
  })

  test('no answer is "network"; a stopped run reports nothing; a 200 that failed inside is said too', async () => {
    const failures: SearchFailure[] = []
    const deps = (fetch: (u: string, i?: RequestInit) => Promise<Response>) => ({
      credential: async (p: ProviderId) => credentialOf(p),
      fetch,
      report: (f: SearchFailure) => failures.push(f),
    })
    const down = searchEngine(
      choice('kimi', 'kimi-k3.1-pro'),
      deps(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    await assert.rejects(down('q', { maxResults: 3 }), /there was no answer/)
    assert.deepEqual(
      failures.map((f) => f.kind),
      ['network'],
    )
    failures.length = 0
    const stop = new AbortController()
    stop.abort()
    const held = searchEngine(
      choice('kimi', 'kimi-k3.1-pro'),
      deps(async (_u, init) => {
        throw init?.signal?.reason ?? new DOMException('aborted', 'AbortError')
      }),
    )
    await assert.rejects(held('q', { maxResults: 3, signal: stop.signal }))
    assert.equal(failures.length, 0, 'a stop is not a failure')
    const inside = searchEngine(
      choice('anthropic', 'claude-haiku-4-5-20251001'),
      deps(async () =>
        json({
          content: [
            {
              type: 'web_search_tool_result',
              content: { type: 'web_search_tool_result_error', error_code: 'too_many_requests' },
            },
          ],
        }),
      ),
    )
    await assert.rejects(inside('q', { maxResults: 3 }), /quota/)
    assert.deepEqual(
      failures.map((f) => f.kind),
      ['quota'],
    )
  })

  test('without a key nothing is sent', async () => {
    const failures: SearchFailure[] = []
    const { fetch, requests } = recorder(() => json({}))
    const engine = searchEngine(choice('openai', 'gpt-5.5-mini'), {
      credential: async () => undefined,
      fetch,
      report: (f) => failures.push(f),
    })
    await assert.rejects(engine('q', { maxResults: 3 }))
    assert.equal(requests.length, 0)
    assert.deepEqual(
      failures.map((f) => f.kind),
      ['refused'],
    )
  })

  test('through the core: the results cleaned, the note, the summary, and the tokens charged as phase search', async () => {
    const { fetch } = recorder(() => json(fixture('search/kimi.json')))
    const config = searchConfig(choice('kimi', 'kimi-k3.1-pro'), {
      credential: async (p) => credentialOf(p),
      fetch,
      report: () => {},
    })!
    assert.equal(typeof config.search.engine, 'function')
    assert.equal(config.credentials, undefined, 'an engine reads its key itself')
    const tool = createWebSearchTool({ search: config.search }) as unknown as {
      execute: (input: unknown, options: unknown) => Promise<ISearchToolResult>
    }
    const charged: { usage: IUsage; phase?: string }[] = []
    const out = await tool.execute(
      { query: 'node.js latest lts release' },
      {
        toolCallId: 't1',
        messages: [],
        agentRun: {
          emit: () => {},
          addUsage: (usage: IUsage, phase?: string) => charged.push({ usage, phase }),
        },
      },
    )
    assert.equal(out.untrusted, true)
    assert.equal(out.results.length, 2)
    assert.match(String(out.note), /^Web search by Kimi \(kimi-k3\.1-pro\)/)
    assert.match(String(out.summary), /entered LTS/, 'no snippets: the answer is the summary')
    assert.deepEqual(charged, [
      {
        usage: { inputTokens: 3120, outputTokens: 96, totalTokens: 3216, reasoningTokens: 40 },
        phase: 'search',
      },
    ])
  })
})

describe("Google: the core's own provider, the app's key store, the failure said", () => {
  test('the config names the Google credential; the store gives that key and no other, and writes nothing', async () => {
    const asked: ProviderId[] = []
    const config = searchConfig(choice('google', 'gemini-2.5-flash-lite'), {
      credential: async (p) => {
        asked.push(p)
        return credentialOf(p)
      },
      fetch: async () => json({}),
      report: () => {},
    })!
    assert.equal(config.search.provider, 'google')
    assert.equal(config.search.credentialRef, 'app:google')
    assert.equal(config.search.model, 'gemini-2.5-flash-lite')
    assert.equal(config.search.engine, undefined)
    assert.ok(config.credentials)
    assert.equal(await config.credentials.getApiKey('app:google'), KEYS.google)
    assert.equal(await config.credentials.getApiKey('app:anthropic'), undefined)
    assert.deepEqual(asked, ['google'])
    await assert.rejects(config.credentials.setApiKey('app:google', 'x'))
    await assert.rejects(config.credentials.deleteApiKey('app:google'))
    const store = searchCredentials({ credential: async () => undefined })
    assert.equal(await store.getApiKey('app:google'), undefined)
  })

  test('a grounded search through the core: the key in its header to Gemini only; a 404 / 429 reported with the model', async () => {
    const grounded = {
      candidates: [
        {
          content: { parts: [{ text: 'Node.js 26 is the active LTS line.' }], role: 'model' },
          groundingMetadata: {
            groundingChunks: [
              {
                web: {
                  uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc',
                  title: 'nodejs.example.org',
                },
              },
            ],
            groundingSupports: [
              {
                segment: { text: 'Node.js 26 is the active LTS line.' },
                groundingChunkIndices: [0],
              },
            ],
          },
        },
      ],
      usageMetadata: {
        promptTokenCount: 43,
        toolUsePromptTokenCount: 60,
        candidatesTokenCount: 30,
      },
    }
    let next: () => Response = () => json(grounded)
    const failures: SearchFailure[] = []
    const { fetch, requests } = recorder(() => next())
    const config = searchConfig(choice('google', 'gemini-2.5-flash-lite'), {
      credential: async (p) => credentialOf(p),
      fetch,
      report: (f) => failures.push(f),
    })!
    const tool = createWebSearchTool({
      search: config.search,
      credentials: config.credentials,
    }) as unknown as { execute: (input: unknown, options: unknown) => Promise<ISearchToolResult> }
    const charged: { usage: IUsage; phase?: string }[] = []
    const run = {
      toolCallId: 't1',
      messages: [],
      agentRun: {
        emit: () => {},
        addUsage: (usage: IUsage, phase?: string) => charged.push({ usage, phase }),
      },
    }
    const out = await tool.execute({ query: 'node.js latest lts release' }, run)
    assert.equal(out.results.length, 1)
    assert.equal(charged[0].phase, 'search')
    assert.equal(charged[0].usage.totalTokens, 133)
    assert.equal(requests.length, 1)
    assert.equal(
      requests[0].url,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent',
    )
    assert.equal(requests[0].headers['x-goog-api-key'], KEYS.google)
    for (const other of PROVIDER_ORDER.filter((p) => p !== 'google'))
      assert.ok(!JSON.stringify(requests).includes(KEYS[other]), other)
    assert.deepEqual(failures, [])
    // The measured 404 of a newer account, and a 429.
    next = () =>
      json(
        {
          error: {
            code: 404,
            status: 'NOT_FOUND',
            message: 'This model models/gemini-2.5-flash-lite is no longer available to new users.',
          },
        },
        404,
      )
    await assert.rejects(tool.execute({ query: 'q' }, run), /HTTP 404 NOT_FOUND/)
    next = () =>
      json(
        {
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'You exceeded your current quota',
          },
        },
        429,
      )
    await assert.rejects(tool.execute({ query: 'q' }, run), /HTTP 429/)
    assert.deepEqual(failures, [
      { provider: 'google', model: 'gemini-2.5-flash-lite', kind: 'not-offered', status: 404 },
      { provider: 'google', model: 'gemini-2.5-flash-lite', kind: 'quota', status: 429 },
    ])
  })

  test('what a failure means: the status, the provider own reading, never "unavailable" for a plain rate limit', () => {
    const f = (provider: ProviderId, statusCode: number, body: unknown = {}) =>
      searchFailureOf(provider, { statusCode, body })
    assert.equal(searchFailureOf('google', undefined), 'network')
    assert.equal(f('google', 404, { error: { status: 'NOT_FOUND' } }), 'not-offered')
    assert.equal(f('google', 429, { error: { status: 'RESOURCE_EXHAUSTED' } }), 'quota')
    // A quota whose limit is zero: the key's plan has no use of the model at all.
    assert.equal(
      f('google', 429, {
        error: { status: 'RESOURCE_EXHAUSTED', details: [{ violations: [{ quotaValue: '0' }] }] },
      }),
      'not-offered',
    )
    assert.equal(
      f('google', 400, { error: { details: [{ reason: 'API_KEY_INVALID' }] } }),
      'refused',
    )
    assert.equal(f('anthropic', 403), 'refused')
    assert.equal(
      f('anthropic', 400, { error: { type: 'invalid_request_error', message: 'max_tokens' } }),
      'failed',
    )
  })
})

describe('the guards', () => {
  test('search off: no config, so the agent has no web_search at all', () => {
    assert.equal(
      searchConfig(undefined, {
        credential: async () => undefined,
        fetch: async () => json({}),
        report: () => {},
      }),
      undefined,
    )
    // A provider without a search, or a choice that names one, makes none either.
    assert.equal(
      searchConfig(choice('deepseek', 'deepseek-flash'), {
        credential: async () => undefined,
        fetch: async () => json({}),
        report: () => {},
      }),
      undefined,
    )
  })

  test('helpers (ask_model) never get search: their config has no search, no credentials, no tools of their own', () => {
    const cfg = helperConfig({} as never, 200_000) as unknown as Record<string, unknown>
    for (const field of ['search', 'credentials', 'egress'])
      assert.equal(cfg[field], undefined, field)
    assert.deepEqual(cfg.tools, {})
  })

  test('a search is read-only for the consent gate (the core default): no rule of the app names it', () => {
    assert.equal(Object.keys(CONSENT_RULES).includes('web_search'), false)
  })

  test("the instruction: unchanged without search; with it, one fixed sentence in the 'cannot browse' line's place", () => {
    assert.equal(systemInstruction('ask', undefined), SYSTEM_INSTRUCTION)
    assert.equal(systemInstruction('ask', undefined, false), SYSTEM_INSTRUCTION)
    assert.ok(SYSTEM_INSTRUCTION.includes(NO_WEB_LINE))
    const on = systemInstruction('ask', undefined, true)
    assert.ok(!on.includes(NO_WEB_LINE))
    assert.match(on, /web_search/)
    assert.match(on, /Markdown links/)
    assert.match(on, /cannot open the pages/)
    assert.equal(systemInstruction('ask', undefined, true), on, 'run-stable')
  })

  test('a run says each failed search once (provider, model, reason)', () => {
    const f = (kind: SearchFailure['kind']): SearchFailure => ({
      provider: 'google',
      model: 'gemini-2.5-flash-lite',
      kind,
      status: 429,
    })
    assert.deepEqual(
      distinctSearchFailures([f('quota'), f('quota'), f('network')]).map((x) => x.kind),
      ['quota', 'network'],
    )
  })
})
