import { mkdirSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { mockGemini, sidewaysScroll, type GeminiCall, type GeminiReply } from './providers.ts'

/**
 * The owner's run, scripted (a Russian UI, the scripted Gemini): "compare three languages for the
 * backend" laid out as collect → [pick ‖ criteria] → score → critic (revise → score, approve →
 * assemble). The critic says "revise" every time, and score's third visit ends in [BLOCKER]:
 *
 * - after a whole table: a partial answer, handed on; the critic's last visit is held to its way on
 *   and the builder runs - the answer is its HTML table (a wide Markdown table that scrolls in its
 *   own box, never clipped);
 * - in one sentence: the visit fails, the graph ends there - the answer says which node failed and
 *   what was not made, the sheet says Failed (never "planned"), the builder is "Not run", and the
 *   failed visit's error is there in full.
 *
 * Every visit can be opened from the answer's activity (which counts visits and agents, in
 * Russian) and from the graph sheet; the composer's agents chip opens the run's agents. 1280, 390
 * and 320 px, no sideways scroll. `ORCH_QUALITY_RENDERS=<dir>` writes the renders.
 */

const renders = process.env.ORCH_QUALITY_RENDERS
if (renders) mkdirSync(renders, { recursive: true })
const shot = async (page: Page, name: string) => {
  if (renders) await page.screenshot({ path: `${renders}/${name}.png` })
}

test.use({ locale: 'ru-RU' })

const GRAPH = {
  thought: 'Собрать, выбрать и критерии параллельно, оценить, проверить, собрать таблицу.',
  entry: 'collect',
  nodes: [
    { id: 'collect', role: 'Собрать топ языков', instructions: 'Собери популярные языки.' },
    { id: 'pick', role: 'Выбрать топ-3', instructions: 'Выбери три языка.' },
    { id: 'criteria', role: 'Выбрать критерии', instructions: 'Выбери критерии.' },
    { id: 'score', role: 'Оценить языки', instructions: 'Оцени три языка по критериям.' },
    {
      id: 'critic',
      role: 'Проверить оценки',
      instructions: 'Проверь оценки: approve или revise.',
      kind: 'review',
      routes: [{ label: 'approve' }, { label: 'revise' }],
    },
    { id: 'assemble', role: 'Собрать HTML-таблицу', instructions: 'Собери таблицу.' },
  ],
  edges: [
    { from: 'collect', to: 'pick' },
    { from: 'collect', to: 'criteria' },
    { from: 'pick', to: 'score' },
    { from: 'criteria', to: 'score' },
    { from: 'score', to: 'critic' },
    { from: 'critic', to: 'score', when: 'route', label: 'revise' },
    { from: 'critic', to: 'assemble', when: 'route', label: 'approve' },
  ],
}

const SCORES = [
  '**Итоговая оценка**',
  '| Критерий | Go | Java | Python |',
  '| --- | --- | --- | --- |',
  ...Array.from({ length: 8 }, (_, i) => `| Критерий ${i + 1} | 9 | 8 | 7 |`),
].join('\n')

// The builder's answer: a table wider than a phone, and its last column long.
const WIDE = [
  'Итоговая таблица:',
  '',
  '| Язык | Производительность | Экосистема | Порог входа | Параллелизм | Итог по всем проверкам |',
  '| --- | --- | --- | --- | --- | --- |',
  '| Go | 9 | 8 | 8 | 10 | Лидер при всех проверках критиков, без оговорок |',
  '| Java | 8 | 10 | 6 | 8 | Надёжный выбор для крупных команд |',
  '| Python | 6 | 10 | 10 | 5 | Быстрый старт, медленнее в нагрузке |',
].join('\n')
const FAILED_ANSWER =
  'Граф не завершён: узел «Оценить языки» не справился. HTML-таблица не создана.'

const nodeOf = (c: GeminiCall): string | undefined =>
  /You are the node "([\w-]+)" of a graph of agents/.exec(c.user)?.[1]

const script = (lastScore: string) => {
  const seen = { nodes: [] as string[], synth: [] as string[], scores: 0 }
  const last = new Map<string, string>()
  const reply = (c: GeminiCall): GeminiReply => {
    if (c.system.includes('You are the Orchestrator')) return { text: JSON.stringify(GRAPH) }
    if (c.system.includes('You are the Graph Editor')) {
      return { text: JSON.stringify({ mode: 'keep', reason: 'пусть идёт' }) }
    }
    if (c.system.includes('You are the Router')) {
      return { text: JSON.stringify({ route: 'revise', reason: 'нужны источники' }) }
    }
    const node = nodeOf(c)
    if (node && c.stage === 'executor') {
      seen.nodes.push(node)
      let text = `${node}: готово.`
      if (node === 'score') {
        seen.scores += 1
        text = seen.scores < 3 ? SCORES : lastScore
      }
      if (node === 'critic') text = 'Вердикт: revise - добавьте источники.'
      if (node === 'assemble') text = WIDE
      last.set(node, text)
      return { text }
    }
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
    if (node && c.stage === 'synthesizer') return { text: last.get(node) ?? `${node}: готово.` }
    if (c.stage === 'synthesizer') {
      seen.synth.push(c.user)
      return { text: c.user.includes('THE GRAPH DID NOT FINISH') ? FAILED_ANSWER : WIDE }
    }
    return { text: 'Привет.' }
  }
  return { seen, reply }
}

const box = (page: Page) => page.locator('.awr-composer2__input')

const setUp = async (page: Page, lastScore: string) => {
  const { seen, reply } = script(lastScore)
  await mockGemini(page, reply)
  await page.goto('./')
  await page.getByRole('button', { name: /^Google AI/ }).click()
  await page.getByLabel('API-ключ').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Подключить' }).click()
  await page.getByRole('button', { name: 'Начать разговор' }).click()
  await expect(box(page)).toBeVisible()
  await box(page).fill(
    '/orchestrate сравни три языка программирования для бэкенда: собери, выбери топ-3 и критерии, оцени, запусти критиков, собери HTML-таблицу',
  )
  // Sent once the agent is ready (a send before it is refused in words, the text kept).
  await expect(async () => {
    if ((await box(page).inputValue()) !== '') await box(page).press('Enter')
    await expect(box(page)).toHaveValue('', { timeout: 2_000 })
  }).toPass({ timeout: 45_000 })
  return seen
}

const answerOf = (page: Page) => page.locator('.awr-msg--assistant').last()
const sheetOf = (page: Page) => page.locator('.awr-graph[role="dialog"]')

/** A box that holds more than it shows can be scrolled sideways to its end. */
const scrollsToItsEnd = (el: Locator) =>
  el.evaluate((node) => {
    const box = node as HTMLElement
    const wider = box.scrollWidth > box.clientWidth + 1
    box.scrollLeft = box.scrollWidth
    const reached = box.scrollLeft + box.clientWidth >= box.scrollWidth - 1
    const style = getComputedStyle(box)
    box.scrollLeft = 0
    return { wider, reached, overflowX: style.overflowX }
  })

for (const width of [1280, 390, 320]) {
  test(`the owner's run at ${width} px: the critic loop ends in the builder; every visit can be opened`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width > 800 ? 860 : 760 })
    const seen = await setUp(page, `${SCORES}\n\n[BLOCKER] источники не проверить`)
    const answer = answerOf(page)
    await expect(answer).not.toHaveClass(/is-pending/, { timeout: 60_000 })
    await expect(answer.locator('.awr-msg__bubble')).toContainText('Итоговая таблица')
    // The builder ran once, last, after the critic's third (last) visit (a step may be tried
    // again on a stronger model: calls, not visits - the visits are counted below).
    expect(seen.nodes.filter((n) => n === 'assemble')).toHaveLength(1)
    expect(seen.nodes.at(-1)).toBe('assemble')

    // The answer's wide table scrolls in its own box, to its last column; the page does not.
    const table = answer.locator('.awr-md__table')
    await expect(table).toBeVisible()
    const scroll = await scrollsToItsEnd(table)
    expect(scroll.overflowX).toBe('auto')
    expect(scroll.reached).toBe(true)
    if (width < 800) expect(scroll.wider).toBe(true)
    expect(await sidewaysScroll(page)).toBe(0)

    // The activity line: visits and agents, in Russian - no "0 шагов", no English.
    const summary = answer.locator('.awr-activity__summary')
    await expect(summary).toContainText('10 визитов')
    await expect(summary).toContainText('6 агентов')
    await expect(summary).not.toContainText('subagent')
    await expect(summary).not.toContainText('0 шагов')
    await shot(page, `run-answer-${width}`)

    // It opens into the visits; the critic's last visit opens the sheet at that visit.
    await summary.click()
    const rows = answer.locator('.awr-graphvisits__row')
    await expect(rows).toHaveCount(10)
    expect(await sidewaysScroll(page)).toBe(0)
    await shot(page, `run-activity-${width}`)
    await rows.filter({ hasText: 'Проверить оценки · визит 3' }).click()
    const sheet = sheetOf(page)
    await expect(sheet).toBeVisible()
    const visits = sheet.locator('.awr-graph__visits')
    await expect(visits).toBeVisible()
    const opened = visits.locator('.awr-graph__visit[open]')
    await expect(opened).toHaveAttribute('data-visit', '3')
    await expect(opened).toContainText('Маршрут: approve')
    await expect(opened).toContainText("cannot be taken - this was the reviewer's last visit")
    // What it was handed: score's third answer, partial, with its note.
    await opened.locator('[data-part="received"] summary').first().click()
    await expect(opened.locator('[data-part="received"]')).toContainText(
      'could not do all of its job',
    )
    // The run's state in the header: done - never "planned". One version: nothing to choose,
    // so no strip of cards under the graph.
    await expect(sheet.locator('.awr-graph__head .awr-graph__state')).toHaveText('Готово')
    await expect(sheet.locator('.awr-graph__timeline')).toHaveCount(0)
    // The node cards speak the person's language.
    const cards = sheet.locator('.awr-graph__canvas')
    await expect(cards).toContainText('модель по умолчанию')
    await expect(cards).not.toContainText(/default model|entry|You are the node/i)
    await page.waitForTimeout(150)
    expect(await sidewaysScroll(page)).toBe(0)
    await shot(page, `run-sheet-critic-${width}`)

    // Another node from its card: score - three visits, the third partial.
    await visits.getByRole('button', { name: 'Закрыть' }).click()
    await expect(visits).toHaveCount(0)
    await sheet.locator('.awr-pnode', { hasText: 'Оценить языки' }).click()
    await expect(sheet.locator('.awr-graph__visit')).toHaveCount(3)
    await expect(sheet.locator('.awr-graph__visit[open] [data-part="answer"]')).toContainText(
      'could not do all of its job',
    )
    await shot(page, `run-sheet-score-${width}`)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)

    // The agents chip: the run's agents, and its graph.
    await page.locator('.awr-agents').click()
    const menu = page.locator('.awr-agentsmenu')
    await expect(menu).toContainText('Агенты этого запуска')
    await expect(menu.locator('.awr-agentsmenu__graph')).toBeVisible()
    await expect(menu.locator('.awr-subagent__name').first()).toBeVisible()
    expect(await sidewaysScroll(page)).toBe(0)
    await shot(page, `run-agents-${width}`)
    await menu.locator('.awr-agentsmenu__graph').click()
    await expect(sheetOf(page)).toBeVisible()
  })
}

