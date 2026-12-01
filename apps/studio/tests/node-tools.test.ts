// What a node's ticked tools add to its agent's config, and the human step: `deploy` is ALWAYS a
// question to the person, whatever the base config or a mode says.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BrowserAgentConfig } from '@dudko.dev/agent-web'
import { configureNode, imageFolderOf } from '../src/node-tools.ts'
import { deployFolder } from '../src/deploy.ts'

const onApproval = async () => true
const base = { model: {} as never, toolApproval: { mode: 'autopilot' as const } }

test('guard: deploy is asked on every node - a rule or a mode of the base cannot loosen it', () => {
  const configs: BrowserAgentConfig[] = [
    base,
    { ...base, toolApproval: { mode: 'autopilot' as const, rules: { deploy: 'allow' as const } } },
    { ...base, toolApproval: { mode: 'autopilot' as const, rules: { '*': 'allow' as const } } },
    { model: {} as never },
  ]
  for (const config of configs) {
    const out = configureNode(config, { tools: ['deploy'] }, { onApproval })
    assert.equal(out.toolApproval?.rules?.deploy, 'ask')
    assert.equal(out.toolApproval?.onRequest, onApproval)
    // No timeout: the person decides in their own time.
    assert.equal(out.toolApproval?.timeoutMs, 0)
  }
})

test('images: only for a node that ticks them, only with an image model, into its folder', () => {
  const imageModel = { modelId: 'img' } as never
  const files = { namespace: 'x' } as never
  const ctx = { onApproval, imageModel, files }
  assert.equal(configureNode(base, { tools: ['files'] }, ctx).media, undefined)
  assert.equal(configureNode(base, { tools: ['images'] }, { onApproval }).media, undefined)
  const media = configureNode(
    base,
    { tools: ['images'], settings: { imageFolder: '/site/img' } },
    ctx,
  ).media!
  assert.equal(media.imageModel, imageModel)
  assert.equal(media.files, files)
  assert.equal(media.folder, '/site/img')
})

test('search: only for a node that ticks it, only with a Google key, through grounding', () => {
  const search = { credentialRef: 'provider:google', model: 'm', credentials: {} as never }
  assert.equal(configureNode(base, { tools: ['search'] }, { onApproval }).search, undefined)
  const out = configureNode(base, { tools: ['search'] }, { onApproval, search })
  assert.deepEqual(out.search, { provider: 'google', credentialRef: 'provider:google', model: 'm' })
  assert.equal(out.credentials, search.credentials)
})

test('folders stay inside the workspace', () => {
  assert.equal(imageFolderOf(undefined), '/images')
  assert.equal(imageFolderOf({ imageFolder: 'site/img/' }), '/site/img')
  for (const bad of ['../x', '/a/../../b', '', '/', 7])
    assert.equal(imageFolderOf({ imageFolder: bad }), '/images')
  assert.equal(deployFolder('/site'), '/site/')
  assert.equal(deployFolder('site/'), '/site/')
  for (const bad of ['', '/', '../site', '/site/../..']) assert.equal(deployFolder(bad), undefined)
})
