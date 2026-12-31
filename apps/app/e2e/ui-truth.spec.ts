// What the screens say is what happens: found by going through every control of the app
// (2026-12-25). Each test is one thing the app once said, lost or did wrongly.
import type { Page } from '@playwright/test'
import { startLocalMcpServer } from './servers.ts'
import { expect, test } from './test.ts'
import {
  DEEPSEEK_API,
  chipLabel,
  connectGoogle,
  fixture,
  mockChatApi,
  mockGemini,
  plan,
} from './providers.ts'

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}
const start = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
}
const settings = async (page: Page, tab: string) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: tab }).click()
}
const attach = (page: Page, name: string) =>
  page
    .locator('.awr-composer2 input[type="file"]')
    .first()
    .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') })

test('an attached file waits while Settings is open, under its own name', async ({ page }) => {
  const { calls } = await mockGemini(page)
  await start(page)
  await attach(page, 'отчёт за декабрь.csv')
  await expect(page.locator('.awr-file')).toHaveCount(1)
  await settings(page, 'Models')
  await page.goBack()
  await expect(page.locator('.awr-file')).toHaveCount(1)
  await send(page, 'What is in it?')
  await expect(page.getByText('Hello.').last()).toBeVisible()
  expect(JSON.stringify(calls)).toContain('/attachments/отчёт_за_декабрь.csv')
})

test('one model for the whole chat: no other model is shown as in use', async ({ page }) => {
  await mockGemini(page)
  await mockChatApi(page, DEEPSEEK_API, fixture('deepseek-models.json'))
  await start(page)
  await settings(page, 'Providers')
  await page.locator('[data-provider="deepseek"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill('sk-deepseek-test-key')
  await page.getByRole('button', { name: 'Connect' }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await chipLabel(page).click()
  await page.getByRole('group', { name: 'DeepSeek' }).getByRole('menuitemradio').first().click()
  await settings(page, 'Providers')
  await page.locator('[data-provider="google"]').getByRole('button', { name: 'Models' }).click()
  await expect(page.getByTestId('tiers-single')).toContainText('The chat is set to DeepSeek')
  await expect(page.locator('.tier__here')).toHaveCount(0)
})

test('Back in the browser does not stop an answer on its way', async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let hold = false
  await mockGemini(page, (c) =>
    c.stage === 'planner'
      ? plan('Look')
      : c.stage === 'executor'
        ? { text: 'Looked.', ...(hold ? { waitFor: held } : {}) }
        : { text: hold ? 'The second answer.' : 'The first answer.' },
  )
  await start(page)
  await send(page, 'One')
  await expect(page.getByText('The first answer.')).toBeVisible()
  await page.getByRole('button', { name: 'New chat' }).first().click()
  hold = true
  await send(page, 'Two')
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible()
  await expect(page).toHaveURL(/\/chat\//)
  // Back is Back: the chat before is shown, and the answer goes on in its own.
  await page.goBack()
  await expect(page.getByText('The first answer.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stop' })).toBeHidden()
  release()
  await page.goForward()
  await expect(page.getByText('The second answer.')).toBeVisible()
  await expect(page.getByText('Interrupted')).toHaveCount(0)
})

test('an MCP server that was down when the app opened connects once it is up', async ({ page }) => {
  await mockGemini(page)
  const server = await startLocalMcpServer({ cors: '*' })
  try {
    let down = false
    await page.route(`${new URL(server.url).origin}/**`, (route) =>
      down ? route.abort('connectionrefused') : route.continue(),
    )
    await start(page)
    await settings(page, 'MCP servers')
    await page.getByRole('button', { name: 'Add a server' }).click()
    const form = page.getByTestId('mcp-form')
    await form.getByLabel('Address').fill(server.url)
    await form.getByLabel('Name (optional)').fill('late')
    await form.getByRole('button', { name: 'Connect' }).click()
    const status = page.locator('[data-mcp="late"]').getByRole('status')
    await expect(status).toContainText('Connected')
    down = true
    await page.reload()
    await settings(page, 'MCP servers')
    await expect(status).toHaveText('Not connected')
    down = false
    // By itself: nothing is pressed.
    await expect(status).toContainText('Connected', { timeout: 20_000 })
  } finally {
    await server.close()
  }
})

test('"Choose another model" is still under the answer after a look at the models', async ({
  page,
}) => {
  await mockGemini(page, () => ({
    error: { status: 404, message: 'models/x is not found', status_word: 'NOT_FOUND' },
  }))
  await start(page)
  await send(page, 'Hi')
  const note = page.locator('.unavailable')
  await expect(note).toBeVisible()
  await note.getByRole('button').first().click()
  await expect(note).toBeHidden()
  await page.goBack()
  await expect(note).toBeVisible()
})

test('a Google key that is wrong is said to be wrong', async ({ page }) => {
  await page.route('https://generativelanguage.googleapis.com/**', (route) =>
    route.fulfill({
      status: 400,
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      json: {
        error: {
          code: 400,
          message: 'API key not valid. Please pass a valid API key.',
          status: 'INVALID_ARGUMENT',
          details: [{ reason: 'API_KEY_INVALID', domain: 'googleapis.com' }],
        },
      },
    }),
  )
  await page.goto('./')
  await connectGoogle(page)
  await expect(page.getByRole('alert')).toContainText('did not accept the key (400)')
})

test('/think with a level the model does not have keeps the text and says which there are', async ({
  page,
}) => {
  await mockGemini(page)
  await start(page)
  await box(page).fill('/think banana')
  await box(page).press('Enter')
  await expect(box(page)).toHaveValue('/think banana')
  await expect(page.getByText(/Set thinking: .*low/)).toBeVisible()
})
