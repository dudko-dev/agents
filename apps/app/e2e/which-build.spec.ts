import type { BrowserContext, Page } from '@playwright/test'
import type { BuildAnswer } from '../src/switch/which-build.ts'
import { connectGoogle, mockGemini, plan, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'
import { MOVES } from './saved.ts'

/**
 * What this build answers the service worker that asks a window which build it is and whether it
 * may be loaded again (`switch/which-build.ts`). A later release asks; this one, without the
 * storage switch, only answers. The question is put from the app's own worker, as that release
 * will put it.
 */
test.use({ serviceWorkers: 'allow' })

const script = (c: GeminiCall) =>
  c.stage === 'planner'
    ? plan('Answer')
    : c.stage === 'replanner'
      ? { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      : c.stage === 'executor'
        ? c.functionResponses.length === 0 && c.user.includes('add them')
          ? { call: { name: 'run_js', args: { code: '1 + 1' } } }
          : c.functionResponses.length === 0 && c.user.includes('ask me')
            ? {
                call: {
                  name: 'ask_user',
                  args: { question: 'Which?', options: [{ label: 'This' }, { label: 'That' }] },
                },
              }
            : { text: 'Step done.' }
        : { text: 'The answer is four.' }

/** The question, from the worker to the one window; null where nothing came back. */
const ask = async (context: BrowserContext): Promise<BuildAnswer | null> => {
  const [worker] = context.serviceWorkers()
  return worker.evaluate(async () => {
    const scope = self as unknown as {
      clients: { matchAll(o: object): Promise<{ postMessage(m: unknown, t: unknown[]): void }[]> }
    }
    const [client] = await scope.clients.matchAll({ type: 'window' })
    const { port1, port2 } = new MessageChannel()
    return new Promise<null>((resolve) => {
      port1.onmessage = (event) => resolve(event.data as null)
      setTimeout(() => resolve(null), 3000)
      client.postMessage({ type: 'which-build' }, [port2])
    })
  })
}

const free: BuildAnswer = { v: 1, storageSwitch: MOVES, mayReload: true }
const held: BuildAnswer = { ...free, mayReload: false }

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await box(page).press('Enter')
}

const open = async (page: Page) => {
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true)
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.locator('.awr-status--ready')).toHaveCount(1)
  return gemini
}

test('typed text and attachments hold the window, an idle one is free', async ({
  page,
  context,
}) => {
  await open(page)
  expect(await ask(context)).toEqual(free)

  await box(page).fill('not sent yet')
  expect(await ask(context)).toEqual(held)
  await box(page).fill('')
  expect(await ask(context)).toEqual(free)

  await page
    .locator('.awr-composer2 input[type="file"]')
    .first()
    .setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') })
  await expect(page.locator('.awr-composer2 .awr-files')).toBeVisible()
  expect(await ask(context)).toEqual(held)
})

/** From now on what `name` reads waits until the returned function is called. */
const slow = async (page: Page, name: 'text' | 'dataURL') => {
  await page.evaluate((what) => {
    const w = window as unknown as { read: () => void }
    const held = new Promise<void>((resolve) => (w.read = resolve))
    if (what === 'text') {
      const text = Blob.prototype.text
      Blob.prototype.text = async function () {
        await held
        return text.call(this)
      }
    } else {
      const read = FileReader.prototype.readAsDataURL
      FileReader.prototype.readAsDataURL = function (blob) {
        void held.then(() => read.call(this, blob))
      }
    }
  }, name)
  return () => page.evaluate(() => (window as unknown as { read: () => void }).read())
}

/** A microphone that hums: what headless Chromium has none of. */
const microphone = (page: Page) =>
  page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext()
      const out = audio.createMediaStreamDestination()
      const hum = audio.createOscillator()
      hum.connect(out)
      hum.start()
      return out.stream
    }
  })

