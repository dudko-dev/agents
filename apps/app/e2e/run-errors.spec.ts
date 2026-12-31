import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { startLocalLlm, type LocalLlm, type LocalLlmOptions } from './local-llm.ts'

/**
 * A failed run said for what it was, and a chat moved to a smaller window fitted to it - against
 * the person's own server (`e2e/local-llm.ts`, a real HTTP server on loopback): a small model
 * that answers nothing a plan can be read from, one cut off at the share of a window nobody said,
 * one whose server refuses the prompt for its length; and a long chat switched to a small model
 * in the composer's menu (marked there first), summarised by the model it ran on, then a run that
 * fits. `RUN_ERRORS_RENDERS=<dir>` writes the renders (390 px).
 */

const SMALL = 'gemma-3-4b-it'
const BIG = 'qwen3-235b'

const renders = process.env.RUN_ERRORS_RENDERS
const render = async (page: Page, name: string) => {
  if (!renders) return
  mkdirSync(renders, { recursive: true })
  await page.screenshot({ path: join(renders, `${name}.png`) })
}

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const lastAnswer = (page: Page) => page.locator('.awr-msg--assistant').last()
const chip = (page: Page) => page.locator('.awr-popwrap--model .awr-tchip--btn')
const item = (page: Page, name: string | RegExp) => page.getByRole('menuitemradio', { name })

/** The core's prompted JSON: a plan of no steps, then the answer. */
const answers = (long: string) => (call: { stage: string; user: string }) =>
  call.stage === 'planner'
    ? JSON.stringify({ reply: 'Answering.', plan: [], skills: [] })
    : call.stage === 'synthesizer'
      ? call.user.includes('Ping')
        ? 'Pong.'
        : long
      : 'Summary: the person asked for long essays and got them.'

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

const connect = async (page: Page, baseURL: string, options: LocalLlmOptions) => {
  server = await startLocalLlm({ cors: new URL(baseURL).origin, ...options })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await page.getByLabel('Server address').fill(server.url)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
}

const completion = (model: string, content: string, finish: string) => ({
  id: 'x',
  object: 'chat.completion',
  created: 1,
  model,
  choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finish }],
  usage: { prompt_tokens: 3000, completion_tokens: 256 },
})

test('a small model that writes no plan: it did not follow the format, named', async ({
  page,
  baseURL,
}) => {
  await connect(page, baseURL!, { models: [SMALL], windows: { [SMALL]: 32_768 }, script: () => '' })
  await send(page, 'Пинг')
  await expect(lastAnswer(page)).toContainText(
    `${SMALL} did not follow the agent's format: it wrote no plan the agent could read.`,
  )
  await expect(lastAnswer(page)).not.toContainText('The answer could not be finished')
  await render(page, 'run-error-no-plan')
})

test('a plan cut off at the share of a window the app assumed: enter the window', async ({
  page,
  baseURL,
}) => {
  await connect(page, baseURL!, {
    models: [SMALL],
    respond: (call) =>
      call.stage === 'planner'
        ? { status: 200, body: completion(call.model, '{"reply": "Понг, я', 'length') }
        : undefined,
  })
  await send(page, 'Пинг')
  const said = lastAnswer(page)
  await expect(said).toContainText(`${SMALL} was cut off at`)
  await expect(said).toContainText('4,096-token window, which the app assumed')
  await expect(said).toContainText("set it in this model's fine settings")
  // The planner's cap is the default share of the assumed window.
  expect(server!.calls[0].maxTokens).toBeLessThan(1000)
  await render(page, 'run-error-cut-assumed')
  // The error links straight to the model's fine settings, the window focused.
  await page.getByTestId('run-error-tune').click()
  const window = page.getByTestId('tune-window').getByRole('textbox')
  await expect(window).toBeFocused()
  await expect(page.getByTestId('tune-window')).toContainText('assumed: the server names none')
  await window.fill('128000')
  await page.getByTestId('tune-window').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId('tune-window')).toContainText('Reset to Auto')
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await send(page, 'Пинг')
  await expect.poll(() => server!.calls.filter((c) => c.stage === 'planner').length).toBe(2)
  // The planner's share of the window the person set (128k: 800), not of the assumed 4k (256).
  expect(server!.calls.filter((c) => c.stage === 'planner')[1].maxTokens).toBe(800)
})

