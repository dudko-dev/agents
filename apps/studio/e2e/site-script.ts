// The flagship's scripted model (the nine roles, their tool calls in order, one round of fixes)
// and how a test starts it: shared by site.spec.ts and the renders.
import { expect, type Page } from '@playwright/test'
import { plan, type GeminiCall, type GeminiReply } from './gemini.ts'

export const FAKE_KEY = 'AIza-e2e-not-a-real-key'

export const ROLE: Record<string, string> = {
  idea: 'You are a brand strategist',
  elaboration: 'You are a content strategist',
  design: 'You are a design-system designer',
  interfaces: 'You are a front-end engineer',
  product: 'You are the builder',
  review: 'You are the creative director',
  testing: 'You are QA',
  deploy: 'You are the release manager',
  verify: 'You are the release checker',
}
export const who = (c: GeminiCall) =>
  Object.entries(ROLE).find(([, phrase]) => c.system.includes(phrase))?.[0]

const page1 = (heading: string, img: string) =>
  '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Brasa Roasters Braga</title>' +
  '<link rel="stylesheet" href="tokens.css"><link rel="stylesheet" href="styles.css"></head><body>' +
  '<site-header><header class="top"><strong>Brasa Roasters</strong><nav><a href="#menu">Menu</a> <a href="#cupping">Cupping</a> <a href="#visit">Visit</a></nav></header></site-header>' +
  `<hero-banner><section class="hero"><img id="hero" src="${img}" alt="Copper roaster in the window of the new café"><div><h1>${heading}</h1>` +
  '<p>Single-origin pour-overs, a roasting window and beans to take home - from the roastery that has fed Porto since 2016.</p>' +
  '<a class="cta" href="mailto:hello@brasa.example?subject=Cupping">Book a cupping</a></div></section></hero-banner>' +
  '<main><section id="menu"><h2>On the bar</h2><p>Ethiopia Guji on V60, a Colombian washed espresso, and pastel de nata from the bakery next door.</p></section>' +
  '<section id="cupping"><h2>Cupping on Saturdays</h2><p>Twelve seats, 10:00, twenty euros for the first month.</p></section>' +
  '<section id="visit"><h2>Visit</h2><p>Rua do Souto 41, Braga · Tue-Sun 8:00-18:00</p></section></main>' +
  '<site-footer><footer>Brasa Roasters · Porto · Braga</footer></site-footer>' +
  '<script type="module" src="components/hero-banner.js"></script>' +
  '<script>document.body.dataset.ran = "yes"</script></body></html>'

const TOKENS =
  ':root { --bg: #f7efe6; --surface: #fffaf4; --text: #2b1a10; --muted: #6b5444; --accent: #b8733a; --accent-text: #ffffff; --radius: 14px; --space: 1rem }'
const STYLES =
  'body { margin: 0; font-family: system-ui, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5 }' +
  '.top { display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: 1rem 1.25rem; flex-wrap: wrap }' +
  '.top nav a { color: var(--text); margin-left: .75rem; text-decoration: none } .hero { display: grid; gap: 1.25rem; padding: 0 1.25rem 2rem }' +
  '.hero img { width: 100%; border-radius: var(--radius); display: block } h1 { color: rgb(184, 115, 58); font-size: clamp(2rem, 6vw, 3.4rem); line-height: 1.05; margin: 0 0 .5rem }' +
  '.cta { display: inline-block; background: var(--accent); color: var(--accent-text); padding: .7rem 1.1rem; border-radius: 999px; text-decoration: none; font-weight: 600 }' +
  'main { display: grid; gap: 1rem; padding: 0 1.25rem 2rem } main section { background: var(--surface); border-radius: var(--radius); padding: 1.1rem 1.25rem }' +
  'h2 { margin: 0 0 .25rem } footer { padding: 1.5rem 1.25rem; color: var(--muted) } img { max-width: 100% }' +
  '@media (min-width: 760px) { .hero { grid-template-columns: 1.2fr 1fr; align-items: center } main { grid-template-columns: repeat(3, 1fr) } }'

/** Writes, in order, for a node's executor: the nth call answers the nth tool. `reviewApproves:
 * false` makes the review send the work back every time (a run that ends at a limit). */
