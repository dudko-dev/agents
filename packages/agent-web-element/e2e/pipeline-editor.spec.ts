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
