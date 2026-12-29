import { expect, type Page } from '@playwright/test'
// Runs in the light DOM and in a shadow root (the `shadow` project): `./test.ts`.
import { test } from './test.ts'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from './gemini.ts'

/**
 * The agent end to end in a real page: the demo's real agent, real provider
 * (`@ai-sdk/google`), real IndexedDB — only Gemini's HTTP answers are scripted.
 */

// A 2×2 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8DwnwEJMDGgAQAk9QL/lnh3ewAAAABJRU5ErkJggg==',
  'base64',
)

/** Open the demo with a (fake) Gemini key saved, on the given tab. */
const openWithKey = async (page: Page, tab?: string) => {
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  if (tab) await page.getByRole('tab', { name: tab }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

/** Plan one step, call `tool` once, then answer. */
const oneToolCall =
  (tool: string, args: Record<string, unknown>, answer: string) =>
  (c: GeminiCall): GeminiReply => {
    if (c.stage === 'planner') return plan('Do it')
    if (c.stage === 'executor') {
      return c.functionResponses.length === 0 ? { call: { name: tool, args } } : { text: 'Done.' }
    }
    return { text: answer }
  }

test('a run shows each tool call, tokens by kind, and is saved as a chat', async ({ page }) => {
  await mockGemini(page, oneToolCall('add_note', { text: 'hi there' }, 'Added a note saying hi.'))
  await openWithKey(page)
  await send(page, 'Add a note saying hi')

  const answer = page.locator('.awr-msg--assistant').last()
  await expect(answer.locator('.awr-msg__bubble')).toHaveText('Added a note saying hi.')
  await expect(answer.locator('.awr-activity__summary')).toHaveText('1 step · 1 tool call')
  await answer.locator('.awr-activity__summary').click()
  await expect(answer.locator('.awr-tool__name')).toHaveText('add_note')
  await expect(answer.locator('.awr-tool__cost')).toContainText('ms')
  // Tokens by kind for the answer: input, output, thinking, cache hits.
  await expect(answer.locator('.awr-msg__usage')).toContainText(
    /in .+ · out .+ · think .+ · cached/,
  )
  // The tool really ran.
  await expect(page.locator('.board').getByText('hi there')).toBeVisible()

  // Saved: the chat list has it (the sidebar overlays a narrow panel, so it
  // starts closed), and a reload brings the transcript back.
  await page.getByRole('button', { name: 'Show chats' }).click()
  await expect(page.locator('.awr-history__title')).toHaveText(['Add a note saying hi'])
  await page.reload()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble')).toHaveText(
    'Added a note saying hi.',
  )
  await page.getByRole('button', { name: 'Show chats' }).click()
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect(page.locator('.awr-msg')).toHaveCount(0)
  await page.getByRole('button', { name: 'Show chats' }).click()
  await expect(page.locator('.awr-history__item')).toHaveCount(1)
})

test('/new starts a new chat: the old one stays in the list, whole, and nothing comes back', async ({
  page,
}) => {
  const calls = await mockGemini(page, (c) =>
    c.stage === 'planner' ? plan('Answer') : { text: 'Noted.' },
  )
  await openWithKey(page)
  const said = page.locator('.awr-msg--user .awr-msg__bubble')
  const answered = page.locator('.awr-msg--assistant .awr-msg__bubble')
  const box = page.getByRole('textbox', { name: 'Message' })

  await send(page, 'The otter swims')
  await expect(answered).toHaveText(['Noted.'])

  // Where chats are saved the command is the "New chat" button, said in its words.
  await box.fill('/new')
  await expect(page.getByRole('option', { name: /\/new/ })).toContainText('New chat')
  await box.press('Enter')
  await expect(page.locator('.awr-msg')).toHaveCount(0)
  await expect(box).toHaveValue('')

  const before = calls.length
  await send(page, 'The badger digs')
  await expect(answered).toHaveText(['Noted.'])
  // The new chat's agent knows nothing of the old one…
  for (const c of calls.slice(before)) expect(c.system + c.user).not.toContain('otter')

  // …and after a reload nothing of it is back.
  await page.reload()
  await expect(said).toHaveText(['The badger digs'])

  // The old chat is in the list, whole, and its agent still remembers it.
  await page.getByRole('button', { name: 'Show chats' }).click()
  await expect(page.locator('.awr-history__title')).toHaveText([
    'The badger digs',
    'The otter swims',
  ])
  await page.locator('.awr-history__title', { hasText: 'The otter swims' }).click()
  await expect(said).toHaveText(['The otter swims'])
  await expect(answered).toHaveText(['Noted.'])
  const reopened = calls.length
  await send(page, 'And then?')
  await expect(answered).toHaveText(['Noted.', 'Noted.'])
  expect(calls.slice(reopened).some((c) => (c.system + c.user).includes('otter'))).toBe(true)
})

test('an attached image is shown in the chat, sent to the model and saved in the workspace', async ({
  page,
}) => {
  const calls = await mockGemini(page, (c) =>
    c.stage === 'planner' ? plan('Describe the picture') : { text: 'A tiny gray square.' },
  )
  await openWithKey(page)
  await page
    .locator('.awr-composer2 input[type=file]')
    .setInputFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: PNG })
  await expect(page.locator('.awr-files .awr-file__thumb')).toBeVisible()
  await send(page, 'What is in the picture?')

  await expect(page.locator('.awr-msg--user .awr-thumb--msg')).toBeVisible()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble')).toHaveText(
    'A tiny gray square.',
  )
  expect(calls.some((c) => c.inlineData.some((d) => d.mimeType === 'image/png'))).toBe(true)

  await page.getByRole('button', { name: 'Show files' }).click()
  await expect(
    page.locator('.awr-filelist__item[data-path="/attachments/pixel.png"]'),
  ).toBeVisible()
})

