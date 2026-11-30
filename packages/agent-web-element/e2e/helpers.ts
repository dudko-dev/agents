import { expect, type Locator, type Page } from '@playwright/test'
import { plan, type GeminiCall, type GeminiReply } from '../../agent-web-react/e2e/gemini.ts'
import { HOST_SCRIPT, pageHtml, type IPageServer } from './page-server.ts'

/** One recorded event of the element (`HOST_SCRIPT` records them on the document). */
export interface Recorded {
  name: string
  target: string
  detail: Record<string, unknown>
  bubbles: boolean
  composed: boolean
}

/**
 * A page with `body` and a module script that configures each `<dd-agent-chat>` listed in
 * `configure` (by id) with the test model - after `extra` (a JS object literal, in the page's
 * scope: `VirtualFileSystem` and the element's exports are there) is merged into its config.
 */
export const openPage = async (
  page: Page,
  site: IPageServer,
  name: string,
  {
    body,
    head = '',
    configure = ['chat'],
    setup = '',
    lang,
  }: { body: string; head?: string; configure?: string[]; setup?: string; lang?: string },
): Promise<void> => {
  site.page(
    name,
    pageHtml({
      ...(lang ? { lang } : {}),
      head: `${HOST_SCRIPT}${head}`,
      body: `${body}
<script type="module">
  while (!window.hostReady) await new Promise((r) => setTimeout(r, 5))
  ${setup}
  for (const id of ${JSON.stringify(configure)}) configure(document.getElementById(id), window.extraConfig?.[id] ?? {})
  window.configured = true
</script>`,
    }),
  )
  await page.goto(site.url(name))
  await page.waitForFunction(() => (window as unknown as { configured?: boolean }).configured)
}

export const events = (page: Page): Promise<Recorded[]> =>
  page.evaluate(() => (window as unknown as { events: Recorded[] }).events)

export const eventNames = async (page: Page, target?: string): Promise<string[]> =>
  (await events(page)).filter((e) => !target || e.target === target).map((e) => e.name)

/** Type into a chat's message box and press its Send. */
export const send = async (chat: Locator, text: string, sendName = 'Send'): Promise<void> => {
  await chat.getByRole('textbox').first().fill(text)
  await chat.getByRole('button', { name: sendName, exact: true }).click()
}

/** The scripted model: a one-step plan, then `answer` (executor and synthesizer alike). */
export const answers =
  (answer: string | ((c: GeminiCall) => string)) =>
  (c: GeminiCall): GeminiReply =>
    c.stage === 'planner' || c.stage === 'replanner'
      ? plan('Answer')
      : { text: typeof answer === 'string' ? answer : answer(c) }

/** The page has no sideways scroll. */
export const expectNoSidewaysScroll = async (page: Page): Promise<void> => {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }))
  expect(scroll, 'the page scrolls sideways').toBeLessThanOrEqual(client)
}
