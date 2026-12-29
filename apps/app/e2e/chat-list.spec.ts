import { expect, test } from './test.ts'
import { connectGoogle, mockGemini } from './providers.ts'
import { putChats } from './saved.ts'

// In the chat list the open chat and the one under the pointer never look the same.
for (const appearance of ['dark', 'light'] as const) {
  test(`the open chat stands out beside a hovered one (${appearance})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: appearance })
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockGemini(page, () => ({ text: 'Hi.' }))
    await page.goto('./')
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await expect(page.locator('.awr-composer2__input')).toBeVisible()
    await putChats(
      page,
      ['Holiday plans', 'Quarterly report'].map((title, i) => ({
        id: `c${i}`,
        title,
        createdAt: 1_700_000_000_000 + i,
        updatedAt: 1_700_000_000_000 + i,
        messages: [{ id: `m${i}`, role: 'user', content: title }],
      })),
    )
    await page.reload()
    await expect(page.locator('.awr-composer2__input')).toBeVisible()
    const rows = page.locator('.awr-history__item')
    if ((await rows.count()) === 0) await page.getByRole('button', { name: 'Show chats' }).click()
    const open = rows.filter({ hasText: 'Holiday plans' })
    const other = rows.filter({ hasText: 'Quarterly report' })
    await open.locator('.awr-history__open').click()
    await expect(open).toHaveClass(/is-active/)
    await other.hover()
    const look = (el: Element) => ({
      fill: getComputedStyle(el).backgroundColor,
      bar: getComputedStyle(el, '::before').width,
      weight: getComputedStyle(el.querySelector('.awr-history__title')!).fontWeight,
    })
    await expect
      .poll(async () => (await open.evaluate(look)).fill !== (await other.evaluate(look)).fill)
      .toBe(true)
    expect((await open.evaluate(look)).bar).toBe('3px')
    expect((await other.evaluate(look)).bar).not.toBe('3px')
    expect((await open.evaluate(look)).weight).toBe('600')
    expect((await other.evaluate(look)).weight).not.toBe('600')
  })
}