/** A photo-sized JPEG of the page's own encoder at quality 1 (strong noise: ~2.6 bytes a pixel). */
const photo = async (page: Page, width: number, height: number): Promise<Buffer> => {
  const base64 = await page.evaluate(
    async ([w, h]) => {
      const canvas = new OffscreenCanvas(w, h)
      const ctx = canvas.getContext('2d')!
      const image = ctx.createImageData(w, h)
      let seed = 11
      for (let i = 0; i < image.data.length; i++) {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
        image.data[i] = (i & 3) === 3 ? 255 : seed >>> 24
      }
      ctx.putImageData(image, 0, 0)
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 1 })
      const url = await new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.readAsDataURL(blob)
      })
      return url.slice(url.indexOf(',') + 1)
    },
    [width, height],
  )
  return Buffer.from(base64, 'base64')
}

/** A JPEG's size from its frame header (read here, not by the package's reader). */
const jpegSize = (jpeg: Buffer) => {
  for (let p = 2; p + 9 < jpeg.length; p += 2 + jpeg.readUInt16BE(p + 2)) {
    if (jpeg[p + 1]! >= 0xc0 && jpeg[p + 1]! <= 0xc2)
      return { height: jpeg.readUInt16BE(p + 5), width: jpeg.readUInt16BE(p + 7) }
  }
  throw new Error('no frame header')
}

test('a photo over the 20 MB cap is downscaled on attach and sent - not refused; the model gets at most 1568 px, well under the cap', async ({
  page,
}) => {
  const calls = await mockGemini(page, (c) =>
    c.stage === 'planner' ? plan('Describe the picture') : { text: 'Static, mostly.' },
  )
  await openWithKey(page)
  const original = await photo(page, 3200, 2400)
  expect(original.length, "over the composer's 20 MB").toBeGreaterThan(20 * 1024 * 1024)
  await page
    .locator('.awr-composer2 input[type=file]')
    .setInputFiles({ name: 'IMG_0420.jpg', mimeType: 'image/jpeg', buffer: original })
  await expect(page.locator('.awr-files .awr-file__name')).toHaveText(['IMG_0420.jpg'])
  await expect(page.locator('.awr-files .awr-file__note')).toHaveText(
    `downscaled from ${(original.length / 1024 / 1024).toFixed(1)} MB`,
  )
  await expect(page.locator('.awr-composer2 .awr-notice')).toHaveCount(0)
  await send(page, 'What is in the picture?')
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble')).toHaveText('Static, mostly.')
  const part = calls.flatMap((c) => c.inlineData).find((d) => d.mimeType === 'image/jpeg')
  expect(part).toBeDefined()
  const sent = Buffer.from(part!.data, 'base64')
  expect(sent.length).toBeLessThan(3 * 1024 * 1024)
  const { width, height } = jpegSize(sent)
  expect(Math.max(width, height)).toBeLessThanOrEqual(1568)
  // 1.15 MP, to a whole pixel (each side is rounded).
  expect(width * height).toBeLessThanOrEqual(1_150_000 + width + height)
})

