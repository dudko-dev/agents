// Renders for review (not a test of behaviour): the live Preview with a component running, and the
// publish form on the Deploy card, at 1280x800, 390 and 320 px. Skipped unless STUDIO_RENDERS names
// a folder to write them to.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { runToDeploy } from './publish-site.ts'

const RENDERS = process.env.STUDIO_RENDERS
test.skip(!RENDERS, 'STUDIO_RENDERS is not set')
test.use({ colorScheme: 'dark' })

const SITE: Record<string, string> = {
  'index.html':
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Brasa Roasters</title>' +
    '<link rel="stylesheet" href="styles.css"></head><body>' +
    '<header class="top"><strong>Brasa Roasters</strong><nav><a href="#menu">Menu</a> <a href="#visit">Visit</a></nav></header>' +
    '<section class="hero"><h1>Brasa Roasters Braga - opening 14 March</h1>' +
    '<p>Single-origin pour-overs and a roasting window, from the roastery that has fed Porto since 2016.</p>' +
    '<opening-countdown data-date="2027-03-14"><p class="count">Opening 14 March</p></opening-countdown></section>' +
    '<main><section id="menu"><h2>On the bar</h2><p>Ethiopia Guji on V60, a washed Colombian espresso.</p></section>' +
    '<section id="visit"><h2>Visit</h2><p>Rua do Souto 41, Braga</p></section></main>' +
    '<script type="module" src="components/opening-countdown.js"></script></body></html>',
  'styles.css':
    'body{margin:0;font-family:system-ui,sans-serif;background:#f7efe6;color:#2b1a10;line-height:1.5}' +
    '.top{display:flex;justify-content:space-between;gap:1rem;padding:1rem 1.25rem;flex-wrap:wrap}.top a{color:inherit;margin-left:.75rem}' +
    '.hero{padding:1rem 1.25rem 2rem}h1{color:#b8733a;font-size:clamp(2rem,6vw,3.2rem);line-height:1.05;margin:0 0 .5rem}' +
    'opening-countdown{display:block;margin-top:1rem}.count{display:inline-block;margin:0;padding:.6rem 1rem;border-radius:999px;background:#b8733a;color:#fff;font-weight:600}' +
    'main{display:grid;gap:1rem;padding:0 1.25rem 2rem}main section{background:#fffaf4;border-radius:14px;padding:1rem 1.25rem}' +
    '@media (min-width:760px){main{grid-template-columns:1fr 1fr}}',
  'components/opening-countdown.js':
    'customElements.define("opening-countdown", class extends HTMLElement {' +
    ' connectedCallback() { const days = Math.max(0, Math.ceil((new Date(this.dataset.date) - new Date("2026-12-01")) / 864e5));' +
    ' this.querySelector(".count").textContent = `Component running: ${days} days to opening`; this.dataset.live = "yes" } })',
}

const shoot = async (page: Page, name: string, top?: Locator) => {
  mkdirSync(RENDERS!, { recursive: true })
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
    [320, 700],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(300)
    if (top) {
      // The card's top just under the Studio's header.
      await top.evaluate((el) => {
        el.scrollIntoView({ block: 'start' })
        const header = document.querySelector('header')
        window.scrollBy(0, -((header?.getBoundingClientRect().height ?? 0) + 12))
        for (let p = el.parentElement; p; p = p.parentElement)
          if (p.scrollHeight > p.clientHeight + 4)
            p.scrollTop -= (header?.getBoundingClientRect().height ?? 0) + 12
      })
      await page.waitForTimeout(150)
    }
    await page.screenshot({ path: join(RENDERS!, `${name}-${width}.png`) })
  }
}

test('render: the publish form on the Deploy card', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const card = await runToDeploy(page, SITE)
  await card.getByRole('button', { name: 'GitHub', exact: true }).click()
  await card.getByLabel('Repository', { exact: true }).fill('brasa-roasters/website')
  await card.getByLabel('Commit message', { exact: true }).fill('Publish the Braga opening page')
  await card.getByLabel('GitHub token', { exact: true }).fill('github_pat_RENDER_FAKE')
  await card.getByLabel('Open a pull request into the default branch').check()
  await card.getByLabel('Enable GitHub Pages for this branch').check()
  await shoot(page, 'publish-form', card)
})

test('render: the live preview with a running component', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const card = await runToDeploy(page, SITE)
  await card.getByRole('button', { name: 'Approve and deploy' }).click()
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  await page.getByTestId('deployed').getByRole('button', { name: 'Open preview' }).click()
  const inside = page.frameLocator('iframe.st-preview__frame')
  await expect(inside.locator('opening-countdown')).toHaveAttribute('data-live', 'yes')
  await shoot(page, 'live-preview')
  await page.getByRole('button', { name: 'Phone', exact: true }).click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.screenshot({ path: join(RENDERS!, 'live-preview-phone-width-1280.png') })
})
