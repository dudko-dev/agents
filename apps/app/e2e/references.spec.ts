import type { Page, Route } from '@playwright/test'
import { discPng } from '../tests/helpers/files.ts'
import { expect, test } from './test.ts'
import {
  CORS,
  connectGoogle,
  fixture,
  mockChatApi,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'

/**
 * "A picture of me riding a dinosaur" with a photo attached, in the BUILT app: the real agent and
 * provider SDKs, only the providers' HTTP answers scripted. The composer saves the photo under
 * /attachments and names its path in the message; the scripted executor passes that path in
 * generate_image's `images`. An image model that takes reference pictures (Gemini's) gets the
 * photo in the image request itself; one that takes none (DALL·E 3) makes the picture from the
 * text, and the tool's result - what the model reads - and the answer say the photo was not used.
 */

const photo = discPng()
const photo64 = Buffer.from(photo).toString('base64')
const made64 = Buffer.from(discPng(64)).toString('base64')

/** The path the message gave the attached picture: "(also saved as /attachments/…)". */
const savedPath = (c: GeminiCall) => /also saved as (\/attachments\/[^)\s]+)/.exec(c.user)?.[1]
const lastResult = (c: GeminiCall) => c.functionResponses[c.functionResponses.length - 1]

/** The executor makes the picture with the attached photo as its reference, then answers. */
const ride = (c: GeminiCall): GeminiReply => {
  if (c.model.includes('image')) return { image: made64 }
  if (c.stage === 'planner') return plan('Make the picture')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  if (c.stage === 'executor') {
    const last = lastResult(c)
    if (last) return { text: 'Made.' }
    const path = savedPath(c)
    return path
      ? {
          call: {
            name: 'generate_image',
            args: { prompt: 'The person in the picture, riding a dinosaur', images: [path] },
          },
        }
      : { text: 'No photo.' }
  }
  return { text: /\/media\/image-/.test(c.user) ? 'Here you are on a dinosaur.' : 'No picture.' }
}

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const attach = (page: Page, name: string, content: Uint8Array) =>
  page
    .locator('.awr-composer2 input[type="file"]')
    .setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from(content) })
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const refsLine = (page: Page) => page.locator('.awr-msg--assistant .awr-media__refs').last()

test('a picture of "me": the attached photo goes to the image model WITH the prompt, by its path - no card, a line under the picture names it', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, ride)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await attach(page, 'me.png', photo)
  await send(page, 'Make a picture of me riding a dinosaur')
  await expect(answer(page)).toHaveText('Here you are on a dinosaur.')
  // Making it asked nothing (the app's rule for generate_image; reading the photo is part of it).
  await expect(page.locator('.awr-approval')).toHaveCount(0)

  // The message named where the photo is; the instruction and the tool said to pass it.
  const executor = calls.find((c) => c.stage === 'executor')!
  expect(executor.user).toContain('- picture "me.png" (also saved as /attachments/me.png)')
  expect(executor.system).toContain("pass that picture's path in generate_image's images")
  expect(executor.system).toContain('The image model "Nano Banana 2" sees the picture')

  // The image request itself: the prompt, and the photo as an input picture - its very bytes.
  const made = calls.filter((c) => c.model.includes('image'))
  expect(made.map((c) => c.model)).toEqual(['gemini-3.1-flash-image'])
  expect(made[0].user).toContain('The person in the picture, riding a dinosaur')
  expect(made[0].images).toEqual(['image/png'])
  expect(made[0].raw).toContain(photo64)

  // What the language model read back: the path and that it was used - never the bytes.
  const after = calls.filter((c) => c.stage === 'executor' && c.functionResponses.length)
  const result = JSON.stringify(lastResult(after[0]).response)
  expect(result).toContain('"used":true')
  expect(result).toContain('/attachments/me.png')
  expect(result).not.toContain(photo64.slice(0, 40))

  // The answer: the picture, and under it which reference it was made with.
  const picture = page.locator('.awr-msg--assistant img.awr-media__img').last()
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(64)
  await expect(refsLine(page)).toHaveText('Reference: me.png')
  await expect(refsLine(page)).toHaveAttribute('title', '/attachments/me.png')

  // Settings → Images says what leaves with such a picture.
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Images' }).click()
  await expect(page.getByTestId('image-references')).toHaveText(
    'For a picture of you or of something you show (an attached photo, a picture in your files), the assistant sends that picture to Google AI with the prompt, so that the result looks like it.',
  )
})

