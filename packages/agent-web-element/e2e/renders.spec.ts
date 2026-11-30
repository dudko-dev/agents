import { expect, test } from '@playwright/test'
import { mockGemini } from '../../agent-web-react/e2e/gemini.ts'
import { answers, hostileCss, openPage, send } from './helpers.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * Renders for a person to look at (`ELEMENT_RENDERS=<dir>`; skipped otherwise): the element on a
 * plain page - empty, after an answer, in Russian - and on the hostile page (`hostileCss`) after an
 * answer, at 390 and 1280 px, light and dark, at deviceScaleFactor 2; in each project (shadow root,
 * light DOM), named by it.
 */

const DIR = process.env.ELEMENT_RENDERS
test.skip(!DIR, 'set ELEMENT_RENDERS=<dir> to write the renders')

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

const ANSWER =
  'Here is what I found:\n\n1. **Orders** ship in 2 days.\n2. Returns are free for `30` days.\n\n| Plan | Price |\n| - | - |\n| Basic | $5 |\n| Pro | $12 |\n\nSee [the policy](https://example.com/policy).'
const ANSWER_RU =
  'Вот что я нашёл:\n\n- **Заказы** отправляются за 2 дня.\n- Возврат бесплатный в течение `30` дней.'

for (const width of [390, 1280]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`renders at ${width}, ${theme}`, async ({ browser }) => {
      for (const [state, lang] of [
        ['empty', 'en'],
        ['answer', 'en'],
        ['russian', 'ru'],
        ['hostile', 'en'],
      ] as const) {
        const page = await browser.newPage({
          viewport: { width, height: width === 390 ? 844 : 800 },
          deviceScaleFactor: 2,
          colorScheme: theme,
        })
        await mockGemini(page, answers(lang === 'ru' ? ANSWER_RU : ANSWER))
        const bg = theme === 'dark' ? '#0b0d12' : '#f4f5f7'
        await openPage(page, site, `render-${width}-${theme}-${state}.html`, {
          head: `${state === 'hostile' ? hostileCss() : ''}<style>body { margin: 0; padding: ${width < 600 ? 0 : 24}px; background: ${bg}; }
            dd-agent-chat { display: block; height: ${width === 390 ? 844 : 720}px; max-width: 960px; margin: 0 auto; }</style>`,
          body: `<dd-agent-chat id="chat" chat-title="${lang === 'ru' ? 'Поддержка' : 'Support'}" theme="${theme}" ${
            lang === 'ru' ? 'lang="ru"' : ''
          }></dd-agent-chat>`,
        })
        const chat = page.locator('#chat')
        if (state !== 'empty') {
          await send(
            chat,
            lang === 'ru' ? 'Как работает доставка?' : 'How does shipping work?',
            lang === 'ru' ? 'Отправить' : 'Send',
          )
          await expect(chat.locator('.awr-msg--assistant .awr-md li').first()).toBeVisible()
        }
        await page.evaluate(() =>
          (
            (
              window as unknown as { deepActive: () => Element | null }
            ).deepActive() as HTMLElement | null
          )?.blur(),
        )
        await page.screenshot({
          path: `${DIR}/element-${test.info().project.name}-${width}-${theme}-${state}.png`,
        })
        await page.close()
      }
    })
  }
}
