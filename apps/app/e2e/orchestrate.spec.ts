import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import {
  connectGoogle,
  mockGemini,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'

/**
 * `/orchestrate <task>` (the Orchestrator mode for one run), end to end against the scripted
 * Gemini: picked from the "/" menu it waits in the box for its task and says what to type, with
 * an example a click away (put in the box, not sent); an empty Enter keeps the box and says so;
 * a task runs as a GRAPH of agents - the orchestrator lays it out, each node's agent answers -,
 * the answer arrives, and its "Graph of agents" sheet shows the nodes and their states, with
 * "Open in Studio" handing the graph over. At 390 / 320 px nothing scrolls sideways.
 * `ORCH_RENDERS=<dir>` writes the renders.
 */

const renders = process.env.ORCH_RENDERS
if (renders) mkdirSync(renders, { recursive: true })
const shot = async (page: Page, name: string) => {
  if (renders) await page.screenshot({ path: `${renders}/${name}.png` })
}

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const notice = (page: Page) => page.locator('.awr-notice')

const HINT =
  'Type your text after /orchestrate, then press Enter. Describe the task for the graph of agents.'
const EXAMPLE_TITLE = 'Try an example: Compare three programming languages for the backend'
const EXAMPLE = [
  'Compare three programming languages for the backend:',
  '1. Collect information on the top languages by popularity',
  '2. Pick the top 3, and in parallel choose the criteria to judge a language by',
  '3. Score the chosen languages in parallel',
  '4. Run critics over the scores',
  '5. Assemble the result into a nice HTML table',
].join('\n')

/**
 * The graph the scripted orchestrator lays out: research first, two scores in parallel, then the
 * table that joins them - the last node, whose words are the answer.
 */
const GRAPH = {
  thought: 'Research, score two in parallel, then build the table.',
  entry: 'research',
  nodes: [
    {
      id: 'research',
      role: 'Collect the most popular backend languages',
      instructions: 'List the top backend languages by popularity.',
    },
    {
      id: 'score-go',
      role: 'Score Go',
      instructions: 'Score Go for the backend.',
    },
    {
      id: 'score-rust',
      role: 'Score Rust',
      instructions: 'Score Rust for the backend.',
    },
    {
      id: 'table',
      role: 'Build the HTML table',
      instructions: 'Assemble the scores into an HTML table.',
      join: 'all',
    },
  ],
  edges: [
    { from: 'research', to: 'score-go' },
    { from: 'research', to: 'score-rust' },
    { from: 'score-go', to: 'table' },
    { from: 'score-rust', to: 'table' },
  ],
}

const ANSWER = 'Go and Rust lead; the table is ready.'

/** The node a call runs for (its goal begins with the node's role), or undefined. */
const nodeOf = (c: GeminiCall): string | undefined =>
  /You are the node "([\w-]+)" of a graph of agents/.exec(c.user)?.[1]

const script =
  (seen: { orchestrator: number; nodes: string[] }) =>
  (c: GeminiCall): GeminiReply => {
    if (c.system.includes('You are the Orchestrator')) {
      seen.orchestrator++
      return { text: JSON.stringify(GRAPH) }
    }
    const node = nodeOf(c)
    if (node) {
      if (c.stage === 'executor') seen.nodes.push(node)
      if (node === 'table') return { text: ANSWER }
      return { text: `${node}: done.` }
    }
    if (c.stage === 'synthesizer') return { text: ANSWER }
    if (c.stage === 'planner')
      return { text: JSON.stringify({ thought: 'On it.', steps: [{ description: 'Answer' }] }) }
    return { text: 'Hello.' }
  }

const setUp = async (page: Page) => {
  const seen = { orchestrator: 0, nodes: [] as string[] }
  const gemini = await mockGemini(page, script(seen))
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
  return { seen, gemini }
}

test('/orchestrate: picked, it asks for the task; an example a click away; a task runs as a graph', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  const { seen, gemini } = await setUp(page)

  // Picked from the "/" menu: in the box, focused, the hint and the example said - nothing run.
  await page.getByRole('button', { name: 'Commands', exact: true }).click()
  await page.getByRole('option', { name: /\/orchestrate/ }).click()
  await expect(box(page)).toHaveValue('/orchestrate ')
  await expect(box(page)).toBeFocused()
  await expect(notice(page)).toContainText(HINT)
  await expect(notice(page).getByRole('button', { name: EXAMPLE_TITLE })).toBeVisible()
  await shot(page, 'orch-picked-1280')

  // Enter with no task: the box stays, the words say what to type; no model was asked.
  const before = gemini.calls.length
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue('/orchestrate ')
  await expect(notice(page)).toContainText(HINT)
  expect(gemini.calls.length).toBe(before)
  expect(seen.orchestrator).toBe(0)

  // The example: one click into the box, its lines kept - not sent.
  await notice(page).getByRole('button', { name: EXAMPLE_TITLE }).click()
  await expect(box(page)).toHaveValue(`/orchestrate ${EXAMPLE}`)
  await expect(notice(page)).toHaveCount(0)
  expect(seen.orchestrator).toBe(0)
  await shot(page, 'orch-example-1280')

  // Enter: the task runs as a graph of agents.
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue('')
  const answer = page.locator('.awr-msg--assistant').last()
  await expect(answer.locator('.awr-msg__bubble')).toContainText(ANSWER)
  expect(seen.orchestrator).toBe(1)
  // Every node's agent ran: research first, the two scores, the table last.
  expect(seen.nodes[0]).toBe('research')
  expect([...seen.nodes].sort()).toEqual(['research', 'score-go', 'score-rust', 'table'])
  expect(seen.nodes.at(-1)).toBe('table')
  // The task reached the orchestrator whole.
  const asked = gemini.calls.find((c) => c.system.includes('You are the Orchestrator'))
  expect(asked?.user).toContain('5. Assemble the result into a nice HTML table')
  // The person's message is the task, not the command.
  await expect(page.locator('.awr-msg--user').last()).toContainText(
    'Compare three programming languages for the backend:',
  )
  await expect(page.locator('.awr-msg--user').last()).not.toContainText('/orchestrate')
  await shot(page, 'orch-answer-1280')

  // The graph sheet: the four nodes, each done.
  const open = answer.locator('.awr-graph-open')
  await expect(open).toBeVisible()
  await open.click()
  const sheet = page.getByRole('dialog', { name: 'Graph of agents' })
  await expect(sheet).toBeVisible()
  await expect(sheet.locator('.awr-graph__node')).toHaveCount(4)
  // Each node by its role, each done (the run's state on the cards).
  for (const node of GRAPH.nodes)
    await expect(sheet.locator('.awr-pnode', { hasText: node.role })).toHaveAttribute(
      'data-status',
      'done',
    )
  await expect(sheet.locator('.awr-graph__summary')).toContainText('Visits so far4 / 48')
  await expect(sheet.locator('.awr-graph__summary')).toContainText(GRAPH.thought)
  await shot(page, 'orch-graph-1280')

  // "Open in Studio": the version handed to Studio through the origin's storage under an id of
  // its own, Studio opened at /studio/import/<that id> (the preview of the app has no Studio: the
  // slot is read back here).
  const studio = page.waitForEvent('popup')
  await sheet.getByRole('button', { name: 'Open in Studio' }).click()
  const tab = await studio
  const id = /^\/studio\/import\/([0-9a-f-]{36})$/.exec(new URL(tab.url()).pathname)?.[1]
  expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  await tab.close()
  const handed = await page.evaluate(
    (key) => localStorage.getItem(key),
    `dudko-agent:studio-handoff:${id}`,
  )
  expect(handed).toContain('score-rust')
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
})

