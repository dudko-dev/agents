// Pipeline Studio in a browser against a local executor (global-setup.ts): connect with the
// operator token (kept in the vault: a reload connects again), draw and save a pipeline, versions,
// run it from the editor and watch the nodes live, a failed node retried from the run's panel, a
// cancel - under the site's Content-Security-Policy, with no sideways scroll at phone width.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const EXECUTOR = () => process.env.EXECUTOR_URL as string
const TOKEN = () => process.env.EXECUTOR_TOKEN as string

const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${EXECUTOR()}${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN()}`, 'content-type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  return (await res.json()) as Record<string, any>
}

const doc = (
  name: string,
  nodes: { id: string; routes?: { label: string }[] }[],
  edges: [string, string][],
) => ({
  format: 'agent-pipeline',
  schemaVersion: 1,
  name,
  entry: nodes[0]!.id,
  nodes: nodes.map((n, i) => ({
    ...n,
    instructions: `NODE=${n.id}`,
    position: { x: i * 280, y: 0 },
  })),
  edges: edges.map(([from, to], i) => ({ id: `e${i}`, from, to })),
})

// Fails on any CSP violation the page reports.
const watchPolicy = (page: Page): string[] => {
  const violations: string[] = []
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text())
  })
  return violations
}

// The Studio opens in this browser: the executor is one switch away.
const toExecutor = async (page: Page) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Your executor', exact: true }).click()
}

const connect = async (page: Page) => {
  await toExecutor(page)
  await page.getByLabel('Executor URL').fill(EXECUTOR())
  await page.getByLabel('Operator token').fill(TOKEN())
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('heading', { name: 'Pipelines' })).toBeVisible()
}

const noSidewaysScroll = async (page: Page) => {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.scrollingElement!.scrollWidth,
    width: window.innerWidth,
  }))
  expect(scroll).toBeLessThanOrEqual(width)
}

test.beforeAll(async () => {
  await api(
    'POST',
    '/v1/pipelines',
    doc('review', [{ id: 'writer' }, { id: 'reviewer' }], [['writer', 'reviewer']]),
  )
  await api(
    'POST',
    '/v1/pipelines',
    doc('flaky-flow', [{ id: 'first' }, { id: 'flaky' }], [['first', 'flaky']]),
  )
  await api('POST', '/v1/pipelines', doc('slow', [{ id: 'wait' }], []))
})

test('a wrong token is refused; the right one connects and is kept for the next visit', async ({
  page,
}) => {
  const violations = watchPolicy(page)
  await toExecutor(page)
  await page.getByLabel('Executor URL').fill(EXECUTOR())
  await page.getByLabel('Operator token').fill('not-the-token-0123456789')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('alert')).toHaveText(/refused the operator token/)
  await page.getByLabel('Operator token').fill(TOKEN())
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('button', { name: /review/ })).toBeVisible()
  // The token is not in localStorage or a cookie (it is in the vault, encrypted).
  const stored = await page.evaluate(() => JSON.stringify(localStorage) + document.cookie)
  expect(stored).not.toContain(TOKEN())
  await page.reload()
  await expect(page.getByRole('button', { name: /review/ })).toBeVisible()
  expect(violations).toEqual([])
})

test('the saved token goes to its own address only: another one in localStorage is asked about', async ({
  page,
}) => {
  const violations = watchPolicy(page)
  await connect(page)
  // Another address where the form keeps it (as any script of this origin could put it).
  const other = 'http://127.0.0.1:9'
  const sent: string[] = []
  await page.route(`${other}/**`, (route) => {
    sent.push(route.request().headers()['authorization'] ?? '')
    return route.abort()
  })
  await page.evaluate((u) => localStorage.setItem('agent-studio:executor-url', u), other)
  await page.reload()
  await expect(page.getByTestId('other-address')).toBeVisible()
  await expect(page.getByLabel('Executor URL')).toHaveValue(other)
  await expect(page.getByLabel('Operator token')).toHaveValue('')
  expect(sent.filter((h) => h.includes(TOKEN()))).toEqual([])
  // Confirming the saved address connects there.
  await page.getByRole('button', { name: `use ${EXECUTOR()}` }).click()
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('heading', { name: 'Pipelines' })).toBeVisible()
  expect(sent).toEqual([])
  expect(violations).toEqual([])
})

test('draw, save versions, run from the editor and watch it live', async ({ page }) => {
  const violations = watchPolicy(page)
  await connect(page)
  await page.getByRole('button', { name: /^review/ }).click()
  await expect(page.getByLabel('Pipeline id')).toHaveValue('review')
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled()
  // Run version 1 from the editor's run bar.
  await page.getByRole('textbox', { name: 'Request' }).fill('check this text')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.st-notice')).toHaveText(/Run [0-9a-f]{8} started on v1/)
  await expect(page.locator('.awr-pipeline')).toContainText('reviewer says ok', { timeout: 60_000 })
  // Runs: listed, and the run's panel with its nodes.
  await page.getByRole('tab', { name: 'Runs' }).click()
  const row = page.locator('.st-table tbody tr').first()
  await expect(row).toContainText('Done')
  await row.getByRole('button').click()
  await expect(page.getByTestId('run-answer')).toHaveText('reviewer says ok')
  await expect(page.locator('.st-visit[data-node="writer"]')).toContainText('Done')
  expect(violations).toEqual([])
})

test('a version stored by another tool opens as saved (keys in any order, a title equal to its name)', async ({
  page,
}) => {
  await api('POST', '/v1/pipelines', {
    schemaVersion: 1,
    format: 'agent-pipeline',
    name: 'by-hand',
    title: 'by-hand',
    description: 'Written by hand, keys in their own order.',
    entry: 'plan',
    nodes: [
      { position: { y: 0, x: 0 }, instructions: 'NODE=plan', id: 'plan', name: 'Plan' },
      {
        id: 'check',
        position: { x: 300, y: 0 },
        routes: [{ description: 'fine', label: 'approve' }, { label: 'revise' }],
        join: 'any',
      },
    ],
    edges: [
      { to: 'check', from: 'plan', id: 'a' },
      { id: 'b', from: 'check', to: 'plan', when: { label: 'revise', kind: 'route' } },
    ],
  })
  await connect(page)
  await page.getByRole('button', { name: /^by-hand/ }).click()
  await expect(page.getByLabel('Pipeline id')).toHaveValue('by-hand')
  await expect(page.locator('.awr-pipeline')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled()
})

test('a new pipeline: named, saved as v1; an edit saved as v2', async ({ page }) => {
  await connect(page)
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByLabel('Pipeline id').fill('from-the-studio')
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.locator('.st-notice')).toHaveText('Saved from-the-studio v1.')
  await expect(page.getByRole('button', { name: /from-the-studio/ })).toBeVisible()
  const saved = await api('GET', '/v1/pipelines/from-the-studio/versions/1')
  expect(saved.document.format).toBe('agent-pipeline')
  // A secret VALUE in a node's instructions is refused before it is sent.
  await page.locator('.awr-pipeline').getByText('Start', { exact: true }).first().click()
  const instructions = page.locator('.awr-pipeline__inspector textarea').first()
  await instructions.fill(`use sk-${'FAKE'.repeat(6)}`)
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.locator('.st-issues')).toContainText('secret value')
  await instructions.fill('Say hello.')
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.locator('.st-notice')).toHaveText('Saved from-the-studio v2.')
  await expect(page.getByLabel('Version')).toHaveValue('2')
})

test('a failed node is retried from the run panel; the run ends done', async ({ page }) => {
  await connect(page)
  // The scripted `flaky` node fails until this file exists.
  const unlock = join(mkdtempSync(join(tmpdir(), 'studio-e2e-')), 'unlock')
  const flaky = doc('flaky-flow', [{ id: 'first' }, { id: 'flaky' }], [['first', 'flaky']])
  flaky.nodes[1]!.instructions = `NODE=flaky UNLOCK=${unlock}`
  const { version } = await api('POST', '/v1/pipelines', flaky)
  const started = await api('POST', `/v1/pipelines/flaky-flow/versions/${version}/runs`, {
    input: 'go',
  })
  const runId = started.run.runId as string
  await page.getByRole('button', { name: /flaky-flow/ }).click()
  await page.getByRole('tab', { name: 'Runs' }).click()
  await page.getByRole('button', { name: runId.slice(0, 8) }).click()
  const retry = page.getByRole('button', { name: 'Retry “flaky”' })
  await expect(retry).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('.st-visit[data-node="flaky"]')).toContainText('Failed')
  writeFileSync(unlock, 'ok')
  await retry.click()
  await expect(page.getByTestId('run-answer')).toHaveText('flaky says ok', { timeout: 60_000 })
  await expect(page.locator('.st-run__title')).toContainText('attempt 2')
  await expect(page.locator('.st-visit[data-node="first"]')).toContainText('Done')
})

test('a running run is cancelled from its panel', async ({ page }) => {
  await connect(page)
  const runId = (await api('POST', '/v1/pipelines/slow/versions/1/runs', { input: 'go' })).run
    .runId as string
  await page.getByRole('button', { name: /^slow/ }).click()
  await page.getByRole('tab', { name: 'Runs' }).click()
  await page.getByRole('button', { name: runId.slice(0, 8) }).click()
  await expect(page.locator('.st-visit[data-node="wait"]')).toContainText('Running', {
    timeout: 60_000,
  })
  await page.getByRole('button', { name: 'Cancel run' }).click()
  await expect(page.locator('.st-run__title')).toContainText('Cancelled', { timeout: 30_000 })
})

// Every node card of the canvas inside the canvas's box: the graph was fitted.
const graphFits = async (page: Page, canvas: string) => {
  await expect(async () => {
    const r = await page.evaluate((sel) => {
      const box = document.querySelector(sel)!.getBoundingClientRect()
      const cards = [...document.querySelectorAll(`${sel} [data-awr-node]`)].map((n) =>
        n.getBoundingClientRect(),
      )
      return {
        cards: cards.length,
        outside: cards.filter(
          (c) =>
            c.left < box.left - 1 ||
            c.right > box.right + 1 ||
            c.top < box.top - 1 ||
            c.bottom > box.bottom + 1,
        ).length,
      }
    }, canvas)
    expect(r.cards).toBeGreaterThan(0)
    expect(r.outside).toBe(0)
  }).toPass({ timeout: 15_000 })
}

for (const width of [390, 320]) {
  test(`phone width ${width}: the canvas opens on the whole graph (editor and run)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    const wide = doc(
      'wide-flow',
      [{ id: 'one' }, { id: 'two' }, { id: 'three' }, { id: 'four' }],
      [
        ['one', 'two'],
        ['two', 'three'],
        ['three', 'four'],
      ],
    )
    await api('POST', '/v1/pipelines', wide)
    await connect(page)
    await page.getByRole('button', { name: /^wide-flow/ }).click()
    await graphFits(page, '.st-editor .awr-pipeline__canvas')
    const runId = (await api('POST', '/v1/pipelines/wide-flow/versions/1/runs', { input: 'go' }))
      .run.runId as string
    await page.getByRole('tab', { name: 'Runs' }).click()
    await page.getByRole('button', { name: runId.slice(0, 8) }).click()
    await graphFits(page, '.st-run__canvas .awr-pipeline__canvas')
    await noSidewaysScroll(page)
  })
}

test('phone width: no sideways scroll on any screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await toExecutor(page)
  await noSidewaysScroll(page)
  await connect(page)
  await noSidewaysScroll(page)
  await page.getByRole('button', { name: /^review/ }).click()
  await expect(page.locator('.awr-pipeline')).toBeVisible()
  await noSidewaysScroll(page)
  await page.getByRole('tab', { name: 'Runs' }).click()
  await noSidewaysScroll(page)
  await api('POST', '/v1/pipelines/review/versions/1/runs', { input: 'phone' })
  await expect(page.locator('.st-table tbody tr').first()).toBeVisible()
  await page.locator('.st-table tbody tr').first().getByRole('button').click()
  await expect(page.locator('.st-run')).toBeVisible()
  await noSidewaysScroll(page)
})
