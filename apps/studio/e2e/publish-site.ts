// A one-step pipeline that writes a given site into /site/ (fs_write, one file per call) and then
// calls deploy - the human step - for the live-preview and publishing tests: quicker than the
// nine-step flagship, the same tools and the same card.
import { expect, type Page } from '@playwright/test'
import { importDefinition } from './fixtures.ts'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from './gemini.ts'
import { FAKE_KEY } from './site-script.ts'

export const PUBLISH_SITE = {
  version: 1,
  name: 'Publish a site',
  entry: 'publisher',
  nodes: [
    {
      id: 'publisher',
      name: 'Publisher',
      instructions:
        'You are the test publisher. Write the site with fs_write, then call deploy with { "folder": "/site" }.',
      tools: ['files', 'deploy'],
      position: { x: 0, y: 40 },
    },
  ],
  edges: [],
}

const script =
  (files: Record<string, string>) =>
  (c: GeminiCall): GeminiReply => {
    if (!c.system.includes('You are the test publisher')) return { text: 'ok' }
    if (c.stage === 'planner') return plan('Write and deploy the site')
    if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
    if (c.stage === 'synthesizer') return { text: 'Deployed.' }
    const entries = Object.entries(files)
    const n = c.functionResponses.length
    if (n < entries.length) {
      const [path, content] = entries[n]!
      return { call: { name: 'fs_write', args: { path: `/site/${path}`, content } } }
    }
    if (n === entries.length) return { call: { name: 'deploy', args: { folder: '/site' } } }
    return { text: 'Done.' }
  }

/** The pipeline on the canvas, a key saved, the run started: the card is next. */
export const runToDeploy = async (page: Page, files: Record<string, string>) => {
  await mockGemini(page, script(files))
  await page.goto('./')
  await importDefinition(page, PUBLISH_SITE, 'publish-site.json')
  await page.getByLabel('Pipeline id').fill('publish-site')
  await page.getByRole('textbox', { name: 'Request' }).fill('Publish the site')
  await page.getByLabel('API key').fill(FAKE_KEY)
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect(page.getByTestId('model-state')).toContainText('✓')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const card = page.getByTestId('approval')
  await expect(card).toBeVisible({ timeout: 60_000 })
  return card
}

/** A small site whose component reports, on its own body, what it could and could not reach. */
export const PROBE_SITE: Record<string, string> = {
  'index.html':
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Probe</title>' +
    '<link rel="stylesheet" href="css/site.css"></head><body>' +
    '<probe-card><h1>Probe site</h1></probe-card>' +
    '<script type="module" src="components/probe-card.js"></script>' +
    '<script>document.body.dataset.inline = "ran"</script></body></html>',
  'css/site.css': 'h1 { color: rgb(1, 2, 3) }',
  'components/probe-card.js': `
const out = document.body.dataset
customElements.define('probe-card', class extends HTMLElement {
  connectedCallback() { this.dataset.live = 'yes' }
})
const tryFetch = async (u) => {
  try { await fetch(u, { mode: 'no-cors' }); return 'reached' } catch { return 'blocked' }
}
out.fetchOther = await tryFetch('https://example.com/')
out.fetchStudio = await tryFetch(document.referrer || 'http://127.0.0.1:4176/studio/')
out.fetchSelf = await tryFetch('css/site.css')
out.xhr = await new Promise((r) => {
  try {
    const x = new XMLHttpRequest()
    x.onload = () => r('reached')
    x.onerror = () => r('blocked')
    x.open('GET', 'https://example.com/')
    x.send()
  } catch { r('blocked') }
})
out.beacon = (() => { try { return navigator.sendBeacon('https://example.com/b', 'x') ? 'queued' : 'blocked' } catch { return 'blocked' } })()
out.parentStorage = (() => { try { return String(window.parent.localStorage.length) } catch { return 'blocked' } })()
out.parentDocument = (() => { try { return String(window.parent.document.title) } catch { return 'blocked' } })()
out.ownStorage = (() => { try { return Object.keys(localStorage).filter((k) => k.startsWith('agent-studio')).join(',') || 'none' } catch { return 'blocked' } })()
out.databases = await (async () => { try { return (await indexedDB.databases()).map((d) => d.name).filter((n) => n && n.startsWith('agent-studio')).join(',') || 'none' } catch { return 'blocked' } })()
// A forged message to Studio: it cannot know the nonce, Studio ignores it.
window.parent.postMessage({ protocol: 'dd-site-preview', version: 1, type: 'error', nonce: 'f'.repeat(32), reason: 'forged' }, '*')
out.done = 'yes'
`,
}