test('a file dropped anywhere on the page is attached', async ({ page }) => {
  await mockGemini(page, () => ({ text: 'ok' }))
  await openWithKey(page)
  const dt = await page.evaluateHandle(() => {
    const d = new DataTransfer()
    d.items.add(new File(['# Notes\n- one'], 'notes.md', { type: 'text/markdown' }))
    return d
  })
  await page.dispatchEvent('main', 'dragenter', { dataTransfer: dt })
  await expect(page.locator('.awr-dropnote')).toBeVisible()
  await page.dispatchEvent('main', 'drop', { dataTransfer: dt })
  await expect(page.locator('.awr-files .awr-file__name')).toHaveText(['notes.md'])
})

test('a file pasted with nothing focused is attached; a paste into another field is left alone', async ({
  page,
}) => {
  await mockGemini(page, () => ({ text: 'ok' }))
  await openWithKey(page)
  const paste = (selector: string) =>
    page.evaluate((sel) => {
      const d = new DataTransfer()
      d.items.add(new File(['# Notes\n- one'], 'pasted.md', { type: 'text/markdown' }))
      // Composed, as the browser's own paste is (it leaves a shadow root for the document).
      const e = new ClipboardEvent('paste', {
        clipboardData: d,
        bubbles: true,
        cancelable: true,
        composed: true,
      })
      window.e2eDom.all(sel)[0]!.dispatchEvent(e)
      return e.defaultPrevented
    }, selector)
  // Another field on the page keeps its paste.
  await page.locator('.agentset__title').click()
  expect(await paste('.agentset input')).toBe(false)
  await expect(page.locator('.awr-files .awr-file__name')).toHaveCount(0)
  // Nothing focused: the chat takes the file.
  expect(await paste('body')).toBe(true)
  await expect(page.locator('.awr-files .awr-file__name')).toHaveText(['pasted.md'])
  // Text alone is never taken.
  const text = await page.evaluate(() => {
    const d = new DataTransfer()
    d.setData('text/plain', 'hello')
    const e = new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })
    document.body.dispatchEvent(e)
    return e.defaultPrevented
  })
  expect(text).toBe(false)
})

test('consent: in "Ask" mode a write tool waits for the user', async ({ page }) => {
  await mockGemini(page, oneToolCall('add_note', { text: 'needs consent' }, 'Added it.'))
  await openWithKey(page)
  await page.getByRole('button', { name: /^Tool consent: / }).click()
  await page.getByRole('menuitemradio', { name: /^Ask Run read-only/ }).click()
  await expect(page.getByRole('button', { name: 'Tool consent: Ask' })).toBeVisible()

  await send(page, 'Add a note')
  await expect(page.locator('.awr-approval')).toContainText('add_note')
  await page.getByRole('button', { name: 'Allow once' }).click()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble')).toHaveText('Added it.')
  await expect(page.locator('.board').getByText('needs consent')).toBeVisible()
})

test('slash commands: "/" opens the palette and /read-only switches the consent mode', async ({
  page,
}) => {
  await mockGemini(page, () => ({ text: 'ok' }))
  await openWithKey(page)
  await page.getByRole('textbox', { name: 'Message' }).fill('/')
  await expect(page.getByRole('listbox', { name: 'Commands' })).toContainText('/compact')
  await page.getByRole('textbox', { name: 'Message' }).fill('/read-only')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Tool consent: Read-only' })).toBeVisible()
})

