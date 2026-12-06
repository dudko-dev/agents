import { expect, test } from './test.ts'
import { IMPORT_MAP, startPageServer, type IPageServer } from './page-server.ts'

// `<dd-pipeline-editor>` on a plain HTML page (its own browser build, the core by the import map):
// the React package's editor drawn in the element's shadow root, the page's theme tokens on the
// element winning, a selection and an edit told as events, `read-only` and `theme` attributes.
// The editor is shadow-only: the `light` project has nothing to add.

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})
test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'light', 'the editor has no light-DOM mode')
})

const DEFINITION = {
  version: 1,
  name: 'two',
  entry: 'writer',
  nodes: [
    { id: 'writer', name: 'Writer', position: { x: 0, y: 0 } },
    { id: 'judge', name: 'Judge', position: { x: 320, y: 0 } },
  ],
  edges: [{ id: 'e1', from: 'writer', to: 'judge' }],
}

const editorPage = (attrs = '', css = '') => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>pipeline editor fixture</title>
    ${IMPORT_MAP}
    <style>dd-pipeline-editor { height: 520px; } ${css}</style>
    <script type="module">
      import '/element/pipeline-editor.js'
      window.events = []
      const el = document.getElementById('editor')
      for (const name of ['dd-pipeline-change', 'dd-pipeline-select'])
        document.addEventListener(name, (e) => window.events.push({ name, detail: JSON.parse(JSON.stringify(e.detail)) }))
      el.value = ${JSON.stringify(DEFINITION)}
      el.models = [{ id: 'fast', label: 'Fast' }]
    </script>
  </head>
  <body>
    <dd-pipeline-editor id="editor" ${attrs}></dd-pipeline-editor>
  </body>
