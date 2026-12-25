// Two Deploy nodes side by side ask at the same time: the questions wait in line - each gets its
// card and its answer, a fresh form each time - and the run ends.
import { expect, test } from './test.ts'
import { importDefinition } from './fixtures.ts'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from './gemini.ts'
import { FAKE_KEY } from './site-script.ts'

const publisher = (id: string, y: number) => ({
  id,
  name: id,
  instructions: `You are publisher ${id}. Write /${id}/index.html with fs_write, then call deploy with { "folder": "/${id}" }.`,
  tools: ['files', 'deploy'],
  position: { x: 380, y },
})

const TWO_DEPLOYS = {
  version: 1,
  name: 'Two deploys',
  entry: 'start',
  nodes: [
    { id: 'start', name: 'Start', instructions: 'Say go.', position: { x: 0, y: 100 } },
    publisher('left', 0),
    publisher('right', 220),
  ],
  edges: [
    { id: 'e0', from: 'start', to: 'left' },
    { id: 'e1', from: 'start', to: 'right' },
  ],
}

const script = (c: GeminiCall): GeminiReply => {
  if (c.stage === 'planner') return plan('Do the work')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
  if (c.stage === 'synthesizer') return { text: 'Done.' }
  const id = /You are publisher (\w+)/.exec(c.system)?.[1]
  if (id && c.functionResponses.length === 0)
    return {
      call: { name: 'fs_write', args: { path: `/${id}/index.html`, content: `<h1>${id}</h1>` } },
    }
  if (id && c.functionResponses.length === 1)
    return { call: { name: 'deploy', args: { folder: `/${id}` } } }
  return { text: 'Done.' }
}

test('two deploy nodes in parallel: both are asked, one after the other, and the run ends', async ({
  page,
}) => {
  await mockGemini(page, script)
  // The first one goes to a repository that refuses: the next card must come up fresh.
  await page.route('https://api.github.com/**', (route) =>
    route.fulfill({
      status: 401,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
      body: JSON.stringify({ message: 'Bad credentials' }),
    }),
  )
  await page.goto('./')
  await importDefinition(page, TWO_DEPLOYS, 'two-deploys.json')
  await page.getByLabel('Pipeline id').fill('two-deploys')
  await page.getByRole('textbox', { name: 'Request' }).fill('Publish both')
  await page.getByLabel('API key').fill(FAKE_KEY)
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect(page.getByTestId('model-state')).toContainText('✓')
  await page.getByRole('button', { name: 'Run', exact: true }).click()

  const card = page.getByTestId('approval')
  await expect(card).toContainText(/\/(left|right)/, { timeout: 60_000 })
  const first = /\/(left|right)/.exec((await card.locator('p code').first().textContent())!)![1]!
  const second = first === 'left' ? 'right' : 'left'
  // Both nodes are waiting by now (each needs the same two model calls).
  await page.waitForTimeout(1000)
  await expect(card.locator('p code').first()).toHaveText(`/${first}`)
  await card.getByRole('button', { name: 'GitHub', exact: true }).click()
  await card.getByLabel('Repository').fill('someone/site')
  await card.getByLabel('GitHub token').fill('github_pat_e2e_not_a_real_token')
  await card.getByRole('button', { name: 'Approve and publish to GitHub' }).click()

  await expect(card.locator('p code').first()).toHaveText(`/${second}`)
  await expect(card.getByRole('list', { name: 'Files to publish' })).toContainText('index.html')
  await card.getByRole('button', { name: 'This browser' }).click()
  await card.getByRole('button', { name: 'Approve and deploy' }).click()

  await expect(card).toHaveCount(0)
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
})
