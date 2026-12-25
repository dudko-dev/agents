// What a node of the in-browser mode can use besides its model - the examples the Studio starts
// from (the demo's pipeline page had them), the workspace files (a scripted tool call writes one),
// the person's own MCP server (a real one on loopback: @dudko.dev/test-servers), the person's own
// skills - under the site's Content-Security-Policy, with a scripted Gemini (no real key).
import { expect, test, type Page } from './test.ts'
import { startLocalMcpServer, type LocalMcpServer } from './servers.ts'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from './gemini.ts'
import { CLAIMED_PAGE, importDefinition, RESEARCH_TO_FILE } from './fixtures.ts'
import { storedRows } from './stored.ts'
import { EXAMPLES, exampleDocument } from '../src/examples.ts'

const FAKE_KEY = 'AIza-e2e-not-a-real-key'
const STUDIO_ORIGIN = `http://127.0.0.1:${Number(process.env.STUDIO_E2E_PORT) || 4176}`

const watchPolicy = (page: Page): string[] => {
  const violations: string[] = []
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text())
  })
  return violations
}

const node = (page: Page, id: string) =>
  page.locator(`.st-editor .awr-canvas__node[data-awr-node="${id}"]`)

const addKey = async (page: Page) => {
  const panel = page.locator('.st-model').first()
  await panel.getByLabel('API key').fill(FAKE_KEY)
  await panel.getByRole('button', { name: 'Save key' }).click()
  await expect(page.getByTestId('model-state')).toContainText('✓')
}

const startExample = async (page: Page, name: RegExp) => {
  if (name.test('Research to a file')) {
    await importDefinition(page, RESEARCH_TO_FILE, 'research-to-a-file.json')
    await page.getByRole('textbox', { name: 'Request' }).fill('What is a pipeline of agents?')
    return
  }
  await page.getByRole('button', { name: 'Start from an example' }).click()
  await page.getByRole('group', { name: 'Examples' }).getByRole('button', { name }).click()
}

/** Each node plans one step and answers; the archivist calls `tool` once first, when offered. */
const scripted =
  (tool?: { name: string; args: Record<string, unknown> }) =>
  (c: GeminiCall): GeminiReply => {
    if (c.system.includes('Router of one step')) return { text: JSON.stringify({ route: '' }) }
    const archivist = c.system.includes('Save the text you were given')
    if (c.stage === 'planner') return plan('Do the work')
    if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
    if (c.stage === 'synthesizer') return { text: archivist ? 'Saved it.' : 'The facts.' }
    if (archivist && tool && c.tools.includes(tool.name) && !c.functionResponses.length) {
      return { call: tool }
    }
    return { text: 'Worked on it.' }
  }

test('the example chooser: every example a card - the job, what you get, its nodes - and each opens valid', async ({
  page,
}) => {
  const violations = watchPolicy(page)
  await page.goto('./')
  await page.getByRole('button', { name: 'Start from an example' }).click()
  const chooser = page.getByRole('group', { name: 'Examples' })
  await expect(chooser.getByRole('button')).toHaveCount(EXAMPLES.length)
  for (const e of EXAMPLES) {
    if (!(await chooser.isVisible()))
      await page.getByRole('button', { name: 'Example', exact: true }).click()
    const cardButton = page
      .getByRole('group', { name: 'Examples' })
      .getByRole('button', { name: new RegExp(e.label) })
    await expect(cardButton).toContainText(`${e.definition.nodes.length} nodes`)
    await expect(cardButton).toContainText(e.deliverable.slice(0, 30))
    await cardButton.click()
    await expect(page.getByLabel('Pipeline id')).toHaveValue(exampleDocument(e).name)
    await expect(page.locator('.st-editor .awr-canvas__node')).toHaveCount(
      e.definition.nodes.length,
    )
    // The editor's own check: an example opens with no issue at all (a bounded loop is a note).
    await expect(page.locator('[data-tool="issues"]')).toContainText('No issues')
    // The sample input fills the run bar, line breaks and all.
    await expect(page.getByRole('textbox', { name: 'Request' })).toHaveValue(e.request)
  }
  expect(violations).toEqual([])
})