const note = { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') }
const chips = (page: Page) => page.locator('.awr-composer2 .awr-files')

test('a file still being read holds the window before its chip shows', async ({
  page,
  context,
}) => {
  await open(page)
  const read = await slow(page, 'text')
  await page.locator('.awr-composer2 input[type="file"]').first().setInputFiles(note)
  await expect(chips(page)).toHaveCount(0)
  expect(await ask(context)).toEqual(held)
  await read()
  await expect(chips(page)).toBeVisible()
  expect(await ask(context)).toEqual(held)
  await chips(page).getByRole('button').click()
  expect(await ask(context)).toEqual(free)
})

test('a voice message being listened to, and one being made into a chip, hold it', async ({
  page,
  context,
}) => {
  await microphone(page)
  await open(page)
  await page.getByRole('button', { name: 'Record a voice message' }).click()
  await expect(page.getByRole('button', { name: 'Attach the recording' })).toBeEnabled()
  expect(await ask(context)).toEqual(held)
  await page.waitForTimeout(1200)
  const read = await slow(page, 'dataURL')
  await page.getByRole('button', { name: 'Attach the recording' }).click()
  await expect(page.locator('.awr-recording')).toHaveCount(0)
  await expect(chips(page)).toHaveCount(0)
  expect(await ask(context)).toEqual(held)
  await read()
  await expect(chips(page)).toBeVisible()
  expect(await ask(context)).toEqual(held)
})

test('dictation being heard or written down holds it', async ({ page, context }) => {
  await microphone(page)
  await open(page)
  let written: () => void = () => undefined
  const writing = new Promise<void>((resolve) => (written = resolve))
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    if (route.request().method() === 'POST') await writing
    await route.fallback()
  })
  await page.getByRole('button', { name: 'Dictate', exact: true }).click()
  const listening = page.getByRole('button', { name: 'Listening — tap to finish' })
  await expect(listening).toBeVisible()
  await expect(box(page)).toHaveValue('')
  expect(await ask(context)).toEqual(held)
  await page.waitForTimeout(1200)
  await listening.click()
  await expect(page.getByText('Transcribing…').first()).toBeVisible()
  expect(await ask(context)).toEqual(held)
  written()
})

test('a file still being added to Files holds it', async ({ page, context }) => {
  await open(page)
  await page.getByRole('button', { name: 'Show files' }).click()
  const upload = page.getByTestId('workspace-upload')
  await expect(upload).toHaveCount(1)
  expect(await ask(context)).toEqual(free)
  const read = await slow(page, 'text')
  await upload.setInputFiles(note)
  expect(await ask(context)).toEqual(held)
  await read()
  await expect.poll(() => ask(context)).toEqual(free)
})

test('an answer being written and an approval waiting hold it; a finished one frees it', async ({
  page,
  context,
}) => {
  await open(page)
  await send(page, 'add them')
  await expect(page.locator('.awr-approval').first()).toBeVisible()
  expect(await ask(context)).toEqual(held)
  await page.locator('.awr-approval').first().getByRole('button', { name: 'Allow once' }).click()
  await expect(page.getByText('The answer is four.')).toBeVisible({ timeout: 30_000 })
  // The chat is given its seconds to be saved.
  await expect(page.locator('.awr-status--ready')).toHaveCount(1)
  expect(await ask(context)).toEqual(held)
  await expect.poll(() => ask(context), { timeout: 20_000 }).toEqual(free)
})

test('a run with nothing on the screen to answer holds it too', async ({ page, context }) => {
  await open(page)
  let answer: () => void = () => undefined
  const waiting = new Promise<void>((resolve) => (answer = resolve))
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    if (route.request().method() === 'POST') await waiting
    await route.fallback()
  })
  await send(page, 'What is two plus two?')
  await expect(page.locator('.awr-status--running')).toHaveCount(1)
  await expect(box(page)).toHaveValue('')
  // The hold is set by an effect, a moment after the status says the run goes.
  await expect.poll(() => ask(context)).toEqual(held)
  answer()
  await expect(page.getByText('The answer is four.')).toBeVisible({ timeout: 30_000 })
})

test('a question waiting and a message not delivered yet hold it', async ({ page, context }) => {
  await open(page)
  await send(page, 'ask me')
  const question = page.locator('.awr-question')
  await expect(question).toBeVisible()
  // Typed while the run waits, and not taken by it yet.
  expect(await ask(context)).toEqual(held)
  await send(page, 'and another thing')
  await expect(page.locator('.awr-queued')).toBeVisible()
  await expect(box(page)).toHaveValue('')
  expect(await ask(context)).toEqual(held)
})

test('a chat that could not be saved holds the window', async ({ page, context }) => {
  await open(page)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args) {
      if (this.name === 'chats') throw new DOMException('no room', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })
  await send(page, 'What is two plus two?')
  await expect(page.getByText('The answer is four.')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.awr-unsaved')).toBeVisible()
  // Past the seconds a finished run holds it anyway.
  await page.waitForTimeout(6000)
  expect(await ask(context)).toEqual(held)
})

test('without the storage switch nothing asks and nothing is loaded again', async ({
  page,
  context,
}) => {
  test.skip(MOVES, 'a build with the storage switch asks: this is about one without it')
  await open(page)
  await page.evaluate(() => {
    const w = window as unknown as { asked: number; same: boolean }
    w.asked = 0
    w.same = true
    navigator.serviceWorker.addEventListener('message', () => w.asked++)
    // What a page of a build with the switch tells the worker.
    navigator.serviceWorker.controller?.postMessage({ type: 'reload-shut-out' })
  })
  await page.waitForTimeout(2000)
  // A page loaded again would have lost both.
  expect(
    await page.evaluate(() => {
      const { asked, same } = window as unknown as { asked: number; same: boolean }
      return { asked, same }
    }),
  ).toEqual({ asked: 0, same: true })
  expect(context.serviceWorkers()).toHaveLength(1)
})
