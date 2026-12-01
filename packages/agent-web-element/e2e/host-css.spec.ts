import { expect, test, type Browser, type Page } from '@playwright/test'
import { mockGemini } from '../../agent-web-react/e2e/gemini.ts'
import { answers, expectNoSidewaysScroll, hostileCss, lightDom, openPage, send } from './helpers.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * The page's CSS and the chat's, in both projects: `shadow` (the element as it ships, its chat in
 * an open shadow root) and `light` (`light-dom`: the chat in the page's DOM, scoped CSS). Checked:
 * - a hostile page draws the chat exactly as a page with no CSS does - every part's box and look
 *   compared, after an answer. Its tag rules (`* { all: revert }`, `button { … }`, `svg { … }`, a
 *   body font and letter spacing) in both; in a shadow root also class, id and attribute rules
 *   naming the chat's own parts, all `!important` (`HOSTILE_CLASS_CSS`), which the light DOM
 *   cannot keep out;
 * - the chat's CSS changes nothing of the page: the page's own elements look the same with the
 *   element on the page and without it;
 * - a theme token the page sets reaches the chat;
 * - no sideways scroll at 390 and 320 px, with the hostile page too.
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

/** A page's own elements, beside the chat: they must look the same with the chat and without. */
const PAGE_PARTS = `<header id="page-header"><h1 id="h1">Shop</h1><p id="p">Intro text</p>
  <button id="btn" type="button">Buy</button><input id="in" value="x" /><ul id="ul"><li>One</li></ul>
  <a id="a" href="#">Link</a><svg id="svg" viewBox="0 0 10 10"><path d="M0 0L10 10"/></svg></header>`

const ANSWER =
  'Answer with **bold**, `code`, [a link](https://example.com) and a list:\n\n- one\n- two'

/** The chat's parts whose boxes and looks are compared. */
const PARTS = [
  '.awr-chat',
  '.awr-chat__header',
  '.awr-chat__title',
  '.awr-chat__body',
  '.awr-chat__footer',
  '.awr-msg--user .awr-msg__bubble',
  '.awr-msg--assistant .awr-msg__bubble',
  '.awr-md p',
  '.awr-md strong',
  '.awr-md code',
  '.awr-md a',
  '.awr-md ul',
  '.awr-md li',
  '.awr-activity__summary',
  'textarea',
  'button[aria-label="Send"]',
  'button[aria-label="Attach files"]',
  'button[aria-label="Attach files"] svg',
  'button[aria-label="Attach files"] svg path',
  'input[type="file"]',
]

const PROPS = [
  'display',
  'position',
  'float',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
  'letter-spacing',
  'word-spacing',
  'text-transform',
  'text-align',
  'color',
  'background-color',
  'border-top-width',
  'border-top-style',
  'margin-top',
  'margin-left',
  'padding-top',
  'padding-left',
  'box-shadow',
  'list-style-type',
  'text-decoration-line',
  'fill',
  'stroke',
  'stroke-width',
  'box-sizing',
]

const look = (page: Page) =>
  page.evaluate(
    ({ parts, props }) => {
      // The chat's parts: in its shadow root, or (light-dom) in the element.
      const el = document.getElementById('chat')!
      const chat = el.shadowRoot ?? el
      const out: Record<string, unknown> = {}
      for (const sel of parts) {
        const el = chat.querySelector(sel)
        if (!el) {
          out[sel] = 'missing'
          continue
        }
        const cs = getComputedStyle(el)
        const r = el.getBoundingClientRect()
        out[sel] = {
          box: [r.x, r.y, r.width, r.height].map((n) => Math.round(n)),
          ...Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)])),
        }
      }
      return out
    },
    { parts: PARTS, props: PROPS },
  )

