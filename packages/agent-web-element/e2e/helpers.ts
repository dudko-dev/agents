import { expect, test, type Locator, type Page } from '@playwright/test'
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
 * The project runs the element in the light DOM (`light`): every chat element of a page's `body`
 * gets the `light-dom` attribute. The `shadow` project runs it as it ships - in a shadow root.
 */
export const lightDom = (): boolean => test.info().project.name === 'light'

/** `body` for this project: `light-dom` on every `<dd-agent-chat>` / `<my-chat>` in the light one. */
export const forProject = (body: string): string =>
  lightDom() ? body.replace(/<(dd-agent-chat|my-chat)(?=[\s>])/g, '<$1 light-dom') : body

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
      body: `${forProject(body)}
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

/** Rules a page may well have - and worse - all by tag, none by class. */
export const HOSTILE_CSS = `<style>
  * { all: revert; }
  *, *::before, *::after { box-sizing: content-box; }
  html, body { font: 22px/3 "Comic Sans MS", cursive; letter-spacing: 3px; word-spacing: 9px;
    text-transform: uppercase; color: #c0f; background: #ffe; text-align: center; }
  div, section, aside, header, footer, main, span, p, ul, ol, li, form, label, details, summary
    { margin: 13px; padding: 11px; border: 3px dotted #f0f; background: #eef; line-height: 2.5; }
  button { background: hotpink; color: lime; border: 6px dashed lime; padding: 20px 40px;
    font: bold 26px serif; border-radius: 0; margin: 12px; box-shadow: 0 0 0 8px red;
    min-width: 200px; height: 80px; display: block; float: left; }
  input, textarea, select { border: 5px solid red; background: yellow; font-size: 30px;
    padding: 25px; width: 500px; display: block; }
  p { color: red; font-size: 28px; }
  ul, ol { list-style: square inside; }
  a { color: orange; text-decoration: wavy underline; }
  strong, b { font-weight: 100; color: green; }
  code, pre { font: 30px fantasy; background: black; color: white; }
  table, td, th { border: 4px double blue; padding: 30px; }
  svg { width: 120px; height: 120px; display: block; fill: currentColor; max-width: 100%; }
  path { stroke: red; stroke-width: 5; }
  [hidden] { display: block !important; }
</style>`

/**
 * Worse still, for a chat in a shadow root - which must keep all of it out: rules with classes,
 * ids and attributes that name the chat's own parts, and `!important` on every one. In the light
 * DOM these DO reach the chat (the README says so: a class rule outweighs the element's reset), so
 * only the `shadow` project uses them.
 */
export const HOSTILE_CLASS_CSS = `<style>
  .awr-chat, .awr-chat * , [class*="awr-"], #chat * { color: #0f0 !important;
    background: #f0f !important; font: italic 31px/4 "Comic Sans MS", cursive !important;
    letter-spacing: 6px !important; padding: 17px !important; margin: 9px !important;
    border: 7px groove red !important; box-shadow: 0 0 0 9px orange !important;
    text-transform: uppercase !important; display: block !important; float: right !important; }
  .awr-msg__bubble, .awr-md p, .awr-md code, .awr-md a { visibility: hidden !important;
    font-size: 40px !important; }
  button[aria-label], textarea, input[type="file"] { width: 600px !important; height: 99px !important;
    display: block !important; }
  dd-agent-chat svg, dd-agent-chat path { fill: red !important; stroke-width: 9 !important;
    width: 200px !important; }
</style>`

/** The page's CSS for this project's hostile page: tag rules, and in a shadow root the rest too. */
export const hostileCss = (): string =>
  lightDom() ? HOSTILE_CSS : `${HOSTILE_CSS}${HOSTILE_CLASS_CSS}`
