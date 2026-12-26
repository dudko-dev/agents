import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { decisionBackends } from '../src/agent/decision-models.ts'
import { helperProfiles } from '../src/agent/helpers.ts'
import { checkSettings } from '../src/backup/read.ts'
import { restoreBackup, type RestoreChoice } from '../src/backup/restore.ts'
import { chatList } from '../src/models/fitness.ts'
import { imageModels, pickImageModel } from '../src/models/image.ts'
import {
  LONG_LISTING,
  choiceProblem,
  choiceRows,
  groupModels,
  groupOfId,
  handPicked,
  modelsInUse,
  needsChoice,
  selectionOf,
  switchedOn,
  withGroup,
  withModel,
  type InUseSettings,
  type ModelSelection,
} from '../src/models/in-use.ts'
import { acrossPicks, providerPicks, type ProviderListing } from '../src/models/rank.ts'
import { resolveRoles, singleRolePicks } from '../src/models/roles.ts'
import { eligibleModels, pickTiers } from '../src/models/tiers.ts'
import { voiceModels } from '../src/models/voice.ts'
import { parseLocalModels } from '../src/providers/list/local.ts'
import { parseServers, type ModelUse } from '../src/providers/servers.ts'
import type { ModelInfo, ProviderId } from '../src/providers/types.ts'
import { DEFAULT_SETTINGS, parseSettings, type AppSettings } from '../src/state/settings.ts'
import { gatewayModels } from '../e2e/gateway-models.ts'

/**
 * Which of a server's listed models the app may use (`models/in-use.ts`): kept in the server's
 * entry, applied where the listings come from, so everything that offers or picks a model sees
 * only what is in use.
 */

const GATEWAY: ProviderId = 'local:gw'
const listingOf = (ids: readonly string[], credential = {}): ModelInfo[] =>
  parseLocalModels({ object: 'list', data: ids.map((id) => ({ id })) }, credential)
const LISTED = listingOf(gatewayModels())
const SMALL = listingOf(['llama3.3:70b', 'qwen3:32b', 'gpt-oss:20b'])

const selected = (patch: Partial<ModelSelection> = {}): ModelSelection => ({
  use: 'selected',
  groups: [],
  models: [],
  except: [],
  ...patch,
})

const settingsWith = (use?: ModelUse, patch: Partial<AppSettings> = {}): InUseSettings => ({
  ...DEFAULT_SETTINGS,
  servers: [{ id: 'gw', name: 'Gateway', ...(use ? { models: use } : {}) }],
  ...patch,
})

const used = (
  use?: ModelUse,
  patch: Partial<AppSettings> = {},
  record: { imageModel?: string; overrides?: Record<string, string> } = {},
  listed: ModelInfo[] = LISTED,
): ModelInfo[] =>
  modelsInUse(settingsWith(use, patch), {
    provider: GATEWAY,
    listing: { models: listed },
    ...record,
  })

const ids = (models: readonly ModelInfo[]) => models.map((m) => m.id)

