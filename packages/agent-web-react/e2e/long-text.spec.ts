import { expect, type CDPSession, type Page } from '@playwright/test'
// Runs in the light DOM and in a shadow root (the `shadow` project): `./test.ts`.
import { test } from './test.ts'
import { mockGemini, plan } from './gemini.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { ComposerPageApi, ComposerPageOptions, ComposerRun } from './fixtures/composer-page.ts'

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

/**
 * The longest value any `input` event of the box carried: what reached it before the composer
 * could stop it (a guard decided in `beforeinput` leaves no trace here).
 */
const watchBox = (page: Page) =>
  box(page).evaluate((el) => {
    const w = window as unknown as { __longest: number }
    w.__longest = 0
    el.addEventListener('input', () => {
      w.__longest = Math.max(w.__longest, (el as HTMLTextAreaElement).value.length)
    })
  })
const longestSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __longest: number }).__longest)

const chips = (page: Page) => page.locator('.awr-files .awr-file')
const live = (page: Page) => page.locator('.awr-composer2__sr')

test('typing stops at the limit; the counter shows from 90% and says when the box is full', async ({
  page,
}) => {
  await openWithKey(page)
  // The composer's own limit: no `maxLength`, which cuts silently.
  await expect(box(page)).not.toHaveAttribute('maxlength')
  await box(page).fill('a'.repeat(3000))
  await expect(page.locator('.awr-composer2__count')).toHaveCount(0)
  // Described by the counter only while there is one.
  await expect(box(page)).not.toHaveAttribute('aria-describedby')
  await box(page).fill('a'.repeat(3650))
  await expect(page.locator('.awr-composer2__count')).toHaveText('3,650 / 4,000')
  const counterId = await page.locator('.awr-composer2__count').getAttribute('id')
  await expect(box(page)).toHaveAttribute('aria-describedby', counterId as string)
  await expect(page.locator('.awr-composer2__count')).not.toHaveClass(/is-full/)
  await box(page).fill('a'.repeat(MAX - 3))
  await box(page).press('End')
  await page.keyboard.type('bcdefgh')
  await expect(box(page)).toHaveValue('a'.repeat(MAX - 3) + 'bcd')
  await expect(page.locator('.awr-composer2__count')).toHaveText('4,000 / 4,000')
  await expect(page.locator('.awr-composer2__count')).toHaveClass(/is-full/)
  await expect(page.locator('.awr-composer2__sr')).toHaveText(/The message is full: 4,000/)
  await expect(page.locator('.awr-files .awr-file')).toHaveCount(0)
  // One more key into the full box: nothing, and no file of one letter.
  await page.keyboard.press('x')
  // A line break (Shift+Enter: Enter sends) is one character too.
  await page.keyboard.press('Shift+Enter')
  await expect(box(page)).toHaveValue('a'.repeat(MAX - 3) + 'bcd')
  await expect(chips(page)).toHaveCount(0)
})

test('a long text inserted without a paste (what a keyboard’s clipboard chip or the phone’s dictation sends: insertText) is attached whole, before it reaches the box', async ({
  page,
}) => {
  await openWithKey(page)
  await box(page).fill('x'.repeat(100))
  await watchBox(page)
  // Playwright's `fill` is one `insertText` of the whole text, as a keyboard commits it.
  const text = 'k'.repeat(MAX + 50)
  await box(page).press('End')
  await page.keyboard.insertText(text)
  await expect(chips(page)).toHaveCount(1)
  await expect(chips(page).locator('.awr-file__note')).toHaveText('Pasted text · 4,050 characters')
  await expect(box(page)).toHaveValue('x'.repeat(100))
  // Stopped in `beforeinput`: the box never held it, not even for an event.
  expect(await longestSeen(page)).toBeLessThanOrEqual(MAX)
  // Said to a screen reader, since the box did not change.
  await expect(live(page)).toHaveText('Pasted text attached as a file: 4,050 characters')
  // And `fill` over the whole box: the same, the box as it was.
  await box(page).fill('f'.repeat(32_001))
  await expect(chips(page)).toHaveCount(2)
  await expect(box(page)).toHaveValue('x'.repeat(100))
  expect(await longestSeen(page)).toBeLessThanOrEqual(MAX)
})

