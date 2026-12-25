// What the executor mode keeps apart: a secret name typed on a saved version is a change to it,
// and nothing of one executor is shown as another's - above all not a graph whose Run would start
// the other's version of the same name. The second executor is a real one, started here.
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { startExecutor, TOKEN, type IExecutor } from '../../../examples/pipelines/e2e/harness.ts'
import { nodeReply } from '../../../examples/pipelines/tests/helpers/script.ts'

const STUDIO_ORIGIN = `http://127.0.0.1:${Number(process.env.STUDIO_E2E_PORT) || 4176}`
const FIRST = () => process.env.EXECUTOR_URL as string

const api = async (base: string, method: string, path: string, body?: unknown) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  return (await res.json()) as Record<string, any>
}

const doc = (name: string, node: string) => ({
  format: 'agent-pipeline',
  schemaVersion: 1,
  name,
  entry: node,
  nodes: [{ id: node, instructions: `NODE=${node}`, position: { x: 0, y: 0 } }],
  edges: [],
})

let other: IExecutor

test.beforeAll(async () => {
  other = await startExecutor((req) => nodeReply(req, { answer: 'ok' }), {
    CORS_ORIGINS: STUDIO_ORIGIN,
  })
  // The same name and number on both, another graph.
  await api(FIRST(), 'POST', '/v1/pipelines', doc('promote', 'staging'))
  await api(other.base, 'POST', '/v1/pipelines', doc('promote', 'production'))
})

test.afterAll(async () => {
  await other?.stop()
})

const connect = async (page: Page, url: string) => {
  await page.getByLabel('Executor URL').fill(url)
  await page.getByLabel('Operator token').fill(TOKEN)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('form', { name: 'Executor' })).toHaveCount(0)
  await expect(page.getByTestId('executor-connection')).toContainText(new URL(url).host)
}

const start = async (page: Page) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Your executor', exact: true }).click()
  await connect(page, FIRST())
}

const change = async (page: Page, url: string) => {
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await connect(page, url)
}

const open = async (page: Page, name: string) => {
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click()
  await expect(page.getByLabel('Pipeline id')).toHaveValue(name)
}

const selectNode = (page: Page, id: string) =>
  page.locator('.awr-pipeline').getByText(id, { exact: true }).first().click()

test('a secret name typed on a saved version is a change, saved with the next one', async ({
  page,
}) => {
  const name = `secrets-${test.info().retry}`
  await api(FIRST(), 'POST', '/v1/pipelines', doc(name, 'writer'))
  await start(page)
  await open(page, name)
  const saved = page.getByRole('button', { name: 'Saved' })
  const save = page.getByRole('button', { name: 'Save version' })
  await selectNode(page, 'writer')
  const secrets = page.locator('input[name="node-secrets"]')
  const type = async (text: string) => {
    await secrets.fill(text)
    await secrets.blur()
  }
  // Leaving the field as it was changes nothing.
  await secrets.focus()
  await secrets.blur()
  await expect(saved).toBeDisabled()
  await type('GITHUB_TOKEN')
  await expect(save).toBeEnabled()
  await type('')
  await expect(saved).toBeDisabled()
  await type('GITHUB_TOKEN')
  await save.click()
  await expect(page.locator('.st-notice')).toHaveText(`Saved ${name} v2.`)
  await expect(saved).toBeDisabled()
  const v2 = await api(FIRST(), 'GET', `/v1/pipelines/${name}/versions/2`)
  expect(v2.document.nodes[0].secrets).toEqual(['GITHUB_TOKEN'])
})

test("another executor is not shown the first one's version: Run cannot start its namesake", async ({
  page,
}) => {
  await start(page)
  await open(page, 'promote')
  // The same executor again: the canvas stays as it was.
  await change(page, FIRST())
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled()
  await change(page, other.base)
  await expect(page.getByRole('button', { name: /^promote/ })).toBeVisible()
  // Were the first one's graph still here, its Run would start THIS executor's v1: another
  // graph. It is pressed if it is there, to say what it starts.
  const canvas = page.locator('.awr-pipeline')
  if (await canvas.count()) {
    expect.soft(await page.getByRole('button', { name: 'Saved' }).count()).toBe(0)
    const started = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().startsWith(other.base),
    )
    await page.getByRole('textbox', { name: 'Request' }).fill('go')
    await page.getByRole('button', { name: 'Run', exact: true }).click()
    await started
  }
  const { runs } = await api(other.base, 'GET', '/v1/runs?pipeline=promote')
  expect.soft(runs.map((r: { version: number }) => `promote v${r.version}`)).toEqual([])
  await expect(canvas).toHaveCount(0)
})

test('an answer of the executor before that arrives late is not shown', async ({ page }) => {
  await start(page)
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const version = `${FIRST()}/v1/pipelines/promote/versions/`
  await page.route(`${version}*`, async (route) => {
    await held
    await route.continue()
  })
  const asked = page.waitForRequest((r) => r.url().startsWith(version))
  await page.getByRole('button', { name: /^promote/ }).click()
  await asked
  await change(page, other.base)
  const answered = page.waitForResponse((r) => r.url().startsWith(version))
  release()
  await answered
  await page.waitForTimeout(500)
  await expect(page.locator('.awr-pipeline')).toHaveCount(0)
})

test('unsaved changes stay, as a drawing: Run stores it on the new executor and runs that', async ({
  page,
}) => {
  await start(page)
  await open(page, 'promote')
  await selectNode(page, 'staging')
  await page.locator('.awr-pipeline__inspector textarea').first().fill('NODE=staging, changed')
  await change(page, other.base)
  await expect(page.getByRole('button', { name: 'Save version' })).toBeEnabled()
  await expect(page.getByLabel('Pipeline id')).toBeEditable()
  await page.getByRole('textbox', { name: 'Request' }).fill('go')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.st-notice')).toHaveText(/started on v2/)
  const stored = await api(other.base, 'GET', '/v1/pipelines/promote/versions/2')
  expect(stored.document.nodes[0].instructions).toBe('NODE=staging, changed')
})
