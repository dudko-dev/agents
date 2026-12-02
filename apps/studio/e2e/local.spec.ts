// Pipeline Studio in this browser (the default mode): the first screen and the two ways, a
// pipeline drawn from the example, saved as versions on the device, run IN the page by the core's
// engine on a scripted Gemini (page.route: the real provider SDK, only the HTTP answers
// scripted - no real key anywhere), watched live, cancelled, run again, and still there after a
// reload - under the site's Content-Security-Policy, with nothing sent to an executor.
import { expect, test, type Page } from './test.ts'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from './gemini.ts'
import { recordViolations } from './policy.ts'
import { importDefinition } from './fixtures.ts'

const EXECUTOR = () => process.env.EXECUTOR_URL as string
const TOKEN = () => process.env.EXECUTOR_TOKEN as string
// Not a key: the scripted API takes any.
const FAKE_KEY = 'AIza-e2e-not-a-real-key'

const watchPolicy = (page: Page): string[] => {
  const violations: string[] = []
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text())
  })
  return violations
}

const noSidewaysScroll = async (page: Page) => {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.scrollingElement!.scrollWidth,
    width: window.innerWidth,
  }))
  expect(scroll).toBeLessThanOrEqual(width)
}

const card = (page: Page, id: string) =>
  page.locator(`.st-editor .awr-canvas__node[data-awr-node="${id}"] .awr-pnode`)

/** The example in the list of pipelines. */
const listed = (page: Page) =>
  page.getByRole('complementary', { name: 'Pipelines' }).getByRole('button', {
    name: /Write, review, publish/,
  })

/** The review loop on the canvas (Import JSON), named as the old example was. */
const startExample = async (page: Page, _name?: RegExp) => {
  void _name
  await importDefinition(page)
  await page.getByLabel('Pipeline id').fill('write-review-publish')
  await page.getByRole('textbox', { name: 'Request' }).fill('A release note for v2')
}

const nodeOf = (c: GeminiCall): string | undefined => {
  if (c.system.includes('Write the text the request asks for')) return 'writer'
  if (c.system.includes('Review the text against the request')) return 'reviewer'
  if (c.system.includes('Format the approved text for publication')) return 'publisher'
  return undefined
}

/** The example's nodes: each plans one step and answers; the reviewer approves. */
const scripted =
  (o: { slow?: () => boolean } = {}) =>
  (c: GeminiCall): GeminiReply => {
    if (c.system.includes('Router of one step'))
      return { text: JSON.stringify({ route: 'approved' }) }
    const who = nodeOf(c) ?? 'node'
    if (c.stage === 'planner')
      return { ...plan('Do the work'), ...(o.slow?.() ? { delayMs: 4000 } : {}) }
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
    if (c.stage === 'synthesizer') return { text: `${who} says ok` }
    return { text: 'Worked on it.' }
  }

const addKey = async (page: Page) => {
  await page.getByLabel('API key').fill(FAKE_KEY)
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect(page.getByTestId('model-state')).toContainText('✓')
}