const cdpOf = (page: Page): Promise<CDPSession> => page.context().newCDPSession(page)

test('a text dropped on the box that would take it over the limit is attached whole', async ({
  page,
}) => {
  await openWithKey(page)
  await box(page).fill('x'.repeat(3990))
  await watchBox(page)
  const cdp = await cdpOf(page)
  const at = (await box(page).boundingBox())!
  const data = { items: [{ mimeType: 'text/plain', data: 'd'.repeat(500) }], dragOperationsMask: 1 }
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
    await cdp.send('Input.dispatchDragEvent', { type, x: at.x + 20, y: at.y + 10, data })
  await expect(chips(page)).toHaveCount(1)
  await expect(chips(page).locator('.awr-file__note')).toHaveText('Pasted text · 500 characters')
  await expect(box(page)).toHaveValue('x'.repeat(3990))
  expect(await longestSeen(page)).toBeLessThanOrEqual(MAX)
})

test('an IME’s commit that takes the box over the limit is taken back out and attached whole (no beforeinput can stop it)', async ({
  page,
}) => {
  await openWithKey(page)
  await box(page).fill('a'.repeat(3995))
  await box(page).press('End')
  const cdp = await cdpOf(page)
  const word = '日本語のテキストです'
  await cdp.send('Input.imeSetComposition', {
    text: word,
    selectionStart: word.length,
    selectionEnd: word.length,
  })
  // While it composes the box is the IME's: nothing is taken out of a composition.
  await expect(box(page)).toHaveValue('a'.repeat(3995) + word)
  await cdp.send('Input.insertText', { text: word })
  await expect(chips(page)).toHaveCount(1)
  await expect(chips(page).locator('.awr-file__note')).toHaveText('Pasted text · 10 characters')
  await expect(box(page)).toHaveValue('a'.repeat(3995))
  // The box went back: that is what is said, and it stays said.
  await expect(live(page)).toHaveText('Pasted text attached as a file: 10 characters')
  await page.waitForTimeout(300)
  await expect(live(page)).toHaveText('Pasted text attached as a file: 10 characters')
  // One that fits stays where it was typed.
  await cdp.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 })
  await cdp.send('Input.insertText', { text: 'かな' })
  await expect(box(page)).toHaveValue('a'.repeat(3995) + 'かな')
  await expect(chips(page)).toHaveCount(1)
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
  await expect(live(page)).toHaveText('Pasted text attached as a file: 1,001 characters')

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
  await expect(page.locator(`.awr-filelist__item[data-path="${path}"]`)).toBeVisible()
})

// A 1x1 PNG: a picture the composer reads (and does not need to make smaller).
const ONE_PIXEL_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

// ── the composer on a test-only page: the props the demo never has ─────────────