test('chess: the user’s move triggers the agent, which answers with its own', async ({ page }) => {
  const calls = await mockGemini(page, (c) => {
    if (c.stage === 'planner') return plan('Answer the move')
    if (c.stage === 'executor') {
      return c.functionResponses.length === 0
        ? { call: { name: 'make_move', args: { move: 'e5' } } }
        : { text: 'Played e5.' }
    }
    return { text: 'I answer symmetrically with e5.' }
  })
  await openWithKey(page, 'Chess vs agent')
  await page.getByRole('button', { name: 'e2 white p' }).click()
  await page.getByRole('button', { name: 'e4' }).click()

  // The move is the answer: the chat shows the step's own words, and nothing is asked after it.
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble')).toHaveText('Played e5.')
  expect(calls.some((c) => c.user.includes('White played e4'))).toBe(true)
  // No planner either: the turn is one step (`planning: false`).
  expect(calls.map((c) => c.stage)).toEqual(['executor', 'executor'])
  await expect(page.getByRole('button', { name: 'e5 black p' })).toBeVisible()
})

/** Black answers the user's moves with these, one per turn. */
const blackPlays = (moves: string[]) => {
  let next = 0
  return (c: GeminiCall): GeminiReply => {
    if (c.stage === 'planner') return plan('Answer the move')
    if (c.stage === 'executor') {
      return c.functionResponses.length === 0
        ? { call: { name: 'make_move', args: { move: moves[next++] } } }
        : { text: 'Played.' }
    }
    return { text: 'Your move.' }
  }
}

const playWhite = async (page: Page, from: string, to: string) => {
  await page.locator(`[data-square="${from}"]`).click()
  await page.locator(`[data-square="${to}"]`).click()
}

test('chess: the rules end the game — a mating move is not answered by the agent', async ({
  page,
}) => {
  const calls = await mockGemini(page, blackPlays(['e5', 'Nc6', 'Nf6']))
  await openWithKey(page, 'Chess vs agent')
  // Scholar's mate: 1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#
  for (const [from, to, reply] of [
    ['e2', 'e4', 'e5'],
    ['f1', 'c4', 'c6'],
    ['d1', 'h5', 'f6'],
  ]) {
    await playWhite(page, from, to)
    await expect(page.locator(`[data-square="${reply}"]`)).toHaveAttribute('aria-label', / black /)
    await expect(page.getByText('Your move (White).')).toBeVisible()
  }
  // No model call at all after the mate (a turn has no planner call: its step is the first).
  const asked = calls.length
  await playWhite(page, 'h5', 'f7')

  await expect(page.locator('.cboard__result')).toContainText('Checkmate — you win (1-0)')
  await expect(page.locator('.chess-note--result')).toContainText('Checkmate — you win')
  await expect(page.locator('.cboard__sq.is-movable')).toHaveCount(0)
  expect(calls.length).toBe(asked)

  await page.locator('.cboard__result').getByRole('button', { name: 'New game' }).click()
  await expect(page.locator('.cboard__result')).toHaveCount(0)
  await expect(page.getByText('Your move (White).')).toBeVisible()
})

test('chess: a turn the agent fails keeps the board locked until it moves', async ({ page }) => {
  let quota = false
  const black = blackPlays(['e5'])
  await mockGemini(page, (c) =>
    c.stage === 'executor' && !quota
      ? { error: { status: 429, message: 'Resource has been exhausted (e.g. check quota).' } }
      : black(c),
  )
  await openWithKey(page, 'Chess vs agent')
  await playWhite(page, 'e2', 'e4')

  const status = page.locator('.chess__status')
  await expect(status).toContainText('The agent failed:')
  await expect(status).toContainText('exhausted')
  await expect(page.locator('.chess-note--issue')).toBeVisible()
  await expect(page.locator('.cboard__sq.is-movable')).toHaveCount(0)

  quota = true
  await status.getByRole('button', { name: 'Retry' }).click()
  await expect(page.locator('[data-square="e5"]')).toHaveAttribute('aria-label', / black /)
  await expect(page.getByText('Your move (White).')).toBeVisible()
  await expect(page.locator('.chess-note--issue')).toHaveCount(0)
})

