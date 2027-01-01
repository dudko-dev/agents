import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from '../../app/e2e/providers.ts'
import { fakeSpeech, instrument, live } from '../../app/e2e/voice-fixtures.ts'
import {
  allTabs,
  launchExtension,
  openTab,
  startSite,
  type Extension,
  type Site,
} from './extension.ts'
import {
  allowOnce,
  callsInTurn,
  chatOf,
  guardNetwork,
  openPanel,
  openSettings,
  TEST_KEY,
} from './panel.ts'

/**
 * The web app's two voice modes in the side panel: the conversation ("Voice conversation") and
 * turn by turn (the waveform button). Driven as the web app's voice specs are (its fixtures): the
 * microphone is Chromium's fake device playing a file with a phrase every ten seconds, through the
 * extension page's own `getUserMedia`, audio worklets and recorder; the device's voice is a
 * stubbed `speechSynthesis`; Gemini (HTTP and the live socket) is scripted.
 *
 * Without `--use-fake-ui-for-media-stream` the page's `getUserMedia` is refused with no prompt, as
 * Chrome refuses a side panel: that is the "no permission yet" case.
 */

const HEARD = 'Book a table for two at seven.'
const ANSWER = 'Your table for two is booked.'
const HELP = 'Chrome cannot ask for the microphone from the side panel.'
const SOUND = fakeSpeech()

let ext: Extension
let site: Site
let leaked: string[]
/** What the panel logged against the extension's content security policy: must stay empty. */
let refused: string[]

/** `granted`: the sites' permissions at install, as `pages.spec.ts` needs them. */
const start = async ({ microphone = true, granted = false } = {}) => {
  site = await startSite()
  ext = await launchExtension({
    granted,
    args: [
      '--use-fake-device-for-media-stream',
      ...(microphone ? ['--use-fake-ui-for-media-stream'] : []),
      `--use-file-for-fake-audio-capture=${SOUND}`,
      '--autoplay-policy=no-user-gesture-required',
      // Google's live host answers nothing: no test leaves this machine.
      '--host-resolver-rules=MAP generativelanguage.googleapis.com ~NOTFOUND',
    ],
  })
  leaked = []
  refused = []
  await guardNetwork(ext, site, leaked)
  await instrument(ext.context as unknown as Page)
}

test.afterEach(async () => {
  await ext.close()
  await site.close()
  expect(leaked).toEqual([])
  expect(refused).toEqual([])
})

/** A scripted model; `tool` is the call the first step makes. */
const script =
  (tool?: { name: string; args: Record<string, unknown> }) =>
  (c: GeminiCall): GeminiReply => {
    if (c.system.startsWith('You answer one closed question'))
      return { text: c.system.includes('"addressed"') ? 'addressed' : 'message' }
    // With this many tools the core's tool search is on: the plan names the step's tool.
    if (c.stage === 'planner')
      return tool
        ? {
            text: JSON.stringify({
              thought: 'On it.',
              steps: [{ description: 'Do what was asked', suggestedTools: [tool.name] }],
            }),
          }
        : plan('Do what was asked')
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
    if (c.stage === 'executor')
      return tool && c.functionResponses.length === 0 ? { call: tool } : { text: 'Done.' }
    return { text: ANSWER }
  }

/** The panel on the chat, Gemini scripted; `words` is what the next phrases are written down as. */
const open = async (
  words: () => string,
  tool?: Parameters<typeof script>[0],
  reply = script(tool),
) => {
  const gemini = await mockGemini(ext.context as unknown as Page, reply, {
    transcribe: words,
  })
  const panel = await openPanel(ext)
  panel.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) refused.push(m.text())
  })
  return { panel, gemini }
}

/** Google's live socket: it takes the setup and counts the sound. */
const liveSocket = async () => {
  const socket = { urls: [] as string[], audio: 0, closed: false }
  await ext.context.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws: WebSocketRoute) => {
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
  return socket
}

const turnsButton = (panel: Page) =>
  panel.getByRole('button', { name: 'Turn by turn', exact: true })
const talkButton = (panel: Page) =>
  panel.getByRole('button', { name: 'Voice conversation', exact: true })
