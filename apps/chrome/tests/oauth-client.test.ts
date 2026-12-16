import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  CHROME_CLIENT_METADATA_URL,
  OAUTH_REDIRECT_PATH,
  STORE_EXTENSION_ID,
  STORE_REDIRECT_URL,
  clientMetadataUrlFor,
} from '../src/oauth-client.ts'

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8')

test('guard: the client document is named for the published id’s redirect exactly, else none (a registration)', () => {
  assert.equal(STORE_REDIRECT_URL, `https://${STORE_EXTENSION_ID}.chromiumapp.org/mcp`)
  assert.equal(clientMetadataUrlFor(STORE_REDIRECT_URL), CHROME_CLIENT_METADATA_URL)
  const host = `${STORE_EXTENSION_ID}.chromiumapp.org`
  for (const [redirect, why] of [
    ['https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/mcp', 'an unpacked build’s id'],
    [`http://${host}/mcp`, 'http'],
    [`https://${host}/`, 'the root'],
    [`https://${host}/mcp/`, 'a trailing slash'],
    [`https://${host}/mcpx`, 'a longer path'],
    [`https://${host}/mcp?x=1`, 'a query'],
    [`https://${host}/mcp#x`, 'a fragment'],
    [`https://${host.toUpperCase()}/mcp`, 'another case'],
    [`https://x${host}/mcp`, 'a longer host'],
    [`https://${host}.evil.example/mcp`, 'a host under another domain'],
    [`https://u@${host}/mcp`, 'credentials'],
    [`https://${host}:443/mcp`, 'a port'],
    [` ${STORE_REDIRECT_URL}`, 'a space'],
    ['', 'nothing'],
  ] as const)
    assert.equal(clientMetadataUrlFor(redirect), undefined, why)
})

test('guard: the site’s document lists that one redirect, the store’s name, no secret', () => {
  const doc = JSON.parse(read('apps/site/public/oauth/chrome.json'))
  const manifest = JSON.parse(read('apps/chrome/manifest.json'))
  assert.equal(doc.client_id, CHROME_CLIENT_METADATA_URL)
  assert.deepEqual(doc.redirect_uris, [STORE_REDIRECT_URL])
  assert.equal(doc.client_name, manifest.name)
  assert.equal(doc.application_type, 'web')
  assert.equal(doc.token_endpoint_auth_method, 'none')
  assert.deepEqual(doc.grant_types, ['authorization_code', 'refresh_token'])
  assert.deepEqual(doc.response_types, ['code'])
  for (const key of ['client_uri', 'logo_uri'])
    assert.ok(String(doc[key]).startsWith('https://agent.dudko.dev/'), key)
})

test('guard: the id is the store item the release workflow publishes and the README links', () => {
  assert.match(STORE_EXTENSION_ID, /^[a-p]{32}$/)
  assert.ok(
    read('.github/workflows/publish-chrome.yml').includes(
      `CWS_ITEM_ID: \${{ vars.CWS_ITEM_ID || '${STORE_EXTENSION_ID}' }}`,
    ),
  )
  assert.ok(read('apps/chrome/README.md').includes(`/agent-by-dudkodev/${STORE_EXTENSION_ID}`))
})

test('guard: the host sends the document for the address it sends, and checks the answer against it', () => {
  // Whitespace folded: prettier may break a line anywhere.
  const src = read('apps/chrome/src/app-host/index.ts').replace(/\s+/g, ' ').replace(/\( /g, '(')
  const redirect = `chrome.identity.getRedirectURL(OAUTH_REDIRECT_PATH)`
  assert.ok(src.includes(`redirectUrl: () => ${redirect},`))
  assert.ok(src.includes(`clientMetadataUrl: () => clientMetadataUrlFor(${redirect}),`))
  assert.equal(src.match(/clientMetadataUrl:/g)?.length, 1)
  assert.equal(OAUTH_REDIRECT_PATH, 'mcp')
})
