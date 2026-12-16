// The Chrome extension's OAuth client ID metadata document (public/oauth/chrome.json, checked by
// scripts/assemble.mjs): what the BUILT site serves, and that it matches what the extension sends
// (apps/chrome/src/oauth-client.ts) and the store item the release workflow publishes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SITE = 'https://agent.dudko.dev'
const root = fileURLToPath(new URL('../../..', import.meta.url))
const dist = fileURLToPath(new URL('../dist', import.meta.url))
const read = (path: string) => readFileSync(join(root, path), 'utf8')

test('guard: the extension’s client document - itself, its store name, the store id’s one redirect, no secret', () => {
  const own = `${SITE}/oauth/chrome.json`
  const cimd = JSON.parse(readFileSync(join(dist, 'oauth/chrome.json'), 'utf8'))
  const source = read('apps/chrome/src/oauth-client.ts')
  const id = /^export const STORE_EXTENSION_ID = '([a-p]{32})'$/m.exec(source)?.[1]
  assert.ok(id)
  assert.ok(read('.github/workflows/publish-chrome.yml').includes(`vars.CWS_ITEM_ID || '${id}'`))
  assert.equal(cimd.client_id, own)
  assert.equal(cimd.client_name, JSON.parse(read('apps/chrome/manifest.json')).name)
  assert.deepEqual(cimd.redirect_uris, [`https://${id}.chromiumapp.org/mcp`])
  assert.equal(cimd.application_type, 'web')
  assert.equal(cimd.token_endpoint_auth_method, 'none')
  assert.ok(source.includes(`'${own}'`))
  const headers = read('apps/site/public/_headers')
  const block = /^\/oauth\/chrome\.json\n((?:[ \t]+\S.*(?:\n|$))+)/m.exec(headers)?.[1] ?? ''
  assert.match(block, /^\s+Content-Type: application\/json$/m)
  assert.match(block, /^\s+Cache-Control: public, max-age=300$/m)
  // The privacy page names it.
  assert.match(read('apps/site/src/pages/privacy.astro'), /<code>\/oauth\/chrome\.json<\/code>/)
})
