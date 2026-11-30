import { expect, test, type Page } from '@playwright/test'
import { mockGemini, plan } from './gemini.ts'

/**
 * The message box's limit in the demo (`<AgentComposer longText={{ maxInputChars: 4000 }}>`):
 * typing stops at it, a counter shows near it, a paste that fits is text, a paste that would go
 * over it is the WHOLE text as an attachment chip - and the model gets its beginning and its path.
 */

const MAX = 4000

const openWithKey = async (page: Page) => {
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })

/** A real Ctrl+V of `text` from the clipboard (the browser's own paste: a trusted event). */
const paste = async (page: Page, text: string) => {
  await page.evaluate((t) => navigator.clipboard.writeText(t), text)
  await box(page).focus()
  await page.keyboard.press('ControlOrMeta+V')
}

/** `n` numbered lines of 50 characters with their breaks, the last one a marker. */
const longText = (n: number) =>
  Array.from(
    { length: n - 1 },
    (_, i) => `line ${String(i + 1).padStart(4, '0')} ${'·'.repeat(39)}`,
  )
    .concat('THE-END-OF-THE-PASTE')
    .join('\n')

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
})

test('typing stops at the limit; the counter shows from 90% and says when the box is full', async ({
  page,
}) => {
  await openWithKey(page)
  await expect(box(page)).toHaveAttribute('maxlength', String(MAX))
  await box(page).fill('a'.repeat(3000))
  await expect(page.locator('.awr-composer2__count')).toHaveCount(0)
  await box(page).fill('a'.repeat(3650))
  await expect(page.locator('.awr-composer2__count')).toHaveText('3,650 / 4,000')
  await expect(page.locator('.awr-composer2__count')).not.toHaveClass(/is-full/)
  await box(page).fill('a'.repeat(MAX - 3))
  await box(page).press('End')
  await page.keyboard.type('bcdefgh')
  await expect(box(page)).toHaveValue('a'.repeat(MAX - 3) + 'bcd')
  await expect(page.locator('.awr-composer2__count')).toHaveText('4,000 / 4,000')
  await expect(page.locator('.awr-composer2__count')).toHaveClass(/is-full/)
  await expect(page.locator('.awr-composer2__sr')).toHaveText(/The message is full: 4,000/)
  await expect(page.locator('.awr-files .awr-file')).toHaveCount(0)
})

test('a paste that fits is text; one character over becomes a chip and leaves the box as it was', async ({
  page,
}) => {
  await openWithKey(page)
  await box(page).fill('x'.repeat(3000))
  await box(page).press('End')
  await paste(page, 'y'.repeat(1000))
  await expect(box(page)).toHaveValue('x'.repeat(3000) + 'y'.repeat(1000))
  await expect(page.locator('.awr-files .awr-file')).toHaveCount(0)

  await box(page).fill('x'.repeat(3000))
  await box(page).press('End')
  await paste(page, 'z'.repeat(1001))
  await expect(box(page)).toHaveValue('x'.repeat(3000))
  const chip = page.locator('.awr-files .awr-file')
  await expect(chip).toHaveCount(1)
  await expect(chip.locator('.awr-file__name')).toHaveText(/^pasted-\d{4}-\d\d-\d\d-\d{6}\.txt$/)
  await expect(chip.locator('.awr-file__note')).toHaveText('Pasted text · 1,001 characters')

  // A real `paste` event with clipboardData text, too long for an empty box: the same.
  await chip.getByRole('button', { name: /Remove/ }).click()
  await box(page).fill('')
  const prevented = await box(page).evaluate((el, n) => {
    const data = new DataTransfer()
    data.setData('text/plain', 'p'.repeat(n))
    const e = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    el.dispatchEvent(e)
    return e.defaultPrevented
  }, MAX + 1)
  expect(prevented).toBe(true)
  await expect(chip.locator('.awr-file__note')).toHaveText('Pasted text · 4,001 characters')
  await expect(box(page)).toHaveValue('')
})

test('what the model gets for a pasted text: its beginning and its path, never the whole; the file is in the workspace', async ({
  page,
}) => {
  const calls = await mockGemini(page, (c) =>
    c.stage === 'planner' ? plan('Summarise the text') : { text: 'A list of numbered lines.' },
  )
  await openWithKey(page)
  const text = longText(400)
  await paste(page, text)
  await expect(page.locator('.awr-files .awr-file__note')).toHaveText(
    `Pasted text · ${text.length.toLocaleString('en-US')} characters`,
  )
  const name = (await page.locator('.awr-files .awr-file__name').textContent()) as string
  await box(page).fill('What is this?')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble')).toHaveText(
    'A list of numbered lines.',
  )

  const path = `/attachments/${name}`
  expect(calls.length).toBeGreaterThan(0)
  for (const c of calls) {
    expect(c.user, 'the end of the paste never reaches the model').not.toContain(
      'THE-END-OF-THE-PASTE',
    )
  }
  const planner = calls.find((c) => c.stage === 'planner')!
  expect(planner.user).toContain('line 0001 ')
  expect(planner.user).not.toContain('line 0081 ')
  expect(planner.user).toContain(`the whole text: ${path}`)
  expect(planner.user).toMatch(/read on with fs_read from line 81/)

  // The sent message shows its chip; the whole text is the workspace's.
  await expect(page.locator('.awr-msg--user')).toContainText(name)
  await page.getByRole('button', { name: 'Show files' }).click()
  await expect(page.locator('.awr-filelist__path')).toContainText([path])
})