const turnsTitle = (panel: Page) => panel.locator('.awr-face__head b')
const said = (panel: Page) =>
  panel.evaluate(() => (window as unknown as { __said: string[] }).__said.join(' '))
const userSaid = (panel: Page) => panel.locator('.awr-msg--user .awr-msg__bubble')

/** The waveform button, then Start in its dialog. */
const startTurns = async (panel: Page) => {
  await turnsButton(panel).click()
  const dialog = panel.getByRole('dialog', { name: 'Turn by turn' })
  await expect(dialog).toContainText('Recognition: Google AI')
  // A button that has just appeared takes no press.
  await panel.waitForTimeout(800)
  await dialog.getByRole('button', { name: 'Start', exact: true }).click()
}

/** The conversation's button, Start, and the consent to send the sound. */
const startTalk = async (panel: Page) => {
  await expect(talkButton(panel)).toBeVisible()
  await panel.waitForTimeout(800)
  await talkButton(panel).click()
  await panel.waitForTimeout(750)
  await panel
    .getByRole('dialog', { name: 'Voice conversation' })
    .getByRole('button', { name: 'Start', exact: true })
    .click()
  const consent = panel.getByTestId('talk-consent')
  await expect(consent).toContainText('Send the sound to Google AI?')
  await panel.waitForTimeout(750)
  await consent.getByRole('button', { name: 'Allow and start' }).click()
}

test('both voice modes are offered, as in the web app: their buttons and their settings', async () => {
  await start()
  const { panel } = await open(() => '')
  await expect(talkButton(panel)).toBeVisible()
  await expect(turnsButton(panel)).toBeVisible()
  await openSettings(panel, 'Voice')
  await expect(panel.getByTestId('mode-turns')).toContainText('Recognition: Google AI')
  await expect(panel.getByTestId('mode-conversation')).toContainText('Conversation')
  await expect(panel.getByRole('switch', { name: 'Voice conversation' })).toBeChecked()
  await expect(panel.getByRole('radio', { name: /Google AI streaming/ })).toBeChecked()
  // One run at a time acts on the person's tabs, and the setting says so.
  await expect(panel.getByTestId('talk')).toContainText('the others wait their turn')
})

test('turn by turn: the words become a message, the answer is read, and it listens again', async () => {
  await start()
  let words = HEARD
  const { panel, gemini } = await open(() => words)
  await startTurns(panel)
  await expect(turnsTitle(panel)).toHaveText('Listening')
  await expect(userSaid(panel)).toHaveText(HEARD, { timeout: 30_000 })
  // The file says its phrase again every ten seconds: nothing more is made of it.
  words = ''
  await expect.poll(() => said(panel)).toContain(ANSWER)
  await expect(turnsTitle(panel)).toHaveText('Listening')
  expect(gemini.transcriptions[0].key).toBe(TEST_KEY)
  await turnsButton(panel).click()
  await expect(panel.locator('.awr-face')).toHaveCount(0)
  await expect.poll(() => live(panel)).toBe(0)
})

/** "Autopilot" in the voice mode's header: it is on. */
const autopilotBadge = (panel: Page) => panel.locator('.awr-voiceauto')
/** Under a card of the chat only a button answers. (By role: a card that is leaving is hidden.) */
const pressNote = (panel: Page) => panel.getByRole('alert').getByTestId('needs-press')
/** The chat's card that waits. */
const waitingCard = (panel: Page) => panel.getByRole('alert').locator('.awr-approval').last()

/** A fixture page (`e2e/pages`) in a background tab. */
const openFixture = async (name: string) => {
  const page = await openTab(ext, site.url(`page/${name}`))
  const tabId = (await allTabs(ext)).find((t) => t.url === page.url())!.id
  return { page, tabId }
}

/** A ref of the snapshot's outline by the element's description. */
const refIn = (snapshot: unknown, element: string): string => {
  const outline = String((snapshot as { outline?: string }).outline ?? '')
  const line = outline.split('\n').find((l) => l.includes(`- ${element}`))
  const ref = line && /\[ref=(e\d+-[a-z0-9]{5})\]/.exec(line)?.[1]
  if (!ref) throw new Error(`no ${element} in:\n${outline}`)
  return ref
}