test('/orchestrate typed with its task runs at once; typed alone and Enter says what to type', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  const { seen } = await setUp(page)
  await box(page).fill('/orchestrate')
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue('/orchestrate ')
  await expect(notice(page)).toContainText(HINT)
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue('/orchestrate ')
  expect(seen.orchestrator).toBe(0)
  await box(page).fill('/orchestrate compare Go and Rust for the backend')
  await page.keyboard.press('Enter')
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble').last()).toContainText(ANSWER)
  expect(seen.orchestrator).toBe(1)
})

for (const width of [390, 320]) {
  test(`/orchestrate at ${width} px: the hint, the example, the graph - no sideways scroll`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 760 })
    await setUp(page)
    await box(page).fill('/orchestrate')
    await page.keyboard.press('Enter')
    await expect(notice(page).getByRole('button', { name: EXAMPLE_TITLE })).toBeVisible()
    expect(await sidewaysScroll(page)).toBe(0)
    await shot(page, `orch-picked-${width}`)
    await notice(page).getByRole('button', { name: EXAMPLE_TITLE }).click()
    expect(await sidewaysScroll(page)).toBe(0)
    await shot(page, `orch-example-${width}`)
    await page.keyboard.press('Enter')
    const answer = page.locator('.awr-msg--assistant').last()
    await expect(answer.locator('.awr-msg__bubble')).toContainText(ANSWER)
    expect(await sidewaysScroll(page)).toBe(0)
    await shot(page, `orch-answer-${width}`)
    await answer.locator('.awr-graph-open').click()
    const sheet = page.getByRole('dialog', { name: 'Graph of agents' })
    await expect(sheet.locator('.awr-graph__node')).toHaveCount(4)
    await page.waitForTimeout(150)
    expect(await sidewaysScroll(page)).toBe(0)
    await shot(page, `orch-graph-${width}`)
  })
}