export const scripted = ({ reviewApproves = true }: { reviewApproves?: boolean } = {}) => {
  let reviews = 0
  const visits: Record<string, number> = {}
  const calls: GeminiCall[] = []
  const script = (c: GeminiCall): GeminiReply => {
    calls.push(c)
    if (c.system.includes('Router of one step')) {
      if (c.system.includes('fix-product') || c.user.includes('fix-product')) {
        reviews++
        return {
          text: JSON.stringify(
            reviews === 1 || !reviewApproves
              ? { route: 'fix-product', reason: 'The h1 does not name the opening date.' }
              : { route: 'approved', reason: 'Every fix is in; nothing blocks the launch.' },
          ),
        }
      }
      return { text: JSON.stringify({ route: 'pass', reason: 'Every check passed.' }) }
    }
    const node = who(c)
    if (!node) return { text: 'ok' }
    if (c.stage === 'planner') {
      visits[node] = (visits[node] ?? 0) + 1
      return plan('Do the work')
    }
    if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
    if (c.stage === 'synthesizer') {
      if (node === 'review' && visits.review === 1)
        return { text: 'Fix: the h1 must name the opening date, 14 March.' }
      return { text: `${node} done` }
    }
    const n = c.functionResponses.length
    const write = (path: string, content: string): GeminiReply => ({
      call: { name: 'fs_write', args: { path, content } },
    })
    switch (node) {
      case 'design':
        if (n === 0) return write('/site/tokens.css', TOKENS)
        if (n === 1) return write('/site/guidelines.md', '# Using the tokens')
        break
      case 'interfaces':
        if (n === 0)
          return write(
            '/site/components/hero-banner.js',
            'customElements.define("hero-banner", class extends HTMLElement { connectedCallback() { this.dataset.live = "yes" } })',
          )
        // Every component the node declares (`settings.outputs`), so the check finds them all.
        if (n >= 1 && n <= 3) {
          const name = ['site-header', 'feature-card', 'site-footer'][n - 1]
          return write(
            `/site/components/${name}.js`,
            `customElements.define("${name}", class extends HTMLElement {})`,
          )
        }
        if (n === 4) return write('/site/DEPENDENCIES.md', 'Runtime dependencies: none.')
        break
      case 'product': {
        if (n === 0)
          return {
            call: {
              name: 'generate_image',
              args: {
                prompt: 'A copper coffee roaster in a café window, morning light',
                aspectRatio: '16:9',
              },
            },
          }
        // Where generate_image put the picture: its result names the path.
        const image =
          /"(\/site\/img\/[^"\\]+)/.exec(JSON.stringify(c.functionResponses[0]?.response))?.[1] ??
          ''
        const heading =
          visits.product === 1 ? 'Brasa Roasters' : 'Brasa Roasters Braga - opening 14 March'
        if (n === 1) return write('/site/index.html', page1(heading, image.replace('/site/', '')))
        if (n === 2) return write('/site/styles.css', STYLES)
        break
      }
      case 'review':
        if (n === 0) return { call: { name: 'fs_read', args: { path: '/site/index.html' } } }
        break
      case 'testing':
        if (n === 0)
          return write('/site/TEST-REPORT.md', 'PASS doctype\nPASS alt text\nPASS contrast 7.1:1')
        break
      case 'deploy':
        if (n === 0) return { call: { name: 'deploy', args: { folder: '/site' } } }
        break
      case 'verify':
        if (n === 0) return write('/site/SUMMARY.md', 'Built, tested and deployed.')
        break
    }
    return { text: 'Worked on it.' }
  }
  return { script, calls }
}

export const startFlagship = async (page: Page) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Start from an example' }).click()
  await page
    .getByRole('group', { name: 'Examples' })
    .getByRole('button', { name: /Website generator/ })
    .click()
  await expect(page.locator('.st-editor .awr-canvas__node')).toHaveCount(9)
  const panel = page.locator('.st-model').first()
  await panel.getByLabel('API key').fill(FAKE_KEY)
  await panel.getByRole('button', { name: 'Save key' }).click()
  await expect(page.getByTestId('model-state')).toContainText('✓')
}