test('a graph that fails says so: which node and why, what was not made; Failed, Not run, the error in full', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  const seen = await setUp(page, '[BLOCKER] данные пропали')
  const answer = answerOf(page)
  await expect(answer.locator('.awr-msg__bubble')).toContainText(FAILED_ANSWER)
  // The builder never ran; the answering stage was told what failed and what never ran.
  expect(seen.nodes).not.toContain('assemble')
  const told = seen.synth.at(-1) ?? ''
  expect(told).toContain('THE GRAPH DID NOT FINISH')
  expect(told).toContain('Node "Оценить языки" (score) failed on its visit 3')
  expect(told).toContain(
    'Never run, so nothing they make was made: "Собрать HTML-таблицу" (assemble)',
  )
  await shot(page, 'fail-answer-1280')

  await answer.locator('.awr-graph-open').click()
  const sheet = sheetOf(page)
  await expect(sheet.locator('.awr-graph__head .awr-graph__state')).toHaveText('Ошибка')
  const builder = sheet.locator('.awr-graph__node[data-node="assemble"]')
  await expect(builder).toHaveClass(/is-notrun/)
  await expect(builder).toContainText('Не запускался')
  await sheet.locator('.awr-pnode', { hasText: 'Оценить языки' }).click()
  const failed = sheet.locator('.awr-graph__visit--failed')
  await expect(failed).toHaveAttribute('open', '')
  await expect(failed.locator('.awr-graph__error')).toHaveText(
    'the node could not do its job: данные пропали',
  )
  await shot(page, 'fail-sheet-1280')
})

for (const width of [390, 320]) {
  test(`a failed graph at ${width} px: the error in full, no sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 })
    await setUp(page, '[BLOCKER] данные пропали')
    const answer = answerOf(page)
    await expect(answer.locator('.awr-msg__bubble')).toContainText(FAILED_ANSWER)
    await answer.locator('.awr-activity__summary').click()
    await answer.locator('.awr-graphvisits__row', { hasText: 'Оценить языки · визит 3' }).click()
    const failed = sheetOf(page).locator('.awr-graph__visit--failed')
    await expect(failed.locator('.awr-graph__error')).toContainText('данные пропали')
    await page.waitForTimeout(150)
    expect(await sidewaysScroll(page)).toBe(0)
    await shot(page, `fail-sheet-${width}`)
  })
}
