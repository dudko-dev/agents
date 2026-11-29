import type { Page } from '@playwright/test'
import { discPng } from '../tests/helpers/files.ts'
import { expect, test } from './test.ts'
import { connectGoogle, mockGemini, plan, type GeminiCall, type GeminiReply } from './providers.ts'

/**
 * What a turn DID reaches the next turn: the core's runner keeps a record of it - `[done: ...]` -
 * on the assistant's message in the session memory, and the next turn's planner reads it in its
 * CONVERSATION SO FAR. In the BUILT app, with only Gemini's HTTP answers scripted: a turn makes a
 * picture with the attached photo as its reference, the next asks whether the photo was passed -
 * and its planner is shown, from the runner and not from any answer, that it was.
 */

const photo = discPng()
const made64 = Buffer.from(discPng(64)).toString('base64')

const savedPath = (c: GeminiCall) => /also saved as (\/attachments\/[^)\s]+)/.exec(c.user)?.[1]
const ASKED = 'Did you pass my photo, or describe it in words?'

const script = (c: GeminiCall): GeminiReply => {
  if (c.model.includes('image')) return { image: made64 }
  const second = c.user.includes(ASKED)
  if (c.stage === 'planner') {
    // The question needs no tool: the answering stage writes the answer from the conversation.
    return second
      ? { text: JSON.stringify({ thought: 'From the conversation.', steps: [] }) }
      : plan('Make the picture')
  }
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  if (c.stage === 'executor') {
    if (c.functionResponses.length) return { text: 'Made.' }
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
  // The first answer is vague on purpose: the record, not the answer, is what the next turn trusts.
  if (second) return { text: 'Yes - your photo went with the prompt.' }
  return { text: /\/media\/image-/.test(c.user) ? 'Here you are.' : 'No picture.' }
}

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()

test('the next turn’s planner reads what the turn did: generate_image, the picture, and that the reference photo was used', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page
    .locator('.awr-composer2 input[type="file"]')
    .setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: Buffer.from(photo) })
  await send(page, 'Make a picture of me riding a dinosaur')
  await expect(answer(page)).toHaveText('Here you are.')
  await expect(page.locator('.awr-msg--assistant img.awr-media__img').last()).toBeVisible()

  await send(page, ASKED)
  await expect(answer(page)).toHaveText('Yes - your photo went with the prompt.')

  const planners = calls.filter((c) => c.stage === 'planner')
  expect(planners).toHaveLength(2)
  // The record, on the first answer, as the runner wrote it - the picture's path and the reference.
  const record =
    /\[done: generate_image → (\/media\/image-[0-9a-f]+\.png) \(reference (\/attachments\/[^ ]+) used\)\]/.exec(
      planners[1].user,
    )
  expect(record, planners[1].user).not.toBeNull()
  expect(record![2]).toBe('/attachments/me.png')
  expect(planners[1].user).toContain('assistant: Here you are.\n[done: generate_image')
  // The one sentence that says what such a line is, next to the conversation - never in the
  // system prompt, and not in the first turn's prompt (there was no record yet).
  expect(planners[1].user).toContain("is the runner's own record of what that turn actually did")
  expect(planners[1].system).not.toContain('[done:')
  expect(planners[0].user).not.toContain('[done:')
  // The answering stage of the second turn reads it too.
  const answering = calls.filter((c) => c.stage === 'synthesizer').at(-1)!
  expect(answering.user).toContain(record![0])

  // Nothing of it is shown to the person: the transcript is the UI's own.
  await expect(page.locator('.awr-msg__bubble', { hasText: '[done:' })).toHaveCount(0)
})
