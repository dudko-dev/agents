// A node's Thinking, set in the inspector, reaches the model calls of that node - in this browser
// (the core's engine in the page, a scripted Gemini: the request's `thinkingConfig`) and on an
// executor (examples/pipelines under `wrangler dev`, the scripted OpenAI-compatible model: the
// request's `reasoning_effort`, echoed in the `thinker` node's answer by global-setup.ts).
import { expect, test, type Page } from './test.ts'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from './gemini.ts'
import { importDefinition } from './fixtures.ts'

const EXECUTOR = () => process.env.EXECUTOR_URL as string
const TOKEN = () => process.env.EXECUTOR_TOKEN as string
// Not a key: the scripted API takes any.
const FAKE_KEY = 'AIza-e2e-not-a-real-key'

const card = (page: Page, id: string) =>
  page.locator(`.st-editor .awr-canvas__node[data-awr-node="${id}"] .awr-pnode`)

/** The node's Thinking field in the inspector: its levels, its hint, then the level chosen. */
const setThinking = async (page: Page, level: string) => {
  const inspector = page.locator('.awr-pipeline__inspector')
  const field = inspector.getByLabel('Thinking', { exact: true })
  await expect(field).toBeVisible()
  await expect(field.locator('option')).toHaveText([
    'default',
    'Off',
    'Low',
    'Medium',
    'High',
    'Extra high',
    'Max',
  ])
  await expect(field).toHaveAccessibleDescription(/How much the model reasons/)
  await field.selectOption(level)
  await expect(field).toHaveValue(level)
}

const nodeOf = (c: GeminiCall): string => {
  if (c.system.includes('Router of one step')) return 'router'
  if (c.system.includes('Write the text the request asks for')) return 'writer'
  if (c.system.includes('Review the text against the request')) return 'reviewer'
  if (c.system.includes('Format the approved text for publication')) return 'publisher'
  return 'other'
}

const scripted = (c: GeminiCall): GeminiReply => {
  if (nodeOf(c) === 'router') return { text: JSON.stringify({ route: 'approved' }) }
  if (c.stage === 'planner') return plan('Do the work')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  if (c.stage === 'synthesizer') return { text: `${nodeOf(c)} says ok` }
  return { text: 'Worked on it.' }
}

const asksReasoning = (c: GeminiCall): boolean =>
  c.thinking?.thinkingLevel !== undefined || c.thinking?.thinkingBudget !== undefined

test('in this browser: a node set to Low thinks on every call of it, the others as before', async ({
  page,
}) => {
  const calls = await mockGemini(page, scripted)
  await page.goto('./')
  await importDefinition(page)
  await page.getByRole('textbox', { name: 'Request' }).fill('A release note for v2')
  await page.getByLabel('API key').fill(FAKE_KEY)
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect(page.getByTestId('model-state')).toContainText('✓')
  await card(page, 'reviewer').click()
  await expect(page.locator('.awr-pipeline__inspector-name')).toHaveText('Reviewer')
  await setThinking(page, 'low')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })

  const reviewer = calls.filter((c) => nodeOf(c) === 'reviewer')
  const router = calls.filter((c) => nodeOf(c) === 'router')
  const others = calls.filter((c) => nodeOf(c) === 'writer' || nodeOf(c) === 'publisher')
  expect(reviewer.length).toBeGreaterThan(0)
  expect(router.length).toBeGreaterThan(0)
  expect(others.length).toBeGreaterThan(0)
  // The reviewer's calls - its plan, its step, its answer - and its route call ask for reasoning:
  // a level (Gemini 3) or a budget (Gemini 2.5), whichever the model takes.
  for (const c of [...reviewer, ...router]) {
    expect(asksReasoning(c), `${c.stage} call of ${nodeOf(c)}`).toBe(true)
    if (c.thinking?.thinkingLevel !== undefined) expect(c.thinking.thinkingLevel).toBe('low')
  }
  // The nodes left at the runner's default send nothing about it.
  for (const c of others) expect(asksReasoning(c), `${c.stage} call of ${nodeOf(c)}`).toBe(false)
})

const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${EXECUTOR()}${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN()}`, 'content-type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  return (await res.json()) as Record<string, any>
}

test('on an executor: the Thinking set in the inspector is saved and reaches its model calls', async ({
  page,
}) => {
  await api('POST', '/v1/pipelines', {
    format: 'agent-pipeline',
    schemaVersion: 1,
    name: 'thinking-flow',
    entry: 'thinker',
    nodes: [
      { id: 'thinker', name: 'Thinker', instructions: 'NODE=thinker', position: { x: 0, y: 0 } },
    ],
    edges: [],
  })
  await page.goto('./')
  await page.getByRole('button', { name: 'Your executor', exact: true }).click()
  await page.getByLabel('Executor URL').fill(EXECUTOR())
  await page.getByLabel('Operator token').fill(TOKEN())
  await page.getByRole('button', { name: 'Connect' }).click()
  await page.getByRole('button', { name: /^thinking-flow/ }).click()
  await expect(page.getByLabel('Pipeline id')).toHaveValue('thinking-flow')
  await page.locator('.awr-pipeline').getByText('Thinker', { exact: true }).first().click()
  await setThinking(page, 'low')
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.locator('.st-notice')).toHaveText('Saved thinking-flow v2.')
  const saved = await api('GET', '/v1/pipelines/thinking-flow/versions/2')
  expect(saved.document.nodes[0].settings).toEqual({ agent: { thinking: 'low' } })
  await page.getByRole('textbox', { name: 'Request' }).fill('think about it')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.st-notice')).toHaveText(/Run [0-9a-f]{8} started on v2/)
  await expect(page.locator('.awr-pipeline')).toContainText('thinker says ok (reasoning: low)', {
    timeout: 60_000,
  })
})
