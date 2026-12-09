// "Open in Studio" from the app: the graph handed through the origin's shared storage is what the
// canvas shows - also when the page's draft (shared by every Studio tab of the origin) holds
// another pipeline. The draft used to be put back AFTER the handed graph and replaced it.
import { definitionToDocument, writeStudioHandoff } from '@dudko.dev/agent-web-ui/pipeline-format'
import { expect, test } from './test.ts'
import { importDefinition, REVIEW_LOOP } from './fixtures.ts'

/** The slot's record, made by the app's own writer (as `openInStudio` does). */
const handoffRecord = (name: string): [string, string] => {
  const slot = new Map<string, string>()
  const storage = {
    getItem: (k: string) => slot.get(k) ?? null,
    setItem: (k: string, v: string) => void slot.set(k, v),
    removeItem: (k: string) => void slot.delete(k),
  }
  const document = definitionToDocument(REVIEW_LOOP as never, { name })
  expect(writeStudioHandoff(storage, document, Date.now())).toBe(true)
  const [entry] = [...slot.entries()]
  return entry
}

test('a handed graph opens on the canvas even when another pipeline is the draft', async ({
  page,
}) => {
  await page.goto('./')
  // Another pipeline on the canvas: the draft holds it.
  await importDefinition(page)
  await page.getByLabel('Pipeline id').fill('other-pipeline')
  // Saved as a version: the draft then names it (`selected`), and putting it back reads it from
  // the database - slower than the handed graph's own opening, which is when it replaced it.
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.locator('.st-notice')).toHaveText('Saved other-pipeline v1 in this browser.')
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (JSON.parse(localStorage.getItem('agent-studio:draft') ?? 'null') as { name?: string })
            ?.name,
      ),
    )
    .toBe('other-pipeline')

  // The app hands a graph and opens Studio.
  const [key, value] = handoffRecord('graph-v1')
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value] as const)
  // An app of the first version (this single slot) opens Studio's own address, `/studio/`: the
  // page is on the saved pipeline's address now, and an address that names a pipeline is never
  // replaced by a handed graph (e2e/addresses.spec.ts has the handoff by id).
  await page.goto('./')

  await expect(page.getByText(/Opened graph-v1 v1 from the app/)).toBeVisible()
  await expect(page.getByLabel('Pipeline id')).toHaveValue('graph-v1')
  // And it stays: nothing puts the other draft back over it.
  await page.waitForTimeout(500)
  await expect(page.getByLabel('Pipeline id')).toHaveValue('graph-v1')
})
