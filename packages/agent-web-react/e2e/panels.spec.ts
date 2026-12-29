import type { Locator, Page } from '@playwright/test'
// Runs in the light DOM and in a shadow root (the `shadow` project): `./test.ts`.
import { expect, test } from './test.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { PanelsPageApi, PanelsPageOptions } from './fixtures/panels-page.ts'

/**
 * The side panels of `<AgentChat>` (on a test-only page, `fixtures/panels-page.ts`): their widths,
 * and the Files panel - folders, a preview right under its row, the header's menu.
 */

let site: IPageServer

test.beforeAll(async () => {
  site = await startPageServer('panels-page.ts')
})

test.afterAll(async () => {
  await site.close()
})

test.use({ viewport: { width: 1280, height: 720 } })

const mount = async (page: Page, options: PanelsPageOptions = {}) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(
    (o) => (window as unknown as { panelsPage: PanelsPageApi }).panelsPage.mount(o),
    options,
  )
  await expect(page.locator('.awr-chat__files')).toBeVisible()
}

const api = <K extends 'kept' | 'paths'>(page: Page, call: K) =>
  page.evaluate(
    (name) => (window as unknown as { panelsPage: PanelsPageApi }).panelsPage[name](),
    call,
  ) as Promise<Awaited<ReturnType<PanelsPageApi[K]>>>

const write = (page: Page, path: string, content: string) =>
  page.evaluate(
    ([p, c]) => (window as unknown as { panelsPage: PanelsPageApi }).panelsPage.write(p!, c!),
    [path, content],
  )

const files = (page: Page) => page.locator('.awr-chat__files')
const history = (page: Page) => page.locator('.awr-chat__sidebar')
const main = (page: Page) => page.locator('.awr-chat__main')
const row = (page: Page, path: string) => page.locator(`.awr-filelist__item[data-path="${path}"]`)
const folder = (page: Page, path: string) =>
  page.locator(`.awr-filelist__folderhead[data-path="${path}"]`)
const open = (page: Page, path: string) => row(page, path).locator('.awr-filelist__open').click()
// A row found by its tooltip, which names the file in any version of the panel.
const titled = (page: Page, path: string) =>
  page.locator('.awr-filelist__item').filter({ has: page.locator(`[title="Preview: ${path}"]`) })
const handle = (page: Page, side: 'history' | 'files') => page.locator(`.awr-chat__resize--${side}`)
const box = (el: Locator) =>
  el.evaluate((node) => {
    const r = node.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom, right: r.right }
  })
// The CSS width: a panel's line beside the chat is not part of it (nor of what its handle says).
const width = (el: Locator) =>
  el.evaluate((node) => Math.round(Number.parseFloat(getComputedStyle(node).width)))
const listed = (page: Page) =>
  page
    .locator('.awr-filelist__item[data-path]')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-path')))

const LONG = 'a-very-long-file-name-of-a-quarterly-report-that-goes-on-and-on-final_v2.md'

test('a preview opens right under its row, an HTML page too, and icons keep one size', async ({
  page,
}) => {
  const many = Object.fromEntries(
    Array.from({ length: 20 }, (_, i) => [`/docs/note-${String(i).padStart(2, '0')}.txt`, 'x']),
  )
  await mount(page, {
    files: {
      ...many,
      [`/docs/${LONG}`]: '# long',
      '/docs/page.html': '<h1>Hi</h1>',
      '/docs/photo.png': '',
    },
    chat: { openFolders: { '/docs': true } },
  })
  for (const path of ['/docs/note-02.txt', '/docs/page.html', '/docs/photo.png']) {
    await titled(page, path).locator('.awr-filelist__open').click()
    const preview = page.locator('.awr-filepreview')
    await expect(preview).toHaveCount(1)
    await expect(preview).toBeVisible()
    // Right under the row, and in view.
    const at = await box(titled(page, path))
    const under = await box(preview)
    expect(under.y - at.bottom, path).toBeGreaterThanOrEqual(0)
    expect(under.y - at.bottom, path).toBeLessThanOrEqual(8)
    const panel = await box(files(page))
    expect(at.y).toBeGreaterThanOrEqual(panel.y)
    expect(at.bottom).toBeLessThanOrEqual(panel.bottom)
    expect(under.y + 40).toBeLessThanOrEqual(panel.bottom)
  }
  const sizes = await page
    .locator('.awr-filelist__open > svg')
    .evaluateAll((icons) => icons.map((i) => i.getBoundingClientRect().width))
  expect(new Set(sizes.map(Math.round))).toEqual(new Set([14]))
})

