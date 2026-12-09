// A pipeline of this browser has an address (src/routes.ts): /studio/pipeline/<id>/v/<n>. Opening
// it opens that version; saving, opening and Back / Forward move it; another tab's draft never
// replaces what the address names; an address that names nothing here says so in words; and the
// app's "Open in Studio" hands each graph under an id of its own (/studio/import/<id>).
import {
  definitionToDocument,
  writeStudioHandoffById,
} from '@dudko.dev/agent-web-ui/pipeline-format'
import { expect, test, type Page } from './test.ts'
import { importDefinition, REVIEW_LOOP } from './fixtures.ts'

const ADDRESS = /\/studio\/pipeline\/([0-9a-f-]{36})\/v\/(\d+)$/

/** The pipeline id and version the address bar names. */
const addressOf = (page: Page) => {
  const m = ADDRESS.exec(new URL(page.url()).pathname)
  return m ? { id: m[1]!, version: Number(m[2]) } : undefined
}

/** A new pipeline saved under `name`; answers its address. */
const saveNew = async (page: Page, name: string) => {
  // From the welcome, or over a canvas (another tab's draft put back): a new pipeline either way -
  // once the page has shown what it opened on ("Opening…" gone).
  await expect(page.getByText('Opening…')).toHaveCount(0)
  const editor = page.locator('.st-editor')
  await expect(page.getByRole('button', { name: 'New pipeline' }).or(editor).first()).toBeVisible()
  if (!(await editor.isVisible())) await importDefinition(page)
  else {
    await page.getByRole('button', { name: 'New', exact: true }).click()
    await page.locator('.st-editor .awr-pipeline input[type=file]').setInputFiles({
      name: 'review-loop.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(REVIEW_LOOP)),
    })
  }
  await page.getByLabel('Pipeline id').fill(name)
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.locator('.st-notice').first()).toHaveText(`Saved ${name} v1 in this browser.`)
  await expect.poll(() => addressOf(page)?.version).toBe(1)
  return addressOf(page)!
}

/** A change on the canvas, then Save version: the next version. */
const saveNext = async (page: Page, name: string, version: number) => {
  await page.locator('.st-editor .awr-canvas__node[data-awr-node="writer"] .awr-pnode').click()
  await page.locator('.awr-pipeline__inspector textarea').first().fill(`Write it, take ${version}.`)
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.locator('.st-notice').first()).toHaveText(
    `Saved ${name} v${version} in this browser.`,
  )
}

test('a pipeline by its address: saved, opened by URL, Back / Forward between versions', async ({
  page,
}) => {
  await page.goto('./')
  const at = await saveNew(page, 'addressed')
  expect(at.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  await saveNext(page, 'addressed', 2)
  await expect.poll(() => addressOf(page)).toEqual({ id: at.id, version: 2 })

  // Back: the version before; Forward: the newer one again - the canvas follows.
  await page.goBack()
  await expect.poll(() => addressOf(page)).toEqual({ id: at.id, version: 1 })
  await expect(page.locator('select[name=version]')).toHaveValue('1')
  await page.goForward()
  await expect.poll(() => addressOf(page)).toEqual({ id: at.id, version: 2 })
  await expect(page.locator('select[name=version]')).toHaveValue('2')

  // The address in a new tab: that version, whatever the draft holds.
  const other = await page.context().newPage()
  await other.goto(`/studio/pipeline/${at.id}/v/1`)
  await expect(other.getByLabel('Pipeline id')).toHaveValue('addressed')
  await expect(other.locator('select[name=version]')).toHaveValue('1')
  // Without a version: the latest, and the address names it.
  await other.goto(`/studio/pipeline/${at.id}`)
  await expect(other.locator('select[name=version]')).toHaveValue('2')
  await expect.poll(() => addressOf(other)).toEqual({ id: at.id, version: 2 })
  // A version that is not here: said, the latest shown.
  await other.goto(`/studio/pipeline/${at.id}/v/9`)
  await expect(other.getByTestId('route-note')).toContainText(
    'addressed has no version 9 in this browser: showing v2, its latest.',
  )
  await expect.poll(() => addressOf(other)).toEqual({ id: at.id, version: 2 })
  await other.close()

  // Picking a version in the select is a new entry too.
  await page.locator('select[name=version]').selectOption('1')
  await expect.poll(() => addressOf(page)).toEqual({ id: at.id, version: 1 })
  await page.goBack()
  await expect.poll(() => addressOf(page)).toEqual({ id: at.id, version: 2 })
})

test('two tabs, two pipelines: the shared draft never replaces what an address names', async ({
  page,
}) => {
  await page.goto('./')
  const a = await saveNew(page, 'tab-a')
  const draftName = (p: Page) =>
    p.evaluate(
      () =>
        (JSON.parse(localStorage.getItem('agent-studio:draft') ?? 'null') as { name?: string })
          ?.name,
    )
  // Tab A's canvas is the draft before tab B opens: B starts on it, at the Studio's own address.
  await expect.poll(() => draftName(page)).toBe('tab-a')
  const second = await page.context().newPage()
  await second.goto('./')
  const b = await saveNew(second, 'tab-b')
  // The draft (one per origin) now holds tab B's pipeline: tab A reloads on its own address.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (JSON.parse(localStorage.getItem('agent-studio:draft') ?? 'null') as { name?: string })
            ?.name,
      ),
    )
    .toBe('tab-b')
  await page.reload()
  await expect(page.getByLabel('Pipeline id')).toHaveValue('tab-a')
  expect(addressOf(page)).toEqual(a)
  await second.reload()
  await expect(second.getByLabel('Pipeline id')).toHaveValue('tab-b')
  expect(addressOf(second)).toEqual(b)
  // The pipelines list opens one in the same tab, as a new entry.
  await page.locator('.st-item', { hasText: 'tab-b' }).click()
  await expect.poll(() => addressOf(page)).toEqual(b)
  await page.goBack()
  await expect.poll(() => addressOf(page)).toEqual(a)
  await expect(page.getByLabel('Pipeline id')).toHaveValue('tab-a')
  await second.close()
})

