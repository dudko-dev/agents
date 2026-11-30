/// <reference lib="dom" />
// The demo page at a desktop's width and a phone's (390 px), light and dark, with an answer: no
// sideways scroll at 320 px. With RENDERS=1 the pictures are written to docs/ (committed: the
// README shows them).
import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { ask, openChat } from './helpers.ts'

const SIZES = [
  { name: 'desktop', width: 1280, height: 860 },
  { name: 'phone', width: 390, height: 844 },
] as const

for (const scheme of ['light', 'dark'] as const) {
  for (const size of SIZES) {
    test(`render: ${size.name}, ${scheme}`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: size.width, height: size.height },
        deviceScaleFactor: process.env.RENDERS ? 2 : 1,
        colorScheme: scheme,
      })
      const page = await context.newPage()
      await openChat(page)
      await ask(page, 'How do I install the Node agent?')
      await expect(page.locator('dd-agent-chat .awr-md').last()).toContainText('npm install')
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow).toBe(0)
      if (process.env.RENDERS) {
        await page.screenshot({
          path: join(import.meta.dirname, '..', 'docs', `support-${size.name}-${scheme}.png`),
        })
      }
      await context.close()
    })
  }
}

test('no sideways scroll at 320 px', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 320, height: 640 } })
  const page = await context.newPage()
  await openChat(page)
  await ask(page, 'How do I install the Node agent?')
  await expect(page.locator('dd-agent-chat .awr-md').last()).toContainText('npm install')
  const overflow = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    body: document.body.scrollWidth - document.body.clientWidth,
  }))
  expect(overflow).toEqual({ page: 0, body: 0 })
  await context.close()
})