test('the row clicked stays where it is while a preview above it closes', async ({ page }) => {
  await mount(page, {
    files: Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [
        `/docs/note-${String(i).padStart(2, '0')}.txt`,
        'a line\n'.repeat(30),
      ]),
    ),
    chat: { openFolders: { '/docs': true } },
  })
  await titled(page, '/docs/note-02.txt').locator('.awr-filelist__open').click()
  await expect(page.locator('.awr-filepreview')).toBeVisible()
  const target = titled(page, '/docs/note-09.txt')
  await target.scrollIntoViewIfNeeded()
  const before = await box(target)
  await target.locator('.awr-filelist__open').click()
  await expect(page.locator('.awr-filepreview')).toHaveCount(1)
  await expect(page.locator('.awr-filepreview pre')).toBeVisible()
  // It moves only as far as brings its preview into view.
  const after = await box(target)
  const panel = await box(files(page))
  expect(after.y).toBeLessThanOrEqual(before.y + 1)
  expect((await box(page.locator('.awr-filepreview'))).bottom).toBeLessThanOrEqual(panel.bottom + 1)
})

test('the header menu downloads everything and deletes it all after a question', async ({
  page,
}) => {
  await mount(page, { files: { '/a.txt': 'a', '/docs/b.txt': 'b' } })
  await files(page).getByRole('button', { name: 'More file actions' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Download all (.zip)' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.zip$/)
  page.once('dialog', (d) => void d.dismiss())
  await files(page).getByRole('button', { name: 'More file actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete all files' }).click()
  expect(await api(page, 'paths')).toHaveLength(2)
  page.once('dialog', (d) => void d.accept())
  await files(page).getByRole('button', { name: 'More file actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete all files' }).click()
  await expect(page.locator('.awr-filelist__item')).toHaveCount(0)
  expect(await api(page, 'paths')).toEqual([])
})

test('files are grouped by folder, with counts; names keep their end; the flat list too', async ({
  page,
}) => {
  await mount(page, {
    files: {
      '/root.txt': '12345',
      '/reports/2026/q1.md': '# q1',
      '/reports/summary.md': '# s',
      [`/uploads/${LONG}`]: 'x',
      '/__proto__/constructor.txt': 'p',
    },
  })
  // Folders first, by name; then the files at the top.
  await expect(page.locator('.awr-filelist__foldername')).toHaveText([
    '__proto__',
    'reports',
    '2026',
    'uploads',
  ])
  expect(await listed(page)).toEqual([
    '/__proto__/constructor.txt',
    '/reports/2026/q1.md',
    '/reports/summary.md',
    `/uploads/${LONG}`,
    '/root.txt',
  ])
  await expect(folder(page, '/reports')).toHaveAttribute('aria-expanded', 'true')
  await expect(folder(page, '/reports')).toHaveAccessibleName(/^reports, 2 files, 7 B$/)
  // A name alone on the row, its path in the tooltip and what is read out; its end kept.
  const long = row(page, `/uploads/${LONG}`).locator('.awr-filelist__open')
  await expect(long).toHaveAttribute('title', `Preview: /uploads/${LONG}`)
  await expect(long).toHaveAccessibleName(`/uploads/${LONG} 1 B`)
  await expect(long.locator('.awr-filelist__end')).toHaveText('al_v2.md')
  const end = await box(long.locator('.awr-filelist__end'))
  expect(end.right).toBeLessThanOrEqual((await box(long)).right)
  await expect(long.locator('.awr-filelist__path')).toHaveText(LONG)

  // Closed by a click, opened by the keyboard; what a person did is kept.
  await folder(page, '/reports').click()
  await expect(folder(page, '/reports')).toHaveAttribute('aria-expanded', 'false')
  await expect(row(page, '/reports/summary.md')).toHaveCount(0)
  expect((await api(page, 'kept')).folders).toEqual({ '/reports': false })
  await folder(page, '/reports').press('Enter')
  await expect(row(page, '/reports/summary.md')).toBeVisible()
  // The panel closed and opened again is as it was left.
  await folder(page, '/uploads').click()
  await page.getByRole('button', { name: 'Show files' }).click()
  await expect(files(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Show files' }).click()
  await expect(folder(page, '/uploads')).toHaveAttribute('aria-expanded', 'false')
  await expect(folder(page, '/reports')).toHaveAttribute('aria-expanded', 'true')

  await mount(page, { files: { '/reports/summary.md': 'x' }, chat: { fileFolders: false } })
  await expect(page.locator('.awr-filelist__folder')).toHaveCount(0)
  await expect(page.locator('.awr-filelist__path')).toHaveText(['/reports/summary.md'])
})

test('many files start with the newest folder open; a new file opens its own and comes into view', async ({
  page,
}) => {
  const old = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`/old/${i}.txt`, 'x']))
  await mount(page, { files: { ...old, '/new/last.txt': 'x' } })
  await expect(folder(page, '/new')).toHaveAttribute('aria-expanded', 'true')
  await expect(folder(page, '/old')).toHaveAttribute('aria-expanded', 'false')
  await write(page, '/zeta/fresh.txt', 'fresh')
  await expect(folder(page, '/zeta')).toHaveAttribute('aria-expanded', 'true')
  await expect(row(page, '/zeta/fresh.txt')).toBeVisible()
  await write(page, '/old/added.txt', 'y')
  await expect(folder(page, '/old')).toHaveAttribute('aria-expanded', 'true')
  await expect(row(page, '/old/added.txt')).toBeInViewport()
})

test('a side panel is resized by its handle: pointer, keys, double click, within bounds', async ({
  page,
}) => {
  await mount(page, { files: { '/a.txt': 'a' } })
  const grip = handle(page, 'files')
  await expect(grip).toHaveRole('separator')
  await expect(grip).toHaveAccessibleName('Resize the files panel')
  await expect(grip).toHaveAttribute('aria-valuenow', '300')
  await expect(grip).toHaveAttribute('aria-valuemin', '240')
  const before = await width(main(page))

  const drag = async (side: 'history' | 'files', dx: number) => {
    const at = await box(handle(page, side))
    await page.mouse.move(at.x + at.width / 2, at.y + 100)
    await page.mouse.down()
    await page.mouse.move(at.x + at.width / 2 + dx, at.y + 100, { steps: 5 })
    await page.mouse.up()
  }
  await drag('files', -80)
  await expect.poll(() => width(files(page))).toBe(380)
  expect(await width(main(page))).toBe(before - 80)
  expect((await api(page, 'kept')).filesWidth).toBe(380)
  await expect(grip).toHaveAttribute('aria-valuenow', '380')
  // Past a bound it stops there.
  await drag('files', 500)
  await expect.poll(() => width(files(page))).toBe(240)
  expect((await api(page, 'kept')).filesWidth).toBe(240)

  await grip.focus()
  await page.keyboard.press('ArrowLeft')
  await expect.poll(() => width(files(page))).toBe(256)
  await page.keyboard.press('Shift+ArrowLeft')
  await expect.poll(() => width(files(page))).toBe(320)
  await page.keyboard.press('Home')
  await expect.poll(() => width(files(page))).toBe(240)
  await page.keyboard.press('End')
  // The chat keeps its 360 px: 1280 - 240 (chats) - 360 and the lines.
  const max = Number(await grip.getAttribute('aria-valuemax'))
  await expect.poll(() => width(files(page))).toBe(max)
  expect(await width(main(page))).toBeGreaterThanOrEqual(360)
  await grip.dblclick()
  await expect.poll(() => width(files(page))).toBe(300)
  expect((await api(page, 'kept')).filesWidth).toBeNull()

  // The other side grows the other way.
  await drag('history', 100)
  await expect.poll(() => width(history(page))).toBe(340)
  expect((await api(page, 'kept')).historyWidth).toBe(340)
})

test('a window made narrower never squeezes the chat; narrow has no handle', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 720 })
  await mount(page, { chat: { historyWidth: 480, filesWidth: 640 } })
  // With room for both, the panels are as wide as they were set.
  await expect.poll(() => width(history(page))).toBe(480)
  await expect.poll(() => width(files(page))).toBe(640)
  await page.setViewportSize({ width: 960, height: 720 })
  await expect.poll(() => width(main(page))).toBeGreaterThanOrEqual(360)
  expect(await width(files(page))).toBeGreaterThanOrEqual(240)
  expect(await width(history(page))).toBeGreaterThanOrEqual(200)
  await page.setViewportSize({ width: 600, height: 720 })
  await expect(page.locator('.awr-chat__resize')).toHaveCount(0)
})

