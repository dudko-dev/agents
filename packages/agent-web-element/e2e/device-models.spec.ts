import { join } from 'node:path'
import { expect, test } from './test.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

// `<dd-device-models>` on a plain HTML page (its own browser build): the React package's "Models on
// this device" in the element's shadow root. The page runs the downloads (here: a fetch of a
// scripted "model host" on `dd-device-download`) - and NOTHING reaches that host before the
// person's yes in the consent, whatever else is pressed. Past 5 GB on the device the list warns,
// and a consent that would take it past 5 GB warns before the yes. `DEVICE_RENDERS=<dir>` writes
// the renders (light and dark, 1280 / 390 / 320 px). Shadow-only: there is no light-DOM mode.

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})
test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'light', 'the list has no light-DOM mode')
})

const GB = 1024 ** 3
const MB = 1024 ** 2
const MODEL_HOST = 'https://models.example.test'
const MODELS = [
  {
    id: 'qwen-1.7b',
    name: 'Qwen3 1.7B',
    bytes: 968 * MB,
    memoryBytes: 2 * GB,
    notes: ['4-bit'],
    licence: { name: 'Apache-2.0', url: 'https://example.com/apache' },
    group: 'chat',
  },
  {
    id: 'llama-3b',
    name: 'Llama 3.2 3B',
    bytes: 1.7 * GB,
    memoryBytes: 2.2 * GB,
    licence: { name: 'Llama 3.2 Community License', url: 'https://example.com/llama' },
    group: 'chat',
  },
  {
    id: 'qwen-4b',
    name: 'Qwen3 4B',
    bytes: 2.5 * GB,
    memoryBytes: 3.8 * GB,
    fit: 'heavy',
    licence: {
      name: 'Qwen Research License',
      url: 'https://example.com/qwen',
      commercial: 'no',
    },
    group: 'chat',
  },
  {
    id: 'llama-8b',
    name: 'Llama 3.1 8B',
    bytes: 4.6 * GB,
    memoryBytes: 5 * GB,
    fit: 'too-big',
    group: 'chat',
  },
  {
    id: 'whisper-small',
    name: 'Whisper small',
    bytes: 240 * MB,
    licence: { name: 'Apache-2.0', url: 'https://example.com/apache' },
    group: 'speech-to-text',
  },
  {
    id: 'e5-small',
    name: 'multilingual-e5-small',
    bytes: 129 * MB,
    licence: { name: 'MIT', url: 'https://example.com/mit' },
    group: 'embeddings',
  },
]

const devicePage = (theme = '', consent: 'inline' | 'dialog' = 'inline') => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>device models fixture</title>
    <style>
      body { margin: 0; padding: 16px; background: ${theme === 'dark' ? '#0f1115' : '#fff'}; }
      dd-device-models { max-width: 720px; margin: 0 auto; }
    </style>
    <script type="module">
      import '/element/device-models.js'
      window.events = []
      const el = document.getElementById('models')
      const statuses = { 'qwen-1.7b': { phase: 'ready', persistence: 'kept' } }
      const draw = () => { el.statuses = { ...statuses } }
      for (const name of ['dd-device-download', 'dd-device-stop', 'dd-device-delete', 'dd-device-consent'])
        el.addEventListener(name, (e) => window.events.push({ name, detail: e.detail }))
      // The page's engine: a download starts ONLY on the element's dd-device-download.
      el.addEventListener('dd-device-download', async (e) => {
        statuses[e.detail.id] = { phase: 'downloading', loaded: 0, total: e.detail.bytes }
        draw()
        await fetch('${MODEL_HOST}/' + e.detail.id + '/weights.bin')
        statuses[e.detail.id] = { phase: 'ready', persistence: 'may-evict' }
        draw()
      })
      el.addEventListener('dd-device-delete', (e) => { statuses[e.detail.id] = { phase: 'absent' }; draw() })
      el.models = ${JSON.stringify(MODELS)}
      el.options = { hosts: ['models.example.test'], consent: '${consent}' }
      draw()
    </script>
  </head>
  <body>
    <dd-device-models id="models" ${theme ? `theme="${theme}"` : ''}></dd-device-models>
  </body>
