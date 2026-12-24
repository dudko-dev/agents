import { connectGoogle, mockGemini } from './providers.ts'
import { expect, test } from './test.ts'
import { savedSettings } from './saved.ts'

/**
 * A choice made right before a reload is there after it. The new storage writes a moment after the
 * click, so the reload can come first: a stricter choice lost would leave the page looser than the
 * person chose. Here the reload always comes first.
 */
test('a stricter approval mode chosen right before a reload is there after it', async ({
  page,
}) => {
  await mockGemini(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  const mode = page.locator('.awr-mode')
  await expect(mode).toHaveClass(/awr-mode--ask-writes/)

  // The new storage writes the settings under this lock: held, nothing of them arrives while this
  // page lives. The old storage writes at the click and never asks for it.
  await page.evaluate(
    () =>
      new Promise<void>((held) => {
        void navigator.locks.request('agent-store:agent-app-store:settings', () => {
          held()
          return new Promise(() => {})
        })
      }),
  )
  await mode.click()
  await page.getByRole('menuitemradio', { name: /^Read only/ }).click()
  await expect(mode).toHaveClass(/awr-mode--read-only/)

  await page.reload()
  await expect(mode).toHaveClass(/awr-mode--read-only/)
  expect((await savedSettings(page)).approvalMode).toBe('read-only')
})