const pagePartsLook = (page: Page) =>
  page.evaluate(
    ({ props }) => {
      const out: Record<string, unknown> = {}
      for (const id of ['page-header', 'h1', 'p', 'btn', 'in', 'ul', 'a', 'svg']) {
        const cs = getComputedStyle(document.getElementById(id)!)
        out[id] = Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)]))
      }
      out.body = getComputedStyle(document.body).cssText || getComputedStyle(document.body).color
      return out
    },
    { props: PROPS },
  )

/**
 * The chat after one answer, on a page with `head` (the page's own parts above it), in a browser
 * context of its own - saved chats are the origin's, and a page must not open the last one's.
 */
const chatAfterAnswer = async (browser: Browser, name: string, head: string): Promise<Page> => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await mockGemini(page, answers(ANSWER))
  await openPage(page, site, name, {
    head,
    // `display: block` said by the page: the element is the PAGE's, and a page's `* { all: revert }`
    // reaches it - in a shadow root it outweighs the host's own `:host { display: block }` (the
    // chat inside is untouched either way: that is what is compared).
    // `motion="none"`: the chat at rest at once (a colour easing in would differ by timing).
    body: `${PAGE_PARTS}<dd-agent-chat id="chat" chat-title="Support" theme="light" motion="none"
      style="display: block; width: 900px; height: 600px"></dd-agent-chat>`,
  })
  await send(page.locator('#chat'), 'Tell me something')
  await expect(page.locator('#chat .awr-md strong')).toHaveText('bold')
  await expect(
    page.locator('#chat').getByRole('button', { name: 'Send', exact: true }),
  ).toBeVisible()
  // The same view whatever the timing of the follow-scroll: the transcript from its top.
  await page.evaluate(() => {
    const w = window as unknown as {
      deepActive: () => Element | null
      chatRoot: (el: Element) => ParentNode
    }
    ;(w.deepActive() as HTMLElement | null)?.blur()
    w.chatRoot(document.getElementById('chat')!).querySelector('.awr-chat__body')!.scrollTop = 0
  })
  return page
}

test("the page's tag rules do not reach into the chat", async ({ browser }) => {
  // The same chat on a page with no CSS and on the hostile page, the chat at the same place
  // (the page's parts are hidden for the comparison: they move with the page's CSS).
  const hide = '<style>#page-header { display: none !important; }</style>'
  const plainPage = await chatAfterAnswer(browser, 'plain.html', hide)
  const plain = await look(plainPage)
  const hostilePage = await chatAfterAnswer(browser, 'hostile.html', `${hostileCss()}${hide}`)
  const hostile = await look(hostilePage)
  for (const sel of PARTS) expect(plain[sel], sel).not.toBe('missing')
  if (process.env.DUMP_LOOK) {
    const { writeFileSync } = await import('node:fs')
    writeFileSync('/tmp/claude-0/s/plain.json', JSON.stringify(plain, null, 1))
    writeFileSync('/tmp/claude-0/s/hostile.json', JSON.stringify(hostile, null, 1))
    await hostilePage.screenshot({ path: '/tmp/claude-0/s/hostile.png' })
  }
  expect(hostile).toEqual(plain)
  // …and the answers' Markdown as the chat's sheet draws it (not as the browser alone would).
  const link = hostile['.awr-md a'] as Record<string, string>
  expect(link.color).toBe('rgb(79, 70, 229)') // --awr-accent, light
  const ul = hostile['.awr-md ul'] as Record<string, string>
  expect(ul['padding-left']).toBe('19.6px') // 1.4em, not the browser's 40px
  expect((hostile['.awr-md p'] as Record<string, string>)['margin-top']).toBe('0px')
  // The hidden file input stays hidden; the icons keep their size and their shapes.
  expect((hostile['input[type="file"]'] as { display: string }).display).toBe('none')
  const icon = hostile['button[aria-label="Attach files"] svg'] as { box: number[] }
  expect(icon.box[2]).toBeLessThan(30)
  expect(
    (hostile['button[aria-label="Attach files"] svg path'] as { box: number[] }).box[2],
  ).toBeGreaterThan(5)
  // Every icon of the chat is drawn (a shape with no geometry has an empty box).
  const empty = await hostilePage.$$eval(
    '#chat svg :is(path, circle, rect)',
    (shapes) =>
      shapes.filter((s) => {
        const r = s.getBoundingClientRect()
        return r.width === 0 && r.height === 0 && (s as SVGGraphicsElement).getBBox().width === 0
      }).length,
  )
  expect(empty).toBe(0)
  await plainPage.close()
  await hostilePage.close()
})

