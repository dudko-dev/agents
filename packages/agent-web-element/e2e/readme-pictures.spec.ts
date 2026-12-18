import { expect, test, type Page } from './test.ts'
import {
  mockGemini,
  plan,
  type GeminiCall,
  type GeminiReply,
} from '../../agent-web-react/e2e/gemini.ts'
import { IMPORT_MAP, startPageServer, type IPageServer } from './page-server.ts'
import { openPage, send } from './helpers.ts'

/**
 * The pictures of the UI packages' READMEs (`README_PICTURES=<dir>`; skipped otherwise): the chat
 * after a real run against the scripted model - a plan of two steps, a tool call that reads a file
 * of the workspace, an answer with a table - in light and dark; the seven presets side by side; the
 * pipeline editor. deviceScaleFactor 2, the shadow project only. The PNGs are optimised and
 * committed by hand (`MAINTAINERS.md`).
 */

const DIR = process.env.README_PICTURES
test.skip(!DIR, 'set README_PICTURES=<dir> to write the README pictures')
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'shadow', 'one set of pictures')
})

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

const ORDERS = `date,product,qty,price
2026-11-02,Desk lamp,4,39
2026-11-05,Notebook,25,6
2026-11-09,Desk lamp,3,39
2026-11-14,Office chair,2,189
2026-11-21,Notebook,40,6
2026-11-28,Office chair,1,189
`

const QUESTION = 'Which product earned the most in November? The orders are in /orders.csv'
const ANSWER = `**Office chair** earned the most in November: **$567** from 3 chairs.

| Product | Units | Revenue |
| - | -: | -: |
| Office chair | 3 | $567 |
| Desk lamp | 7 | $273 |
| Notebook | 65 | $390 |

Notebooks sold the most units, but at $6 each they come second in revenue.`

/** Plan two steps; the first reads the file with `fs_read`, the second totals; then the answer. */
const script = () => {
  let executor = 0
  return (c: GeminiCall): GeminiReply => {
    if (c.stage === 'planner' || c.stage === 'replanner')
      return plan('Read the orders in /orders.csv', 'Total the revenue per product')
    if (c.stage === 'executor') {
      executor += 1
      if (executor === 1) return { call: { name: 'fs_read', args: { path: '/orders.csv' } } }
      if (executor === 2) return { text: 'Read 6 orders of 3 products.' }
      return { text: 'Office chair $567, Notebook $390, Desk lamp $273.' }
    }
    return { text: ANSWER }
  }
}

const chatPage = async (
  page: Page,
  name: string,
  { theme, preset, title = 'Assistant' }: { theme?: string; preset?: string; title?: string },
  css: string,
) => {
  await openPage(page, site, name, {
    head: `<style>body { margin: 0; } ${css}</style>`,
    body: `<dd-agent-chat id="chat" chat-title="${title}" ${theme ? `theme="${theme}"` : ''} ${
      preset ? `preset="${preset}"` : ''
    }></dd-agent-chat>`,
    setup: `
      const { createFileTools, VirtualFileSystem } = await import('@dudko.dev/agent-web')
      const files = new VirtualFileSystem({ memory: true })
      await files.write('/orders.csv', ${JSON.stringify(ORDERS)}, { mimeType: 'text/csv' })
      document.getElementById('chat').files = files
      window.extraConfig = { chat: {
        model: { providerType: 'google', model: 'assistant', credentialRef: 'google' },
        tools: createFileTools(files),
      } }`,
  })
}

const runAndOpen = async (page: Page) => {
  const chat = page.locator('#chat')
  await send(chat, QUESTION)
  const answer = chat.locator('.awr-msg--assistant').last()
  await expect(answer.locator('.awr-md table')).toBeVisible()
  await answer.locator('.awr-activity__summary').click()
  await expect(answer.locator('.awr-tool__name').first()).toBeVisible()
  await page.evaluate(() =>
    (
      (window as unknown as { deepActive: () => Element | null }).deepActive() as HTMLElement | null
    )?.blur(),
  )
  await page.mouse.move(0, 0)
}