test.describe('the composer alone (a test-only page)', () => {
  let site: IPageServer
  test.beforeAll(async () => {
    site = await startPageServer('composer-page.ts')
  })
  test.afterAll(async () => {
    await site.close()
  })

  const show = async (page: Page, options: ComposerPageOptions) => {
    await page.goto(site.url)
    await expect(page.locator('#status')).toHaveText('ready')
    await page.evaluate(
      (o) =>
        (window as unknown as { composerPage: ComposerPageApi }).composerPage.show(
          o as ComposerPageOptions,
        ),
      options,
    )
    await expect(box(page)).toBeVisible()
  }
  const runs = (page: Page): Promise<ComposerRun[]> =>
    page.evaluate(() =>
      (window as unknown as { composerPage: ComposerPageApi }).composerPage.runs(),
    )
  const paths = (page: Page): Promise<string[]> =>
    page.evaluate(() =>
      (window as unknown as { composerPage: ComposerPageApi }).composerPage.paths(),
    )
  const readFile = (page: Page, path: string): Promise<string | undefined> =>
    page.evaluate(
      (p) => (window as unknown as { composerPage: ComposerPageApi }).composerPage.read(p),
      path,
    )
  const finals = (page: Page, texts: string[]) =>
    page.evaluate(
      (t) => (window as unknown as { composerPage: ComposerPageApi }).composerPage.finals(t),
      texts,
    )
  const attachFile = (page: Page, name: string, text: string, mimeType = 'text/plain') =>
    page.locator('input[type="file"]').setInputFiles({ name, mimeType, buffer: Buffer.from(text) })
  const sendButton = (page: Page) => page.getByRole('button', { name: 'Send', exact: true })
  const notice = (page: Page) => page.locator('.awr-notice')

  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  })

  test('a send while a picked picture is still being read waits for it and goes with it', async ({
    page,
  }) => {
    await show(page, { files: 'memory' })
    await page.evaluate(() =>
      (window as unknown as { composerPage: ComposerPageApi }).composerPage.holdReads(),
    )
    await page.locator('input[type="file"]').setInputFiles({
      name: 'me.png',
      mimeType: 'image/png',
      buffer: Buffer.from(ONE_PIXEL_PNG, 'base64'),
    })
    await box(page).fill('Make a picture of me')
    await sendButton(page).click()
    // The read is still held: the picture is no chip yet, and nothing went without it.
    await expect.poll(async () => (await runs(page)).length).toBe(0)
    await expect(box(page)).toHaveValue('Make a picture of me')
    await expect(chips(page)).toHaveCount(0)
    const released = await page.evaluate(() =>
      (window as unknown as { composerPage: ComposerPageApi }).composerPage.releaseReads(),
    )
    expect(released).toBeGreaterThan(0)
    // Sent once, with the picture: named for the model and saved in the workspace.
    await expect.poll(async () => (await runs(page)).length).toBe(1)
    const [run] = await runs(page)
    expect(run.goal).toContain('Make a picture of me')
    expect(run.goal).toContain('(also saved as /attachments/me.png)')
    expect(run.attachments?.map((a) => a.name)).toEqual(['me.png'])
    expect(await paths(page)).toContain('/attachments/me.png')
    await expect(box(page)).toHaveValue('')
    await expect(chips(page)).toHaveCount(0)
    expect((await runs(page)).length).toBe(1)
  })

  for (const [what, change] of [
    ['the text is edited', (page: Page) => box(page).fill('Make a picture of you')],
    [
      'the chat is another',
      (page: Page) =>
        page.evaluate(() =>
          (window as unknown as { composerPage: ComposerPageApi }).composerPage.newChat(),
        ),
    ],
  ] as const) {
    test(`a press made while a picture is read is taken back when ${what} meanwhile`, async ({
      page,
    }) => {
      await show(page, { files: 'memory' })
      await page.evaluate(() =>
        (window as unknown as { composerPage: ComposerPageApi }).composerPage.holdReads(),
      )
      await page.locator('input[type="file"]').setInputFiles({
        name: 'me.png',
        mimeType: 'image/png',
        buffer: Buffer.from(ONE_PIXEL_PNG, 'base64'),
      })
      await box(page).fill('Make a picture of me')
      await sendButton(page).click()
      await change(page)
      await page.evaluate(() =>
        (window as unknown as { composerPage: ComposerPageApi }).composerPage.releaseReads(),
      )
      await page.waitForTimeout(300)
      expect(await runs(page)).toEqual([])
    })
  }

  test('a host WITHOUT longText: no limit, no counter, nothing routed, every text inlined whole', async ({
    page,
  }) => {
    await show(page, { files: 'memory' })
    await expect(box(page)).not.toHaveAttribute('maxlength')
    await box(page).fill('w'.repeat(10_000))
    await expect(box(page)).toHaveValue('w'.repeat(10_000))
    await expect(page.locator('.awr-composer2__count')).toHaveCount(0)
    await expect(live(page)).toHaveCount(0)
    // A long paste goes into the box, as it always did.
    await box(page).fill('')
    await paste(page, 'p'.repeat(6000))
    await expect(box(page)).toHaveValue('p'.repeat(6000))
    // An IME's long commit too.
    const cdp = await cdpOf(page)
    await cdp.send('Input.imeSetComposition', { text: '漢字', selectionStart: 2, selectionEnd: 2 })
    await cdp.send('Input.insertText', { text: '漢字' })
    await expect(box(page)).toHaveValue('p'.repeat(6000) + '漢字')
    await expect(chips(page)).toHaveCount(0)
    // A long text file goes whole, path or not.
    await attachFile(page, 'long.txt', 'l'.repeat(9000) + 'END-OF-FILE')
    await expect(chips(page)).toHaveCount(1)
    await sendButton(page).click()
    await expect.poll(async () => (await runs(page)).length).toBe(1)
    const [run] = await runs(page)
    expect(run.goal).toContain('l'.repeat(9000) + 'END-OF-FILE')
    expect(run.goal).toContain('(also saved as /attachments/long.txt)')
    expect(run.goal).not.toContain('its beginning')
  })

  test('two final phrases in ONE result event both land - with and without a limit', async ({
    page,
  }) => {
    for (const longText of [undefined, { maxInputChars: MAX }]) {
      await show(page, { speech: true, ...(longText ? { longText } : {}) })
      await box(page).fill('Start:')
      await page.getByRole('button', { name: 'Dictate (speech to text)' }).click()
      await finals(page, ['first words', 'second words'])
      await expect(box(page)).toHaveValue('Start: first words second words')
    }
  })

  test('a dictation that would take the box over the limit is the whole text as a file; a short one goes in', async ({
    page,
  }) => {
    await show(page, { speech: true, longText: { maxInputChars: MAX } })
    await box(page).fill('d'.repeat(3990))
    await page.getByRole('button', { name: 'Dictate (speech to text)' }).click()
    await finals(page, ['in'])
    await expect(box(page)).toHaveValue('d'.repeat(3990) + ' in')
    const said = 'spoken words '.repeat(5).trim()
    await finals(page, [said])
    await expect(box(page)).toHaveValue('d'.repeat(3990) + ' in')
    await expect(chips(page).locator('.awr-file__name')).toHaveText(
      /^dictation-\d{4}-\d\d-\d\d-\d{6}\.txt$/,
    )
    await expect(chips(page).locator('.awr-file__note')).toHaveText(
      `Dictated text · ${said.length} characters`,
    )
    await expect(live(page)).toHaveText(
      `Dictated text attached as a file: ${said.length} characters`,
    )
    // Even one letter does not drop when it does not fit: a dictation is never "typing" (a box
    // full of blanks, so no space goes before it: the letter alone is what would be inserted).
    await box(page).fill(' '.repeat(MAX))
    await finals(page, ['a'])
    await expect(chips(page)).toHaveCount(2)
    await expect(box(page)).toHaveValue(' '.repeat(MAX))
  })

  test('a draft over the limit is attached whole; one that fits is appended', async ({ page }) => {
    await show(page, {
      longText: { maxInputChars: MAX },
      draft: { id: 'd1', text: 'r'.repeat(MAX + 1) },
    })
    await expect(chips(page)).toHaveCount(1)
    await expect(chips(page).locator('.awr-file__note')).toHaveText(
      'Pasted text · 4,001 characters',
    )
    await expect(box(page)).toHaveValue('')
    await show(page, { longText: { maxInputChars: MAX }, draft: { id: 'd2', text: 'short' } })
    await expect(box(page)).toHaveValue('short')
    await expect(chips(page)).toHaveCount(0)
  })

  test('attachments off: a long paste is refused in words, the box as it was; the full box promises no file', async ({
    page,
  }) => {
    await show(page, { longText: { maxInputChars: MAX }, attachments: false })
    await box(page).fill('x'.repeat(3000))
    await box(page).press('End')
    await paste(page, 'z'.repeat(1001))
    await expect(box(page)).toHaveValue('x'.repeat(3000))
    await expect(chips(page)).toHaveCount(0)
    await expect(notice(page)).toContainText(
      'The text is longer than a message holds (4,000 characters) — it was not inserted.',
    )
    await box(page).fill('x'.repeat(MAX))
    await expect(live(page)).toHaveText('The message is full: 4,000 characters.')
    await expect(live(page)).not.toContainText('file')
  })

  test('a long paste over maxBytes is refused in words, never cut', async ({ page }) => {
    await show(page, { longText: { maxInputChars: MAX }, attachments: { maxBytes: 5000 } })
    await paste(page, 'q'.repeat(6000))
    await expect(box(page)).toHaveValue('')
    await expect(chips(page)).toHaveCount(0)
    await expect(notice(page)).toContainText(/pasted-[\d-]+\.txt is larger than/)
  })

  test('a text the host converted goes as the host made it - never cut to the excerpt', async ({
    page,
  }) => {
    await show(page, {
      files: 'memory',
      convert: true,
      longText: { maxInputChars: MAX, excerptChars: MAX },
    })
    await attachFile(page, 'report.pdf', '%PDF-1.4 not really', 'application/pdf')
    await expect(chips(page).locator('.awr-file__name')).toHaveText('report.pdf.md')
    await sendButton(page).click()
    await expect.poll(async () => (await runs(page)).length).toBe(1)
    const [run] = await runs(page)
    expect(run.goal).toContain('END-OF-CONVERTED')
    expect(run.goal).not.toContain('its beginning')
    // A text file of "+" as long is the excerpt (the option is on): the two differ by `converted`.
    await attachFile(page, 'notes.txt', 'n'.repeat(6000) + 'END-OF-NOTES')
    await sendButton(page).click()
    await expect.poll(async () => (await runs(page)).length).toBe(2)
    const second = (await runs(page))[1]
    expect(second.goal).toContain('(its beginning; the whole text: /attachments/notes.txt)')
    expect(second.goal).not.toContain('END-OF-NOTES')
  })

  test('the excerpt is opt-in: longText without excerptChars inlines a long file whole', async ({
    page,
  }) => {
    await show(page, { files: 'memory', longText: { maxInputChars: MAX } })
    await attachFile(page, 'notes.txt', 'n'.repeat(6000) + 'END-OF-NOTES')
    await sendButton(page).click()
    await expect.poll(async () => (await runs(page)).length).toBe(1)
    expect((await runs(page))[0].goal).toContain('END-OF-NOTES')
  })

  test('never over another file: a name the workspace has gets -2, and the model is told that path', async ({
    page,
  }) => {
    await show(page, {
      files: 'memory',
      existing: { '/attachments/notes.txt': 'the older notes' },
      longText: { maxInputChars: MAX, excerptChars: MAX },
    })
    await attachFile(page, 'notes.txt', 'the newer notes')
    await sendButton(page).click()
    await expect.poll(async () => (await runs(page)).length).toBe(1)
    expect(await readFile(page, '/attachments/notes.txt')).toBe('the older notes')
    expect(await readFile(page, '/attachments/notes-2.txt')).toBe('the newer notes')
    const [run] = await runs(page)
    expect(run.goal).toContain('(also saved as /attachments/notes-2.txt)')
    expect(run.attachments).toEqual([{ name: 'notes.txt', path: '/attachments/notes-2.txt' }])
  })

  test('a save that fails: the message is NOT sent, the text and the chips stay, said in words', async ({
    page,
  }) => {
    await show(page, {
      files: 'failing',
      longText: { maxInputChars: MAX, excerptChars: MAX },
    })
    await paste(page, 's'.repeat(MAX + 10))
    await expect(chips(page)).toHaveCount(1)
    const name = (await chips(page).locator('.awr-file__name').textContent()) as string
    await box(page).fill('Summarise it')
    await sendButton(page).click()
    await expect(notice(page)).toContainText(
      `${name}: could not be saved in the files, so the message was not sent.`,
    )
    expect(await runs(page)).toEqual([])
    await expect(box(page)).toHaveValue('Summarise it')
    await expect(chips(page)).toHaveCount(1)
    expect(await paths(page)).toEqual([])
  })
})