test('the chat changes nothing of the page around it', async ({ browser }) => {
  for (const [head, label] of [
    ['', 'no CSS'],
    [hostileCss(), 'hostile CSS'],
  ] as const) {
    // The page alone (the element's script loaded, no element on the page)…
    const alonePage = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openPage(alonePage, site, `alone-${label}.html`, {
      head,
      body: `${PAGE_PARTS}<div id="chat"></div>`,
      configure: [],
    })
    const alone = await pagePartsLook(alonePage)
    // …and with a chat that answered.
    const withPage = await chatAfterAnswer(browser, `with-${label}.html`, head)
    const withChat = await pagePartsLook(withPage)
    expect(withChat, label).toEqual(alone)
    await alonePage.close()
    await withPage.close()
  }
})

test('a theme token set by the page reaches the chat', async ({ page }) => {
  await mockGemini(page, answers('ok'))
  await openPage(page, site, 'tokens.html', {
    // In a shadow root the page cannot name `.awr-chat`: the token goes on the element itself,
    // which beats the host's own default. In the light DOM, on the chat's root as on any chat.
    head: lightDom()
      ? '<style>#chat .awr-chat { --awr-accent: rgb(1, 2, 3); }</style>'
      : '<style>#chat { --awr-accent: rgb(1, 2, 3); }</style>',
    body: '<dd-agent-chat id="chat" theme="light"></dd-agent-chat>',
  })
  await send(page.locator('#chat'), 'hi')
  await expect(page.locator('#chat .awr-msg--user .awr-msg__bubble')).toHaveCSS(
    'background-color',
    'rgb(1, 2, 3)',
  )
})

for (const width of [390, 320]) {
  test(`no sideways scroll at ${width} px, on a plain page and on the hostile one`, async ({
    browser,
  }) => {
    for (const [head, name] of [
      ['<style>body { margin: 0 }</style>', `narrow-${width}.html`],
      [hostileCss(), `narrow-hostile-${width}.html`],
    ] as const) {
      // Each page in a context of its own: on one origin the second page would reopen the first
      // page's saved chat (saved chats are on, the latest is resumed) - two answers, and whether
      // the first was saved before the navigation is a race.
      const page = await browser.newPage({ viewport: { width, height: 800 } })
      await mockGemini(
        page,
        answers(
          `${ANSWER}\n\n${'A long line without breaks: '.repeat(4)}https://example.com/${'x'.repeat(120)}`,
        ),
      )
      await openPage(page, site, name, {
        head,
        body: '<dd-agent-chat id="chat" style="height: 640px"></dd-agent-chat>',
      })
      await expectNoSidewaysScroll(page)
      await send(page.locator('#chat'), 'Tell me something long')
      await expect(page.locator('#chat .awr-md strong')).toHaveText('bold')
      await expectNoSidewaysScroll(page)
      // The chat fits the screen.
      const box = await page.locator('#chat .awr-chat').boundingBox()
      expect(box!.x + box!.width).toBeLessThanOrEqual(width + 0.5)
      // The Chats panel over a phone's chat.
      await page.locator('#chat').getByRole('button', { name: 'Show chats' }).click()
      await expect(page.locator('#chat .awr-chat__sidebar')).toBeVisible()
      await expectNoSidewaysScroll(page)
      await page.close()
    }
  })
}