describe('the choice as kept', () => {
  test('a server keeps its choice; an entry from before it has none', () => {
    const parsed = parseServers([
      { id: 'a', name: 'Old' },
      { id: 'b', name: 'All', models: { use: 'all', groups: ['x'] } },
      {
        id: 'c',
        name: 'Some',
        models: {
          use: 'selected',
          groups: ['openai', '', 'openai', 7],
          models: ['x/y', '', null, 'x'.repeat(201)],
          except: ['openai/o1'],
        },
      },
      { id: 'd', name: 'Newer', models: { use: 'by-magic' } },
      { id: 'e', name: 'Broken', models: ['openai'] },
    ])
    assert.deepEqual(parsed, [
      { id: 'a', name: 'Old' },
      { id: 'b', name: 'All', models: { use: 'all' } },
      {
        id: 'c',
        name: 'Some',
        models: {
          use: 'selected',
          groups: ['openai', ''],
          models: ['x/y'],
          except: ['openai/o1'],
        },
      },
      { id: 'd', name: 'Newer' },
      { id: 'e', name: 'Broken' },
    ])
  })

  test('settings and backups carry it; old ones read as nothing chosen', () => {
    const use = selected({ groups: ['openai'], models: ['together/model-1'] })
    const stored = { ...DEFAULT_SETTINGS, servers: [{ id: 'gw', name: 'G', models: use }] }
    assert.deepEqual(parseSettings(JSON.stringify(stored)).servers, stored.servers)
    const backup = checkSettings(JSON.parse(JSON.stringify(stored)))
    assert.ok(backup.ok)
    assert.deepEqual(backup.value.servers, stored.servers)
    const old = checkSettings({ v: 5, servers: [{ id: 'gw', name: 'G' }] })
    assert.ok(old.ok)
    assert.deepEqual(old.value.servers, [{ id: 'gw', name: 'G' }])
    // Before several servers: the one server, moved, with nothing chosen.
    assert.deepEqual(parseSettings(JSON.stringify({ v: 4, roles: { chat: 'local' } })).servers, [])
  })

  test('a restore keeps the choice of a server here, and fills in one it has none of', async () => {
    const mine = selected({ groups: ['anthropic'] })
    const theirs = selected({ groups: ['openai'] })
    let here: AppSettings = {
      ...DEFAULT_SETTINGS,
      servers: [
        { id: 'kept', name: 'Mine', models: mine },
        { id: 'empty', name: 'No choice' },
      ],
    }
    const backup: AppSettings = {
      ...DEFAULT_SETTINGS,
      servers: [
        { id: 'kept', name: 'Theirs', models: theirs },
        { id: 'empty', name: 'Theirs', models: theirs },
        { id: 'new', name: 'Added', models: { use: 'all' } },
      ],
    }
    const choice = { settings: true } as RestoreChoice
    await restoreBackup(
      { settings: { ok: true, value: backup } } as Parameters<typeof restoreBackup>[0],
      choice,
      {
        settings: { read: () => here, write: (s: AppSettings) => void (here = s) },
      } as unknown as Parameters<typeof restoreBackup>[2],
    )
    assert.deepEqual(here.servers, [
      { id: 'kept', name: 'Mine', models: mine },
      { id: 'empty', name: 'No choice', models: theirs },
      { id: 'new', name: 'Added', models: { use: 'all' } },
    ])
  })
})

