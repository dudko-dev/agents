import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { resolveSiteKeys, siteKeyNames, siteWriteGrant } from '../src/site-keys.ts'

// What a site's headers and writes may be, and the masking of an answer (src/site-keys.ts), the
// same file as the browser sibling's src/tools/site-keys.ts: compared here byte for byte. What the
// agent does with it is in egress-site-headers.test.ts.

const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url))

test('copy: site-keys.ts is the browser sibling’s src/tools/site-keys.ts, byte for byte', () => {
  assert.equal(
    readFileSync(here('../src/site-keys.ts'), 'utf8'),
    readFileSync(here('../../agent-web/src/tools/site-keys.ts'), 'utf8'),
    'site-keys.ts and agent-web/src/tools/site-keys.ts must stay identical',
  )
})

test('a configured site keeps its values out of what can be serialised', async () => {
  const [site] = resolveSiteKeys([
    { host: 'API.Example.com.', headers: { Authorization: 'Bearer abcdefgh' }, write: true },
  ])
  assert.equal(site.host, 'api.example.com')
  assert.equal(JSON.stringify(site), '{"host":"api.example.com","write":true}')
  assert.deepEqual(siteKeyNames(await site.read()), ['Authorization'])
  assert.notEqual(siteWriteGrant(site.host), 'web_fetch')
})
