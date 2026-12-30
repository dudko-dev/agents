import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  createSiteRun,
  MAX_SITE_REFUSALS,
  settleSite,
  siteConsentOf,
  withSiteConsent,
} from '../src/site-consent.ts'

// One run's answers about sites (src/site-consent.ts), the same file as the browser sibling's
// src/tools/site-consent.ts: compared here byte for byte. What the agent does with it is in
// egress-ask.test.ts.

const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url))

test('copy: site-consent.ts is the browser sibling’s src/tools/site-consent.ts, byte for byte', () => {
  assert.equal(
    readFileSync(here('../src/site-consent.ts'), 'utf8'),
    readFileSync(here('../../agent-web/src/tools/site-consent.ts'), 'utf8'),
    'site-consent.ts and agent-web/src/tools/site-consent.ts must stay identical',
  )
})

test('the mark does not survive a spread copy; a refusal is kept for the run', async () => {
  const consent = {
    question: () => ({ host: 'a.example', url: 'https://a.example/' }),
    allow: () => {},
  }
  const marked = withSiteConsent({}, consent)
  assert.equal(siteConsentOf(marked), consent)
  assert.equal(siteConsentOf({ ...marked }), undefined)

  assert.equal(MAX_SITE_REFUSALS, 3)
  const run = createSiteRun()
  let asked = 0
  const ask = async () => {
    asked++
    return { approved: false, by: 'person' as const }
  }
  await settleSite({ run, consent, input: {}, ask })
  await settleSite({ run, consent, input: {}, ask })
  assert.equal(asked, 1)
  assert.deepEqual([...run.refused], ['a.example'])
})