test('the server refuses the prompt for its length in a new chat: the instructions alone', async ({
  page,
  baseURL,
}) => {
  await connect(page, baseURL!, {
    models: [SMALL],
    windows: { [SMALL]: 8192 },
    respond: () => ({
      status: 400,
      body: {
        error: {
          message: "This model's maximum context length is 8192 tokens. Please reduce the length.",
          type: 'invalid_request_error',
        },
      },
    }),
  })
  await send(page, 'Пинг')
  const said = lastAnswer(page)
  await expect(said).toContainText("The agent's instructions and tools alone need about")
  await expect(said).toContainText(`more than the window of ${SMALL} holds`)
  // The provider's own text is never shown.
  await expect(said).not.toContainText('maximum context length')
  await render(page, 'run-error-overhead')
})

test('the server refuses every call: what it said, without the key, on the answer and on the step', async ({
  page,
  baseURL,
}) => {
  await connect(page, baseURL!, {
    models: [SMALL],
    windows: { [SMALL]: 32_768 },
    script: () =>
      JSON.stringify({
        reply: 'x',
        plan: ['Say hello'],
        skills: [],
      }),
    respond: (call) =>
      call.stage === 'planner'
        ? undefined
        : {
            status: 400,
            body: { success: false, errors: [{ code: 2019, message: 'Invalid model name' }] },
          },
  })
  await send(page, 'Пинг')
  const said = lastAnswer(page)
  await expect(said.locator('.run-error')).toContainText(
    'answered with an error (400): “Invalid model name”',
  )
  await expect(page.locator('body')).not.toContainText('[provider')
  await page
    .getByText(/^1 step/)
    .last()
    .click()
  await expect(page.locator('.awr-step__blocked')).toContainText('“Invalid model name”')
  await expect(page.locator('body')).not.toContainText('[provider')
  await render(page, 'run-error-server-said')
})

test('a long chat moved to a small model: marked in the menu, summarised by the model it ran on, the next run fits', async ({
  page,
  baseURL,
}) => {
  const long = 'This is a long essay about rivers. '.repeat(1200)
  await connect(page, baseURL!, {
    models: [BIG, SMALL],
    windows: { [BIG]: 1_000_000, [SMALL]: 32_768 },
    script: answers(long),
  })
  await chip(page).click()
  await item(page, new RegExp(`^${BIG}`)).click()
  for (const text of ['Write an essay', 'Write another', 'And one more']) {
    await send(page, text)
    await expect(lastAnswer(page)).toContainText('long essay about rivers', { timeout: 30_000 })
  }
  // The conversation is now far past 85% of the small model's window: the menu says so.
  await chip(page).click()
  await expect(item(page, new RegExp(`^${SMALL}`))).toContainText('too small for this chat')
  await expect(item(page, new RegExp(`^${BIG}`))).not.toContainText('too small')
  await render(page, 'menu-too-small')
  const before = server!.calls.length
  await item(page, new RegExp(`^${SMALL}`)).click()
  // Summarised at the switch - by the model the chat ran on, never the small one.
  const notice = page.getByTestId('fit-notice')
  await expect(notice).toContainText(
    `Switched to ${SMALL} (window ~33k tokens): the earlier conversation was summarised by ${BIG} to fit.`,
  )
  await render(page, 'fit-notice-done')
  const summary = server!.calls.slice(before).filter((c) => c.stage === 'other')
  expect(summary).toHaveLength(1)
  expect(summary[0].model).toBe(BIG)
  // The next run on the small model gets the summary, not the essays.
  await send(page, 'Ping')
  await expect(lastAnswer(page)).toContainText('Pong.')
  const planner = server!.calls.filter((c) => c.stage === 'planner').at(-1)!
  expect(planner.model).toBe(SMALL)
  expect(planner.user).toContain('the person asked for long essays')
  expect(planner.user.length).toBeLessThan(long.length)
  // Back on the large model: the whole conversation again.
  await chip(page).click()
  await item(page, new RegExp(`^${BIG}`)).click()
  await send(page, 'Ping again')
  await expect(lastAnswer(page)).toBeVisible()
  await expect
    .poll(() => server!.calls.filter((c) => c.stage === 'planner').at(-1)?.model)
    .toBe(BIG)
  const back = server!.calls.filter((c) => c.stage === 'planner').at(-1)!
  expect(back.user).not.toContain('the person asked for long essays')
})