test('an address that names nothing here says so, and leaves the canvas alone', async ({
  page,
}) => {
  // Nothing saved under this id in this browser.
  await page.goto('/studio/pipeline/3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098/v/1')
  await expect(page.getByTestId('route-note')).toContainText(
    'No pipeline at this address in this browser.',
  )
  await expect(page.getByRole('button', { name: 'New pipeline' })).toBeVisible()
  // Not an id at all (a hand-typed address, a script): the same words, nothing read or run.
  const dialogs: string[] = []
  page.on('dialog', (d) => {
    dialogs.push(d.message())
    void d.dismiss()
  })
  await page.goto('/studio/pipeline/%3Cscript%3Ealert(1)%3C%2Fscript%3E')
  await expect(page.getByTestId('route-note')).toHaveText(
    /^No pipeline at this address in this browser\./,
  )
  await expect(page.locator('main script')).toHaveCount(0)
  expect(dialogs).toEqual([])
  // A canvas this tab had stays as it was.
  await importDefinition(page)
  await page.getByLabel('Pipeline id').fill('kept-canvas')
  await page.waitForTimeout(400)
  await page.goto('/studio/pipeline/00000000-0000-4000-8000-000000000000')
  await expect(page.getByTestId('route-note')).toBeVisible()
  await expect(page.getByLabel('Pipeline id')).toHaveValue('kept-canvas')
})

test('"Open in Studio" by id: each graph its own slot, taken once, then the pipeline\'s address', async ({
  page,
}) => {
  await page.goto('./')
  const ids = ['0b6f2f8e-3c1d-4e5a-9f7b-2a1c3d4e5f60', '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d']
  // Two handoffs written as the app writes them (its own writer), before either is opened.
  const records = ids.map((id, i) => {
    const slot = new Map<string, string>()
    const storage = {
      getItem: (k: string) => slot.get(k) ?? null,
      setItem: (k: string, v: string) => void slot.set(k, v),
      removeItem: (k: string) => void slot.delete(k),
    }
    const doc = definitionToDocument(REVIEW_LOOP as never, { name: `graph-v${i + 1}` })
    expect(writeStudioHandoffById(storage, id, doc, Date.now())).toBe(true)
    return [...slot.entries()][0]!
  })
  await page.evaluate((all) => {
    for (const [k, v] of all) localStorage.setItem(k, v)
  }, records)

  await page.goto(`/studio/import/${ids[1]}`)
  await expect(page.getByText(/Opened graph-v2 v1 from the app/)).toBeVisible()
  await expect(page.getByLabel('Pipeline id')).toHaveValue('graph-v2')
  await expect.poll(() => addressOf(page)?.version).toBe(1)
  const second = addressOf(page)!

  await page.goto(`/studio/import/${ids[0]}`)
  await expect(page.getByText(/Opened graph-v1 v1 from the app/)).toBeVisible()
  await expect.poll(() => addressOf(page)?.id).not.toBe(second.id)

  // Taken once: the same address again opens nothing and says why.
  await page.goto(`/studio/import/${ids[0]}`)
  await expect(page.getByTestId('route-note')).toContainText('Nothing to open from the app')
  // The address is what is shown now (the canvas this tab had), never the import's.
  await expect.poll(() => new URL(page.url()).pathname).not.toContain('/import/')
  // The pipeline it made is at its own address.
  await page.goto(`/studio/pipeline/${second.id}/v/1`)
  await expect(page.getByLabel('Pipeline id')).toHaveValue('graph-v2')
})

test("the executor mode has no addresses: switching to it shows the Studio's own", async ({
  page,
}) => {
  await page.goto('./')
  await saveNew(page, 'to-executor')
  // The draft is written a moment after a change (it names the pipeline the canvas came from).
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            JSON.parse(localStorage.getItem('agent-studio:draft') ?? 'null') as {
              selected?: string
            }
          )?.selected,
      ),
    )
    .toBe('to-executor')
  await page.getByRole('button', { name: 'Your executor' }).click()
  await expect.poll(() => new URL(page.url()).pathname).toBe('/studio/')
  await page.getByRole('button', { name: 'This browser' }).click()
  await expect(page.getByLabel('Pipeline id')).toHaveValue('to-executor')
})