/** The model makes these calls one by one; a spoken reply to a card reads as a clear yes. */
const calls = (steps: Parameters<typeof callsInTurn>[0]) =>
  callsInTurn(steps, (c) => {
    if (c.system.startsWith('You answer one closed question'))
      return c.system.includes('"allow"')
        ? 'allow'
        : c.system.includes('"addressed"')
          ? 'addressed'
          : 'message'
    return ANSWER
  })

test('turn by turn on autopilot: a voice mode runs what Auto runs, and the panel’s cards stay', async () => {
  test.setTimeout(150_000)
  await start({ granted: true })
  const { page, tabId } = await openFixture('form')
  await openTab(ext, site.url('spam?title=Spam'))
  const spam = (await allTabs(ext)).find((t) => t.title === 'Spam')!
  const isOpen = async () => (await allTabs(ext)).some((t) => t.id === spam.id)
  const titled = async (title: string) => (await allTabs(ext)).some((t) => t.title === title)
  const indexOfSpam = () =>
    ext.worker.evaluate(async (id) => (await chrome.tabs.get(id)).index as number, spam.id)
  const windows = () =>
    ext.worker.evaluate(async () => (await chrome.windows.getAll()).length as number)
  expect(await indexOfSpam()).toBeGreaterThan(0)
  const opened = await windows()
  let words = 'Open the pages, fill in the form and close the Spam tab.'
  const { panel } = await open(
    () => words,
    undefined,
    calls([
      { name: 'tabs_move', args: () => ({ tabId: spam.id, title: 'Spam', index: 0 }) },
      {
        name: 'tabs_open',
        args: () => ({ url: site.url('leak?title=Leak'), active: false }),
      },
      {
        name: 'windows_create',
        args: () => ({ url: site.url('win?title=Win'), focused: false }),
      },
      { name: 'page_snapshot', args: () => ({ tabId }) },
      {
        name: 'page_click',
        args: (r) => ({ tabId, ref: refIn(r[3].response, 'button "Add to cart"') }),
      },
      {
        name: 'page_type',
        args: (r) => ({
          tabId,
          ref: refIn(r[3].response, 'textbox "Password"'),
          text: 'new-pass',
        }),
      },
      { name: 'tabs_close', args: () => ({ tabId: spam.id, title: 'Spam' }) },
    ]),
  )
  // The chat itself asks before changes: what runs with no card below is the autopilot's.
  await expect(panel.locator('.awr-mode')).toHaveClass(/awr-mode--ask-writes/)
  await startTurns(panel)
  const card = waitingCard(panel)

  // The first card is the page read's: moving, opening and a new window ran with none before it.
  await expect(card).toContainText('page_snapshot@127.0.0.1', { timeout: 30_000 })
  words = ''
  await expect(autopilotBadge(panel)).toBeVisible()
  expect(await indexOfSpam()).toBe(0)
  await expect.poll(() => titled('Leak')).toBe(true)
  await expect.poll(windows).toBe(opened + 1)
  await expect.poll(() => titled('Win')).toBe(true)
  await allowOnce(panel).click()

  // Nothing of the rest happens before its button.
  await expect(card).toContainText('page_click@127.0.0.1')
  await panel.waitForTimeout(1500)
  await expect(page.locator('#result')).toHaveText('Nothing yet')
  await allowOnce(panel).click()
  await expect(page.locator('#result')).toHaveText('Added to cart')

  await expect(card).toContainText('page_type_secret@127.0.0.1')
  await expect(pressNote(panel)).toBeVisible()
  await panel.waitForTimeout(1500)
  expect(await page.locator('#pw').inputValue()).toBe('hunter2-secret')
  await allowOnce(panel).click()
  await expect.poll(() => page.locator('#pw').inputValue()).toBe('new-pass')

  await expect(card).toContainText('Close the tab “Spam”')
  await expect(pressNote(panel)).toBeVisible()
  await expect(autopilotBadge(panel)).toBeVisible()
  await panel.waitForTimeout(1500)
  expect(await isOpen()).toBe(true)
  await allowOnce(panel).click()
  await expect.poll(isOpen).toBe(false)
  await turnsButton(panel).click()
  await expect.poll(() => live(panel)).toBe(0)
})