test('right to left, the handle moves the other way; a host can turn it off', async ({ page }) => {
  await mount(page, { dir: 'rtl' })
  const grip = handle(page, 'files')
  await grip.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => width(files(page))).toBe(316)
  const at = await box(grip)
  await page.mouse.move(at.x + at.width / 2, 300)
  await page.mouse.down()
  await page.mouse.move(at.x + at.width / 2 + 40, 300, { steps: 4 })
  await page.mouse.up()
  await expect.poll(() => width(files(page))).toBe(356)

  await mount(page, { chat: { resizableFiles: false } })
  await expect(handle(page, 'files')).toHaveCount(0)
  await expect(handle(page, 'history')).toHaveCount(1)
})

/**
 * Nothing jumps: the geometry is read on every frame of each movement. The durations are made
 * longer here, so a frame dropped by a busy machine is still a small step.
 */
test.describe('motion', () => {
  test.use({ motion: true })

  const SLOW = {
    '--awr-motion-duration-base': '600ms',
    '--awr-motion-duration-exit': '400ms',
  } as Record<string, string>

  /** `watch`'s top (or width) on each frame from the moment `trigger` is pressed. */
  const sample = async (
    page: Page,
    trigger: Locator,
    watch: Locator,
    read: 'y' | 'width' = 'y',
    event: 'click' | 'dblclick' = 'click',
  ): Promise<number[]> => {
    const t = (await trigger.elementHandle())!
    const w = (await watch.elementHandle())!
    return page.evaluate(
      ({ t, w, read, event }) =>
        new Promise<number[]>((resolve) => {
          const at = () =>
            Math.round(
              (read === 'width'
                ? Number.parseFloat(getComputedStyle(w as Element).width)
                : (w as Element).getBoundingClientRect().y) * 10,
            ) / 10
          const out = [at()]
          const start = performance.now()
          const look = (now: number) => {
            out.push(at())
            if (now - start < 1100) requestAnimationFrame(look)
            else resolve(out)
          }
          ;(t as Element).dispatchEvent(new MouseEvent(event, { bubbles: true }))
          requestAnimationFrame(look)
        }),
      { t, w, read, event },
    )
  }

  /** No single frame takes a large part of the way, and there are frames along it. */
  const glides = (values: number[], label: string) => {
    const total = Math.abs(values.at(-1)! - values[0]!)
    expect(total, `${label}: ${values.join(' ')}`).toBeGreaterThan(10)
    const biggest = Math.max(...values.slice(1).map((v, i) => Math.abs(v - values[i]!)))
    expect(biggest, `${label}: ${values.join(' ')}`).toBeLessThan(total * 0.4)
    expect(new Set(values).size, label).toBeGreaterThan(5)
  }

  const FILES = {
    '/alpha/a1.txt': 'one\n'.repeat(8),
    '/alpha/a2.txt': 'two\n'.repeat(8),
    '/alpha/a3.txt': 'x',
    '/beta/b1.txt': 'x',
    '/top.txt': 'x',
  }

  test('a folder and a preview open and close by height; rows under them slide', async ({
    page,
  }) => {
    await mount(page, { files: FILES, chat: { style: SLOW } })
    const below = folder(page, '/beta')
    glides(await sample(page, folder(page, '/alpha'), below), 'folder closing')
    glides(await sample(page, folder(page, '/alpha'), below), 'folder opening')
    const next = row(page, '/alpha/a2.txt')
    const button = row(page, '/alpha/a1.txt').locator('.awr-filelist__open')
    glides(await sample(page, button, next), 'preview opening')
    glides(await sample(page, button, next), 'preview closing')
    // A deleted row folds away; the rows under it slide up.
    const remove = row(page, '/alpha/a2.txt').getByRole('button', { name: /^Delete / })
    glides(await sample(page, remove, row(page, '/alpha/a3.txt')), 'a row deleted')
  })

  test('the row clicked stays put while the preview above it closes', async ({ page }) => {
    const many = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [
        `/docs/n${String(i).padStart(2, '0')}.txt`,
        'a line\n'.repeat(8),
      ]),
    )
    await mount(page, { files: many, chat: { style: SLOW, openFolders: { '/docs': true } } })
    await open(page, '/docs/n02.txt')
    await expect(page.locator('.awr-filepreview')).toBeVisible()
    await page.waitForTimeout(900)
    // The preview is scrolled out above; a row in view is pressed.
    const clicked = row(page, '/docs/n20.txt')
    await clicked.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const ys = await sample(page, clicked.locator('.awr-filelist__open'), clicked)
    for (const y of ys) expect(Math.abs(y - ys[0]!), ys.join(' ')).toBeLessThanOrEqual(1.5)
  })

  test('a panel follows the pointer frame for frame; a reset glides', async ({ page }) => {
    await mount(page, { files: FILES, chat: { style: SLOW } })
    await page.waitForTimeout(800)
    const grip = handle(page, 'files')
    const at = await box(grip)
    const frame = () =>
      page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      )
    await page.mouse.move(at.x + at.width / 2, 300)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(at.x + at.width / 2 - i * 10, 300)
      await frame()
      expect(await width(files(page))).toBe(300 + i * 10)
    }
    await page.mouse.up()
    const back = await sample(page, grip, files(page), 'width', 'dblclick')
    glides(back, 'reset')
    expect(back.at(-1)).toBe(300)
  })

  test('with reduced motion nothing travels', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await mount(page, { files: FILES, chat: { style: SLOW } })
    for (const label of ['closing', 'opening']) {
      const ys = await sample(page, folder(page, '/alpha'), folder(page, '/beta'))
      expect(new Set(ys).size, `folder ${label}: ${ys.join(' ')}`).toBeLessThanOrEqual(2)
    }
    const next = row(page, '/alpha/a2.txt')
    const ys = await sample(page, row(page, '/alpha/a1.txt').locator('.awr-filelist__open'), next)
    expect(new Set(ys).size, ys.join(' ')).toBeLessThanOrEqual(2)
    await handle(page, 'files').focus()
    await page.keyboard.press('ArrowLeft')
    expect(await width(files(page))).toBe(316)
  })
})