test('a message sent while the chat is being fitted waits for it, in the chat it was written in', async ({
  page,
  baseURL,
}) => {
  const long = 'This is a long essay about rivers. '.repeat(1200)
  await connect(page, baseURL!, {
    models: [BIG, SMALL],
    windows: { [BIG]: 1_000_000, [SMALL]: 32_768 },
    script: answers(long),
  })
  await page.setViewportSize({ width: 1280, height: 800 })
  await chip(page).click()
  await item(page, new RegExp(`^${BIG}`)).click()
  for (const text of ['Write an essay', 'Write another', 'And one more']) {
    await send(page, text)
    await expect(lastAnswer(page)).toContainText('long essay about rivers', { timeout: 30_000 })
  }
  // The fitting's summary (by the model the chat ran on) is held until the test lets it go.
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let summarising = false
  await page.route('**/v1/chat/completions', async (route) => {
    const body = route.request().postDataJSON() as {
      model: string
      messages: { role: string; content: unknown }[]
    }
    const system = JSON.stringify(body.messages.filter((m) => m.role === 'system'))
    if (body.model === BIG && !/PLANNER|EXECUTOR|SYNTHESIZER/.test(system)) {
      summarising = true
      await held
    }
    await route.continue()
  })
  const before = server!.calls.length
  await chip(page).click()
  await item(page, new RegExp(`^${SMALL}`)).click()
  await expect.poll(() => summarising).toBe(true)
  await send(page, 'Ping')
  // Shown in its chat; nothing of it asked of a model yet.
  await expect(page.locator('.awr-msg--user').last()).toContainText('Ping')
  await page.waitForTimeout(1000)
  expect(server!.calls.slice(before)).toHaveLength(0)
  // Another chat meanwhile: the message stays the first chat's.
  await page.getByRole('button', { name: 'New chat' }).first().click()
  await expect(page.locator('.awr-msg')).toHaveCount(0)
  release()
  await expect
    .poll(() => server!.calls.slice(before).filter((c) => c.stage === 'synthesizer').length)
    .toBe(1)
  const planner = server!.calls.slice(before).find((c) => c.stage === 'planner')!
  expect(planner.model).toBe(SMALL)
  expect(planner.user).toContain('the person asked for long essays')
  expect(planner.user.length).toBeLessThan(long.length)
  // The fitting's summary only: the run had nothing left to compact on the small model.
  expect(server!.calls.slice(before).filter((c) => c.stage === 'other')).toHaveLength(1)
  await expect(page.locator('.awr-msg')).toHaveCount(0)
  await page
    .locator('.awr-history__item', { hasText: 'Write an essay' })
    .locator('.awr-history__open')
    .click()
  await expect(page.locator('.awr-msg--user').last()).toContainText('Ping')
  await expect(lastAnswer(page)).toContainText('Pong.')
})

test('a long chat moved to a small model with no model that can summarise it: said plainly', async ({
  page,
  baseURL,
}) => {
  const long = 'This is a long essay about rivers. '.repeat(1200)
  // The model the chat ran on holds it, but its summary call fails: nothing summarised, said so.
  await connect(page, baseURL!, {
    models: [BIG, SMALL],
    windows: { [BIG]: 40_000, [SMALL]: 32_768 },
    script: answers(long),
    respond: (call) =>
      call.stage === 'other' ? { status: 500, body: { error: { message: 'down' } } } : undefined,
  })
  await chip(page).click()
  await item(page, new RegExp(`^${BIG}`)).click()
  for (const text of ['Write an essay', 'Write another']) {
    await send(page, text)
    await expect(lastAnswer(page)).toContainText('long essay about rivers', { timeout: 30_000 })
  }
  await chip(page).click()
  await item(page, new RegExp(`^${SMALL}`)).click()
  await expect(page.getByTestId('fit-notice')).toContainText(
    `This conversation is too long for ${SMALL} (window ~33k tokens), and no connected model could summarise it.`,
  )
  await render(page, 'fit-notice-none')
})

