// Pipeline Studio's executor mode, stage 2, against a local executor (global-setup.ts): a
// pipeline's triggers managed from the Triggers tab (add a schedule and a webhook, pause, resume,
// remove; a cron under the executor's floor refused; a hook's token never on the page) and a human
// step answered from "Waiting for you" - under the site's CSP, no sideways scroll at 320 px. With
// EXEC_RENDERS set to a folder, it also writes the renders for review (exec-*.png, 1280 and 320).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from './test.ts'

const EXECUTOR = () => process.env.EXECUTOR_URL as string
const TOKEN = () => process.env.EXECUTOR_TOKEN as string
const HOOK_TOKEN = 'studio-e2e-hook-token-0123456789abcdef'
const RENDERS = process.env.EXEC_RENDERS

const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${EXECUTOR()}${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN()}`, 'content-type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  return (await res.json()) as Record<string, any>
}

const watchPolicy = (page: Page): string[] => {
  const violations: string[] = []
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text())
  })
  return violations
}

const connect = async (page: Page) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Your executor', exact: true }).click()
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

const render = async (page: Page, name: string) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  for (const [width, height] of [
    [1280, 800],
    [320, 700],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(RENDERS, `exec-${name}-${width}.png`), fullPage: true })
  }
  await page.setViewportSize({ width: 1280, height: 800 })
}

const node = (id: string, x: number, extra: Record<string, unknown> = {}) => ({
  id,
  instructions: `NODE=${id}`,
  position: { x, y: 0 },
  ...extra,
})

test.beforeAll(async () => {
  await api('POST', '/v1/pipelines', {
    format: 'agent-pipeline',
    schemaVersion: 1,
    name: 'reports',
    entry: 'collect',
    nodes: [node('collect', 0), node('summary', 280)],
    edges: [{ id: 'e1', from: 'collect', to: 'summary' }],
  })
  await api('POST', '/v1/pipelines', {
    format: 'agent-pipeline',
    schemaVersion: 1,
    name: 'release',
    entry: 'draft',
    nodes: [
      node('draft', 0),
      {
        id: 'signoff',
        position: { x: 280, y: 0 },
        routes: [{ label: 'approve' }, { label: 'reject' }],
        settings: {
          human: {
            kind: 'form',
            prompt: 'Sign off the release notes',
            fields: [
              { id: 'title', label: 'Release title', type: 'text', required: true },
              { id: 'channel', label: 'Channel', type: 'select', options: ['blog', 'newsletter'] },
            ],
            timeoutMinutes: 120,
          },
        },
      },
      node('publish', 560),
    ],
    edges: [
      { id: 'e1', from: 'draft', to: 'signoff' },
      { id: 'e2', from: 'signoff', to: 'publish', when: { kind: 'route', label: 'approve' } },
    ],
  })
})

test('triggers: add a schedule and a webhook, pause, resume, remove; the hook token never shown', async ({
  page,
}) => {
  const violations = watchPolicy(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await connect(page)
  await page.getByRole('button', { name: /^reports/ }).click()
  await page.getByRole('tab', { name: 'Triggers' }).click()
  const panel = page.getByTestId('triggers')
  await expect(panel).toContainText('No triggers yet')
  const form = page.getByRole('form', { name: 'Add a trigger' })
  // A cron more frequent than the executor allows is refused, in its words.
  await form.getByLabel('Name').fill('too-often')
  await form.getByLabel('Cron (UTC)').fill('*/5 * * * *')
  await form.getByLabel('Request each run gets').fill('The numbers')
  await form.getByRole('button', { name: 'Add trigger' }).click()
  await expect(panel.getByRole('alert')).toContainText('every 5 min')
  // A weekday schedule.
  await form.getByLabel('Name').fill('weekday-report')
  await form.getByLabel('Cron (UTC)').fill('0 6 * * 1-5')
  await form.getByRole('button', { name: 'Add trigger' }).click()
  const row = panel.locator('[data-trigger="weekday-report"]')
  await expect(row).toContainText('0 6 * * 1-5 (UTC) · next')
  // A webhook: its path and its secret's NAME.
  await form.getByLabel('Kind').selectOption('webhook')
  await form.getByLabel('Name').fill('deploys')
  await expect(form).toContainText('PIPELINE_HOOK_DEPLOYS')
  await form.getByRole('button', { name: 'Add trigger' }).click()
  const hook = panel.locator('[data-trigger="deploys"]')
  await expect(hook).toContainText('POST /v1/hooks/deploys · token: secret PIPELINE_HOOK_DEPLOYS')
  await render(page, 'triggers')
  expect(await page.content()).not.toContain(HOOK_TOKEN)
  // Pause and resume.
  await row.getByRole('button', { name: 'Pause' }).click()
  await expect(row).toContainText('Paused')
  await row.getByRole('button', { name: 'Resume' }).click()
  await expect(row).not.toContainText('Paused')
  // A webhook call starts a run, listed with who started it.
  const res = await fetch(`${EXECUTOR()}/v1/hooks/deploys`, {
    method: 'POST',
    headers: { authorization: `Bearer ${HOOK_TOKEN}` },
    body: 'release 2.1 is tagged',
  })
  expect(res.status).toBe(202)
  await page.getByRole('tab', { name: 'Runs' }).click()
  await expect(page.locator('.st-table')).toContainText('webhook deploys')
  await page.getByRole('tab', { name: 'Triggers' }).click()
  await expect(hook).toContainText('last: started')
  // Remove.
  await row.getByRole('button', { name: 'Remove weekday-report' }).click()
  await expect(row).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 700 })
  await noSidewaysScroll(page)
  const left = await api('GET', '/v1/triggers')
  expect(left.triggers.map((t: { name: string }) => t.name)).toEqual(['deploys'])
  expect(violations).toEqual([])
})

test('a human step: the run waits, "Waiting for you" opens it, the form is answered, the run ends', async ({
  page,
}) => {
  const violations = watchPolicy(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  const runId = (
    await api('POST', '/v1/pipelines/release/versions/1/runs', { input: 'notes for 2.1' })
  ).run.runId as string
  await expect
    .poll(async () => (await api('GET', `/v1/runs/${runId}`)).human?.[0]?.status, {
      timeout: 60_000,
    })
    .toBe('waiting')
  await connect(page)
  const waiting = page.getByTestId('waiting')
  await expect(waiting).toContainText(`release · ${runId.slice(0, 8)}`)
  await waiting.getByRole('button', { name: new RegExp(runId.slice(0, 8)) }).click()
  const card = page.getByTestId('human-step')
  await expect(card).toContainText('Sign off the release notes')
  await expect(card).toContainText('draft says ok')
  await expect(page.locator('.st-visit[data-node="signoff"]')).toContainText('Waiting for you')
  await render(page, 'human-step')
  // At 320 px: the Pipelines list folds (no box that cuts a row) and the run's graph is readable.
  await page.setViewportSize({ width: 320, height: 700 })
  const side = page.getByRole('complementary', { name: 'Pipelines' })
  const toggle = side.getByRole('button', { name: /^All \d+$/ })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(side.getByRole('button', { name: /^reports/ })).toBeHidden()
  await toggle.click()
  for (const name of [/^release/, /^reports/]) {
    const row = await side.getByRole('button', { name }).boundingBox()
    const box = (await side.boundingBox())!
    expect(row!.y).toBeGreaterThanOrEqual(box.y - 1)
    expect(row!.y + row!.height).toBeLessThanOrEqual(box.y + box.height + 1)
  }
  await side.getByRole('button', { name: 'Hide list' }).click()
  await expect(async () => {
    const r = await page.evaluate(() => {
      const canvas = document.querySelector('.st-run__canvas')!.getBoundingClientRect()
      const cards = [...document.querySelectorAll('.st-run__canvas [data-awr-node]')].map((n) =>
        n.getBoundingClientRect(),
      )
      return {
        height: canvas.height,
        narrowest: Math.min(...cards.map((c) => c.width)),
        outside: cards.filter((c) => c.left < canvas.left - 1 || c.right > canvas.right + 1).length,
        bottom: Math.max(...cards.map((c) => c.bottom)) - canvas.top,
      }
    })
    // Cards at a readable size, all inside; the canvas no taller than the graph with its room.
    expect(r.narrowest).toBeGreaterThan(150)
    expect(r.outside).toBe(0)
    expect(r.height).toBeGreaterThanOrEqual(199)
    expect(r.height - r.bottom).toBeLessThan(120)
  }).toPass({ timeout: 15_000 })
  await noSidewaysScroll(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  // A required field: refused in the page before anything is sent.
  await card.getByRole('button', { name: 'Submit' }).click()
  await expect(card.getByRole('alert')).toHaveText('Release title is required.')
  await card.getByLabel('Release title *').fill('Version 2.1')
  await card.getByLabel('Channel').selectOption('newsletter')
  await card.getByLabel('Note (optional)').fill('Ship it.')
  await card.getByRole('button', { name: 'Submit' }).click()
  await expect(page.getByTestId('run-answer')).toHaveText('publish says ok', { timeout: 60_000 })
  await expect(card).toHaveCount(0)
  await expect(page.locator('.st-visit[data-node="signoff"]')).toContainText('approved by a person')
  const view = await api('GET', `/v1/runs/${runId}`)
  expect(view.human[0].decision).toBe('approve')
  await expect(waiting).toHaveCount(0, { timeout: 15_000 })
  await page.setViewportSize({ width: 320, height: 700 })
  await noSidewaysScroll(page)
  expect(violations).toEqual([])
})