</html>`

test('draws the definition in its shadow root; a selection and an edit are events', async ({
  page,
}) => {
  site.page('pipeline.html', editorPage())
  await page.goto(site.url('pipeline.html'))
  const editor = page.locator('#editor')
  await expect(editor.locator('.awr-canvas__node')).toHaveCount(2)
  // Nothing of the editor in the page's own DOM.
  expect(await page.evaluate(() => document.querySelectorAll('.awr-canvas__node').length)).toBe(0)

  await editor.getByRole('group', { name: 'Judge', exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => (window as any).events.map((e: any) => e.name)))
    .toContain('dd-pipeline-select')
  const select = await page.evaluate(() =>
    (window as any).events.find((e: any) => e.name === 'dd-pipeline-select'),
  )
  expect(select.detail.selection).toEqual({ kind: 'node', id: 'judge' })

  const name = editor.getByLabel('Name', { exact: true })
  await name.fill('Critic')
  await expect
    .poll(() =>
      page.evaluate(() => {
        const last = (window as any).events
          .filter((e: any) => e.name === 'dd-pipeline-change')
          .pop()
        return last?.detail.value.nodes.find((n: any) => n.id === 'judge')?.name
      }),
    )
    .toBe('Critic')
  // The element keeps the edit as its value.
  expect(
    await page.evaluate(
      () =>
        (document.getElementById('editor') as any).value.nodes.find((n: any) => n.id === 'judge')
          .name,
    ),
  ).toBe('Critic')
})

test("the page's tokens on the element win; theme picks the scheme", async ({ page }) => {
  site.page(
    'pipeline-tokens.html',
    editorPage('theme="dark"', 'dd-pipeline-editor { --awr-accent: rgb(1, 2, 3); }'),
  )
  await page.goto(site.url('pipeline-tokens.html'))
  const root = page.locator('#editor .awr-pipeline')
  await expect(root).toBeVisible()
  const token = (name: string) =>
    root.evaluate((n, t) => getComputedStyle(n).getPropertyValue(t).trim(), name)
  expect(await token('--awr-accent')).toBe('rgb(1, 2, 3)')
  expect(await token('--awr-bg')).toBe('#0f1115')
  await page.evaluate(() => ((document.getElementById('editor') as any).theme = 'light'))
  await expect.poll(() => token('--awr-bg')).toBe('#ffffff')
  expect(await token('--awr-accent')).toBe('rgb(1, 2, 3)')
})

test('read-only: shown, not editable', async ({ page }) => {
  site.page('pipeline-ro.html', editorPage('read-only'))
  await page.goto(site.url('pipeline-ro.html'))
  const editor = page.locator('#editor')
  await expect(editor.locator('.awr-canvas__node')).toHaveCount(2)
  await editor.getByRole('group', { name: 'Judge', exact: true }).click()
  await expect(editor.getByLabel('Name', { exact: true })).not.toBeEditable()
  expect(
    await page.evaluate(() =>
      (window as any).events.filter((e: any) => e.name === 'dd-pipeline-change'),
    ),
  ).toEqual([])
})

test('typing in the middle of a field keeps the caret where it is', async ({ page }) => {
  site.page('pipeline-caret.html', editorPage())
  await page.goto(site.url('pipeline-caret.html'))
  const editor = page.locator('#editor')
  await editor.getByRole('group', { name: 'Judge', exact: true }).click()
  const name = editor.getByLabel('Name', { exact: true })
  await name.click()
  await name.evaluate((el: HTMLInputElement) => el.setSelectionRange(2, 2))
  await page.keyboard.type('XY')
  await expect(name).toHaveValue('JuXYdge')
  expect(await name.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(4)
})

test('a property set before the tag is defined is taken over', async ({ page }) => {
  site.page(
    'pipeline-late.html',
    `<!doctype html><html lang="en"><head><meta charset="utf-8" />${IMPORT_MAP}
    <style>dd-pipeline-editor { height: 520px; }</style></head><body>
    <dd-pipeline-editor id="editor"></dd-pipeline-editor>
    <script type="module">
      document.getElementById('editor').value = ${JSON.stringify(DEFINITION)}
      await import('/element/pipeline-editor.js')
    </script></body></html>`,
  )
  await page.goto(site.url('pipeline-late.html'))
  await expect(page.locator('#editor .awr-canvas__node')).toHaveCount(2)
  // The accessor is the element's again: a later value is drawn (an own property would hide it).
  await page.evaluate(() => {
    const el = document.getElementById('editor') as any
    el.value = { ...el.value, nodes: el.value.nodes.slice(0, 1), edges: [] }
  })
  await expect(page.locator('#editor .awr-canvas__node')).toHaveCount(1)
})

test("state: a run's state is drawn on the cards; null shows none", async ({ page }) => {
  site.page('pipeline-state.html', editorPage())
  await page.goto(site.url('pipeline-state.html'))
  const cards = page.locator('#editor .awr-pnode')
  await expect(cards).toHaveCount(2)
  await page.evaluate(() => {
    const el = document.getElementById('editor') as any
    const node = (status: string) => ({ status, visits: 1, from: [], outputs: [] })
    el.state = {
      status: 'running',
      nodes: { writer: node('done'), judge: node('running') },
      edges: {},
      lastFired: [],
      visits: [],
      text: '',
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      runs: 2,
    }
  })
  await expect(page.locator('#editor .awr-pnode[data-status="done"]')).toHaveCount(1)
  await expect(page.locator('#editor .awr-pnode[data-status="running"]')).toHaveCount(1)
  // The element runs nothing: no run bar even with a run shown.
  await expect(page.locator('#editor .awr-pipeline__dock')).toHaveCount(0)
  await page.evaluate(() => ((document.getElementById('editor') as any).state = null))
  await expect(page.locator('#editor .awr-pnode[data-status="idle"]')).toHaveCount(2)
})

// Both nodes' boxes, and the canvas's, in page pixels.
const boxes = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const root = document.getElementById('editor')!.shadowRoot!
    const box = (el: Element) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }
    const canvas = root.querySelector('.awr-canvas')!
    return {
      canvas: box(canvas),
      nodes: [...root.querySelectorAll('.awr-canvas__node')].map(box),
      x: (canvas as HTMLElement).style.getPropertyValue('--awr-canvas-x'),
      y: (canvas as HTMLElement).style.getPropertyValue('--awr-canvas-y'),
    }
  })

const allInside = (b: Awaited<ReturnType<typeof boxes>>) =>
  b.nodes.length === 2 &&
  b.nodes.every(
    (n) =>
      n.left >= b.canvas.left &&
      n.right <= b.canvas.right &&
      n.top >= b.canvas.top &&
      n.bottom <= b.canvas.bottom,
  )

test('a canvas made narrower fits the graph again: 1280 to 320, both nodes inside', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  site.page('pipeline-resize.html', editorPage())
  await page.goto(site.url('pipeline-resize.html'))
  await expect(page.locator('#editor .awr-canvas__node')).toHaveCount(2)
  await expect.poll(async () => allInside(await boxes(page))).toBe(true)
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(async () => allInside(await boxes(page))).toBe(true)
  // And wider again.
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect.poll(async () => allInside(await boxes(page))).toBe(true)
})

test('a view moved by hand is left alone when the canvas is resized', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  site.page('pipeline-pan.html', editorPage())
  await page.goto(site.url('pipeline-pan.html'))
  await expect(page.locator('#editor .awr-canvas__node')).toHaveCount(2)
  await expect.poll(async () => allInside(await boxes(page))).toBe(true)
  const fitted = await boxes(page)
  // Drag the empty canvas: a pan.
  const c = fitted.canvas
  await page.mouse.move(c.left + 20, c.bottom - 20)
  await page.mouse.down()
  await page.mouse.move(c.left + 120, c.bottom - 60, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await boxes(page)).x).not.toBe(fitted.x)
  const panned = await boxes(page)
  const width = panned.nodes[0].right - panned.nodes[0].left
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(async () => (await boxes(page)).canvas.right).toBeLessThan(330)
  // Give a refit, if there were one, time to land.
  await page.waitForTimeout(300)
  const after = await boxes(page)
  expect([after.x, after.y]).toEqual([panned.x, panned.y])
  expect(after.nodes[0].right - after.nodes[0].left).toBeCloseTo(width, 0)
})

// A run source of the page's own (the contract `controller` takes): the snapshot it holds, the
// calls the run bar made.
const controllerPage = editorPage('', '').replace(
  "el.models = [{ id: 'fast', label: 'Fast' }]",
  `el.models = [{ id: 'fast', label: 'Fast' }]
      const node = (status) => ({ status, visits: status === 'idle' ? 0 : 1, from: [], outputs: [] })
      const base = { nodes: {}, edges: {}, lastFired: [], visits: [], text: '', runs: 0,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 }, paused: false, held: [] }
      let snap = { ...base, status: 'idle', isRunning: false }
      const listeners = new Set()
      const set = (patch) => { snap = { ...snap, ...patch }; listeners.forEach((l) => l()) }
      window.calls = []
      window.set = set
      el.controller = {
        subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
        getSnapshot: () => snap,
        run: async (input) => { calls.push(['run', input]); set({ status: 'running', isRunning: true, nodes: { writer: node('running') } }) },
        stop: () => { calls.push(['stop']); set({ status: 'stopped', isRunning: false, paused: false, held: [] }) },
        pause: () => { calls.push(['pause']); set({ paused: true }) },
        resume: (note) => { calls.push(['resume', note]); set({ paused: false, held: [], nodes: { writer: node('done'), judge: node('running') } }) },
      }`,
)

test('controller: the run bar drives it - Run, Pause, a note and Resume, Stop - and shows its status', async ({
  page,
}) => {
  site.page('pipeline-controller.html', controllerPage)
  await page.goto(site.url('pipeline-controller.html'))
  const editor = page.locator('#editor')
  const status = editor.locator('.awr-pipeline__status')
  const button = (name: string) => editor.getByRole('button', { name, exact: true })
  const calls = () => page.evaluate(() => (window as any).calls)
  await expect(editor.getByRole('group', { name: 'Run the pipeline' })).toBeVisible()
  await expect(status).toHaveCount(0)
  await expect(button('Pause')).toHaveCount(0)

  await editor.getByLabel('Request', { exact: true }).fill('Write it')
  await editor.getByLabel('Request', { exact: true }).press('Enter')
  await expect(status).toHaveAttribute('data-tone', 'running')
  await expect(editor.locator('.awr-pnode[data-status="running"]')).toHaveCount(1)

  await button('Pause').click()
  await expect(status).toHaveText('Pausing…')
  await page.evaluate(() => (window as any).set({ held: ['judge'] }))
  await expect(status).toHaveAttribute('data-tone', 'paused')
  await expect(status).toHaveText('Paused before Judge')
  const note = editor.getByLabel('Message to the run', { exact: true })
  await expect(note).toBeFocused()
  await note.fill('Be brief.')
  // Enter in the note resumes, like the button.
  await note.press('Enter')
  await expect(status).toHaveAttribute('data-tone', 'running')
  await expect(button('Pause')).toBeFocused()

  // Stop while running: the run ends inside the click, and the click starts no new run.
  await button('Stop').click()
  await expect(status).toHaveAttribute('data-tone', 'stopped')
  await page.waitForTimeout(100)
  await expect(status).toHaveAttribute('data-tone', 'stopped')
  await button('Run').click()
  await expect(status).toHaveAttribute('data-tone', 'running')

  await button('Pause').click()
  await page.evaluate(() => (window as any).set({ held: ['judge'] }))
  await expect(button('Resume')).toBeVisible()
  // Stop at the pause stops; it does not resume.
  await button('Stop').click()
  await expect(status).toHaveAttribute('data-tone', 'stopped')
  expect(await calls()).toEqual([
    ['run', 'Write it'],
    ['pause'],
    ['resume', 'Be brief.'],
    ['stop'],
    ['run', 'Write it'],
    ['pause'],
    ['stop'],
  ])

  // Taken away: the run bar goes with it.
  await page.evaluate(() => ((document.getElementById('editor') as any).controller = null))
  await expect(editor.getByRole('group', { name: 'Run the pipeline' })).toHaveCount(0)
})