test('an example whose node uses a tool: the scripted model writes a workspace file', async ({
  page,
}) => {
  const violations = watchPolicy(page)
  const calls = await mockGemini(
    page,
    scripted({
      name: 'fs_write',
      args: { path: '/notes/pipelines.md', content: '# Pipelines\n\nA graph of agents.' },
    }),
  )
  await page.goto('./')
  await startExample(page, /Research to a file/)
  await addKey(page)
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  // Only the node that ticked "Workspace files" was offered them.
  const offered = (who: string) =>
    calls.filter((c) => c.stage === 'executor' && c.system.includes(who)).flatMap((c) => c.tools)
  expect(offered('Save the text you were given')).toContain('fs_write')
  expect(offered('Answer the request in a few short paragraphs')).not.toContain('fs_write')
  // The tool ran: its result went back to the model, and the file is in the workspace.
  expect(calls.some((c) => c.functionResponses.some((r) => r.name === 'fs_write'))).toBeTruthy()
  const files = page.locator('details.st-cap[data-panel="Files"]')
  await files.locator(':scope > summary').click()
  await files.getByRole('button', { name: 'Refresh' }).click()
  await expect(files.locator('[data-file="/notes/pipelines.md"]')).toBeVisible()
  expect(violations).toEqual([])
})

// The website generator's report: Product said "both files written and verified" and there were
// none. A node that declares its files (`settings.outputs`) is held to them after it answers: the
// one that only claims a page is asked again with what is missing - and writes it; one that never
// does has the facts under its answer, and the reviewer's route call reads them.
const claimedPage =
  ({ writesWhenAsked }: { writesWhenAsked: boolean }) =>
  (c: GeminiCall): GeminiReply => {
    const builder = c.system.includes('Build the page')
    if (c.system.includes('Router of one step')) {
      return {
        text: JSON.stringify(
          c.user.includes('Verdict: fix')
            ? { route: 'fix', reason: '[critical] /site/index.html is missing.' }
            : { route: 'approved', reason: 'The page is there.' },
        ),
      }
    }
    if (c.stage === 'planner') return plan('Write the page')
    if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
    if (c.stage === 'synthesizer') {
      if (builder) return { text: 'Both files written and verified.' }
      // The reviewer reads the builder's answer - and the facts the check put under it.
      return {
        text: c.user.includes('NOT done')
          ? '- [critical] /site/index.html is missing.\nVerdict: fix'
          : 'Verdict: approved',
      }
    }
    if (builder && writesWhenAsked && c.user.includes('CHECKED') && !c.functionResponses.length) {
      return {
        call: {
          name: 'fs_write',
          args: { path: '/site/index.html', content: '<!doctype html><title>Page</title>' },
        },
      }
    }
    return { text: builder ? 'Wrote /site/index.html and verified it.' : 'Looked at it.' }
  }

for (const writesWhenAsked of [true, false]) {
  test(`a node's declared files are checked: a claimed page ${writesWhenAsked ? 'is asked for again and written' : 'that never comes is said under its answer'}`, async ({
    page,
  }) => {
    const violations = watchPolicy(page)
    const calls = await mockGemini(page, claimedPage({ writesWhenAsked }))
    await page.goto('./')
    await importDefinition(page, CLAIMED_PAGE, 'claimed-page.json')
    await page.getByRole('textbox', { name: 'Request' }).fill('A page for the café.')
    await addKey(page)
    await page.getByRole('button', { name: 'Run', exact: true }).click()
    await expect(page.locator('.awr-presults__status')).toHaveText(
      writesWhenAsked ? 'Finished' : /Finished|Stopped at a limit/,
      { timeout: 60_000 },
    )
    // The builder was asked again, told exactly what is missing.
    const again = calls.filter(
      (c) =>
        c.stage === 'planner' && c.system.includes('Build the page') && c.user.includes('CHECKED'),
    )
    expect(again.length).toBeGreaterThan(0)
    expect(again[0].user).toContain('"/site/index.html" is not in the workspace')
    // What the reviewer was handed: the builder's answer, and the facts under it when it never wrote.
    const reviewed = calls.find(
      (c) => c.stage === 'planner' && c.system.includes('Review the page'),
    )
    expect(reviewed?.user).toContain('Both files written and verified.')
    const routes = calls.filter((c) => c.system.includes('Router of one step'))
    if (writesWhenAsked) {
      // The page is in the workspace; the review saw no note and approved on the first round.
      const files = page.locator('details.st-cap[data-panel="Files"]')
      await files.locator(':scope > summary').click()
      await files.getByRole('button', { name: 'Refresh' }).click()
      await expect(files.locator('[data-file="/site/index.html"]')).toBeVisible()
      expect(reviewed?.user).not.toContain('NOT done')
      expect(routes.map((c) => c.user.includes('Verdict: approved'))).toEqual([true])
    } else {
      // Never written: the claim stands with the facts under it, and the review sent it back.
      expect(reviewed?.user).toContain('NOT done')
      expect(reviewed?.user).toContain('"/site/index.html" is not in the workspace')
      expect(routes[0].user).toContain('Verdict: fix')
    }
    expect(violations).toEqual([])
  })
}