for (const theme of ['light', 'dark'] as const) {
  test(`chat, ${theme}`, async ({ browser }) => {
    const page = await browser.newPage({
      viewport: { width: 960, height: 740 },
      deviceScaleFactor: 2,
      colorScheme: theme,
    })
    await mockGemini(page, script())
    await chatPage(
      page,
      `chat-${theme}.html`,
      { theme },
      `dd-agent-chat { display: block; height: 100vh; }`,
    )
    await runAndOpen(page)
    await page.screenshot({ path: `${DIR}/chat-${theme}.png` })
    await page.close()
  })
}

test('presets', async ({ browser }) => {
  const ids = ['graphite', 'paper', 'liquid', 'frost', 'terminal', 'contrast', 'orchid']
  const shots: Buffer[] = []
  for (const preset of ids) {
    const page = await browser.newPage({
      viewport: { width: 420, height: 640 },
      deviceScaleFactor: 2,
    })
    await mockGemini(page, script())
    await chatPage(
      page,
      `preset-${preset}.html`,
      { preset, title: preset[0].toUpperCase() + preset.slice(1) },
      `dd-agent-chat { display: block; height: 100vh; }`,
    )
    await runAndOpen(page)
    shots.push(await page.screenshot())
    await page.close()
  }
  // One picture: the seven shots in a grid of four columns, drawn by the browser.
  const page = await browser.newPage({
    viewport: { width: 4 * 420 + 5 * 16, height: 2 * 640 + 3 * 16 },
    deviceScaleFactor: 1.5,
  })
  await page.setContent(
    `<body style="margin:0;padding:16px;display:grid;grid-template-columns:repeat(4,420px);gap:16px;background:#d9dce3">${shots
      .map(
        (b) =>
          `<img style="width:420px;height:640px;border-radius:12px" src="data:image/png;base64,${b.toString('base64')}">`,
      )
      .join('')}</body>`,
  )
  await page.screenshot({ path: `${DIR}/presets.png` })
  await page.close()
})

const PIPELINE = {
  version: 1,
  name: 'review',
  entry: 'writer',
  nodes: [
    { id: 'writer', name: 'Writer', position: { x: 0, y: 40 } },
    {
      id: 'judge',
      name: 'Judge',
      instructions:
        'Score the draft from 1 to 10. Below 8, send it to the Editor with what to fix.',
      position: { x: 320, y: 40 },
    },
    { id: 'editor', name: 'Editor', position: { x: 640, y: -80 } },
    { id: 'publish', name: 'Publisher', position: { x: 960, y: 40 } },
  ],
  edges: [
    { id: 'e1', from: 'writer', to: 'judge' },
    { id: 'e2', from: 'judge', to: 'editor' },
    { id: 'e3', from: 'judge', to: 'publish' },
    { id: 'e4', from: 'editor', to: 'publish' },
  ],
}

for (const theme of ['light', 'dark'] as const) {
  test(`pipeline editor, ${theme}`, async ({ browser }) => {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 600 },
      deviceScaleFactor: 2,
      colorScheme: theme,
    })
    site.page(
      `pipeline-${theme}.html`,
      `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>pipeline</title>${IMPORT_MAP}
<style>body { margin: 0; } dd-pipeline-editor { display: block; height: 100vh; }</style>
<script type="module">
  import '/element/pipeline-editor.js'
  const el = document.getElementById('editor')
  el.value = ${JSON.stringify(PIPELINE)}
  el.models = [{ id: 'fast', label: 'Fast' }, { id: 'smart', label: 'Smart' }]
</script></head><body><dd-pipeline-editor id="editor" theme="${theme}"></dd-pipeline-editor></body></html>`,
    )
    await page.goto(site.url(`pipeline-${theme}.html`))
    const editor = page.locator('#editor')
    await expect(editor.locator('.awr-canvas__node')).toHaveCount(4)
    await editor.getByRole('button', { name: 'Fit' }).click()
    await editor.locator('.awr-canvas__node').nth(1).click()
    await page.mouse.move(0, 0)
    await page.screenshot({ path: `${DIR}/pipeline-${theme}.png` })
    await page.close()
  })
}