test('the first screen: this browser by default, the two ways, the mode always shown', async ({
  page,
}) => {
  const violations = watchPolicy(page)
  await page.goto('./')
  await expect(page.getByRole('button', { name: 'This browser', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByRole('button', { name: 'Your executor', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  const welcome = page.getByTestId('welcome')
  await expect(welcome.getByRole('heading', { name: 'Work in this browser' })).toBeVisible()
  await expect(welcome.getByRole('heading', { name: 'Connect your executor' })).toBeVisible()
  await expect(welcome).toContainText('Nothing leaves the device except the calls to that provider')
  await expect(welcome.getByRole('link', { name: 'Deploy guide' })).toHaveAttribute(
    'href',
    'https://agent.dudko.dev/docs/deploy/pipelines/',
  )
  // No executor form here; it is one click away, and back.
  await expect(page.getByLabel('Executor URL')).toHaveCount(0)
  await welcome.getByRole('button', { name: 'Connect your executor' }).click()
  await expect(page.getByLabel('Executor URL')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Your executor', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.getByRole('button', { name: 'This browser', exact: true }).click()
  await expect(page.getByTestId('welcome')).toBeVisible()
  expect(violations).toEqual([])
})

test('no CSP violation at all: the first screen, an example, a run (a hidden eval probe too)', async ({
  page,
}) => {
  const violations = await recordViolations(page)
  await mockGemini(page, scripted())
  await page.goto('./')
  await expect(page.getByTestId('welcome')).toBeVisible()
  await startExample(page, /Writer and reviewer/)
  await addKey(page)
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  expect(await violations()).toEqual([])
})

test('the request keeps its line breaks: Enter is a new line, Ctrl+Enter runs', async ({
  page,
}) => {
  await mockGemini(page, scripted())
  await page.goto('./')
  await startExample(page)
  await addKey(page)
  const request = page.getByRole('textbox', { name: 'Request' })
  await expect(page.locator('.awr-pipeline__run-hint')).toContainText('Ctrl+Enter')
  await request.fill('')
  await request.pressSequentially('Ticket 1')
  await request.press('Enter')
  await request.pressSequentially('Ticket 2')
  await expect(request).toHaveValue('Ticket 1\nTicket 2')
  // Enter did not start a run.
  await expect(page.locator('.awr-presults__status')).toHaveCount(0)
  const oneLine = (await request.boundingBox())!.height
  await request.press('Enter')
  await request.pressSequentially('Ticket 3')
  // It grows with its text.
  expect((await request.boundingBox())!.height).toBeGreaterThan(oneLine)
  await request.press('Control+Enter')
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  await expect(request).toHaveValue('Ticket 1\nTicket 2\nTicket 3')
})

test('guard: in this browser nothing is sent to an executor, not even with a saved connection', async ({
  page,
}) => {
  // Connect once (the token saved in the vault), then go back to this browser.
  await page.goto('./')
  await page.getByRole('button', { name: 'Your executor', exact: true }).click()
  await page.getByLabel('Executor URL').fill(EXECUTOR())
  await page.getByLabel('Operator token').fill(TOKEN())
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('heading', { name: 'Pipelines' })).toBeVisible()
  await page.getByRole('button', { name: 'This browser', exact: true }).click()
  // From here on, every request to the executor is recorded.
  const sent: string[] = []
  page.on('request', (r) => {
    if (r.url().startsWith(EXECUTOR())) sent.push(r.url())
  })
  await page.reload()
  await expect(page.getByTestId('welcome')).toBeVisible()
  await expect(page.getByRole('button', { name: 'This browser', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.waitForTimeout(1500)
  expect(sent).toEqual([])
  // Switching connects with the saved connection, as before.
  await page.getByRole('button', { name: 'Your executor', exact: true }).click()
  await expect(page.getByTestId('executor-connection')).toBeVisible()
  expect(sent.length).toBeGreaterThan(0)
})

test('a returning executor user (a saved connection, no mode stored yet) opens on the executor', async ({
  page,
}) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Your executor', exact: true }).click()
  await page.getByLabel('Executor URL').fill(EXECUTOR())
  await page.getByLabel('Operator token').fill(TOKEN())
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByTestId('executor-connection')).toBeVisible()
  // As a Studio from before the two modes left it: the connection in the vault, no mode stored.
  await page.evaluate(() => localStorage.removeItem('agent-studio:mode'))
  await page.reload()
  await expect(page.getByTestId('executor-connection')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Your executor', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  // The choice is stored now, and wins from here on.
  await page.getByRole('button', { name: 'This browser', exact: true }).click()
  await page.reload()
  await expect(page.getByTestId('welcome')).toBeVisible()
})

test('create from the example, save a version, run in the browser and watch it; a reload keeps it', async ({
  page,
}) => {
  const violations = watchPolicy(page)
  const calls = await mockGemini(page, scripted())
  await page.goto('./')
  await startExample(page, /Writer and reviewer/)
  await expect(page.getByLabel('Pipeline id')).toHaveValue('write-review-publish')
  await expect(card(page, 'writer')).toBeVisible()
  // Run before a key: said, nothing sent.
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.st-error')).toContainText('No model yet')
  expect(calls).toEqual([])
  await addKey(page)
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.locator('.st-notice')).toHaveText(
    'Saved write-review-publish v1 in this browser.',
  )
  await expect(listed(page)).toBeVisible()
  // Run v1 from the editor's run bar (the request is the example's).
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.st-notice')).toHaveText(
    /Run [0-9a-f]{8} started on v1 in this browser/,
  )
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  await expect(page.locator('.awr-pipeline')).toContainText('publisher says ok')
  await expect(card(page, 'publisher')).toHaveAttribute('data-status', 'done')
  // Every call went to the provider with the person's key; none to anywhere else.
  expect(calls.length).toBeGreaterThan(3)
  expect(new Set(calls.map((c) => c.key))).toEqual(new Set([FAKE_KEY]))
  // The key is in the vault, not in localStorage or a cookie.
  const stored = await page.evaluate(() => JSON.stringify(localStorage) + document.cookie)
  expect(stored).not.toContain(FAKE_KEY)
  // The run in the history, with its canvas and its answer.
  await page.getByRole('tab', { name: 'Runs' }).click()
  const row = page.locator('.st-table tbody tr').first()
  await expect(row).toContainText('Done')
  await row.getByRole('button').click()
  await expect(page.getByTestId('run-answer')).toHaveText('publisher says ok')
  await expect(page.locator('.st-run .awr-pvisit[data-node="reviewer"]')).toContainText(
    'route: approved',
  )

  // A reload: the pipeline, its version and its run are still on the device.
  await page.reload()
  await listed(page).click()
  await expect(page.getByLabel('Pipeline id')).toHaveValue('write-review-publish')
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled()
  await page.getByRole('tab', { name: 'Runs' }).click()
  await expect(page.locator('.st-table tbody tr').first()).toContainText('Done')
  await expect(page.getByTestId('model-state')).toContainText('✓')

  // An edit is a new version; the first stays as it was.
  await page.getByRole('tab', { name: 'Editor' }).click()
  await card(page, 'publisher').click()
  const instructions = page.locator('.awr-pipeline__inspector textarea').first()
  await instructions.fill(`Use sk-${'FAKE'.repeat(6)} for it.`)
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.locator('.st-issues')).toContainText('secret value')
  await instructions.fill('Give it a title.')
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.locator('.st-notice')).toHaveText(
    'Saved write-review-publish v2 in this browser.',
  )
  await expect(page.getByLabel('Version')).toHaveValue('2')
  await page.getByLabel('Version').selectOption('1')
  await card(page, 'publisher').click()
  await expect(instructions).toHaveValue(/Format the approved text/)

  // Delete: asked first - a No keeps it, a Yes removes it, its versions and its runs.
  page.once('dialog', (d) => void d.dismiss())
  await page.getByRole('button', { name: 'Delete pipeline' }).click()
  await expect(listed(page)).toBeVisible()
  page.once('dialog', (d) => {
    expect(d.message()).toContain('write-review-publish')
    void d.accept()
  })
  await page.getByRole('button', { name: 'Delete pipeline' }).click()
  await expect(page.getByTestId('welcome')).toBeVisible()
  await expect(listed(page)).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('welcome')).toBeVisible()
  await expect(listed(page)).toHaveCount(0)
  expect(violations).toEqual([])
})

test('a run is cancelled from the run bar, then run again from its panel', async ({ page }) => {
  let slow = true
  await mockGemini(page, scripted({ slow: () => slow }))
  await page.goto('./')
  await startExample(page, /Writer and reviewer/)
  await addKey(page)
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(card(page, 'writer')).toHaveAttribute('data-status', 'running')
  // The mode cannot change under a run (leaving would end it).
  await expect(page.getByRole('button', { name: 'Your executor', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.locator('.awr-presults__status')).toHaveText('Stopped')
  await page.getByRole('tab', { name: 'Runs' }).click()
  const row = page.locator('.st-table tbody tr').first()
  await expect(row).toContainText('Cancelled')
  await row.getByRole('button').click()
  await expect(page.locator('.st-run')).toContainText('starts the whole pipeline over')
  slow = false
  await page.getByRole('button', { name: 'Run again' }).click()
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  await page.getByRole('tab', { name: 'Runs' }).click()
  await expect(page.locator('.st-table tbody tr')).toHaveCount(2)
  await expect(page.locator('.st-table tbody tr').first()).toContainText('Done')
})

// Every field of the Model panel inside the panel's padding, on both sides, at every width.
const panelFieldsInside = async (page: Page) => {
  const r = await page.evaluate(() => {
    const panel = document.querySelector('.st-model')!
    const box = panel.getBoundingClientRect()
    const cs = getComputedStyle(panel)
    const inner = {
      left: box.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft),
      right: box.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight),
    }
    const parts = [...panel.querySelectorAll('summary, input, select, button, p')]
    return {
      padding: [parseFloat(cs.paddingLeft), parseFloat(cs.paddingRight)],
      outside: parts
        .map((e) => ({ tag: e.tagName, r: e.getBoundingClientRect() }))
        .filter((e) => e.r.width > 0)
        .filter((e) => e.r.left < inner.left - 0.5 || e.r.right > inner.right + 0.5)
        .map((e) => `${e.tag} ${Math.round(e.r.left)}-${Math.round(e.r.right)}`),
    }
  })
  expect(r.padding[0]).toBeGreaterThanOrEqual(12)
  expect(r.padding[0]).toBe(r.padding[1])
  expect(r.outside).toEqual([])
}

for (const width of [1280, 390, 320]) {
  test(`width ${width}: the Model panel keeps its padding on both sides`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('./')
    await expect(page.getByTestId('welcome')).toBeVisible()
    await panelFieldsInside(page)
    await page.getByLabel('Provider').selectOption('compatible')
    await panelFieldsInside(page)
  })
}

for (const width of [390, 320]) {
  test(`phone width ${width}: no sideways scroll on the first screen, the editor and the runs`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await mockGemini(page, scripted())
    await page.goto('./')
    await expect(page.getByTestId('welcome')).toBeVisible()
    await noSidewaysScroll(page)
    await startExample(page, /Writer and reviewer/)
    await expect(card(page, 'writer')).toBeVisible()
    await noSidewaysScroll(page)
    // The editor's toolbar is one row, every control inside it (none cut off at the edge).
    const outside = await page.evaluate(() => {
      const bar = document
        .querySelector('.st-editor .awr-pipeline__toolbar')!
        .getBoundingClientRect()
      return [...document.querySelectorAll('.st-editor .awr-pipeline__toolbar button')]
        .map((b) => b.getBoundingClientRect())
        .filter((r) => r.width > 0)
        .filter((r) => r.right > bar.right + 0.5 || r.top > bar.top + 20).length
    })
    expect(outside).toBe(0)
    await addKey(page)
    await page.getByRole('button', { name: 'Run', exact: true }).click()
    await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
    await noSidewaysScroll(page)
    await page.getByRole('tab', { name: 'Runs' }).click()
    await page.locator('.st-table tbody tr').first().getByRole('button').click()
    await expect(page.getByTestId('run-answer')).toBeVisible()
    await noSidewaysScroll(page)
    await page.getByRole('button', { name: 'Your executor', exact: true }).click()
    await expect(page.getByLabel('Executor URL')).toBeVisible()
    await noSidewaysScroll(page)
  })
}