</html>`

const sideways = (page: import('@playwright/test').Page) =>
  page.evaluate(() =>
    Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
  )

test('nothing reaches the model host before the yes; then the download, and the 5 GB warning', async ({
  page,
}) => {
  const hits: string[] = []
  await page.route(`${MODEL_HOST}/**`, (route) => {
    hits.push(route.request().url())
    return route.fulfill({
      status: 200,
      body: 'weights',
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  site.page('device.html', devicePage())
  await page.goto(site.url('device.html'))
  const list = page.locator('#models')
  const qwen = list.locator('[data-device-model="qwen-1.7b"]')
  await expect(qwen).toContainText('On the device')
  await expect(list.getByTestId('device-models-total')).toContainText('968 MB')
  await expect(list.getByTestId('device-models-over-limit')).toHaveCount(0)

  // The rows: size, licence, fit - a model that does not fit has no Download.
  const big = list.locator('[data-device-model="llama-8b"]')
  await expect(big).toContainText('Too large for this device’s memory.')
  await expect(big.getByTestId('device-download')).toHaveCount(0)
  const research = list.locator('[data-device-model="qwen-4b"]')
  await expect(research.getByTestId('device-commercial')).toHaveAttribute('data-commercial', 'no')

  // Download opens the consent - the size, where from - and asks the host for nothing.
  const llama = list.locator('[data-device-model="llama-3b"]')
  await llama.getByTestId('device-download').click()
  const consent = llama.getByTestId('device-consent')
  await expect(consent).toContainText('1.7 GB will be downloaded')
  await expect(consent).toContainText('From: models.example.test.')
  await expect(consent.getByTestId('device-consent-over-limit')).toHaveCount(0)
  await consent.getByRole('button', { name: 'Cancel' }).click()
  await expect(consent).toHaveCount(0)
  // A pause on purpose: whatever the page would fetch on its own would be in by now.
  await page.waitForTimeout(300)
  expect(hits, 'nothing before the yes').toEqual([])
  expect(
    await page.evaluate(() =>
      (window as unknown as { events: { name: string }[] }).events.map((e) => e.name),
    ),
  ).toEqual(['dd-device-consent'])

  // The yes: one request, for that model.
  await llama.getByTestId('device-download').click()
  await consent.getByTestId('device-consent-ok').click()
  await expect(llama).toContainText('On the device')
  expect(hits).toEqual([`${MODEL_HOST}/llama-3b/weights.bin`])
  await expect(list.getByTestId('device-models-over-limit')).toHaveCount(0)

  // 968 MB + 1.7 GB on the device: this 2.5 GB would take it past 5 GB - said BEFORE the yes.
  await research.getByTestId('device-download').click()
  const over = research.getByTestId('device-consent-over-limit')
  await expect(over).toBeVisible()
  await expect(over).toContainText('would take 5.1 GB')
  expect(hits).toHaveLength(1)
  await research.getByTestId('device-consent-ok').click()
  await expect(research).toContainText('On the device')
  expect(hits).toHaveLength(2)
  // On the device now: past 5 GB, the list says so, with the total.
  const warning = list.getByTestId('device-models-over-limit')
  await expect(warning).toContainText('The models on this device take 5.1 GB - more than 5.0 GB.')
  expect(await sideways(page)).toBe(0)
})

test('past 5 GB on the device: the list warns, in words, with the total', async ({ page }) => {
  site.page('device-over.html', devicePage())
  await page.goto(site.url('device-over.html'))
  const list = page.locator('#models')
  await expect(list.locator('[data-device-model="qwen-1.7b"]')).toContainText('On the device')
  await page.evaluate(() => {
    const el = document.getElementById('models') as HTMLElement & { statuses: unknown }
    el.statuses = {
      'qwen-1.7b': { phase: 'ready' },
      'llama-3b': { phase: 'ready' },
      'qwen-4b': { phase: 'ready' },
      'llama-8b': { phase: 'partial' },
    }
  })
  const warning = list.getByTestId('device-models-over-limit')
  await expect(warning).toHaveAttribute('role', 'alert')
  await expect(warning).toContainText('The models on this device take 9.7 GB - more than 5.0 GB.')
})

test('a deletion is asked first, in the row', async ({ page }) => {
  site.page('device-delete.html', devicePage())
  await page.goto(site.url('device-delete.html'))
  const qwen = page.locator('#models [data-device-model="qwen-1.7b"]')
  await qwen.getByTestId('device-delete').click()
  await expect(qwen.getByTestId('device-delete-dialog')).toContainText('Delete Qwen3 1.7B')
  await qwen.getByRole('button', { name: 'Cancel' }).click()
  await expect(qwen).toContainText('On the device')
  await qwen.getByTestId('device-delete').click()
  await qwen.getByTestId('device-delete-confirm').click()
  await expect(qwen.getByTestId('device-download')).toBeVisible()
  const names = await page.evaluate(() =>
    (window as unknown as { events: { name: string }[] }).events.map((e) => e.name),
  )
  expect(names).toEqual(['dd-device-delete'])
})

for (const theme of ['light', 'dark'] as const) {
  test(`renders (${theme}): 1280 / 390 / 320 px, no sideways scroll`, async ({ page }) => {
    site.page(`device-${theme}.html`, devicePage(theme))
    await page.goto(site.url(`device-${theme}.html`))
    const list = page.locator('#models')
    await page.evaluate(() => {
      const el = document.getElementById('models') as HTMLElement & { statuses: unknown }
      el.statuses = {
        'qwen-1.7b': { phase: 'ready', persistence: 'kept' },
        'llama-3b': { phase: 'downloading', loaded: 700 * 1024 ** 2, total: 1.7 * 1024 ** 3 },
        'qwen-4b': { phase: 'ready', persistence: 'may-evict' },
      }
    })
    await expect(list.getByTestId('device-models-over-limit')).toBeVisible()
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 1100 })
      expect(await sideways(page), `${theme} ${width}`).toBe(0)
      if (process.env.DEVICE_RENDERS)
        await page.screenshot({
          path: join(process.env.DEVICE_RENDERS, `devmodels-element-${theme}-${width}.png`),
          fullPage: true,
        })
    }
  })
}

test('the sections: chat, speech to text, embeddings - each titled, in that order', async ({
  page,
}) => {
  site.page('device-groups.html', devicePage())
  await page.goto(site.url('device-groups.html'))
  const list = page.locator('#models')
  const titles = await list.locator('.awr-dm__group-title').allTextContents()
  expect(titles).toEqual(['Chat', 'Speech to text', 'Search by meaning'])
  await expect(list.getByTestId('device-group-speech-to-text')).toContainText('Whisper small')
})

test('consent "dialog": a modal - focus kept in it, Esc closes it with nothing fired; only its confirm fires the download', async ({
  page,
}) => {
  const hits: string[] = []
  await page.route(`${MODEL_HOST}/**`, (route) => {
    hits.push(route.request().url())
    return route.fulfill({
      status: 200,
      body: 'w',
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  site.page('device-dialog.html', devicePage('', 'dialog'))
  await page.goto(site.url('device-dialog.html'))
  const list = page.locator('#models')
  const llama = list.locator('[data-device-model="llama-3b"]')
  await llama.getByTestId('device-download').click()
  const dialog = list.getByTestId('device-consent-dialog')
  await expect(dialog).toBeVisible()
  // Not in the row: the dialog holds the consent.
  await expect(llama.getByTestId('device-consent')).toHaveCount(0)
  await expect(dialog.getByTestId('device-consent')).toContainText('1.7 GB will be downloaded')
  const inDialog = () =>
    page.evaluate(() => {
      const host = document.getElementById('models')!
      const active = host.shadowRoot!.activeElement
      return !!active?.closest('dialog')
    })
  expect(await inDialog()).toBe(true)
  // The focus stays in the dialog however far Tab goes.
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab')
    if (!(await inDialog())) {
      // The browser's own chrome may take one Tab; the page behind is inert, never focused.
      const outside = await page.evaluate(() => {
        const host = document.getElementById('models')!
        const a = host.shadowRoot!.activeElement
        return a ? a.outerHTML.slice(0, 80) : null
      })
      expect(outside).toBeNull()
    }
  }
  // Esc: closed, nothing fired, nothing fetched, the focus back on Download.
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.waitForTimeout(200)
  expect(hits).toEqual([])
  const fired = () =>
    page.evaluate(() =>
      (window as unknown as { events: { name: string }[] }).events
        .map((e) => e.name)
        .filter((n) => n === 'dd-device-download'),
    )
  expect(await fired()).toEqual([])
  await expect(llama.getByTestId('device-download')).toBeFocused()
  // Cancel the same.
  await llama.getByTestId('device-download').click()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  expect(await fired()).toEqual([])
  // The confirm: one download, then the model on the device.
  await llama.getByTestId('device-download').click()
  if (process.env.DEVICE_RENDERS)
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await page.screenshot({
        path: join(process.env.DEVICE_RENDERS, `devmodels-element-dialog-light-${width}.png`),
      })
    }
  await dialog.getByTestId('device-consent-ok').click()
  await expect(llama).toContainText('On the device')
  expect(await fired()).toEqual(['dd-device-download'])
  expect(hits).toEqual([`${MODEL_HOST}/llama-3b/weights.bin`])
})