test.describe('an MCP server of your own', () => {
  let server: LocalMcpServer
  test.beforeAll(async () => {
    server = await startLocalMcpServer({ cors: STUDIO_ORIGIN })
  })
  test.afterAll(async () => {
    await server?.close()
  })

  test('connected from the page, ticked on one node, its tool called by the run', async ({
    page,
  }) => {
    const violations = watchPolicy(page)
    await mockGemini(page, scripted({ name: 'local__echo', args: { text: 'from the studio' } }))
    await page.goto('./')
    await startExample(page, /Research to a file/)
    await addKey(page)
    const panel = page.locator('details.st-cap[data-panel="MCP servers"]')
    await panel.locator(':scope > summary').click()
    await panel.getByLabel('Server name').fill('local')
    await panel.getByLabel('Server URL').fill(server.url)
    await panel.getByRole('button', { name: 'Add server' }).click()
    await expect(panel.locator('[data-server="local"]')).toContainText('connected', {
      timeout: 30_000,
    })
    // The archivist ticks the server in its inspector.
    await node(page, 'archivist').click({ position: { x: 30, y: 12 } })
    await page.getByRole('checkbox', { name: 'local' }).check()
    await page.getByRole('button', { name: 'Run', exact: true }).click()
    await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
    await expect.poll(() => server.calls.map((c) => c.name)).toContain('echo')
    expect(server.calls.find((c) => c.name === 'echo')?.args).toEqual({ text: 'from the studio' })
    // The list is the Studio's own (not the demo's on this origin), and survives a reload.
    const stored = await page.evaluate(() => localStorage.getItem('agent-studio:mcp-servers'))
    expect(stored).toContain(server.url)
    expect(violations).toEqual([])
  })
})

test('a skill of your own: added, offered to a node, kept across a reload', async ({ page }) => {
  await page.goto('./')
  await startExample(page, /Support inbox triage/)
  const panel = page.locator('details.st-cap[data-panel="Skills"]')
  await panel.locator(':scope > summary').click()
  await panel.getByLabel('Skill name').fill('Not A Name')
  await panel.getByLabel('When to use it').fill('Our tone of voice.')
  await panel.getByLabel('Skill instructions').fill('Short sentences.')
  await panel.getByRole('button', { name: 'Add skill' }).click()
  await expect(panel.locator('.st-error')).toContainText('invalid')
  await panel.getByLabel('Skill name').fill('house-style')
  await panel.getByRole('button', { name: 'Add skill' }).click()
  await expect(panel.getByRole('list', { name: 'Your skills' })).toContainText('house-style')
  await node(page, 'billing').click({ position: { x: 30, y: 12 } })
  await expect(page.getByRole('checkbox', { name: 'house-style' })).toBeVisible()
  await page.reload()
  const again = page.locator('details.st-cap[data-panel="Skills"]')
  await again.locator(':scope > summary').click()
  await expect(again.getByRole('list', { name: 'Your skills' })).toContainText('house-style')
})

// One node that names a built-in skill: what its model is told shows whose version it got.
const MOTION_NODE = {
  version: 1,
  name: 'Motion check',
  entry: 'animator',
  nodes: [
    {
      id: 'animator',
      name: 'Animator',
      instructions: 'Describe the motion of the page in the request, in three bullets, no filler.',
      skills: ['site-motion'],
      position: { x: 0, y: 0 },
    },
  ],
  edges: [],
}