/** OpenAI: the model list, and its images API answering with one picture (b64_json). */
const mockOpenAIImages = async (page: Page) => {
  const api = await mockChatApi(page, 'https://api.openai.com/v1', fixture('openai-models.json'))
  const images: { path: string; body: string }[] = []
  // Registered after the listing's route: it answers these first.
  await page.route('https://api.openai.com/v1/images/**', async (route: Route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: { ...CORS, 'access-control-allow-headers': '*' },
      })
    images.push({ path: new URL(req.url()).pathname, body: req.postData() ?? '' })
    return route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS },
      body: JSON.stringify({ created: 1, data: [{ b64_json: made64 }] }),
    })
  })
  return { api, images }
}

test('an image model that takes no reference pictures (DALL·E 3): made from the text, and the result and the answer say the photo was not used', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, ride)
  const openai = await mockOpenAIImages(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  // OpenAI for the pictures only: the roles stay on Google.
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="openai"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill('sk-openai-test-key')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  const across = page.getByTestId('across').getByRole('switch', { name: 'Auto across providers' })
  await across.click()
  await expect(across).not.toBeChecked()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Images' }).click()
  await page.getByTestId('image-provider').selectOption('openai')
  await page.getByTestId('image-model').selectOption('dall-e-3')
  await expect(page.getByTestId('image-references')).toHaveText(
    'This image model works from words alone: it cannot use a photo you attach, so a picture of you will not look like you.',
  )
  await page.getByRole('button', { name: 'Back to the chat' }).click()

  await attach(page, 'me.png', photo)
  await send(page, 'Make a picture of me riding a dinosaur')
  await expect(answer(page)).toHaveText('Here you are on a dinosaur.')

  // The instruction said so before anything was made.
  const executor = calls.find((c) => c.stage === 'executor')!
  expect(executor.system).toContain('takes no reference pictures: it works from words alone')
  // One request, to generations (not edits), with the prompt and nothing of the photo.
  expect(openai.images.map((r) => r.path)).toEqual(['/v1/images/generations'])
  expect(openai.images[0].body).toContain('The person in the picture, riding a dinosaur')
  expect(openai.images[0].body).not.toContain(photo64.slice(0, 40))
  expect(calls.filter((c) => c.model.includes('image'))).toHaveLength(0)
  // What the model read back says plainly that the picture was not sent.
  const after = calls.filter((c) => c.stage === 'executor' && c.functionResponses.length)
  const result = JSON.stringify(lastResult(after[0]).response)
  expect(result).toContain('"used":false')
  expect(result).toContain('was NOT sent')
  expect(result).toContain('made from the text prompt alone')
  await expect(refsLine(page)).toHaveText(
    'Not used - this image model takes no reference pictures: me.png',
  )
})

test('a phone (390 px): the picture and its reference line fit without sideways scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 760 })
  await mockGemini(page, ride)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await attach(page, 'a photo of me with a rather long name, taken on holiday.png', photo)
  await send(page, 'Make a picture of me riding a dinosaur')
  await expect(answer(page)).toHaveText('Here you are on a dinosaur.')
  await expect(refsLine(page)).toContainText('Reference: a_photo_of_me_with_a_rather_long_name')
  expect(await sidewaysScroll(page)).toBe(0)
  const box = (await refsLine(page).boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(390)
})
