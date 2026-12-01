import type { Page } from '@playwright/test'
import { discPng } from '../tests/helpers/files.ts'
import { expect, test } from './test.ts'
import {
  atRest,
  connectGoogle,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'

/**
 * "Generate an image or draw it?" - the assistant's question with two buttons (the core's
 * ask_user, the React package's card) in the BUILT app: the real agent and provider SDK, only
 * the provider's HTTP answers are scripted. The scripted executor asks as the instruction tells
 * it to, then does what the tool's result says was chosen: `generate_image` (a PNG in /media from
 * the image model) or `fs_write` of an SVG into /media. Also run under the site's CSP
 * (`test:e2e:site`).
 */

const png64 = Buffer.from(discPng()).toString('base64')
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="20" fill="#f97316"/></svg>'
const ASK = {
  question: 'How should I make the picture?',
  options: [
    {
      label: 'Generate an image',
      description: 'Made by Nano Banana 2 with your key; uses its image quota',
    },
    { label: 'Draw it as SVG', description: 'A vector illustration; no image quota' },
  ],
}

/** What the last tool told the executor (the newest function response). */
const lastResult = (c: GeminiCall) => c.functionResponses[c.functionResponses.length - 1]

const pictures = (c: GeminiCall): GeminiReply => {
  if (c.model.includes('image')) return { image: png64 }
  if (c.stage === 'planner') return plan('Make the picture')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  if (c.stage === 'executor') {
    const last = lastResult(c)
    if (!last) return { call: { name: 'ask_user', args: ASK } }
    if (last.name !== 'ask_user') return { text: 'Made.' }
    const told = JSON.stringify(last.response)
    if (told.includes('Generate an image'))
      return { call: { name: 'generate_image', args: { prompt: 'An orange fox' } } }
    return { call: { name: 'fs_write', args: { path: '/media/fox.svg', content: SVG } } }
  }
  return { text: /\/media\/(image-|fox\.svg)/.test(c.user) ? 'Here is your fox.' : 'No picture.' }
}

const start = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
}
const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const card = (page: Page) => page.locator('.awr-question')
/** Every file of the workspace, read from its database (the app's own: `agent-app-files`). */
const workspacePaths = (page: Page) =>
  page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'agent-app-files')) return []
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('agent-app-files')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      if (!db.objectStoreNames.contains('files')) return []
      return await new Promise<string[]>((resolve, reject) => {
        const all = db.transaction('files').objectStore('files').getAllKeys()
        // Keys are `<volume>:<path>`.
        all.onsuccess = () =>
          resolve((all.result as unknown[]).map((k) => String(k).replace(/^[^:/]*:/, '')).sort())
        all.onerror = () => reject(all.error)
      })
    } finally {
      db.close()
    }
  })

test('a picture: the assistant asks with two buttons; "Generate" makes it with the image model, "Draw" writes an SVG into /media', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, pictures)
  await start(page)
  await send(page, 'Make me a picture of a fox')

  const q = card(page)
  await expect(q).toBeVisible()
  // The instruction told the model how to ask - the image model by name - and it has the tool.
  const executor = calls.find((c) => c.stage === 'executor')!
  expect(executor.tools).toContain('ask_user')
  expect(executor.system).toContain('ask them ONCE with ask_user')
  expect(executor.system).toContain('the image model "Nano Banana 2"')
  await expect(q.locator('.awr-question__lead')).toHaveText('The assistant asks you')
  await expect(q.locator('.awr-question__text')).toHaveText('How should I make the picture?')
  await expect(q.locator('.awr-question__label')).toHaveText([
    'Generate an image',
    'Draw it as SVG',
  ])
  await expect(q.getByRole('button', { name: 'Skip' })).toBeVisible()
  await expect(q.locator('.awr-question__expiry')).toContainText(
    'If you do not answer, the assistant decides by itself in',
  )

  await q.getByRole('button', { name: /Generate an image/ }).click()
  await expect(answer(page)).toHaveText('Here is your fox.')
  await expect(q).toHaveCount(0)
  expect(calls.filter((c) => c.model.includes('image')).map((c) => c.model)).toEqual([
    'gemini-3.1-flash-image',
  ])
  await expect.poll(() => workspacePaths(page)).toEqual([expect.stringMatching(/^\/media\/image-/)])

  // Draw: the SVG is a write, so the default mode (ask before writes) asks for it first.
  await send(page, 'Another fox, please')
  await expect(q).toBeVisible()
  await q.getByRole('button', { name: /Draw it as SVG/ }).click()
  const consent = page.locator('.awr-approval').filter({ hasText: 'fs_write' })
  await expect(consent).toBeVisible()
  await consent.getByRole('button', { name: 'Allow once' }).click()
  await expect(answer(page)).toHaveText('Here is your fox.')
  expect(calls.filter((c) => c.model.includes('image'))).toHaveLength(1)
  await expect.poll(() => workspacePaths(page)).toContain('/media/fox.svg')
})

