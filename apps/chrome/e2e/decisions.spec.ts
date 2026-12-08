import { expect, test, type Route } from '@playwright/test'
import { launchExtension, startSite, type Extension, type Site } from './extension.ts'
import {
  chatOf,
  guardNetwork,
  lastAnswer,
  openPanel,
  openSettings,
  scripted,
  send,
  TEST_KEY,
} from './panel.ts'

/**
 * The Decisions role in the side panel: the app's own (`apps/app`, Settings → Models), reached
 * through the host seam. A cloud decision model (Google's Decisions API, scripted on the
 * context's routes) is picked, and the next run asks it the triage first: its answer is in the
 * run's activity, the planner is not called, and the request carried the connected key.
 */

let ext: Extension
let site: Site
let leaked: string[]

test.beforeEach(async () => {
  site = await startSite()
  ext = await launchExtension()
  leaked = []
  await guardNetwork(ext, site, leaked)
})

test.afterEach(async () => {
  await ext.close()
  await site.close()
  expect(leaked).toEqual([])
})

test('Settings → Models → Decisions: a cloud decision model answers the triage in the panel', async () => {
  const calls = await scripted(ext, (c) =>
    c.stage === 'planner'
      ? { text: JSON.stringify({ thought: 'On it.', steps: [{ description: 'Answer' }] }) }
      : c.stage === 'replanner'
        ? { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
        : { text: 'Hello from the panel.' },
  )
  const decisions: { key: string; body: string }[] = []
  // Routed after the scripted Gemini: the later route wins for the Decisions API's path.
  await ext.context.route(
    'https://generativelanguage.googleapis.com/v1beta/decisions',
    (route: Route) => {
      const req = route.request()
      if (req.method() === 'OPTIONS')
        return route.fulfill({
          status: 204,
          headers: {
            'access-control-allow-origin': '*',
            'access-control-allow-headers': '*',
            'access-control-allow-methods': 'POST',
          },
        })
      decisions.push({ key: req.headers()['x-goog-api-key'] ?? '', body: req.postData() ?? '' })
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
        body: JSON.stringify({
          answers: {
            decision: {
              type: 'choice',
              choice: 'direct',
              probabilities: { direct: 0.97, plan: 0.03 },
              confidence: 0.97,
            },
          },
          usage: { total_input_tokens: 90, total_output_tokens: 0, total_tokens: 90 },
        }),
      })
    },
  )
  const panel = await openPanel(ext)
  await openSettings(panel, 'Models')
  const role = panel.getByTestId('decision-role')
  await expect(role).toContainText('Decisions')
  const provider = panel.getByTestId('decision-provider')
  await expect(provider).toHaveValue('')
  await provider.selectOption('google')
  await expect(panel.getByTestId('decision-model')).toHaveValue('google/gemini-decision-1')
  await expect(role).toContainText('goes to Google')
  await panel.getByRole('button', { name: 'Back to the chat' }).click()

  await send(panel, 'Hi there')
  await expect(lastAnswer(panel)).toHaveText('Hello from the panel.')
  expect(decisions).toHaveLength(1)
  expect(decisions[0]!.key).toBe(TEST_KEY)
  expect(decisions[0]!.body).toContain('Hi there')
  expect(calls.some((c) => c.stage === 'planner')).toBe(false)
  const activity = chatOf(panel)
    .locator('.awr-msg--assistant')
    .last()
    .locator('details.awr-activity')
  if ((await activity.getAttribute('open')) === null)
    await activity.locator('.awr-activity__summary').click()
  await expect(activity).toContainText('decision model: direct')
})