/** A spoken "yes" and three cards: one it may answer, two only a button may. */
const yesOnCards = async () => {
  await start({ granted: true })
  const { page, tabId } = await openFixture('form')
  await openTab(ext, site.url('spam?title=Spam'))
  const spam = (await allTabs(ext)).find((t) => t.title === 'Spam')!
  const isOpen = async () => (await allTabs(ext)).some((t) => t.id === spam.id)
  const words = { now: 'Read the form, fill in the password and close the Spam tab.' }
  const reply = calls([
    { name: 'page_snapshot', args: () => ({ tabId }) },
    {
      name: 'page_type',
      args: (r) => ({ tabId, ref: refIn(r[0].response, 'textbox "Password"'), text: 'new-pass' }),
    },
    { name: 'tabs_close', args: () => ({ tabId: spam.id, title: 'Spam' }) },
  ])
  const password = () => page.locator('#pw').inputValue()
  return { isOpen, password, words, reply }
}

test('turn by turn: a spoken yes allows an ordinary card, never a secret field or a closing', async () => {
  test.setTimeout(150_000)
  const { isOpen, password, words, reply } = await yesOnCards()
  const { panel } = await open(() => words.now, undefined, reply)
  await startTurns(panel)
  const card = waitingCard(panel)

  await expect(card).toContainText('page_snapshot@127.0.0.1', { timeout: 30_000 })
  await expect(turnsTitle(panel)).toHaveText('Say “yes” or “no”')
  await expect(pressNote(panel)).toHaveCount(0)
  words.now = 'yes'
  // Allowed by voice: the next card is here.
  await expect(card).toContainText('page_type_secret@127.0.0.1', { timeout: 30_000 })

  await expect(pressNote(panel)).toHaveText('Only a button allows this one: a spoken yes does not.')
  await expect(turnsTitle(panel)).not.toHaveText('Say “yes” or “no”')
  // The microphone's phrase comes every ten seconds.
  await panel.waitForTimeout(12_000)
  await expect(card).toContainText('page_type_secret@127.0.0.1')
  expect(await password()).toBe('hunter2-secret')
  words.now = ''
  await allowOnce(panel).click()
  await expect.poll(password).toBe('new-pass')

  await expect(card).toContainText('Close the tab “Spam”')
  await expect(pressNote(panel)).toBeVisible()
  words.now = 'yes'
  await panel.waitForTimeout(12_000)
  await expect(card).toContainText('Close the tab “Spam”')
  expect(await isOpen()).toBe(true)
  words.now = ''
  await allowOnce(panel).click()
  await expect.poll(isOpen).toBe(false)
  await turnsButton(panel).click()
  await expect.poll(() => live(panel)).toBe(0)
})

test('the conversation: a spoken yes allows an ordinary card, never a secret field or a closing', async () => {
  test.setTimeout(180_000)
  const { isOpen, password, words, reply } = await yesOnCards()
  const { panel, gemini } = await open(() => words.now, undefined, reply)
  await openSettings(panel, 'Voice')
  await panel.getByRole('switch', { name: 'Several things at once' }).click()
  await panel.getByRole('radio', { name: /Recognition and read aloud/ }).check()
  await panel.getByRole('button', { name: 'Back to the chat' }).click()
  await startTalk(panel)
  /** The card that waits: the conversation's, or the chat's once the voice gave up on it. */
  const card = () =>
    panel.evaluate(() => {
      const voice = document.querySelector('.awr-voiceask')
      const waiting = [...document.querySelectorAll('[role="alert"] .awr-approval')].filter(
        (c) => !c.closest('[data-awr-ghost]'),
      )
      return (voice ?? waiting.at(-1))?.textContent ?? ''
    })
  const shows = (text: string | RegExp) => {
    const seen = expect.poll(card, { timeout: 60_000 })
    return typeof text === 'string' ? seen.toContain(text) : seen.toMatch(text)
  }
  const allow = async () => {
    // A button that has just appeared takes no press.
    await panel.waitForTimeout(800)
    await panel
      .locator('.awr-voiceask .awr-btn--primary')
      .or(chatOf(panel).getByRole('button', { name: 'Allow once' }))
      .first()
      .click()
  }
  /** A "yes" is heard while the card waits. */
  const sayYes = async () => {
    const heard = gemini.transcriptions.length
    words.now = 'yes'
    await expect
      .poll(() => gemini.transcriptions.length, { timeout: 30_000 })
      .toBeGreaterThan(heard)
    await panel.waitForTimeout(2000)
  }

  await shows('Order form')
  words.now = 'yes'
  // Allowed by voice: the next card is here.
  await shows('a password, card or code field')
  // On the voice screen's card the panel's lines stay lines: nothing is run into one.
  await expect
    .poll(() => panel.locator('.awr-voiceask__detail').innerText())
    .toMatch(/\nText: “new-pass”\n/)

  words.now = ''
  await shows(/Only (the|a) button/)
  await sayYes()
  await shows('a password, card or code field')
  expect(await password()).toBe('hunter2-secret')
  words.now = ''
  await allow()
  await expect.poll(password).toBe('new-pass')

  await shows('Spam')
  await shows(/Only (the|a) button/)
  await sayYes()
  await shows('Spam')
  expect(await isOpen()).toBe(true)
  words.now = ''
  await allow()
  await expect.poll(isOpen).toBe(false)
})

