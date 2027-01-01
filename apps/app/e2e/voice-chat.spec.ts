import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page, ViewportSize } from '@playwright/test'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { startLocalMcpServer } from './servers.ts'
import { expect, test } from './test.ts'

/**
 * The conversation by voice in the BUILT app (Settings → Voice → Conversation): the way of
 * recognition and read aloud, with the person's Google key for the words and the device's own
 * voices (a stubbed `speechSynthesis`) for the answers. The microphone is Chromium's fake device
 * playing a file with speech in it every ten seconds, through the real `getUserMedia`, audio
 * worklet and recorder; every track it hands out is watched. Also run under the site's CSP
 * (`test:e2e:site`: the worklet is a file of the app, not a `blob:` script).
 * `TALK_RENDERS=<dir>` writes the renders (Russian, desktop, phone upright and on its side).
 */

const RATE = 16_000

/** Three quiet seconds, 1.2 s of a voice-like sound, six quiet: Chromium plays it in a loop. */
const fakeSpeech = (): string => {
  const [before, sound, after] = [3, 1.2, 6]
  const samples = RATE * (before + sound + after)
  const file = Buffer.alloc(44 + samples * 2)
  file.write('RIFF', 0)
  file.writeUInt32LE(36 + samples * 2, 4)
  file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16, 16)
  file.writeUInt16LE(1, 20)
  file.writeUInt16LE(1, 22)
  file.writeUInt32LE(RATE, 24)
  file.writeUInt32LE(RATE * 2, 28)
  file.writeUInt16LE(2, 32)
  file.writeUInt16LE(16, 34)
  file.write('data', 36)
  file.writeUInt32LE(samples * 2, 40)
  for (let i = RATE * before; i < RATE * (before + sound); i++) {
    const t = i / RATE
    // Harmonics that swell four times a second, as syllables do: noise suppression keeps it.
    const tone = [180, 360, 540, 720].reduce(
      (sum, hz, n) => sum + Math.sin(2 * Math.PI * hz * t) / (n + 1),
      0,
    )
    const swell = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t)
    file.writeInt16LE(Math.round(tone * swell * 7000), 44 + i * 2)
  }
  const path = join(mkdtempSync(join(tmpdir(), 'dd-talk-mic-')), 'speech.wav')
  writeFileSync(path, file)
  return path
}

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  permissions: ['microphone'],
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture=${fakeSpeech()}`,
      '--autoplay-policy=no-user-gesture-required',
      // Google's live host answers nothing: no test leaves this machine.
      '--host-resolver-rules=MAP generativelanguage.googleapis.com ~NOTFOUND',
    ],
  },
})

const HEARD = 'Book a table for two at seven.'
const ANSWER = 'Your table for two is booked.'

/**
 * Every microphone track is watched; the device's voice "says" each utterance at once, but one
 * with `__hold` in it, which lasts until it is cancelled.
 */
const instrument = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>
    const tracks: MediaStreamTrack[] = []
    w.__tracks = tracks
    w.__micAsked = 0
    const md = navigator.mediaDevices
    const real = md.getUserMedia.bind(md)
    md.getUserMedia = async (c) => {
      w.__micAsked = (w.__micAsked as number) + 1
      const stream = await real(c)
      tracks.push(...stream.getTracks())
      return stream
    }
    const said: string[] = []
    w.__said = said
    let held: SpeechSynthesisUtterance[] = []
    w.__held = () => held.length
    const synth = {
      speaking: false,
      speak(u: SpeechSynthesisUtterance) {
        said.push(u.text)
        const hold = w.__hold as string | undefined
        setTimeout(() => u.onstart?.(new Event('start') as never), 0)
        if (hold && u.text.includes(hold)) held.push(u)
        else setTimeout(() => u.onend?.(new Event('end') as never), 100)
      },
      cancel() {
        for (const u of held.splice(0)) u.onerror?.({ error: 'interrupted' } as never)
        held = []
      },
      pause() {},
      resume() {},
      getVoices: () => [
        { voiceURI: 'local-en', name: 'Ava', lang: 'en-US', localService: true, default: true },
      ],
      addEventListener() {},
      removeEventListener() {},
    }
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
  })

const live = (page: Page) =>
  page.evaluate(
    () =>
      ((window as unknown as { __tracks: MediaStreamTrack[] }).__tracks ?? []).filter(
        (t) => t.readyState === 'live',
      ).length,
  )
const micAsked = (page: Page) =>
  page.evaluate(() => (window as unknown as { __micAsked: number }).__micAsked)
const held = (page: Page) =>
  page.evaluate(() => (window as unknown as { __held: () => number }).__held())
const hold = (page: Page, words: string) =>
  page.evaluate((w) => {
    ;(window as unknown as { __hold: string }).__hold = w
  }, words)
/** Whether closing or reloading the page would ask first. */
const asksBeforeLeaving = (page: Page) =>
  page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const talkButton = (page: Page) =>
  page.getByRole('button', { name: 'Voice conversation', exact: true })
const startDialog = (page: Page) => page.getByRole('dialog', { name: 'Voice conversation' })
const consent = (page: Page) => page.getByTestId('talk-consent')
const end = (page: Page) => page.getByRole('button', { name: 'End', exact: true })
const userSaid = (page: Page, text: string) =>
  page.locator('.awr-msg--user .awr-msg__bubble', { hasText: text })
const block = (page: Page) => page.getByTestId('talk')
const talkSwitch = (page: Page) => page.getByRole('switch', { name: 'Voice conversation' })

const openVoiceSettings = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Voice' }).click()
}
const backToChat = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()

/** A question the app or the library asks outside a run: one word comes back (`agent.decide`). */
const isVerdict = (c: GeminiCall) => c.system.startsWith('You answer one closed question')

/** The quick model that talks while tasks work: it has the task functions, and nothing else. */
const isTalk = (c: GeminiCall) => c.tools.includes('task_start')

/**
 * A scripted model: whether words were said to the assistant and what an answer to a request
 * means are its closed questions; `call` is the tool the first step uses.
 */
const script =
  (
    tool?: { name: string; args: Record<string, unknown> },
    forIt: () => string = () => 'addressed',
  ) =>
  (c: GeminiCall) => {
    // A spoken reply is never read as a yes here: what allows an action is the person's tap.
    if (isVerdict(c)) return { text: c.system.includes('"addressed"') ? forIt() : 'unclear' }
    if (isTalk(c)) return { text: ANSWER }
    if (c.stage === 'planner') return plan('Do what was asked')
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
    if (c.stage === 'executor')
      return tool && c.functionResponses.length === 0 ? { call: tool } : { text: 'Done.' }
    return { text: ANSWER }
  }

const open = async (page: Page) => {
  await instrument(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
}

const tasksSwitch = (page: Page) =>
  block(page).getByRole('switch', { name: 'Several things at once' })

/**
 * Set up by recognition and read aloud; one thing at a time, unless it is `tasks`. The
 * conversation is on from the start, and so is doing several things at once.
 */
const turnOn = async (page: Page, { tasks = false } = {}) => {
  await openVoiceSettings(page)
  await expect(tasksSwitch(page)).toBeChecked()
  if (!tasks) {
    await tasksSwitch(page).click()
    await expect(page.getByTestId('talk-task-tokens')).toHaveCount(0)
  }
  await block(page)
    .getByRole('radio', { name: /Recognition and read aloud/ })
    .check()
  await backToChat(page)
  await expect(talkButton(page)).toBeVisible()
}

/** A person's tap on the button: not in the moment it took Stop's or Send's place, when a press
 * starts nothing. */
const tapTalk = async (page: Page) => {
  await expect(talkButton(page)).toBeVisible()
  await page.waitForTimeout(800)
  await talkButton(page).click()
}

/** The button, the start dialog, and the consent the first time. */
const begin = async (page: Page, how: 'Start' | 'Start without autopilot' = 'Start') => {
  await tapTalk(page)
  await page.waitForTimeout(750)
  await startDialog(page).getByRole('button', { name: how, exact: true }).click()
  await page.waitForTimeout(750)
  await consent(page).getByRole('button', { name: 'Allow and start' }).click()
  await expect.poll(() => live(page)).toBe(1)
}

test('on from the start: consent, the dialog, talk; the words are ordinary messages; End lets the microphone go', async ({
  page,
}) => {
  let words = HEARD
  const gemini = await mockGemini(page, script(), { transcribe: () => words })
  await open(page)
  // Offered with nothing switched on, and nothing heard before a tap.
  await expect(talkButton(page)).toBeVisible()
  expect(await micAsked(page)).toBe(0)
  await openVoiceSettings(page)
  await expect(talkSwitch(page)).toBeChecked()
  // With a Google key: streaming by default, each way with its price and where the sound goes.
  await expect(block(page).getByRole('radio', { name: /Google AI streaming/ })).toBeChecked()
  await expect(page.getByTestId('talk-way')).toContainText('About $0.012 a minute')
  await expect(page.getByTestId('talk-way')).toContainText(
    'Sound is sent to Google AI with your key to be written down.',
  )
  await block(page)
    .getByRole('radio', { name: /Recognition and read aloud/ })
    .check()
  await expect(page.getByTestId('talk-silence')).toHaveValue('3')
  await expect(page.getByTestId('talk-max')).toHaveValue('30')
  await backToChat(page)

  await tapTalk(page)
  await expect(startDialog(page)).toContainText('Autopilot will be on for this conversation')
  await page.waitForTimeout(750)
  await startDialog(page).getByRole('button', { name: 'Start', exact: true }).click()
  await expect(consent(page)).toContainText('Send the sound to Google AI?')
  // Refused: nothing starts, the microphone is not even asked for.
  await consent(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(consent(page)).toHaveCount(0)
  expect(await micAsked(page)).toBe(0)
  expect(gemini.transcriptions).toHaveLength(0)

  await begin(page)
  await expect(userSaid(page, HEARD)).toHaveCount(1, { timeout: 30_000 })
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __said: string[] }).__said.join(' ')))
    .toContain(ANSWER)
  await expect(page.getByText('Autopilot', { exact: true })).toBeVisible()
  expect(gemini.transcriptions[0].key).toBe('AIza-test-key')
  expect(await live(page)).toBe(1)

  // While it runs nothing else reads aloud or records, and leaving the page asks first.
  words = ''
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await expect(box(page)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Listen' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toHaveCount(0)
  // One voice mode at a time: the waveform button is not offered.
  await expect(page.getByRole('button', { name: 'Turn by turn', exact: true })).toHaveCount(0)
  expect(await asksBeforeLeaving(page)).toBe(true)
  await end(page).click()
  await expect.poll(() => live(page)).toBe(0)
  expect(await asksBeforeLeaving(page)).toBe(false)
  await expect(page.getByRole('button', { name: 'Listen' })).toHaveCount(1)
  await expect(userSaid(page, HEARD)).toBeVisible()
  await page.reload()
  await expect(userSaid(page, HEARD)).toBeVisible()

  // Again: agreed to and warned before, so the dialog starts it at once.
  await tapTalk(page)
  await expect(startDialog(page)).not.toContainText('Autopilot will be on')
  await page.waitForTimeout(750)
  await startDialog(page).getByRole('button', { name: 'Start', exact: true }).click()
  await expect.poll(() => live(page)).toBe(1)
  await expect(consent(page)).toHaveCount(0)
  await expect(page.getByText('Autopilot', { exact: true })).toBeVisible()
  await end(page).click()
  await expect.poll(() => live(page)).toBe(0)

  // Switched off and on again: who gets the sound is agreed to anew.
  await openVoiceSettings(page)
  await talkSwitch(page).click()
  await expect(page.getByTestId('talk-way')).toHaveCount(0)
  await backToChat(page)
  await expect(talkButton(page)).toHaveCount(0)
  await page.reload()
  await expect(box(page)).toBeVisible()
  await expect(talkButton(page)).toHaveCount(0)
  await openVoiceSettings(page)
  await expect(talkSwitch(page)).not.toBeChecked()
  await talkSwitch(page).click()
  await backToChat(page)
  await tapTalk(page)
  await page.waitForTimeout(750)
  await startDialog(page).getByRole('button', { name: 'Start', exact: true }).click()
  await expect(consent(page)).toBeVisible()
  await consent(page).getByRole('button', { name: 'Cancel' }).click()
})

test('the way in is the message box’s, not the header’s; "/voice" opens the same dialog', async ({
  page,
}) => {
  await mockGemini(page, script(), { transcribe: () => '' })
  await open(page)
  await turnOn(page)
  await expect(page.locator('.awr-chat__header .awr-voiceentry')).toHaveCount(0)
  await expect(page.locator('.awr-composer2 .awr-voiceentry')).toHaveCount(1)

  const command = page.getByRole('option', { name: /^\/voice/ })
  await box(page).fill('/voi')
  await expect(command).toContainText('Start a voice conversation')
  await box(page).press('Enter')
  await page.waitForTimeout(750)
  await startDialog(page).getByRole('button', { name: 'Start', exact: true }).click()
  await page.waitForTimeout(750)
  await consent(page).getByRole('button', { name: 'Allow and start' }).click()
  await expect.poll(() => live(page)).toBe(1)
  await expect(page.locator('.awr-msg--user')).toHaveCount(0)

  // Not offered while it goes.
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await box(page).fill('/')
  await expect(page.getByRole('option', { name: /^\/new/ })).toBeVisible()
  await expect(command).toHaveCount(0)
  await box(page).fill('')
  await end(page).click()
  await expect.poll(() => live(page)).toBe(0)

  // Picked from the list, agreed to before: the dialog's Start is the only tap left.
  await box(page).fill('/voi')
  await command.click()
  await page.waitForTimeout(750)
  await startDialog(page).getByRole('button', { name: 'Start', exact: true }).click()
  await expect.poll(() => live(page)).toBe(1)
  await end(page).click()
  await expect.poll(() => live(page)).toBe(0)
})

test('words not said to the assistant are shown, not sent, until the person sends them', async ({
  page,
}) => {
  // Said once; the loop of the fake microphone plays on, unheard.
  let words = 'We should buy some milk.'
  const gemini = await mockGemini(
    page,
    script(undefined, () => 'not'),
    { transcribe: () => words },
  )
  await open(page)
  await turnOn(page)
  await begin(page)
  // The words are quoted inside direction isolates.
  const talk = page.getByRole('group', { name: 'Voice conversation' })
  await expect(talk).toContainText(/Not sent: .?We should buy some milk\./, { timeout: 30_000 })
  words = ''
  await expect(page.locator('.awr-msg--user')).toHaveCount(0)
  expect(gemini.calls.filter((c) => c.stage === 'planner')).toHaveLength(0)
  await page.waitForTimeout(750)
  await talk.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(userSaid(page, 'We should buy some milk.')).toHaveCount(1)
  await end(page).click()
  await expect.poll(() => live(page)).toBe(0)
})

test('the microphone refused: said in words, nothing left open', async ({ page }) => {
  const gemini = await mockGemini(page, script())
  await open(page)
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
  })
  await turnOn(page)
  await tapTalk(page)
  await page.waitForTimeout(750)
  await startDialog(page).getByRole('button', { name: 'Start', exact: true }).click()
  await page.waitForTimeout(750)
  await consent(page).getByRole('button', { name: 'Allow and start' }).click()
  await expect(page.getByText('No access to the microphone', { exact: true })).toBeVisible()
  expect(await live(page)).toBe(0)
  expect(gemini.transcriptions).toHaveLength(0)
})

test('without autopilot an action is asked about once, and only the person’s tap allows it', async ({
  page,
}) => {
  let words = 'Write a note that says hi.'
  await mockGemini(page, script({ name: 'fs_write', args: { path: 'notes.md', content: 'hi' } }), {
    transcribe: () => words,
  })
  await open(page)
  await turnOn(page)
  await begin(page, 'Start without autopilot')
  const card = page.locator('.awr-voiceask')
  await expect(card).toContainText('Allow this action?', { timeout: 30_000 })
  words = ''
  await expect(card).toContainText('notes.md')
  // One prompt for one request: the transcript's own card gives way to the voice's.
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toHaveCount(1)
  await page.waitForTimeout(750)
  await page.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(page.locator('.awr-voiceask')).toHaveCount(0)
  await expect(page.locator('.awr-msg--assistant').last()).toContainText(ANSWER)
  await end(page).click()
  await expect.poll(() => live(page)).toBe(0)
})

test('on a phone a request no voice could answer brings the chat with its card, and the screen comes back after', async ({
  page,
}) => {
  test.slow()
  let words = 'Write a note that says hi.'
  await mockGemini(page, script({ name: 'fs_write', args: { path: 'notes.md', content: 'hi' } }), {
    transcribe: () => words,
  })
  await open(page)
  await turnOn(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await begin(page, 'Start without autopilot')
  const screen = page.locator('.awr-voicescreen')
  await expect(page.locator('.awr-voiceask')).toBeVisible({ timeout: 30_000 })
  await expect(screen).toBeVisible()
  // Never a clear answer: the voice asks again, then gives up.
  words = 'The weather is nice today.'
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __said: string[] }).__said.join(' ')), {
      timeout: 90_000,
    })
    .toContain('Please answer on the screen.')
  words = ''
  // The chat's own card.
  const allow = page.getByRole('button', { name: 'Allow once', exact: true })
  await expect(allow).toHaveCount(1)
  await expect(allow).toBeInViewport({ ratio: 1 })
  await expect(screen).toHaveCount(0)
  await allow.click()
  await expect(page.locator('.awr-msg--assistant').last()).toContainText(ANSWER)
  await expect(screen).toBeVisible()
  await end(page).click()
  await expect.poll(() => live(page)).toBe(0)
})

test('on autopilot an action that cannot be undone runs at once: nothing announced or asked', async ({
  page,
}) => {
  const mcp = await startLocalMcpServer({ cors: '*' })
  try {
    // Said once; the loop of the fake microphone plays on, unheard.
    let words = 'Send hi to the server.'
    const transcribe = () => {
      const now = words
      words = ''
      return now
    }
    await mockGemini(page, script({ name: 'docs__echo', args: { text: 'hi' } }), { transcribe })
    await open(page)
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('tab', { name: 'MCP servers' }).click()
    await page.getByRole('button', { name: 'Add a server' }).click()
    const form = page.getByTestId('mcp-form')
    await form.getByLabel('Address').fill(mcp.url)
    await form.getByLabel('Name (optional)').fill('docs')
    await form.getByRole('button', { name: 'Connect' }).click()
    await expect(page.locator('[data-mcp="docs"] [data-tool="docs__echo"]')).toHaveCount(1)
    await backToChat(page)
    await turnOn(page)
    await begin(page)
    await expect.poll(() => mcp.calls.length, { timeout: 30_000 }).toBe(1)
    await expect(page.locator('.awr-msg--assistant').last()).toContainText(ANSWER)
    await expect(page.locator('.awr-voiceask')).toHaveCount(0)
    const said = () => page.evaluate(() => (window as unknown as { __said: string[] }).__said)
    expect((await said()).join(' ')).not.toContain('I am about to')
    expect(mcp.calls).toHaveLength(1)
    await end(page).click()
    await expect.poll(() => live(page)).toBe(0)
  } finally {
    await mcp.close()
  }
})

test('several things at once: two from one sentence, asked after, one stopped, the other goes on without the conversation', async ({
  page,
}) => {
  test.slow()
  // Each is said once; the fake microphone's loop plays on, unheard.
  let words = ''
  const transcribe = () => {
    const now = words
    words = ''
    return now
  }
  const trains = 'find trains to Oslo'
  const hotels = 'find hotels in Bergen'
  const found = 'The Harbour Hotel has rooms.'
  let letGo = () => {}
  const held = new Promise<void>((resolve) => (letGo = resolve))
  const task = script()
  const gemini = await mockGemini(
    page,
    (c) => {
      if (isTalk(c)) {
        const done = c.functionResponses
        const [goal] = /GOAL:[^\n]*\n?[^\n]*/i.exec(c.user) ?? ['']
        if (/how is it going/i.test(goal)) {
          if (!done.length) return { call: { name: 'task_status', args: {} } }
          const running = JSON.stringify(done[0].response).match(/"running"/g) ?? []
          return { text: `Both are being worked on: ${running.length}.` }
        }
        if (/stop the trains/i.test(goal)) {
          if (!done.length) return { call: { name: 'task_status', args: {} } }
          const id = /"id":"([^"]+)","title":"\| Trains"/.exec(
            JSON.stringify(done[0].response),
          )?.[1]
          return done.length === 1
            ? { call: { name: 'task_stop', args: { id: id ?? '' } } }
            : { text: 'The trains are stopped.' }
        }
        const of = [
          { title: 'Trains', instructions: trains },
          { title: 'Hotels', instructions: hotels },
        ][done.length]
        return of ? { call: { name: 'task_start', args: of } } : { text: 'I have started both.' }
      }
      // The news of a task that is over, in the assistant's own words.
      if (/as the voice of an app's assistant/.test(c.system))
        return { text: 'Hotels: one was found.' }
      if (c.stage === 'executor') return { text: 'Looked it up.', waitFor: held }
      if (c.stage === 'synthesizer') return { text: found }
      return task(c)
    },
    { transcribe },
  )
  const said = () =>
    page.evaluate(() => (window as unknown as { __said: string[] }).__said.join(' '))
  await open(page)
  await turnOn(page, { tasks: true })
  await begin(page)
  words = `Please ${trains} and ${hotels}.`
  const list = page.getByRole('region', { name: 'Background tasks' })
  const row = (title: string) => list.locator('.awr-voicetask', { hasText: title })
  await expect(list.locator('.awr-voicetask')).toHaveCount(2, { timeout: 60_000 })
  await expect.poll(said, { timeout: 30_000 }).toContain('on it')
  const atWork = () => gemini.calls.filter((c) => c.stage === 'executor' && !isTalk(c)).length
  await expect.poll(atWork, { timeout: 30_000 }).toBe(2)

  words = 'How is it going?'
  await expect.poll(said, { timeout: 60_000 }).toContain('Both are being worked on: 2.')
  await expect(list.locator('.awr-voicetask.is-working')).toHaveCount(2)

  words = 'Stop the trains please.'
  await expect(row('Trains')).toHaveClass(/is-stopped/, { timeout: 60_000 })
  await expect(row('Hotels')).toHaveClass(/is-working/)

  // The conversation is over and another chat is open: it goes on, and leaving the page asks.
  const chat = new URL(page.url()).pathname
  await end(page).click()
  await expect.poll(() => live(page)).toBe(0)
  await page.getByRole('button', { name: 'New chat' }).first().click()
  await expect(userSaid(page, trains)).toHaveCount(0)
  await expect(row('Hotels')).toHaveClass(/is-working/)
  expect(await asksBeforeLeaving(page)).toBe(true)

  // The next conversation has it in its list, and says when it is over. Its button stands where
  // End was a moment ago.
  await page.waitForTimeout(750)
  await talkButton(page).click()
  await page.waitForTimeout(750)
  await startDialog(page).getByRole('button', { name: 'Start', exact: true }).click()
  await expect.poll(() => live(page)).toBe(1)
  await expect(row('Hotels')).toHaveClass(/is-working/)
  letGo()
  await expect(row('Hotels')).toHaveClass(/is-done/, { timeout: 30_000 })
  await expect.poll(said, { timeout: 60_000 }).toContain('Hotels')
  await end(page).click()
  await expect.poll(() => live(page)).toBe(0)
  await expect.poll(() => asksBeforeLeaving(page)).toBe(false)

  // What came of it is in the chat it was asked in, and there after a reload.
  await expect(page.locator('.awr-msg--assistant', { hasText: found })).toHaveCount(0)
  await page.goto(chat)
  await expect(userSaid(page, trains)).toHaveCount(1)
  await expect(page.locator('.awr-msg--assistant', { hasText: found })).toHaveCount(1)
  // Two tasks, and no run of the chat's own.
  expect(gemini.calls.filter((c) => c.stage === 'planner')).toHaveLength(2)
})

test('a lower token budget set while a task goes ends it early', async ({ page }) => {
  let letGo = () => {}
  const held = new Promise<void>((resolve) => (letGo = resolve))
  const task = script()
  let words = 'Find hotels in Bergen.'
  const gemini = await mockGemini(
    page,
    (c) => {
      if (isTalk(c))
        return c.functionResponses.length
          ? { text: 'On it.' }
          : {
              call: {
                name: 'task_start',
                args: { title: 'Hotels', instructions: 'Find hotels in Bergen' },
              },
            }
      // Its plan alone costs more than the budget to come, and less than the one it began with.
      if (c.stage === 'planner') return { ...task(c), waitFor: held, tokens: 300_000 }
      if (c.stage === 'synthesizer') return { text: 'No hotel was looked up.' }
      return task(c)
    },
    {
      transcribe: () => {
        const now = words
        words = ''
        return now
      },
    },
  )
  await open(page)
  await turnOn(page, { tasks: true })
  await begin(page)
  const planned = () => gemini.calls.filter((c) => c.stage === 'planner').length
  await expect.poll(planned, { timeout: 60_000 }).toBe(1)

  await openVoiceSettings(page)
  await expect.poll(() => live(page)).toBe(0)
  await page.getByTestId('talk-task-tokens').selectOption('250000')
  await backToChat(page)
  letGo()
  const told = page.locator('.awr-msg--assistant', { hasText: 'No hotel was looked up.' })
  await expect(told).toHaveCount(1, { timeout: 30_000 })
  await expect(told).toContainText('not everything in it worked')
  expect(gemini.calls.filter((c) => c.stage === 'executor' && !isTalk(c))).toEqual([])
})

test('a server removed stops the tasks by voice: asked first, their cards and the chat say so', async ({
  page,
}) => {
  const mcp = await startLocalMcpServer({ cors: '*' })
  try {
    const task = script()
    let words = 'Find hotels in Bergen.'
    await mockGemini(
      page,
      (c) => {
        if (isTalk(c))
          return c.functionResponses.length
            ? { text: 'On it.' }
            : {
                call: {
                  name: 'task_start',
                  args: { title: 'Hotels', instructions: 'Find hotels in Bergen' },
                },
              }
        // The task is at work until it is stopped.
        if (c.stage === 'executor') return { text: 'Looked.', waitFor: new Promise(() => {}) }
        return task(c)
      },
      {
        transcribe: () => {
          const now = words
          words = ''
          return now
        },
      },
    )
    await open(page)
    const servers = async () => {
      await page.getByRole('button', { name: 'Settings' }).click()
      await page.getByRole('tab', { name: 'MCP servers' }).click()
    }
    const server = page.locator('[data-mcp="docs"]')
    await servers()
    await page.getByRole('button', { name: 'Add a server' }).click()
    const form = page.getByTestId('mcp-form')
    await form.getByLabel('Address').fill(mcp.url)
    await form.getByLabel('Name (optional)').fill('docs')
    await form.getByRole('button', { name: 'Connect' }).click()
    await expect(server.getByRole('status')).toHaveText('Connected')
    await backToChat(page)
    await turnOn(page, { tasks: true })
    await begin(page)
    const card = page.getByRole('region', { name: 'Background tasks' }).locator('.awr-voicetask')
    await expect(card).toHaveClass(/is-working/, { timeout: 60_000 })
    await end(page).click()
    await expect.poll(() => live(page)).toBe(0)

    // Settings over the chat, which stays with what goes: the removal asks, and no is no.
    await servers()
    const questions: string[] = []
    page.once('dialog', (d) => (questions.push(d.message()), void d.dismiss()))
    await server.getByRole('button', { name: 'Remove' }).click()
    await expect.poll(() => questions.length).toBe(1)
    expect(questions[0]).toContain('Answers are still being written. This stops them.')
    await expect(server).toHaveCount(1)
    page.once('dialog', (d) => void d.accept())
    await server.getByRole('button', { name: 'Remove' }).click()
    await expect(server).toHaveCount(0)
    await backToChat(page)
    await expect(card).toHaveClass(/is-stopped/)
    expect(await asksBeforeLeaving(page)).toBe(false)
    await expect(
      page.locator('.awr-msg--assistant', { hasText: 'Background task "Hotels": stopped.' }),
    ).toHaveCount(1)
  } finally {
    await mcp.close()
  }
})

test('a phone: a task’s request that the voice leaves to the screen has its buttons there', async ({
  page,
}) => {
  test.slow()
  await page.setViewportSize({ width: 390, height: 844 })
  let words = 'Write a note that says hi.'
  const task = script({ name: 'fs_write', args: { path: 'notes.md', content: 'hi' } })
  await mockGemini(
    page,
    (c) =>
      isTalk(c) && !c.functionResponses.length
        ? {
            call: { name: 'task_start', args: { title: 'Note', instructions: 'Write a note' } },
          }
        : task(c),
    { transcribe: () => words },
  )
  await open(page)
  await turnOn(page, { tasks: true })
  await begin(page, 'Start without autopilot')
  await expect(page.locator('.awr-voiceask')).toContainText('Allow this action?', {
    timeout: 60_000,
  })
  words = 'Hmm, the weather.'
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __said: string[] }).__said.join(' ')), {
      timeout: 90_000,
    })
    .toContain('on the screen')
  words = ''
  const allow = page.getByRole('button', { name: 'Allow', exact: true })
  await expect(allow).toBeInViewport()
  await page.waitForTimeout(750)
  await allow.click()
  await expect(page.locator('.awr-voicetask.is-done')).toHaveCount(1, { timeout: 30_000 })
  await end(page).click()
  await expect.poll(() => live(page)).toBe(0)
})

test('a chat change ends it, and so does opening another screen', async ({ page }) => {
  await mockGemini(page, script(), { transcribe: () => HEARD })
  await open(page)
  await turnOn(page)
  // An answer being read aloud is stopped by a conversation that starts.
  await hold(page, ANSWER)
  await box(page).fill('Book a table')
  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByRole('button', { name: 'Listen' }).click()
  await expect.poll(() => held(page)).toBe(1)
  await hold(page, '')
  await begin(page)
  await expect.poll(() => held(page)).toBe(0)
  await expect(userSaid(page, HEARD)).toHaveCount(1, { timeout: 30_000 })
  await page.getByRole('button', { name: 'New chat' }).first().click()
  await expect.poll(() => live(page)).toBe(0)
  await expect(end(page)).toHaveCount(0)

  await tapTalk(page)
  await page.waitForTimeout(750)
  await startDialog(page).getByRole('button', { name: 'Start', exact: true }).click()
  await expect.poll(() => live(page)).toBe(1)
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect.poll(() => live(page)).toBe(0)
})

test('a chat not shown that asks does not reach the conversation of another', async ({ page }) => {
  const WRITE = { name: 'fs_write', args: { path: 'notes.md', content: 'hi' } }
  const other = script(WRITE)
  const spoken = script()
  await mockGemini(page, (c) => (c.user.includes('[typed]') ? other(c) : spoken(c)), {
    transcribe: () => HEARD,
  })
  await open(page)
  await turnOn(page)
  await box(page).fill('[typed] Write a note')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.locator('.awr-approval')).toContainText('notes.md')
  await page.getByRole('button', { name: 'New chat' }).first().click()
  const row = page.locator('.awr-history__item', { hasText: '[typed]' })
  await expect(row.locator('.awr-chatmark')).toHaveAttribute('data-activity', 'waiting')

  await begin(page, 'Start without autopilot')
  await expect(userSaid(page, HEARD)).toHaveCount(1, { timeout: 30_000 })
  await expect(page.locator('.awr-msg--assistant').last()).toContainText(ANSWER)
  // A move of the storage by another tab waits for the conversation, as for an answer.
  const locks = await page.evaluate(async () =>
    ((await navigator.locks.query()).held ?? []).map((l) => l.name ?? ''),
  )
  expect(locks.filter((name) => name.includes(':voice:'))).toHaveLength(1)
  // Nothing of the other chat's request: no card, and not a word of it said.
  await expect(page.locator('.awr-voiceask')).toHaveCount(0)
  await expect(page.locator('.awr-approval')).toHaveCount(0)
  const said = await page.evaluate(() => (window as unknown as { __said: string[] }).__said)
  expect(said.join(' ')).not.toMatch(/notes|allow/i)
  await end(page).click()
  await expect.poll(() => live(page)).toBe(0)
  // It waits where it was asked.
  await row.locator('.awr-history__open').click()
  await expect(page.locator('.awr-approval')).toContainText('notes.md')
})

test('/app/voice: its setting while it is off; on, the start dialog - never the microphone by itself', async ({
  page,
}) => {
  await mockGemini(page, script())
  await open(page)
  await openVoiceSettings(page)
  await talkSwitch(page).click()
  await backToChat(page)
  await page.goto('./voice')
  await expect(page.getByRole('tab', { name: 'Voice' })).toHaveAttribute('aria-selected', 'true')
  await expect(talkSwitch(page)).not.toBeChecked()
  await talkSwitch(page).click()
  await backToChat(page)
  await expect(talkButton(page)).toBeVisible()
  // With a chat saved, which opens under the offer, the address stays the offer's.
  await box(page).fill('Book a table')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page).toHaveURL(/\/chat\//)
  await expect(page.locator('.awr-msg--assistant').last()).toContainText(ANSWER)

  await page.goto('./voice')
  await expect(startDialog(page)).toBeVisible()
  await expect(userSaid(page, 'Book a table')).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/app/voice')
  expect(await micAsked(page)).toBe(0)
  await page.reload()
  await expect(startDialog(page)).toBeVisible()
  expect(await micAsked(page)).toBe(0)
  await startDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(startDialog(page)).toHaveCount(0)
})

test('on a phone, upright and on its side, and on a desktop: End is on the screen, nothing scrolls sideways', async ({
  page,
}) => {
  await mockGemini(page, script(), { transcribe: () => HEARD })
  await open(page)
  await turnOn(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await begin(page)
  for (const size of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size)
    await expect(end(page), `${size.width}x${size.height}`).toBeInViewport({ ratio: 1 })
    expect(await sidewaysScroll(page), `${size.width}x${size.height}`).toBe(0)
  }
  await end(page).click()
  await expect.poll(() => live(page)).toBe(0)
})

/** The chat list open or closed, at the size the window is now. */
const setList = async (page: Page, open: boolean) => {
  const sidebar = page.locator('.awr-chat__sidebar')
  // What the new size closes or opens has done so.
  await page.waitForTimeout(400)
  if ((await sidebar.count()) !== (open ? 1 : 0)) {
    // A list over a narrow chat covers its button.
    if (!open && (await page.locator('.awr-chat--narrow').count()) > 0)
      await page.keyboard.press('Escape')
    else await page.locator('.awr-chat__header button[aria-pressed]').first().click()
  }
  await expect(sidebar).toHaveCount(open ? 1 : 0)
  await page.waitForTimeout(400)
}

/** A window on its side, low, and small ones: the app's header and list leave the chat less. */
const LOW = [
  [844, 390],
  [740, 360],
  [667, 375],
  [568, 320],
] as const

/** What is wrong with the voice screen's boxes: under the header, cut, or to be scrolled to. */
const screenFaults = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = []
    const screen = document.querySelector<HTMLElement>('.awr-voicescreen')
    if (!screen) return ['no screen']
    if (screen.scrollHeight - screen.clientHeight > 1) out.push('the screen scrolls')
    const view = screen.getBoundingClientRect()
    const header = document.querySelector('.awr-chat__header')?.getBoundingClientRect()
    if (header && view.top < header.bottom - 1) out.push('the screen is under the header')
    const parts = screen.querySelectorAll(
      '.awr-voiceorb, .awr-voicescreen__state, .awr-voicescreen__hint, .awr-voicectl__circle',
    )
    for (const el of parts) {
      const r = el.getBoundingClientRect()
      if (getComputedStyle(el).display === 'none' || r.width < 2 || r.height < 2) continue
      const bottom = Math.min(view.bottom, innerHeight)
      if (r.top < view.top - 1 || r.bottom > bottom + 1)
        out.push(`${el.getAttribute('class')!.split(' ')[0]} is cut`)
    }
    return out
  })

/** The start dialog's buttons that are not whole, high enough and uncovered where they are. */
const dialogFaults = (page: Page) =>
  startDialog(page).evaluate((dialog) => {
    const box = dialog.getBoundingClientRect()
    const out: string[] = []
    const buttons = [...dialog.querySelectorAll('.awr-voicedialog__actions button')]
    if (buttons.length !== 3) out.push(`${buttons.length} buttons`)
    for (const button of buttons) {
      const r = button.getBoundingClientRect()
      const word = button.textContent
      if (r.top < box.top || r.bottom > Math.min(box.bottom, innerHeight) + 0.5)
        out.push(`${word}: not whole in view`)
      if (r.height < 39.5) out.push(`${word}: ${r.height} px high`)
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      if (!hit || !button.contains(hit)) out.push(`${word}: covered`)
    }
    return out
  })

test('a low window holds the start dialog’s buttons and the whole voice screen, the chats open or closed', async ({
  page,
}) => {
  test.slow()
  await mockGemini(page, script(), { transcribe: () => '' })
  await open(page)
  await turnOn(page)
  const sizes = [...LOW, [390, 844]] as const
  const faults: string[] = []
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await tapTalk(page)
    await expect(startDialog(page)).toBeVisible()
    // The dialog has settled.
    await page.waitForTimeout(400)
    for (const fault of await dialogFaults(page))
      faults.push(`the dialog at ${width}x${height}: ${fault}`)
    await startDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click()
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await begin(page)
  for (const [width, height] of sizes)
    for (const list of [false, true]) {
      await page.setViewportSize({ width, height })
      await setList(page, list)
      const at = `${width}x${height}, list ${list ? 'open' : 'closed'}`
      for (const fault of await screenFaults(page)) faults.push(`${at}: ${fault}`)
      await expect.soft(end(page), at).toBeInViewport({ ratio: 1 })
    }
  expect(faults).toEqual([])
})

test('the streamed way: Google’s socket gets the key and the sound, End closes it', async ({
  page,
}) => {
  await mockGemini(page, script())
  const socket = { urls: [] as string[], audio: 0, closed: false }
  await page.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
    socket.urls.push(ws.url())
    ws.onMessage((data) => {
      const message = JSON.parse(String(data)) as {
        setup?: unknown
        realtimeInput?: { audio?: unknown }
      }
      if (message.setup) ws.send(JSON.stringify({ setupComplete: {} }))
      if (message.realtimeInput?.audio) socket.audio++
    })
    ws.onClose(() => {
      socket.closed = true
    })
  })
  await open(page)
  await openVoiceSettings(page)
  // With a Google key the streamed way is the one, at its price, until another is chosen.
  await expect(block(page).getByRole('radio', { name: /Google AI streaming/ })).toBeChecked()
  await expect(block(page).locator('[data-way="gemini-live"]')).toContainText('$0.012')
  await backToChat(page)
  await tapTalk(page)
  await page.waitForTimeout(750)
  await startDialog(page).getByRole('button', { name: 'Start', exact: true }).click()
  await expect(consent(page)).toContainText('Google')
  await page.waitForTimeout(750)
  await consent(page).getByRole('button', { name: 'Allow and start' }).click()
  // The sound goes by the capture worklet, a file of the app.
  await expect.poll(() => socket.audio).toBeGreaterThan(5)
  expect(socket.urls).toEqual([
    'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.' +
      'GenerativeService.BidiGenerateContent?key=AIza-test-key',
  ])
  expect(await page.locator('body').innerText()).not.toContain('AIza-test-key')
  await end(page).click()
  await expect.poll(() => socket.closed).toBe(true)
  await expect.poll(() => live(page)).toBe(0)
})

test('the page’s policy lets Google’s live socket be opened', async ({ page }) => {
  // Says something under the site's headers (`test:e2e:site`): `vite preview` sends none.
  await page.goto('./')
  const refused = await page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const seen: string[] = []
        document.addEventListener('securitypolicyviolation', (e) => seen.push(e.blockedURI))
        const socket = new WebSocket('wss://generativelanguage.googleapis.com/ws/policy')
        socket.onclose = () => setTimeout(() => resolve(seen), 200)
      }),
  )
  expect(refused).toEqual([])
})

// ── renders ──────────────────────────────────────────────────────────────────

const RENDERS = process.env.TALK_RENDERS
/** A Russian app with the conversation on, by recognition and read aloud; its scripted words. */
const prepareRenders = async (
  browser: Browser,
  baseURL: string | undefined,
  size: ViewportSize,
) => {
  mkdirSync(RENDERS!, { recursive: true })
  const context = await browser.newContext({
    baseURL,
    viewport: size,
    deviceScaleFactor: 2,
    colorScheme: 'dark',
    serviceWorkers: 'block',
    locale: 'ru-RU',
    permissions: ['microphone'],
  })
  const page = await context.newPage()
  const said = { words: 'Запиши в заметки: купить молоко.', tool: true }
  await mockGemini(
    page,
    (c) => {
      if (isVerdict(c)) return { text: c.system.includes('"addressed"') ? 'addressed' : 'unclear' }
      if (c.stage === 'planner') return plan('Записать заметку')
      if (c.stage === 'replanner')
        return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
      if (c.stage === 'executor')
        return said.tool && c.functionResponses.length === 0
          ? { call: { name: 'fs_write', args: { path: 'notes.md', content: 'купить молоко' } } }
          : { text: 'Готово.' }
      return { text: 'Записал в заметки: купить молоко.' }
    },
    { transcribe: () => said.words },
  )
  await instrument(page)
  await page.goto('./')
  await page.getByRole('button', { name: /^Google AI/ }).click()
  await page.getByLabel('API-ключ').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Подключить' }).click()
  await page.getByRole('button', { name: 'Начать разговор' }).click()
  await page.getByRole('button', { name: 'Настройки' }).click()
  await page.getByRole('tab', { name: 'Голос' }).click()
  await page.getByRole('switch', { name: 'Разговор голосом' }).click()
  await block(page)
    .getByRole('radio', { name: /Распознавание и озвучка/ })
    .check()
  const shot = async (name: string) => {
    // What animates (the orb, the dialog) has settled.
    await page.waitForTimeout(600)
    await page.screenshot({ path: `${RENDERS}/${name}.png` })
  }
  const button = page.getByRole('button', { name: 'Разговор голосом', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Разговор голосом' })
  return { context, page, said, shot, button, dialog }
}

for (const size of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
]) {
  test(`renders at ${size.name}`, async ({ browser, baseURL }) => {
    test.skip(!RENDERS, 'TALK_RENDERS=<dir> writes the renders')
    test.setTimeout(180_000)
    const { context, page, said, button, dialog, ...app } = await prepareRenders(browser, baseURL, {
      width: size.width,
      height: size.height,
    })
    const shot = (name: string) => app.shot(`${name}-${size.name}`)
    // Its heading below the screen's own, which stays on top.
    await block(page).evaluate((el) => {
      ;(el as HTMLElement).style.scrollMarginTop = '80px'
      el.scrollIntoView({ block: 'start' })
    })
    await shot('settings')
    await page.getByRole('button', { name: 'Назад к чату' }).click()
    await button.click()
    await shot('start')
    await dialog.getByRole('button', { name: 'Начать без автопилота', exact: true }).click()
    await expect(consent(page)).toBeVisible()
    await shot('consent')
    await page.waitForTimeout(750)
    await consent(page).getByRole('button', { name: 'Разрешить и начать' }).click()
    await expect(page.locator('.awr-voiceask')).toBeVisible({ timeout: 30_000 })
    said.words = ''
    await shot('approval')
    await page.getByRole('button', { name: 'Разрешить', exact: true }).first().click()
    await expect(page.locator('.awr-msg--assistant').last()).toContainText('купить молоко')
    said.tool = false
    await shot('talk')
    await page.getByRole('button', { name: 'Завершить', exact: true }).click()
    await expect.poll(() => live(page)).toBe(0)
    await shot('end')
    // The same on autopilot: the warning accepted, the badge shown.
    said.words = 'Что у меня в заметках?'
    await button.click()
    await dialog.getByRole('button', { name: 'Начать', exact: true }).click()
    await expect.poll(() => live(page)).toBe(1)
    await expect(page.locator('.awr-msg--user')).toHaveCount(2, { timeout: 30_000 })
    await expect(page.locator('.awr-msg--assistant')).toHaveCount(2)
    await shot('talk-autopilot')
    // With the chats put away the screen is wide enough to lie on its side.
    if (size.name === 'landscape') {
      await page.getByRole('button', { name: 'Показать чаты' }).click()
      await shot('talk-autopilot-no-chats')
    }
    await page.getByRole('button', { name: 'Завершить', exact: true }).click()
    await context.close()
  })
}

test('renders of low windows', async ({ browser, baseURL }) => {
  test.skip(!RENDERS, 'TALK_RENDERS=<dir> writes the renders')
  test.setTimeout(240_000)
  const { context, page, said, shot, button, dialog } = await prepareRenders(browser, baseURL, {
    width: 1280,
    height: 800,
  })
  await page.getByRole('button', { name: 'Назад к чату' }).click()
  for (const [width, height] of LOW) {
    await page.setViewportSize({ width, height })
    await button.click()
    await shot(`start-${width}x${height}`)
    await dialog.getByRole('button', { name: 'Отмена', exact: true }).click()
  }
  /** Every low size, with the chats put away and with them open. */
  const eachLow = async (name: string) => {
    for (const [width, height] of LOW)
      for (const list of [false, true]) {
        await page.setViewportSize({ width, height })
        await setList(page, list)
        await shot(`${name}-${width}x${height}${list ? '-chats' : ''}`)
      }
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.waitForTimeout(400)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await button.click()
  await dialog.getByRole('button', { name: 'Начать без автопилота', exact: true }).click()
  await page.waitForTimeout(750)
  await consent(page).getByRole('button', { name: 'Разрешить и начать' }).click()
  await expect(page.locator('.awr-voiceask')).toBeVisible({ timeout: 30_000 })
  said.words = ''
  await eachLow('approval')
  await page.getByRole('button', { name: 'Разрешить', exact: true }).first().click()
  await expect(page.locator('.awr-msg--assistant').last()).toContainText('купить молоко')
  await eachLow('talk')
  await context.close()
})
