// Another screen over the chat (Settings, the models) does not end what goes on in it: an answer
// being written is finished, a message typed and not sent is still there, the address is the
// chat's again.
import { expect, test } from './test.ts'
import { connectGoogle, mockGemini, plan } from './providers.ts'
import { savedChats } from './saved.ts'

const box = (page: import('@playwright/test').Page) =>
  page.getByRole('textbox', { name: 'Message' })

const LONG = Array.from({ length: 60 }, (_, i) => `Bed number ${i + 1} is empty.`).join('\n\n')

test('an answer goes on while Settings is open', async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const { calls } = await mockGemini(page, (c) =>
    c.stage === 'planner'
      ? plan('Look at the garden')
      : c.stage === 'executor'
        ? { text: 'Three tulips.', waitFor: held }
        : { text: `${LONG}\n\nThere are three tulips in the garden.` },
  )
  await page.goto('/app/')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await box(page).fill('What grows in the garden?')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible()
  await expect.poll(() => calls.filter((c) => c.stage === 'executor').length).toBe(1)

  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await expect(box(page)).toBeHidden()
  await page.getByRole('tab', { name: 'Models' }).click()
  release()
  await expect.poll(() => calls.filter((c) => c.stage === 'synthesizer').length).toBeGreaterThan(0)
  await page.goBack()
  // At its end, as if it had been watched.
  await expect(page.getByText('There are three tulips in the garden.')).toBeInViewport()
  await expect(page.getByText('Interrupted')).toHaveCount(0)
  await expect(page).toHaveURL(/\/app\/chat\//)
  // ... and it is in the saved chat.
  await expect.poll(async () => JSON.stringify(await savedChats(page))).toContain('three tulips in')
  await page.reload()
  await expect(page.getByText('There are three tulips in the garden.')).toBeVisible()
})

test('a message typed and not sent is there after Settings; Close asks nothing about it', async ({
  page,
}) => {
  await mockGemini(page)
  await page.goto('/app/')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await box(page).fill('Half a thought')
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  page.on('dialog', (d) => {
    throw new Error(`asked: ${d.message()}`)
  })
  await page.keyboard.press('Escape')
  await expect(box(page)).toHaveValue('Half a thought')
  await expect(box(page)).toBeFocused()
})