test('built-in skills: listed read-only; a duplicate edited replaces one for its nodes; Reset restores it', async ({
  page,
}) => {
  const violations = watchPolicy(page)
  const systems: string[] = []
  await mockGemini(page, (c) => {
    systems.push(c.system)
    return scripted()(c)
  })
  await page.goto('./')
  const panel = page.locator('details.st-cap[data-panel="Skills"]')
  await panel.locator(':scope > summary').click()
  await expect(panel.locator(':scope > summary')).toContainText('6 built-in')
  const builtins = panel.getByRole('list', { name: 'Built-in skills' })
  await expect(builtins.getByRole('listitem')).toHaveCount(6)
  await expect(builtins.getByRole('listitem').filter({ hasText: 'Built-in' })).toHaveCount(6)
  // Read-only: its text can be read, not changed in place.
  await builtins.getByLabel('View site-motion').click()
  await expect(builtins.getByLabel('site-motion instructions')).toContainText(
    'IntersectionObserver',
  )
  // A skill of your own cannot take a built-in's name: only "Duplicate to edit" can.
  await panel.getByLabel('Skill name').fill('site-motion')
  await panel.getByLabel('When to use it').fill('Ours.')
  await panel.getByLabel('Skill instructions').fill('Nothing moves.')
  await panel.getByRole('button', { name: 'Add skill' }).click()
  await expect(panel.locator('.st-error')).toContainText('Duplicate to edit')
  await expect(panel.getByRole('list', { name: 'Your skills' }).getByRole('listitem')).toHaveCount(
    0,
  )
  // Duplicate, edit, save: the copy replaces the built-in.
  await panel.getByRole('button', { name: 'Duplicate site-motion to edit' }).click()
  await expect(panel.getByLabel('Skill name')).toHaveValue('site-motion')
  await expect(panel.getByLabel('Skill name')).toHaveAttribute('readonly', '')
  await expect(panel.getByLabel('Skill instructions')).toHaveValue(/prefers-reduced-motion/)
  await panel.getByLabel('When to use it').fill('Brasa house motion: nothing ever moves.')
  await panel.getByLabel('Skill instructions').fill('# House motion\nNo animation at all.')
  await panel.getByRole('button', { name: 'Save copy' }).click()
  const item = builtins.getByRole('listitem').filter({ hasText: 'site-motion' })
  await expect(item).toContainText('Your copy')
  const stored = async () =>
    (await storedRows(page, 'skills')).map((r) => JSON.parse(String(r.json)) as unknown)
  await expect
    .poll(stored)
    .toEqual([expect.objectContaining({ name: 'site-motion', copyOf: 'site-motion' })])
  // A node that names it gets the copy.
  await importDefinition(page, MOTION_NODE, 'motion-check.json')
  await page.getByRole('textbox', { name: 'Request' }).fill('A landing page for a café.')
  await addKey(page)
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  expect(systems.some((s) => s.includes('Brasa house motion: nothing ever moves.'))).toBe(true)
  // Reset: the built-in again, for that node too.
  await panel.getByRole('button', { name: 'Reset site-motion to the built-in' }).click()
  await expect(item).toContainText('Built-in')
  await expect.poll(stored).toEqual([])
  systems.length = 0
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  // The second run: its calls in, then its end (the status still says the first one's at first).
  await expect.poll(() => systems.length, { timeout: 60_000 }).toBeGreaterThan(0)
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeVisible({
    timeout: 60_000,
  })
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  expect(systems.some((s) => s.includes('Brasa house motion'))).toBe(false)
  expect(systems.some((s) => s.includes('- site-motion: Restrained, accessible motion'))).toBe(true)
  expect(violations).toEqual([])
})

test('a model on this device is offered; nothing downloads until asked', async ({ page }) => {
  const fetched: string[] = []
  page.on('request', (r) => {
    if (/huggingface|raw\.githubusercontent/.test(r.url())) fetched.push(r.url())
  })
  await page.goto('./')
  await page.getByLabel('Provider').selectOption('device')
  await expect(page.getByTestId('device-model')).toBeVisible()
  // The shared "Models on this device" list: about 4B and up (no tiny chat model), the chosen one
  // marked, each with its size and licence.
  const chosen = page.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]')
  await expect(chosen).toHaveAttribute('data-selected', 'true')
  await expect(chosen).toContainText('Download 2.1 GB')
  await expect(chosen.getByRole('link', { name: 'Apache License 2.0' })).toBeVisible()
  await expect(page.locator('[data-device-model="Qwen3.5-0.8B-q4f16_1-MLC"]')).toHaveCount(0)
  await expect(page.getByTestId('model-state')).toHaveText('not loaded')
  // Download opens the consent in a DIALOG over the page (the sidebar is narrow): the size
  // stated, the focus in it; Esc closes it and nothing is fetched.
  const phi = page.locator('[data-device-model="Phi-4-mini-instruct-q4f16_1-MLC"]')
  await phi.getByRole('button', { name: 'Download and load' }).click()
  const dialog = page.getByTestId('device-consent-dialog')
  await expect(dialog).toBeVisible()
  await expect(phi.getByTestId('device-consent')).toHaveCount(0)
  await expect(dialog.getByTestId('device-consent')).toContainText('2.0 GB will be downloaded')
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  // `DEVICE_RENDERS=<dir>`: the list with that dialog open at 1280 / 390 / 320 px, no sideways
  // scroll at any of them.
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    expect(
      await page.evaluate(() =>
        Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
      ),
      `${width} px`,
    ).toBe(0)
    if (process.env.DEVICE_RENDERS)
      await page.screenshot({
        path: `${process.env.DEVICE_RENDERS}/devmodels-studio-dialog-dark-${width}.png`,
      })
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(phi.getByRole('button', { name: 'Download and load' })).toBeFocused()
  if (process.env.DEVICE_RENDERS)
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await chosen.scrollIntoViewIfNeeded()
      await page.screenshot({
        path: `${process.env.DEVICE_RENDERS}/devmodels-studio-dark-${width}.png`,
        fullPage: width !== 1280,
      })
    }
  expect(fetched).toEqual([])
})
