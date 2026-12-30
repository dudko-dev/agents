import {
  chromium,
  type Browser,
  type BrowserContext,
  type LaunchOptions,
  type Page,
} from 'playwright'
import type { Meeting } from '../meet-url.ts'
import { HEARD_BINDING, installPageAudio, pageAudioSettings, SPEAK_FUNCTION } from './audio.ts'
import {
  isHeard,
  JOIN_BUTTONS,
  LEAVE_BUTTON,
  pageStateOf,
  type PageState,
  type PageView,
} from './state.ts'

/**
 * One meeting in a browser of its own: a guest without an account, a fresh context, gone when the
 * call is over. The browser says what it is - automated Chromium: nothing here hides that, and
 * nothing answers a captcha. Where Meet refuses it, the state says so.
 */
export interface MeetPage {
  /** What the page shows now. */
  state(): Promise<PageState>
  /** Whether it is in the call now with its microphone on. */
  heard(): Promise<boolean>
  /** Give the name and ask to join; false when the page offers no way to ask. */
  ask(name: string): Promise<boolean>
  /** Say this (mono 16-bit PCM of `SPOKEN_RATE`); undefined ends what is being said. */
  speak(pcm: Buffer | undefined): Promise<void>
  leave(): Promise<void>
  /** Close the browser and forget everything it held. */
  close(): Promise<void>
  /** The page or its browser is gone without `close()`. */
  onGone(listener: () => void): void
  readonly page: Page
}

export interface MeetPageOptions {
  /** The microphone's label: the bot's name. */
  label: string
  /** The call's sound: a block of one track (mono 16-bit PCM of `HEARD_RATE`). */
  onHeard: (track: number, pcm: Buffer) => void
  headless?: boolean
  /** Chromium's own sandbox (default: on, unless `CHROMIUM_NO_SANDBOX=1`). */
  sandbox?: boolean
  /** For tests: what to do with the context before it opens a page. */
  prepare?: (context: BrowserContext) => Promise<void>
}

const ARGS = [
  '--autoplay-policy=no-user-gesture-required',
  // The sound is paced by timers in the page: they must not sleep when no window shows it.
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
]

/** The browser runs somebody else's page: it is not given the server's keys. */
export const browserEnv = (env: Record<string, string | undefined>): Record<string, string> => {
  const known =
    /^(PATH|HOME|USER|TMPDIR|TEMP|TMP|LANG|LC_\w+|TZ|DISPLAY|WAYLAND_DISPLAY|XDG_\w+|DBUS_\w+|FONTCONFIG_\w+|SystemRoot|LOCALAPPDATA|APPDATA|https?_proxy|no_proxy)$/i
  return Object.fromEntries(
    Object.entries(env).filter(
      (e): e is [string, string] => known.test(e[0]) && e[1] !== undefined,
    ),
  )
}

export const launchOptions = (
  env: Record<string, string | undefined>,
  { headless = true, sandbox = env.CHROMIUM_NO_SANDBOX !== '1' }: Partial<MeetPageOptions> = {},
): LaunchOptions => ({
  headless,
  args: ARGS,
  chromiumSandbox: sandbox,
  env: browserEnv(env),
  // A Chromium of the system's (`CHROMIUM_PATH`), else the one Playwright installed.
  executablePath: env.CHROMIUM_PATH || undefined,
})

/** Whether a browser starts here at all: known before the first call, with what to do about it. */
export const checkBrowser = async (): Promise<void> => {
  try {
    await (await chromium.launch(launchOptions(process.env))).close()
  } catch (err) {
    throw new Error(
      `Chromium does not start here. In a container, or on Ubuntu, its sandbox is the usual reason: README, "Chromium's sandbox".\n${(err as Error).message.split('\n')[0]}`,
    )
  }
}

export const openMeetPage = async (
  meeting: Meeting,
  { label, onHeard, prepare, ...options }: MeetPageOptions,
): Promise<MeetPage> => {
  const browser: Browser = await chromium.launch(launchOptions(process.env, options))
  try {
    // English, for the words of `state.ts`.
    const context = await browser.newContext({ locale: 'en-US' })
    await prepare?.(context)
    await context.exposeBinding(HEARD_BINDING, ({ page: from }, track: unknown, pcm: unknown) => {
      // The page's own code can call this too: it could only make the bot hear something.
      if (from !== page || typeof track !== 'number' || typeof pcm !== 'string') return
      onHeard(track, Buffer.from(pcm, 'base64'))
    })
    await context.addInitScript(installPageAudio, pageAudioSettings(label))
    const page = await context.newPage()
    await page.goto(`${meeting.url}?hl=en`, { waitUntil: 'domcontentloaded' })

    const nameField = page.getByRole('textbox', { name: /your name/i })
    const gone = new Set<() => void>()
    let closing = false
    const lost = (): void => {
      if (!closing) for (const listener of gone) listener()
      gone.clear()
    }
    page.on('crash', lost)
    page.on('close', lost)
    browser.on('disconnected', lost)

    const view = async (): Promise<PageView> => ({
      ...(await page.evaluate(() => ({
        text: document.body?.innerText.slice(0, 100_000) ?? '',
        buttons: [...document.querySelectorAll('button, [role="button"]')]
          .filter((b) => (b as HTMLElement).offsetParent !== null)
          .map((b) => b.getAttribute('aria-label') ?? b.textContent ?? ''),
      }))),
      url: page.url(),
    })

    return {
      page,
      state: async () => pageStateOf(await view()),
      heard: async () => isHeard(await view()),
      async ask(name) {
        if (await nameField.isVisible()) await nameField.fill(name)
        const button = page.getByRole('button', { name: JOIN_BUTTONS }).first()
        try {
          await button.click({ timeout: 10_000 })
          return true
        } catch {
          return false
        }
      },
      async speak(pcm) {
        await page.evaluate(
          ([name, data]) =>
            (globalThis as unknown as Record<string, (pcm: string | null) => void>)[
              name as string
            ]?.(data),
          [SPEAK_FUNCTION, pcm ? pcm.toString('base64') : null] as const,
        )
      },
      async leave() {
        await page
          .getByRole('button', { name: LEAVE_BUTTON })
          .first()
          .click({ timeout: 3000 })
          .catch(() => {})
      },
      async close() {
        closing = true
        await browser.close().catch(() => {})
      },
      onGone(listener) {
        gone.add(listener)
      },
    }
  } catch (err) {
    await browser.close().catch(() => {})
    throw err
  }
}
