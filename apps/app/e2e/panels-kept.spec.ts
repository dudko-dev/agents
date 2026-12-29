import { connectGoogle, mockGemini } from './providers.ts'
import { expect, test } from './test.ts'
import { fileRow } from './listed.ts'

/**
 * What the app remembers of the chat's side panels on this device: the widths a person set and the
 * folders of the Files panel they closed - read again after a reload.
 */

test.use({ viewport: { width: 1280, height: 800 } })

test('a panel width and a closed folder are kept across a reload', async ({ page }) => {
  await mockGemini(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Show files' }).click()
  await page.getByTestId('workspace-upload').setInputFiles({
    name: 'note.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('a note'),
  })
  await expect(fileRow(page, '/uploads/note.txt')).toBeVisible()
  const panel = page.locator('.awr-chat__files')
  const width = () => panel.evaluate((el) => getComputedStyle(el).width)
  const handle = page.getByRole('separator', { name: 'Resize the files panel' })
  await handle.focus()
  await page.keyboard.press('Shift+ArrowLeft')
  await expect.poll(width).toBe('364px')
  const uploads = page.locator('.awr-filelist__folderhead[data-path="/uploads"]')
  await uploads.click()
  await expect(uploads).toHaveAttribute('aria-expanded', 'false')

  await page.reload()
  await page.getByRole('button', { name: 'Show files' }).click()
  await expect(uploads).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(width).toBe('364px')
  // A double click puts the default back, and that is kept too.
  await handle.dblclick()
  await expect.poll(width).toBe('300px')
  await page.reload()
  await page.getByRole('button', { name: 'Show files' }).click()
  await expect.poll(width).toBe('300px')
})