test('chess: the failure note goes once the agent moves after all - a retry typed in the chat', async ({
  page,
}) => {
  let quota = false
  const black = blackPlays(['e5'])
  await mockGemini(page, (c) =>
    c.stage === 'executor' && !quota
      ? {
          error: {
            status: 429,
            message:
              'Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests_per_minute_per_project_per_model, limit: 15',
          },
        }
      : black(c),
  )
  await openWithKey(page, 'Chess vs agent')
  await playWhite(page, 'e2', 'e4')
  await expect(page.locator('.chess-note--issue')).toBeVisible()
  // A provider's long unbroken words wrap in the note: no sideways scroll on a phone.
  await page.setViewportSize({ width: 390, height: 844 })
  const overflow = await page
    .locator('.chess-note--issue')
    .evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)

  quota = true
  // Not the Retry button: a message in the chat, whose turn makes the move.
  await send(page, 'Retry')
  await expect(page.locator('[data-square="e5"]')).toHaveAttribute('aria-label', / black /)
  await expect(page.getByText('Your move (White).')).toBeVisible()
  await expect(page.locator('.chess-note--issue')).toHaveCount(0)
})

test('a setting changed mid-run keeps the run going and applies to the next one', async ({
  page,
}) => {
  const calls = await mockGemini(page, (c) =>
    c.stage === 'planner'
      ? plan('Say hi')
      : c.stage === 'executor'
        ? { text: 'Hi.', delayMs: 1500 }
        : { text: 'Hi there.' },
  )
  await openWithKey(page)
  await send(page, 'hello')
  await expect(page.locator('.awr-sendbtn--stop')).toBeVisible()
  await page.locator('.agentset__title').click()
  await page.locator('.agentset').getByLabel('Thinking').selectOption('high')
  // The rebuild doesn't flip the panel out of "running".
  await expect(page.locator('.awr-sendbtn--stop')).toBeVisible()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble')).toHaveText('Hi there.')

  // The run in flight kept the agent it started with…
  const first = calls.splice(0)
  expect(first.map((c) => c.thinkingLevel)).toEqual([undefined, undefined, undefined])
  await send(page, 'again')
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble').nth(1)).toHaveText('Hi there.')
  // …and the next run is built with the new setting.
  expect(calls.length).toBe(3)
  expect(calls.every((c) => c.thinkingLevel === 'high')).toBe(true)
})

test('the chat’s thinking chip and the panel’s Thinking are one setting, all seven levels', async ({
  page,
}) => {
  const calls = await mockGemini(page, (c) =>
    c.stage === 'planner'
      ? plan('Say hi')
      : c.stage === 'executor'
        ? { text: 'Hi.' }
        : { text: 'Hi there.' },
  )
  await openWithKey(page)
  const chip = page.locator('.awr-popwrap--model .awr-tchip--btn').first()
  const level = (name: string) => page.getByRole('menuitemradio', { name, exact: true })
  const select = page.locator('.agentset').getByLabel('Thinking')
  await chip.click()
  for (const name of ['Default', 'No thinking', 'Low', 'Medium', 'High', 'Extra high', 'Max'])
    await expect(level(name)).toBeVisible()
  await expect(level('Default')).toHaveAttribute('aria-checked', 'true')
  // The chip sets the panel's value…
  await level('Max').click()
  await expect(chip.locator('.awr-tchip__sub')).toHaveText('Max')
  await page.locator('.agentset__title').click()
  await expect(select).toHaveValue('max')
  await expect(select.locator('option')).toHaveText([
    'default',
    'none',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ])
  // …and the panel the chip's.
  await select.selectOption('medium')
  await expect(chip.locator('.awr-tchip__sub')).toHaveText('Medium')
  await chip.click()
  await expect(level('Medium')).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  // The next run asks for it.
  calls.splice(0)
  await send(page, 'hello')
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble')).toHaveText('Hi there.')
  expect(calls.length).toBe(3)
  expect(calls.every((c) => c.thinkingLevel === 'medium')).toBe(true)
})