test('a server model whose window nobody said: no marker, nothing summarised', async ({
  page,
  baseURL,
}) => {
  const long = 'This is a long essay about rivers. '.repeat(1200)
  await connect(page, baseURL!, {
    models: [BIG, SMALL],
    windows: { [BIG]: 1_000_000 },
    script: answers(long),
  })
  await chip(page).click()
  await item(page, new RegExp(`^${BIG}`)).click()
  await send(page, 'Write an essay')
  await expect(lastAnswer(page)).toContainText('long essay about rivers', { timeout: 30_000 })
  await chip(page).click()
  await expect(item(page, new RegExp(`^${SMALL}`))).not.toContainText('too small')
  const before = server!.calls.length
  await item(page, new RegExp(`^${SMALL}`)).click()
  await expect(chip(page)).toContainText(SMALL)
  // Nothing at the switch: the run's own compaction is all there is for a window nobody said.
  await page.waitForTimeout(1000)
  expect(server!.calls.slice(before)).toHaveLength(0)
  await expect(page.getByTestId('fit-notice')).toHaveCount(0)
})

test('a model that writes no answer: said as that, named', async ({ page, baseURL }) => {
  await connect(page, baseURL!, {
    models: [SMALL],
    windows: { [SMALL]: 32_768 },
    script: (call) =>
      call.stage === 'planner' ? JSON.stringify({ reply: 'Hi.', plan: [], skills: [] }) : '',
  })
  await send(page, 'Пинг')
  await expect(lastAnswer(page)).toContainText(`${SMALL} wrote no answer.`)
  await render(page, 'run-error-no-answer')
})

test('the server refuses a later turn for its length: the conversation is too long, the window named', async ({
  page,
  baseURL,
}) => {
  let refuse = false
  await connect(page, baseURL!, {
    models: [SMALL],
    windows: { [SMALL]: 8192 },
    script: answers('A short answer.'),
    respond: () =>
      refuse
        ? {
            status: 400,
            body: { error: { message: 'prompt is too long', type: 'invalid_request_error' } },
          }
        : undefined,
  })
  await send(page, 'Hello')
  await expect(lastAnswer(page)).toContainText('A short answer.')
  refuse = true
  await send(page, 'Again')
  await expect(lastAnswer(page)).toContainText(
    `This conversation is too long for ${SMALL} (its window is ~8,192 tokens), even with the earlier part summarised.`,
  )
  await render(page, 'run-error-context')
})

test('summarised for a small model and still too long: said, with a new chat or a larger model', async ({
  page,
  baseURL,
}) => {
  const long = 'This is a long essay about rivers. '.repeat(1200)
  await connect(page, baseURL!, {
    models: [BIG, SMALL],
    windows: { [BIG]: 1_000_000, [SMALL]: 32_768 },
    script: (call) =>
      call.stage === 'other' ? 'Summary that keeps everything. '.repeat(4000) : answers(long)(call),
  })
  await chip(page).click()
  await item(page, new RegExp(`^${BIG}`)).click()
  for (const text of ['Write an essay', 'Write another']) {
    await send(page, text)
    await expect(lastAnswer(page)).toContainText('long essay about rivers', { timeout: 30_000 })
  }
  await chip(page).click()
  await item(page, new RegExp(`^${SMALL}`)).click()
  await expect(page.getByTestId('fit-notice')).toContainText(
    `Switched to ${SMALL} (window ~33k tokens): even summarised by ${BIG}, this conversation is too long for it.`,
  )
  await render(page, 'fit-notice-too-long')
})