describe('what is in use', () => {
  test('groups are the text before the first slash; ids without one are a group of their own', () => {
    assert.equal(groupOfId('workers-ai/@cf/meta/x'), 'workers-ai')
    assert.equal(groupOfId('alibaba/alibaba/qwen'), 'alibaba')
    assert.equal(groupOfId('llama3.3:70b'), '')
    assert.equal(groupOfId('/models/llama.gguf'), '')
    const groups = groupModels(listingOf(['z/1', 'plain', 'a/1', 'a/2']))
    assert.deepEqual(
      groups.map((g) => [g.group, g.models.length]),
      [
        ['a', 2],
        ['z', 1],
        ['', 1],
      ],
    )
    assert.equal(groupModels(LISTED).length, 58)
    assert.equal(LISTED.length, 3700)
  })

  test('a short list is used whole until the person chooses', () => {
    assert.equal(used(undefined, {}, {}, SMALL), SMALL)
    const atLimit = listingOf(Array.from({ length: LONG_LISTING }, (_, i) => `m-${i}`))
    assert.equal(used(undefined, {}, {}, atLimit), atLimit)
    assert.equal(needsChoice(atLimit, undefined), false)
    const past = listingOf(Array.from({ length: LONG_LISTING + 1 }, (_, i) => `m-${i}`))
    assert.deepEqual(used(undefined, {}, {}, past), [])
    assert.equal(needsChoice(past, undefined), true)
    assert.equal(needsChoice(past, { use: 'all' }), false)
  })

  test('a long list with nothing chosen: only what the person picked by hand', () => {
    assert.deepEqual(used(), [])
    const pick = (id: string) => ({ provider: GATEWAY, id })
    const hand = used(undefined, {
      roleModels: { smart: pick('vendor-00/model-1') },
      chatModel: pick('vendor-01/model-2'),
      searchModel: pick('vendor-02/model-3'),
      transcriptionModel: pick('vendor-03/model-4'),
      speechModel: pick('vendor-04/model-5'),
      embeddingModel: pick('vendor-05/model-6'),
      decisionRole: { engine: 'provider', model: pick('vendor-06/model-7') },
      agentPrefs: { summariser: pick('vendor-07/model-8') },
      // Another provider's pick of the same id is not this server's.
      pinnedModels: [pick('vendor-09/model-1')],
    })
    assert.deepEqual(
      ids(hand).sort(),
      Array.from({ length: 8 }, (_, i) => `vendor-0${i}/model-${i + 1}`),
    )
    assert.deepEqual(
      used(undefined, { roleModels: { smart: { provider: 'google', id: 'vendor-00/model-1' } } }),
      [],
    )
    // The image model chosen in Settings, and before version 4 a role's choice (the record's).
    assert.deepEqual(ids(used(undefined, {}, { imageModel: 'openrouter/model-3' })), [
      'openrouter/model-3',
    ])
    assert.deepEqual(ids(used(undefined, {}, { overrides: { cheap: 'together/model-3' } })), [
      'together/model-3',
    ])
    assert.deepEqual(
      used(undefined, { roleModels: {} }, { overrides: { cheap: 'together/model-3' } }),
      [],
    )
  })

  test('the model named in the server form is a pick of the person, whatever is chosen', () => {
    const named = listingOf(gatewayModels(), {
      imageModel: 'flux-schnell',
      speechModel: 'together/model-1',
    })
    assert.deepEqual(ids(used(undefined, {}, {}, named)), ['together/model-1', 'flux-schnell'])
    assert.deepEqual(ids(used(selected(), {}, {}, named)), ['together/model-1', 'flux-schnell'])
  })

  test('all, groups, single models and the ones switched off in a group', () => {
    assert.equal(used({ use: 'all' }), LISTED)
    assert.deepEqual(used(selected()), [])
    const some = used(
      selected({
        groups: ['openai', 'anthropic'],
        models: ['together/model-7'],
        except: ['openai/gpt-5.6'],
      }),
    )
    assert.equal(some.length, 120 - 1 + 40 + 1)
    assert.ok(some.every((m) => /^(openai|anthropic|together)\//.test(m.id)))
    assert.ok(!ids(some).includes('openai/gpt-5.6'))
    // A choice is the choice: a pick made by hand that it switches off is off.
    assert.deepEqual(
      used(selected(), { chatModel: { provider: GATEWAY, id: 'together/model-7' } }),
      [],
    )
    // A cloud provider's listing is never filtered.
    const record = { provider: 'openrouter' as const, listing: { models: LISTED } }
    assert.equal(modelsInUse(settingsWith(selected()), record), LISTED)
  })

  test('the first change starts from what is on: everything, or the hand picks of a long list', () => {
    const hand = handPicked(
      settingsWith(undefined, { chatModel: { provider: GATEWAY, id: 'together/model-7' } }),
      { provider: GATEWAY },
    )
    const first = selectionOf(LISTED, undefined, hand)
    assert.deepEqual(first, selected({ models: ['together/model-7'] }))
    // Choosing groups keeps it.
    const chosen = withGroup(first, 'openai', true)
    assert.ok(switchedOn(chosen)('together/model-7'))
    assert.deepEqual(selectionOf(SMALL, undefined, new Set()), selected({ groups: [''] }))
    assert.equal(selectionOf(LISTED, { use: 'all' }, hand).groups.length, 58)
    assert.equal(selectionOf(LISTED, chosen, new Set()), chosen)
  })

  test('switching groups and models', () => {
    const listed = listingOf(['a/1', 'a/2', 'b/1', 'b/2'])
    let s = withModel(selected(), 'a/1', true, listed)
    assert.deepEqual(s, selected({ models: ['a/1'] }))
    s = withGroup(s, 'a', true)
    assert.deepEqual(s, selected({ groups: ['a'] }))
    s = withModel(s, 'a/2', false, listed)
    assert.deepEqual(s, selected({ groups: ['a'], except: ['a/2'] }))
    assert.deepEqual(withModel(s, 'a/2', true, listed), selected({ groups: ['a'] }))
    // Every one of its models off: the group is off (its new models do not come in).
    assert.deepEqual(withModel(s, 'a/1', false, listed), selected())
    assert.deepEqual(withGroup(s, 'a', false), selected())
    s = withModel(selected({ models: ['b/1'] }), 'b/1', false, listed)
    assert.deepEqual(s, selected())
  })

  test('a refreshed listing: a switched-on group takes its new models, a gone one drops out', () => {
    const use = selected({ groups: ['openai'], models: ['together/model-7'] })
    const next = listingOf([
      ...gatewayModels().filter((id) => id !== 'together/model-7' && id !== 'openai/gpt-5.6'),
      'openai/gpt-7',
    ])
    const after = ids(used(use, {}, {}, next))
    assert.ok(after.includes('openai/gpt-7'))
    assert.ok(!after.includes('openai/gpt-5.6'))
    assert.ok(!after.includes('together/model-7'))
    const chosen = { smart: { provider: GATEWAY, id: 'together/model-7' } }
    const roles = resolveRoles({
      operator: GATEWAY,
      connected: [GATEWAY],
      listings: [{ provider: GATEWAY, models: used(use, {}, {}, next) }],
      choices: chosen,
      across: false,
    })
    assert.deepEqual(roles.fallbacks, [{ tier: 'smart', choice: chosen.smart, why: 'gone' }])
    assert.ok(roles.picks?.smart.model.id.startsWith('openai/'))
  })
})

describe('everything that offers or picks a model takes only what is in use', () => {
  const extra = listingOf([
    ...gatewayModels(),
    'openai/gpt-image-2',
    'openai/tts-1',
    'other/dall-e-3',
    'other/kokoro',
    'other/model-logprobs',
  ])
  const use = selected({ groups: ['openai', 'anthropic'] })
  const models = used(use, {}, {}, extra)
  const inside = (id: string) => /^(openai|anthropic)\//.test(id)
  const listings: ProviderListing[] = [{ provider: GATEWAY, models }]

  test('Automatic: the three roles, alone and across providers', () => {
    const own = pickTiers(GATEWAY, models)!
    assert.ok([own.smart, own.medium, own.cheap].every((p) => inside(p.model.id)))
    for (const picks of [providerPicks(GATEWAY, models)!, acrossPicks(listings)!])
      assert.ok([picks.smart, picks.medium, picks.cheap].every((p) => inside(p.model.id)))
    const cloud: ProviderListing = {
      provider: 'deepseek',
      models: [{ id: 'deepseek-chat', label: 'DeepSeek', tools: true }],
    }
    const across = resolveRoles({
      operator: GATEWAY,
      connected: [GATEWAY, 'deepseek'],
      listings: [...listings, cloud],
      choices: {},
      across: true,
    })
    for (const tier of ['smart', 'medium', 'cheap'] as const) {
      const pick = across.picks![tier]
      assert.ok(pick.provider === 'deepseek' || inside(pick.model.id), pick.model.id)
    }
    // Nothing chosen of the long list: no role takes any of it.
    const none = resolveRoles({
      operator: GATEWAY,
      connected: [GATEWAY],
      listings: [{ provider: GATEWAY, models: used(undefined, {}, {}, extra) }],
      choices: {},
      across: false,
    })
    assert.equal(none.picks, undefined)
    assert.equal(pickTiers(GATEWAY, []), undefined)
  })

  test('a role picked by hand keeps working while nothing is chosen', () => {
    const smart = { provider: GATEWAY, id: 'together/model-7' }
    const kept = used(undefined, { roleModels: { smart } }, {}, extra)
    const roles = resolveRoles({
      operator: GATEWAY,
      connected: [GATEWAY],
      listings: [{ provider: GATEWAY, models: kept }],
      choices: { smart },
      across: false,
    })
    assert.equal(roles.picks?.smart.model.id, 'together/model-7')
    assert.deepEqual(roles.fallbacks, [])
    assert.equal(roles.picks?.medium.model.id, 'together/model-7')
  })

  test('the chat lists, one model, images, speech, decisions, summaries and helpers', () => {
    assert.ok(chatList(GATEWAY, models, { showAll: true }).every((m) => inside(m.model.id)))
    assert.ok(eligibleModels(GATEWAY, models).every((m) => inside(m.id)))
    assert.equal(
      singleRolePicks(listings, { provider: GATEWAY, id: 'together/model-7' }),
      undefined,
    )
    assert.deepEqual(ids(imageModels(GATEWAY, models)), ['openai/gpt-image-2'])
    assert.equal(pickImageModel(GATEWAY, models, 'other/dall-e-3')?.model.id, 'openai/gpt-image-2')
    assert.deepEqual(ids(voiceModels('speech', GATEWAY, models)), ['openai/tts-1'])
    const decisions = decisionBackends([GATEWAY], listings)
    assert.ok(decisions.length > 0)
    assert.ok(decisions.every((b) => inside(b.modelId!)))
    const cloud: ProviderListing = {
      provider: 'deepseek',
      models: [{ id: 'deepseek-chat', label: 'DeepSeek', tools: true }],
    }
    const helpers = helperProfiles([...listings, cloud], (p) => p)
    assert.ok(helpers.some((h) => h.provider === GATEWAY))
    for (const helper of helpers)
      assert.ok(helper.provider !== GATEWAY || inside(helper.model.id), helper.model.id)
  })
})

describe('what the person is told, and the choice screen', () => {
  test('a server waits for a choice, or for one that can chat', () => {
    assert.equal(choiceProblem(GATEWAY, LISTED, [], undefined), 'unchosen')
    assert.equal(choiceProblem(GATEWAY, SMALL, SMALL, undefined), undefined)
    assert.equal(choiceProblem(GATEWAY, LISTED, [], selected()), 'no-chat')
    assert.equal(choiceProblem(GATEWAY, SMALL, [], selected()), 'no-chat')
    assert.equal(
      choiceProblem(GATEWAY, LISTED, used(selected({ groups: ['openai'] })), selected()),
      undefined,
    )
    // A server of pictures only never could chat: nothing to choose.
    const pictures = listingOf(['flux-schnell'])
    assert.equal(choiceProblem(GATEWAY, pictures, [], selected()), undefined)
    assert.equal(choiceProblem('openrouter', LISTED, [], undefined), undefined)
  })

  test('rows: groups with counts, the open ones with their models, a search', () => {
    const groups = groupModels(listingOf(['a/x-1', 'a/y-2', 'b/x-3', 'c/z']))
    const on = new Set(['a'])
    const rows = (query = '', open = new Set<string>()) =>
      choiceRows({
        groups,
        used: new Set(['a/x-1', 'a/y-2']),
        on: (g) => on.has(g),
        open,
        query,
      }).map((r) =>
        r.kind === 'group'
          ? `${r.group} ${r.used}/${r.total} ${r.on ? 'on' : 'off'}${r.switchable ? '' : ' fixed'}`
          : `- ${r.model.id} ${r.used ? 'on' : 'off'}`,
      )
    assert.deepEqual(rows(), ['a 2/2 on', 'b 0/1 off', 'c 0/1 off'])
    assert.deepEqual(rows('', new Set(['b'])), [
      'a 2/2 on',
      'b 0/1 off',
      '- b/x-3 off',
      'c 0/1 off',
    ])
    // A search opens the groups with a match; a group is switched only when all of it matches.
    assert.deepEqual(rows('X'), ['a 2/2 on fixed', '- a/x-1 on', 'b 0/1 off', '- b/x-3 off'])
    assert.deepEqual(rows('nothing'), [])
    // A group the search names stays closed (the next one is not hundreds of rows away) and can
    // be switched; it opens to all of its models.
    assert.deepEqual(rows('B'), ['b 0/1 off'])
    assert.deepEqual(rows('b', new Set(['b'])), ['b 0/1 off', '- b/x-3 off'])
    assert.deepEqual(rows('a'), ['a 2/2 on'])
  })
})