test('cloud providers: Kimi and a typed OpenRouter model are called with the user’s key', async ({
  page,
}) => {
  // Record what reaches each API; answer 401 — the wiring is what is tested.
  const seen: { url: string; auth: string; model: string }[] = []
  for (const host of ['https://api.moonshot.ai/**', 'https://openrouter.ai/**']) {
    await page.route(host, async (route) => {
      const req = route.request()
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204 })
      seen.push({
        url: req.url(),
        auth: req.headers()['authorization'] ?? '',
        model: (req.postDataJSON() as { model?: string } | null)?.model ?? '',
      })
      await route.fulfill({
        status: 401,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
        body: JSON.stringify({
          error: { message: 'Invalid API key', type: 'invalid_request_error' },
        }),
      })
    })
  }
  await page.goto('/')
  const picker = page.locator('.settings select').first()
  await picker.selectOption('kimi-k3')
  await page.getByPlaceholder('sk-…').fill('sk-kimi-test')
  await page.getByRole('button', { name: 'Save' }).click()
  await send(page, 'hello')
  await expect.poll(() => seen.length).toBeGreaterThan(0)
  expect(seen[0].url).toContain('api.moonshot.ai/v1')
  expect(seen[0].auth).toBe('Bearer sk-kimi-test')
  expect(seen[0].model).toBe('kimi-k3')
  await expect(page.locator('.awr-msg--error, .awr-msg__error').first()).toBeVisible()

  seen.length = 0
  await page.locator('.settings__summary').click()
  await picker.selectOption('openrouter-custom')
  await page.getByLabel('Model id').fill('zai-org/glm-5.3')
  await page.getByPlaceholder('sk-or-…').fill('sk-or-test')
  await page.getByRole('button', { name: 'Save' }).click()
  await send(page, 'hello again')
  await expect.poll(() => seen.length).toBeGreaterThan(0)
  expect(seen[0].url).toContain('openrouter.ai/api/v1')
  expect(seen[0].auth).toBe('Bearer sk-or-test')
  expect(seen[0].model).toBe('zai-org/glm-5.3')
})

test('no replanner, no final answer: the step’s reply is the answer — no synthesizer call', async ({
  page,
}) => {
  const calls = await mockGemini(page, (c) =>
    c.stage === 'planner' ? plan('Say hi') : { text: 'Hi from the step.' },
  )
  await openWithKey(page)
  await page.locator('.agentset__title').click()
  await page.getByLabel('Skip the replanner and the final answer').check()
  await send(page, 'hello')
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble')).toContainText(
    'Hi from the step.',
  )
  expect(calls.map((c) => c.stage)).toEqual(['planner', 'executor'])
})

test('labels: every text of the chat can be swapped (Spanish, German)', async ({ page }) => {
  await mockGemini(page, () => ({ text: 'ok' }))
  await openWithKey(page)
  await page.locator('.agentset__title').click()
  const lang = page.getByLabel('Chat language')
  await expect(lang.locator('option')).toHaveText(['English', 'Español', 'Deutsch'])

  await lang.selectOption('es')
  await expect(page.getByRole('button', { name: 'Enviar' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mostrar chats' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Mensaje' })).toHaveAttribute(
    'placeholder',
    /Pida algo al agente/,
  )

  await lang.selectOption('de')
  await expect(page.getByRole('button', { name: 'Senden' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Chats anzeigen' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Nachricht' })).toHaveAttribute(
    'placeholder',
    /Geben Sie dem Agenten eine Aufgabe/,
  )

  // Back to English: the library's own labels and the tab's own placeholder.
  await lang.selectOption('en')
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Show chats' })).toBeVisible()
})

test('the page has a proper head: canonical, description and its own social card', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page).toHaveTitle('Live demo · dudko.dev agents')
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://agent.dudko.dev/demo/',
  )
  const description = await page.locator('meta[name="description"]').getAttribute('content')
  expect(description?.length).toBeGreaterThanOrEqual(120)
  expect(description?.length).toBeLessThanOrEqual(160)
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
    'content',
    description!,
  )
  // Its own card (apps/site/public/og/demo.png), with the size and the alt text previews read.
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    'content',
    'https://agent.dudko.dev/og/demo.png',
  )
  await expect(page.locator('meta[property="og:image:width"]')).toHaveAttribute('content', '1200')
  await expect(page.locator('meta[property="og:image:height"]')).toHaveAttribute('content', '630')
  await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute('content', /\S/)
  await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute(
    'content',
    'dudko.dev agents',
  )
})