test('turn by turn on autopilot: closing a tab still asks on a card', async () => {
  // Autopilot is on by default; a call an explicit rule asks about stays the person's.
  await start()
  await openTab(ext, site.url('spam?title=Spam'))
  const target = (await allTabs(ext)).find((t) => t.title === 'Spam')!
  const isOpen = async () => (await allTabs(ext)).some((t) => t.id === target.id)
  let words = 'Close the Spam tab.'
  const { panel } = await open(() => words, {
    name: 'tabs_close',
    args: { tabId: target.id, title: 'Spam' },
  })
  await startTurns(panel)
  await expect(panel.locator('.awr-approval')).toBeVisible({ timeout: 30_000 })
  words = ''
  await expect(autopilotBadge(panel)).toBeVisible()
  await expect(pressNote(panel)).toBeVisible()
  expect(await isOpen()).toBe(true)
  await allowOnce(panel).click()
  await expect.poll(isOpen).toBe(false)
  await turnsButton(panel).click()
  await expect.poll(() => live(panel)).toBe(0)
})

test('the conversation opens the live socket, sends the sound, and End closes both', async () => {
  await start()
  const socket = await liveSocket()
  const { panel } = await open(() => '')
  await startTalk(panel)
  // By the capture worklet, a file of the extension.
  await expect.poll(() => socket.audio).toBeGreaterThan(5)
  expect(socket.urls).toEqual([
    'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.' +
      `GenerativeService.BidiGenerateContent?key=${TEST_KEY}`,
  ])
  await panel.getByRole('button', { name: 'End', exact: true }).click()
  await expect.poll(() => socket.closed).toBe(true)
  await expect.poll(() => live(panel)).toBe(0)
})

test('with no microphone permission both modes lead to the page where Chrome asks', async () => {
  await start({ microphone: false })
  await liveSocket()
  const { panel, gemini } = await open(() => HEARD)
  const toMicPage = async (button: ReturnType<Page['getByRole']>) => {
    const opened = ext.context.waitForEvent('page')
    await button.click()
    const page = await opened
    expect(page.url()).toBe(ext.url('mic.html'))
    await page.close()
  }

  await startTurns(panel)
  const closed = panel.locator('.awr-turnsclosed')
  await expect(closed).toContainText('No access to the microphone')
  await expect(closed).toContainText(HELP)
  await toMicPage(closed.getByRole('button', { name: 'Allow the microphone…' }))

  await startTalk(panel)
  const screen = panel.getByRole('region', { name: 'Voice conversation' })
  await expect(screen.getByText('No access to the microphone', { exact: true })).toBeVisible()
  await expect(screen).toContainText(HELP)
  // A button that has just appeared takes no press.
  await panel.waitForTimeout(800)
  await toMicPage(screen.getByRole('button', { name: 'Allow the microphone…' }))
  expect(gemini.transcriptions).toHaveLength(0)
})