test('the picture made goes back to the model once, inline in the generate_image result - the next request only, and the files and answer as before', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, pictures)
  await start(page)
  await send(page, 'Make me a picture of a fox')
  await card(page)
    .getByRole('button', { name: /Generate an image/ })
    .click()
  await expect(answer(page)).toHaveText('Here is your fox.')
  // The picture is shown in the chat as before (the React package's file chip / image).
  await expect.poll(() => workspacePaths(page)).toEqual([expect.stringMatching(/^\/media\/image-/)])
  const chat = calls.filter((c) => !c.model.includes('image'))
  const at = chat.findIndex(
    (c) => c.stage === 'executor' && lastResult(c)?.name === 'generate_image',
  )
  expect(at).toBeGreaterThan(0)
  // That request carries the picture inline, in the function response of generate_image (the
  // provider's multimodal function response), with the path the tool returned.
  const seen = chat[at]
  const result = lastResult(seen) as {
    name: string
    response: { content?: string }
    parts?: { inlineData?: { mimeType: string; data: string } }[]
  }
  const inline = [...(result.parts ?? []).map((p) => p.inlineData), ...seen.inline].filter(Boolean)
  expect(inline).toContainEqual({ mimeType: 'image/png', data: png64 })
  expect(JSON.stringify(result.response)).toContain('/media/image-')
  // No other request carries it: not the answer, not the next turn.
  // (The next turn's executor asks again, as the script does: its card is the signal.)
  await send(page, 'Another fox, please')
  await expect(card(page)).toBeVisible()
  const others = calls.filter((c) => !c.model.includes('image') && c !== seen)
  expect(others.length).toBeGreaterThan(3)
  for (const c of others) expect(c.raw.includes(png64)).toBe(false)
})

test('Settings → Images: "When I ask for a picture" - Ask me by default, Always draw and Always generate change what the assistant is told', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, (c) =>
    c.stage === 'planner' ? plan('Answer') : { text: 'Hello.' },
  )
  await start(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Images' }).click()
  const choice = page.getByTestId('image-pictures')
  await expect(choice.locator('legend')).toHaveText('When I ask for a picture')
  const ask = choice.getByLabel('Ask me')
  const draw = choice.getByLabel('Always draw')
  const generate = choice.getByLabel('Always generate')
  await expect(ask).toBeChecked()
  // Every control of Settings is at least 40 px tall.
  for (const option of await choice.locator('.choice__option').all()) {
    expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(40)
  }

  await draw.check()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'Hi')
  await expect(answer(page)).toHaveText('Hello.')
  const drawn = calls.filter((c) => c.stage === 'executor').at(-1)!
  expect(drawn.system).toContain('do not ask how: draw it yourself as SVG')
  expect(drawn.system).not.toContain('ask them ONCE with ask_user')

  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByTestId('image-pictures').getByLabel('Always draw')).toBeChecked()
  await generate.check()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'Hi again')
  await expect(answer(page)).toHaveText('Hello.')
  const generated = calls.filter((c) => c.stage === 'executor').at(-1)!
  expect(generated.system).toContain(
    'make it with generate_image (the image model "Nano Banana 2") without asking how',
  )

  // Kept for the next visit.
  await page.reload()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Images' }).click()
  await expect(page.getByTestId('image-pictures').getByLabel('Always generate')).toBeChecked()
  // Without an image model there is no choice to make: it always draws.
  await page.getByTestId('image-provider').selectOption('')
  await expect(page.getByTestId('image-pictures')).toHaveCount(0)
})

for (const width of [390, 320]) {
  test(`a phone (${width} px): the question card fits without sideways scroll, every target at least 40 px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 760 })
    await mockGemini(page, pictures)
    await start(page)
    await send(page, 'Make me a picture of a fox')
    const q = card(page)
    await expect(q).toBeVisible()
    // Measured at rest: while the card comes in, its scale leaves a target a hair under 40 px.
    await atRest(page)
    expect(await sidewaysScroll(page)).toBe(0)
    const box = (await q.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    for (const target of await q.locator('button').all()) {
      const b = (await target.boundingBox())!
      expect(b.height).toBeGreaterThanOrEqual(40)
      expect(b.x + b.width).toBeLessThanOrEqual(width)
    }
    // One option under the other.
    const [first, second] = await q.locator('.awr-question__option').all()
    expect((await second.boundingBox())!.y).toBeGreaterThan((await first.boundingBox())!.y)
    await q.getByRole('button', { name: /Draw it as SVG/ }).click()
    await expect(page.locator('.awr-approval').filter({ hasText: 'fs_write' })).toBeVisible()
  })
}
