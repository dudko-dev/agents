import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { connectGoogle, mockGemini } from './providers.ts'
import { putChats } from './saved.ts'

// The chat's header holds every kind of usage there is, on every width and with the panels open:
// nothing leaves the bar, nothing overlaps, no word is broken or cut.

const USAGE = {
  inputTokens: 683_000,
  outputTokens: 33_000,
  totalTokens: 716_000,
  reasoningTokens: 8_700,
  cachedInputTokens: 245_000,
  mediaCalls: 2,
  imagesGenerated: 2,
  decisionCalls: 7,
}

const open = async (page: Page, width: number, height: number) => {
  await page.setViewportSize({ width, height })
  await mockGemini(page, () => ({ text: 'Hi.' }))
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.locator('.awr-composer2__input')).toBeVisible()
  await putChats(page, [
    {
      id: 'c0',
      title: 'Long usage',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      messages: [{ id: 'm0', role: 'user', content: 'Draw a picture' }],
      totalUsage: USAGE,
    },
  ])
  await page.reload()
  await expect(page.locator('.awr-composer2__input')).toBeVisible()
  // The only chat there is: it is opened by itself.
  await expect(page.getByText('Draw a picture')).toBeVisible()
}

/** What is wrong with the header, in words: empty when all is well. */
const faults = (page: Page) =>
  page.locator('.awr-chat__header').evaluate((header) => {
    const out: string[] = []
    const bar = header.getBoundingClientRect()
    const line = parseFloat(getComputedStyle(header).fontSize) * 2
    // The items that take room: a wrapper without a box stands for its children.
    const items: { name: string; box: DOMRect }[] = []
    const walk = (el: Element) => {
      // What is said to a screen reader only takes no room and is not seen.
      if (el.classList.contains('awr-find__sr')) return
      if (getComputedStyle(el).display === 'contents') return [...el.children].forEach(walk)
      const box = el.getBoundingClientRect()
      if (box.width > 0) items.push({ name: el.className || el.tagName, box })
    }
    ;[...header.children].forEach(walk)
    items.forEach(({ name, box }, i) => {
      if (box.left < bar.left - 0.5 || box.right > bar.right + 0.5)
        out.push(`${name}: out of the bar`)
      if (box.top < bar.top - 0.5 || box.bottom > bar.bottom + 0.5)
        out.push(`${name}: over its edge`)
      const next = items[i + 1]
      if (next && box.right > next.box.left + 0.5) out.push(`${name}: over ${next.name}`)
    })
    const status = header.querySelector('.awr-status__text')
    if (status && status.getBoundingClientRect().height > line) out.push('status: broken in lines')
    // The status's word is there whole or not at all, and goes before the name is cut.
    const word = document.createRange()
    if (status) word.selectNodeContents(status)
    const text = word.getBoundingClientRect()
    const room = status?.getBoundingClientRect()
    if (room && text.width > 0 && text.top < room.bottom - 1) {
      if (text.right > room.right + 1) out.push('status: cut')
      const title = header.querySelector('.awr-chat__title')
      if (title && title.scrollWidth > title.clientWidth + 1)
        out.push('the name is cut beside a status in words')
    }
    // A part of the usage is there whole or not at all.
    const rest = header.querySelector('.awr-usage__rest')?.getBoundingClientRect()
    if (room && text.width > 0 && text.top >= room.bottom - 1 && rest && rest.width > 1)
      out.push('the status lost its word before the usage gave way')
    for (const part of header.querySelectorAll('.awr-usage__part')) {
      const box = part.getBoundingClientRect()
      if (rest && box.top < rest.bottom - 1 && box.right > rest.right + 0.5)
        out.push(`${part.textContent}: cut`)
    }
    return out
  })

/** How many parts of the usage are on the line after the tokens. */
const shown = (page: Page) =>
  page.locator('.awr-chat__header').evaluate((header) => {
    const rest = header.querySelector('.awr-usage__rest')?.getBoundingClientRect()
    return [...header.querySelectorAll('.awr-usage__part')].filter(
      (p) => rest && p.getBoundingClientRect().top < rest.bottom - 1,
    ).length
  })

for (const [width, height, what] of [
  [320, 568, 'the narrowest phone'],
  [390, 844, 'a phone'],
  [568, 320, 'the narrowest phone on its side'],
  [844, 390, 'a phone on its side'],
  [932, 430, 'a large phone on its side'],
  [768, 1024, 'a tablet'],
  [1024, 768, 'a tablet on its side'],
  [1440, 900, 'a computer'],
] as const) {
  test(`the header has room for every kind of usage: ${what} (${width}x${height})`, async ({
    page,
  }, info) => {
    await open(page, width, height)
    await expect.poll(() => faults(page)).toEqual([])
    if (width >= 360) await expect(page.locator('.awr-usage__tokens')).toBeVisible()
    await page.screenshot({ path: info.outputPath('header.png') })
    // Both panels open beside the chat leave the bar the least room; over a narrow chat they
    // cover it instead.
    if (await page.locator('.awr-chat--narrow').count()) return
    for (const name of ['Show chats', 'Show files']) {
      const button = page.getByRole('button', { name, exact: true })
      if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click()
      await expect(button).toHaveAttribute('aria-pressed', 'true')
    }
    await expect.poll(() => faults(page)).toEqual([])
    await page.screenshot({ path: info.outputPath('panels.png') })
  })
}

test('a wide header shows the whole line, a phone on its side the parts that fit', async ({
  page,
}) => {
  await open(page, 1440, 900)
  const chats = page.getByRole('button', { name: 'Show chats', exact: true })
  if ((await chats.getAttribute('aria-pressed')) === 'true') await chats.click()
  await expect.poll(() => shown(page)).toBe(4)
  await page.setViewportSize({ width: 844, height: 390 })
  await expect.poll(() => shown(page)).toBeLessThan(4)
  expect(await faults(page)).toEqual([])
})
