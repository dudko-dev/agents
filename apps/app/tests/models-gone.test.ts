import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { modelsStore } from '../src/models/store.ts'
import { pickTiers } from '../src/models/tiers.ts'
import { resolveRoles } from '../src/models/roles.ts'
import type { Listing, ModelInfo } from '../src/providers/types.ts'
import { getModels } from '../src/state/models-db.ts'

/**
 * A model a run found gone (`ModelInfo.gone`): Auto leaves it out while another model can drive
 * the agent, the person's own choice may still name it, and the mark is kept with the listing as
 * long as the listing names the model.
 */

const model = (id: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({
  id,
  label: id,
  tools: true,
  ...extra,
})
const A = 'workers-ai/@cf/example/model-70b'
const B = 'workers-ai/@cf/example/model-30b'
const C = 'workers-ai/@cf/example/model-8b'
const listing = (ids: string[]): Listing => ({
  provider: 'cloudflare-gateway',
  models: ids.map((id) => model(id)),
  fetchedAt: Date.now(),
})

describe('a model that is gone', () => {
  test('is not picked while another can be; with no other, the picks are of all', () => {
    const before = pickTiers('cloudflare-gateway', [model(A), model(B), model(C)])!
    const dead = before.medium.model.id
    const after = pickTiers(
      'cloudflare-gateway',
      [A, B, C].map((id) => model(id, id === dead ? { gone: true } : {})),
    )!
    for (const tier of ['smart', 'medium', 'cheap'] as const)
      assert.notEqual(after[tier].model.id, dead, tier)
    assert.ok(pickTiers('cloudflare-gateway', [model(A, { gone: true })]))
  })

  test('a model the person chose for a role stays theirs', () => {
    const models = [model(A, { gone: true }), model(B)]
    const { picks } = resolveRoles({
      operator: 'cloudflare-gateway',
      connected: ['cloudflare-gateway'],
      listings: [{ provider: 'cloudflare-gateway', models }],
      choices: { medium: { provider: 'cloudflare-gateway', id: A } },
      across: false,
    })
    assert.equal(picks!.medium.model.id, A)
    assert.equal(picks!.smart.model.id, B)
  })

  test('the mark is stored with the listing, and goes when the listing drops the model', async () => {
    await modelsStore.putListing('cloudflare-gateway', listing([A, B, C]))
    await modelsStore.markGone('cloudflare-gateway', [B])
    await modelsStore.markGone('cloudflare-gateway', [C, B])
    assert.deepEqual((await getModels('cloudflare-gateway'))?.gone, [B, C])
    await modelsStore.putListing('cloudflare-gateway', listing([A, B]))
    assert.deepEqual((await getModels('cloudflare-gateway'))?.gone, [B])
    await modelsStore.putListing('cloudflare-gateway', listing([A]))
    assert.equal((await getModels('cloudflare-gateway'))?.gone, undefined)
    await modelsStore.forget('cloudflare-gateway')
    await modelsStore.markGone('cloudflare-gateway', [A])
    assert.equal(await getModels('cloudflare-gateway'), undefined)
  })
})
